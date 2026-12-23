import { getAppOrigin } from "../config/appOrigin.ts";
import { defaultFcLoginAllowed } from "../services/defaultFcAccounts.ts";
import { IdempotencyConflictError, lookupCommandReceipt, storeCommandReceipt } from "../services/production/commandReceiptService.ts";
import { mobilePushEnabled } from "../services/mobilePushService.ts";
import { Router, type NextFunction, type Response } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import db, { getSqliteWalTelemetry } from "../db/database.ts";
import { getSupabaseServerStatus } from "../db/postgresBridge.ts";
import { getPgEngineInfo } from "../db/postgresClient.ts";
import { queueProductionUpdate } from "../services/socketBatcher.ts";
import {
  getPostgresMigrationStatus,
  syncAllTablesToPostgres,
  syncSingleTableToPostgres,
} from "../db/pgMigrator.ts";
import {
  JWT_SECRET,
  getActor,
  requireAuth,
  requireMinimumLevel,
  requireRole,
  type AuthenticatedRequest,
} from "../middleware/auth.ts";
import { isValidDailyAuthKey, hasUserDailyPin } from "../utils/auth.ts";
import { logAudit } from "../utils/audit.ts";
import { Action, getEffectiveActionsForRoleAndLevel } from "../utils/permissions.ts";

export const mobileRouter = Router();

mobileRouter.get("/api/mobile/push/status", requireAuth, (_req, res) => {
  res.set("Cache-Control", "private, no-store").json({ enabled: mobilePushEnabled() });
});

function mobilePushToken(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{16,4096}$/.test(value) ? value : null;
}

mobileRouter.post("/api/mobile/push/device", requireAuth, (req: AuthenticatedRequest, res) => {
  if (!mobilePushEnabled()) return res.status(503).json({ code: "PUSH_UNAVAILABLE" });
  const token = mobilePushToken(req.body?.token);
  const platform = req.body?.platform;
  if (!token || !["android", "ios"].includes(platform)) {
    return res.status(400).json({ code: "INVALID_PUSH_DEVICE" });
  }
  db.prepare(`
    INSERT INTO mobile_push_devices (token, user_id, platform) VALUES (?, ?, ?)
    ON CONFLICT(token) DO UPDATE SET
      user_id = excluded.user_id, platform = excluded.platform, updated_at = CURRENT_TIMESTAMP
  `).run(token, req.userId, platform);
  res.json({ success: true });
});

mobileRouter.post("/api/mobile/push/device/revoke", requireAuth, (req: AuthenticatedRequest, res) => {
  const token = mobilePushToken(req.body?.token);
  if (!token) return res.status(400).json({ code: "INVALID_PUSH_DEVICE" });
  db.prepare("DELETE FROM mobile_push_devices WHERE token = ? AND user_id = ?").run(token, req.userId);
  res.json({ success: true });
});

/** Status cloud hanya informasi; jangan menahan layar pembuka aplikasi. Ambil cache, segarkan di latar. */
function cachedInBackground<T>(load: () => Promise<T>, ttlMs = 60_000) {
  let value: T | null = null;
  let at = 0;
  let inflight = false;
  return () => {
    if (!inflight && Date.now() - at > ttlMs) {
      inflight = true;
      load()
        .then((next) => { value = next; })
        .catch(() => {})
        .finally(() => { at = Date.now(); inflight = false; });
    }
    return value;
  };
}
const getCachedSupabaseStatus = cachedInBackground(getSupabaseServerStatus);
const getCachedMigrationStatus = cachedInBackground(getPostgresMigrationStatus);

function requireBackoffice(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (String(req.userRole).trim().toUpperCase() === "OPERATOR") {
    return res.status(403).json({ code: "BACKOFFICE_REQUIRED", error: "A backoffice account is required." });
  }
  return requireAuth(req, res, next);
}

mobileRouter.get("/api/mobile/outbox/capabilities", requireAuth, (_req, res) => {
  const receiptsReady = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'wot_daily_record_receipts'",
  ).get();
  const handoverReceiptsReady = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'domain_command_receipts'",
  ).get();
  res.set("Cache-Control", "no-store").json({
    daily_record_receipts: receiptsReady ? 1 : 0,
    shift_handover_receipts: handoverReceiptsReady ? 1 : 0,
  });
});

/**
 * 1. MOBILE AUTHENTICATION GATEWAY (Android & iOS App)
 * Supports both Shop-Floor Operators (role = 'OPERATOR') and Back-Office Staff.
 */
mobileRouter.post("/api/mobile/auth/login", async (req, res) => {
  try {
    const rawUsername = req.body?.username;
    const rawPassword = req.body?.password;
    const devicePlatform = String(req.body?.platform || req.headers["x-mobile-os"] || "Android/iOS").trim();
    const username = typeof rawUsername === "string" ? rawUsername.trim() : "";
    const password = typeof rawPassword === "string" ? rawPassword : "";

    if (!username || !password) {
      return res.status(400).json({ error: "Username dan password wajib diisi" });
    }

    const user = db
      .prepare(
        `SELECT id, username, password as hashed_password, role, level, name, status,
                employee_no, work_center_id, contract_type, join_date, local_auth_managed, local_auth_version
         FROM users
         WHERE TRIM(username) = ? COLLATE NOCASE OR TRIM(name) = ? COLLATE NOCASE`,
      )
      .get(username, username) as any;

    if (!user || !defaultFcLoginAllowed(user)) {
      return res.status(401).json({ error: "Username atau password tidak valid" });
    }

    let isMatch = false;
    const storedHash = String(user.hashed_password || "");
    if (
      storedHash.startsWith("$2b$") ||
      storedHash.startsWith("$2a$") ||
      storedHash.startsWith("$2y$")
    ) {
      isMatch = await bcrypt.compare(password, storedHash);
    }

    if (!isMatch) {
      return res.status(401).json({ error: "Username atau password tidak valid" });
    }

    if (user.status && user.status !== "APPROVED" && user.status !== "ACTIVE") {
      return res.status(403).json({
        error: "Akun belum aktif atau masih menunggu persetujuan.",
      });
    }

    const roleUpper = String(user.role || "").trim().toUpperCase();
    const isOperator = roleUpper === "OPERATOR";

    const manpower = db
      .prepare(
        `SELECT * FROM production_manpower
         WHERE LOWER(TRIM(user_username)) = LOWER(TRIM(?)) AND archived_at IS NULL
         LIMIT 1`,
      )
      .get(user.username) as any;

    const assignedMachine = db
      .prepare(
        `SELECT id, item_code, name,
                COALESCE(operational_status, machine_status) as status,
                operational_status, machine_status, assigned_operator, manufacturer
         FROM items
         WHERE (UPPER(COALESCE(type, '')) = 'MACHINE' OR UPPER(COALESCE(item_type, '')) = 'MACHINE')
           AND (LOWER(TRIM(COALESCE(assigned_operator, ''))) = LOWER(TRIM(?))
             OR LOWER(TRIM(COALESCE(assigned_operator, ''))) = LOWER(TRIM(?)))
         LIMIT 1`,
      )
      .get(user.username, user.name || "") as any;

    try {
      db.prepare(
        `UPDATE users
         SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
             device_type = ?
         WHERE id = ?`,
      ).run(`Mobile (${devicePlatform})`, user.id);
    } catch (_e) {}

    const token = jwt.sign(
      {
        id: user.id,
        auth_version: user.local_auth_version,
        username: user.username,
        role: user.role,
        level: user.level,
        name: user.name,
        client_platform: "mobile-app",
      },
      JWT_SECRET,
      { expiresIn: "7d" },
    );

    delete user.hashed_password;
    delete user.local_auth_managed;
    delete user.local_auth_version;

    res.json({
      success: true,
      token,
      user,
      app_scope: isOperator ? "OPERATOR_MOBILE" : "BACKOFFICE_MOBILE",
      allowed_modules: isOperator
        ? ["MESSAGE", "ESS", "SHOPFLOOR_2WAY"]
        : ["MESSAGE", "ESS", "SHOPFLOOR_2WAY", "ERP_MOBILE", "HRIS_MOBILE"],
      manpower: manpower || null,
      assigned_machine: assignedMachine || null,
    });
  } catch (err: any) {
    console.error("[Mobile Auth] Login error:", err);
    res.status(500).json({ error: err.message || "Gagal login ke Mobile Gateway" });
  }
});

/**
 * 2. MOBILE ESS SUMMARY (Employee Self-Service for Operator & Back-Office)
 * Returns today's attendance, leave balance & history, latest payslip, KPI score, and overtime schedule.
 */
mobileRouter.get("/api/mobile/ess-summary", (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req);
    if (!username) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const userProfile = db
      .prepare(
        `SELECT id, username, name, role, level, status, employee_no, nik_ktp, npwp,
                ptkp_status, bank_name, bank_account_number, contract_type, join_date,
                contract_end_date, work_center_id
         FROM users
         WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))`,
      )
      .get(username) as any;

    const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    let todayAttendance: any = null;
    let recentAttendances: any[] = [];
    try {
      todayAttendance = db
        .prepare(
          `SELECT * FROM attendance_db.hr_attendances
           WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?)) AND date = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(username, todayStr);

      recentAttendances = db
        .prepare(
          `SELECT * FROM attendance_db.hr_attendances
           WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))
           ORDER BY date DESC LIMIT 14`,
        )
        .all(username) as any[];
    } catch (_e) {}

    const leaves = db
      .prepare(
        `SELECT * FROM hr_leaves
         WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))
         ORDER BY created_at DESC LIMIT 15`,
      )
      .all(username) as any[];

    const year = todayStr.slice(0, 4);
    const firstDay = `${year}-01-01`;
    const lastDay = `${year}-12-31`;
    const leaveUsage = db.prepare(`
      SELECT COALESCE(SUM(
        JULIANDAY(MIN(DATE(end_date), ?)) - JULIANDAY(MAX(DATE(start_date), ?)) + 1
      ), 0) AS days
      FROM hr_leaves
      WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))
        AND UPPER(status) = 'APPROVED'
        AND DATE(start_date) <= ? AND DATE(end_date) >= ?
        AND DATE(end_date) >= DATE(start_date)
    `).get(lastDay, firstDay, username, lastDay, firstDay) as { days: number };
    const usedLeaveDays = leaveUsage.days;

    const salaryMaster = db
      .prepare(
        `SELECT * FROM hr_salaries
         WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))`,
      )
      .get(username) as any;

    const payslips = db
      .prepare(
        `SELECT * FROM hr_payslips
         WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))
         ORDER BY created_at DESC LIMIT 6`,
      )
      .all(username) as any[];

    const kpis = db
      .prepare(
        `SELECT * FROM hr_kpis
         WHERE LOWER(TRIM(employee_username)) = LOWER(TRIM(?))
         ORDER BY created_at DESC LIMIT 5`,
      )
      .all(username) as any[];

    let overtimeSchedules: any[] = [];
    try {
      overtimeSchedules = db
        .prepare(
          `SELECT * FROM project_overtime_schedules
           WHERE status IN ('APPROVED', 'PENDING')
           ORDER BY date DESC LIMIT 10`,
        )
        .all() as any[];
    } catch (_e) {}

    res.json({
      success: true,
      profile: userProfile || null,
      attendance: {
        today: todayAttendance || null,
        recent: recentAttendances,
      },
      leave: {
        annual_quota: 12,
        used_days: usedLeaveDays,
        remaining_days: Math.max(0, 12 - usedLeaveDays),
        requests: leaves,
      },
      compensation: {
        salary_master: salaryMaster || null,
        payslips,
      },
      kpi: {
        latest: kpis[0] || null,
        history: kpis,
      },
      overtime_schedules: overtimeSchedules,
    });
  } catch (err: any) {
    console.error("[Mobile ESS] Summary error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 3. MOBILE 2-WAY SHOP FLOOR WORKSTATION (Supervisor <-> Operator Produksi)
 * Syncs directly with /production/project/:id on Web ERP.
 */
mobileRouter.get("/api/mobile/shopfloor/workstation", (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req);
    const projectIdParam = req.query.project_id ? String(req.query.project_id).trim() : null;

    const manpower = db
      .prepare(
        `SELECT * FROM production_manpower
         WHERE LOWER(TRIM(user_username)) = LOWER(TRIM(?)) AND archived_at IS NULL
         LIMIT 1`,
      )
      .get(username) as any;

    const assignedMachine = db
      .prepare(
        `SELECT id, item_code, name,
                COALESCE(operational_status, machine_status) as status,
                operational_status, machine_status, assigned_operator, manufacturer
         FROM items
         WHERE (UPPER(COALESCE(type, '')) = 'MACHINE' OR UPPER(COALESCE(item_type, '')) = 'MACHINE')
           AND (LOWER(TRIM(COALESCE(assigned_operator, ''))) = LOWER(TRIM(?))
             OR LOWER(TRIM(COALESCE(assigned_operator, ''))) = LOWER(TRIM(?)))
         LIMIT 1`,
      )
      .get(username, manpower?.name || "") as any;

    const targetProjectId = projectIdParam || manpower?.active_project_id || null;

    const activeProjects = db
      .prepare(
        `SELECT id, name, customer, due_date, status, spk_number
         FROM projects
         WHERE archived_at IS NULL
           AND id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
           AND status != 'INTERNAL_OVERHEAD'
         ORDER BY created_at DESC LIMIT 20`,
      )
      .all() as any[];

    let wots: any[] = [];
    try {
      if (targetProjectId) {
        wots = db
          .prepare(
            `SELECT * FROM work_order_tickets
             WHERE project_id = ?
             ORDER BY created_at DESC LIMIT 30`,
          )
          .all(targetProjectId) as any[];
      } else {
        wots = db
          .prepare(
            `SELECT * FROM work_order_tickets
             WHERE status IN ('IN_PROGRESS', 'PENDING', 'RELEASED', 'PAUSED')
             ORDER BY created_at DESC LIMIT 30`,
          )
          .all() as any[];
      }
    } catch (_e) {}

    let bopSteps: any[] = [];
    try {
      if (targetProjectId) {
        bopSteps = db
          .prepare(
            `SELECT * FROM bill_of_processes
             WHERE project_id = ?
             ORDER BY step_sequence ASC`,
          )
          .all(targetProjectId) as any[];
      }
    } catch (_e) {}

    let floorRequests: any[] = [];
    try {
      floorRequests = db
        .prepare(
          `SELECT * FROM floor_requests
           ${targetProjectId ? "WHERE project_id = ?" : ""}
           ORDER BY created_at DESC LIMIT 20`,
        )
        .all(...(targetProjectId ? [targetProjectId] : [])) as any[];
    } catch (_e) {}

    let activeNdps: any[] = [];
    try {
      activeNdps = db
        .prepare(
          `SELECT * FROM notice_to_down_processes
           ${targetProjectId ? "WHERE project_id = ?" : ""}
           ORDER BY created_at DESC LIMIT 15`,
        )
        .all(...(targetProjectId ? [targetProjectId] : [])) as any[];
    } catch (_e) {}

    let shiftHandovers: any[] = [];
    try {
      shiftHandovers = db
        .prepare(
          `SELECT * FROM production_shift_handovers
           ORDER BY created_at DESC LIMIT 15`,
        )
        .all() as any[];
    } catch (_e) {}

    let floorThreads: any[] = [];
    try {
      const threads = db
        .prepare(
          `SELECT t.*
           FROM chat_threads t
           WHERE t.id LIKE 'THD-SF-%'
              OR t.id = 'THREAD-GENERAL'
           ORDER BY t.created_at DESC LIMIT 15`,
        )
        .all() as any[];

      floorThreads = threads.map((t) => {
        const messages = db
          .prepare(
            `SELECT m.*, u.name as sender_name, u.role as sender_role
             FROM chat_messages m
             LEFT JOIN users u ON LOWER(TRIM(m.sender_username)) = LOWER(TRIM(u.username))
             WHERE m.thread_id = ?
             ORDER BY m.created_at DESC LIMIT 20`,
          )
          .all(t.id)
          .reverse();
        return { ...t, messages };
      });
    } catch (_e) {}

    res.json({
      success: true,
      operator: manpower || null,
      assigned_machine: assignedMachine || null,
      active_projects: activeProjects,
      work_order_tickets: wots,
      bop_steps: bopSteps,
      floor_threads: floorThreads,
      floor_requests: floorRequests,
      active_ndps: activeNdps,
      shift_handovers: shiftHandovers,
    });
  } catch (err: any) {
    console.error("[Mobile ShopFloor] Workstation error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 4. MOBILE 2-WAY SHOP FLOOR THREAD REPLY (Operator <-> Supervisor Floor Notes)
 */
mobileRouter.post("/api/mobile/shopfloor/thread-reply", (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req);
    const { thread_id, project_id, wot_id, content } = req.body || {};

    if (!content || !String(content).trim()) {
      return res.status(400).json({ error: "Pesan catatan shop floor tidak boleh kosong" });
    }

    let targetThreadId = thread_id ? String(thread_id).trim() : "";

    if (!targetThreadId && (project_id || wot_id)) {
      const refType = wot_id ? "WOT" : "PROJECT";
      const refId = String(wot_id || project_id).trim();
      // ID deterministik: dua operator yang membuat catatan bersamaan tetap jatuh ke utas yang sama.
      targetThreadId = `THD-SF-${refType}-${refId}`;
      db.prepare(
        `INSERT OR IGNORE INTO chat_threads (id, name, is_group, created_by) VALUES (?, ?, 1, ?)`,
      ).run(targetThreadId, `Shop Floor • ${refId}`, username);
    }

    if (
      targetThreadId &&
      targetThreadId !== "THREAD-GENERAL" &&
      !targetThreadId.startsWith("THD-SF-") &&
      !db
        .prepare("SELECT 1 FROM chat_participants WHERE thread_id = ? AND LOWER(TRIM(username)) = LOWER(TRIM(?))")
        .get(targetThreadId, username)
    ) {
      return res.status(403).json({ error: "Anda bukan anggota percakapan ini." });
    }

    if (!targetThreadId) {
      targetThreadId = "THREAD-GENERAL";
    }

    const msgId = `MSG-SF-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    db.prepare(
      `INSERT INTO chat_messages (id, thread_id, sender_username, content)
       VALUES (?, ?, ?, ?)`,
    ).run(msgId, targetThreadId, username, String(content).trim());

    const io = (global as any).io;
    if (io) {
      // Kirim sinyal ke anggota saja; isi pesan diambil lewat endpoint yang memeriksa keanggotaan.
      const members = db
        .prepare("SELECT username FROM chat_participants WHERE thread_id = ?")
        .all(targetThreadId) as Array<{ username: string }>;
      for (const m of members) io.to(`user:${m.username}`).emit("team:chat:refresh", { threadId: targetThreadId });
      queueProductionUpdate(io, {
        type: "FLOOR_NOTE",
        project_id: project_id || null,
        wot_id: wot_id || null,
        actor: username,
      });
    }

    void syncSingleTableToPostgres("chat_messages").catch(() => {});

    res.json({
      success: true,
      message_id: msgId,
      thread_id: targetThreadId,
      postgres_synced: false,
    });
  } catch (err: any) {
    console.error("[Mobile ShopFloor] Thread reply error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 5. MOBILE 2-WAY SHOP FLOOR QUICK ACTION
 * Supports WOT_STATUS, FLOOR_REQUEST (Material/Tooling), REPORT_NDP (Machine Breakdown), SHIFT_HANDOVER
 */
mobileRouter.post("/api/mobile/shopfloor/quick-action", (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req);
    const {
      action_type,
      project_id,
      wot_id,
      status,
      good_qty,
      scrap_qty,
      request_type,
      item_name,
      quantity,
      urgency,
      machine_id,
      reason,
      notes,
      shift,
    } = req.body || {};

    const actionUpper = String(action_type || "").trim().toUpperCase();
    const io = (global as any).io;

    if (actionUpper === "WOT_STATUS") {
      if (!wot_id || !status) {
        return res.status(400).json({ error: "wot_id dan status wajib diisi" });
      }
      const wotUpdate = db.prepare(
        `UPDATE work_order_tickets
         SET status = ?,
             good_units = COALESCE(?, good_units),
             reject_units = COALESCE(?, reject_units),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(
        String(status).toUpperCase(),
        good_qty !== undefined ? Number(good_qty) : null,
        scrap_qty !== undefined ? Number(scrap_qty) : null,
        wot_id,
      );
      if (wotUpdate.changes === 0) return res.status(404).json({ error: "WOT tidak ditemukan." });

      if (io) {
        queueProductionUpdate(io, {
          type: "WOT_STATUS",
          project_id,
          wot_id,
          status: String(status).toUpperCase(),
          actor: username,
        });
      }

      logAudit(username, "MOBILE_WOT_STATUS", "WOT", String(wot_id), `Updated WOT ${wot_id} to ${status}`);
      void syncSingleTableToPostgres("work_order_tickets").catch(() => {});
      return res.json({ success: true, action_type: actionUpper, wot_id, status, postgres_synced: false });
    }

    if (actionUpper === "FLOOR_REQUEST") {
      const reqId = `FREQ-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const itemLabel = String(item_name || "Shop Floor Material / Tooling").trim();
      db.prepare(
        `INSERT INTO floor_requests (
           id, request_code, type, category, status, requested_by, project_id, wot_id,
           title, description, item_name, qty_required, reason
         ) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        reqId,
        reqId,
        request_type || "MATERIAL",
        urgency || "URGENT",
        username,
        project_id || "GENERAL",
        wot_id || null,
        `${request_type || "MATERIAL"}: ${itemLabel}`,
        notes || null,
        itemLabel,
        Number(quantity) || 1,
        reason || null,
      );

      if (io) {
        queueProductionUpdate(io, {
          type: "FLOOR_REQUEST",
          id: reqId,
          project_id,
          actor: username,
        });
      }

      logAudit(username, "MOBILE_FLOOR_REQUEST", "FLOOR_REQUEST", reqId, `Requested ${item_name} (${quantity})`);
      void syncSingleTableToPostgres("floor_requests").catch(() => {});
      return res.json({ success: true, action_type: actionUpper, request_id: reqId, postgres_synced: false });
    }

    if (actionUpper === "REPORT_NDP") {
      const ndpId = `NDP-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const ndpDetail = String(reason || notes || "Gangguan mesin/proses dilaporkan dari aplikasi operator").trim();
      db.prepare(
        `INSERT INTO notice_to_down_processes (
           id, ndp_number, project_id, reason_category, reason_detail, authorized_by, machine_id, affected_machine_id, status
         ) VALUES (?, ?, ?, 'MACHINE_BREAKDOWN', ?, ?, ?, ?, 'ACTIVE')`,
      ).run(ndpId, ndpId, project_id || null, ndpDetail, username, machine_id || null, machine_id || null);

      if (machine_id) {
        try {
          db.prepare(
            `UPDATE items SET operational_status = 'MAINTENANCE', machine_status = 'MAINTENANCE' WHERE id = ? OR item_code = ?`,
          ).run(machine_id, machine_id);
        } catch (_e) {}
      }

      if (io) {
        queueProductionUpdate(io, {
          type: "REPORT_NDP",
          id: ndpId,
          project_id,
          machine_id,
          actor: username,
        });
      }

      logAudit(username, "MOBILE_REPORT_NDP", "NDP", ndpId, `Reported NDP downtime: ${reason || notes}`);
      void syncSingleTableToPostgres("notice_to_down_processes").catch(() => {});
      return res.json({ success: true, action_type: actionUpper, ndp_id: ndpId, postgres_synced: false });
    }

    if (actionUpper === "SHIFT_HANDOVER") {
      const hoId = `HO-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const assignments = db.prepare(`
        SELECT pm.active_project_id AS project_id
        FROM production_manpower pm
        WHERE LOWER(TRIM(pm.user_username)) = LOWER(TRIM(?))
          AND pm.archived_at IS NULL AND pm.active_project_id IS NOT NULL
        UNION
        SELECT pa.project_id
        FROM production_manpower pm
        JOIN production_manpower_assignments pa ON pa.manpower_id = pm.id
        WHERE LOWER(TRIM(pm.user_username)) = LOWER(TRIM(?))
          AND pm.archived_at IS NULL AND pa.status = 'ACTIVE'
      `).all(username, username) as { project_id: string }[];
      const assignedProjects = new Set(assignments.map((row) => row.project_id));
      const handoverProject = typeof project_id === "string" && project_id.trim()
        ? project_id.trim()
        : assignedProjects.size === 1 ? assignments[0].project_id : null;
      if (!handoverProject) {
        return res.status(400).json({
          code: "HANDOVER_PROJECT_REQUIRED",
          error: "Pilih proyek aktif untuk serah terima shift.",
        });
      }
      if (String(req.userRole).toUpperCase() === "OPERATOR" && !assignedProjects.has(handoverProject)) {
        return res.status(403).json({ error: "Anda tidak ditugaskan ke proyek serah terima." });
      }
      if (!db.prepare("SELECT 1 FROM projects WHERE id = ?").get(handoverProject)) {
        return res.status(404).json({ error: "Proyek serah terima tidak ditemukan." });
      }
      const commandType = "SHIFT_HANDOVER";
      const idempotencyKey = req.get("Idempotency-Key") || req.get("X-Idempotency-Key");
      const receiptKey = idempotencyKey ? `${commandType}:${req.userId}:${idempotencyKey}` : null;
      const payload = { ...req.body, project_id: handoverProject };
      let outcome;
      try {
        outcome = db.transaction(() => {
          const existing = lookupCommandReceipt(db, receiptKey, commandType, payload);
          if (existing) return existing;
          db.prepare(
            `INSERT INTO production_shift_handovers (
               id, project_id, shift, outgoing_lead, incoming_lead, summary, pinned_alerts, status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
          ).run(
            hoId,
            handoverProject,
            shift || "SHIFT_1",
            username,
            req.body?.handover_to || "Next Shift Operator",
            notes || "Serah terima shift",
            reason || null,
          );
          const body = { success: true, action_type: actionUpper, handover_id: hoId, postgres_synced: false };
          storeCommandReceipt(db, receiptKey, commandType, username, payload, body, 200);
          return { replayed: false, statusCode: 200, body };
        }).immediate();
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return res.status(409).json({ code: error.code, error: "Data serah terima berbeda dari permintaan awal." });
        }
        throw error;
      }

      if (outcome.replayed) return res.status(outcome.statusCode).json(outcome.body);

      if (io) {
        queueProductionUpdate(io, {
          type: "SHIFT_HANDOVER",
          id: hoId,
          actor: username,
        });
      }

      void syncSingleTableToPostgres("production_shift_handovers").catch(() => {});
      return res.status(outcome.statusCode).json(outcome.body);
    }

    return res.status(400).json({
      error: "action_type tidak dikenali. Gunakan WOT_STATUS, FLOOR_REQUEST, REPORT_NDP, atau SHIFT_HANDOVER.",
    });
  } catch (err: any) {
    console.error("[Mobile ShopFloor] Quick action error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 6. MOBILE BOOTSTRAP & UNIFIED DATABASE HANDSHAKE
 * Returns user profile, active workstation state, pending approval counts, and unified ERP database identity.
 */
mobileRouter.get("/api/mobile/bootstrap", async (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req) || "admin";
    const user = db
      .prepare(
        `SELECT id, username, role, level, name, status, employee_no, work_center_id, contract_type, join_date
         FROM users
         WHERE LOWER(TRIM(username)) = LOWER(TRIM(?)) LIMIT 1`,
      )
      .get(username) as any;

    const roleUpper = String(user?.role || "OPERATOR").trim().toUpperCase();
    const isOperator = roleUpper === "OPERATOR";

    const walTelemetry = getSqliteWalTelemetry();
    const supabaseStatus = getCachedSupabaseStatus() as any;

    const counts = {
      users: (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as any)?.c || 0,
      projects: (db.prepare(`SELECT COUNT(*) as c FROM projects WHERE archived_at IS NULL`).get() as any)?.c || 0,
      wots: (db.prepare(`SELECT COUNT(*) as c FROM work_order_tickets`).get() as any)?.c || 0,
      floor_requests: (db.prepare(`SELECT COUNT(*) as c FROM floor_requests`).get() as any)?.c || 0,
      chat_messages: (db.prepare(`SELECT COUNT(*) as c FROM chat_messages`).get() as any)?.c || 0,
    };

    res.json({
      success: true,
      user: user || null,
      app_scope: isOperator ? "OPERATOR_MOBILE" : "BACKOFFICE_MOBILE",
      database_identity: {
        unified_with_web_erp: true,
        architecture: "2-Engine Unified Database (SQLite WAL Primary + Supabase PostgreSQL Cloud Sync)",
        sqlite_primary_db: "data/erp.db",
        sqlite_attendance_shard: "data/hr_attendance.db",
        supabase_url: supabaseStatus?.projectUrl || null,
        supabase_table: "public.erp_sync_records",
        wal_journal_mode: walTelemetry.journalMode,
        last_synced_at:
          supabaseStatus?.replication?.lastSupabaseSyncedAt ||
          supabaseStatus?.replication?.lastDeltaSyncedAt ||
          null,
        live_table_counts: counts,
      },
    });
  } catch (err: any) {
    console.error("[Mobile Bootstrap] Error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 7. MOBILE BACK-OFFICE PENDING APPROVALS QUEUE
 * Reads directly from the exact same ERP database tables (purchase_requests, purchase_orders, hr_leaves, projects).
 */
mobileRouter.get("/api/mobile/approvals/pending", requireBackoffice, (req: AuthenticatedRequest, res) => {
  try {
    const actions = getEffectiveActionsForRoleAndLevel(req.userRole || "", req.userLevel);
    let pendingPrs: any[] = [];
    let pendingPos: any[] = [];
    let pendingLeaves: any[] = [];
    let pendingProjects: any[] = [];

    try {
      if (actions.includes(Action.AUTH_PR) || actions.includes(Action.VIEW_PROCUREMENT)) pendingPrs = db
        .prepare(
          `SELECT id, pr_number, project_id, COALESCE(title, remarks, pr_number) as title, status, total_estimated_cost, created_at, 'PURCHASE_REQUEST' as doc_type
           FROM purchase_requests
           WHERE status IN ('PENDING', 'WAITING_APPROVAL', 'SUBMITTED', 'DRAFT')
           ORDER BY created_at DESC LIMIT 10`,
        )
        .all() as any[];
    } catch (_e) {}

    try {
      if (actions.includes(Action.VIEW_PROCUREMENT)) pendingPos = db
        .prepare(
          `SELECT id, po_number, supplier_name as title, status, COALESCE(grand_total, total_amount) as total_amount, created_at, 'PURCHASE_ORDER' as doc_type
           FROM purchase_orders
           WHERE status IN ('PENDING', 'WAITING_APPROVAL', 'SUBMITTED', 'DRAFT')
           ORDER BY created_at DESC LIMIT 10`,
        )
        .all() as any[];
    } catch (_e) {}

    try {
      if (req.userRole === "HR" || actions.includes(Action.MANAGE_ACCOUNTS)) pendingLeaves = db
        .prepare(
          `SELECT id, employee_username as title, leave_type, status, start_date, end_date, created_at, 'HR_LEAVE' as doc_type
           FROM hr_leaves
           WHERE status = 'PENDING'
           ORDER BY created_at DESC LIMIT 10`,
        )
        .all() as any[];
    } catch (_e) {}

    try {
      if (actions.includes(Action.VIEW_PRODUCTION)) pendingProjects = db
        .prepare(
          `SELECT id, name as title, customer, status, spk_number, created_at, 'PROJECT_SPK' as doc_type
           FROM projects
           WHERE archived_at IS NULL
             AND id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
           ORDER BY created_at DESC LIMIT 10`,
        )
        .all() as any[];
    } catch (_e) {}

    res.json({
      success: true,
      items: [...pendingPrs, ...pendingPos, ...pendingLeaves, ...pendingProjects],
      counts: {
        purchase_requests: pendingPrs.length,
        purchase_orders: pendingPos.length,
        hr_leaves: pendingLeaves.length,
        projects: pendingProjects.length,
      },
    });
  } catch (err: any) {
    console.error("[Mobile Approvals] Error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 8. MOBILE BACK-OFFICE FULL MONITOR HUB AGGREGATOR
 * Supplies all 8 HubCategory datasets (OVERVIEW, APPROVALS, PROJECTS, INVENTORY,
 * PROCUREMENT, QUOTATIONS, DELIVERIES, CONTACTS, FINANCE) + PostgreSQL Bridge status.
 */
mobileRouter.get("/api/mobile/backoffice/hub", requireBackoffice, async (req: AuthenticatedRequest, res) => {
  try {
    const actions = getEffectiveActionsForRoleAndLevel(req.userRole || "", req.userLevel);
    const safeAll = (sql: string, params: any[] = []) => {
      try {
        return db.prepare(sql).all(...params) as any[];
      } catch (_e) {
        return [];
      }
    };

    const projects = actions.includes(Action.VIEW_PRODUCTION) ? safeAll(
      `SELECT * FROM projects
       WHERE archived_at IS NULL
         AND id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
       ORDER BY created_at DESC LIMIT 30`,
    ) : [];
    const quotations = actions.includes(Action.VIEW_QUOTATIONS) ? safeAll(
      `SELECT * FROM quotations WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 30`,
    ) : [];
    const purchaseRequests = actions.includes(Action.VIEW_PROCUREMENT) ? safeAll(
      `SELECT * FROM purchase_requests WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 30`,
    ) : [];
    const purchaseOrders = actions.includes(Action.VIEW_PROCUREMENT) ? safeAll(
      `SELECT * FROM purchase_orders WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 30`,
    ) : [];
    const inventory = actions.includes(Action.VIEW_WAREHOUSE) ? safeAll(
      `SELECT * FROM items WHERE deleted_at IS NULL ORDER BY name ASC LIMIT 60`,
    ) : [];
    const deliveries = actions.includes(Action.VIEW_DELIVERIES) ? safeAll(
      `SELECT * FROM delivery_notes ORDER BY created_at DESC LIMIT 30`,
    ) : [];
    const customers = actions.includes(Action.VIEW_CUSTOMERS) ? safeAll(
      `SELECT * FROM customers WHERE archived_at IS NULL ORDER BY name ASC LIMIT 40`,
    ) : [];
    const vendors = actions.includes(Action.VIEW_VENDORS) ? safeAll(
      `SELECT * FROM suppliers WHERE archived_at IS NULL ORDER BY name ASC LIMIT 40`,
    ) : [];
    const hrLeaves = req.userRole === "HR" || actions.includes(Action.MANAGE_ACCOUNTS) ? safeAll(
      `SELECT * FROM hr_leaves ORDER BY created_at DESC LIMIT 20`,
    ) : [];

    let totalRevenue = 0;
    let totalExpenses = 0;
    try {
      if (actions.includes(Action.VIEW_FINANCE)) {
        const invSum = db
        .prepare(
          `SELECT COALESCE(SUM(COALESCE(grand_total, total_amount, amount)), 0) as rev FROM commercial_invoices WHERE status NOT IN ('CANCELLED', 'VOID', 'DRAFT')`,
        )
        .get() as any;
      const poSum = db
        .prepare(
          `SELECT COALESCE(SUM(total_amount), 0) as exp FROM purchase_orders WHERE status IN ('APPROVED', 'COMPLETED', 'RECEIVED') AND archived_at IS NULL`,
        )
        .get() as any;
      totalRevenue = Number(invSum?.rev || 0);
        totalExpenses = Number(poSum?.exp || 0);
      }
    } catch (_e) {}

    const pgStatus = getCachedMigrationStatus();

    res.json({
      success: true,
      summary: {
        activeProjectsCount: projects.length,
        pendingQuotationsCount: quotations.filter((q) =>
          ["DRAFT", "PENDING", "WAITING_APPROVAL", "SUBMITTED"].includes(
            String(q.status || "").toUpperCase(),
          ),
        ).length,
        pendingPrsCount: purchaseRequests.filter((p) =>
          ["DRAFT", "PENDING", "WAITING_APPROVAL", "SUBMITTED"].includes(
            String(p.status || "").toUpperCase(),
          ),
        ).length,
        pendingPosCount: purchaseOrders.filter((p) =>
          ["DRAFT", "PENDING", "WAITING_APPROVAL", "SUBMITTED"].includes(
            String(p.status || "").toUpperCase(),
          ),
        ).length,
        lowStockCount: inventory.filter(
          (i) => Number(i.stock || 0) <= Number(i.min_stock || 5),
        ).length,
        totalRevenue,
        totalExpenses,
        netProfit: totalRevenue - totalExpenses,
      },
      projects,
      quotations,
      purchaseRequests,
      purchaseOrders,
      inventory,
      deliveries,
      customers,
      vendors,
      hrLeaves,
      postgres_bridge: pgStatus,
    });
  } catch (err: any) {
    console.error("[Mobile BackOffice Hub] Error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 9. MOBILE BACK-OFFICE DOCUMENT AUTHORIZATION & REVISION (WITH 6-DIGIT DAILY PIN)
 * Mutates PR, PO, QUOTATION, DELIVERY, HR_LEAVE, or PROJECT_SPK and broadcasts real-time updates.
 */
mobileRouter.post("/api/mobile/backoffice/authorize", requireBackoffice, requireMinimumLevel("MANAGER"), (req: AuthenticatedRequest, res) => {
  try {
    const username = req.username || req.user?.username || getActor(req) || "admin";
    const { doc_type, doc_id, action, pin, notes } = req.body || {};

    if (!doc_type || !doc_id || !action) {
      return res.status(400).json({
        error: "doc_type, doc_id, and action (APPROVE / REVISE / REJECT) are required",
      });
    }

    if (!hasUserDailyPin(username)) {
      return res.status(400).json({
        code: "DAILY_PIN_NOT_SET",
        error: "Daily Auth PIN is not set. Please set your 6-digit PIN in your profile first.",
      });
    }
    if (!pin || !isValidDailyAuthKey(username, pin)) {
      return res.status(403).json({
        error: "Invalid 6-digit Daily Auth PIN for document authorization.",
      });
    }

    const actionUpper = String(action).trim().toUpperCase();
    if (!["APPROVE", "REVISE", "REJECT"].includes(actionUpper)) {
      return res.status(400).json({ error: "Unsupported document action." });
    }
    const nextStatus =
      actionUpper === "APPROVE"
        ? "APPROVED"
        : actionUpper === "REVISE"
          ? "REVISED"
          : "REJECTED";
    const docTypeUpper = String(doc_type).trim().toUpperCase();
    const permissionByDocument: Record<string, Action> = {
      PR: Action.AUTH_PR,
      PURCHASE_REQUEST: Action.AUTH_PR,
      PO: Action.CREATE_PO,
      PURCHASE_ORDER: Action.CREATE_PO,
      QUOTATION: Action.SALES_ACTION,
      DELIVERY: Action.AUTH_DELIVERY,
      PROJECT: Action.RELEASE_WORK_ORDER,
      PROJECT_SPK: Action.RELEASE_WORK_ORDER,
      LEAVE: Action.AUTH_TIER1_APPROVAL,
      HR_LEAVE: Action.AUTH_TIER1_APPROVAL,
    };
    const permission = permissionByDocument[docTypeUpper];
    const actions = getEffectiveActionsForRoleAndLevel(req.userRole || "", req.userLevel);
    const isLeave = docTypeUpper === "LEAVE" || docTypeUpper === "HR_LEAVE";
    if (!permission || !actions.includes(permission) ||
        (isLeave && req.userRole !== "HR" && !actions.includes(Action.MANAGE_ACCOUNTS))) {
      return res.status(403).json({ code: "DOCUMENT_APPROVAL_FORBIDDEN", error: "Document approval is not permitted." });
    }

    const tableByType: Record<string, string> = {
      PR: "purchase_requests", PURCHASE_REQUEST: "purchase_requests",
      PO: "purchase_orders", PURCHASE_ORDER: "purchase_orders",
      QUOTATION: "quotations", DELIVERY: "delivery_notes",
      LEAVE: "hr_leaves", HR_LEAVE: "hr_leaves",
      PROJECT: "projects", PROJECT_SPK: "projects",
    };
    const current = db.prepare(`SELECT * FROM ${tableByType[docTypeUpper]} WHERE id = ?`).get(doc_id) as any;
    if (!current) return res.status(404).json({ code: "DOCUMENT_NOT_FOUND", error: "Dokumen tidak ditemukan." });
    if (["APPROVED", "AUTHORIZED", "REJECTED", "CANCELLED", "COMPLETED", "CLOSED"].includes(String(current.status).toUpperCase())) {
      return res.status(409).json({ code: "DOCUMENT_ALREADY_DECIDED", error: `Dokumen sudah berstatus ${current.status}. Segarkan daftar.` });
    }
    if (actionUpper === "APPROVE" && ["PR", "PURCHASE_REQUEST", "PO", "PURCHASE_ORDER", "QUOTATION", "DELIVERY"].includes(docTypeUpper)) {
      // Dokumen berjenjang tidak boleh disahkan dengan UPDATE langsung: matriks nominal & jurnalnya terlewati.
      return res.status(409).json({
        code: "USE_CANONICAL_WORKFLOW",
        error: "Dokumen ini harus disahkan lewat endpoint alur persetujuan resminya.",
        endpoint: {
          PR: "/api/purchasing/authorize-pr", PURCHASE_REQUEST: "/api/purchasing/authorize-pr",
          PO: "/api/purchasing/authorize-po", PURCHASE_ORDER: "/api/purchasing/authorize-po",
          QUOTATION: `/api/quotations/${doc_id}/authorize`, DELIVERY: `/api/sales/deliveries/${doc_id}/authorize`,
        }[docTypeUpper],
      });
    }

    let syncedTable = "purchase_requests";
    if (docTypeUpper === "PR" || docTypeUpper === "PURCHASE_REQUEST") {
      db.prepare(`UPDATE purchase_requests SET status = ? WHERE id = ?`).run(
        nextStatus,
        doc_id,
      );
      syncedTable = "purchase_requests";
    } else if (docTypeUpper === "PO" || docTypeUpper === "PURCHASE_ORDER") {
      db.prepare(`UPDATE purchase_orders SET status = ? WHERE id = ?`).run(
        nextStatus,
        doc_id,
      );
      syncedTable = "purchase_orders";
    } else if (docTypeUpper === "QUOTATION") {
      db.prepare(`UPDATE quotations SET status = ? WHERE id = ?`).run(
        nextStatus,
        doc_id,
      );
      syncedTable = "quotations";
    } else if (docTypeUpper === "DELIVERY") {
      db.prepare(`UPDATE delivery_notes SET status = ? WHERE id = ?`).run(
        nextStatus,
        doc_id,
      );
      syncedTable = "delivery_notes";
    } else if (docTypeUpper === "HR_LEAVE" || docTypeUpper === "LEAVE") {
      db.prepare(`UPDATE hr_leaves SET status = ? WHERE id = ?`).run(
        nextStatus,
        doc_id,
      );
      syncedTable = "hr_leaves";
    } else if (docTypeUpper === "PROJECT" || docTypeUpper === "PROJECT_SPK") {
      db.prepare(`UPDATE projects SET status = ? WHERE id = ?`).run(
        actionUpper === "APPROVE" ? "IN_PROGRESS" : nextStatus,
        doc_id,
      );
      syncedTable = "projects";
    }

    void syncSingleTableToPostgres(syncedTable).catch(() => {});

    logAudit(
      username,
      `MOBILE_${actionUpper}_${docTypeUpper}`,
      docTypeUpper,
      String(doc_id),
      notes || `Authorized via Mobile Inspector (${nextStatus})`,
    );

    const io = (global as any).io;
    if (io) {
      io.emit("workflow:updated", {
        doc_type: docTypeUpper,
        doc_id,
        status: nextStatus,
        actor: username,
      });
    }

    res.json({
      success: true,
      doc_type: docTypeUpper,
      doc_id,
      status: nextStatus,
      authorized_by: username,
      postgres_synced: false,
    });
  } catch (err: any) {
    console.error("[Mobile Authorize] Error:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 10. MOBILE DATABASE PARITY & POSTGRESQL BRIDGE SYNC ENDPOINTS
 * Confirms that Web ERP and Mobile App read/write the exact same PostgreSQL + SQLite WAL database.
 */
mobileRouter.get("/api/mobile/db-status", async (_req, res) => {
  try {
    const walTelemetry = getSqliteWalTelemetry();
    const supabaseStatus = await getSupabaseServerStatus();
    const pgEngine = getPgEngineInfo();

    const tables = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    res.json({
      success: true,
      same_database_guaranteed: true,
      engine_summary: {
        local_engine: "SQLite3 WAL (data/erp.db + data/hr_attendance.db)",
        cloud_engine: "Supabase PostgreSQL",
        postgres_mode: pgEngine.mode,
        direct_pg_connected: pgEngine.directPgConnected,
        replication_table: "public.erp_sync_records",
        total_shared_tables: tables.length,
        shared_tables: tables,
      },
      wal_telemetry: walTelemetry,
      postgres_engine: pgEngine,
      supabase_sync: supabaseStatus,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

mobileRouter.post("/api/mobile/postgres/sync", requireRole(["FC"]), async (_req: AuthenticatedRequest, res) => {
  try {
    const result = await syncAllTablesToPostgres();
    res.json({
      success: true,
      message: "Seluruh tabel ERP/HRIS/Mobile berhasil disinkronkan ke PostgreSQL.",
      sync_result: result,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * 11. MOBILE ARCHITECTURE BLUEPRINT ENDPOINT
 * Provides the complete API & screen contract for the standalone Android & iOS Mobile App project.
 */
mobileRouter.get("/api/mobile/blueprint", (_req, res) => {
  res.json({
    project_name: "Paving Joss Mobile App (Android & iOS)",
    architecture:
      "Flutter Android and iOS app connected to the ERP through REST and Socket.IO",
    api_origin: getAppOrigin(),
    database_parity: {
      shared_with_web_erp: true,
      primary_sqlite_db: "data/erp.db",
      attendance_shard_db: "data/hr_attendance.db",
      supabase_postgres_url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || null,
      supabase_sync_table: "public.erp_sync_records",
    },
    roles_supported: {
      OPERATOR: {
        app_scope: "OPERATOR_MOBILE",
        web_erp_access: false,
        bottom_navigation_tabs: [
          "Shop Floor 2-Way (/shopfloor)",
          "Messages (/forum)",
          "HR Portal / ESS (/ess)",
          "Profile",
        ],
      },
      BACK_OFFICE: {
        app_scope: "BACKOFFICE_MOBILE",
        web_erp_access: true,
        bottom_navigation_tabs: [
          "Home Overview (/erp)",
          "Role Action Hub (/erp?tab=hub)",
          "Shop Floor 2-Way (/shopfloor)",
          "Messages (/forum)",
          "HR Portal / ESS (/ess)",
        ],
      },
    },
    endpoints: {
      login: "POST /api/mobile/auth/login",
      bootstrap: "GET /api/mobile/bootstrap",
      db_status: "GET /api/mobile/db-status",
      postgres_sync: "POST /api/mobile/postgres/sync",
      ess_summary: "GET /api/mobile/ess-summary",
      pending_approvals: "GET /api/mobile/approvals/pending",
      backoffice_hub: "GET /api/mobile/backoffice/hub",
      backoffice_authorize: "POST /api/mobile/backoffice/authorize",
      shopfloor_command_center: "GET /api/production/command-center",
      shopfloor_workstation: "GET /api/mobile/shopfloor/workstation",
      shopfloor_thread_reply: "POST /api/mobile/shopfloor/thread-reply",
      shopfloor_quick_action: "POST /api/mobile/shopfloor/quick-action",
      terminal_wot_scan: "POST /api/wots/scan",
      terminal_wot_complete: "POST /api/wots/complete",
      terminal_floor_requests: "GET /api/floor-requests",
      terminal_active_ndps: "GET /api/production/ndp/active",
      terminal_machine_availability: "GET /api/setup-master/machines/availability",
      attendance_clock: "POST /api/hr/attendance/clock",
      leave_request: "POST /api/hr/leaves",
      chat_threads: "GET /api/chat/threads",
      chat_messages: "GET /api/chat/threads/:id/messages",
    },
  });
});


