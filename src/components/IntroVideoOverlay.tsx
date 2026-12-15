import React, { useEffect, useRef, useState } from 'react';
import { SkipForward, Volume2, VolumeX } from 'lucide-react';

export type IntroOverlayPhase = 'playing' | 'dissolving' | 'done';

const INTRO_VIDEO_URL = '/assets/aistudio/466729513_1797308804031950_183b542c.MP4';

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
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const onPrewarmRef = useRef(onPrewarmHall);
  const onDissolveRef = useRef(onStartDissolve);
  const onCompleteRef = useRef(onDissolveComplete);
  onPrewarmRef.current = onPrewarmHall;
  onDissolveRef.current = onStartDissolve;
  onCompleteRef.current = onDissolveComplete;

  const [isMuted, setIsMuted] = useState(false);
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

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;

    const showCtrlTimer = window.setTimeout(() => {
      if (!cancelled) setShowControls(true);
    }, 350);

    // Preload the 3D hall JS chunk gently without initializing WebGL yet
    const chunkTimer = window.setTimeout(() => {
      if (!cancelled) {
        void import('./MuseumHall3D');
      }
    }, 1600);

    // Fallback: ensure 3D Lobby pre-warms behind the curtain even if metadata is slow
    const prewarmFallbackTimer = window.setTimeout(() => {
      if (!cancelled) triggerPrewarm();
    }, 6200);

    // Watchdog: never trap visitor if playback fails or stalls on restricted networks
    const stallWatchdogTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (video.paused || video.readyState < 2 || video.currentTime < 0.15) {
        triggerDissolve();
      }
    }, 4800);

    const hardMaxTimer = window.setTimeout(() => {
      if (!cancelled) triggerDissolve();
    }, 15000);

    video.muted = false;
    video.volume = 1;
    void video
      .play()
      .then(() => {
        if (!cancelled) setIsMuted(false);
      })
      .catch(() => {
        if (cancelled) return;
        video.muted = true;
        setIsMuted(true);
        void video.play().catch(() => {
          if (!cancelled) triggerDissolve();
        });
      });

    return () => {
      cancelled = true;
      window.clearTimeout(showCtrlTimer);
      window.clearTimeout(chunkTimer);
      window.clearTimeout(prewarmFallbackTimer);
      window.clearTimeout(stallWatchdogTimer);
      window.clearTimeout(hardMaxTimer);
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
      // Smoothly fade intro audio out during the 900ms visual dissolve
      const startVol = Number.isFinite(video.volume) ? video.volume : 1;
      const startedAt = performance.now();
      let rafId = 0;
      const fadeStep = () => {
        const t = Math.min(1, (performance.now() - startedAt) / 760);
        try {
          video.volume = Math.max(0, startVol * (1 - t));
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
    if (remaining <= 2.6 || video.currentTime >= 6.8) {
      triggerPrewarm();
    }
    if (remaining <= 0.92 && phaseRef.current === 'playing') {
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
    video.muted = nextMuted;
    if (!nextMuted) {
      try {
        video.volume = 1;
      } catch {
        // ignore
      }
      if (video.paused) {
        void video.play().catch(() => undefined);
      }
    }
    setIsMuted(nextMuted);
  };

  const handleSurfaceClick = () => {
    const video = videoRef.current;
    if (video && video.muted && phase === 'playing') {
      video.muted = false;
      try {
        video.volume = 1;
      } catch {
        // ignore
      }
      setIsMuted(false);
    }
  };

  return (
    <div
      onClick={handleSurfaceClick}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#090605] select-none transition-opacity duration-[900ms] ease-out will-change-[opacity] ${
        phase === 'dissolving'
          ? 'pointer-events-none opacity-0'
          : 'pointer-events-auto opacity-100'
      }`}
    >
      <video
        ref={videoRef}
        src={INTRO_VIDEO_URL}
        playsInline
        preload="auto"
        disablePictureInPicture
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleError}
        className="h-full w-full object-contain md:object-cover"
      />

      {phase === 'playing' && showControls && (
        <div className="absolute bottom-5 right-5 z-10 flex items-center gap-2.5 sm:bottom-7 sm:right-7">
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
