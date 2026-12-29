import { resolveItemCategoryPrefix } from "./autoCoding.ts";

export const stockCategories = {
  RW: "Raw Materials (RW)",
  CS: "Consumables (CS)",
  FG: "Finish Goods (FG)",
  SP: "Sparepart (SP)",
  TL: "Tool (TL)",
} as const;

type StockIdentity = {
  item_code?: string | null;
  category?: string | null;
  type?: string | null;
  item_type?: string | null;
  master_type?: string | null;
  machine_category?: string | null;
};

// Legacy SP/CS records can be stored as RAW. Prefer the warehouse SKU and
// explicit master classifications over generic storage types.
export function stockCategory(item: StockIdentity): keyof typeof stockCategories | "MC" {
  const code = item.item_code?.trim().toUpperCase() ?? "";
  const fields = [item.type, item.item_type, item.master_type, item.category].map(
    (value) => value?.toUpperCase().replace(/[\s_-]+/g, "") ?? "",
  );
  const prefix = resolveItemCategoryPrefix({ item_code: code });
  if (
    item.machine_category ||
    prefix === "MC" ||
    fields.includes("MACHINE") ||
    fields.includes("MC") ||
    /^MC\d/.test(code)
  )
    return "MC";
  if (
    prefix === "FG" ||
    /^FG\d/.test(code) ||
    fields.some((value) => /^(FG|FINISH(ED)?(GOODS?)?)$/.test(value))
  )
    return "FG";
  if (prefix === "SP" || prefix === "TL" || prefix === "CS") return prefix;
  if (/^SP\d/.test(code) || fields.some((value) => /^(SP|SPAREPARTS?)$/.test(value))) return "SP";
  if (/^TL\d/.test(code) || fields.some((value) => /^(TL|TOOLS?)$/.test(value))) return "TL";
  if (/^CS\d/.test(code) || fields.some((value) => /^(CS|CONSUMABLES?)$/.test(value))) return "CS";
  if (fields[3].includes("MACHIN")) return "MC";
  return "RW";
}

export function canCountWip(item: StockIdentity) {
  const category = stockCategory(item);
  return category !== "MC" && category !== "FG";
}
