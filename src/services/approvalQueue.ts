import db from "../db/database.ts";
import { syncProcurementTaskGantt } from "../utils/ganttHelpers.ts";
import { findUnpricedRfqItems } from "./procurementPlanEngineService.ts";
import { recordWorkflowStepApproval } from "./workflowService.ts";

// Call only after authenticating the approver and verifying the account PIN.
export function approveQueuedDocument(input: {
  document_type: string;
  document_id: string;
  approval_id: string;
  expected_step: number;
  username: string;
  userName: string;
  userRole: string;
  userLevel: string;
  note?: string;
  fast_track_all?: boolean;
}) {
  const {
    document_type,
    document_id,
    approval_id,
    expected_step,
    username,
    userName,
    userRole,
    userLevel,
    note,
    fast_track_all,
  } = input;
  return db
    .transaction(() => {
      if (document_type === "Purchase Request") {
        const prLineItems = db
          .prepare("SELECT item_id, qty, preferred_supplier_id FROM pr_items WHERE pr_id = ?")
          .all(document_id) as Array<{
          item_id: string;
          qty: number;
          preferred_supplier_id?: string | null;
        }>;
        const unpricedPr = findUnpricedRfqItems(
          prLineItems.map((li) => ({
            item_id: li.item_id,
            supplier_id: li.preferred_supplier_id,
            qty: li.qty,
          })),
        );
        if (unpricedPr.length > 0) {
          return {
            status: 400,
            error: {
              error: `Approval PR diblokir (Status RFQ): ${unpricedPr.length} material (${unpricedPr
                .slice(0, 3)
                .map((u) => u.item_code)
                .join(", ")}) belum memiliki harga aktif di Pricing & Sourcing.`,
              rfq_blocked: true,
              rfq_items: unpricedPr.map((u) => ({
                item_id: u.item_id,
                item_code: u.item_code,
                item_name: u.item_name,
              })),
            },
          } as const;
        }
      } else if (document_type === "Purchase Order") {
        const poHeader = db
          .prepare("SELECT supplier_id FROM purchase_orders WHERE id = ?")
          .get(document_id) as { supplier_id?: string } | undefined;
        const poLineItems = db
          .prepare("SELECT item_id, qty FROM pr_items WHERE po_id = ?")
          .all(document_id) as Array<{ item_id: string; qty: number }>;
        const unpricedPo = findUnpricedRfqItems(
          poLineItems.map((li) => ({
            item_id: li.item_id,
            supplier_id: poHeader?.supplier_id,
            qty: li.qty,
          })),
        );
        if (unpricedPo.length > 0) {
          return {
            status: 400,
            error: {
              error: `Approval PO diblokir (Status RFQ): ${unpricedPo.length} material (${unpricedPo
                .slice(0, 3)
                .map((u) => u.item_code)
                .join(", ")}) belum memiliki harga aktif di Pricing & Sourcing.`,
              rfq_blocked: true,
              rfq_items: unpricedPo.map((u) => ({
                item_id: u.item_id,
                item_code: u.item_code,
                item_name: u.item_name,
              })),
            },
          } as const;
        }
      }

      const existingWfa = db
        .prepare("SELECT * FROM workflow_approvals WHERE document_type = ? AND document_id = ?")
        .get(document_type, document_id) as any;

      const pending = new Map([
        [
          "Purchase Request",
          "purchase_requests WHERE id = ? AND status = 'DRAFTED' AND COALESCE(archived,0) = 0",
        ],
        [
          "Purchase Order",
          "purchase_orders WHERE id = ? AND status IN ('DRAFTED','PENDING') AND COALESCE(archived,0) = 0",
        ],
        [
          "Quotation",
          "quotations WHERE id = ? AND status IN ('PENDING','DRAFT') AND archived_at IS NULL",
        ],
        ["General Request", "general_requests WHERE id = ? AND status = 'SUBMITTED'"],
      ]).get(document_type);
      if (
        !pending ||
        existingWfa?.id !== approval_id ||
        existingWfa.status !== "PENDING" ||
        existingWfa.current_step_index !== expected_step ||
        !db.prepare("SELECT 1 FROM " + pending).get(document_id)
      ) {
        return {
          status: 409,
          error: { error: "Document already processed or changed. Review the latest queue." },
        } as const;
      }
      const result = recordWorkflowStepApproval({
        expectedStep: expected_step,
        documentType: document_type,
        documentId: document_id,
        documentNumber: existingWfa.document_number,
        documentTitle: existingWfa?.document_title || document_id,
        department: existingWfa?.department || "GENERAL",
        amount: existingWfa?.amount || 0,
        user: {
          username,
          name: userName,
          role: userRole,
          level: userLevel,
        },
        note,
        executiveFastTrackAllSteps: fast_track_all === true,
      });

      if (!result.ok) {
        return { status: 403, error: { error: result.error } } as const;
      }

      const signatureDoc = `Authorized by ${username} (${userRole}/${userLevel}) on ${new Date().toISOString()}`;

      // Update step progress or finalize underlying ERP document
      if (document_type === "Purchase Request") {
        if (result.isFinalStep) {
          db.prepare(
            `UPDATE purchase_requests
           SET status = 'AUTHORIZED',
               authorized_at = CURRENT_TIMESTAMP,
               authorized_doc = ?,
               workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = 'COMPLETED'
           WHERE id = ?`,
          ).run(
            signatureDoc,
            result.approval.required_roles.length,
            result.approval.required_roles.length,
            document_id,
          );
          syncProcurementTaskGantt(document_id);
        } else {
          db.prepare(
            `UPDATE purchase_requests
           SET workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = ?,
               step_started_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          ).run(
            result.approval.current_step_index,
            result.approval.required_roles.length,
            result.nextStepRole,
            document_id,
          );
        }
      } else if (document_type === "Purchase Order") {
        if (result.isFinalStep) {
          db.prepare(
            `UPDATE purchase_orders
           SET status = 'ISSUED',
               authorized_at = CURRENT_TIMESTAMP,
               auth_doc_name = ?,
               workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = 'COMPLETED'
           WHERE id = ?`,
          ).run(
            signatureDoc,
            result.approval.required_roles.length,
            result.approval.required_roles.length,
            document_id,
          );
        } else {
          db.prepare(
            `UPDATE purchase_orders
           SET status = 'PENDING',
               workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = ?,
               step_started_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          ).run(
            result.approval.current_step_index,
            result.approval.required_roles.length,
            result.nextStepRole,
            document_id,
          );
        }
      } else if (document_type === "Quotation") {
        if (result.isFinalStep) {
          db.prepare(
            `UPDATE quotations
           SET status = 'APPROVED',
               workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = 'COMPLETED'
           WHERE id = ?`,
          ).run(
            result.approval.required_roles.length,
            result.approval.required_roles.length,
            document_id,
          );
        } else {
          db.prepare(
            `UPDATE quotations
           SET workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = ?,
               step_started_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          ).run(
            result.approval.current_step_index,
            result.approval.required_roles.length,
            result.nextStepRole,
            document_id,
          );
        }
      } else if (document_type === "General Request") {
        if (result.isFinalStep) {
          db.prepare(
            `UPDATE general_requests
           SET status = 'APPROVED',
               approved_by = ?,
               approved_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP,
               workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = 'COMPLETED'
           WHERE id = ?`,
          ).run(
            username,
            result.approval.required_roles.length,
            result.approval.required_roles.length,
            document_id,
          );
        } else {
          db.prepare(
            `UPDATE general_requests
           SET workflow_step_index = ?,
               workflow_total_steps = ?,
               workflow_current_role = ?,
               step_started_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          ).run(
            result.approval.current_step_index,
            result.approval.required_roles.length,
            result.nextStepRole,
            document_id,
          );
        }
      }

      return { result };
    })
    .immediate();
}
