export interface PersistedLobbyTvState {
  url: string;
  currentTime: number;
  pausedForSideRoom: boolean;
  userStopped: boolean;
  isAutoMutedPending: boolean;
  videoEl: HTMLVideoElement | null;
}

export const persistedLobbyTvState: PersistedLobbyTvState = {
  url: '',
  currentTime: 0,
  pausedForSideRoom: false,
  userStopped: false,
  isAutoMutedPending: false,
  videoEl: null,
};

let keepLobbyTvAliveAcrossUnmount = true;
let activeFadeFrameId = 0;
let lobbyTvHostEl: HTMLDivElement | null = null;
let autoUnmuteCleanup: (() => void) | null = null;

export function setLobbyTvKeepAlive(keepAlive: boolean) {
  keepLobbyTvAliveAcrossUnmount = keepAlive;
}

export function getLobbyTvKeepAlive(): boolean {
  return keepLobbyTvAliveAcrossUnmount;
}

export function ensureLobbyTvVideoHost(videoEl: HTMLVideoElement) {
  if (typeof document === 'undefined') return;
  if (!lobbyTvHostEl || !lobbyTvHostEl.isConnected) {
    lobbyTvHostEl = document.createElement('div');
    lobbyTvHostEl.setAttribute('aria-hidden', 'true');
    lobbyTvHostEl.style.position = 'fixed';
    lobbyTvHostEl.style.left = '-8px';
    lobbyTvHostEl.style.bottom = '-8px';
    lobbyTvHostEl.style.width = '2px';
    lobbyTvHostEl.style.height = '2px';
    lobbyTvHostEl.style.opacity = '0.001';
    lobbyTvHostEl.style.overflow = 'hidden';
    lobbyTvHostEl.style.pointerEvents = 'none';
    lobbyTvHostEl.style.zIndex = '-1';
    document.body.appendChild(lobbyTvHostEl);
  }
  if (videoEl.parentNode !== lobbyTvHostEl) {
    lobbyTvHostEl.appendChild(videoEl);
  }
}

export function clearLobbyTvAutoUnmute() {
  if (autoUnmuteCleanup) {
    autoUnmuteCleanup();
    autoUnmuteCleanup = null;
  }
  persistedLobbyTvState.isAutoMutedPending = false;
}

export function attachLobbyTvAutoUnmute(
  videoEl: HTMLVideoElement,
  onUnlocked?: () => void
) {
  clearLobbyTvAutoUnmute();
  if (typeof window === 'undefined') return;
  persistedLobbyTvState.isAutoMutedPending = true;

  let unlocking = false;

  const finalizeUnlocked = () => {
    clearLobbyTvAutoUnmute();
    onUnlocked?.();
  };

  const unlockSound = () => {
    if (unlocking) return;
    if (persistedLobbyTvState.videoEl !== videoEl || persistedLobbyTvState.userStopped) {
      clearLobbyTvAutoUnmute();
      return;
    }

    unlocking = true;
    try {
      videoEl.removeAttribute('muted');
      videoEl.muted = false;
      videoEl.defaultMuted = false;
      videoEl.volume = 1;
      const playResult = videoEl.play();
      if (playResult && typeof playResult.then === 'function') {
        playResult
          .then(() => {
            unlocking = false;
            if (!videoEl.muted && !videoEl.paused) {
              finalizeUnlocked();
            }
          })
          .catch(() => {
            // Browser rejected unmuted playback on this gesture; keep listening for the next valid tap/click
            unlocking = false;
            try {
              videoEl.muted = true;
            } catch {
              // ignore
            }
          });
      } else {
        unlocking = false;
        if (!videoEl.muted && !videoEl.paused) {
          finalizeUnlocked();
        }
      }
    } catch {
      unlocking = false;
    }
  };

  // iOS Safari reliably treats touchend / click (not touchstart / pointerdown) as media-activation gestures
  const eventOpts: AddEventListenerOptions = { capture: true, passive: true };
  window.addEventListener('touchend', unlockSound, eventOpts);
  window.addEventListener('click', unlockSound, eventOpts);
  window.addEventListener('pointerup', unlockSound, eventOpts);
  window.addEventListener('keydown', unlockSound, eventOpts);

  autoUnmuteCleanup = () => {
    window.removeEventListener('touchend', unlockSound, eventOpts);
    window.removeEventListener('click', unlockSound, eventOpts);
    window.removeEventListener('pointerup', unlockSound, eventOpts);
    window.removeEventListener('keydown', unlockSound, eventOpts);
  };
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
  clearLobbyTvAutoUnmute();
  const activeVideo = persistedLobbyTvState.videoEl;
  if (!activeVideo) return;

  persistedLobbyTvState.pausedForSideRoom = true;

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
  clearLobbyTvAutoUnmute();
  const activeVideo = persistedLobbyTvState.videoEl;
  persistedLobbyTvState.videoEl = null;
  if (activeVideo) {
    if (Number.isFinite(activeVideo.currentTime)) {
      persistedLobbyTvState.currentTime = activeVideo.currentTime;
    }
    try {
      activeVideo.pause();
      activeVideo.onerror = null;
      activeVideo.removeAttribute('src');
      activeVideo.load();
      if (activeVideo.parentNode) {
        activeVideo.parentNode.removeChild(activeVideo);
      }
    } catch {
      // ignore
    }
  }
  if (lobbyTvHostEl && lobbyTvHostEl.parentNode) {
    lobbyTvHostEl.parentNode.removeChild(lobbyTvHostEl);
    lobbyTvHostEl = null;
  }
}
