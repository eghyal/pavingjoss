import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StockCountReport, type StoSessionDocument } from "../StockCountReport";

it("shows the saved stock counts, notes and authorization stage before printing", async () => {
  const doc: StoSessionDocument = {
    id: "s",
    sto_number: "ST-11",
    period_key: "2026-12",
    opname_date: "2026-12-29",
    status: "PENDING_FINANCE",
    canonical_status: "PENDING_FINANCE",
    spv_authorized_by: "Maria",
    total_sku_counted: 1,
    discrepancy_sku_count: 1,
    net_variance_value: -500,
    items: [
      {
        id: "l",
        sto_id: "s",
        item_id: "1",
        item_code: "SP-1",
        item_name: "Bearing",
        uom: "pcs",
        unit_price: 500,
        erp_physical_qty: 7,
        real_physical_qty: 6,
        variance_qty: -1,
        variance_value: -500,
        notes: "One damaged",
      },
    ],
  };
  const { rerender } = render(<StockCountReport doc={doc} />);
  fireEvent.click(screen.getByText("Count sheet"));
  expect(await screen.findByText(/ST-11 · PENDING FINANCE/)).toBeTruthy();
  expect(screen.getByText(/SPV · Maria/)).toBeTruthy();
  expect(screen.getByText("One damaged")).toBeTruthy();
  expect(screen.getByText("-1")).toBeTruthy();
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    fireEvent.click(screen.getByText("Print / Save PDF"));
    expect(screen.getByRole("alert")).toBeTruthy();
  } finally {
    open.mockRestore();
  }
  rerender(<StockCountReport doc={{ ...doc, items: [] }} />);
  expect(screen.getByText("Print / Save PDF").closest("button")?.disabled).toBe(true);
});
