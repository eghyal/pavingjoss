import type { HydratedMusicRoomState } from "./musicTypes";

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const MUSIC_LAST_ROOM_STORAGE_KEY = "erp_music_last_room_id";
export const MUSIC_VOLUME_STORAGE_KEY = "erp_music_volume";

let ytApiPromise: Promise<any> | null = null;

export function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const src = "https://www.youtube.com/iframe_api";
    const script =
      document.querySelector<HTMLScriptElement>('script[src="' + src + '"]') ??
      document.createElement("script");
    const previous = window.onYouTubeIframeAPIReady;
    function finish() {
      clearTimeout(timer);
      script.removeEventListener("error", finish);
      if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous;
      if (!window.YT?.Player) {
        script.remove();
        ytApiPromise = null;
        resolve(null);
      } else resolve(window.YT);
    }
    function ready() {
      try {
        previous?.();
      } finally {
        finish();
      }
    }
    const timer = window.setTimeout(finish, 12000);
    window.onYouTubeIframeAPIReady = ready;
    script.addEventListener("error", finish, { once: true });
    if (!script.isConnected) {
      script.src = src;
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function computeExpectedPlaybackPosition(room: HydratedMusicRoomState | null): number {
  if (!room || !room.currentTrack) return 0;
  if (!room.isPlaying) return Math.max(0, room.playbackPositionSec || 0);
  const delta = Math.max(0, (Date.now() - room.playbackUpdatedAtMs) / 1000);
  const live = Math.max(0, (room.playbackPositionSec || 0) + delta);
  const maxDur = room.currentTrack.durationSec > 0 ? room.currentTrack.durationSec : 0;
  return maxDur > 0 ? Math.min(live, maxDur) : live;
}
