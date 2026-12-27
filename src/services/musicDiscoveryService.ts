import fs from "node:fs";
import path from "node:path";
import { dataDirectory } from "../config/storagePaths.ts";
/**
 * Music Discovery, Live Search Preview, Trending Charts (Indonesia & Global),
 * and Two-Tier Autoplay Recommendation Engine
 *
 * Priority Waterfall when queue completes:
 *   (a) Popular trending & same genre / YouTube Music Up-Next Radio (`RDAMVM<id>`)
 *   (b) Popular on Trending Charts (Indonesia `ID` + Global `US` mix)
 */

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

const YT_MUSIC_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// Lightweight 60s cache for debounced live search previews
const searchCache = new Map<string, { ts: number; tracks: DiscoveredMusicTrack[] }>();
const SEARCH_CACHE_TTL_MS = 60_000;

// 15-minute cache for Indonesia & Global trending charts
let trendingCache: {
  ts: number;
  idTracks: DiscoveredMusicTrack[];
  globalTracks: DiscoveredMusicTrack[];
} | null = null;
const TRENDING_CACHE_TTL_MS = 15 * 60_000;

// Curated resilient fallback pool in case upstream music providers throttle or time out
const RESILIENT_TRENDING_FALLBACK: DiscoveredMusicTrack[] = [
  {
    externalId: "1N8hOpMqvYs",
    trackSource: "YOUTUBE",
    title: "Lofi Rain Chill Beats for Sleep, Study & Relax (1 Hour)",
    artist: "Zyra Music",
    album: "Lofi Rain Chill Beats for Sleep, Study & Relax (1 Hour)",
    genre: "Lofi & Chill",
    artworkUrl: "https://i.ytimg.com/vi/1N8hOpMqvYs/hqdefault.jpg",
    streamUrl: "https://www.youtube.com/watch?v=1N8hOpMqvYs",
    durationSec: 5738,
    regionTag: "ID",
  },
  {
    externalId: "YmJWK",
    trackSource: "DIRECT_AUDIO",
    title: "kirbytape mix vol. 13 - lofi house edition",
    artist: "omgkirby",
    album: null,
    genre: "Electronic",
    artworkUrl:
      "https://v.monophonic.digital/content/QmPHYjy9G8XDH6izXRJeBU7zD3NEeyuh6vap2cATvkisfu/480x480.jpg",
    streamUrl:
      "https://discoveryprovider.audius.co/v1/tracks/YmJWK/stream?app_name=ERP_Music_Player",
    durationSec: 1690,
  },
  {
    externalId: "kAw9xGI8vgk",
    trackSource: "YOUTUBE",
    title: "3 Hours of Chill Lofi Music for DEEP Sleep or Study Session",
    artist: "Lumosound",
    album: "3 Hours of Chill Lofi Music for DEEP Sleep or Study Session",
    genre: "Lofi & Chill",
    artworkUrl: "https://i.ytimg.com/vi/kAw9xGI8vgk/hqdefault.jpg",
    streamUrl: "https://www.youtube.com/watch?v=kAw9xGI8vgk",
    durationSec: 11017,
    regionTag: "ID",
  },
  {
    externalId: "YZv07",
    trackSource: "DIRECT_AUDIO",
    title: "Lofi",
    artist: "sorrydeath",
    album: null,
    genre: "Hip-Hop/Rap",
    artworkUrl:
      "https://v.monophonic.digital/content/QmduXD5yvSViKbYUDf8xXFcGxjp8dnuWcfsx2HvXT213qs/480x480.jpg",
    streamUrl:
      "https://discoveryprovider.audius.co/v1/tracks/YZv07/stream?app_name=ERP_Music_Player",
    durationSec: 45,
  },
];

export function extractYouTubeVideoId(input: string): string | null {
  try {
    const parsed = new URL(input.trim());
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function parseDurationTextToSec(text?: string | null): number {
  if (!text) return 0;
  const clean = String(text).trim();
  const parts = clean.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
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
    return "Pop Indonesia";

  return "Pop & Trending";
}

function collectInnertubeItems(node: any, out: any[]) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectInnertubeItems(item, out);
    return;
  }
  if (node.musicResponsiveListItemRenderer) {
    out.push(node.musicResponsiveListItemRenderer);
    return;
  }
  for (const key of Object.keys(node)) {
    collectInnertubeItems(node[key], out);
  }
}

function collectPanelVideoItems(node: any, out: any[]) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectPanelVideoItems(item, out);
    return;
  }
  if (node.playlistPanelVideoRenderer) {
    out.push(node.playlistPanelVideoRenderer);
    return;
  }
  if (node.musicTwoRowItemRenderer) {
    out.push(node.musicTwoRowItemRenderer);
  }
  for (const key of Object.keys(node)) {
    collectPanelVideoItems(node[key], out);
  }
}

function parseResponsiveRendererToTrack(
  r: any,
  fallbackGenre?: string | null,
  regionTag?: "ID" | "GLOBAL",
): DiscoveredMusicTrack | null {
  const videoId =
    r?.playlistItemData?.videoId ||
    r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    r?.navigationEndpoint?.watchEndpoint?.videoId;

  if (!videoId || typeof videoId !== "string") return null;

  const flexCols = Array.isArray(r?.flexColumns) ? r.flexColumns : [];
  const col0Runs = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
  const col1Runs = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

  const title = col0Runs
    .map((run: any) => run?.text || "")
    .join("")
    .trim();
  if (!title) return null;

  const metaTexts = col1Runs
    .map((run: any) => String(run?.text || "").trim())
    .filter((t: string) => t && t !== "•" && t !== "·");

  let durationSec = 0;
  const nonDurationMeta: string[] = [];
  for (const token of metaTexts) {
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(token)) {
      durationSec = parseDurationTextToSec(token);
    } else {
      nonDurationMeta.push(token);
    }
  }

  const cleanedMeta = nonDurationMeta.filter(
    (m) =>
      !/^(Song|Video|Single|EP|Album)$/i.test(m) &&
      !/^\d+(?:[.,]\d+)?[KMB]?\s+(plays|views|listeners)/i.test(m),
  );
  const artist = cleanedMeta[0] || "Online Track";
  const album = cleanedMeta[1] || null;

  const thumbs = r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
  const bestThumb =
    thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  return {
    externalId: videoId,
    trackSource: "YOUTUBE",
    title,
    artist,
    album,
    genre: inferGenreLabel(title, artist, album, fallbackGenre),
    artworkUrl: bestThumb,
    streamUrl: `https://www.youtube.com/watch?v=${videoId}`,
    durationSec,
    regionTag,
  };
}

export async function searchYouTubeMusicInnertube(
  query: string,
  options?: {
    limit?: number;
    gl?: "ID" | "US";
    timeoutMs?: number;
    fallbackGenre?: string | null;
    songsOnly?: boolean;
  },
): Promise<DiscoveredMusicTrack[]> {
  const limit = options?.limit ?? 16;
  const gl = options?.gl ?? "ID";
  const timeoutMs = options?.timeoutMs ?? 6000;
  const songsOnly = options?.songsOnly ?? true;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const bodyPayload: any = {
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20240724.00.00",
          hl: "en",
          gl,
        },
      },
      query,
    };
    if (songsOnly) {
      bodyPayload.params = "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D";
    }

    const resp = await fetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": YT_MUSIC_UA,
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
      },
      body: JSON.stringify(bodyPayload),
    });
    clearTimeout(timer);
    if (!resp.ok) return [];

    const data = await resp.json();
    const renderers: any[] = [];
    collectInnertubeItems(data, renderers);

    const results: DiscoveredMusicTrack[] = [];
    const seen = new Set<string>();

    for (const r of renderers) {
      const parsed = parseResponsiveRendererToTrack(
        r,
        options?.fallbackGenre,
        gl === "ID" ? "ID" : "GLOBAL",
      );
      if (!parsed || seen.has(parsed.externalId)) continue;
      seen.add(parsed.externalId);
      results.push(parsed);
      if (results.length >= limit) break;
    }

    return results;
  } catch {
    return [];
  }
}

export async function searchYouTubeWebHtml(
  query: string,
  limit = 14,
): Promise<DiscoveredMusicTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const resp = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`,
      {
        signal: controller.signal,
        headers: {
          "User-Agent": YT_MUSIC_UA,
          "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      },
    );
    clearTimeout(timer);
    if (!resp.ok) return [];
    const html = await resp.text();
    const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!match?.[1]) return [];
    const data = JSON.parse(match[1]);

    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents || [];
    const results: DiscoveredMusicTrack[] = [];
    const seen = new Set<string>();

    for (const sec of sections) {
      const items = sec?.itemSectionRenderer?.contents || [];
      for (const item of items) {
        const vr = item?.videoRenderer;
        if (!vr?.videoId || seen.has(vr.videoId)) continue;
        const title =
          vr?.title?.runs
            ?.map((r: any) => r.text)
            .join("")
            .trim() || "";
        if (!title) continue;
        const artist =
          vr?.ownerText?.runs?.[0]?.text || vr?.longBylineText?.runs?.[0]?.text || "YouTube";
        const durationSec = parseDurationTextToSec(vr?.lengthText?.simpleText);
        const thumbs = vr?.thumbnail?.thumbnails || [];
        const artworkUrl =
          thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;

        seen.add(vr.videoId);
        results.push({
          externalId: vr.videoId,
          trackSource: "YOUTUBE",
          title,
          artist,
          album: null,
          genre: inferGenreLabel(title, artist, null),
          artworkUrl,
          streamUrl: `https://www.youtube.com/watch?v=${vr.videoId}`,
          durationSec,
        });
        if (results.length >= limit) break;
      }
      if (results.length >= limit) break;
    }

    return results;
  } catch {
    return [];
  }
}

export async function searchAudiusOnlineTracks(
  query: string,
  limit = 12,
): Promise<DiscoveredMusicTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=ERP_Music_Player`,
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = Array.isArray(json?.data) ? json.data : [];

    return list.slice(0, limit).map((item: any) => ({
      externalId: String(item.id),
      trackSource: "DIRECT_AUDIO" as const,
      title: String(item.title || "Online Track"),
      artist: String(item.user?.name || item.user?.handle || "Audius Artist"),
      album: null,
      genre: item.genre ? String(item.genre) : inferGenreLabel(item.title, item.user?.name),
      artworkUrl: item.artwork?.["480x480"] || item.artwork?.["150x150"] || null,
      streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(String(item.id))}/stream?app_name=ERP_Music_Player`,
      durationSec: Number(item.duration || 0),
    }));
  } catch {
    return [];
  }
}

/**
 * Search songs/artists or resolve a direct YouTube/Audio URL.
 * Supports fast cached preview mode (`limit = 7`, cached 60s) for live typing dropdowns.
 */
export async function remoteSearch(
  query: string,
  options?: { mode?: "preview" | "full"; limit?: number },
): Promise<DiscoveredMusicTrack[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const mode = options?.mode === "preview" ? "preview" : "full";
  const limit = options?.limit ?? (mode === "preview" ? 7 : 16);

  // Case A: Direct YouTube / YouTube Music URL pasted
  const ytId = extractYouTubeVideoId(cleanQuery);
  if (ytId) {
    let title = "YouTube Online Track";
    let artist = "YouTube";
    let artworkUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (oembedRes.ok) {
        const meta = await oembedRes.json();
        if (meta?.title) title = String(meta.title);
        if (meta?.author_name) artist = String(meta.author_name);
        if (meta?.thumbnail_url) artworkUrl = String(meta.thumbnail_url);
      }
    } catch {}
    return [
      {
        externalId: ytId,
        trackSource: "YOUTUBE",
        title,
        artist,
        album: null,
        genre: inferGenreLabel(title, artist),
        artworkUrl,
        streamUrl: `https://www.youtube.com/watch?v=${ytId}`,
        durationSec: 0,
      },
    ];
  }

  const cacheKey = `${mode}:${limit}:${cleanQuery.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
    return cached.tracks;
  }

  let tracks = await searchYouTubeMusicInnertube(cleanQuery, {
    limit,
    gl: "ID",
    timeoutMs: mode === "preview" ? 3800 : 6000,
    songsOnly: true,
  });

  // Include audio-only alternatives alongside full search results.
  if (tracks.length === 0) {
    tracks = await searchYouTubeWebHtml(cleanQuery, limit);
  }
  if (!tracks.length || (mode === "full" && limit >= 3)) {
    const audio = await searchAudiusOnlineTracks(cleanQuery, limit);
    if (!tracks.length) tracks = audio;
    else if (audio.length)
      tracks = uniqueTracks([
        ...tracks.slice(0, 2),
        ...audio.slice(0, 3),
        ...tracks.slice(2),
      ]).slice(0, limit);
  }

  if (tracks.length > 0) {
    if (searchCache.size > 150) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { ts: Date.now(), tracks });
  }

  return tracks;
}

/**
 * Fetch YouTube Music Up-Next Radio (`RDAMVM<videoId>`) recommendations for a given track.
 * Mirrors BitChord's Innertube `next` radio queue expansion.
 */
async function fetchInnertubeUpNextRadio(
  videoId: string,
  gl: "ID" | "US" = "ID",
  genreHint?: string | null,
): Promise<DiscoveredMusicTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch("https://music.youtube.com/youtubei/v1/next?prettyPrint=false", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": YT_MUSIC_UA,
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20240724.00.00",
            hl: "en",
            gl,
          },
        },
        videoId,
        playlistId: `RDAMVM${videoId}`,
        isAudioOnly: true,
      }),
    });
    clearTimeout(timer);
    if (!resp.ok) return [];

    const data = await resp.json();
    const items: any[] = [];
    collectPanelVideoItems(data, items);

    const results: DiscoveredMusicTrack[] = [];
    const seen = new Set<string>([videoId]);

    for (const item of items) {
      const vid = item?.videoId || item?.navigationEndpoint?.watchEndpoint?.videoId;
      if (!vid || typeof vid !== "string" || seen.has(vid)) continue;

      const title =
        item?.title?.runs
          ?.map((r: any) => r.text)
          .join("")
          .trim() || "";
      if (!title) continue;

      const longRuns = Array.isArray(item?.longBylineText?.runs) ? item.longBylineText.runs : [];
      const shortRuns = Array.isArray(item?.shortBylineText?.runs) ? item.shortBylineText.runs : [];
      const artist = longRuns[0]?.text || shortRuns[0]?.text || "Online Track";
      const durationSec = parseDurationTextToSec(
        item?.lengthText?.runs?.[0]?.text || item?.lengthText?.simpleText,
      );
      const thumbs = item?.thumbnail?.thumbnails || [];
      const artworkUrl =
        thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

      seen.add(vid);
      results.push({
        externalId: vid,
        trackSource: "YOUTUBE",
        title,
        artist,
        album: null,
        genre: inferGenreLabel(title, artist, null, genreHint),
        artworkUrl,
        streamUrl: `https://www.youtube.com/watch?v=${vid}`,
        durationSec,
        regionTag: gl === "ID" ? "ID" : "GLOBAL",
      });

      if (results.length >= 16) break;
    }

    return results;
  } catch {
    return [];
  }
}

/**
 * Fetch live YouTube Music Charts for a specific country (`ID` = Indonesia, `US` = Global/US).
 */
async function fetchInnertubeRegionCharts(gl: "ID" | "US"): Promise<DiscoveredMusicTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const resp = await fetch("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": YT_MUSIC_UA,
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20240724.00.00",
            hl: "en",
            gl,
          },
        },
        browseId: "FEmusic_charts",
      }),
    });
    clearTimeout(timer);

    if (resp.ok) {
      const data = await resp.json();
      const renderers: any[] = [];
      collectInnertubeItems(data, renderers);

      const tracks: DiscoveredMusicTrack[] = [];
      const seen = new Set<string>();
      for (const r of renderers) {
        const parsed = parseResponsiveRendererToTrack(
          r,
          gl === "ID" ? "Trending Indonesia" : "Trending Global",
          gl === "ID" ? "ID" : "GLOBAL",
        );
        if (!parsed || seen.has(parsed.externalId)) continue;
        seen.add(parsed.externalId);
        tracks.push(parsed);
        if (tracks.length >= 20) break;
      }

      if (tracks.length > 0) return tracks;
    }
  } catch {}

  // Fallback chart search if browse endpoint is rate-limited
  const fallbackQuery =
    gl === "ID" ? "Top Hits Indonesia Trending Songs 2026" : "Global Top 50 Trending Pop Hits";
  return searchYouTubeMusicInnertube(fallbackQuery, {
    limit: 15,
    gl,
    timeoutMs: 5000,
    songsOnly: true,
    fallbackGenre: gl === "ID" ? "Trending Indonesia" : "Trending Global",
  });
}

async function fetchAudiusTrendingTracks(limit = 12): Promise<DiscoveredMusicTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(
      "https://discoveryprovider.audius.co/v1/tracks/trending?app_name=ERP_Music_Player",
      { signal: controller.signal },
    );
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = Array.isArray(json?.data) ? json.data : [];

    return list.slice(0, limit).map((item: any) => ({
      externalId: String(item.id),
      trackSource: "DIRECT_AUDIO" as const,
      title: String(item.title || "Trending Track"),
      artist: String(item.user?.name || item.user?.handle || "Audius Trending"),
      album: "Trending Chart",
      genre: item.genre ? String(item.genre) : "Trending Global",
      artworkUrl: item.artwork?.["480x480"] || item.artwork?.["150x150"] || null,
      streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(String(item.id))}/stream?app_name=ERP_Music_Player`,
      durationSec: Number(item.duration || 0),
      regionTag: "GLOBAL" as const,
    }));
  } catch {
    return [];
  }
}

/**
 * Retrieve cached or live Indonesia + Global Trending charts.
 */
export async function remoteTrending(
  region: "ID" | "GLOBAL" | "MIX" = "MIX",
): Promise<DiscoveredMusicTrack[]> {
  const now = Date.now();
  if (!trendingCache || now - trendingCache.ts >= TRENDING_CACHE_TTL_MS) {
    const [idRaw, globalRaw] = await Promise.all([
      fetchInnertubeRegionCharts("ID"),
      fetchInnertubeRegionCharts("US"),
    ]);

    let globalTracks = globalRaw;
    if (globalTracks.length === 0) {
      globalTracks = await fetchAudiusTrendingTracks(12);
    }

    const idTracks = idRaw.length > 0 ? idRaw : RESILIENT_TRENDING_FALLBACK;
    if (globalTracks.length === 0) {
      globalTracks = RESILIENT_TRENDING_FALLBACK;
    }

    trendingCache = {
      ts: now,
      idTracks,
      globalTracks,
    };
  }

  if (region === "ID") return trendingCache.idTracks;
  if (region === "GLOBAL") return trendingCache.globalTracks;

  // Interleave Indonesia and Global charts (prioritizing ID & Global balanced mix)
  const merged: DiscoveredMusicTrack[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(trendingCache.idTracks.length, trendingCache.globalTracks.length);

  for (let i = 0; i < maxLen; i++) {
    const idItem = trendingCache.idTracks[i];
    if (idItem && !seen.has(idItem.externalId)) {
      seen.add(idItem.externalId);
      merged.push(idItem);
    }
    const glItem = trendingCache.globalTracks[i];
    if (glItem && !seen.has(glItem.externalId)) {
      seen.add(glItem.externalId);
      merged.push(glItem);
    }
  }

  return merged;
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

/**
 * Two-Tier Autoplay Engine:
 *   Priority (a) Popular trending & same genre as `currentTrack`
 *   Priority (b) Popular on Trending Charts (Indonesia + Global mix)
 */
export async function remoteNext(
  currentTrack: {
    externalId?: string;
    trackSource?: MusicTrackSource;
    title?: string;
    artist?: string;
    album?: string | null;
    genre?: string | null;
  } | null,
  excludeExternalIds: Set<string>,
): Promise<AutoplayResolution> {
  const detectedGenre = currentTrack
    ? inferGenreLabel(
        currentTrack.title,
        currentTrack.artist,
        currentTrack.album,
        currentTrack.genre,
      )
    : null;

  // ==================== PRIORITY (a): Popular Trending & Same Genre ====================
  if (currentTrack) {
    // 1. Live YouTube Music Up-Next / Radio based on current track (strongest same-genre + popularity signal)
    if (currentTrack.trackSource === "YOUTUBE" && currentTrack.externalId) {
      const radioCandidates = await fetchInnertubeUpNextRadio(
        currentTrack.externalId,
        "ID",
        detectedGenre,
      );
      const pickedFromRadio = pickCandidateFromPool(radioCandidates, excludeExternalIds, 4);
      if (pickedFromRadio) {
        return {
          track: pickedFromRadio,
          reason: "AUTOPLAY_GENRE",
          addedByLabel: `Autoplay · ${detectedGenre || "Similar"}`,
        };
      }
    }

    // 2. Genre + Trending hybrid lookup (Indonesia & Global)
    const cleanArtist =
      currentTrack.artist &&
      !["Online Track", "YouTube", "Unknown Artist"].includes(currentTrack.artist)
        ? currentTrack.artist.replace(/\s*-\s*Topic$/i, "").trim()
        : "";
    const genreQuery =
      detectedGenre && detectedGenre !== "Pop & Trending"
        ? `${detectedGenre} popular trending hits`
        : cleanArtist
          ? `${cleanArtist} popular hits trending`
          : "Pop trending Indonesia popular songs";

    const genreCandidates = await searchYouTubeMusicInnertube(genreQuery, {
      limit: 12,
      gl: "ID",
      timeoutMs: 4800,
      fallbackGenre: detectedGenre,
    });
    const pickedFromGenre = pickCandidateFromPool(genreCandidates, excludeExternalIds, 5);
    if (pickedFromGenre) {
      return {
        track: pickedFromGenre,
        reason: "AUTOPLAY_GENRE",
        addedByLabel: `Autoplay · ${detectedGenre || "Same Genre"}`,
      };
    }
  }

  // ==================== PRIORITY (b): Popular on Trending (ID + Global) ====================
  const trendingPool = await remoteTrending("MIX");
  const pickedTrending = pickCandidateFromPool(trendingPool, excludeExternalIds, 6);
  if (pickedTrending) {
    return {
      track: pickedTrending,
      reason: "AUTOPLAY_TRENDING",
      addedByLabel:
        pickedTrending.regionTag === "ID" ? "Autoplay · Trending ID" : "Autoplay · Trending Global",
    };
  }

  // Absolute final fallback (resets exclusions against resilient pool so playback always continues)
  const fallbackPool = trendingPool.length > 0 ? trendingPool : RESILIENT_TRENDING_FALLBACK;
  const lastResort =
    fallbackPool.find((t) => t.externalId !== currentTrack?.externalId) || fallbackPool[0];
  return {
    track: lastResort,
    reason: "AUTOPLAY_TRENDING",
    addedByLabel: "Autoplay · Trending",
  };
}
const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".ogg", ".wav", ".aac", ".flac", ".opus"]);
const STREAM_PREFIX = "/api/music/library/";
const SCAN_INTERVAL_MS = 3_000;

type LibraryEntry = { file: string; track: DiscoveredMusicTrack };
let snapshot:
  { directory: string; expires: number; entries: Map<string, LibraryEntry> } | undefined;

function currentLibrary() {
  const directory = path.resolve(
    process.env.MUSIC_LIBRARY_DIR || path.join(dataDirectory, "music"),
  );
  if (snapshot?.directory === directory && Date.now() < snapshot.expires) return snapshot.entries;

  const entries = new Map<string, LibraryEntry>();
  try {
    const files = fs.readdirSync(directory, { withFileTypes: true });
    files.sort((a, b) => a.name.localeCompare(b.name, "id"));
    for (const file of files) {
      const extension = path.extname(file.name);
      if (
        !file.isFile() ||
        file.name.startsWith(".") ||
        !AUDIO_EXTENSIONS.has(extension.toLowerCase())
      )
        continue;
      const basename = path.basename(file.name, extension);
      const regionTag = basename.startsWith("[ID] ") ? "ID" : "GLOBAL";
      const label = basename.replace(/^\[(?:ID|GLOBAL)\]\s+/i, "");
      const delimiter = label.indexOf(" - ");
      const artist = delimiter > 0 ? label.slice(0, delimiter).trim() : "Unknown artist";
      const rawTitle = delimiter > 0 ? label.slice(delimiter + 3).trim() : label.trim();
      const genre = /\s+\[([^\]]+)\]$/.exec(rawTitle);
      const title = (genre ? rawTitle.slice(0, genre.index) : rawTitle).trim() || basename;
      const externalId = crypto.createHash("sha256").update(file.name).digest("hex").slice(0, 24);
      entries.set(externalId, {
        file: path.join(directory, file.name),
        track: {
          externalId,
          trackSource: "DIRECT_AUDIO",
          title,
          artist,
          album: null,
          genre: inferGenreLabel(title, artist, null, genre?.[1]),
          artworkUrl: null,
          streamUrl: STREAM_PREFIX + externalId,
          durationSec: 0,
          regionTag,
        },
      });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[Music] Library directory could not be read.");
  }

  snapshot = { directory, expires: Date.now() + SCAN_INTERVAL_MS, entries };
  return entries;
}

export function getLibraryAudioFile(id: string): string | undefined {
  const entry = currentLibrary().get(id);
  if (!entry) return undefined;
  try {
    return fs.lstatSync(entry.file).isFile() ? entry.file : undefined;
  } catch {
    return undefined;
  }
}

function catalog(query: string, limit: number) {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term && term !== "&");
  return [...currentLibrary().values()]
    .map((entry) => entry.track)
    .filter((track) => {
      const searchable = [track.title, track.artist, track.genre].join(" ").toLowerCase();
      return terms.every((term) => searchable.includes(term));
    })
    .slice(0, limit);
}

function uniqueTracks(tracks: DiscoveredMusicTrack[]) {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    const key = [t.artist, t.title].join("|").trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function localSearch(
  query: string,
  options?: { mode?: "preview" | "full"; limit?: number },
): Promise<DiscoveredMusicTrack[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const limit = options?.limit ?? (options?.mode === "preview" ? 7 : 16);
  const library = catalog("", Number.MAX_SAFE_INTEGER);
  const result =
    /^https?:\/\//i.test(cleanQuery) || cleanQuery.startsWith(STREAM_PREFIX)
      ? library.filter((track) => track.streamUrl === cleanQuery)
      : catalog(cleanQuery, limit);
  return uniqueTracks(result).slice(0, limit);
}

async function localTrending(region: "ID" | "GLOBAL" | "MIX" = "MIX") {
  const library = catalog("", Number.MAX_SAFE_INTEGER);
  if (region !== "MIX")
    return uniqueTracks(library.filter((track) => track.regionTag === region)).slice(0, 24);
  const local = library.filter((track) => track.regionTag === "ID");
  const global = library.filter((track) => track.regionTag !== "ID");
  const mixed: DiscoveredMusicTrack[] = [];
  for (let i = 0; i < Math.max(local.length, global.length); i++) {
    if (local[i]) mixed.push(local[i]);
    if (global[i]) mixed.push(global[i]);
  }
  return uniqueTracks(mixed).slice(0, 24);
}

async function localNext(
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
    const similar = catalog("", Number.MAX_SAFE_INTEGER).filter(eligible);
    const matches = similar.filter((t) => t.genre?.toLowerCase() === detectedGenre.toLowerCase());
    const freshArtists = matches.filter((t) => t.artist.toLowerCase() !== artist);
    const track = pickCandidateFromPool(freshArtists.length ? freshArtists : matches, excluded);
    if (track) return { track, reason: "AUTOPLAY_GENRE", addedByLabel: "Autoplay · Similar music" };
  }
  const charts = await localTrending();
  const track = pickCandidateFromPool(charts.filter(eligible), excluded, 6);
  return track
    ? { track, reason: "AUTOPLAY_TRENDING", addedByLabel: "Autoplay · Curated library" }
    : null;
}

export function isPlayableTrack(
  t: { trackSource?: unknown; externalId?: unknown; streamUrl?: unknown } | null | undefined,
) {
  if (!t || typeof t.externalId !== "string") return false;
  if (t.trackSource === "YOUTUBE") return /^[a-zA-Z0-9_-]{11}$/.test(t.externalId);
  if (t.trackSource !== "DIRECT_AUDIO" || typeof t.streamUrl !== "string") return false;
  return (
    (t.streamUrl === STREAM_PREFIX + t.externalId && currentLibrary().has(t.externalId)) ||
    (/^[a-zA-Z0-9_-]+$/.test(t.externalId) &&
      t.streamUrl ===
        "https://discoveryprovider.audius.co/v1/tracks/" +
          t.externalId +
          "/stream?app_name=ERP_Music_Player")
  );
}

export async function searchOnlineMusicTracks(...args: Parameters<typeof remoteSearch>) {
  const q = args[0].trim();
  const local = await localSearch(...args);
  if (
    local.length ||
    q.startsWith(STREAM_PREFIX) ||
    (/^https?:/i.test(q) && !extractYouTubeVideoId(q))
  )
    return local;
  return (await remoteSearch(...args)).filter(isPlayableTrack);
}
export async function getTrendingTracks(region: "ID" | "GLOBAL" | "MIX" = "MIX") {
  const local = await localTrending(region);
  return local.length ? local : (await remoteTrending(region)).filter(isPlayableTrack);
}
export async function resolveNextAutoplayTrack(...args: Parameters<typeof remoteNext>) {
  const [current, excluded] = args;
  if (current?.externalId && currentLibrary().has(current.externalId)) return localNext(...args);
  const avoid = new Set(excluded);
  if (current?.externalId) avoid.add(current.externalId);
  const pick = await remoteNext(current, avoid);
  return pick && pick.track.externalId !== current?.externalId && isPlayableTrack(pick.track)
    ? pick
    : null;
}
