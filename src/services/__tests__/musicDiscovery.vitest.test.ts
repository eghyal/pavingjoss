// @vitest-environment node
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  getLibraryAudioFile,
  getTrendingTracks,
  isPlayableTrack,
  resolveNextAutoplayTrack,
  searchOnlineMusicTracks,
} from "../musicDiscoveryService";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "erp-music-index-"));
  vi.stubEnv("MUSIC_LIBRARY_DIR", directory);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it("indexes local files and excludes arbitrary URLs, symlinks and hidden files", async () => {
  const file = path.join(directory, "Ada - Morning [Jazz].wav");
  writeFileSync(file, "");
  writeFileSync(path.join(directory, ".hidden.mp3"), "");
  writeFileSync(path.join(directory, "notes.txt"), "");
  symlinkSync(file, path.join(directory, "symlink.mp3"));
  const [audio] = await searchOnlineMusicTracks("Morning");
  expect(audio).toMatchObject({ artist: "Ada", title: "Morning", genre: "Jazz" });
  expect(isPlayableTrack(audio)).toBe(true);
  expect(getLibraryAudioFile(audio.externalId)).toBe(file);
  expect(getLibraryAudioFile("../notes.txt")).toBeUndefined();
  expect(await getTrendingTracks()).toHaveLength(1);
  expect(await searchOnlineMusicTracks("https://example.org/other.mp3")).toEqual([]);
  rmSync(file);
  expect(getLibraryAudioFile(audio.externalId)).toBeUndefined();
});

it("prefers a distinct artist in the current genre before the mixed library", async () => {
  for (const file of [
    "[ID] Ada - Morning [Jazz].wav",
    "Bea - Night [Jazz].mp3",
    "[ID] Cora - Noon [Rock].mp3",
  ]) {
    writeFileSync(path.join(directory, file), "");
  }
  const [morning, night, noon] = await getTrendingTracks();
  expect([morning.artist, night.artist, noon.artist]).toEqual(["Ada", "Bea", "Cora"]);
  expect((await resolveNextAutoplayTrack(morning, new Set()))?.track).toEqual(night);
  expect((await resolveNextAutoplayTrack(morning, new Set([night.externalId])))?.track).toEqual(
    noon,
  );
  expect(
    await resolveNextAutoplayTrack(morning, new Set([night.externalId, noon.externalId])),
  ).toBeNull();
});

it("offers online tracks without a local library or a working chart provider", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  try {
    const charts = await getTrendingTracks();
    expect(charts.length).toBeGreaterThan(0);
    expect(charts.every(isPlayableTrack)).toBe(true);
    const [video] = await searchOnlineMusicTracks("https://youtu.be/jfKfPfyJRdk");
    expect(video.externalId).toBe("jfKfPfyJRdk");
    expect(isPlayableTrack(video)).toBe(true);
    expect(isPlayableTrack({ ...video, externalId: "bad/id" })).toBe(false);
    expect(isPlayableTrack({ ...video, trackSource: "DIRECT_AUDIO" })).toBe(false);
  } finally {
    fetchMock.mockRestore();
  }
});
