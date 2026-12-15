import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SkipForward, Volume2, VolumeX } from 'lucide-react';

export type IntroOverlayPhase = 'playing' | 'dissolving' | 'done';

export const DEFAULT_INTRO_VIDEO_URL =
  '/assets/aistudio/466729513_1797308804031950_183b542c.MP4';

interface IntroVideoOverlayProps {
  phase: 'playing' | 'dissolving';
  videoUrl?: string;
  fallbackUrl?: string | null;
  onPrewarmHall: () => void;
  onStartDissolve: () => void;
  onDissolveComplete: () => void;
}

export const IntroVideoOverlay: React.FC<IntroVideoOverlayProps> = ({
  phase,
  videoUrl = DEFAULT_INTRO_VIDEO_URL,
  fallbackUrl = null,
  onPrewarmHall,
  onStartDissolve,
  onDissolveComplete,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const prewarmFiredRef = useRef(false);
  const dissolveFiredRef = useRef(false);
  const completeFiredRef = useRef(false);
  const hasPlaybackStartedRef = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const onPrewarmRef = useRef(onPrewarmHall);
  const onDissolveRef = useRef(onStartDissolve);
  const onCompleteRef = useRef(onDissolveComplete);
  onPrewarmRef.current = onPrewarmHall;
  onDissolveRef.current = onStartDissolve;
  onCompleteRef.current = onDissolveComplete;

  // Lock source candidates on mount so live background settings updates don't restart an already-playing intro
  const sourceCandidates = useMemo(() => {
    const list: string[] = [];
    const pushUnique = (raw: string | null | undefined) => {
      const cleaned = (raw || '').trim();
      if (cleaned && !list.includes(cleaned)) list.push(cleaned);
    };
    pushUnique(videoUrl);
    pushUnique(fallbackUrl);
    pushUnique(DEFAULT_INTRO_VIDEO_URL);
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [sourceIndex, setSourceIndex] = useState(0);
  const activeSrc = sourceCandidates[sourceIndex] || DEFAULT_INTRO_VIDEO_URL;
  const hardMaxTimerRef = useRef<number | null>(null);

  const [isMuted, setIsMuted] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);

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
    hasPlaybackStartedRef.current = false;

    const showCtrlTimer = window.setTimeout(() => {
      if (!cancelled) setShowControls(true);
    }, 350);

    const bufferingTimer = window.setTimeout(() => {
      if (!cancelled && !hasPlaybackStartedRef.current && video.readyState < 2) {
        setIsBuffering(true);
      }
    }, 650);

    // Preload the 3D hall JS chunk gently without initializing WebGL yet
    const chunkTimer = window.setTimeout(() => {
      if (!cancelled) {
        void import('./MuseumHall3D');
      }
    }, 1600);

    // Fallback: pre-warm 3D Lobby behind the curtain if metadata duration isn't reported in time
    const prewarmFallbackTimer = window.setTimeout(() => {
      if (!cancelled) triggerPrewarm();
    }, 8000);

    // Watchdog: never trap visitor if playback fails or stalls on restricted networks
    const stallWatchdogTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (!hasPlaybackStartedRef.current && (video.paused || video.readyState < 2 || video.currentTime < 0.08)) {
        triggerDissolve();
      }
    }, 9000);

    hardMaxTimerRef.current = window.setTimeout(() => {
      if (!cancelled) triggerDissolve();
    }, 25000);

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
      window.clearTimeout(bufferingTimer);
      window.clearTimeout(chunkTimer);
      window.clearTimeout(prewarmFallbackTimer);
      window.clearTimeout(stallWatchdogTimer);
      if (hardMaxTimerRef.current !== null) {
        window.clearTimeout(hardMaxTimerRef.current);
        hardMaxTimerRef.current = null;
      }
    };
  }, [activeSrc]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (!video) return;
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

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    const duration = video.duration;
    if (Number.isFinite(duration) && duration > 0) {
      if (hardMaxTimerRef.current !== null) {
        window.clearTimeout(hardMaxTimerRef.current);
      }
      const capMs = Math.min(180000, Math.max(15000, Math.round((duration + 8) * 1000)));
      hardMaxTimerRef.current = window.setTimeout(() => {
        triggerDissolve();
      }, capMs);
    }
  };

  const handlePlaying = () => {
    hasPlaybackStartedRef.current = true;
    setIsBuffering(false);
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.currentTime > 0.05) {
      hasPlaybackStartedRef.current = true;
      setIsBuffering(false);
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const remaining = duration - video.currentTime;
    const prewarmLead = Math.min(3.2, Math.max(2.0, duration * 0.26));
    if (remaining <= prewarmLead) {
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
    if (sourceIndex + 1 < sourceCandidates.length) {
      setSourceIndex((idx) => idx + 1);
      return;
    }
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
        key={activeSrc}
        ref={videoRef}
        src={activeSrc}
        playsInline
        preload="auto"
        disablePictureInPicture
        onLoadedMetadata={handleLoadedMetadata}
        onPlaying={handlePlaying}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        onError={handleError}
        className="h-full w-full object-contain md:object-cover"
      />

      {phase === 'playing' && isBuffering && (
        <div className="pointer-events-none absolute bottom-5 left-5 z-10 rounded-lg border border-amber-500/30 bg-black/70 px-3 py-1.5 text-xs text-amber-200 backdrop-blur-sm sm:bottom-7 sm:left-7">
          Đang tải video mở màn…
        </div>
      )}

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
