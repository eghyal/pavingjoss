import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import type { ShopBundleItem, ShopCmsConfig } from "@/constants/cmsDefaults";
import { Modal } from "@/shared/ui/Modal";
import { formatIDR } from "@/utils/format";

interface Props {
  cms: ShopCmsConfig;
  onInquiry: (bundle: ShopBundleItem) => void;
}

export function ShopBundles({ cms, onInquiry }: Props) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ShopBundleItem | null>(null);
  const { bundles, bundles_section_title, bundles_section_subtitle } = cms;
  return (
    <section className="mb-3 rounded-2xl border border-stone-200 bg-white md:mb-8">
      <button
        type="button"
        className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-bold md:px-5 md:text-lg"
        aria-controls="shop-bundles"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          <span className="md:hidden">Paket bundling</span>
          <span className="hidden md:inline">{bundles_section_title || "Paket bundling"}</span> (
          {bundles.length})
        </span>
        <ChevronDown
          aria-hidden
          className={
            open
              ? "rotate-180 text-[#b02524] motion-safe:transition-transform"
              : "motion-safe:transition-transform"
          }
          size={18}
        />
      </button>
      <div id="shop-bundles" hidden={!open}>
        {open && (
          <>
            {bundles_section_subtitle && (
              <p className="hidden px-5 pb-4 text-sm text-stone-600 md:block">
                {bundles_section_subtitle}
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 p-2 pt-0 md:gap-4 md:p-5 md:pt-0">
              {bundles.map((bundle, index) => (
                <article
                  key={bundle.id || index}
                  className="relative flex min-w-0 flex-col rounded-xl bg-[#b02524] p-1.5 text-white md:rounded-2xl md:p-3"
                >
                  <div className="relative aspect-square md:aspect-[2/1]">
                    <img
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 size-full rounded-[10px] object-cover"
                      src={`/images/shop/${index % 3}.webp`}
                    />
                    <button
                      type="button"
                      aria-label={`Kirim Inquiry · ${bundle.name}`}
                      className="absolute bottom-0 right-0 z-10 grid size-11 place-items-center rounded-full"
                      onClick={() => onInquiry(bundle)}
                    >
                      <span className="grid size-8 place-items-center rounded-full bg-white text-[#b02524] shadow-sm motion-safe:transition-transform hover:scale-105 active:scale-95">
                        <Plus size={18} aria-hidden />
                      </span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className="mt-2 text-left text-xs font-semibold leading-tight after:absolute after:inset-0 after:rounded-xl md:text-base"
                    onClick={() => setSelected(bundle)}
                  >
                    <span className="line-clamp-3 wrap-anywhere">{bundle.name}</span>
                  </button>
                  <span className="mt-auto pb-1 pt-2 text-[clamp(10px,3vw,14px)] font-extrabold tabular-nums wrap-anywhere md:text-lg">
                    {bundle.bundle_price > 0
                      ? formatIDR(bundle.bundle_price).replace(/\s/g, "")
                      : "Kirim Inquiry"}
                  </span>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
      <Modal
        isOpen={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.name}
        maxWidth="sm"
      >
        {selected && (
          <div className="space-y-4 text-sm text-stone-700 wrap-anywhere">
            {selected.target_use && <p>{selected.target_use}</p>}
            {(selected.area_coverage || selected.saving_badge) && (
              <p className="font-semibold">
                {[selected.area_coverage, selected.saving_badge].filter(Boolean).join(" · ")}
              </p>
            )}
            {selected.items_summary && (
              <div className="border-t border-stone-200 pt-4">
                <h3 className="mb-1 font-bold">Isi paket</h3>
                {selected.items_summary}
              </div>
            )}
            <div>
              Estimasi per paket
              <p className="text-xl font-bold text-[#b02524]">
                {selected.bundle_price > 0
                  ? formatIDR(selected.bundle_price)
                  : "Hubungi tim penjualan"}
              </p>
            </div>
            <button
              type="button"
              className="min-h-12 w-full rounded-full bg-[#b02524] font-bold text-white hover:bg-[#961f1e]"
              onClick={() => {
                setSelected(null);
                onInquiry(selected);
              }}
            >
              Kirim Inquiry
            </button>
          </div>
        )}
      </Modal>
    </section>
  );
}
