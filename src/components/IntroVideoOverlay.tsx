import React, { useEffect, useRef, useState } from 'react';
import { Play, SkipForward, Volume2, VolumeX } from 'lucide-react';

export type IntroOverlayPhase = 'playing' | 'dissolving' | 'done';

const INTRO_VIDEO_URL =
  '/assets/aistudio/466729513_1797308804031950_2K_upscaled_6df0ffae.mp4';

const PRE_FADE_LEAD_SEC = 3.0;
const DISSOLVE_REMAINING_SEC = 1.05;
const PRE_FADE_TARGET_VOL = 0.36;

function computePreDissolveVolume(remainingSec: number): number {
  if (!Number.isFinite(remainingSec) || remainingSec >= PRE_FADE_LEAD_SEC) {
    return 1;
  }
  if (remainingSec <= DISSOLVE_REMAINING_SEC) {
    return PRE_FADE_TARGET_VOL;
  }
  const t =
    (PRE_FADE_LEAD_SEC - remainingSec) / (PRE_FADE_LEAD_SEC - DISSOLVE_REMAINING_SEC);
  const smooth = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));
  return Math.max(PRE_FADE_TARGET_VOL, 1 - (1 - PRE_FADE_TARGET_VOL) * smooth);
}

interface IntroVideoOverlayProps {
  phase: 'playing' | 'dissolving';
  onPrewarmHall: () => void;
  onStartDissolve: () => void;
  onDissolveComplete: () => void;
}

export const IntroVideoOverlay: React.FC<IntroVideoOverlayProps> = ({
  phase,
  onPrewarmHall,
  onStartDissolve,
  onDissolveComplete,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const prewarmFiredRef = useRef(false);
  const dissolveFiredRef = useRef(false);
  const completeFiredRef = useRef(false);
  const userMutedManuallyRef = useRef(false);
  const needsTapRef = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const onPrewarmRef = useRef(onPrewarmHall);
  const onDissolveRef = useRef(onStartDissolve);
  const onCompleteRef = useRef(onDissolveComplete);
  onPrewarmRef.current = onPrewarmHall;
  onDissolveRef.current = onStartDissolve;
  onCompleteRef.current = onDissolveComplete;

  const [isMuted, setIsMuted] = useState(false);
  const [needsClickToPlay, setNeedsClickToPlay] = useState(false);
  const [showControls, setShowControls] = useState(false);

  const triggerPrewarm = () => {
    if (prewarmFiredRef.current) return;
    prewarmFiredRef.current = true;
    onPrewarmRef.current();
  };

  const triggerDissolve = () => {
    triggerPrewarm();
    if (dissolveFiredRef.current) return;
    dissolveFiredRef.current = true;
    onDissolveRef.current();
  };

  const syncPreDissolveVolume = (video: HTMLVideoElement) => {
    if (phaseRef.current !== 'playing' || video.muted) return;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      video.volume = 1;
      return;
    }
    const targetVol = computePreDissolveVolume(duration - video.currentTime);
    try {
      video.volume = Math.max(0, Math.min(1, targetVol));
    } catch {
      // ignore iOS read-only volume
    }
  };

  const activatePlaybackWithSound = () => {
    const video = videoRef.current;
    if (!video || phaseRef.current !== 'playing') return;

    if (!userMutedManuallyRef.current) {
      video.muted = false;
      syncPreDissolveVolume(video);
      setIsMuted(false);
    }

    if (video.paused) {
      void video
        .play()
        .then(() => {
          needsTapRef.current = false;
          setNeedsClickToPlay(false);
          if (!userMutedManuallyRef.current) {
            video.muted = false;
            syncPreDissolveVolume(video);
            setIsMuted(false);
          }
        })
        .catch(() => {
          video.muted = true;
          setIsMuted(true);
          void video
            .play()
            .then(() => {
              needsTapRef.current = false;
              setNeedsClickToPlay(false);
            })
            .catch(() => undefined);
        });
    }
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;

    const showCtrlTimer = window.setTimeout(() => {
      if (!cancelled) setShowControls(true);
    }, 250);

    // Preload the 3D hall JS chunk gently without initializing WebGL yet
    const chunkTimer = window.setTimeout(() => {
      if (!cancelled) {
        void import('./MuseumHall3D');
      }
    }, 1400);

    // Fallback: ensure 3D Lobby pre-warms behind the curtain even if metadata is slow
    const prewarmFallbackTimer = window.setTimeout(() => {
      if (!cancelled) triggerPrewarm();
    }, 6200);

    // Watchdog: never trap visitor if playback fails or stalls on restricted networks
    const stallWatchdogTimer = window.setTimeout(() => {
      if (cancelled || needsTapRef.current) return;
      if (video.paused || video.readyState < 2 || video.currentTime < 0.12) {
        triggerDissolve();
      }
    }, 7000);

    const hardMaxTimer = window.setTimeout(() => {
      if (!cancelled && !needsTapRef.current) triggerDissolve();
    }, 15500);

    // Immediate play attempt on page load (with sound first, then muted autoplay if browser restricts audio)
    video.muted = false;
    video.volume = 1;
    void video
      .play()
      .then(() => {
        if (cancelled) return;
        needsTapRef.current = false;
        setNeedsClickToPlay(false);
        setIsMuted(false);
      })
      .catch(() => {
        if (cancelled) return;
        video.muted = true;
        setIsMuted(true);
        void video
          .play()
          .then(() => {
            if (cancelled) return;
            needsTapRef.current = false;
            setNeedsClickToPlay(false);
          })
          .catch(() => {
            if (!cancelled) {
              needsTapRef.current = true;
              setNeedsClickToPlay(true);
            }
          });
      });

    // Global capture listeners: the exact instant a user clicks/taps/presses anywhere on the page,
    // immediately resume playback and unlock sound seamlessly.
    const handleFirstPageGesture = (ev: Event) => {
      if (cancelled || phaseRef.current !== 'playing') return;
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('[data-intro-control="true"]')) return;
      activatePlaybackWithSound();
    };

    window.addEventListener('pointerdown', handleFirstPageGesture, true);
    window.addEventListener('touchstart', handleFirstPageGesture, true);
    window.addEventListener('click', handleFirstPageGesture, true);
    window.addEventListener('keydown', handleFirstPageGesture, true);

    // 60fps gentle volume envelope smoother while playing
    let volumeRafId = 0;
    const stepAudioEnvelope = () => {
      if (cancelled) return;
      if (phaseRef.current === 'playing' && !video.paused && !video.muted) {
        syncPreDissolveVolume(video);
      }
      if (phaseRef.current === 'playing') {
        volumeRafId = requestAnimationFrame(stepAudioEnvelope);
      }
    };
    volumeRafId = requestAnimationFrame(stepAudioEnvelope);

    return () => {
      cancelled = true;
      cancelAnimationFrame(volumeRafId);
      window.clearTimeout(showCtrlTimer);
      window.clearTimeout(chunkTimer);
      window.clearTimeout(prewarmFallbackTimer);
      window.clearTimeout(stallWatchdogTimer);
      window.clearTimeout(hardMaxTimer);
      window.removeEventListener('pointerdown', handleFirstPageGesture, true);
      window.removeEventListener('touchstart', handleFirstPageGesture, true);
      window.removeEventListener('click', handleFirstPageGesture, true);
      window.removeEventListener('keydown', handleFirstPageGesture, true);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup errors
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== 'dissolving') return;

    const video = videoRef.current;
    if (video && !video.muted && !video.paused) {
      // Gentle cosine ease-out fade of remaining intro audio across the 900ms visual dissolve
      const startVol = Number.isFinite(video.volume) ? video.volume : PRE_FADE_TARGET_VOL;
      const startedAt = performance.now();
      let rafId = 0;
      const fadeStep = () => {
        const t = Math.min(1, (performance.now() - startedAt) / 840);
        const eased = 0.5 * (1 + Math.cos(Math.PI * t));
        try {
          video.volume = Math.max(0, startVol * eased);
        } catch {
          // ignore
        }
        if (t < 1 && !completeFiredRef.current) {
          rafId = requestAnimationFrame(fadeStep);
        }
      };
      rafId = requestAnimationFrame(fadeStep);

      const finishTimer = window.setTimeout(() => {
        cancelAnimationFrame(rafId);
        try {
          video.volume = 0;
        } catch {
          // ignore
        }
        if (!completeFiredRef.current) {
          completeFiredRef.current = true;
          onCompleteRef.current();
        }
      }, 920);

      return () => {
        cancelAnimationFrame(rafId);
        window.clearTimeout(finishTimer);
      };
    }

    const finishTimer = window.setTimeout(() => {
      if (!completeFiredRef.current) {
        completeFiredRef.current = true;
        onCompleteRef.current();
      }
    }, 920);

    return () => window.clearTimeout(finishTimer);
  }, [phase]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const remaining = duration - video.currentTime;
    if (remaining <= 2.8 || video.currentTime >= 6.4) {
      triggerPrewarm();
    }
    if (remaining <= DISSOLVE_REMAINING_SEC && phaseRef.current === 'playing') {
      triggerDissolve();
    }
  };

  const handleEnded = () => {
    triggerDissolve();
  };

  const handleError = () => {
    triggerDissolve();
  };

  const handleToggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    userMutedManuallyRef.current = nextMuted;
    video.muted = nextMuted;
    if (!nextMuted) {
      syncPreDissolveVolume(video);
      if (video.paused) {
        void video.play().catch(() => undefined);
      }
    }
    setIsMuted(nextMuted);
  };

  return (
    <div
      onClick={() => activatePlaybackWithSound()}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#090605] select-none transition-opacity duration-[900ms] ease-out will-change-[opacity] ${
        phase === 'dissolving'
          ? 'pointer-events-none opacity-0'
          : 'pointer-events-auto opacity-100'
      }`}
    >
      <video
        ref={videoRef}
        src={INTRO_VIDEO_URL}
        autoPlay
        playsInline
        preload="auto"
        disablePictureInPicture
        onPlaying={() => {
          needsTapRef.current = false;
          setNeedsClickToPlay(false);
        }}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleError}
        className="h-full w-full object-contain md:object-cover"
      />

      {phase === 'playing' && needsClickToPlay && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            activatePlaybackWithSound();
          }}
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/45 backdrop-blur-[2px] text-amber-100 transition-opacity hover:bg-black/35"
        >
          <span className="flex h-16 w-16 items-center justify-center rounded-full border border-amber-400/60 bg-amber-500/20 shadow-[0_0_30px_rgba(245,158,11,0.35)]">
            <Play className="h-7 w-7 fill-amber-300 text-amber-300 translate-x-0.5" />
          </span>
          <span className="rounded-lg border border-amber-400/40 bg-black/70 px-4 py-2 text-xs font-semibold tracking-wide text-amber-100">
            Chạm vào màn hình để phát video mở màn có âm thanh
          </span>
        </button>
      )}

      {phase === 'playing' && showControls && (
        <div
          data-intro-control="true"
          className="absolute bottom-5 right-5 z-20 flex items-center gap-2.5 sm:bottom-7 sm:right-7"
        >
          {isMuted ? (
            <button
              type="button"
              onClick={handleToggleSound}
              className="flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-black/70 px-3 py-2 text-xs font-medium text-amber-200 backdrop-blur-sm transition-colors hover:bg-amber-950/80"
            >
              <VolumeX className="h-3.5 w-3.5 text-amber-300" />
              <span>Bật âm thanh</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleToggleSound}
              aria-label="Tắt âm thanh intro"
              className="flex items-center justify-center rounded-lg border border-amber-500/35 bg-black/60 p-2 text-amber-200 backdrop-blur-sm transition-colors hover:bg-black/80"
            >
              <Volume2 className="h-3.5 w-3.5 text-amber-300" />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerDissolve();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/45 bg-black/70 px-3.5 py-2 text-xs font-semibold text-amber-100 backdrop-blur-sm transition-colors hover:bg-amber-900/75"
          >
            <span>Vào Đại sảnh</span>
            <SkipForward className="h-3.5 w-3.5 text-amber-300" />
          </button>
        </div>
      )}
    </div>
  );
};
