import type { HydratedMusicRoomState } from "./musicTypes";

export const MUSIC_LAST_ROOM_STORAGE_KEY = "erp_music_last_room_id";
export const MUSIC_VOLUME_STORAGE_KEY = "erp_music_volume";
export function computeExpectedPlaybackPosition(
  room: HydratedMusicRoomState | null,
): number {
  if (!room || !room.currentTrack) return 0;
  if (!room.isPlaying) return Math.max(0, room.playbackPositionSec || 0);
  const delta = Math.max(0, (Date.now() - room.playbackUpdatedAtMs) / 1000);
  const live = Math.max(0, (room.playbackPositionSec || 0) + delta);
  const maxDur =
    room.currentTrack.durationSec > 0 ? room.currentTrack.durationSec : 0;
  return maxDur > 0 ? Math.min(live, maxDur) : live;
}
