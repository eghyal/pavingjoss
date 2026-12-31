import type { ShopProduct } from "../types/shop";

export function inquiryOnly(p: ShopProduct) {
  return p.availability_type === "MAKE_TO_ORDER" || (p.unit_price != null && p.unit_price <= 0);
}

export function catalogPrice(p: ShopProduct) {
  return p.promo_price > 0 && p.promo_price < p.unit_price ? p.promo_price : p.unit_price;
}

export function purchaseIssue(p: ShopProduct, qty: number) {
  if (
    p.is_active === false ||
    p.is_active === 0 ||
    p.is_published_shop === 0 ||
    p.is_published_shop === false ||
    p.deleted_at
  )
    return "Produk tidak lagi tersedia di katalog.";
  if (inquiryOnly(p)) return "Gunakan Kirim Inquiry untuk produk khusus.";
  if (
    !p.id ||
    !p.uom?.trim() ||
    !Number.isFinite(p.available_qty) ||
    !Number.isFinite(p.unit_price)
  )
    return "Harga, satuan atau stok belum terverifikasi.";
  const minimum = Math.max(1, Math.ceil(p.moq || 1));
  if (!Number.isSafeInteger(qty) || qty < minimum) return `Minimum pembelian ${minimum} ${p.uom}.`;
  return qty > p.available_qty ? "Jumlah melebihi stok tersedia." : null;
}
