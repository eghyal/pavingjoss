import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { requireRole } from "./auth.ts";
import { getAppOrigin } from "../config/appOrigin.ts";

export type CspMode = "report-only" | "enforce";

export interface CspViolationRecord {
  receivedAt: string;
  documentUri: string;
  violatedDirective: string;
  blockedUri: string;
  sourceFile?: string;
}

const cspViolationLog: CspViolationRecord[] = [];
const MAX_CSP_LOG_ENTRIES = 100;

export function getCspMode(): CspMode {
  const raw = String(process.env.CSP_MODE || "report-only").trim().toLowerCase();
  return raw === "enforce" ? "enforce" : "report-only";
}

function getConfiguredAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawList = [
    getAppOrigin() || "",
    ...(process.env.ALLOWED_ORIGINS || "").split(","),
  ];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

export function isOriginAllowed(
  origin: string | undefined,
  requestHost?: string,
): boolean {
  if (!origin) return true; // Non-browser / same-origin navigation without Origin header
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.origin !== origin || parsed.username || parsed.password) return false;
  const hostname = parsed.hostname.toLowerCase();
  const configured = getConfiguredAllowedOrigins();
  if (configured.has(parsed.origin.toLowerCase())) return true;
  if (process.env.NODE_ENV !== "production" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return true;

  // An explicit deployment allowlist overrides any forwarded host value.
  if (configured.size > 0) return false;
  return Boolean(requestHost && parsed.host.toLowerCase() === requestHost.trim().toLowerCase());

}

export function createStrictCorsMiddleware() {
  return cors((req, callback) => {
    const origin = req.headers.origin;
    const host =
      (req.headers["x-forwarded-host"] as string | undefined) ||
      req.headers.host;

    if (isOriginAllowed(origin, host)) {
      return callback(null, {
        origin: origin || true,
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
          "Content-Type",
          "Authorization",
          "X-Requested-With",
          "Idempotency-Key",
          "X-Idempotency-Key",
          "X-Mobile-Outbox",
          "X-Mobile-OS",
          "X-User-Email",
          "X-Document-Token",
          "X-Client-Platform",
        ],
        maxAge: 600,
      });
    }

    return callback(null, { origin: false });
  });
}

export function createSecurityHeadersMiddleware(): express.RequestHandler[] {
  const cspMode = getCspMode();
  const isReportOnly = cspMode !== "enforce";

  const cspDirectives: Record<string, string[]> = {
    defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      "blob:",
      "https://cdn.jsdelivr.net",
      "https://www.youtube.com",
      "https://s.ytimg.com",
      "https://accounts.google.com",
    ],
    workerSrc: ["'self'", "blob:"],
    styleSrc: [
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
      "https://accounts.google.com",
    ],
    fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
    imgSrc: ["'self'", "data:", "blob:", "https:"],
    mediaSrc: ["'self'", "blob:", "data:", "https:"],
    connectSrc: ["'self'", "https:", "wss:", "ws:", "blob:", "data:"],
    frameSrc: [
      "'self'",
      "https://accounts.google.com",
      "https://www.youtube.com",
      "https://www.youtube-nocookie.com",
    ],
    frameAncestors: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    reportUri: ["/api/security/csp-report"],
  };

  const helmetMw = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      reportOnly: isReportOnly,
      directives: cspDirectives,
    },
    frameguard: { action: "sameorigin" },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });

  const permissionsPolicyMw = (
    _req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(self), display-capture=(self), geolocation=(self), payment=()",
    );
    res.setHeader("X-CSP-Mode", cspMode);
    next();
  };

  return [helmetMw, permissionsPolicyMw];
}

/**
 * CSRF Guard for Cookie-Authenticated State-Changing Requests.
 * Requests bearing an explicit Authorization: Bearer header are immune to ambient cookie CSRF.
 * Cookie-only mutations must match an allowed Origin/Host OR supply X-Requested-With.
 */
export function csrfOriginGuardMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.path.startsWith("/api/")) return next();
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
    return next();
  }
  if (
    req.path === "/api/security/csp-report" ||
    req.path === "/api/auth/login" ||
    req.path === "/api/auth/register" ||
    req.path.startsWith("/api/public/")
  ) {
    return next();
  }

  const hasBearer =
    typeof req.headers.authorization === "string" &&
    req.headers.authorization.startsWith("Bearer ");
  if (hasBearer) {
    return next();
  }

  const hasAuthCookie = Boolean(req.cookies?.auth_token || req.cookies?.shop_customer_token);
  if (!hasAuthCookie) {
    return next();
  }

  const origin = req.headers.origin;
  const host =
    (req.headers["x-forwarded-host"] as string | undefined) || req.headers.host;
  const hasCustomHeader = Boolean(req.headers["x-requested-with"]);

  if (origin && !isOriginAllowed(origin, host)) {
    return res.status(403).json({
      error: "Forbidden: Cross-origin state-changing request rejected by CSRF guard.",
    });
  }

  if (!origin && !hasCustomHeader) {
    return res.status(403).json({
      error: "Forbidden: Missing Origin or X-Requested-With header on cookie-authenticated mutation.",
    });
  }

  next();
}

const rateLimitValidate = {
  xForwardedForHeader: false,
  forwardedHeader: false,
  keyGeneratorIpFallback: false,
  default: true,
};

const getRateLimitKey = (req: Request): string => {
  // Hanya req.ip (mengikuti `trust proxy`); header mentah bisa diisi bebas oleh klien.
  return ipKeyGenerator(req.ip || "0.0.0.0");
};

/** Batas per AKUN: tetap menahan tebak-sandi walau penyerang berganti IP. */
export const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req: Request) =>
    `acct:${String(req.body?.username || "").trim().toLowerCase().slice(0, 80)}`,
  message: { error: "Terlalu banyak percobaan masuk untuk akun ini. Coba lagi dalam 15 menit." },
  standardHeaders: true,
  legacyHeaders: false,
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: getRateLimitKey,
  message: {
    error: "Too many authentication attempts. Please try again after 15 minutes.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export const sensitiveWriteRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 240,
  keyGenerator: getRateLimitKey,
  message: {
    error: "Rate limit exceeded for sensitive write or export operations.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export const generalApiRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 2500,
  keyGenerator: getRateLimitKey,
  message: {
    error: "API rate limit exceeded. Please slow down and retry shortly.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export function createSecurityRouter(): express.Router {
  const router = express.Router();

  const cspReportLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: false,
    legacyHeaders: false,
    validate: rateLimitValidate,
  });

  router.post(
    "/api/security/csp-report",
    cspReportLimiter,
    express.json({
      type: ["application/csp-report", "application/json", "application/reports+json"],
      limit: "32kb",
    }),
    (req, res) => {
      try {
        const body = req.body || {};
        const report = body["csp-report"] || body.body || body;
        const entry: CspViolationRecord = {
          receivedAt: new Date().toISOString(),
          documentUri: String(report["document-uri"] || report.documentURL || "").slice(0, 200),
          violatedDirective: String(
            report["violated-directive"] || report.effectiveDirective || "",
          ).slice(0, 120),
          blockedUri: String(report["blocked-uri"] || report.blockedURL || "").slice(0, 200),
          sourceFile: report["source-file"]
            ? String(report["source-file"]).slice(0, 200)
            : undefined,
        };
        if (entry.violatedDirective || entry.blockedUri) {
          cspViolationLog.unshift(entry);
          if (cspViolationLog.length > MAX_CSP_LOG_ENTRIES) {
            cspViolationLog.length = MAX_CSP_LOG_ENTRIES;
          }
        }
      } catch {
        // Ignore malformed telemetry payloads
      }
      return res.status(204).end();
    },
  );

  router.get(
    "/api/security/posture",
    requireRole(["FC", "ADMIN", "SUPERADMIN"]),
    (_req, res) => {
      res.json({
        cspMode: getCspMode(),
        recentCspViolationsCount: cspViolationLog.length,
        recentCspViolations: cspViolationLog.slice(0, 25),
        corsPolicy: "strict-origin-allowlist",
        csrfProtection: "origin-and-custom-header",
        rateLimiters: ["auth", "sensitive-write", "general-api"],
      });
    },
  );

  return router;
}
