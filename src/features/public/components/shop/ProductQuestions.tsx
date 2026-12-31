import { useEffect, useState } from "react";
import { ChevronDown, Plus, Reply } from "lucide-react";
import { ShopEmpty } from "./ShopEmpty";

type Post = { id: number; body: string; created_at: string; replies: number };
type Props = {
  id: string;
  signedIn: boolean;
  login: () => void;
  parent?: number;
  answered?: (count: number) => void;
};

export function ProductQuestions({ id, signedIn, login, parent, answered }: Props) {
  const [rows, setRows] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<number>();
  const [more, setMore] = useState(false);
  const [revision, reload] = useState(0);
  const [open, setOpen] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const url = "/api/shop/products/" + encodeURIComponent(id) + "/questions";
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (parent) query.set("question_id", String(parent));
    if (cursor) query.set("before", String(cursor));
    setLoading(true);
    setFailed(false);
    fetch(url + "?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!Array.isArray(result.data)) throw Error();
        setRows((old) => (cursor ? [...old, ...result.data] : result.data));
        setMore(result.more === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [url, parent, cursor, revision]);

  async function send() {
    if (saving || loading || !draft.trim()) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft.trim(), question_id: parent }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        setError(result.error || "Pesan gagal dikirim.");
        return;
      }
      if (parent) answered?.(result.replies);
      setEditing(false);
      setDraft("");
      setCursor(undefined);
      reload((n) => n + 1);
    } catch {
      setError("Pesan gagal dikirim. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      {!parent && <p className="text-xs text-stone-600">Diskusi publik. Hindari data pribadi.</p>}
      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            disabled={saving}
            aria-label={parent ? "Jawaban" : "Pertanyaan"}
            placeholder={parent ? "Tulis jawaban…" : "Tulis pertanyaan…"}
            rows={3}
            maxLength={500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full rounded-xl border border-stone-200 p-3 text-base"
          />
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" disabled={saving} onClick={() => setEditing(false)}>
              Batal
            </button>
            <button
              type="button"
              onClick={send}
              disabled={loading || saving || !draft.trim()}
              className="rounded-full py-3 px-5 bg-red-700 text-white disabled:opacity-50"
            >
              {saving ? "Mengirim…" : "Kirim"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="flex min-h-11 items-center gap-2 font-semibold text-red-700"
          onClick={() => (parent || signedIn ? setEditing(true) : login())}
        >
          {parent ? <Reply size={18} /> : <Plus size={18} />}
          {parent ? "Jawab" : signedIn ? "Ajukan pertanyaan" : "Masuk untuk bertanya"}
        </button>
      )}
      {!parent && !loading && !failed && !rows.length && !editing && (
        <ShopEmpty title="Belum ada pertanyaan" detail="Tanyakan hal yang ingin Anda ketahui." />
      )}
      {rows.map((row) => (
        <div key={row.id} className="border-t border-stone-200 py-3 wrap-anywhere">
          {parent ? (
            <>
              <p className="whitespace-pre-wrap">{row.body}</p>
              <small className="text-stone-500">{row.created_at.split(" ")[0]}</small>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-expanded={open === row.id}
                onClick={() => setOpen(open === row.id ? undefined : row.id)}
                className="flex items-center justify-between gap-3 w-full text-left min-h-11"
              >
                <span className="min-w-0 font-semibold">
                  {row.body}
                  <span className="block text-xs font-normal text-stone-600 mt-1">
                    Jawaban · {row.replies}
                  </span>
                </span>
                <ChevronDown
                  size={18}
                  className={
                    "shrink-0 motion-safe:transition-transform " +
                    (open === row.id ? "rotate-180" : "")
                  }
                />
              </button>
              {open === row.id && (
                <div className="pl-4">
                  <ProductQuestions
                    id={id}
                    signedIn={signedIn}
                    login={login}
                    parent={row.id}
                    answered={(count) =>
                      setRows((old) =>
                        old.map((r) => (r.id === row.id ? { ...r, replies: count } : r)),
                      )
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {loading ? (
        <p role="status">Memuat…</p>
      ) : failed ? (
        <button type="button" onClick={() => reload((v) => v + 1)}>
          Gagal memuat. Coba lagi
        </button>
      ) : (
        more && (
          <button
            type="button"
            className="min-h-11 text-red-700"
            onClick={() => setCursor(rows[rows.length - 1].id)}
          >
            Lihat lainnya
          </button>
        )
      )}
    </div>
  );
}
