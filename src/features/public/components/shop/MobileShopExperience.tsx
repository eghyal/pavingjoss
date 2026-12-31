import React, { useEffect, useRef, useState } from "react";
import { ChevronUp, FileText, Compass, LayoutGrid } from "lucide-react";
import type { ShopMobileTab } from "./ShopMobileBottomNav";
import "./mobileShop.css";

export function QuickMenu({
  catalog,
  inquiry,
  children,
  highlights,
}: {
  catalog: () => void;
  inquiry: () => void;
  children: React.ReactNode;
  highlights: React.ReactNode;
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
    [LayoutGrid, "Produk", catalog],
    [FileText, "Inquiry", inquiry],
    [Compass, "Jelajah", startFeed],
  ] as const;
  return (
    <div
      data-lenis-prevent
      className="relative h-[calc(100dvh-61px)] overflow-y-auto snap-y snap-mandatory overscroll-contain bg-[#faf9f6]"
    >
      <section className="snap-start min-h-full flex flex-col px-5 pb-28 pt-5 items-center">
        <div className="my-auto w-full max-w-[480px] space-y-2.5">
          {highlights}
          <h1 className="text-base font-extrabold pt-2">Menu Cepat</h1>
          <div className="grid grid-cols-3 gap-2.5">
            {actions.map(([Icon, label, action]) => (
              <button
                key={label}
                onClick={action}
                className="flex flex-col items-center justify-center py-3 gap-1.5 rounded-[18px] bg-stone-200 text-stone-900 text-xs font-semibold active:scale-[.98] transition-transform"
              >
                <Icon size={22} />
                {label}
              </button>
            ))}
          </div>
        </div>
        <ChevronUp
          size={32}
          className="opacity-65 mt-4 motion-safe:animate-[bounce_2.25s_ease-in-out_4]"
        />
      </section>
      <div className="snap-start h-full overflow-clip isolate">{children}</div>
    </div>
  );
}

const steps = [
  ["HOME", "Beranda", "Geser ke atas untuk melihat produk atau pilih Kirim Inquiry di Menu Cepat."],
  ["CATALOG", "Katalog", "Filter harga, pilih kategori, atau urutkan produk."],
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
