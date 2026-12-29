import { IdempotencyConflictError, lookupCommandReceipt, storeCommandReceipt } from "../services/production/commandReceiptService.ts";
import {shopOperationPattern} from "./shop/shopPayment.ts";
import { Router } from "express";
import multer from "multer";
import path from "path";
import { uploadsDirectory } from "../config/storagePaths.ts";
import fs from "fs";
import crypto from "crypto";
import rateLimit from "express-rate-limit";
import db from "../db/database.ts";
import { hybridDb } from "../db/hybridDbAdapter.ts";
import { shopProofOwner } from "./shop/customerAuthOrdersRoutes.ts";
import type { AuthenticatedRequest } from "../middleware/auth.ts";
import { scheduleImmediateWriteThrough } from "../services/outboxService.ts";

export const uploadRouter = Router();

const uploadRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 45, // 45 files per minute
  message: { success: false, error: "Too many upload requests. Please wait a minute before retrying." },
  standardHeaders: true,
  legacyHeaders: false,
  validate: {
    xForwardedForHeader: false,
    forwardedHeader: false,
    default: true,
  },
});

// Ensure uploads folder exists (used as secondary local disk cache)
const uploadsDir = uploadsDirectory;
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const ALLOWED_MIMETYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "application/pdf",
]);

const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ".pdf",
]);

// Ensure media_assets table exists even if upload route runs before migration
function ensureMediaAssetsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER DEFAULT 0,
      data_base64 TEXT NOT NULL,
      prefix TEXT DEFAULT 'uploads',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_media_assets_filename ON media_assets(filename);
  `);
}

async function persistMediaAsset(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  prefix?: string;
  proofOwner?: string;
  proofKey?: string;
}) {
  ensureMediaAssetsTable();

  const id = `MED-${Date.now()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const cleanFilename = params.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || `${id}.webp`;
  const cleanMime = params.mimeType || "image/webp";
  const prefix = (params.prefix || "uploads").replace(/[^a-zA-Z0-9_-]/g, "_");
  const dataBase64 = params.buffer.toString("base64");
  const createdAt = new Date().toISOString();

  const existing = db.transaction(() => {
    const receipt = lookupCommandReceipt<{proof_id:string}>(db,params.proofKey,"SHOP_PROOF",{dataBase64});
    if(receipt) return receipt.body.proof_id;
    db.prepare(`
      INSERT INTO media_assets (id, filename, mime_type, size_bytes, data_base64, prefix, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanFilename, cleanMime, params.buffer.length, dataBase64, prefix, createdAt);
    if (params.proofOwner) {
      db.prepare("INSERT INTO shop_payment_proof_owners (asset_id, owner) VALUES (?, ?)")
        .run(id, params.proofOwner);
      storeCommandReceipt(db,params.proofKey,"SHOP_PROOF",{dataBase64},200,{proof_id:id});
    }
    return null;
  }).immediate();
  if(existing) return {id:existing,url:`/api/media/${existing}`,filename:cleanFilename,size:params.buffer.length,mimetype:cleanMime};

  // Trigger fast outbox flush & direct Cloud SSOT write-through
  scheduleImmediateWriteThrough();
  if (prefix !== "proof") void hybridDb
    .write("media_assets", id, {
      id,
      filename: cleanFilename,
      mime_type: cleanMime,
      size_bytes: params.buffer.length,
      data_base64: dataBase64,
      prefix,
      created_at: createdAt,
    })
    .catch((err) => {
      console.warn("[MediaAssets] Non-fatal direct Cloud SSOT sync note:", err?.message || err);
    });

  return {
    id,
    url: `/api/media/${id}`,
    filename: cleanFilename,
    size: params.buffer.length,
    mimetype: cleanMime,
  };
}

// Multer Disk Storage Configuration
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const timestamp = Date.now();
    const randomHex = crypto.randomBytes(8).toString("hex");
    let ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      ext = file.mimetype === "application/pdf" ? ".pdf" : file.mimetype === "image/webp" ? ".webp" : ".jpg";
    }
    const safeBaseName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20) || "doc";
    cb(null, `${safeBaseName}_${timestamp}_${randomHex}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB max limit
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_EXTENSIONS.has(ext) && ALLOWED_MIMETYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("File type rejected. Only JPG, PNG, WEBP, AVIF, and PDF documents are permitted."));
    }
  },
});

// Preset catalogue photos for standard concrete products
export const PRESET_CATALOG_IMAGES = [
  {
    category: "Batako",
    name: "Batako Press Semen Pasir Super K-200",
    url: "https://images.unsplash.com/photo-1590069261209-f8e9b8642343?w=800&auto=format&fit=crop&q=80",
    description: "Batako pres semen abu batu padat untuk dinding dan pagar",
  },
  {
    category: "Batako",
    name: "Batako Buntu / Solid Block Heavy Duty",
    url: "https://images.unsplash.com/photo-1584463623578-3062b88137f4?w=800&auto=format&fit=crop&q=80",
    description: "Batako tanpa rongga kuat tekan tinggi",
  },
  {
    category: "Paving",
    name: "Paving Block Hexagon / Segi Enam K-300",
    url: "https://images.unsplash.com/photo-1588880331179-bc9b93a8cb5e?w=800&auto=format&fit=crop&q=80",
    description: "Paving hexagon abu-abu dan merah untuk pelataran parkir",
  },
  {
    category: "Paving",
    name: "Paving Block Truepave Bata 20x10x6 cm K-300",
    url: "https://images.unsplash.com/photo-1589939705384-5185137a7f0f?w=800&auto=format&fit=crop&q=80",
    description: "Paving persegi panjang interlocking jalan perumahan & trotoar",
  },
  {
    category: "Drainase",
    name: "Saluran Drainase U-Ditch Beton Precast 40x40x120",
    url: "https://images.unsplash.com/photo-1541888946425-d0fbb180ef6f?w=800&auto=format&fit=crop&q=80",
    description: "Saluran drainase U-ditch pracetak dengan cover tutup",
  },
  {
    category: "Kanstin",
    name: "Kanstin Taman / Curbstone Beton 40x20x10 cm",
    url: "https://images.unsplash.com/photo-1513694203232-719a280e022f?w=800&auto=format&fit=crop&q=80",
    description: "Pembatas trotoar dan taman jalan perumahan",
  },
  {
    category: "Buis Beton",
    name: "Buis Beton Sumur / Pipa Gorong-gorong Diameter 80 cm",
    url: "https://images.unsplash.com/photo-1504307651254-35680f356dfd?w=800&auto=format&fit=crop&q=80",
    description: "Pipa sumur resapan dan gorong-gorong drainase silinder",
  },
  {
    category: "Roster",
    name: "Roster Beton Minimalis Motif Silang Bintang",
    url: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=800&auto=format&fit=crop&q=80",
    description: "Ventilasi udara roster dinding estetik arsitektural",
  },
];

/**
 * GET /api/upload/presets
 * Returns curated high-resolution preset photos for concrete catalog
 */
uploadRouter.get("/api/upload/presets", (_req, res) => {
  res.json({
    success: true,
    data: PRESET_CATALOG_IMAGES,
  });
});

/**
 * GET /api/media/:id
 * Serves permanently stored media assets from SQLite / Cloud SSOT
 */
uploadRouter.get("/api/media/:id", async (req, res) => {
  try {
    ensureMediaAssetsTable();
    const lookupKey = String(req.params.id || "").trim();
    if (!lookupKey) {
      return res.status(400).json({ success: false, error: "Media ID is required" });
    }

    let row = db
      .prepare("SELECT id, filename, mime_type, data_base64, prefix FROM media_assets WHERE id = ? OR filename = ? LIMIT 1")
      .get(lookupKey, lookupKey) as any;

    if (!row) {
      // Cloud SSOT fallback lookup if local cache was wiped
      const cloudRow = await hybridDb.readDoc<any>("media_assets", lookupKey).catch(() => null);
      if (cloudRow && cloudRow.data_base64) {
        row = cloudRow;
        try {
          db.prepare(`
            INSERT OR IGNORE INTO media_assets (id, filename, mime_type, size_bytes, data_base64, prefix, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            cloudRow.id || lookupKey,
            cloudRow.filename || lookupKey,
            cloudRow.mime_type || "image/webp",
            Number(cloudRow.size_bytes || 0),
            cloudRow.data_base64,
            cloudRow.prefix || "uploads",
            cloudRow.created_at || new Date().toISOString(),
          );
        } catch {}
      }
    }

    if (!row || !row.data_base64) {
      return res.status(404).json({ success: false, error: "Media asset not found" });
    }

    const privateProof = row.prefix === "proof";
    if (privateProof) {
      const role = (req as AuthenticatedRequest).userRole;
      const financeStaff = ["FINANCE", "FC", "ADMIN", "GOD_MODE"].includes(String(role));
      const owner = shopProofOwner(req);
      const ownsProof = owner && db.prepare(
        "SELECT 1 FROM shop_payment_proof_owners WHERE asset_id = ? AND owner = ?",
      ).get(row.id, owner);
      if (!financeStaff && !ownsProof) return res.status(404).end();
    }

    const buffer = Buffer.from(row.data_base64, "base64");
    const mimeType = row.mime_type || "image/webp";

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", privateProof ? "private, no-store" : "public, max-age=31536000, immutable");
    if (mimeType === "application/pdf") {
      res.setHeader("Content-Disposition", `inline; filename="${row.filename || "document.pdf"}"`);
    }
    return res.send(buffer);
  } catch (err: any) {
    console.error("[Media API] Serve error:", err);
    return res.status(500).json({ success: false, error: "Failed to load media asset" });
  }
});

/**
 * Shared multipart handler for /api/upload and /api/media/upload
 */
const handleMultipartUpload = async (req: any, res: any) => {
  try {
    const files = req.files as Express.Multer.File[];
    const singleFile = req.file || (files && files.length > 0 ? files[0] : null);

    if (!singleFile) {
      return res.status(400).json({
        success: false,
        error: "No file was uploaded in request payload",
      });
    }

    const buffer = fs.readFileSync(singleFile.path);
    const prefix = typeof req.body?.prefix === "string" ? req.body.prefix : "uploads";
    const persisted = await persistMediaAsset({
      buffer,
      filename: singleFile.filename,
      mimeType: singleFile.mimetype,
      prefix,
    });

    const fullUrl = `${req.protocol}://${req.get("host")}${persisted.url}`;

    return res.json({
      success: true,
      id: persisted.id,
      url: persisted.url,
      fileUrl: persisted.url,
      legacyUrl: `/uploads/${singleFile.filename}`,
      fullUrl,
      filename: persisted.filename,
      originalName: singleFile.originalname,
      size: persisted.size,
      mimetype: persisted.mimetype,
    });
  } catch (err: any) {
    console.error("[Upload API] Unexpected error:", err);
    return res.status(500).json({
      success: false,
      error: err?.message || "Internal server error during upload handling",
    });
  }
};

const multerMiddleware = (req: any, res: any, next: any) => {
  upload.any()(req, res, (err) => {
    if (err) {
      console.error("[Upload API] Multer error:", err);
      return res.status(400).json({
        success: false,
        error: err.message || "Failed to process file upload",
      });
    }
    next();
  });
};

uploadRouter.post("/api/upload", uploadRateLimiter, multerMiddleware, handleMultipartUpload);
uploadRouter.post("/api/media/upload", uploadRateLimiter, multerMiddleware, handleMultipartUpload);

const paymentProofLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Terlalu banyak unggahan bukti. Coba lagi dalam satu jam." },
});

function sniffImageMime(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Bukti bayar pelanggan (publik, sempit): gambar saja, maks 5 MB, isi berkas diperiksa. */
uploadRouter.post("/api/shop/payment-proofs", paymentProofLimiter, async (req, res) => {
  const encoded = String(req.body?.dataUrl || "").match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/)?.[1];
  const buffer = encoded ? Buffer.from(encoded, "base64") : null;
  const mimeType = buffer ? sniffImageMime(buffer) : null;
  if (!buffer || !mimeType || buffer.length > 5 * 1024 * 1024) {
    return res.status(400).json({ success: false, error: "Gunakan foto JPG, PNG, atau WebP maksimal 5 MB." });
  }
  try {
    const filename = `proof_${crypto.randomBytes(8).toString("hex")}.${mimeType.split("/")[1]}`;
    const proofOwner = shopProofOwner(req, res);
    if (!proofOwner) return res.status(401).end();
    const operation = req.get("Idempotency-Key");
    if(operation && (!proofOwner.startsWith("customer:") || !shopOperationPattern.test(operation))) return res.status(400).json({error:"ID unggahan tidak valid."});
    const proofKey = operation ? `SHOP_PROOF:${proofOwner}:${operation.toLowerCase()}` : undefined;
    const saved = await persistMediaAsset({ buffer, filename, mimeType, prefix: "proof", proofOwner,proofKey });
    return res.json({ success: true, id: saved.id, proof_id:saved.id, url: saved.url });
  } catch (err) {
    if(err instanceof IdempotencyConflictError) return res.status(409).json({error:"Bukti pembayaran berubah."});
    console.error("[Payment proof] Upload error:", err);
    return res.status(500).json({ success: false, error: "Bukti belum dapat disimpan. Coba lagi." });
  }
});

/**
 * POST /api/upload/base64
 * Uploads client-optimized base64 Data URLs and persists them permanently in DB + Cloud SSOT
 */
uploadRouter.post("/api/upload/base64", uploadRateLimiter, async (req, res) => {
  try {
    const { dataUrl, filename, prefix = "img" } = req.body;

    if (!dataUrl || typeof dataUrl !== "string") {
      return res.status(400).json({
        success: false,
        error: "dataUrl is required and must be a valid string",
      });
    }

    // Parse Data URL e.g. "data:image/webp;base64,AAAA..."
    const matches = dataUrl.match(/^data:([A-Za-z0-9.+/-]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return res.status(400).json({
        success: false,
        error: "Invalid data URL format",
      });
    }

    const mimeType = matches[1].toLowerCase();
    if (!ALLOWED_MIMETYPES.has(mimeType)) {
      return res.status(400).json({
        success: false,
        error: "File type rejected. Only JPG, PNG, WEBP, AVIF, and PDF documents are permitted.",
      });
    }

    const base64Data = matches[2];
    const buffer = Buffer.from(base64Data, "base64");
    if (buffer.length > 10 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: "File size exceeds 10MB maximum limit.",
      });
    }

    const ext = mimeType.includes("webp")
      ? ".webp"
      : mimeType.includes("png")
      ? ".png"
      : mimeType.includes("avif")
      ? ".avif"
      : mimeType.includes("pdf")
      ? ".pdf"
      : ".jpg";

    const timestamp = Date.now();
    const randomHex = crypto.randomBytes(6).toString("hex");
    const safeName = (filename ? filename.replace(/\.[^/.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_") : prefix) || "upload";
    const finalFilename = `${safeName}_${timestamp}_${randomHex}${ext}`;

    // Best-effort secondary disk cache write
    try {
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }
      fs.writeFileSync(path.join(uploadsDir, finalFilename), buffer);
    } catch {}

    const persisted = await persistMediaAsset({
      buffer,
      filename: finalFilename,
      mimeType,
      prefix,
    });

    return res.json({
      success: true,
      id: persisted.id,
      url: persisted.url,
      fileUrl: persisted.url,
      legacyUrl: `/uploads/${finalFilename}`,
      filename: persisted.filename,
      size: persisted.size,
      mimetype: persisted.mimetype,
    });
  } catch (err: any) {
    console.error("[Upload API] Base64 upload error:", err);
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to process base64 upload",
    });
  }
});
