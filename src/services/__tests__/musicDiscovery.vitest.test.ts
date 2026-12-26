import { afterEach, expect, it, vi } from "vitest";
import { isAudioTrack, searchOnlineMusicTracks, resolveNextAutoplayTrack } from "../musicDiscoveryService";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("accepts direct HTTPS audio and skips legacy video sources", async () => {
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  const [track] = await searchOnlineMusicTracks("https://example.org/piano.mp3");
  expect(isAudioTrack(track)).toBe(true);
  expect(isAudioTrack({ ...track, trackSource: "YOUTUBE" })).toBe(false);
  for (const url of ["https://youtu.be/track", "https://example.org/test.mp4?q=1", "http://example.org/test.mp3"]) {
    expect(await searchOnlineMusicTracks(url)).toEqual([]);
  }
  expect(provider).not.toHaveBeenCalled();
});

it("excludes unavailable tracks and builds an audio stream for public tracks", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [
    { id: "private", is_stream_gated: true },
    { id: "blocked", is_streamable: false },
    { id: "jazz", title: "Jazz", duration: 123 },
  ] })));
  const tracks = await searchOnlineMusicTracks("audio fixture");
  expect(tracks).toHaveLength(1);
  expect(isAudioTrack(tracks[0])).toBe(true);
  expect(tracks[0].streamUrl).toContain("/tracks/jazz/stream?");
});

it("stops autoplay gracefully when discovery is offline", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
  expect(await resolveNextAutoplayTrack(null, new Set())).toBeNull();
});

it("prefers a different artist in the same genre and never recycles excluded items", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
  vi.stubEnv("MUSIC_CATALOG_JSON", JSON.stringify(["A","B"].map(artist => ({
    title: "Night", artist, genre: "Dreamwave", url: "https://example.org/"+artist+".mp3",
  }))));
  try {
    const tracks = await searchOnlineMusicTracks("Dreamwave");
    expect((await resolveNextAutoplayTrack({artist:"A",genre:"Dreamwave"},new Set()))?.track.artist).toBe("B");
    expect(await resolveNextAutoplayTrack(tracks[0],new Set([tracks[1].externalId]))).toBeNull();
  } finally { vi.unstubAllEnvs(); }
});
