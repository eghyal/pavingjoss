type Props = { title: string; detail: string; catalog?: () => void; inquiry?: () => void };
export function ShopEmpty({ title, detail, catalog, inquiry }: Props) {
  const button = "min-h-9 rounded-xl px-3 text-xs font-bold text-stone-950 transition-colors";
  const primary = " bg-[#b02524]/55 hover:bg-[#b02524]/60";
  return (
    <div className="py-10 text-center text-stone-950" role="status">
      <div className="opacity-60 contrast-more:opacity-100">
        <h3 className="text-sm font-bold">{title}</h3>
        <p className="mt-1 text-xs">{detail}</p>
      </div>
      {(catalog || inquiry) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {catalog && (
            <button type="button" className={button + primary} onClick={catalog}>
              Lihat Katalog
            </button>
          )}
          {inquiry && (
            <button
              type="button"
              className={button + (catalog ? " border border-stone-300" : primary)}
              onClick={inquiry}
            >
              Kirim Inquiry
            </button>
          )}
        </div>
      )}
    </div>
  );
}
