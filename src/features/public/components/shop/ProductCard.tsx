import { inquiryOnly, purchaseIssue, catalogPrice } from "@/utils/shopPurchase";
import { useRef, useState } from "react";
import { Heart, Plus, Package } from "lucide-react";
import type { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";

export type CatalogMode = "grid" | "list" | "feed";
interface Props {
  product: ShopProduct;
  discussionOnly?: boolean;
  mode: CatalogMode;
  saved: boolean;
  pending: boolean;
  toggle: () => void;
  onAddToCart: (product: ShopProduct, qty: number) => void;
  onViewDetail: (product: ShopProduct) => void;
}
export function ProductCard({
  product: p,
  discussionOnly = false,
  mode,
  saved,
  pending,
  toggle,
  onAddToCart,
  onViewDetail,
}: Props) {
  const start = useRef<[number, number] | null>(null);
  const [broken, setBroken] = useState("");
  const price = catalogPrice(p);
  const quote = inquiryOnly(p);
  const qty = Math.max(1, p.moq || 1);
  const available = quote || !purchaseIssue(p, qty);
  const feed = mode === "feed",
    list = mode === "list";
  const add = () => {
    if (available) onAddToCart(p, qty);
  };
  return (
    <article
      className={
        "group relative flex rounded-2xl border border-stone-200 bg-white overflow-hidden transition-shadow hover:shadow-md " +
        (list ? "items-center" : "flex-col h-full") +
        " " +
        (feed ? "snap-start snap-always touch-pan-y" : "")
      }
      onTouchStart={(e) => {
        const t = e.touches[0];
        start.current =
          !discussionOnly && feed && e.touches.length === 1 ? [t.clientX, t.clientY] : null;
      }}
      onTouchCancel={() => (start.current = null)}
      onTouchEnd={(e) => {
        if (!start.current) return;
        const [x, y] = start.current;
        start.current = null;
        const t = e.changedTouches[0],
          dx = t.clientX - x;
        if (Math.abs(dx) < 64 || Math.abs(dx) < 1.6 * Math.abs(t.clientY - y)) return;
        if (dx > 0) add();
        else if (!pending && !saved) toggle();
      }}
    >
      <button
        onClick={() => onViewDetail(p)}
        className={
          "flex min-h-0 min-w-0 text-left " + (list ? "items-center flex-1" : "flex-col flex-1")
        }
      >
        <span
          className={
            "grid place-items-center overflow-hidden bg-stone-100 " +
            (list
              ? "size-24 m-2 rounded-xl md:m-0 md:size-32 shrink-0"
              : feed
                ? "min-h-0 w-full flex-1"
                : "m-2 mb-0 self-stretch rounded-xl aspect-square md:m-0 md:rounded-none md:w-full md:aspect-[4/3]")
          }
        >
          {p.image_url && broken !== p.image_url ? (
            <img
              alt=""
              loading="lazy"
              src={p.image_url}
              onError={() => setBroken(p.image_url)}
              className={
                "w-full h-full min-h-0 motion-safe:transition-transform duration-500 group-hover:scale-105 " +
                (feed ? "object-contain" : "object-cover")
              }
            />
          ) : (
            <span className="grid justify-items-center gap-1 px-1 text-center text-[11px] leading-tight text-stone-500">
              <Package size={24} strokeWidth={1.5} />
              Foto belum tersedia
            </span>
          )}
        </span>
        <span className={"block p-2 md:p-5 w-full min-w-0 " + (feed ? "text-center" : "")}>
          <strong
            className={
              "block line-clamp-2 wrap-anywhere " + (feed ? "text-xl" : "text-xs md:text-base")
            }
          >
            {p.name}
          </strong>
          {!quote && price < p.unit_price && (
            <del className="block mt-1 text-[11px] md:text-sm text-stone-500 break-words">
              <span className="sr-only">Harga semula </span>
              {formatIDR(p.unit_price)}
            </del>
          )}
          <span className="block text-red-700 font-semibold text-xs md:text-sm mt-1 break-words">
            {quote ? "Kirim Inquiry" : formatIDR(price) + " / " + p.uom}
          </span>
          {mode !== "grid" && (
            <span className="text-xs text-stone-600">
              {p.rating ? "★ " + p.rating.toFixed(1) + " (" + p.review_count + ")" : "Belum diulas"}
            </span>
          )}
        </span>
      </button>
      {!discussionOnly && (
        <div
          className={
            (mode === "grid"
              ? "flex max-md:absolute max-md:top-2 max-md:right-2 max-md:aspect-square max-md:w-[calc(100%-1rem)] max-md:flex-col max-md:items-end max-md:p-0 max-md:pointer-events-none "
              : "flex ") +
            "items-center gap-1 px-2 pb-2 sm:px-4 " +
            (list ? "flex-col sm:flex-row pt-2" : feed ? "justify-center" : "justify-between")
          }
        >
          <button
            disabled={pending}
            aria-label={"Favorit " + p.name}
            aria-pressed={saved}
            onClick={toggle}
            className="pointer-events-auto size-10 grid place-items-center rounded-full hover:bg-rose-50 aria-pressed:text-red-700"
          >
            <Heart size={19} fill={saved ? "currentColor" : "none"} />
          </button>
          {feed && (
            <span className="text-xs text-stone-600">
              ← Favorit · {quote ? "Penawaran" : "Keranjang"} →
            </span>
          )}
          <button
            aria-label={
              (quote
                ? "Kirim Inquiry "
                : available
                  ? "Tambah ke keranjang "
                  : "Stok tidak tersedia ") + p.name
            }
            disabled={!available}
            onClick={add}
            className={
              "pointer-events-auto grid place-items-center size-10 rounded-full disabled:opacity-50 " +
              (mode === "grid"
                ? "max-md:bg-white max-md:shadow-sm max-md:m-1 md:bg-red-700 md:text-white"
                : "bg-red-700 text-white hover:bg-red-800")
            }
          >
            <Plus size={19} />
          </button>
        </div>
      )}
    </article>
  );
}
