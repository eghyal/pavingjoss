import crypto from "node:crypto";
import type { Response } from "express";
import type { AuthenticatedRequest } from "../../middleware/auth.ts";
import db from "../../db/database.ts";
import { queueProductionUpdate } from "../../services/socketBatcher.ts";

// Both the terminal and legacy mobile action must be incapable of reserving or purchasing stock.
export function createFloorNote(req: AuthenticatedRequest, res: Response) {
  const actor = req.username || req.user?.username;
  if (!actor) return res.status(401).json({ error: "Sign in to submit a note." });
  const body = req.body || {};
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const item = text(body.item_name ?? body.title);
  const raw = body.qty_required ?? body.quantity;
  const qty = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
  if (!item || item.length > 160 || !Number.isSafeInteger(qty) || qty <= 0) {
    return res.status(400).json({ error: "Enter an item name and a positive whole quantity." });
  }
  const id = crypto.randomUUID();
  const request_code = "FR-" + id.slice(0, 13).toUpperCase();
  const project = text(body.project_id) || null;
  const station = text(body.station_id) || null;
  const wot = text(body.wot_id) || null;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO floor_requests
      (id,request_code,type,status,requested_by,project_id,station_id,wot_id,title,item_name,qty_required,auto_pr,pr_id)
      VALUES (?,?,'NOTE','PENDING',?,?,?,?,?,?,?,0,NULL)`,
    ).run(id, request_code, actor, project, station, wot, item, item, qty);
    db.prepare(
      `INSERT INTO production_logs
      (id,log_type,project_id,wot_id,station_id,user_role,details,timestamp)
      VALUES (?,'FLOOR_REQUEST_CREATED',?,?,?,'OPERATOR',?,CURRENT_TIMESTAMP)`,
    ).run(
      crypto.randomUUID(),
      project,
      wot,
      station,
      JSON.stringify({ actor, request_code, item, qty }),
    );
  })();
  queueProductionUpdate((global as any).io, {
    type: "NEW_FLOOR_REQUEST",
    id,
    actor,
    project_id: project,
  });
  return res.json({
    ok: true,
    success: true,
    id,
    request_id: id,
    request_code,
    status: "PENDING",
    action_type: "FLOOR_REQUEST",
    message: "Note sent to the supervisor.",
  });
}
