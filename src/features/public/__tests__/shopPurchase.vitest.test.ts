import { renderHook, act } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useShopCart } from "@/hooks/useShopCart";
import { inquiryOnly, purchaseIssue } from "@/utils/shopPurchase";
import type { ShopProduct } from "@/types/shop";

const product: ShopProduct = {
  id: "p1",
  item_code: "FG-1",
  name: "Paving",
  uom: "m²",
  category: "Paving",
  unit_price: 100000,
  promo_price: 90000,
  weight_kg: 2,
  available_qty: 5,
  moq: 2,
  image_url: "",
  is_featured: 0,
};

beforeEach(() => localStorage.clear());

it("keeps custom products and unavailable stock out of checkout", () => {
  const { result } = renderHook(() => useShopCart("buyer"));
  for (const item of [
    { ...product, availability_type: "MAKE_TO_ORDER" as const },
    { ...product, unit_price: 0 },
  ]) {
    expect(inquiryOnly(item)).toBe(true);
    expect(result.current.addToCart(item, 2)).toBe(false);
  }
  const empty = { ...product, available_qty: 0 };
  expect(inquiryOnly(empty)).toBe(false);
  expect(result.current.addToCart(empty, 2)).toBe(false);
  expect(purchaseIssue({ ...product, is_published_shop: 0 }, 2)).toBeTruthy();
  expect(result.current.items).toEqual([]);
  expect(result.current.edit).toBeNull();
});

it("restores a draft without echoing it and preserves post-checkout edits", () => {
  const { result } = renderHook(() => useShopCart("buyer"));
  act(() => result.current.hydrateFromSnapshot([{ item_id: "p1", qty: 2 }], [product]));
  expect(result.current.edit).toBeNull();
  expect(result.current.subtotal).toBe(180000);
  for (const qty of [1, 2.5, 4]) expect(result.current.addToCart(product, qty)).toBe(false);
  act(() => {
    result.current.addToCart(product, 2);
  });
  expect(result.current.edit?.lines[0].qty).toBe(4);
  act(() => result.current.removeOrderedLines([{ item_id: "p1", qty: 2 }]));
  expect(result.current.totalItems).toBe(4);
  act(() => result.current.removeOrderedLines([{ item_id: "p1", qty: 4 }]));
  expect(result.current.totalItems).toBe(0);
});
