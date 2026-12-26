import crypto from "crypto";
import type { MusicTrackSource } from "./musicSocketHub.ts";

export interface DiscoveredMusicTrack {
  externalId: string;
  trackSource: MusicTrackSource;
  title: string;
  artist: string;
  album: string | null;
  genre?: string | null;
  artworkUrl: string | null;
  streamUrl: string | null;
  durationSec: number;
  regionTag?: "ID" | "GLOBAL";
}

export interface AutoplayResolution {
  track: DiscoveredMusicTrack;
  reason: "AUTOPLAY_GENRE" | "AUTOPLAY_TRENDING";
  addedByLabel: string;
}

const searchCache = new Map<string, { ts: number; tracks: DiscoveredMusicTrack[] }>();
const SEARCH_CACHE_TTL_MS = 60_000;
export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function inferGenreLabel(
  title?: string | null,
  artist?: string | null,
  album?: string | null,
  explicitGenre?: string | null,
): string {
  if (explicitGenre && explicitGenre.trim()) return explicitGenre.trim();
  const hay = `${title || ""} ${artist || ""} ${album || ""}`.toLowerCase();

  if (/\b(lofi|lo-fi|chillhop|study beats|beats to relax)\b/.test(hay)) return "Lofi & Chill";
  if (/\b(jazz|bossa nova|saxophone|swing)\b/.test(hay)) return "Jazz";
  if (/\b(dangdut|koplo|campursari|denny caknan|happy asmara|ndarboy)\b/.test(hay))
    return "Dangdut & Koplo";
  if (/\b(k-pop|kpop|bts|blackpink|newjeans|aespa|ive|seventeen|stray kids|twice)\b/.test(hay))
    return "K-Pop";
  if (/\b(j-pop|jpop|yoasobi|ado|kenshi yonezu|anime|city pop)\b/.test(hay)) return "J-Pop";
  if (/\b(acoustic|unplugged|gitar|guitar|folk|ballad)\b/.test(hay)) return "Acoustic";
  if (/\b(hip hop|hip-hop|rap|trap|drill|kendrick|drake|rich brian)\b/.test(hay)) return "Hip-Hop";
  if (/\b(r&b|rnb|soul|the weeknd|sza|frank ocean|niki|keshi)\b/.test(hay)) return "R&B & Soul";
  if (/\b(edm|house|techno|electronic|synth|dubstep|remix|dj )\b/.test(hay)) return "Electronic";
  if (/\b(rock|metal|punk|grunge|alternative|sheila on 7|dewa 19|noah|peterpan)\b/.test(hay))
    return "Rock & Alternative";
  if (
    /\b(indie|hindia|feast|reality club|tulus|fiersa|payung teduh|pamungkas|sal priadi)\b/.test(hay)
  )
    return "Indie & Pop";
  if (/\b(classical|piano|orchestra|symphony|violin|ambient|meditation)\b/.test(hay))
    return "Ambient & Classical";
  if (
    /\b(mahalini|tiara andini|lyodra|rizky febian|raisa|afgan|judika|rossa|bernady|bernadya|juicy luicy|ziva)\b/.test(
      hay,
    )
  )
    return "Indonesian Pop";

  return "Pop & Trending";
}

function isAudioUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 1000 || !isSafeExternalHttpUrl(url)) return false;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  if (
    /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com)\.?$/i.test(
      parsed.hostname,
    )
  )
    return false;
  return !/\.(mp4|mov|webm|mkv|avi|html?)$/i.test(parsed.pathname);
}

export function isAudioTrack(
  track: { trackSource?: unknown; streamUrl?: unknown } | null | undefined,
) {
  return track?.trackSource === "DIRECT_AUDIO" && isAudioUrl(track.streamUrl);
}

async function audius(query: string | null, limit: number): Promise<DiscoveredMusicTrack[]> {
  const url = new URL("https://api.audius.co/v1/tracks/" + (query ? "search" : "trending"));
  url.searchParams.set("app_name", "ERP_Music_Player");
  url.searchParams.set("limit", String(limit));
  if (query) url.searchParams.set("query", query);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return [];
    const { data } = await response.json();
    if (!Array.isArray(data)) return [];
    return data
      .filter((item) => item?.id && item.is_streamable !== false && !item.is_stream_gated)
      .slice(0, limit)
      .map((item) => ({
        externalId: String(item.id),
        trackSource: "DIRECT_AUDIO",
        title: String(item.title || "Online Track"),
        artist: String(item.user?.name || item.user?.handle || "Audius Artist"),
        album: null,
        genre: item.genre || inferGenreLabel(item.title, item.user?.name),
        artworkUrl: item.artwork?.["480x480"] || item.artwork?.["150x150"] || null,
        streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id)}/stream?app_name=ERP_Music_Player`,
        durationSec: Number(item.duration || 0),
      }));
  } catch {
    return [];
  }
}

// Optional operator-curated tracks remain available during provider outages.
function catalog(query: string, limit: number): DiscoveredMusicTrack[] {
  const raw = process.env.MUSIC_CATALOG_JSON;
  if (!raw) return [];
  try {
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return [];
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term && term !== "&");
    return entries
      .filter(
        (item) =>
          item &&
          isAudioUrl(item.url) &&
          typeof item.title === "string" &&
          item.title.trim() &&
          typeof item.artist === "string",
      )
      .map((item) => ({
        externalId: crypto.createHash("sha1").update(item.url).digest("hex").slice(0, 16),
        trackSource: "DIRECT_AUDIO" as const,
        title: item.title.trim(),
        artist: item.artist.trim(),
        album: null,
        genre: inferGenreLabel(
          item.title,
          item.artist,
          null,
          typeof item.genre === "string" ? item.genre : null,
        ),
        streamUrl: item.url,
        artworkUrl: isAudioUrl(item.artworkUrl) ? item.artworkUrl : null,
        durationSec:
          Number.isSafeInteger(item.durationSec) && item.durationSec > 0 ? item.durationSec : 0,
      }))
      .filter((t) =>
        terms.every((term) => [t.title, t.artist, t.genre].join(" ").toLowerCase().includes(term)),
      )
      .slice(0, limit);
  } catch {
    return [];
  }
}

function uniqueTracks(tracks: DiscoveredMusicTrack[]) {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    const key = [t.artist, t.title].join("|").trim().toLowerCase();
    if (seen.has(key) || !isAudioTrack(t)) return false;
    seen.add(key);
    return true;
  });
}

export async function searchOnlineMusicTracks(
  query: string,
  options?: { mode?: "preview" | "full"; limit?: number },
): Promise<DiscoveredMusicTrack[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const mode = options?.mode === "preview" ? "preview" : "full";
  const limit = options?.limit ?? (mode === "preview" ? 7 : 16);

  // Direct external audio URL (.mp3, .m4a, .ogg, .wav, .aac, stream)
  if (/^https?:\/\//i.test(cleanQuery)) {
    if (!isAudioUrl(cleanQuery)) return [];
    const urlObj = new URL(cleanQuery);
    let name = urlObj.pathname.split("/").filter(Boolean).pop() || urlObj.hostname;
    try {
      name = decodeURIComponent(name);
    } catch {
      /* Keep the encoded name. */
    }
    const rawName = name.replace(/\.(mp3|m4a|ogg|wav|aac|flac)$/i, "");
    return [
      {
        externalId: crypto.createHash("sha1").update(cleanQuery).digest("hex").slice(0, 16),
        trackSource: "DIRECT_AUDIO",
        title: rawName || "Direct Audio Stream",
        artist: urlObj.hostname,
        album: "Web Stream",
        genre: "Web Stream",
        artworkUrl: null,
        streamUrl: cleanQuery,
        durationSec: 0,
      },
    ];
  }

  const cacheKey = `${mode}:${limit}:${cleanQuery.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
    return cached.tracks;
  }

  const local = catalog(cleanQuery, limit);
  const tracks = uniqueTracks([
    ...local,
    ...(local.length >= limit ? [] : await audius(cleanQuery, limit)),
  ]).slice(0, limit);
  if (tracks.length) {
    if (searchCache.size >= 128) searchCache.delete(searchCache.keys().next().value!);
    searchCache.set(cacheKey, { ts: Date.now(), tracks });
  }
  return tracks;
}

let trendingCache: { ts: number; tracks: DiscoveredMusicTrack[] } | undefined;

export async function getTrendingTracks(region: "ID" | "GLOBAL" | "MIX" = "MIX") {
  if (region === "ID") return searchOnlineMusicTracks("Indonesian pop");
  if (!trendingCache || Date.now() - trendingCache.ts > 900_000) {
    const tracks = await audius(null, 24);
    if (tracks.length) trendingCache = { ts: Date.now(), tracks };
  }
  return uniqueTracks([
    ...(region === "MIX" ? catalog("", 24) : []),
    ...(trendingCache?.tracks ?? []),
  ]);
}

function pickCandidateFromPool(
  pool: DiscoveredMusicTrack[],
  excludeExternalIds: Set<string>,
  topWindow = 4,
): DiscoveredMusicTrack | null {
  const filtered = pool.filter(
    (item) => item?.externalId && !excludeExternalIds.has(item.externalId),
  );
  if (filtered.length === 0) return null;
  const ceiling = Math.min(filtered.length, Math.max(1, topWindow));
  const idx = Math.floor(Math.random() * ceiling);
  return filtered[idx];
}

export async function resolveNextAutoplayTrack(
  currentTrack: {
    externalId?: string;
    trackSource?: MusicTrackSource;
    title?: string;
    artist?: string;
    album?: string | null;
    genre?: string | null;
  } | null,
  excludeExternalIds: Set<string>,
): Promise<AutoplayResolution | null> {
  const detectedGenre = currentTrack
    ? inferGenreLabel(
        currentTrack.title,
        currentTrack.artist,
        currentTrack.album,
        currentTrack.genre,
      )
    : null;

  const excluded = new Set(excludeExternalIds);
  if (currentTrack?.externalId) excluded.add(currentTrack.externalId);
  const artist = currentTrack?.artist?.trim().toLowerCase();
  const title = currentTrack?.title?.trim().toLowerCase();
  const eligible = (t: DiscoveredMusicTrack) =>
    !excluded.has(t.externalId) &&
    !(artist === t.artist.trim().toLowerCase() && title === t.title.trim().toLowerCase());
  if (detectedGenre && detectedGenre !== "Web Stream") {
    const similar = (await searchOnlineMusicTracks(detectedGenre)).filter(eligible);
    const matches = similar.filter((t) => t.genre?.toLowerCase() === detectedGenre.toLowerCase());
    const freshArtists = matches.filter((t) => t.artist.toLowerCase() !== artist);
    const track = pickCandidateFromPool(
      freshArtists.length ? freshArtists : matches.length ? matches : similar,
      excluded,
    );
    if (track) return { track, reason: "AUTOPLAY_GENRE", addedByLabel: "Autoplay · Similar music" };
  }
  const track = pickCandidateFromPool((await getTrendingTracks()).filter(eligible), excluded);
  return track ? { track, reason: "AUTOPLAY_TRENDING", addedByLabel: "Autoplay · Trending" } : null;
}
