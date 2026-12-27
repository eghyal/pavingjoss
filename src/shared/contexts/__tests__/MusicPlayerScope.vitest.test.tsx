import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isErpOrHrisMusicScope,
  isPublicMusicExcludedPath,
  type MusicTrack,
} from "@/features/workspace/components/music/musicTypes";
import { MUSIC_VOLUME_STORAGE_KEY } from "@/features/workspace/components/music/musicEngineUtils";
import { GlobalMusicMiniBar } from "@/features/workspace/components/music/GlobalMusicMiniBar";
import { MusicPlayerProvider, useMusicPlayer } from "@/shared/contexts/MusicPlayerContext";

const mockAuthUser = { username: "hr_admin", role: "HR", name: "HR Admin" };
const mockShowToast = vi.fn();
const mockApiFetch = vi.fn();

vi.mock("@/shared/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: mockAuthUser,
    isAuthChecking: false,
  }),
}));

vi.mock("@/shared/contexts/ToastContext", () => ({
  useToast: () => ({
    showToast: mockShowToast,
  }),
}));

vi.mock("@/shared/contexts/MeetingSessionContext", () => ({
  useMeetingSession: () => ({
    socket: null,
    isConnected: false,
    activeSession: null,
    incomingCall: null,
    outgoingCall: null,
  }),
}));

vi.mock("@/utils/api", () => ({
  apiFetch: (...args: any[]) => mockApiFetch(...args),
}));

function DashboardDock() {
  const { setHubMounted } = useMusicPlayer();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button onClick={() => setOpen(!open)}>toggle-hub</button>
      {open && <div data-testid="dashboard-dock" ref={(node) => setHubMounted(Boolean(node))} />}
    </>
  );
}

const NavHarness: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate("/careers")}>
        go-careers
      </button>
      <button type="button" onClick={() => navigate("/")}>
        go-public
      </button>
      <button type="button" onClick={() => navigate("/hr")}>
        go-hr
      </button>
    </div>
  );
};

describe("Music Hub/Player ERP & HRIS scope", () => {
  const audioPlayMock = vi.fn().mockResolvedValue(undefined);
  const audioPauseMock = vi.fn();
  const originalAudio = globalThis.Audio;
  let currentTrack: MusicTrack;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(MUSIC_VOLUME_STORAGE_KEY);
    currentTrack = {
      id: "trk-1",
      trackSource: "DIRECT_AUDIO",
      externalId: "ext-1",
      title: "Office Chill",
      artist: "ERP Radio",
      durationSec: 180,
      streamUrl: "https://example.com/audio.mp3",
    };
    class MockAudio {
      preload = "auto";
      src = "";
      volume = 1;
      muted = false;
      currentTime = 0;
      duration = 120;
      paused = true;
      addEventListener = vi.fn();
      removeAttribute = vi.fn(() => {
        this.src = "";
      });
      play = () => {
        this.paused = false;
        return audioPlayMock(this.volume);
      };
      pause = () => {
        this.paused = true;
        audioPauseMock();
      };
    }
    vi.stubGlobal("Audio", MockAudio);

    mockApiFetch.mockImplementation(async (url: string) => {
      if (url === "/api/music/rooms") {
        return {
          ok: true,
          status: 200,
          data: {
            success: true,
            rooms: [
              {
                id: "MROOM-LOUNGE",
                name: "Lounge",
                privacyMode: "PUBLIC",
                ownerUsername: "hr_admin",
                hostUsername: "hr_admin",
                hasPassword: false,
                autoplayEnabled: true,
                hasJoined: true,
                isDefaultLounge: true,
                isPersonalPrivate: false,
                currentTrack: null,
                isPlaying: false,
                listenerCount: 1,
                queueCount: 0,
              },
            ],
          },
        };
      }
      if (url === "/api/music/rooms/MROOM-LOUNGE/join") {
        return {
          ok: true,
          status: 200,
          data: {
            success: true,
            roomState: {
              id: "MROOM-LOUNGE",
              name: "Lounge",
              privacyMode: "PUBLIC",
              ownerUsername: "hr_admin",
              hostUsername: "hr_admin",
              hasPassword: false,
              autoplayEnabled: true,
              currentTrack,
              isPlaying: true,
              playbackPositionSec: 5,
              playbackUpdatedAtMs: Date.now(),
              queue: [],
              listeners: [],
              listenerCount: 1,
            },
          },
        };
      }
      if (url === "/api/music/playlists") {
        return { ok: true, status: 200, data: { success: true, playlists: [] } };
      }
      if (url === "/api/music/likes") {
        return { ok: true, status: 200, data: { success: true, tracks: [] } };
      }
      return { ok: true, status: 200, data: { success: true } };
    });
  });

  afterEach(() => {
    vi.stubGlobal("Audio", originalAudio);
  });

  it("excludes all public/auth routes and allows authenticated ERP & HRIS routes", () => {
    expect(isPublicMusicExcludedPath("/")).toBe(true);
    expect(isPublicMusicExcludedPath("/careers")).toBe(true);
    expect(isPublicMusicExcludedPath("/careers/pos-1")).toBe(true);
    expect(isPublicMusicExcludedPath("/shop")).toBe(true);
    expect(isPublicMusicExcludedPath("/shop/paving")).toBe(true);
    expect(isPublicMusicExcludedPath("/login")).toBe(true);
    expect(isPublicMusicExcludedPath("/hr-login")).toBe(true);
    expect(isPublicMusicExcludedPath("/track/INV-1")).toBe(true);

    expect(isPublicMusicExcludedPath("/erp")).toBe(false);
    expect(isPublicMusicExcludedPath("/hr")).toBe(false);
    expect(isPublicMusicExcludedPath("/hr/recruitment")).toBe(false);
    expect(isPublicMusicExcludedPath("/ess")).toBe(false);
    expect(isPublicMusicExcludedPath("/warehouse")).toBe(false);

    expect(isErpOrHrisMusicScope("/", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/careers", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/shop", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", null, false)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", "hr_admin", true)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", "hr_admin", false)).toBe(true);
    expect(isErpOrHrisMusicScope("/hr", "hr_admin", false)).toBe(true);
    expect(isErpOrHrisMusicScope("/ess", "hr_admin", false)).toBe(true);
  });

  it("does not fetch, show mini-bar, or play audio when starting on a public route even if logged in", async () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <MusicPlayerProvider>
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );

    await new Promise((r) => setTimeout(r, 40));
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(audioPlayMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Global music mini-bar" })).toBeNull();
  });

  it("plays and shows mini-bar in ERP & HRIS, and immediately hides and pauses when navigating to public", async () => {
    render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MusicPlayerProvider>
          <NavHarness />
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Global music mini-bar" })).toBeTruthy();
      expect(audioPlayMock).toHaveBeenCalledWith(0.7);
    });

    const handle = screen.getByRole("button", { name: "Move music player" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    const bar = screen.getByRole("region", { name: "Global music mini-bar" });
    expect(bar.style.left).toBe("16px");
    handle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(handle, {
      isPrimary: true,
      pointerId: 5,
      button: 0,
      clientX: 20,
      clientY: 12,
    });
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: 100, clientY: 102 });
    expect(bar.style.left).toBe("80px");
    expect(bar.style.top).toBe("90px");
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: -40, clientY: -60 });
    expect(bar.style.left).toBe("8px");
    expect(bar.style.top).toBe("8px");
    fireEvent.lostPointerCapture(handle);
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: 100, clientY: 102 });
    expect(bar.style.left).toBe("8px");

    const pauseCountBeforeLeave = audioPauseMock.mock.calls.length;
    await act(async () => {
      screen.getByText("go-public").click();
    });

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Global music mini-bar" })).toBeNull();
    });
    expect(audioPauseMock.mock.calls.length).toBeGreaterThan(pauseCountBeforeLeave);

    await act(async () => {
      screen.getByText("go-hr").click();
    });

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Global music mini-bar" })).toBeTruthy();
    });
  });

  it("starts a muted saved volume at zero and keeps manual audio recovery available", async () => {
    localStorage.setItem(MUSIC_VOLUME_STORAGE_KEY, "0");
    audioPlayMock.mockRejectedValueOnce(new DOMException("Click required", "NotAllowedError"));
    render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MusicPlayerProvider>
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );

    const enableAudio = await screen.findByRole("button", { name: "Enable audio" });
    expect(audioPlayMock).toHaveBeenCalledWith(0);
    await act(async () => enableAudio.click());
    expect(audioPlayMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Enable audio" })).toBeNull();
  });

  it("keeps one audio element across dashboard, mini player and background changes", async () => {
    render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MusicPlayerProvider>
          <DashboardDock />
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("link", { name: "Open dashboard" });
    const plays = audioPlayMock.mock.calls.length;
    const pauses = audioPauseMock.mock.calls.length;
    fireEvent.click(screen.getByText("toggle-hub"));
    expect(screen.queryByRole("region", { name: "Global music mini-bar" })).toBeNull();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      fireEvent(document, new Event("visibilitychange"));
      fireEvent.click(screen.getByText("toggle-hub"));
      hidden.mockReturnValue(false);
      fireEvent(document, new Event("visibilitychange"));
      expect(audioPauseMock).toHaveBeenCalledTimes(pauses);
      expect(audioPlayMock).toHaveBeenCalledTimes(plays);
      expect(document.querySelector("video,iframe")).toBeNull();
    } finally {
      hidden.mockRestore();
    }
  });

  it("never embeds legacy video or sends its URL to the audio engine", async () => {
    currentTrack = { ...currentTrack, trackSource: "YOUTUBE", externalId: "M7lc1UVf-VE" };
    render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MusicPlayerProvider>
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("link", { name: "Open dashboard" });
    expect(document.querySelector("video,iframe")).toBeNull();
    expect(audioPlayMock).not.toHaveBeenCalled();
  });
});
