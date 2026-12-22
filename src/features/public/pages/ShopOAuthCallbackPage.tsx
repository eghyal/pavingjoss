import React, { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldAlert, X } from "lucide-react";
import { supabase } from "@/utils/supabase";

export const SHOP_OAUTH_CHANNEL = "shop_oauth_channel";
export const SHOP_OAUTH_STORAGE_KEY = "shop_oauth_callback_payload";
export const SHOP_OAUTH_REQUEST_KEY = "shop_oauth_request";

export interface ShopOAuthPopupPayload {
  type: "SHOP_OAUTH_RESULT";
  success: boolean;
  requestId?: string;
  provider?: string;
  access_token?: string;
  error?: string;
  code?: string;
  ts: number;
}

function emitResultToParent(payload: ShopOAuthPopupPayload) {
  let sent = false;
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, window.location.origin);
      sent = true;
    }
  } catch {}

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(SHOP_OAUTH_CHANNEL);
      channel.postMessage(payload);
      channel.close();
      sent = true;
    }
  } catch {}

  if (!sent) {
    try {
      localStorage.setItem(SHOP_OAUTH_STORAGE_KEY, JSON.stringify(payload));
    } catch {}
  }
}

export default function ShopOAuthCallbackPage() {
  const [status, setStatus] = useState<"PROCESSING" | "SUCCESS" | "ERROR">("PROCESSING");
  const [message, setMessage] = useState("Memverifikasi sesi Google Anda...");

  useEffect(() => {
    let active = true;
    let closeTimer: number | undefined;

    const query = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    let popupRequest: string | null = null;
    try {
      popupRequest = sessionStorage.getItem(SHOP_OAUTH_REQUEST_KEY);
      sessionStorage.removeItem(SHOP_OAUTH_REQUEST_KEY);
    } catch {}
    const requestId = popupRequest || query.get("req") || undefined;
    const provider = popupRequest ? "GOOGLE" : query.get("provider")?.toUpperCase();

    const handleCallback = async () => {
      try {
        if (!requestId || provider !== "GOOGLE") {
          throw new Error("Percobaan masuk Google tidak tersedia.");
        }
        const oauthError = query.get("error") || fragment.get("error");
        if (oauthError) throw new Error("Otorisasi Google dibatalkan atau gagal.");

        const authorizationCode = query.get("code");
        let accessToken = fragment.get("access_token");
        if (authorizationCode) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(authorizationCode);
          if (error) throw new Error("Sesi Google gagal diverifikasi.");
          accessToken = data.session?.access_token || null;
        }
        if (!accessToken) throw new Error("Sesi otorisasi Google tidak ditemukan.");
        window.history.replaceState(null, "", window.location.pathname);
        emitResultToParent({
          type: "SHOP_OAUTH_RESULT",
          success: true,
          requestId,
          provider,
          access_token: accessToken,
          ts: Date.now(),
        });
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        if (!active) return;
        setStatus("SUCCESS");
        setMessage("Berhasil terhubung! Mengembalikan Anda ke Toko Pabrik...");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Autentikasi Google gagal diproses.";
        emitResultToParent({
          type: "SHOP_OAUTH_RESULT",
          success: false,
          requestId,
          provider,
          error: message,
          code: "OAUTH_CALLBACK_ERROR",
          ts: Date.now(),
        });
        if (!active) return;
        setStatus("ERROR");
        setMessage(message);
      }
      closeTimer = window.setTimeout(() => window.close(), 600);
    };

    void handleCallback();

    return () => {
      active = false;
      if (closeTimer) window.clearTimeout(closeTimer);
    };
  }, []);

  return (
    <div className="min-h-screen bg-stone-50 flex items-center justify-center p-6 text-stone-900">
      <div className="w-full max-w-sm bg-white border border-stone-200 rounded-2xl shadow-lg p-6 text-center space-y-4">
        <div className="flex justify-center">
          {status === "PROCESSING" && (
            <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center text-stone-700">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          )}
          {status === "SUCCESS" && (
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          )}
          {status === "ERROR" && (
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-[#b02524]">
              <ShieldAlert className="w-6 h-6" />
            </div>
          )}
        </div>

        <div className="space-y-1">
          <h1 className="text-sm font-bold text-stone-900">
            {status === "PROCESSING"
              ? "Menyambungkan Akun..."
              : status === "SUCCESS"
              ? "Autentikasi Berhasil"
              : "Autentikasi Tidak Selesai"}
          </h1>
          <p className="text-xs text-stone-500 leading-relaxed">{message}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            try {
              window.close();
            } catch {}
          }}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-semibold text-stone-700 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Tutup Jendela</span>
        </button>
      </div>
    </div>
  );
}
