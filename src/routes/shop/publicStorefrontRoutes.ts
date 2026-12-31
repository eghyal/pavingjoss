import { rateLimit } from "express-rate-limit";
import { visibleProduct, shopPromotionSql, cartProductSql } from "./shopCatalog.ts";
import { catalogPrice, purchaseIssue } from "../../utils/shopPurchase.ts";
import { shopOperationPattern, paymentInstructions } from "./shopPayment.ts";
import { Router, type Request } from "express";
import db, { getDbResetEpoch } from "../../db/database.ts";
import crypto from "crypto";
import { calculateFinancialBreakdown } from "../../services/financialCalculationService.ts";
import {
  getNextEntitySequence,
  generateSmartCustomerCode,
} from "../../utils/autoCoding.ts";
import {
  cartVersion, formatDisplayPhone,
  normalizeShopPhone,
  resolveAuthenticatedShopCustomer,
} from "../../services/shopCustomerAuthService.ts";
import { hashCommandPayload, IdempotencyConflictError, lookupCommandReceipt, storeCommandReceipt } from "../../services/production/commandReceiptService.ts";
import { saveCartSnapshot, readCart, bindShopProof, extractShopCustomerToken, readGuestShopAccess, setGuestShopAccess, SHOP_GUEST_ACCESS_MS } from "./customerAuthOrdersRoutes.ts";
import { calculateDistanceByPostalCode, SHIPPING_RATE_PER_KM } from "../../utils/shippingDistance.ts";

// Product list, details and cart hydration must quote the same discount.
type CheckoutReceipt = { response: { data: { order_id: string } }; guestAccess?: string | null };

function checkoutOwner(req: Request) {
  const sessionToken = extractShopCustomerToken(req);
  const session = resolveAuthenticatedShopCustomer(db, sessionToken);
  const customerId = session?.shopCustomer?.id || null;
  const guestAccess = customerId ? null : readGuestShopAccess(req);
  return { customerId, guestAccess, session, expired: Boolean(sessionToken && !session) };
}

function checkoutScope(owner: ReturnType<typeof checkoutOwner>) {
  return hashCommandPayload([getDbResetEpoch(), owner.customerId, owner.guestAccess]);
}

function checkoutReceiptKey(owner: ReturnType<typeof checkoutOwner>, operation: string) {
  const scope = owner.customerId || `guest-${hashCommandPayload(owner.guestAccess)}`;
  return `SHOP_CHECKOUT:${scope}:${operation.toLowerCase()}`;
}

function checkoutReceiptAt(key: string): CheckoutReceipt | null {
  const row = db.prepare(
    "SELECT response_json FROM domain_command_receipts WHERE command_key = ? AND command_type = 'SHOP_CHECKOUT'",
  ).get(key) as { response_json: string } | undefined;
  return row ? JSON.parse(row.response_json) : null;
}

function hasGuestCheckoutAccess(receipt: CheckoutReceipt, guestAccess: string) {
  return Boolean(db.prepare(
    "SELECT 1 FROM shop_guest_order_access WHERE order_id = ? AND token = ? AND expires_at > ?",
  ).get(receipt.response.data.order_id, guestAccess, Date.now()));
}

// Helper to generate unique order number e.g. SO-2609-AB482
const generateOrderNumber = () => {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let rand = "";
  for (let i = 0; i < 4; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const now = new Date();
  const yr = String(now.getFullYear()).slice(-2);
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  return `SO-${yr}${mo}-${rand}`;
};

function normalizeStorefrontMedia(coverInput: unknown, galleryInput: unknown): {
  primaryUrl: string;
  gallery: string[];
} {
  let rawList: unknown[] = [];
  if (Array.isArray(galleryInput)) {
    rawList = galleryInput;
  } else if (typeof galleryInput === "string" && galleryInput.trim()) {
    try {
      const parsed = JSON.parse(galleryInput);
      if (Array.isArray(parsed)) rawList = parsed;
    } catch {
      rawList = [];
    }
  }
  const seen = new Set<string>();
  let gallery: string[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "string") continue;
    const clean = entry.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    gallery.push(clean);
  }
  const cleanCover = typeof coverInput === "string" ? coverInput.trim() : "";
  if (cleanCover) {
    gallery = [cleanCover, ...gallery.filter((u) => u !== cleanCover)];
    return { primaryUrl: cleanCover, gallery };
  }
  return {
    primaryUrl: gallery[0] || "",
    gallery,
  };
}

/**
 * Helper to build real synchronized gallery items and completed project portfolio
 * from active Shop Products, completed ERP Projects, and completed Shop Orders.
 */
function buildPublicShowcaseData() {
  // 1. Active published Shop Products (Finished Goods)
  const rawShopItems = db.prepare(`
    SELECT 
      i.id,
      i.item_code,
      i.name,
      i.dimension,
      i.spec,
      i.category,
      i.description,
      i.uom,
      COALESCE(i.unit_price, 0) as unit_price,
      ${shopPromotionSql} as promo_price,
      COALESCE(NULLIF(TRIM(i.shop_image_url), ''), '') as image_url,
      COALESCE(i.shop_gallery_urls, '[]') as shop_gallery_urls,
      COALESCE(i.shop_badge, '') as badge,
      COALESCE(i.shop_featured, 0) as is_featured,
      COALESCE(CASE WHEN i.shop_availability_type = 'MAKE_TO_ORDER' OR i.unit_price <= 0 THEN 'MAKE_TO_ORDER' ELSE i.shop_availability_type END, 'AUTO') as availability_type,
      COALESCE(inv.available_qty, 0) as available_qty,
      COALESCE(inv.physical_qty, 0) as physical_qty
    FROM items i
    LEFT JOIN inventory inv ON i.id = inv.item_id
    WHERE i.deleted_at IS NULL
      AND ((i.type IN ('FINISHED', 'FINISH_GOOD', 'FINISH_GOODS')) OR (i.item_code LIKE 'FG - %' OR i.item_code LIKE 'FG-%'))
      AND (i.type != 'MACHINE' OR i.type IS NULL) AND (i.item_code NOT LIKE 'MC - %' AND i.item_code NOT LIKE 'MC-%')
      AND COALESCE(i.is_published_shop, 1) = 1
    ORDER BY i.shop_featured DESC, i.name ASC
  `).all() as any[];

  const galleryItems: any[] = rawShopItems.map((item) => {
    const media = normalizeStorefrontMedia(item.image_url, item.shop_gallery_urls);
    return {
      id: String(item.id),
      item_code: item.item_code || "",
      name: item.name,
      dimension: item.dimension || item.spec || "",
      spec: item.spec || item.description || "",
      category: item.category && String(item.category).trim() !== "" ? String(item.category).trim() : "Katalog Pabrik",
      badge: item.badge || (item.availability_type === "MAKE_TO_ORDER" ? "MADE TO ORDER" : Number(item.available_qty) > 0 ? "READY STOCK" : "STOK HABIS"),
      image_url: media.primaryUrl,
      gallery_urls: media.gallery,
      uom: item.uom || "PCS",
      available_qty: Number(item.available_qty || 0),
      unit_price: Number(item.unit_price || 0),
      source_type: "SHOP_PRODUCT",
    };
  });

  // 2. Completed ERP Projects
  const completedErpProjects = db.prepare(`
    SELECT 
      p.id,
      p.name,
      p.customer,
      p.status,
      p.qty,
      p.uom,
      p.spk_number,
      p.ntp_id,
      p.created_at,
      p.completed_at,
      p.archived_at,
      p.due_date,
      qc.address as quotation_address,
      s.title as spk_spec,
      fg.id as fg_item_id,
      fg.item_code as fg_item_code,
      fg.name as fg_name,
      fg.dimension as fg_dimension,
      fg.spec as fg_spec,
      fg.category as fg_category,
      fg.shop_image_url as fg_image_url,
      fg.shop_gallery_urls as fg_gallery_urls,
      (SELECT COALESCE(SUM(fgr.quantity), 0) FROM finish_good_records fgr WHERE fgr.project_id = p.id AND fgr.status = 'APPROVED') as total_fg_qty,
      (SELECT COALESCE(SUM(COALESCE(NULLIF(di.qty_delivered, 0), di.qty, 0)), 0) FROM delivery_notes dn JOIN delivery_items di ON di.dn_id = dn.id WHERE dn.project_id = p.id AND dn.status = 'DELIVERED') as total_delivered_qty,
      (SELECT dc.address FROM delivery_notes dn JOIN customers dc ON dn.customer_id = dc.id WHERE dn.project_id = p.id AND dc.address IS NOT NULL AND dc.address != '' LIMIT 1) as delivery_address
    FROM projects p
    LEFT JOIN quotations q ON p.quotation_id = q.id
    LEFT JOIN customers qc ON q.customer_id = qc.id
    LEFT JOIN spks s ON s.project_id = p.id
    LEFT JOIN items fg ON fg.item_code = ('FG-' || p.id) AND fg.deleted_at IS NULL
    WHERE p.status IN ('FINISHED', 'COMPLETED', 'CLOSED')
      AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
    ORDER BY COALESCE(p.completed_at, p.archived_at, p.created_at) DESC
  `).all() as any[];

  const existingFgItemIds = new Set(galleryItems.map((g) => String(g.id)));
  const portfolioProjects: any[] = [];

  for (const prj of completedErpProjects) {
    let fgGallery: string[] = [];
    try {
      fgGallery = JSON.parse(prj.fg_gallery_urls || "[]");
    } catch {
      fgGallery = [];
    }
    if (!Array.isArray(fgGallery)) fgGallery = [];
    fgGallery = fgGallery.filter((u) => typeof u === "string" && u.trim() !== "");
    const primaryImg = typeof prj.fg_image_url === "string" ? prj.fg_image_url.trim() : (fgGallery[0] || "");

    const completedVol = Number(prj.total_delivered_qty) > 0
      ? Number(prj.total_delivered_qty)
      : Number(prj.total_fg_qty) > 0
      ? Number(prj.total_fg_qty)
      : Number(prj.qty || 0);
    const uomLabel = prj.uom || "PCS";
    const formattedVolume = completedVol > 0
      ? `${completedVol.toLocaleString("id-ID")} ${uomLabel}`
      : `Proyek Selesai (${uomLabel})`;

    const dateStr = prj.completed_at || prj.archived_at || prj.created_at || prj.due_date || "";
    const parsedYear = dateStr ? String(new Date(dateStr).getFullYear()) : String(new Date().getFullYear());
    const yearStr = !isNaN(Number(parsedYear)) && Number(parsedYear) > 2000 ? parsedYear : String(new Date().getFullYear());

    const locationStr =
      (prj.delivery_address && String(prj.delivery_address).trim()) ||
      (prj.quotation_address && String(prj.quotation_address).trim()) ||
      "Jawa Timur";

    const materialStr =
      (prj.fg_name && prj.fg_spec ? `${prj.fg_name} (${prj.fg_spec})` : prj.fg_name) ||
      prj.spk_spec ||
      prj.name;

    portfolioProjects.push({
      id: `ERP-${prj.id}`,
      project_code: prj.id,
      project_name: prj.name,
      client_name: prj.customer || "Mitra Proyek B2B",
      location: locationStr,
      supply_volume: formattedVolume,
      product_used: materialStr,
      year: yearStr,
      image_url: primaryImg,
      testimonial_quote: "",
      testimonial_author: prj.spk_number ? `SPK Terverifikasi: ${prj.spk_number}` : `ID Proyek: ${prj.id}`,
      source_type: "ERP_PROJECT",
    });

    if (!prj.fg_item_id || !existingFgItemIds.has(String(prj.fg_item_id))) {
      galleryItems.push({
        id: `PRJ-GAL-${prj.id}`,
        item_code: prj.id,
        name: prj.name,
        dimension: `${prj.customer || "Proyek Selesai"} · ${formattedVolume}`,
        spec: materialStr,
        category: "Proyek Selesai",
        badge: "PROYEK SELESAI",
        image_url: primaryImg,
        gallery_urls: fgGallery,
        uom: uomLabel,
        available_qty: completedVol,
        unit_price: 0,
        source_type: "ERP_PROJECT",
      });
    }
  }

  // 3. Completed / Delivered Shop Orders
  const completedShopOrders = db.prepare(`
    SELECT 
      so.id,
      so.order_number,
      so.customer_name,
      c.name as customer_company,
      so.delivery_address,
      so.delivery_city,
      so.order_status,
      so.created_at
    FROM shop_orders so
    LEFT JOIN customers c ON so.customer_id = c.id
    WHERE so.order_status IN ('COMPLETED', 'DELIVERED')
    ORDER BY so.created_at DESC
    LIMIT 12
  `).all() as any[];

  for (const so of completedShopOrders) {
    const orderItems = db.prepare(`
      SELECT 
        soi.item_name,
        soi.qty,
        soi.uom,
        i.shop_image_url
      FROM shop_order_items soi
      LEFT JOIN items i ON soi.item_id = i.id
      WHERE soi.order_id = ?
    `).all(so.id) as any[];

    if (orderItems.length === 0) continue;

    const totalOrderQty = orderItems.reduce((acc, it) => acc + Number(it.qty || 0), 0);
    const primaryUom = orderItems[0]?.uom || "PCS";
    const materialsSummary = orderItems
      .map((it) => `${it.item_name} (${Number(it.qty || 0).toLocaleString("id-ID")} ${it.uom || "PCS"})`)
      .join(", ");
    const firstItemImg = orderItems.find((it) => it.shop_image_url && String(it.shop_image_url).trim() !== "")?.shop_image_url || "";

    const yr = so.created_at ? String(new Date(so.created_at).getFullYear()) : String(new Date().getFullYear());

    portfolioProjects.push({
      id: `SHOP-${so.order_number || so.id}`,
      project_code: so.order_number,
      project_name: `Suplai Material Toko Pabrik #${so.order_number}`,
      client_name: so.customer_company || so.customer_name || "Pelanggan Toko Pabrik",
      location: so.delivery_city || so.delivery_address || "Jawa Timur",
      supply_volume: `${totalOrderQty.toLocaleString("id-ID")} ${primaryUom}`,
      product_used: materialsSummary,
      year: yr,
      image_url: firstItemImg ? String(firstItemImg).trim() : "",
      testimonial_quote: "",
      testimonial_author: `Order Selesai: ${so.order_number}`,
      source_type: "SHOP_ORDER",
    });
  }

  const categories = Array.from(
    new Set(
      galleryItems
        .map((item) => item.category)
        .filter((cat): cat is string => typeof cat === "string" && cat.trim() !== "")
    )
  );

  return {
    galleryItems,
    categories,
    portfolioProjects,
  };
}

export function registerPublicStorefrontRoutes(shopRouter: Router) {
  const published = (id: string) => db.prepare(`SELECT 1 FROM items i WHERE i.id = ? AND ${visibleProduct}`).get(id);
  const syncWishlist = db.transaction((customerId: string, add: string[], remove: string[]) => {
    const save = db.prepare("INSERT OR IGNORE INTO shop_wishlist(customer_id,item_id) VALUES (?,?)");
    const drop = db.prepare("DELETE FROM shop_wishlist WHERE customer_id=? AND item_id=?");
    for (const id of add) if (published(id)) save.run(customerId, id);
    for (const id of remove) drop.run(customerId, id);
    return (db.prepare(`SELECT w.item_id FROM shop_wishlist w JOIN items i ON w.item_id=i.id
      WHERE w.customer_id=? AND ${visibleProduct} ORDER BY w.item_id`).all(customerId) as {item_id:string}[]).map(row=>row.item_id);
  });
  shopRouter.post("/api/shop/wishlist", (req,res) => {
    res.set("Cache-Control","private, no-store");
    const {customerId} = checkoutOwner(req);
    if (!customerId) return res.status(401).json({error:"Silakan masuk kembali."});
    const {add=[],remove=[]} = req.body ?? {};
    if (![add,remove].every(list=>Array.isArray(list) && list.length<=500 &&
      list.every(id=>typeof id==="string" && id.length>0 && id.length<=128))) {
      return res.status(400).json({error:"Daftar produk tidak valid."});
    }
    res.json({success:true, ids:syncWishlist(customerId,add,remove)});
  });

  const questionsPath = "/api/shop/products/:id/questions";
  const discussionLimit = rateLimit({
    windowMs: 60_000, limit: 10, skipFailedRequests: true, standardHeaders: true, legacyHeaders: false,
    message: { error: "Tunggu sebentar sebelum mengirim lagi." },
  });
  function thread(item: string, raw: unknown): number | null | false {
    if (raw === undefined) return null;
    const id = Number(raw);
    if ((typeof raw !== "string" && typeof raw !== "number") || !Number.isSafeInteger(id) || id < 1) return false;
    return db.prepare("SELECT 1 FROM shop_product_questions WHERE item_id=? AND id=? AND question_id IS NULL")
      .get(item,id) ? id : false;
  }

  shopRouter.get(questionsPath, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { id } = req.params;
    const parent = thread(id, req.query.question_id);
    if (!published(id) || parent === false) return res.status(404).json({ error: "Diskusi tidak tersedia." });
    const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) return res.status(400).json({ error: "Halaman tidak valid." });
    const rows = db.prepare(`SELECT q.id, q.body, q.created_at,
        (SELECT COUNT(*) FROM shop_product_questions a WHERE a.item_id=q.item_id AND a.question_id=q.id) AS replies
      FROM shop_product_questions q WHERE q.item_id=? AND q.question_id IS ? AND q.id < ?
      ORDER BY q.id DESC LIMIT 11`).all(id, parent, before);
    res.json({ success: true, data: rows.slice(0,10), more: rows.length > 10 });
  });

  shopRouter.post(questionsPath, discussionLimit, (req, res) => {
    const { id } = req.params;
    const parent = thread(id, req.body?.question_id);
    if (!published(id) || parent === false) return res.status(404).json({ error: "Diskusi tidak tersedia." });
    const { customerId } = checkoutOwner(req);
    if (parent === null && !customerId) return res.status(401).json({ error: "Masuk untuk bertanya." });
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 500 || body.includes("\0")) return res.status(400).json({ error: "Isi 1–500 karakter." });
    db.prepare(`INSERT INTO shop_product_questions (item_id,question_id,customer_id,body)
      VALUES (?,?,?,?) ON CONFLICT DO NOTHING`).run(id, parent, customerId, body);
    const counts = parent === null ? {} : db.prepare(
      "SELECT COUNT(*) AS replies FROM shop_product_questions WHERE item_id=? AND question_id=?"
    ).get(id,parent) as { replies: number };
    res.json({ success: true, ...counts });
  });

  shopRouter.get("/api/shop/products/:id/reviews", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { id } = req.params;
    if (!published(id)) return res.status(404).json({ error: "Produk tidak tersedia." });
    const owner = checkoutOwner(req);
    const offset = Math.max(0, Math.min(1000000, Number.parseInt(String(req.query.offset), 10) || 0));
    const rows = db.prepare(`SELECT rating, comment, updated_at FROM shop_product_reviews
      WHERE item_id=? ORDER BY updated_at DESC, id DESC LIMIT 20 OFFSET ?`).all(id, offset);
    const summary = db.prepare("SELECT AVG(rating) AS rating, COUNT(*) AS review_count FROM shop_product_reviews WHERE item_id=?").get(id);
    const mine = owner.customerId ? db.prepare("SELECT rating, comment FROM shop_product_reviews WHERE item_id=? AND customer_id=?").get(id, owner.customerId) : null;
    res.json({ success: true, data: rows, summary, mine: mine ?? null });
  });

  shopRouter.post("/api/shop/products/:id/reviews", (req, res) => {
    const owner = checkoutOwner(req);
    if (!owner.customerId) return res.status(401).json({ error: "Masuk untuk memberikan ulasan." });
    const { id } = req.params;
    if (!published(id)) return res.status(404).json({ error: "Produk tidak tersedia." });
    const rating = req.body?.rating;
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !comment || comment.length > 500 || comment.includes("\0")) {
      return res.status(400).json({ error: "Pilih 1–5 bintang dan tulis komentar maksimal 500 karakter." });
    }
    db.prepare(`INSERT INTO shop_product_reviews (id, item_id, customer_id, rating, comment)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(item_id, customer_id) DO UPDATE SET
      rating=excluded.rating, comment=excluded.comment, updated_at=CURRENT_TIMESTAMP`)
      .run(crypto.randomUUID(), id, owner.customerId, rating, comment);
    res.json({ success: true });
  });

  shopRouter.get("/api/shop/products", (req, res) => {
    try {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");

      for (const key of ["category","q","sort","featured"]) {
        const value=req.query[key];
        if(value!==undefined && (typeof value!=="string" || value.length>200 || value.includes("\0"))){
          return res.status(400).json({success:false,error:"Invalid product filter",field:key});
        }
      }
      const category = (req.query.category as string || "").trim();
      const q = (req.query.q as string || "").trim();
      const sort = (req.query.sort as string || "popular").trim();
      const featuredOnly = req.query.featured === "true" || req.query.featured === "1";

      let sql = `
        SELECT 
          i.id,
          (SELECT AVG(rating) FROM shop_product_reviews r WHERE r.item_id=i.id) AS rating,
          (SELECT COUNT(*) FROM shop_product_reviews r WHERE r.item_id=i.id) AS review_count,
          i.item_code,
          i.name,
          i.dimension,
          i.spec,
          i.category,
          i.description,
          i.uom,
          COALESCE(i.unit_price, 0) as unit_price,
          ${shopPromotionSql} as promo_price,
          COALESCE(i.shop_weight_kg, 2.5) as weight_kg,
          COALESCE(NULLIF(TRIM(i.shop_image_url), ''), '') as image_url,
          COALESCE(i.shop_gallery_urls, '[]') as shop_gallery_urls,
          COALESCE(i.shop_badge, '') as badge,
          COALESCE(i.shop_featured, 0) as is_featured,
          COALESCE(CASE WHEN i.shop_availability_type = 'MAKE_TO_ORDER' OR i.unit_price <= 0 THEN 'MAKE_TO_ORDER' ELSE i.shop_availability_type END, 'AUTO') as availability_type,
          COALESCE(i.shop_lead_time_days, 3) as lead_time_days,
          COALESCE(i.shop_moq, 1) as moq,
          COALESCE(i.shop_specs, '') as technical_specs,
          COALESCE(inv.available_qty, 0) as available_qty,
          COALESCE(inv.physical_qty, 0) as physical_qty
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE ${visibleProduct}
      `;

      const params: any[] = [];

      if (category && category !== "ALL" && category !== "Semua") {
        sql += ` AND i.category = ?`;
        params.push(category);
      }

      if (q) {
        sql += ` AND (i.name LIKE ? ESCAPE '!' OR i.item_code LIKE ? ESCAPE '!' OR i.description LIKE ? ESCAPE '!' OR i.spec LIKE ? ESCAPE '!')`;
        const wildcard = `%${q.replace(/[!%_]/g,"!$&")}%`;
        params.push(wildcard, wildcard, wildcard, wildcard);
      }

      if (featuredOnly) {
        sql += ` AND i.shop_featured = 1`;
      }

      if (sort === "price_asc") {
        sql += ` ORDER BY CASE WHEN promo_price > 0 AND promo_price < unit_price THEN promo_price ELSE unit_price END ASC`;
      } else if (sort === "price_desc") {
        sql += ` ORDER BY CASE WHEN promo_price > 0 AND promo_price < unit_price THEN promo_price ELSE unit_price END DESC`;
      } else if (sort === "name_asc") {
        sql += ` ORDER BY i.name ASC`;
      } else {
        sql += ` ORDER BY i.shop_featured DESC, i.name ASC`;
      }

      sql += ", i.id ASC";
      const rawItems = db.prepare(sql).all(...params) as any[];
      const items = rawItems.map((item) => {
        const media = normalizeStorefrontMedia(item.image_url, item.shop_gallery_urls);
        return {
          ...item,
          image_url: media.primaryUrl,
          gallery_urls: media.gallery,
          shop_gallery_urls: JSON.stringify(media.gallery),
        };
      });

      const categoriesRows = db.prepare(`
        SELECT DISTINCT category 
        FROM items 
        WHERE ((type IN ('FINISHED', 'FINISH_GOOD', 'FINISH_GOODS')) OR (item_code LIKE 'FG - %' OR item_code LIKE 'FG-%'))
          AND (type != 'MACHINE' OR type IS NULL) AND (item_code NOT LIKE 'MC - %' AND item_code NOT LIKE 'MC-%')
          AND deleted_at IS NULL 
          AND category IS NOT NULL 
          AND category != ''
          AND COALESCE(is_published_shop, 1) = 1
        ORDER BY category ASC
      `).all() as any[];

      const categories = categoriesRows.map(c => c.category);

      res.json({
        success: true,
        data: items,
        categories,
      });
    } catch (err: any) {
      console.error("[Shop API] Error fetching products:", err);
      res.status(500).json({ success: false, error: "Failed to fetch shop products" });
    }
  });

  shopRouter.get("/api/public/showcase", (_req, res) => {
    try {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      const { galleryItems, categories, portfolioProjects } = buildPublicShowcaseData();
      res.json({
        success: true,
        data: {
          gallery_items: galleryItems,
          categories,
          portfolio_projects: portfolioProjects,
        },
      });
    } catch (err: any) {
      console.error("[Public Showcase API] Error:", err);
      res.status(500).json({
        success: false,
        error: "Failed to load public showcase data",
      });
    }
  });

  shopRouter.get("/api/public/products", (_req, res) => {
    try {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      const { galleryItems, categories } = buildPublicShowcaseData();
      res.json({
        success: true,
        data: galleryItems,
        categories,
      });
    } catch (err: any) {
      console.error("[Public Products API] Error:", err);
      res.status(500).json({
        success: false,
        error: "Failed to load public products",
      });
    }
  });

  shopRouter.get("/api/shop/products/:id", (req, res) => {
    try {
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      const { id } = req.params;
      const detailSql = `
        SELECT 
          i.id,
          (SELECT AVG(rating) FROM shop_product_reviews r WHERE r.item_id=i.id) AS rating,
          (SELECT COUNT(*) FROM shop_product_reviews r WHERE r.item_id=i.id) AS review_count,
          i.item_code,
          i.name,
          i.dimension,
          i.spec,
          i.category,
          i.description,
          i.uom,
          COALESCE(i.unit_price, 0) as unit_price,
          ${shopPromotionSql} as promo_price,
          COALESCE(i.shop_weight_kg, 2.5) as weight_kg,
          i.shop_weight_kg as measured_weight_kg,
          COALESCE(NULLIF(TRIM(i.shop_image_url), ''), '') as image_url,
          COALESCE(i.shop_gallery_urls, '[]') as shop_gallery_urls,
          COALESCE(i.shop_badge, '') as badge,
          COALESCE(i.shop_featured, 0) as is_featured,
          COALESCE(CASE WHEN i.shop_availability_type = 'MAKE_TO_ORDER' OR i.unit_price <= 0 THEN 'MAKE_TO_ORDER' ELSE i.shop_availability_type END, 'AUTO') as availability_type,
          COALESCE(i.shop_lead_time_days, 3) as lead_time_days,
          COALESCE(i.shop_moq, 1) as moq,
          COALESCE(i.shop_specs, '') as technical_specs,
          COALESCE(inv.available_qty, 0) as available_qty,
          COALESCE(inv.physical_qty, 0) as physical_qty
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE ${visibleProduct}`;
      const item = db.prepare(`${detailSql} AND i.id = ?`).get(id) as any;
      if (!item) {
        return res.status(404).json({ success: false, error: "Product not found" });
      }

      const present = (row: typeof item) => {
        const media = normalizeStorefrontMedia(row.image_url, row.shop_gallery_urls);
        return {
          ...row,
          image_url: media.primaryUrl,
          gallery_urls: media.gallery,
          shop_gallery_urls: JSON.stringify(media.gallery),
        };
      };

      // Only an explicit group links SKUs. Legacy shop_specs is free text.
      let group: unknown;
      try {
        group = JSON.parse(item.technical_specs)?.variant_group;
      } catch {
        group = null;
      }
      const variants = typeof group === "string" && group.trim()
        ? db.prepare(`${detailSql} AND i.id <> ? AND
            CASE WHEN json_valid(i.shop_specs) THEN json_extract(i.shop_specs, '$.variant_group') END = ?
            ORDER BY i.item_code, i.id`).all(id, group).map(present)
        : [];
      res.json({ success: true, data: { ...present(item), variants } });
    } catch (err: any) {
      console.error("[Shop API] Error fetching product detail:", err);
      res.status(500).json({ success: false, error: "Failed to fetch product detail" });
    }
  });

  shopRouter.get("/api/shop/checkout/context", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const owner = checkoutOwner(req);
    if (owner.expired) return res.status(401).json({ error: "Masuk kembali untuk melanjutkan checkout." });
    if (!owner.customerId && !owner.guestAccess) {
      owner.guestAccess = crypto.randomBytes(32).toString("base64url");
      setGuestShopAccess(req, res, owner.guestAccess);
    }
    return res.json({ scope: checkoutScope(owner), shop_customer_id: owner.customerId });
  });

  shopRouter.get("/api/shop/checkout/receipt", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const operation = req.get("Idempotency-Key");
    if (!operation || !shopOperationPattern.test(operation)) {
      return res.status(400).json({ error: "ID checkout tidak valid." });
    }
    const owner = checkoutOwner(req);
    if (owner.expired || (!owner.customerId && !owner.guestAccess)) {
      return res.status(401).json({ error: "Sesi checkout berakhir. Periksa pesanan sebelum mencoba lagi." });
    }
    if (req.get("X-Shop-Checkout-Scope") && req.get("X-Shop-Checkout-Scope") !== checkoutScope(owner)) {
      return res.status(409).json({ error: "Sesi atau data ERP berubah. Periksa riwayat pesanan." });
    }
    const result = checkoutReceiptAt(checkoutReceiptKey(owner, operation)) ||
      (owner.guestAccess ? checkoutReceiptAt(`SHOP_CHECKOUT:guest:${operation.toLowerCase()}`) : null);
    if (!result || (owner.guestAccess && !hasGuestCheckoutAccess(result, owner.guestAccess))) {
      return res.status(404).json({ error: "Pesanan belum dapat dikonfirmasi." });
    }
    return res.json(result.response);
  });

  shopRouter.get("/api/shop/operations/:id", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const owner = checkoutOwner(req);
    if (!owner.customerId) return res.sendStatus(401);
    const id = req.params.id.toLowerCase();
    if (!shopOperationPattern.test(id)) return res.sendStatus(400);
    const checkout = checkoutReceiptAt(checkoutReceiptKey(owner, id));
    const quote = db.prepare("SELECT response_json FROM domain_command_receipts WHERE command_key=? AND command_type='SHOP_RFQ'")
      .get(`SHOP_RFQ:${owner.customerId}:${id}`) as {response_json:string}|undefined;
    const payment = db.prepare("SELECT response_json FROM domain_command_receipts WHERE command_key IN (?,?) AND command_type IN ('SHOP_PROOF','SHOP_PAYMENT')")
      .get(`SHOP_PROOF:customer:${owner.customerId}:${id}`,`SHOP_PAYMENT:customer:${owner.customerId}:${id}`) as {response_json:string}|undefined;
    const result = checkout?.response.data ?? (quote && JSON.parse(quote.response_json).data) ?? (payment && JSON.parse(payment.response_json));
    return res.json(result ? {status:"succeeded",result} : {status:"not_found",retry_allowed:true});
  });

  // A preview and its commit run the same pricing and availability checks.
  shopRouter.post(["/api/shop/checkout", "/api/shop/checkout/preview"], (req, res) => {
    try {
      res.set("Cache-Control", "private, no-store");
      const previewing = req.path.toLowerCase().replace(/\/+$/, "").endsWith("/preview");
      const owner = checkoutOwner(req);
      const profile = owner.session?.shopCustomer;
      const previewId = req.body?.preview_id;
      const suppliedKey = req.get("Idempotency-Key");
      const previewKey = (id:string) => `SHOP_PREVIEW:${owner.customerId}:${id}`;
      let payload = req.body ?? {};
      let expectedPrices: number[] | undefined;
      if (previewing || previewId != null) {
        if (!profile || !owner.customerId) return res.status(401).json({error:"Masuk kembali untuk checkout."});
        if (previewing) {
          if (previewId != null || req.body?.payment_method !== "TRANSFER" ||
              !["PICKUP","DELIVERY"].includes(req.body?.delivery_method)) return res.status(400).json({error:"Metode tidak valid."});
          payload = {
            customer_name: profile.customer_name, customer_email: profile.email,
            customer_phone: profile.phone || req.body.customer_phone,
            items: req.body.items, payment_method:"TRANSFER_MANUAL",
            delivery_method:req.body.delivery_method, delivery_address:req.body.address,
            delivery_city:req.body.city_id, postal_code:req.body.postal_code, customer_notes:req.body.notes,
          };
        } else {
          if (!suppliedKey || !shopOperationPattern.test(suppliedKey) || !shopOperationPattern.test(previewId))
            return res.status(400).json({error:"Identitas checkout tidak valid."});
          const replay = lookupCommandReceipt<CheckoutReceipt>(db,checkoutReceiptKey(owner,suppliedKey),"SHOP_CHECKOUT",req.body);
          if(replay) return res.json(replay.body.response);
          const record = db.prepare("SELECT response_json FROM domain_command_receipts WHERE command_key=? AND command_type='SHOP_PREVIEW'")
            .get(previewKey(previewId)) as {response_json:string}|undefined;
          const saved = record && JSON.parse(record.response_json);
          if (!saved || saved.expires <= Date.now()) return res.status(409).json({error:"Tinjau ulang pesanan."});
          payload = saved.payload;
          expectedPrices = saved.prices;
        }
      }
      const {
        customer_name,
        customer_phone,
        customer_email,
        delivery_address,
        delivery_city,
        delivery_method,
        payment_method,
        customer_notes,
        items,
        postal_code = null,
        is_dp = 0,
        dp_amount = 0,
        payment_proof_url = null,
      } = payload;

      if (!["PICKUP","DELIVERY"].includes(delivery_method) || !["TRANSFER_MANUAL","COD","QRIS"].includes(payment_method)) {
        return res.status(400).json({error:"Metode pembayaran atau penerimaan tidak valid."});
      }
      if (typeof customer_name !== "string" || !customer_name.trim() ||
          typeof customer_phone !== "string" || !customer_phone.trim() ||
          !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
          success: false,
          error: "Customer name, phone number, and at least one item are required.",
        });
      }

      if (delivery_method === "DELIVERY" &&
          (typeof delivery_address !== "string" || !delivery_address.trim())) {
        return res.status(400).json({
          success: false,
          error: "Delivery address is required for home delivery orders.",
        });
      }

      if (suppliedKey && !shopOperationPattern.test(suppliedKey)) {
        return res.status(400).json({ success: false, error: "Invalid order operation ID." });
      }
      const authSession = owner.session;
      const activeShopCustomerId = owner.customerId;
      if (owner.expired) {
        return res.status(401).json({ success: false, error: "Masuk kembali sebelum melanjutkan checkout." });
      }
      const requestedScope = req.get("X-Shop-Checkout-Scope");
      if (requestedScope && requestedScope !== checkoutScope(owner)) {
        return res.status(409).json({ success: false, error: "Sesi atau data ERP berubah. Periksa riwayat pesanan." });
      }
      if (suppliedKey && !activeShopCustomerId && !owner.guestAccess) {
        setGuestShopAccess(req, res, crypto.randomBytes(32).toString("base64url"));
        return res.status(428).json({ success: false, error: "Sesi tamu disiapkan. Konfirmasi ulang pesanan." });
      }
      const receiptKey = suppliedKey && !previewing ? checkoutReceiptKey(owner, suppliedKey) : null;

      const orderId = `SO-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const orderNumber = generateOrderNumber();

      const aggregatedLines = new Map<string, number>();
      const displayedPrices = new Map<string,number>();
      for (const line of items) {
        const itemId = String(line?.item_id || "").trim();
        const qty = line?.qty;
        const combinedQty = (aggregatedLines.get(itemId) || 0) + qty;
        if (!itemId || qty <= 0 || !Number.isSafeInteger(qty) || !Number.isSafeInteger(combinedQty)) {
          return res.status(400).json({
            success: false,
            error: "All item quantities must be positive whole numbers.",
          });
        }
        if (line.expected_unit_price != null) {
          if (displayedPrices.has(itemId) && displayedPrices.get(itemId) !== line.expected_unit_price)
            return res.status(400).json({error:"Harga produk yang sama tidak konsisten."});
          displayedPrices.set(itemId,line.expected_unit_price);
        }
        aggregatedLines.set(itemId, combinedQty);
      }

      let shippingCost = 0;
      const destination = String(postal_code || "").trim() || /Kode POS: (\d{5})/.exec(String(delivery_address || ""))?.[1] || "";
      if (delivery_method === "DELIVERY" && !/^\d{5}$/.test(destination)) {
        return res.status(400).json({ success: false, error: "Kode pos tujuan 5 digit wajib diisi untuk pengiriman." });
      }
      // Ongkir ditentukan server. Jarak dari klien tidak pernah dipercaya.
      const safeDistance = delivery_method === "DELIVERY" ? calculateDistanceByPostalCode(destination) : 0;
      shippingCost = Math.round(safeDistance * SHIPPING_RATE_PER_KM);
      if (payment_proof_url && !/^\/api\/media\/MED-[A-Z0-9-]+$/i.test(String(payment_proof_url))) {
        return res.status(400).json({ success: false, error: "Bukti pembayaran tidak valid. Unggah ulang fotonya." });
      }

      const initialPaymentStatus =
        payment_method === "COD"
          ? "UNPAID"
          : payment_proof_url
            ? "AWAITING_VERIFICATION"
            : "PENDING_PAYMENT";

      const initialOrderStatus =
        payment_method === "COD"
          ? "PENDING_VERIFICATION"
          : payment_proof_url
            ? "PAYMENT_SUBMITTED"
            : "PENDING_PAYMENT";

      let subtotal = 0;
      let totalWeight = 0;
      let grandTotal = 0;
      const resolvedItems: any[] = [];

      const result = db.transaction(() => {
        const existing = lookupCommandReceipt<CheckoutReceipt>(
          db, receiptKey, "SHOP_CHECKOUT", req.body,
        );
        if (existing) {
          if (owner.guestAccess && !hasGuestCheckoutAccess(existing.body, owner.guestAccess)) {
            throw new IdempotencyConflictError("Guest order access expired.");
          }
          return existing.body;
        }
        if (suppliedKey && owner.guestAccess) {
          const legacyKey = `SHOP_CHECKOUT:guest:${suppliedKey.toLowerCase()}`;
          const legacyReceipt = checkoutReceiptAt(legacyKey);
          if (legacyReceipt) {
            if (!hasGuestCheckoutAccess(legacyReceipt, owner.guestAccess)) {
              throw new IdempotencyConflictError("Guest order belongs to another session.");
            }
            return lookupCommandReceipt<CheckoutReceipt>(db, legacyKey, "SHOP_CHECKOUT", req.body)!.body;
          }
        }

        if (previewId && !db.prepare("DELETE FROM domain_command_receipts WHERE command_key=? AND command_type='SHOP_PREVIEW'").run(previewKey(previewId)).changes)
          throw new IdempotencyConflictError("Checkout already used");
        const itemLookupStmt = db.prepare(cartProductSql);
        const atomicReserveStmt = db.prepare(`
          UPDATE inventory
          SET reserved_qty = COALESCE(reserved_qty, 0) + ?,
              allocated_stock = COALESCE(allocated_stock, 0) + ?,
              available_qty = COALESCE(available_qty, 0) - ?,
              free_stock = MAX(0, COALESCE(free_stock, 0) - ?)
          WHERE item_id = ? AND COALESCE(available_qty, 0) >= ?
        `);

        for (const [itemId, qty] of aggregatedLines.entries()) {
          const itemRow = itemLookupStmt.get(itemId) as any;
          if (!itemRow) {
            throw new Error(`CHECKOUT_VALIDATION:Item with ID ${itemId} was not found.`);
          }
          const issue = purchaseIssue(itemRow, qty);
          if (issue) throw new Error("CHECKOUT_VALIDATION:" + issue);
          if (!previewing && atomicReserveStmt.run(qty, qty, qty, qty, itemRow.id, qty).changes !== 1)
            throw new Error("CHECKOUT_VALIDATION:Stok berubah. Tinjau ulang pesanan.");
          const effectivePrice = catalogPrice(itemRow);
          if((expectedPrices && expectedPrices[resolvedItems.length] !== effectivePrice) || (displayedPrices.has(itemId) && displayedPrices.get(itemId)!==effectivePrice))
            throw new Error("CHECKOUT_VALIDATION:Harga berubah. Tinjau ulang pesanan.");
          const lineTotal = effectivePrice * qty;
          if (!Number.isSafeInteger(subtotal + lineTotal))
            throw new Error("CHECKOUT_VALIDATION:Nilai pesanan tidak valid.");
          const weight = (itemRow.shop_weight_kg || 2.5) * qty;

          subtotal += lineTotal;
          totalWeight += weight;

          resolvedItems.push({
            id: `SOI-${orderId}-${resolvedItems.length + 1}`,
            order_id: orderId,
            item_id: itemRow.id,
            item_code: itemRow.item_code,
            item_name: itemRow.name,
            uom: itemRow.uom,
            qty,
            unit_price: effectivePrice,
            total_price: lineTotal,
            weight_kg: weight,
            fulfillment_type: "READY_STOCK",
            mto_qty: 0,
            estimated_lead_days: 1,
          });
        }

        grandTotal = subtotal + shippingCost;
        if (
          (is_dp !== 0 && is_dp !== 1) ||
          (is_dp === 1 && payment_method === "COD") ||
          dp_amount !== (is_dp === 1 ? grandTotal * 0.5 : 0)
        ) {
          throw new Error("CHECKOUT_VALIDATION:Nominal uang muka tidak sesuai dengan pesanan.");
        }

        const dppAmount = Math.round(subtotal / 1.11);
        const taxBreakdown = calculateFinancialBreakdown({
          grossAmount: dppAmount,
          taxRate: 12,
          taxScheme: "DPP_NILAI_LAIN",
        });
        const dppNilaiLain = taxBreakdown.dppNilaiLain;
        const ppnAmount = Math.max(0, subtotal - dppAmount);

        const fulfillmentMode = "MTS";
        const productionStatus = "NOT_REQUIRED";
        if (previewing) {
          const id = crypto.randomUUID();
          const expires = Date.now() + 10 * 60_000;
          db.prepare("DELETE FROM domain_command_receipts WHERE command_type='SHOP_PREVIEW' AND json_extract(response_json,'$.expires') <= ?").run(Date.now());
          storeCommandReceipt(db,previewKey(id),"SHOP_PREVIEW",req.body,200,{
            payload, expires, prices:resolvedItems.map(line=>line.unit_price)
          });
          return {guestAccess:null,response:{success:true,data:{
            preview_id:id, expires_at:new Date(expires).toISOString(), subtotal, shipping_fee:shippingCost,
            total_amount:grandTotal, tax_label:"Termasuk PPN", payment_method:"TRANSFER",
            items:resolvedItems.map(({item_id,item_name,uom,qty,unit_price})=>({item_id,item_name,uom,qty,unit_price})),
          }}};
        }
        let resolvedCustomerId: string | null = null;
        const cleanEmail = customer_email ? customer_email.trim().toLowerCase() : "";
        const cleanPhone = customer_phone ? customer_phone.trim() : "";
        const cleanName = customer_name ? customer_name.trim() : "Pelanggan Storefront";

        const linkedCustomerId = authSession?.shopCustomer?.erp_customer_id || authSession?.leadRow?.customer_id;
        const masterEmail = authSession ? authSession.shopCustomer.email : cleanEmail;
        const masterPhone = authSession ? authSession.shopCustomer.phone : cleanPhone;
        const masterName = authSession ? authSession.shopCustomer.customer_name : cleanName;

        try {
          const existingCustomer = authSession ? db.prepare(
            "SELECT id, customer_type, customer_segment FROM customers WHERE id = ? AND archived_at IS NULL",
          ).get(linkedCustomerId || "") as any : db
            .prepare(
              `SELECT id, customer_type, customer_segment FROM customers
               WHERE archived_at IS NULL
                 AND ((phone = ? AND phone IS NOT NULL AND phone != '')
                   OR (LOWER(email) = ? AND email IS NOT NULL AND email != ''))
               LIMIT 1`
            )
            .get(cleanPhone, cleanEmail) as any;

          if (existingCustomer) {
            resolvedCustomerId = existingCustomer.id;
            const prevSeg = String(existingCustomer.customer_segment || existingCustomer.customer_type || "B2C").toUpperCase();
            const newSegment = prevSeg === "B2B" || prevSeg === "OMNICHANNEL" ? "OMNICHANNEL" : "B2C";
            db.prepare(
              `UPDATE customers
               SET customer_segment = ?,
                   phone = COALESCE(NULLIF(phone, ''), ?),
                   email = COALESCE(NULLIF(email, ''), ?),
                   address = COALESCE(NULLIF(address, ''), ?)
               WHERE id = ?`
            ).run(newSegment, masterPhone || null, masterEmail || null, (delivery_address || "").trim() || null, resolvedCustomerId);
          } else {
            resolvedCustomerId = `CUS-B2C-${Date.now().toString(36).toUpperCase()}`;
            const existingCusts = db
              .prepare("SELECT code FROM customers WHERE archived_at IS NULL")
              .all() as any[];
            let seq = getNextEntitySequence("CUS", existingCusts);
            let custCode = generateSmartCustomerCode(masterName, seq);
            while (db.prepare("SELECT id FROM customers WHERE code = ? COLLATE NOCASE").get(custCode)) {
              seq++;
              custCode = generateSmartCustomerCode(masterName, seq);
            }
            db.prepare(
              `INSERT INTO customers (
                 id, code, name, contact_person, email, phone, address,
                 customer_type, customer_segment, credit_limit, payment_terms_days
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'B2C', 'B2C', 0, 0)`
            ).run(
              resolvedCustomerId,
              custCode,
              masterName,
              masterName,
              masterEmail || null,
              masterPhone || null,
              (delivery_address || "Storefront B2C").trim()
            );
          }
        } catch (custErr) {
          console.warn("[Shop Checkout] Customer unification note:", custErr);
        }

        db.prepare(`
          INSERT INTO shop_orders (
            id, order_number, customer_id, shop_customer_id, customer_name, customer_phone, customer_email,
            delivery_address, delivery_city, delivery_method, shipping_cost,
            subtotal_amount, dpp_amount, dpp_nilai_lain, ppn_amount, tax_scheme,
            total_amount, payment_method, payment_status,
            order_status, fulfillment_mode, production_status,
            customer_notes, payment_proof_url, is_dp, dp_amount, delivery_distance, created_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, 'DPP_NILAI_LAIN',
            ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?, ?, CURRENT_TIMESTAMP
          )
        `).run(
          orderId,
          orderNumber,
          resolvedCustomerId,
          activeShopCustomerId,
          cleanName,
          cleanPhone,
          cleanEmail || null,
          (delivery_address || "").trim(),
          delivery_city ? delivery_city.trim() : "Banyuwangi",
          delivery_method || "DELIVERY",
          shippingCost,
          subtotal,
          dppAmount,
          dppNilaiLain,
          ppnAmount,
          grandTotal,
          payment_method || "TRANSFER_MANUAL",
          initialPaymentStatus,
          initialOrderStatus,
          fulfillmentMode,
          productionStatus,
          customer_notes ? customer_notes.trim() : null,
          payment_proof_url || null,
          Number(is_dp) || 0,
          Number(dp_amount) || 0,
          safeDistance
        );

        if (payment_proof_url && !bindShopProof(req, payment_proof_url, orderId)) {
          throw new Error("CHECKOUT_VALIDATION:Unggah bukti pembayaran melalui akun atau browser ini.");
        }

        if (activeShopCustomerId) {
          const normalizedCheckoutPhone = cleanPhone ? normalizeShopPhone(cleanPhone) : null;
          let safePhoneDisplay: string | null = null;
          let safePhoneNormalized: string | null = null;

          if (normalizedCheckoutPhone) {
            const phoneOwner = db
              .prepare(
                `SELECT id FROM shop_customers
                 WHERE phone_normalized = ? AND id != ? AND status != 'DELETED'
                 LIMIT 1`,
              )
              .get(normalizedCheckoutPhone, activeShopCustomerId) as any;

            if (!phoneOwner) {
              safePhoneNormalized = normalizedCheckoutPhone;
              safePhoneDisplay = formatDisplayPhone(normalizedCheckoutPhone);
            }
          }

          db.prepare(
            `UPDATE shop_customers
             SET erp_customer_id = COALESCE(erp_customer_id, ?),
                 phone = CASE WHEN phone IS NULL OR TRIM(phone) = '' THEN COALESCE(?, phone) ELSE phone END,
                 phone_normalized = CASE WHEN phone_normalized IS NULL OR TRIM(phone_normalized) = '' THEN COALESCE(?, phone_normalized) ELSE phone_normalized END,
                 customer_name = COALESCE(NULLIF(customer_name, ''), ?),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          ).run(
            resolvedCustomerId || null,
            safePhoneDisplay,
            safePhoneNormalized,
            cleanName,
            activeShopCustomerId,
          );
        }

        const itemInsert = db.prepare(`
          INSERT INTO shop_order_items (
            id, order_id, item_id, item_code, item_name, uom, qty, unit_price, total_price, weight_kg,
            fulfillment_type, mto_qty, estimated_lead_days
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          )
        `);

        for (const item of resolvedItems) {
          itemInsert.run(
            item.id,
            item.order_id,
            item.item_id,
            item.item_code,
            item.item_name,
            item.uom,
            item.qty,
            item.unit_price,
            item.total_price,
            item.weight_kg,
            item.fulfillment_type || "READY_STOCK",
            item.mto_qty || 0,
            item.estimated_lead_days || 1
          );
        }

        // Only consume unchanged lines in the authenticated buyer's saved draft.
        let cartUpdate = {};
        if (activeShopCustomerId && authSession?.leadRow?.id) {
          const draft = readCart(authSession.leadRow.cart_snapshot);
          const remaining = draft.filter(row => aggregatedLines.get(row.item_id) !== row.qty);
          cartUpdate = {cart_version:cartVersion(remaining),cart_snapshot:remaining};
          if (remaining.length !== draft.length) saveCartSnapshot(authSession.leadRow.id, remaining);
        }
        try {
          if (activeShopCustomerId) {
            db.prepare(`
              UPDATE potential_customers
              SET status = 'CONVERTED',
                  converted_order_id = ?,
                  customer_id = COALESCE(?, customer_id),
                  last_active_at = ?
              WHERE shop_customer_id = ?
            `).run(
              orderNumber,
              resolvedCustomerId,
              new Date().toISOString(),
              activeShopCustomerId,
            );
          } else if (cleanEmail || cleanPhone) {
            db.prepare(`
              UPDATE potential_customers
              SET status = 'CONVERTED',
                  converted_order_id = ?,
                  customer_id = COALESCE(?, customer_id),
                  phone = COALESCE(NULLIF(?, ''), phone),
                  customer_name = COALESCE(NULLIF(?, ''), customer_name),
                  last_active_at = ?
              WHERE (LOWER(email) = ? AND email IS NOT NULL AND email != '')
                 OR (phone = ? AND phone IS NOT NULL AND phone != '')
            `).run(orderNumber, resolvedCustomerId, cleanPhone, cleanName, new Date().toISOString(), cleanEmail, cleanPhone);
          }
        } catch (convErr) {
          console.warn("[Shop API] Potential customer conversion sync note:", convErr);
        }
        const response = {
          success: true,
          data: {
            ...cartUpdate,
            order_id: orderId,
            order_number: orderNumber,
            subtotal,
            shipping_cost: shippingCost,
            total_amount: grandTotal,
            total_weight_kg: totalWeight,
            payment_method,
            payment_status: initialPaymentStatus,
            order_status: initialOrderStatus,
            items: resolvedItems,
            payment_instructions: paymentInstructions,
          },
        };
        const guestAccess = activeShopCustomerId ? null : owner.guestAccess || crypto.randomBytes(32).toString("base64url");
        if (guestAccess) {
          db.prepare("INSERT INTO shop_guest_order_access (order_id, token, expires_at) VALUES (?, ?, ?)")
            .run(orderId, guestAccess, Date.now() + SHOP_GUEST_ACCESS_MS);
        }
        const receipt = { response };
        storeCommandReceipt(db, receiptKey, "SHOP_CHECKOUT", req.body, 200, receipt);
        return { ...receipt, guestAccess };
      }).immediate();
      res.set("Cache-Control", "private, no-store");
      const guestAccess = result.guestAccess || owner.guestAccess;
      if (guestAccess) setGuestShopAccess(req, res, guestAccess);
      res.json(result.response);
    } catch (err: any) {
      if (err instanceof IdempotencyConflictError) {
        return res.status(409).json({
          success: false,
          code: err.code,
          error: "Data pesanan berubah. Tinjau kembali sebelum membuat pesanan baru.",
        });
      }
      if (err?.message?.startsWith("CHECKOUT_VALIDATION:")) {
        return res.status(400).json({
          success: false,
          error: err.message.replace("CHECKOUT_VALIDATION:", ""),
        });
      }
      console.error("[Shop API] Checkout error:", err);
      res.status(500).json({ success: false, error: "Checkout failed. Please try again." });
    }
  });
}
