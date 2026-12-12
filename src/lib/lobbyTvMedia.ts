export interface PersistedLobbyTvState {
  url: string;
  currentTime: number;
  pausedForSideRoom: boolean;
  userStopped: boolean;
  videoEl: HTMLVideoElement | null;
}

export const persistedLobbyTvState: PersistedLobbyTvState = {
  url: '',
  currentTime: 0,
  pausedForSideRoom: false,
  userStopped: false,
  videoEl: null,
};

let keepLobbyTvAliveAcrossUnmount = false;
let activeFadeFrameId = 0;

export function setLobbyTvKeepAlive(keepAlive: boolean) {
  keepLobbyTvAliveAcrossUnmount = keepAlive;
}

export function getLobbyTvKeepAlive(): boolean {
  return keepLobbyTvAliveAcrossUnmount;
}

export function cancelLobbyTvFade() {
  if (activeFadeFrameId) {
    cancelAnimationFrame(activeFadeFrameId);
    activeFadeFrameId = 0;
  }
}

export function startLobbyTvVolumeRamp(
  videoEl: HTMLVideoElement,
  fromVol: number,
  toVol: number,
  durationMs: number,
  onComplete?: () => void
) {
  cancelLobbyTvFade();
  const safeFrom = Math.min(1, Math.max(0, fromVol));
  const safeTo = Math.min(1, Math.max(0, toVol));
  try {
    videoEl.volume = safeFrom;
  } catch {
    // ignore read-only volume on mobile browsers
  }

  if (durationMs <= 0) {
    try {
      videoEl.volume = safeTo;
    } catch {
      // ignore
    }
    onComplete?.();
    return;
  }

  const startedAt = performance.now();
  const step = () => {
    if (persistedLobbyTvState.videoEl !== videoEl) {
      activeFadeFrameId = 0;
      return;
    }
    const rawT = Math.min(1, (performance.now() - startedAt) / durationMs);
    const easedT = rawT * rawT * (3 - 2 * rawT);
    const nextVol = safeFrom + (safeTo - safeFrom) * easedT;
    try {
      videoEl.volume = Math.min(1, Math.max(0, nextVol));
    } catch {
      // ignore
    }
    if (rawT < 1) {
      activeFadeFrameId = requestAnimationFrame(step);
    } else {
      activeFadeFrameId = 0;
      onComplete?.();
    }
  };
  activeFadeFrameId = requestAnimationFrame(step);
}

export function pausePersistedLobbyTv(smoothFadeMs = 900) {
  keepLobbyTvAliveAcrossUnmount = false;
  const activeVideo = persistedLobbyTvState.videoEl;
  if (!activeVideo) return;

  persistedLobbyTvState.pausedForSideRoom = true;
  persistedLobbyTvState.userStopped = false;

  if (!activeVideo.paused && !activeVideo.muted && smoothFadeMs > 0) {
    const initialVol = Number.isFinite(activeVideo.volume) ? activeVideo.volume : 1;
    startLobbyTvVolumeRamp(activeVideo, initialVol, 0, smoothFadeMs, () => {
      try {
        if (Number.isFinite(activeVideo.currentTime)) {
          persistedLobbyTvState.currentTime = activeVideo.currentTime;
        }
        activeVideo.pause();
        activeVideo.volume = 1;
      } catch {
        // ignore
      }
    });
  } else {
    cancelLobbyTvFade();
    try {
      if (Number.isFinite(activeVideo.currentTime)) {
        persistedLobbyTvState.currentTime = activeVideo.currentTime;
      }
      activeVideo.pause();
      activeVideo.volume = 1;
    } catch {
      // ignore
    }
  }
}

export function disposePersistedLobbyTv() {
  cancelLobbyTvFade();
  keepLobbyTvAliveAcrossUnmount = false;
  const activeVideo = persistedLobbyTvState.videoEl;
  persistedLobbyTvState.videoEl = null;
  if (!activeVideo) return;

  if (Number.isFinite(activeVideo.currentTime)) {
    persistedLobbyTvState.currentTime = activeVideo.currentTime;
  }
  try {
    activeVideo.pause();
    activeVideo.onerror = null;
    activeVideo.removeAttribute('src');
    activeVideo.load();
  } catch {
    // ignore
  }
}
