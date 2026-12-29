import {ShopEmpty} from "./ShopEmpty";
import { useEffect, useState } from "react";
import { Star } from "lucide-react";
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
}: {
  id: string;
  signedIn: boolean;
  login: () => void;
  refresh: () => void;
}) {
  const [reviews, setReviews] = useState<ResponseData>();
  const [draft, setDraft] = useState<Review>({ rating: 0, comment: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [version, reload] = useState(0);
  const url = "/api/shop/products/" + encodeURIComponent(id) + "/reviews";
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch(url + "?offset=" + offset, { signal: controller.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const result: ResponseData = await r.json();
        if (controller.signal.aborted) return;
        if (!Array.isArray(result?.data) || !result.summary ||
            (result.summary.rating != null && !Number.isFinite(result.summary.rating))) throw Error();
        setReviews(result);
        if (result.mine && !offset) setDraft((prev) => (prev.comment ? prev : result.mine!));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Ulasan gagal dimuat.");
      });
    return () => controller.abort();
  }, [url, offset, version]);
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
  return (
    <section className="mt-6 space-y-3 border-t border-stone-200 pt-4 text-sm">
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
      {reviews && !reviews.summary.review_count && <ShopEmpty title="Belum ada ulasan" detail="Bagikan pengalaman pertama Anda."/>}
      {reviews?.data.map((row, i) => (
        <div key={i} className="rounded-xl bg-stone-50 p-3 wrap-anywhere">
          <strong className="text-amber-700">★ {row.rating}</strong> {row.comment}
        </div>
      ))}
      <div className="flex gap-4">
        {offset > 0 && <button onClick={() => setOffset(offset - 20)}>Sebelumnya</button>}
        {reviews && reviews.summary.review_count > offset + 20 && (
          <button onClick={() => setOffset(offset + 20)}>Berikutnya</button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={() => reload((v) => v + 1)}>Muat ulang</button>
        </p>
      )}
      {!signedIn ? (
        <button className={reviews?.summary.review_count === 0 ? "font-bold text-neutral-950" : "font-bold text-red-700"} onClick={login}>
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
    </section>
  );
}
