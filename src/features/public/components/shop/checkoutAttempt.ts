import { get, update } from "idb-keyval";

interface CheckoutAttempt {
  operation: string;
  scope: string;
}

const storageKey = (customerId: string | null) => `shop-pending-checkout:${customerId || "guest"}`;

export function pendingCheckout(customerId: string | null) {
  return get<CheckoutAttempt | null>(storageKey(customerId));
}

export async function checkoutContext(customerId: string | null) {
  const response = await fetch("/api/shop/checkout/context", {
    credentials: "include",
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok || typeof data.scope !== "string" || data.shop_customer_id !== customerId) {
    throw new Error("Sesi checkout berubah. Masuk kembali dan periksa pesanan Anda.");
  }
  return data.scope as string;
}

export async function prepareCheckout(customerId: string | null, scope: string) {
  let attempt: CheckoutAttempt | undefined;
  await update<CheckoutAttempt | null>(storageKey(customerId), (current) => {
    if (current && current.scope !== scope) {
      throw new Error("Ada checkout lama dari sesi atau data ERP yang berbeda. Periksa riwayat pesanan atau hubungi bantuan sebelum memesan lagi.");
    }
    attempt = current ?? { operation: crypto.randomUUID(), scope };
    return attempt;
  });
  if (!attempt) throw new Error("Checkout belum dapat disimpan di perangkat.");
  return attempt;
}

export function checkoutHeaders(attempt: CheckoutAttempt) {
  return {
    "Idempotency-Key": attempt.operation,
    "X-Shop-Checkout-Scope": attempt.scope,
  };
}

export async function checkoutResult(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.success !== true ||
      typeof result.data?.order_id !== "string" || !result.data.order_id ||
      typeof result.data?.order_number !== "string" || !result.data.order_number) {
    throw new Error(result?.error || "Hasil checkout belum dapat dipastikan. Periksa status sebelum memesan lagi.");
  }
  return result.data;
}

export async function findCheckout(attempt: CheckoutAttempt) {
  const response = await fetch("/api/shop/checkout/receipt", {
    credentials: "include",
    cache: "no-store",
    headers: checkoutHeaders(attempt),
  });
  if (response.status === 404) return null;
  return checkoutResult(response);
}

export function acknowledgeCheckout(customerId: string | null, attempt: CheckoutAttempt) {
  return update<CheckoutAttempt | null>(storageKey(customerId), (current) =>
    current?.operation === attempt.operation && current.scope === attempt.scope ? null : current ?? null);
}
