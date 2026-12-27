import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDirectory } from "../config/storagePaths.ts";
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

export async function searchOnlineMusicTracks(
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

export async function getTrendingTracks(region: "ID" | "GLOBAL" | "MIX" = "MIX") {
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

export function isPlayableTrack(
  track: { trackSource?: unknown; streamUrl?: unknown } | null | undefined,
) {
  return (
    track?.trackSource === "DIRECT_AUDIO" &&
    typeof track.streamUrl === "string" &&
    track.streamUrl.startsWith(STREAM_PREFIX) &&
    currentLibrary().has(track.streamUrl.slice(STREAM_PREFIX.length))
  );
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
    const similar = catalog("", Number.MAX_SAFE_INTEGER).filter(eligible);
    const matches = similar.filter((t) => t.genre?.toLowerCase() === detectedGenre.toLowerCase());
    const freshArtists = matches.filter((t) => t.artist.toLowerCase() !== artist);
    const track = pickCandidateFromPool(freshArtists.length ? freshArtists : matches, excluded);
    if (track) return { track, reason: "AUTOPLAY_GENRE", addedByLabel: "Autoplay · Similar music" };
  }
  const charts = await getTrendingTracks();
  const track = pickCandidateFromPool(charts.filter(eligible), excluded, 6);
  return track
    ? { track, reason: "AUTOPLAY_TRENDING", addedByLabel: "Autoplay · Curated library" }
    : null;
}
