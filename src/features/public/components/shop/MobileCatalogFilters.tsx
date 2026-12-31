import { useRef } from "react";
import { ChevronDown } from "lucide-react";

export type PriceRange = { min?: number; max?: number };

export function MobileCatalogFilters({
  range,
  setRange,
  categories,
  category,
  choose,
  sort,
  setSort,
}: {
  range: PriceRange;
  setRange: (range: PriceRange) => void;
  categories: string[];
  category: string;
  choose: (v: string) => void;
  sort: string;
  setSort: (v: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pill =
    "relative flex items-center justify-center focus-within:ring-2 focus-within:ring-stone-700 min-w-0 gap-1 rounded-full bg-white border border-stone-200 h-8 text-xs font-semibold data-[active=true]:border-stone-900";
  return (
    <div className="grid grid-cols-3 gap-1.5 w-full items-center min-h-12">
      <button
        className={pill + " before:absolute before:inset-x-0 before:-inset-y-2"}
        data-active={range.min != null || range.max != null}
        onClick={() => dialog.current?.showModal()}
      >
        Filter <ChevronDown size={15} />
      </button>
      <label className={pill} data-active={category !== "ALL"}>
        <span className="truncate pl-1">{category === "ALL" ? "Kategori" : category}</span>
        <ChevronDown size={15} className="shrink-0" />
        <select
          aria-label="Kategori"
          className="absolute inset-x-0 w-full h-11 opacity-0"
          value={category}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="ALL">Semua</option>
          {categories.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label className={pill} data-active={sort !== "popular"}>
        Urutkan <ChevronDown size={15} />
        <select
          aria-label="Urutkan produk"
          className="absolute inset-x-0 w-full h-11 opacity-0"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="popular">Rekomendasi</option>
          <option value="price_asc">Harga terendah</option>
          <option value="price_desc">Harga tertinggi</option>
          <option value="name_asc">Nama A–Z</option>
        </select>
      </label>
      <dialog
        ref={dialog}
        aria-label="Harga"
        className="m-auto w-[92%] max-w-sm rounded-3xl p-5 backdrop:bg-black/35"
        onClose={(e) => {
          e.currentTarget.querySelector("form")?.reset();
          e.currentTarget.querySelectorAll("input").forEach((field) => field.setCustomValidity(""));
        }}
      >
        <form
          className="space-y-4"
          onInput={(e) =>
            e.currentTarget
              .querySelectorAll("input")
              .forEach((input) => input.setCustomValidity(""))
          }
          onSubmit={(e) => {
            e.preventDefault();
            const [low, high] = e.currentTarget.querySelectorAll("input");
            const min = low.value ? low.valueAsNumber : undefined,
              max = high.value ? high.valueAsNumber : undefined;
            if (max != null && max < (min ?? 0)) {
              high.setCustomValidity("Harga maksimum terlalu rendah.");
              high.reportValidity();
              return;
            }
            setRange({ min, max });
            dialog.current?.close();
          }}
        >
          <div className="flex justify-between">
            <strong>Filter harga</strong>
            <button type="button" onClick={() => dialog.current?.close()}>
              Batal
            </button>
          </div>
          {(["min", "max"] as const).map((key) => (
            <label key={key} className="block text-sm">
              Harga {key === "min" ? "minimum" : "maksimum"} (Rp)
              <input
                className="w-full rounded-xl bg-stone-100 p-3 mt-1"
                type="number"
                inputMode="numeric"
                min="0"
                max="999999999999999"
                defaultValue={range[key] ?? ""}
              />
            </label>
          ))}
          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => {
                setRange({});
                dialog.current?.close();
              }}
            >
              Reset
            </button>
            <button className="bg-[#b02524] rounded-full text-white px-6 py-3">Terapkan</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
