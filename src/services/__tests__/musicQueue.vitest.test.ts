// @vitest-environment node
import express from "express";
import { once } from "node:events";
import { musicRouter } from "../../routes/musicRoutes";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, afterAll, beforeEach, expect, it, vi } from "vitest";
import { runMusicPlayerMigrations } from "../../db/migrations/09_music_player";
import {
  buildHydratedRoomState,
  executeMusicPlaybackUpdate,
  executeMusicQueueMutation,
} from "../musicSocketHub";
import db from "../../db/database";
import {
  getTrendingTracks,
  resolveNextAutoplayTrack,
  type DiscoveredMusicTrack,
  type AutoplayResolution,
} from "../musicDiscoveryService";

vi.mock("../../db/database", async () => {
  const { default: Database } = await import("better-sqlite3");
  return { default: new Database(":memory:") };
});
vi.mock("../musicDiscoveryService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../musicDiscoveryService")>()),
  resolveNextAutoplayTrack: vi.fn(),
}));
const actor = { roomId: "test-room", username: "host" };
let audio: DiscoveredMusicTrack;
let other: DiscoveredMusicTrack;
let directory: string;
beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "erp-music-queue-"));
  vi.stubEnv("MUSIC_LIBRARY_DIR", directory);
  for (const file of ["Audio.mp3", "Second.wav"]) fs.writeFileSync(path.join(directory, file), "");
  [audio, other] = await getTrendingTracks();
  runMusicPlayerMigrations(db);
  db.exec(
    "DELETE FROM music_rooms WHERE id='test-room';INSERT INTO music_rooms(id,name,owner_username) VALUES ('test-room','Test','host')",
  );
  vi.clearAllMocks();
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
afterAll(() => {
  db.close();
  vi.unstubAllEnvs();
});
it("preserves authorized queue order and ignores duplicate completion", async () => {
  const result = await executeMusicQueueMutation({
    ...actor,
    op: "LOAD_PLAYLIST",
    tracks: [other, audio],
    playImmediately: true,
  });
  expect(result.ok).toBe(true);
  const state = buildHydratedRoomState(actor.roomId);
  expect(state?.queue.map((t) => t.trackSource)).toEqual(["DIRECT_AUDIO", "DIRECT_AUDIO"]);
  const end = { ...actor, action: "ENDED" as const, finishedTrackId: state!.currentTrack!.id };
  await executeMusicPlaybackUpdate(end);
  await executeMusicPlaybackUpdate(end);
  expect(buildHydratedRoomState(actor.roomId)?.currentTrack?.externalId).toBe(audio.externalId);
  expect(resolveNextAutoplayTrack).not.toHaveBeenCalled();
});
it("does not resurrect an empty queue after late autoplay", async () => {
  await executeMusicQueueMutation({ ...actor, op: "PLAY_NOW", track: other });
  let finish!: (value: AutoplayResolution) => void;
  const delayed = new Promise<AutoplayResolution>((resolve) => {
    finish = resolve;
  });
  vi.mocked(resolveNextAutoplayTrack).mockReturnValueOnce(delayed);
  const pending = executeMusicPlaybackUpdate({ ...actor, action: "NEXT" });
  expect(resolveNextAutoplayTrack).toHaveBeenCalledOnce();
  await executeMusicQueueMutation({ ...actor, op: "CLEAR" });
  finish({ track: audio, reason: "AUTOPLAY_GENRE", addedByLabel: "Radio" });
  await pending;
  expect(buildHydratedRoomState(actor.roomId)).toMatchObject({
    currentTrack: null,
    queue: [],
    isPlaying: false,
  });
});

it("streams ranges only for a verified session and responds 404 for missing tracks", async () => {
  const app = express();
  app.use((req, _res, next) => {
    if (req.get("Authorization") === "Bearer test-session") {
      Object.assign(req, { userId: "test-user", userRole: "FC" });
    }
    next();
  });
  app.use(musicRouter);
  fs.writeFileSync(path.join(directory, "Audio.mp3"), new Uint8Array([1, 2, 3, 4]));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test listener");
  const origin = "http://127.0.0.1:" + address.port;
  try {
    const unauthenticated = await fetch(origin + audio.streamUrl);
    expect(unauthenticated.status).toBe(401);
    await unauthenticated.body?.cancel();
    const headers = { Authorization: "Bearer test-session", Range: "bytes=1-2" };
    const partial = await fetch(origin + audio.streamUrl, { headers });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 1-2/4");
    expect([...new Uint8Array(await partial.arrayBuffer())]).toEqual([2, 3]);
    const missing = await fetch(origin + "/api/music/library/missing", { headers });
    expect(missing.status).toBe(404);
    await missing.body?.cancel();
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
it("persists a mixed-source playlist and advances to a local file", async () => {
  const online = {
    ...audio,
    externalId: "jfKfPfyJRdk",
    trackSource: "YOUTUBE" as const,
    streamUrl: "https://www.youtube.com/watch?v=jfKfPfyJRdk",
  };
  const result = await executeMusicQueueMutation({
    ...actor,
    op: "LOAD_PLAYLIST",
    tracks: [online, audio],
    playImmediately: true,
  });
  expect(result.ok).toBe(true);
  const room = buildHydratedRoomState(actor.roomId)!;
  expect(room.currentTrack?.trackSource).toBe("YOUTUBE");
  await executeMusicPlaybackUpdate({
    ...actor,
    action: "ENDED",
    finishedTrackId: room.currentTrack!.id,
  });
  expect(buildHydratedRoomState(actor.roomId)?.currentTrack?.externalId).toBe(audio.externalId);
});
