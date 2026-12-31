export const emptyAction = " bg-neutral-100 text-neutral-950 hover:bg-neutral-200";

type Props = {
  art?: React.ReactNode;
  title: string;
  detail: string;
  catalog?: () => void;
  inquiry?: () => void;
};
export function ShopEmpty({ art, title, detail, catalog, inquiry }: Props) {
  const button = "min-h-9 rounded-xl px-3 text-xs font-bold text-neutral-950 transition-colors";
  return (
    <div className="py-10 text-center text-neutral-950" role="status">
      <div className="opacity-60 contrast-more:opacity-100">
        {art}
        <h3 className="text-sm font-bold">{title}</h3>
        <p className="mt-1 text-xs">{detail}</p>
      </div>
      {(catalog || inquiry) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {catalog && (
            <button type="button" className={button + emptyAction} onClick={catalog}>
              Lihat Katalog
            </button>
          )}
          {inquiry && (
            <button
              type="button"
              className={button + (catalog ? " border border-neutral-300" : emptyAction)}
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
