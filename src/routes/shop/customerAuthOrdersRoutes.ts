import { cartProductSql } from "./shopCatalog.ts";
import { catalogPrice, purchaseIssue } from "../../utils/shopPurchase.ts";
import { IdempotencyConflictError, lookupCommandReceipt, storeCommandReceipt } from "../../services/production/commandReceiptService.ts";
import { shopOperationPattern, paymentInstructions } from "./shopPayment.ts";
import { randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import db from "../../db/database.ts";
import { replicateToPostgres } from "../../db/postgresBridge.ts";
import {
  SHOP_CUSTOMER_COOKIE_NAME,
  SHOP_SESSION_TTL_MS,
  ShopAuthError,
  authenticateWithSupabaseOAuth,
  buildCustomerSessionPayload, cartVersion,
  normalizeShopPhone,
  requestLoginOtp,
  requestRegisterOtp,
  resolveAuthenticatedShopCustomer,
  revokeShopCustomerSession,
  updateAuthenticatedCustomerProfile,
  verifyLoginOtp,
  verifyRegisterOtp,
} from "../../services/shopCustomerAuthService.ts";

function syncShopCustomerRecordToSupabase(customerData: any) {
  if (!customerData || (!customerData.id && !customerData.email)) return;
  const docId = String(customerData.id || customerData.email).replace(/\//g, "_");
  const safePayload = {
    id: customerData.id,
    shop_customer_id: customerData.shop_customer_id || customerData.id,
    supabase_user_id: customerData.supabase_user_id || null,
    potential_customer_id: customerData.potential_customer_id || null,
    erp_customer_id: customerData.erp_customer_id || null,
    customer_name: customerData.customer_name,
    email: customerData.email || null,
    phone: customerData.phone || null,
    company: customerData.company || "",
    auth_provider: customerData.auth_provider || "OTP",
    primary_auth_channel: customerData.primary_auth_channel || "WHATSAPP",
    verified_at: customerData.verified_at || null,
    profiling_consent: Boolean(customerData.profiling_consent),
    marketing_consent: Boolean(customerData.marketing_consent),
    updated_at: new Date().toISOString(),
    source: "PUBLIC_STOREFRONT",
  };
  void replicateToPostgres("shop_customers", docId, safePayload).catch((err) => {
    console.warn("[ShopAuth] Non-blocking Supabase replication notice:", err?.message || err);
  });
}

function isHttpsRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers["x-forwarded-proto"] === "https" ||
    process.env.NODE_ENV === "production"
  );
}

function getRequestIp(req: Request): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || null;
}

export function extractShopCustomerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && token !== "null" && token !== "undefined") {
      return token;
    }
  }
  const cookieToken = req.cookies?.[SHOP_CUSTOMER_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export const SHOP_GUEST_COOKIE = "shop_guest_access";
export const SHOP_GUEST_ACCESS_MS = 30 * 24 * 60 * 60 * 1000;

export function readGuestShopAccess(req: Request): string | null {
  const token: unknown = req.cookies?.[SHOP_GUEST_COOKIE];
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function setGuestShopAccess(req: Request, res: Response, token: string): void {
  res.cookie(SHOP_GUEST_COOKIE, token, {
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: "lax",
    path: "/api",
    maxAge: SHOP_GUEST_ACCESS_MS,
  });
}

export function shopProofOwner(req: Request, res?: Response): string | null {
  const session = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
  if (session) return `customer:${session.shopCustomer.id}`;
  const guest = readGuestShopAccess(req);
  if (guest) return `guest:${guest}`;
  if (!res) return null;
  const token = randomBytes(32).toString("base64url");
  setGuestShopAccess(req, res, token);
  return `guest:${token}`;
}

/** Bind a staged proof to the order in the same transaction as the order update. */
export function bindShopProof(req: Request, url: string, orderId: string): boolean {
  const assetId = /^\/api\/media\/(MED-[A-Z0-9-]+)$/i.exec(url)?.[1];
  const owner = shopProofOwner(req);
  return Boolean(assetId && owner && db.prepare(
    "UPDATE shop_payment_proof_owners SET order_id = ? WHERE asset_id = ? AND owner = ? AND (order_id IS NULL OR order_id = ?)",
  ).run(orderId, assetId, owner, orderId).changes === 1);
}

function canAccessShopOrder(req: Request, order: { id: string; shop_customer_id?: string | null }): boolean {
  const session = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
  if (order.shop_customer_id) return session?.shopCustomer?.id === order.shop_customer_id;
  const token = readGuestShopAccess(req);
  return Boolean(token && db.prepare(
    "SELECT 1 FROM shop_guest_order_access WHERE order_id = ? AND token = ? AND expires_at > ?",
  ).get(order.id, token, Date.now()));
}

function setShopCustomerCookie(req: Request, res: Response, token: string) {
  const isHttps = isHttpsRequest(req);
  res.cookie(SHOP_CUSTOMER_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? "none" : "lax",
    path: "/",
    maxAge: SHOP_SESSION_TTL_MS,
    ...(isHttps ? { partitioned: true } : {}),
  } as any);
}

function clearShopCustomerCookie(req: Request, res: Response) {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(SHOP_CUSTOMER_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? "none" : "lax",
    path: "/",
    ...(isHttps ? { partitioned: true } : {}),
  } as any);
}

function handleShopAuthError(res: Response, err: any, fallbackMessage: string) {
  if (err instanceof ShopAuthError) {
    return res.status(err.status).json({
      success: false,
      code: err.code,
      error: err.message,
      ...(err.meta || {}),
    });
  }
  console.error("[Shop Auth API Error]:", err);
  return res.status(500).json({
    success: false,
    code: "INTERNAL_ERROR",
    error: err?.message || fallbackMessage,
  });
}

export function registerCustomerAuthOrdersRoutes(shopRouter: Router) {
  shopRouter.get("/api/shop/mobile-config", (_req, res) => {
    const googleEnabled = process.env.SHOP_GOOGLE_ID_TOKEN_ENABLED === "true";
    const webClientId = process.env.VITE_GOOGLE_CLIENT_ID?.trim() || "";
    // Only the public Web audience may be returned to Credential Manager.
    const googleClientId = googleEnabled && /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(webClientId)
      ? webClientId : undefined;
    res.set("Cache-Control", "no-store").json({
      google_server_client_id: googleClientId,
      capabilities: {
        social_google: googleEnabled,
        google_id_token: googleEnabled,
        orders: true,
        orders_owner_scoped: true,
        rfq: true,
        durable_operations: true,
        checkout: true,
        payments: true,
        pickup: true,
        delivery: true,
        delivery_by_postal_code: true,
        wishlist: true,
        privacy: true,
      },
      pickup: {address: paymentInstructions.pickup_location},
      bank_transfer: paymentInstructions.bank_transfer,
    });
  });
  shopRouter.post("/api/track/activity", (req, res) => {
    try {
      const {
        session_id,
        customer_id,
        module,
        activity_type,
        title,
        details,
        page_url,
        user_agent,
      } = req.body;

      if (!session_id || !module || !activity_type || !title) {
        return res.status(400).json({ success: false, error: "Missing required fields" });
      }

      const activityId = `ACT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const now = new Date().toISOString();

      let resolvedLeadId: string | null = null;
      if (typeof customer_id === "string" && customer_id.trim()) {
        const cleanCid = customer_id.trim();
        const leadByIdOrShop = db
          .prepare(
            "SELECT id FROM potential_customers WHERE id = ? OR shop_customer_id = ? LIMIT 1",
          )
          .get(cleanCid, cleanCid) as any;
        resolvedLeadId = leadByIdOrShop?.id || null;
      }
      if (!resolvedLeadId) {
        const matched = db
          .prepare("SELECT id FROM potential_customers WHERE visitor_session_id = ? LIMIT 1")
          .get(session_id) as any;
        if (matched) {
          resolvedLeadId = matched.id;
        }
      }

      db.prepare(`
        INSERT INTO visitor_activities (
          id, session_id, customer_id, module, activity_type, title, details, page_url, user_agent, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        activityId,
        session_id,
        resolvedLeadId,
        module,
        activity_type,
        title,
        typeof details === "string" ? details : details ? JSON.stringify(details) : null,
        page_url || null,
        user_agent || null,
        now,
      );

      if (resolvedLeadId) {
        db.prepare(`
          UPDATE potential_customers
          SET last_active_at = ?,
              activity_count = COALESCE(activity_count, 0) + 1
          WHERE id = ?
        `).run(now, resolvedLeadId);
      }

      res.json({ success: true, activity_id: activityId });
    } catch (err: any) {
      console.error("[Shop API] Activity tracking error:", err);
      res.status(500).json({ success: false, error: err.message || "Failed to record activity" });
    }
  });

  shopRouter.get("/api/shop/customer-session", (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const token = extractShopCustomerToken(req);
      if (!token) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Sesi pelanggan tidak aktif. Silakan masuk atau daftar dengan OTP.",
        });
      }

      const authSession = resolveAuthenticatedShopCustomer(db, token);
      if (!authSession) {
        // A delayed session read must never clear a newer login cookie.
        return res.status(401).json({
          success: false,
          code: "SESSION_EXPIRED",
          error: "Sesi login telah berakhir atau dicabut. Silakan masuk kembali dengan OTP.",
        });
      }

      return res.json({
        success: true,
        data: buildCustomerSessionPayload(authSession.shopCustomer, authSession.leadRow),
        session_expires_at: authSession.sessionExpiresAt,
      });
    } catch (err: any) {
      console.error("[Shop API] Error fetching customer-session:", err);
      return res.status(500).json({
        success: false,
        error: err.message || "Gagal memuat sesi pelanggan.",
      });
    }
  });

  shopRouter.post("/api/shop/auth/register/request-otp", async (req, res) => {
    try {
      const result = await requestRegisterOtp(db, {
        ...(req.body || {}),
        requester_ip: getRequestIp(req),
      });
      return res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal mengirim kode OTP pendaftaran.");
    }
  });

  shopRouter.post("/api/shop/auth/register/verify-otp", (req, res) => {
    try {
      const result = verifyRegisterOtp(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memverifikasi kode OTP pendaftaran.");
    }
  });

  shopRouter.post("/api/shop/auth/login/request-otp", async (req, res) => {
    try {
      const result = await requestLoginOtp(db, {
        ...(req.body || {}),
        requester_ip: getRequestIp(req),
      });
      return res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal mengirim kode OTP masuk.");
    }
  });

  shopRouter.post("/api/shop/auth/login/verify-otp", (req, res) => {
    try {
      const result = verifyLoginOtp(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memverifikasi kode OTP masuk.");
    }
  });

  shopRouter.post("/api/shop/auth/oauth/exchange", async (req, res) => {
    try {
      const result = await authenticateWithSupabaseOAuth(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        is_new_account: result.isNewAccount,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(
        res,
        err,
        "Gagal menghubungkan akun Google dengan sesi Toko Pabrik.",
      );
    }
  });

  shopRouter.patch("/api/shop/customer-profile", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk akun diperlukan untuk memperbarui profil pelanggan.",
        });
      }

      const updatedCustomer = updateAuthenticatedCustomerProfile(
        db,
        authSession.shopCustomer.id,
        req.body || {},
      );
      syncShopCustomerRecordToSupabase(updatedCustomer);
      return res.json({
        success: true,
        data: updatedCustomer,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memperbarui profil pelanggan.");
    }
  });

  shopRouter.post("/api/shop/auth/logout", (req, res) => {
    try {
      const token = extractShopCustomerToken(req);
      const authSession = resolveAuthenticatedShopCustomer(db, token);
      if (authSession?.sessionId) {
        revokeShopCustomerSession(db, authSession.sessionId);
      }
      clearShopCustomerCookie(req, res);
      return res.json({ success: true });
    } catch (err: any) {
      clearShopCustomerCookie(req, res);
      return res.status(500).json({ success: false, error: err.message || "Logout failed" });
    }
  });

  shopRouter.post("/api/shop/customer-auth", (_req, res) => {
    return res.status(410).json({
      success: false,
      code: "OTP_REQUIRED",
      error:
        "Autentikasi langsung tanpa verifikasi OTP sudah dinonaktifkan. Silakan daftar atau masuk menggunakan kode OTP WhatsApp / Email.",
    });
  });

  shopRouter.post("/api/auth/consent", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk dengan akun terverifikasi OTP diperlukan untuk mengubah persetujuan privasi.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const { marketing, profiling } = req.body || {};
      const now = new Date().toISOString();
      const newMarketing =
        marketing !== undefined ? (marketing ? 1 : 0) : shopCustomer.marketing_consent;
      const newProfiling =
        profiling !== undefined ? (profiling ? 1 : 0) : shopCustomer.profiling_consent;

      db.transaction(() => {
        if (shopCustomer.profiling_consent === 1 && newProfiling === 0) {
          db.prepare(`
            UPDATE shop_customers
            SET profiling_consent = 0,
                marketing_consent = ?,
                consent_withdrawn_at = ?,
                updated_at = ?
            WHERE id = ?
          `).run(newMarketing, now, now, shopCustomer.id);

          if (leadRow?.id) {
            db.prepare(`
              UPDATE potential_customers
              SET profiling_consent = 0,
                  marketing_consent = ?,
                  consent_withdrawn_at = ?,
                  scout_summary = 'Data dianonimkan atas penarikan persetujuan profiling (UU PDP No. 27/2022)',
                  scout_sources = '[]',
                  sources_json = '[]',
                  key_talking_points = '[]',
                  scout_confidence = 'LOW'
              WHERE id = ?
            `).run(newMarketing, now, leadRow.id);

            db.prepare(`
              INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, withdrawn_at)
              VALUES (?, ?, 'PROFILING', 0, 'v1.0', ?)
            `).run(`CST-${Date.now()}-WITHDRAW`, leadRow.id, now);
          }
        } else {
          db.prepare(`
            UPDATE shop_customers
            SET profiling_consent = ?,
                marketing_consent = ?,
                updated_at = ?
            WHERE id = ?
          `).run(newProfiling, newMarketing, now, shopCustomer.id);

          if (leadRow?.id) {
            db.prepare(`
              UPDATE potential_customers
              SET profiling_consent = ?,
                  marketing_consent = ?
              WHERE id = ?
            `).run(newProfiling, newMarketing, leadRow.id);

            db.prepare(`
              INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
              VALUES (?, ?, 'PROFILING', ?, 'v1.0', ?)
            `).run(`CST-${Date.now()}-UPDATE`, leadRow.id, newProfiling, now);
          }
        }
      })();

      return res.json({
        success: true,
        message: "Preferensi persetujuan privasi berhasil diperbarui.",
        consent_state: {
          marketing: Boolean(newMarketing),
          profiling: Boolean(newProfiling),
        },
      });
    } catch (err: any) {
      console.error("[Shop API] Error updating consent:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.post("/api/auth/erasure-request", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk dengan akun terverifikasi OTP diperlukan untuk penghapusan data pribadi.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "Permohonan mandiri penghapusan data";

      const now = new Date().toISOString();
      const requestId = `ERA-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

      db.transaction(() => {
        const targetAuditId = leadRow?.id || shopCustomer.id;
        db.prepare(`
          INSERT INTO erasure_requests (id, customer_id, reason, requested_at, status, completed_at, propagated_tables)
          VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?)
        `).run(
          requestId,
          targetAuditId,
          reason,
          now,
          now,
          JSON.stringify([
            "shop_customers",
            "shop_customer_sessions",
            "shop_customer_otps",
            "potential_customers",
            "visitor_activities",
            "customer_consents",
            "outreach_activities",
          ]),
        );

        if (leadRow?.id) {
          db.prepare(`
            DELETE FROM visitor_activities
            WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL AND session_id != '')
          `).run(leadRow.id, leadRow.visitor_session_id || "");

          db.prepare(`DELETE FROM outreach_activities WHERE customer_id = ?`).run(leadRow.id);
          db.prepare(`DELETE FROM customer_consents WHERE customer_id = ?`).run(leadRow.id);
          db.prepare(`DELETE FROM potential_customers WHERE id = ?`).run(leadRow.id);
        }

        db.prepare(`DELETE FROM shop_customer_sessions WHERE shop_customer_id = ?`).run(
          shopCustomer.id,
        );
        db.prepare(
          `DELETE FROM shop_customer_otps WHERE shop_customer_id = ? OR target_normalized IN (?, ?)`,
        ).run(
          shopCustomer.id,
          shopCustomer.email_normalized || "",
          shopCustomer.phone_normalized || "",
        );
        db.prepare(`DELETE FROM shop_customers WHERE id = ?`).run(shopCustomer.id);
      })();

      clearShopCustomerCookie(req, res);

      return res.json({
        success: true,
        request_id: requestId,
        status: "COMPLETED",
        message: "Data pribadi dan seluruh jejak penelusuran berhasil dihapus permanen sesuai hak UU PDP.",
      });
    } catch (err: any) {
      console.error("[Shop API] Erasure request error:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.post("/api/shop/customer-cart-sync", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Sesi pelanggan tidak aktif.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const { cart_items, customer_id, cart_version } = req.body || {};
      if (!leadRow?.id || (customer_id != null && shopCustomer.id !== customer_id))
        return res.status(409).json({error:"Muat ulang sesi pelanggan."});
      if (!Array.isArray(cart_items)) return res.status(400).json({error:"Keranjang tidak valid."});
      const totals = new Map<string,number>();
      for (const row of cart_items) {
        const id = row?.item_id ?? row?.product?.id;
        if (typeof id !== "string" || !id || (row.product?.id && row.product.id !== id) ||
            !Number.isSafeInteger(row.qty) || row.qty < 1)
          return res.status(400).json({error:"Produk atau jumlah tidak valid."});
        totals.set(id,(totals.get(id) ?? 0) + row.qty);
      }
      const result = db.transaction(() => {
        const lookup = db.prepare(cartProductSql);
        const snapshot: CartLine[] = [];
        for (const [id,qty] of totals) {
          const item = lookup.get(id) as any;
          if (!item) return {status:400,body:{error:"Produk tidak tersedia di katalog."}};
          const issue = purchaseIssue(item,qty);
          const price = catalogPrice(item);
          if (issue || !Number.isSafeInteger(price*qty))
            return {status:400,body:{error:issue || "Nilai tidak valid."}};
          snapshot.push({item_id:id,item_code:item.item_code,name:item.name,qty,uom:item.uom,
            price,total:price*qty,image_url:item.image_url});
        }
        const current = readCart((db.prepare("SELECT cart_snapshot FROM potential_customers WHERE id=?").get(leadRow.id) as any).cart_snapshot);
        const version = cartVersion(snapshot);
        if (cart_version != null && cart_version !== cartVersion(current) && version !== cartVersion(current))
          return {status:409,body:{error:"Draf ERP berubah. Muat ulang sebelum menyinkronkan.",cart_snapshot:current,cart_version:cartVersion(current)}};
        saveCartSnapshot(leadRow.id,snapshot);
        return {status:200,body:{success:true,cart_snapshot:snapshot,cart_version:version}};
      })();
      return res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error("[Shop API] Error syncing cart snapshot:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.get("/api/shop/customer-orders", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk untuk melihat daftar pesanan Anda.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const ownedOnly = req.query.scope === "owned";
      const email = shopCustomer.email_normalized || "";
      const phoneNormalized = shopCustomer.phone_normalized || "";
      const phoneSuffix = phoneNormalized.length >= 8 ? phoneNormalized.slice(-9) : "";
      const erpCustomerId = shopCustomer.erp_customer_id || leadRow?.customer_id || "";

      const conditions: string[] = ["o.shop_customer_id = ?"];
      const params: any[] = [shopCustomer.id];

      if (erpCustomerId) {
        conditions.push("o.customer_id = ?");
        params.push(erpCustomerId);
      }
      if (leadRow?.converted_order_id) {
        conditions.push("o.order_number = ?");
        params.push(String(leadRow.converted_order_id).trim());
      }
      if (!ownedOnly && email) {
        conditions.push("LOWER(TRIM(COALESCE(o.customer_email, ''))) = ?");
        params.push(email);
      }
      if (!ownedOnly && phoneSuffix) {
        conditions.push(
          "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(o.customer_phone, ''), '-', ''), ' ', ''), '+', ''), '(', '') LIKE ?",
        );
        params.push(`%${phoneSuffix}`);
      }

      const sql = `
        SELECT o.*
        FROM shop_orders o
        WHERE ${conditions.join(" OR ")}
        ORDER BY o.created_at DESC
      `;

      const orders = db.prepare(sql).all(...params) as any[];
      const verifiedOrders = orders.filter((ord) => {
        if (ord.shop_customer_id === shopCustomer.id) return true;
        if (ownedOnly && ord.shop_customer_id) return false;
        if (erpCustomerId && ord.customer_id === erpCustomerId) return true;
        if (leadRow?.converted_order_id && ord.order_number === leadRow.converted_order_id) {
          return true;
        }
        if (ownedOnly) return false;
        if (email && String(ord.customer_email || "").trim().toLowerCase() === email) {
          return true;
        }
        if (phoneNormalized && normalizeShopPhone(ord.customer_phone) === phoneNormalized) {
          return true;
        }
        return false;
      });

      if (verifiedOrders.length === 0) {
        return res.json({ success: true, data: [], ...(ownedOnly ? { scope: "owned" } : {}) });
      }

      const orderIds = verifiedOrders.map((o) => o.id);
      const orderPlaceholders = orderIds.map(() => "?").join(", ");
      const allItems = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id IN (${orderPlaceholders})
      `).all(...orderIds) as any[];

      const itemsByOrderId = new Map<string, any[]>();
      for (const item of allItems) {
        const list = itemsByOrderId.get(item.order_id) || [];
        list.push(item);
        itemsByOrderId.set(item.order_id, list);
      }


      const enriched = verifiedOrders.map((ord) => ({
        ...ord,
        items: itemsByOrderId.get(ord.id) || [],
        payment_instructions: paymentInstructions,
      }));

      res.json({
        success: true,
        data: enriched,
        ...(ownedOnly ? { scope: "owned" } : {}),
      });
    } catch (err: any) {
      console.error("[Shop API] Error fetching customer orders:", err);
      res.status(500).json({
        success: false,
        error: err.message || "Gagal memuat riwayat pesanan pelanggan.",
      });
    }
  });

  shopRouter.get("/api/shop/orders/:orderNumber", (req, res) => {
    try {
      const { orderNumber } = req.params;
      const order = db.prepare(`
        SELECT * FROM shop_orders WHERE order_number = ? OR id = ?
      `).get(orderNumber, orderNumber) as any;

      if (!order) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }

      res.set("Cache-Control", "private, no-store");
      if (!canAccessShopOrder(req, order)) {
        return res.json({
          success: true,
          data: {
            order_number: order.order_number,
            order_status: order.order_status,
            tracking_only: true,
          },
        });
      }

      const items = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id = ?
      `).all(order.id);


      res.json({
        success: true,
        data: {
          ...order,
          items,
          payment_instructions: paymentInstructions,
        },
      });
    } catch (err: any) {
      console.error("[Shop API] Tracking error:", err);
      res.status(500).json({ success: false, error: "Failed to fetch order details" });
    }
  });

  shopRouter.post("/api/shop/orders/:orderNumber/confirm-payment", (req, res) => {
    try {
      const { orderNumber } = req.params;
      const { payment_ref, payment_proof_url, sender_name } = req.body;

      const order = db.prepare(`
        SELECT * FROM shop_orders WHERE order_number = ? OR id = ?
      `).get(orderNumber, orderNumber) as any;

      if (!order) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }

      if (!canAccessShopOrder(req, order)) {
        return res.status(403).json({ success: false, error: "Akses pesanan tidak terverifikasi." });
      }
      const operation = req.get("Idempotency-Key");
      const owner = shopProofOwner(req);
      if(operation && (!owner?.startsWith("customer:") || !shopOperationPattern.test(operation))) return res.status(400).json({error:"ID pembayaran tidak valid."});
      const key = operation ? `SHOP_PAYMENT:${owner}:${operation.toLowerCase()}` : null;
      const payload = {order:order.id,body:req.body};
      if (lookupCommandReceipt(db,key,"SHOP_PAYMENT",payload)) return res.json({success:true,data:{accepted:true}});
      if (!payment_proof_url && !String(payment_ref || "").trim()) return res.status(400).json({error:"Sertakan referensi atau bukti pembayaran."});
      if (["CANCELLED", "COMPLETED"].includes(order.order_status) ||
          ["PAID", "VERIFIED"].includes(order.payment_status)) {
        return res.status(409).json({ success: false, error: "Status pesanan sudah final. Muat ulang pesanan." });
      }
      if (payment_proof_url && (
        typeof payment_proof_url !== "string" ||
        !/^\/api\/media\/MED-[A-Z0-9-]+$/i.test(payment_proof_url)
      )) {
        return res.status(400).json({ success: false, error: "Bukti pembayaran tidak valid." });
      }

      const resolvedRef =
        payment_ref && String(payment_ref).trim()
          ? String(payment_ref).trim()
          : sender_name && String(sender_name).trim()
          ? `Transfer a.n. ${String(sender_name).trim()}`
          : order.payment_ref || "Konfirmasi pembayaran dikirim pelanggan";

      const saved = db.transaction(() => {
        if (lookupCommandReceipt(db,key,"SHOP_PAYMENT",payload)) return true;
        const current = db.prepare("SELECT payment_status, order_status, payment_proof_url, payment_ref FROM shop_orders WHERE id=?").get(order.id) as typeof order;
        if (["PAID","VERIFIED"].includes(current.payment_status) || ["COMPLETED","CANCELLED"].includes(current.order_status)) return false;
        if (current.payment_status === "AWAITING_VERIFICATION" && (current.payment_proof_url !== (payment_proof_url || null) || current.payment_ref !== resolvedRef))
          throw new IdempotencyConflictError("Payment submitted");
        if (payment_proof_url && !bindShopProof(req, payment_proof_url, order.id)) return false;
        db.prepare(`
          UPDATE shop_orders
          SET payment_ref = ?,
              payment_proof_url = COALESCE(?, payment_proof_url),
              payment_status = CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'AWAITING_VERIFICATION' END,
              order_status = CASE WHEN order_status IN ('PROCESSING', 'DISPATCHED', 'COMPLETED') THEN order_status ELSE 'PAYMENT_SUBMITTED' END
          WHERE id = ?
        `).run(
          resolvedRef,
          payment_proof_url || null,
          order.id
        );
        storeCommandReceipt(db,key,"SHOP_PAYMENT",payload,200,{accepted:true});
        return true;
      }).immediate();
      if (!saved) {
        return res.status(400).json({ success: false, error: "Unggah bukti pembayaran melalui akun atau browser ini." });
      }

      const updatedOrder = db.prepare(`SELECT * FROM shop_orders WHERE id = ?`).get(order.id) as any;
      const items = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id = ?
      `).all(order.id);

      res.json({
        success: true,
        message: "Konfirmasi dan bukti pembayaran berhasil disimpan. Tim Finance sedang memverifikasi.",
        data: {
          ...updatedOrder,
          accepted:true,
          items,
        },
      });
    } catch (err: any) {
      if(err instanceof IdempotencyConflictError) return res.status(409).json({error:"Konfirmasi sudah diproses. Muat ulang pesanan."});
      console.error("[Shop API] Payment confirm error:", err);
      res.status(500).json({ success: false, error: "Failed to confirm payment" });
    }
  });
}

type CartLine = {item_id:string; item_code:string;name:string;qty:number;uom:string;price:number;total:number;image_url:string|null};
export function readCart(raw: string|null): CartLine[] {
  try {
    const rows = JSON.parse(raw || "[]");
    return Array.isArray(rows) ? rows.filter(row=>row && typeof row === "object") : [];
  } catch {return [];}
}

export function saveCartSnapshot(leadId:string, snapshot:CartLine[]) {
  db.prepare(`UPDATE potential_customers SET cart_snapshot=?,cart_total_value=?,cart_total_items=?,last_active_at=? WHERE id=?`)
    .run(JSON.stringify(snapshot), snapshot.reduce((sum,row)=>sum+(Number(row.total)||0),0),
      snapshot.reduce((sum,row)=>sum+(Number(row.qty)||0),0), new Date().toISOString(),leadId);
}
