import { ProductQuestions } from "./ProductQuestions";
import { ShopEmpty } from "./ShopEmpty";
import { useEffect, useState } from "react";
import { MessageSquare, Star } from "lucide-react";
type Review = { rating: number; comment: string };
type ResponseData = {
  data: Review[];
  summary: { rating: number | null; review_count: number };
  mine: Review | null;
};
export function ProductReviews({
  id,
  signedIn,
  login,
  refresh,
  standalone = false,
}: {
  id: string;
  signedIn: boolean;
  login: () => void;
  refresh: () => void;
  standalone?: boolean;
}) {
  const [faq, setFaq] = useState(false);
  const [reviews, setReviews] = useState<ResponseData>();
  const [draft, setDraft] = useState<Review>({ rating: 0, comment: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [version, reload] = useState(0);
  const url = "/api/shop/products/" + encodeURIComponent(id) + "/reviews";
  useEffect(() => {
    if (faq) return;
    const controller = new AbortController();
    setError("");
    fetch(url + "?offset=" + offset, { signal: controller.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result: ResponseData = await r.json();
        if (controller.signal.aborted) return;
        if (
          !Array.isArray(result?.data) ||
          !result.summary ||
          (result.summary.rating != null && !Number.isFinite(result.summary.rating))
        )
          throw Error();
        setReviews(result);
        if (result.mine && !offset) setDraft((prev) => (prev.comment ? prev : result.mine!));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Ulasan gagal dimuat.");
      });
    return () => controller.abort();
  }, [url, offset, version, faq]);
  async function save() {
    setSaving(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!r.ok) {
        setError((await r.json()).error || "Ulasan gagal disimpan.");
        return;
      }
      setOffset(0);
      reload((v) => v + 1);
      refresh();
    } catch {
      setError("Ulasan gagal disimpan. Coba kembali.");
    } finally {
      setSaving(false);
    }
  }
  const empty = !faq && reviews?.summary.review_count === 0 && !error;
  return (
    <section
      className={`text-sm ${empty ? "flex flex-col" : "space-y-3"} ${standalone ? (empty ? "min-h-[60dvh]" : "") : "mt-6 border-t border-stone-200 pt-4"}`}
    >
      <div
        className="grid grid-cols-2 border-b border-stone-200"
        role="group"
        aria-label="Diskusi produk"
      >
        {["Ulasan", "FAQ"].map((name, index) => (
          <button
            key={name}
            type="button"
            aria-pressed={faq === (index === 1)}
            onClick={() => setFaq(index === 1)}
            className="min-h-11 font-semibold border-b-2 border-transparent aria-pressed:border-red-700 aria-pressed:text-red-700 motion-safe:transition-colors"
          >
            {name}
          </button>
        ))}
      </div>
      {faq ? (
        <ProductQuestions id={id} signedIn={signedIn} login={login} />
      ) : (
        <>
          {!empty && (
            <h3 className="font-bold">
              Ulasan produk{" "}
              {reviews &&
                (reviews.summary.rating
                  ? " · ★ " +
                    reviews.summary.rating.toFixed(1) +
                    " (" +
                    reviews.summary.review_count +
                    ")"
                  : null)}
            </h3>
          )}
          {empty && (
            <div className="grid flex-1 place-items-center">
              <ShopEmpty
                art={
                  <MessageSquare
                    aria-hidden
                    size={44}
                    strokeWidth={1.6}
                    className="mx-auto mb-3 text-neutral-600"
                  />
                }
                title="Belum ada ulasan"
                detail="Bagikan pengalaman pertama Anda."
              />
            </div>
          )}
          {reviews?.data.map((row, i) => (
            <div key={i} className="rounded-xl bg-stone-50 p-3 wrap-anywhere">
              <strong className="text-amber-700">★ {row.rating}</strong> {row.comment}
            </div>
          ))}
          {!empty && (
            <div className="flex gap-4">
              {offset > 0 && <button onClick={() => setOffset(offset - 20)}>Sebelumnya</button>}
              {reviews && reviews.summary.review_count > offset + 20 && (
                <button onClick={() => setOffset(offset + 20)}>Berikutnya</button>
              )}
            </div>
          )}
          {error && (
            <p role="alert">
              {error} <button onClick={() => reload((v) => v + 1)}>Muat ulang</button>
            </p>
          )}
          {!signedIn ? (
            <button
              className={
                reviews?.summary.review_count === 0
                  ? "font-bold text-neutral-950"
                  : "font-bold text-red-700"
              }
              onClick={login}
            >
              Masuk untuk memberi ulasan
            </button>
          ) : (
            reviews && (
              <fieldset disabled={saving} className="space-y-2">
                <legend className="font-semibold">Penilaian Anda</legend>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    type="button"
                    key={n}
                    aria-label={n + " bintang"}
                    aria-pressed={draft.rating === n}
                    onClick={() => setDraft({ ...draft, rating: n })}
                    className="p-2 text-amber-500"
                  >
                    <Star fill={draft.rating >= n ? "currentColor" : "none"} />
                  </button>
                ))}
                <textarea
                  aria-label="Komentar"
                  placeholder="Bagaimana kualitas produk ini?"
                  maxLength={500}
                  value={draft.comment}
                  onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
                  className="w-full p-3 rounded-xl border border-stone-200"
                />
                <button
                  type="button"
                  className="bg-red-700 text-white font-bold rounded-xl px-4 py-3 disabled:opacity-50"
                  disabled={!draft.comment.trim() || !draft.rating}
                  onClick={save}
                >
                  {saving ? "Menyimpan…" : reviews.mine ? "Perbarui ulasan" : "Kirim ulasan"}
                </button>
              </fieldset>
            )
          )}
        </>
      )}
    </section>
  );
}
