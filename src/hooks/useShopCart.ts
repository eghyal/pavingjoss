import { catalogPrice, purchaseIssue } from "@/utils/shopPurchase";
import { useState, useEffect, useCallback } from "react";
import { ShopProduct, CartItem } from "@/types/shop";

export function useShopCart(customerId?: string) {
  const getCartKey = (id?: string) => {
    return id ? `pavingjoss_shop_cart_customer_${id}` : "pavingjoss_shop_cart_guest";
  };

  // Helper to load cart items from localStorage based on key
  const loadCartItems = useCallback((id?: string): CartItem[] => {
    try {
      const key = getCartKey(id);
      const stored = localStorage.getItem(key);
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed)
        ? parsed.filter(
            (row) =>
              typeof row?.product?.id === "string" && Number.isSafeInteger(row.qty) && row.qty > 0,
          )
        : [];
    } catch {
      return [];
    }
  }, []);

  const [items, setItems] = useState<CartItem[]>(() => loadCartItems(customerId));

  // Sync cart when customerId changes & automatically merge guest cart into customer cart on login
  useEffect(() => {
    if (customerId) {
      try {
        const guestRaw = localStorage.getItem("pavingjoss_shop_cart_guest");
        const guestItems: CartItem[] = guestRaw ? JSON.parse(guestRaw) : [];
        const customerKey = getCartKey(customerId);
        const customerItems = loadCartItems(customerId);

        if (Array.isArray(guestItems) && guestItems.length > 0) {
          const mergedMap = new Map<string, CartItem>();
          for (const ci of customerItems) {
            if (ci?.product?.id) {
              mergedMap.set(ci.product.id, { ...ci });
            }
          }
          for (const gi of guestItems) {
            if (gi?.product?.id) {
              const existing = mergedMap.get(gi.product.id);
              if (existing) {
                mergedMap.set(gi.product.id, {
                  product: gi.product,
                  qty: Math.max(existing.qty, gi.qty),
                });
              } else {
                mergedMap.set(gi.product.id, { ...gi });
              }
            }
          }
          const mergedList = Array.from(mergedMap.values());
          localStorage.setItem(customerKey, JSON.stringify(mergedList));
          localStorage.removeItem("pavingjoss_shop_cart_guest");
          setItems(mergedList);
          return;
        }
      } catch (e) {
        console.warn("Guest cart migration note:", e);
      }
    }
    setItems(loadCartItems(customerId));
  }, [customerId, loadCartItems]);

  const [edit, setEdit] = useState<{ id: string; lines: CartItem[] } | null>(null);
  const saveCart = useCallback(
    (newItems: CartItem[], targetCustomerId?: string, sync = true) => {
      const effectiveId = targetCustomerId !== undefined ? targetCustomerId : customerId;

      try {
        const key = getCartKey(effectiveId);
        localStorage.setItem(key, JSON.stringify(newItems));
        if (sync && effectiveId) setEdit({ id: effectiveId, lines: newItems });
        if (effectiveId === customerId) setItems(newItems);
        window.dispatchEvent(new Event("shop_cart_updated"));
        return true;
      } catch (e) {
        console.warn("Failed to persist cart to localStorage", e);
        return false;
      }
    },
    [customerId],
  );

  // Hydrate server cart_snapshot items into the customer's cart using available catalog products
  const hydrateFromSnapshot = useCallback(
    (snapshot: any[], catalogProducts: ShopProduct[], targetCustomerId?: string) => {
      if (!Array.isArray(snapshot) || snapshot.length === 0) return;
      const effectiveId = targetCustomerId || customerId;
      const current = loadCartItems(effectiveId);
      const mergedMap = new Map<string, CartItem>();

      for (const item of current) {
        if (item?.product?.id) {
          mergedMap.set(item.product.id, { ...item });
        }
      }

      for (const snap of snapshot) {
        const itemId = String(snap.item_id || snap.product?.id || "");
        if (!itemId) continue;
        if (mergedMap.has(itemId)) continue;

        const matchedProduct = catalogProducts.find(
          (p) => p.id === itemId || p.item_code === snap.item_code,
        );
        if (matchedProduct && !purchaseIssue(matchedProduct, Number(snap.qty))) {
          mergedMap.set(matchedProduct.id, {
            product: matchedProduct,
            qty: Math.max(1, Number(snap.qty) || 1),
          });
        }
      }

      const merged = Array.from(mergedMap.values());
      saveCart(merged, effectiveId, false);
    },
    [customerId, loadCartItems, saveCart],
  );

  // Sync cart state across browser tabs, windows, or storage events
  useEffect(() => {
    const handleStorageChange = () => {
      setItems(loadCartItems(customerId));
    };

    window.addEventListener("shop_cart_updated", handleStorageChange);
    window.addEventListener("storage", handleStorageChange);
    return () => {
      window.removeEventListener("shop_cart_updated", handleStorageChange);
      window.removeEventListener("storage", handleStorageChange);
    };
  }, [customerId, loadCartItems]);

  const addToCart = useCallback(
    (product: ShopProduct, quantity: number = 1) => {
      if (purchaseIssue(product, quantity)) return false;
      const currentList = loadCartItems(customerId);
      const existingIndex = currentList.findIndex((i) => i.product.id === product.id);
      const qty = (currentList[existingIndex]?.qty ?? 0) + quantity;
      if (purchaseIssue(product, qty)) return false;
      const updated = currentList.slice();
      updated[existingIndex < 0 ? updated.length : existingIndex] = { product, qty };
      return saveCart(updated);
    },
    [customerId, loadCartItems, saveCart],
  );

  const updateQty = useCallback(
    (productId: string, quantity: number) => {
      const currentList = loadCartItems(customerId);
      if (quantity <= 0) {
        const filtered = currentList.filter((i) => i.product.id !== productId);
        saveCart(filtered);
      } else {
        const line = currentList.find((i) => i.product.id === productId);
        if (!line || purchaseIssue(line.product, quantity)) return;
        const updated = currentList.map((i) =>
          i.product.id === productId ? { ...i, qty: quantity } : i,
        );
        saveCart(updated);
      }
    },
    [customerId, loadCartItems, saveCart],
  );

  const removeFromCart = useCallback(
    (productId: string) => {
      const currentList = loadCartItems(customerId);
      const filtered = currentList.filter((i) => i.product.id !== productId);
      saveCart(filtered);
    },
    [customerId, loadCartItems, saveCart],
  );

  // Preserve lines added or edited in another tab while the order was pending.
  const removeOrderedLines = useCallback(
    (lines: { item_id: string; qty: number }[]) => {
      const ordered = new Map(lines.map((line) => [line.item_id, line.qty]));
      const current = loadCartItems(customerId);
      const remaining = current.filter((line) => ordered.get(line.product.id) !== line.qty);
      if (remaining.length !== current.length) saveCart(remaining, customerId, false);
    },
    [customerId, loadCartItems, saveCart],
  );

  const clearCart = useCallback(() => {
    saveCart([]);
  }, [saveCart]);

  const totalItems = items.reduce((sum, item) => sum + item.qty, 0);

  const subtotal = items.reduce((sum, item) => {
    const price = catalogPrice(item.product);
    return sum + price * item.qty;
  }, 0);

  const totalWeightKg = items.reduce((sum, item) => {
    const weight = item.product.weight_kg || 2.5;
    return sum + weight * item.qty;
  }, 0);

  return {
    edit,
    items,
    totalItems,
    subtotal,
    totalWeightKg,
    addToCart,
    updateQty,
    removeFromCart,
    clearCart,
    removeOrderedLines,
    hydrateFromSnapshot,
  };
}
