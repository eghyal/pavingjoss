import React, { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronUp,
  FileText,
  Grid2X2,
  Hand,
  LayoutGrid,
  Grid3x3,
  Columns3,
  Leaf,
  Waves,
  Boxes,
  Mountain,
} from "lucide-react";
import type { ShopMobileTab } from "./ShopMobileBottomNav";
import "./mobileShop.css";

export function QuickMenu({
  catalog,
  inquiry,
  children,
}: {
  catalog: () => void;
  inquiry: () => void;
  children: React.ReactNode;
}) {
  function startFeed(event: React.MouseEvent<HTMLButtonElement>) {
    const container = event.currentTarget.closest<HTMLElement>("[data-lenis-prevent]");
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight - container.clientHeight,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }
  const actions = [
    [LayoutGrid, "Pilih produk", "Bandingkan harga dan cek stok di katalog.", catalog],
    [FileText, "Kirim Inquiry", "Produk custom dan kebutuhan di luar katalog.", inquiry],
    [
      Hand,
      "Belanja dengan geser",
      "Geser ke kanan untuk menambah ke keranjang, ke kiri untuk menyimpan.",
      undefined,
    ],
  ] as const;
  return (
    <div
      data-lenis-prevent
      className="relative h-[calc(100dvh-61px)] overflow-y-auto snap-y snap-mandatory overscroll-contain bg-[#faf9f6]"
    >
      <section className="snap-start min-h-full flex flex-col px-5 pb-28 pt-5 items-center">
        <div className="my-auto w-full max-w-[480px] space-y-2.5">
          <h1 className="text-[26px] font-extrabold tracking-tight mb-5">Menu Cepat</h1>
          {actions.map(([Icon, label, detail, action]) => (
            <button
              key={label}
              onClick={action ?? startFeed}
              className="flex w-full items-center text-left min-h-[128px] px-4 gap-3 rounded-[20px] border border-stone-200 bg-white active:scale-[.98] transition-transform"
            >
              <span className="grid place-items-center rounded-full size-11 shrink-0 text-[#b02524] bg-red-50">
                <Icon size={22} />
              </span>
              <span className="flex-1">
                <strong className="block text-base font-extrabold">{label}</strong>
                <span className="block mt-1 text-sm leading-5 text-stone-600">{detail}</span>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </div>
        <ChevronUp
          size={32}
          className="opacity-65 mt-4 motion-safe:animate-[bounce_2.25s_ease-in-out_4]"
        />
      </section>
      <div className="snap-start h-full">{children}</div>
    </div>
  );
}

function categoryIcon(name: string) {
  if (/paving/i.test(name)) return Grid3x3;
  if (/kanstin|kerb/i.test(name)) return Columns3;
  if (/grass/i.test(name)) return Leaf;
  if (/saluran|ditch|drain|buis/i.test(name)) return Waves;
  if (/pasir|batu/i.test(name)) return Mountain;
  return name === "ALL" ? LayoutGrid : /paket/i.test(name) ? Boxes : Grid2X2;
}
export function CategoryRail({
  categories,
  selected,
  choose,
}: {
  categories: string[];
  selected: string;
  choose: (name: string) => void;
}) {
  return (
    <div className="flex overflow-x-auto w-full scrollbar-none py-2">
      {["ALL", ...categories].map((name) => {
        const Icon = categoryIcon(name);
        return (
          <button
            key={name}
            aria-pressed={name === selected}
            className="w-[84px] shrink-0 flex flex-col gap-1.5 items-center text-xs font-semibold aria-pressed:text-[#b02524] group"
            onClick={() => choose(name === selected ? "ALL" : name)}
          >
            <span className="size-[52px] rounded-full grid place-items-center border border-stone-200 bg-stone-100 group-aria-pressed:bg-[#b02524] group-aria-pressed:text-white transition-colors">
              <Icon size={24} />
            </span>
            <span className="line-clamp-2 break-words max-w-full">
              {name === "ALL" ? "Semua" : name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
const steps = [
  ["HOME", "Beranda", "Geser ke atas untuk melihat produk atau pilih Kirim Inquiry di Menu Cepat."],
  ["CATALOG", "Katalog", "Geser deretan kategori, urutkan harga, atau ubah tampilan produk."],
  ["ORDERS", "Pesanan", "Masuk untuk melihat riwayat dan melacak pengiriman pesanan."],
  ["PROFILE", "Akun", "Kelola profil dan produk favorit di sini."],
] as const;
export function ShopGuide({ navigate }: { navigate: (tab: ShopMobileTab) => void }) {
  const [step, setStep] = useState(() => {
    try {
      return localStorage.getItem("pj-shop-tour-v1") ? -1 : 0;
    } catch {
      return -1;
    }
  });
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el) el.showModal();
    return () => el?.close();
  }, []);
  if (step < 0) return null;
  const finish = () => {
    setStep(-1);
    navigate("HOME");
    try {
      localStorage.setItem("pj-shop-tour-v1", "1");
    } catch {
      /* Private browsing */
    }
  };
  return (
    <dialog ref={dialog} onCancel={finish} aria-label="Panduan toko" className="shop-tour">
      <div className="shop-spotlight" data-step={step} />
      <div className="absolute inset-x-4 bottom-28 mx-auto max-w-[420px] rounded-3xl bg-white p-5 shadow-xl">
        <div aria-live="polite">
          <small className="text-[#b02524]">{step + 1} / 4</small>
          <h2 className="text-xl font-bold">{steps[step][1]}</h2>
          <p className="text-sm my-3">{steps[step][2]}</p>
        </div>
        <div className="flex justify-between">
          <button onClick={finish} className="px-3">
            Lewati
          </button>
          <button
            className="bg-[#b02524] text-white px-5 rounded-full min-h-12"
            onClick={() => {
              if (step === 3) return finish();
              navigate(steps[step + 1][0]);
              setStep(step + 1);
            }}
          >
            {step === 3 ? "Selesai" : "Lanjut"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function ShopMark() {
  return (
    <span className="shop-mark" aria-hidden="true">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 432 432"
        width="46"
        height="46"
        role="img"
        aria-label="PavingJoss"
      >
        <g transform="translate(48.445 55.486) scale(0.072844)">
          <path
            fill="#FFFFFF"
            d="M945.1 1456.5L1487 1045.5H2899.9C3023.9 1055.3 3196.1 1104 3335.5 1237.8C3422.4 1326.9 3554.4 1520.8 3554.4 1759C3554.4 2083.6 3313.5 2451 2897.5 2706.8V2098.5C3059.5 2043 3156.5 1899.2 3156.5 1760.8C3156.5 1609.5 3038.5 1493.4 2897.4 1456.5Z"
          />
          <path
            fill="#FFFFFF"
            d="M1859.3 3454.5L1487.5 3071.2V2705.6L1860 2423.1V3029.5H2227.4L2362.5 2927.1V1923.8L2735.5 1640.9V3092.1L2257.6 3454.5Z"
          />
        </g>
      </svg>
    </span>
  );
}
