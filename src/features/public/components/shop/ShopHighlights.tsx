import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { ShopProduct } from "@/types/shop";
import { catalogPrice, inquiryOnly, purchaseIssue } from "@/utils/shopPurchase";
import { formatIDR } from "@/utils/format";

export function galleryPhotos(product: ShopProduct) {
  const resolve = (src: string) => {
    try {
      const url = new URL(src, document.baseURI);
      return /^https?:$/.test(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  };
  const cover = resolve(product.image_url);
  const gallery = Array.isArray(product.gallery_urls) ? product.gallery_urls : [];
  return [
    ...new Set(
      gallery
        .filter(Boolean)
        .map(resolve)
        .filter((url) => url && url !== cover),
    ),
  ];
}

function chooseHighlights(products: ShopProduct[], count: number) {
  const pool = [...products];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const discounted = (p: ShopProduct) => catalogPrice(p) < p.unit_price;
  const promos = pool.filter(
    (p) => discounted(p) && !purchaseIssue(p, Math.max(1, Math.ceil(p.moq || 1))),
  );
  const used = new Set<string>();
  const cards: { product: ShopProduct; photo?: string }[] = [];
  for (const product of [...promos, ...pool.filter((p) => !discounted(p))]) {
    const photos = galleryPhotos(product).filter((url) => !used.has(url));
    if (!photos.length) continue;
    const photo = photos[Math.floor(Math.random() * photos.length)];
    used.add(photo);
    cards.push({ product, photo });
    if (cards.length === count) break;
  }
  if (promos.length && cards.length < count && !cards.some((card) => discounted(card.product))) {
    cards.unshift({ product: promos[0] });
  }
  return cards;
}

export function ShopHighlights({
  products,
  messages,
  open,
  catalog,
}: {
  products: ShopProduct[];
  messages: string[];
  open: (product: ShopProduct) => void;
  catalog: () => void;
}) {
  const cards = useMemo(
    () => chooseHighlights(products, messages.length),
    [products, messages.length],
  );
  const [active, setActive] = useState(0);
  return (
    <div>
      <div
        className="flex overflow-x-auto snap-x snap-mandatory scrollbar-none rounded-3xl"
        aria-label="Inspirasi Paving Joss"
        onScroll={(event) => {
          const rail = event.currentTarget;
          if (!rail.clientWidth) return;
          const page = rail.scrollLeft / rail.clientWidth;
          setActive(Math.round(page));
          const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
          Array.from(rail.children).forEach((el, i) => {
            const x = Math.max(-1, Math.min(1, page - i));
            const layer = el.firstElementChild as HTMLElement;
            // Pin each visible edge while its neighbour compresses the card horizontally.
            layer.style.transformOrigin = x > 0 ? "right center" : "left center";
            layer.style.transform = reduced ? "" : "scaleX(" + (1 - Math.abs(x)) + ")";
          });
        }}
      >
        {messages.map((message, i) => {
          const p = cards[i]?.product;
          const fallback = "/images/shop/" + i + ".webp";
          const price = p ? catalogPrice(p) : 0;
          const saved = p && price < p.unit_price ? 100 * (1 - price / p.unit_price) : 0;
          const percent = saved < 0.5 ? "<1" : saved >= 99.5 ? ">99" : Math.round(saved);
          return (
            <button
              key={i}
              onClick={() => (p ? open(p) : catalog())}
              className="shrink-0 w-full snap-center text-left"
            >
              <span className="relative isolate flex flex-col justify-between overflow-hidden rounded-3xl min-h-[clamp(220px,49dvh,510px)] bg-stone-700 text-white p-[18px]">
                <img
                  alt=""
                  loading={i ? "lazy" : "eager"}
                  src={cards[i]?.photo || fallback}
                  onError={(e) => {
                    if (e.currentTarget.getAttribute("src") !== fallback)
                      e.currentTarget.src = fallback;
                  }}
                  className="absolute inset-0 -z-20 object-cover size-full"
                />
                <span className="absolute inset-0 -z-10 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
                <span className="flex justify-between items-center mb-6">
                  <span
                    className={
                      "rounded-full px-3 py-2 text-xs font-bold " +
                      (saved ? "bg-[#b02524]" : "bg-white text-stone-900")
                    }
                  >
                    {saved ? "Hemat " + percent + "%" : p ? "Pilihan produk" : "Inspirasi"}
                  </span>
                  <ArrowUpRight className="size-10 p-2 rounded-full bg-white text-stone-900" />
                </span>
                <span className="space-y-1.5">
                  <span className="block text-xs">Yang Mungkin Anda Suka</span>
                  <strong className="block text-[22px] leading-tight break-words">{message}</strong>
                  <span className="block text-sm font-semibold">
                    {p
                      ? p.name +
                        (!inquiryOnly(p) && price > 0
                          ? " · " + formatIDR(price) + (p.uom ? " / " + p.uom : "")
                          : "")
                      : "Lihat koleksi"}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div aria-hidden className="mt-3 flex justify-center gap-1">
        {messages.map((_, i) => (
          <span
            key={i}
            className={
              "rounded-full h-1.5 transition-all motion-reduce:transition-none " +
              (active === i ? "w-6 bg-[#b02524]" : "w-1.5 bg-stone-300")
            }
          />
        ))}
      </div>
    </div>
  );
}
