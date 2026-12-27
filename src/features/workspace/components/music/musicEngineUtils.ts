import type { HydratedMusicRoomState } from "./musicTypes";

export const MUSIC_LAST_ROOM_STORAGE_KEY = "erp_music_last_room_id";
export const MUSIC_VOLUME_STORAGE_KEY = "erp_music_volume";

export function computeExpectedPlaybackPosition(room: HydratedMusicRoomState | null): number {
  if (!room?.currentTrack) return 0;
  const position = Math.max(0, room.playbackPositionSec || 0);
  if (!room.isPlaying) return position;
  const live = position + Math.max(0, (Date.now() - room.playbackUpdatedAtMs) / 1000);
  const duration = room.currentTrack.durationSec;
  return duration > 0 ? Math.min(live, duration) : live;
}
