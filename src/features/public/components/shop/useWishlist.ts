import { useEffect, useRef, useState } from "react";
const key = "paving.shop.guest.wishlist";
function guest(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
export function useWishlist(owner?: string) {
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const epoch = useRef(0);
  async function sync(add: string[], remove: string[]) {
    if (busy.current) return;
    const generation = epoch.current;
    busy.current = true;
    setPending(true);
    try {
      if (!owner) {
        const next = [...new Set([...ids, ...add])].filter((id) => !remove.includes(id));
        localStorage.setItem(key, JSON.stringify(next));
        setIds(next);
      } else {
        const response = await fetch("/api/shop/wishlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ add, remove }),
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (generation !== epoch.current) return;
        if (!Array.isArray(data.ids)) throw Error();
        setIds(data.ids);
        localStorage.removeItem(key);
      }
      setError(false);
    } catch {
      if (generation === epoch.current) setError(true);
    } finally {
      if (generation === epoch.current) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  function refresh() {
    if (owner) void sync(guest(), []);
    else setIds(guest());
  }
  useEffect(() => {
    setIds([]);
    setPending(false);
    setError(false);
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      epoch.current++;
      busy.current = false;
      window.removeEventListener("focus", refresh);
    };
  }, [owner]);
  return {
    ids,
    error,
    pending,
    refresh,
    toggle: (id: string) => (ids.includes(id) ? sync([], [id]) : sync([id], [])),
  };
}
