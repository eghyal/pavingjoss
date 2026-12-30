import { useRef, useState } from "react";
import { FileText, Printer } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { formatIDR } from "@/utils/format";

export type CanonicalStoStatus = "DRAFTED" | "PENDING_FINANCE" | "REVISION" | "AUTHORIZED";
export interface StoSessionItemRecord {
  id: string;
  sto_id: string;
  line_type?: "RAW_MATERIAL" | "WIP_WOT";
  wot_id?: string | null;
  wot_number?: string | null;
  project_id?: string | null;
  spk_number?: string | null;
  item_id: string;
  item_code: string;
  item_name: string;
  item_type?: string;
  category?: string;
  uom: string;
  unit_price: number;
  erp_physical_qty: number;
  erp_free_stock?: number;
  allocated_stock?: number;
  real_physical_qty: number;
  variance_qty: number;
  variance_value: number;
  notes?: string;
}

export interface StoSessionDocument {
  id: string;
  sto_number: string;
  period_key: string;
  opname_date: string;
  status: string;
  canonical_status: CanonicalStoStatus;
  scope_type?: string;
  total_sku_counted: number;
  discrepancy_sku_count: number;
  net_variance_value: number;
  total_gain_value?: number;
  total_loss_value?: number;
  notes?: string;
  reference_note?: string;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
  spv_authorized_by?: string | null;
  spv_authorized_at?: string | null;
  warehouse_authorized_by?: string | null;
  warehouse_authorized_at?: string | null;
  authorized_by?: string | null;
  authorized_at?: string | null;
  revision_note?: string | null;
  revised_by?: string | null;
  revised_at?: string | null;
  journal_entry_number?: string | null;
  raw_item_count?: number;
  wip_item_count?: number;
  items: StoSessionItemRecord[];
}

export function StockCountReport({ doc }: { doc: StoSessionDocument }) {
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const report = useRef<HTMLElement>(null);
  const items = doc.items ?? [];

  function printReport() {
    const page = window.open("", "_blank");
    setBlocked(!page);
    if (!page || !report.current) return;
    page.opener = null;
    page.document.title = doc.sto_number;
    const style = page.document.createElement("style");
    style.textContent = `
      body { font: 12px/1.5 system-ui; color: #202124 }
      table { border-collapse: collapse; width: 100%; text-align: left }
      th, td { padding: 6px; border-bottom: 1px solid #ccc; overflow-wrap: anywhere }
      tr { break-inside: avoid }
      @page { size: landscape; margin: 14mm }
    `;
    page.document.head.append(style);
    page.document.body.append(report.current.cloneNode(true));
    page.focus();
    page.print();
  }

  return (
    <>
      <Button
        size="xs"
        variant="secondary"
        leftIcon={<FileText className="size-4" />}
        onClick={() => setOpen(true)}
      >
        Count sheet
      </Button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Stock opname · Supporting document"
        maxWidth="5xl"
        footer={
          <Button
            disabled={!items.length}
            onClick={printReport}
            leftIcon={<Printer className="size-4" />}
          >
            Print / Save PDF
          </Button>
        }
      >
        {blocked && <p role="alert">Allow pop-ups to print the count sheet.</p>}
        <article ref={report} className="space-y-3 text-sm break-words">
          <h2 className="font-semibold">
            Stock opname · {doc.sto_number} · {doc.canonical_status.replaceAll("_", " ")}
          </h2>
          <p>
            {doc.opname_date} · Submitted by {doc.created_by || "—"} · {items.length} lines
          </p>
          {doc.reference_note && <p>Reference: {doc.reference_note}</p>}
          {doc.notes && <p>Notes: {doc.notes}</p>}
          {doc.revision_note && <p>Revision: {doc.revision_note}</p>}
          {!items.length ? (
            <p>Count details unavailable. Refresh before authorizing.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs tabular-nums">
                <thead>
                  <tr>
                    {["Item", "Unit", "ERP", "Count", "Variance", "Value", "Notes"].map((label) => (
                      <th className="p-2" key={label}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((line) => (
                    <tr key={line.id} className="border-t">
                      <td className="p-2">
                        {line.item_code} · {line.item_name}
                        <br />
                        {line.wot_number || line.spk_number || line.category}
                      </td>
                      <td>{line.uom}</td>
                      <td>{line.erp_physical_qty}</td>
                      <td>{line.real_physical_qty}</td>
                      <td>{line.variance_qty}</td>
                      <td>{formatIDR(line.variance_value)}</td>
                      <td>{line.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="font-semibold">Net variance · {formatIDR(doc.net_variance_value)}</p>
          <p>
            SPV · {doc.spv_authorized_by || doc.warehouse_authorized_by || "—"}{" "}
            {doc.spv_authorized_at || doc.warehouse_authorized_at}
          </p>
          <p>
            Finance · {doc.authorized_by || "—"} {doc.authorized_at}
          </p>
          {doc.journal_entry_number && <p>GL · {doc.journal_entry_number}</p>}
        </article>
      </Modal>
    </>
  );
}
