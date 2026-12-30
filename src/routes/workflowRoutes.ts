import { approveWorkspaceDocument } from "./documents/documentWorkflowExportRoutes.ts";
import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, requireMinimumLevel } from "../middleware/auth.ts";
import { logAudit } from "../utils/audit.ts";
import { isValidDailyAuthKey } from "../utils/auth.ts";
import { approveQueuedDocument } from "../services/approvalQueue.ts";
import {
  syncAndGetActiveWorkflowApprovals,
  evaluateAllWorkflowSlas,
} from "../services/workflowService.ts";
import { finalizeStampedDocumentWithQrSig } from "./stampRoutes.ts";
import crypto from "crypto";

export const router = Router();

router.get("/api/workflow/matrices", requireMinimumLevel("SUPERVISOR"), (req, res) => {
  try {
    const rows = db
      .prepare("SELECT * FROM workflow_matrices ORDER BY document_type ASC, min_amount ASC")
      .all() as any[];
    const matrices = rows.map((r) => {
      let parsedRoles: string[] = [];
      try {
        parsedRoles = JSON.parse(r.roles || "[]");
      } catch {
        parsedRoles = [String(r.roles || "MANAGER")];
      }
      return {
        ...r,
        roles: parsedRoles,
      };
    });
    res.json(matrices);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch matrices" });
  }
});

router.post(
  "/api/workflow/matrices",
  requireRole(["FC", "DIRECTOR", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const {
        id,
        document_type,
        min_amount,
        max_amount,
        roles,
        is_parallel,
      } = req.body;
      const targetId = id || `MATRIX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const existing = db
        .prepare("SELECT * FROM workflow_matrices WHERE id = ?")
        .get(targetId);

      const cleanRoles = Array.isArray(roles)
        ? roles.map((r) => String(r).trim()).filter(Boolean)
        : String(roles || "MANAGER")
            .split(",")
            .map((r) => r.trim())
            .filter(Boolean);

      db.prepare(
        `
      INSERT INTO workflow_matrices (id, document_type, min_amount, max_amount, roles, is_parallel)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        document_type = excluded.document_type,
        min_amount = excluded.min_amount,
        max_amount = excluded.max_amount,
        roles = excluded.roles,
        is_parallel = excluded.is_parallel
    `,
      ).run(
        targetId,
        document_type,
        Number(min_amount) || 0,
        max_amount !== null && max_amount !== undefined && max_amount !== "" ? Number(max_amount) : null,
        JSON.stringify(cleanRoles),
        is_parallel ? 1 : 0,
      );

      db.prepare(
        `
      INSERT INTO workflow_audit_logs (id, username, action, target_type, target_id, changes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      ).run(
        crypto.randomUUID(),
        (req as any).username || (req as any).user?.username || "FC",
        existing ? "UPDATE" : "CREATE",
        "MATRIX",
        targetId,
        JSON.stringify({ ...req.body, roles: cleanRoles }),
      );

      res.json({ success: true, id: targetId });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to save matrix" });
    }
  },
);

router.delete(
  "/api/workflow/matrices/:id",
  requireRole(["FC", "DIRECTOR", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const existing = db
        .prepare("SELECT * FROM workflow_matrices WHERE id = ?")
        .get(req.params.id);
      db.prepare("DELETE FROM workflow_matrices WHERE id = ?").run(
        req.params.id,
      );

      db.prepare(
        `
      INSERT INTO workflow_audit_logs (id, username, action, target_type, target_id, changes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      ).run(
        crypto.randomUUID(),
        (req as any).username || (req as any).user?.username || "FC",
        "DELETE",
        "MATRIX",
        req.params.id,
        JSON.stringify(existing),
      );

      res.json({ success: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to delete matrix" });
    }
  },
);

router.get("/api/workflow/slas", requireMinimumLevel("SUPERVISOR"), (req, res) => {
  try {
    const slas = db
      .prepare("SELECT * FROM workflow_slas ORDER BY document_type ASC, sla_hours ASC")
      .all();
    res.json(slas);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch slas" });
  }
});

router.post(
  "/api/workflow/slas",
  requireRole(["FC", "DIRECTOR", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const { id, document_type, step, sla_hours, escalate_to } = req.body;
      const targetId = id || `SLA-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const existing = db
        .prepare("SELECT * FROM workflow_slas WHERE id = ?")
        .get(targetId);

      db.prepare(
        `
      INSERT INTO workflow_slas (id, document_type, step, sla_hours, escalate_to)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        document_type = excluded.document_type,
        step = excluded.step,
        sla_hours = excluded.sla_hours,
        escalate_to = excluded.escalate_to
    `,
      ).run(targetId, document_type, step, Number(sla_hours) || 24, escalate_to);

      db.prepare(
        `
      INSERT INTO workflow_audit_logs (id, username, action, target_type, target_id, changes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      ).run(
        crypto.randomUUID(),
        (req as any).username || (req as any).user?.username || "FC",
        existing ? "UPDATE" : "CREATE",
        "SLA",
        targetId,
        JSON.stringify(req.body),
      );

      res.json({ success: true, id: targetId });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to save SLA" });
    }
  },
);

router.delete(
  "/api/workflow/slas/:id",
  requireRole(["FC", "DIRECTOR", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const existing = db
        .prepare("SELECT * FROM workflow_slas WHERE id = ?")
        .get(req.params.id);
      db.prepare("DELETE FROM workflow_slas WHERE id = ?").run(
        req.params.id,
      );

      db.prepare(
        `
      INSERT INTO workflow_audit_logs (id, username, action, target_type, target_id, changes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      ).run(
        crypto.randomUUID(),
        (req as any).username || (req as any).user?.username || "FC",
        "DELETE",
        "SLA",
        req.params.id,
        JSON.stringify(existing),
      );

      res.json({ success: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to delete sla" });
    }
  },
);

// Live Active Workflow Approvals & Real-Time SLA Monitor
router.get("/api/workflow/active-approvals", requireMinimumLevel("SUPERVISOR"), (req, res) => {
  try {
    // Automatically run SLA check so overdue items are escalated in real-time
    evaluateAllWorkflowSlas("SYSTEM_SLA_MONITOR");

    const currentUser = {
      username: (req as any).username || (req as any).user?.username || "",
      role: (req as any).userRole || (req as any).user?.role || "",
      level: (req as any).userLevel || (req as any).user?.level || "STAFF",
    };

    const items = syncAndGetActiveWorkflowApprovals(currentUser);
    res.json({
      success: true,
      data: items,
    });
  } catch (err: any) {
    console.error("Failed to fetch active workflow approvals:", err);
    res.status(500).json({ error: "Failed to fetch active workflow approvals: " + err.message });
  }
});

// Trigger Manual/Scheduled SLA Evaluation & Auto-Escalation Sweep
router.post("/api/workflow/evaluate-slas", requireMinimumLevel("SUPERVISOR"), (req, res) => {
  try {
    const actor = (req as any).username || (req as any).user?.username || "SUPERVISOR";
    const result = evaluateAllWorkflowSlas(actor);
    res.json({
      success: true,
      ...result,
      message:
        result.newlyEscalatedCount > 0
          ? `${result.newlyEscalatedCount} document(s) exceeded SLA limits and were automatically escalated.`
          : `All ${result.evaluatedCount} active document(s) have been evaluated against SLA thresholds.`,
    });
  } catch (err: any) {
    console.error("Error evaluating SLAs:", err);
    res.status(500).json({ error: "Failed to evaluate SLAs: " + err.message });
  }
});

// Direct Multi-Step Approval Execution from Workflow Queue
router.post("/api/workflow/approve-step", requireMinimumLevel("SUPERVISOR"), async (req, res) => {
  try {
    const { document_type, document_id, note, pin, fast_track_all } = req.body;
    if (!document_type || !document_id) {
      return res.status(400).json({ error: "document_type and document_id are required" });
    }

    const username = (req as any).username || (req as any).user?.username || "approver";
    const userRole = (req as any).userRole || (req as any).user?.role || "STAFF";
    const userLevel = (req as any).userLevel || (req as any).user?.level || "STAFF";
    const userName = (req as any).user?.name || username;

    if (document_type === "Workspace Document" || document_type === "Stamped Document") {
      const pending = db.prepare(`SELECT 1 FROM workflow_approvals
        WHERE id = ? AND document_type = ? AND document_id = ? AND current_step_index = ? AND status = 'PENDING'`)
        .get(req.body.approval_id ?? null, document_type, document_id, req.body.expected_step ?? null);
      if (!pending) return res.status(409).json({ error: "Document changed. Refresh the queue." });
      if (document_type === "Workspace Document") return approveWorkspaceDocument(req, res, document_id);
    }
    if (document_type === "Stamped Document") {
      const cleanPin = typeof pin === "string" ? pin.trim() : "";
      if (!/^\d{6}$/.test(cleanPin)) {
        return res.status(400).json({
          error: "A 6-digit Daily Authorization PIN is required to authorize Stamped Documents and issue Ed25519 QRSig.",
        });
      }
      const stampRes = await finalizeStampedDocumentWithQrSig({
        docId: String(document_id),
        approverUsername: username,
        approverName: userName,
        approverRole: userRole,
        approverLevel: userLevel,
        pin: cleanPin,
      });
      if (!stampRes.ok) {
        return res.status(stampRes.statusCode || 400).json({ error: stampRes.error });
      }
      logAudit(
        username,
        "WORKFLOW_FINAL_APPROVE",
        "STAMPED_DOCUMENT",
        String(document_id),
        `Authorized Stamped Document ${stampRes.doc?.document_code || document_id} via Workflow with Daily PIN & Ed25519 QRSig (${stampRes.doc?.qrsig_kid || "QRSIG1"}).`,
      );
      return res.json({
        success: true,
        is_final_step: true,
        completed_step: stampRes.doc?.target_auth_role || "AUTHORIZER",
        next_step: null,
        data: stampRes.doc,
        message: `Stamped Document ${stampRes.doc?.document_code || document_id} authorized with official color seal & Ed25519 QRSig!`,
      });
    }

    if (!isValidDailyAuthKey(username, pin)) {
      return res.status(400).json({ error: "Invalid 6-digit Daily Authorization PIN." });
    }

    const { approval_id, expected_step } = req.body;
    if (!approval_id || !Number.isInteger(expected_step) || expected_step < 0) {
      return res.status(409).json({ error: "Reload the queue to confirm the current approval stage." });
    }

    const decision = approveQueuedDocument({
      document_type, document_id, approval_id, expected_step,
      username, userName, userRole, userLevel, note, fast_track_all,
    });
    if (decision.status !== undefined) return res.status(decision.status).json(decision.error);
    const { result } = decision;

    logAudit(
      username,
      result.isFinalStep ? "WORKFLOW_FINAL_APPROVE" : "WORKFLOW_STEP_APPROVE",
      document_type.toUpperCase(),
      document_id,
      `Approved step [${result.completedStepRole}] for ${result.approval.document_number}. ${
        result.isFinalStep ? "All steps complete (FINAL)." : `Next step: ${result.nextStepRole}`
      }`,
    );

    res.json({
      success: true,
      is_final_step: result.isFinalStep,
      completed_step: result.completedStepRole,
      next_step: result.nextStepRole,
      approval: result.approval,
      message: result.isFinalStep
        ? `All authorization matrix stages for ${result.approval.document_number} are complete. Document is officially approved!`
        : `Stage [${result.completedStepRole}] approved. Document routed to next stage: [${result.nextStepRole}].`,
    });
  } catch (err: any) {
    console.error("Error approving workflow step:", err);
    res.status(500).json({ error: "Failed to approve workflow step: " + err.message });
  }
});

router.get("/api/workflow/audit_logs", requireMinimumLevel("SUPERVISOR"), (req, res) => {
  try {
    const logs = db
      .prepare(
        "SELECT * FROM workflow_audit_logs ORDER BY created_at DESC LIMIT 100",
      )
      .all();
    res.json(logs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch audit logs" });
  }
});


