import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MuseumSettings, SeasonalTheme, TetFlowerType } from '../types/museum';

interface SeasonalParticlesProps {
  theme: SeasonalTheme;
  flowerType?: TetFlowerType;
  /** Pause/hide overlay on mobile while heavy 3D/video exhibit viewer is open */
  pauseOnMobile?: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  angle: number;
  spin: number;
  swayPhase: number;
}

interface CssPetal {
  id: number;
  leftPct: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
  opacity: number;
}

function detectLowPowerOrMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const isSmallScreen = window.innerWidth < 768;
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
    ua
  );
  return isSmallScreen || isCoarsePointer || isMobileUa;
}

function createBlossomSprite(flowerType: TetFlowerType): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const sprite = document.createElement('canvas');
  const dim = 48;
  sprite.width = dim;
  sprite.height = dim;
  const sctx = sprite.getContext('2d');
  if (!sctx) return null;

  const cx = dim / 2;
  const cy = dim / 2;
  const petalRadius = dim * 0.2;
  const petalDist = dim * 0.18;

  const isDao = flowerType === 'dao';
  sctx.fillStyle = isDao ? '#F9A8D4' : '#FACC15';
  sctx.strokeStyle = isDao ? '#EC4899' : '#EAB308';
  sctx.lineWidth = 0.8;

  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    const px = cx + Math.cos(a) * petalDist;
    const py = cy + Math.sin(a) * petalDist;
    sctx.beginPath();
    if (typeof sctx.ellipse === 'function') {
      sctx.ellipse(px, py, petalRadius, petalRadius * 0.78, a, 0, Math.PI * 2);
    } else {
      sctx.arc(px, py, petalRadius * 0.88, 0, Math.PI * 2);
    }
    sctx.fill();
    sctx.stroke();
  }

  sctx.fillStyle = isDao ? '#BE185D' : '#D97706';
  sctx.beginPath();
  sctx.arc(cx, cy, dim * 0.085, 0, Math.PI * 2);
  sctx.fill();

  return sprite;
}

function createSnowSprite(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const sprite = document.createElement('canvas');
  const dim = 24;
  sprite.width = dim;
  sprite.height = dim;
  const sctx = sprite.getContext('2d');
  if (!sctx) return null;

  sctx.fillStyle = '#F8FAFC';
  sctx.beginPath();
  sctx.arc(dim / 2, dim / 2, dim * 0.38, 0, Math.PI * 2);
  sctx.fill();
  return sprite;
}

export const SeasonalParticles: React.FC<SeasonalParticlesProps> = ({
  theme,
  flowerType = 'mai',
  pauseOnMobile = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() => detectLowPowerOrMobile());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => setIsMobile(detectLowPowerOrMobile());
    window.addEventListener('resize', handleResize);
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const handleMq = () => setPrefersReducedMotion(Boolean(mq?.matches));
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleMq);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', handleMq);
      }
    };
  }, []);

  // Ultra-lightweight deterministic CSS particles for mobile (zero canvas framebuffer, zero JS RAF loop)
  const cssParticles = useMemo<CssPetal[]>(() => {
    if (!isMobile || theme === 'none') return [];
    const count = theme === 'noel' ? 14 : 10;
    return Array.from({ length: count }, (_, i) => {
      const seed = (i + 1) * 9301 + 49297;
      const randA = ((seed * 13) % 233280) / 233280;
      const randB = ((seed * 29) % 233280) / 233280;
      const randC = ((seed * 47) % 233280) / 233280;
      return {
        id: i,
        leftPct: Math.round((4 + ((i + 0.5) / count) * 92 + (randA - 0.5) * 6) * 10) / 10,
        sizePx: theme === 'noel' ? Math.round(4 + randB * 4) : Math.round(11 + randB * 6),
        durationSec: Math.round((theme === 'noel' ? 7 + randC * 5 : 8.5 + randC * 5.5) * 10) / 10,
        delaySec: Math.round(-randA * 12 * 10) / 10,
        driftPx: Math.round((i % 2 === 0 ? 1 : -1) * (10 + randB * 14)),
        opacity: theme === 'noel' ? 0.55 + randC * 0.35 : 0.72 + randC * 0.24,
      };
    });
  }, [isMobile, theme]);

  // Desktop sprite-cached canvas animation (paused when hidden or on mobile)
  useEffect(() => {
    if (theme === 'none' || prefersReducedMotion || isMobile) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const sprite = theme === 'noel' ? createSnowSprite() : createBlossomSprite(flowerType);
    if (!sprite) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let resizeTimer = 0;

    const applyCanvasSize = (force = false) => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (
        !force &&
        Math.abs(nextW - width) < 4 &&
        Math.abs(nextH - height) < 4 &&
        nextDpr === dpr
      ) {
        return;
      }
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    applyCanvasSize(true);

    const count = theme === 'noel' ? 56 : 34;

    const createParticle = (randomY: boolean): Particle => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -24 - Math.random() * 40,
      vx: (Math.random() - 0.5) * (theme === 'noel' ? 0.5 : 0.85),
      vy: theme === 'noel' ? 0.75 + Math.random() * 1.35 : 0.85 + Math.random() * 1.25,
      size: theme === 'noel' ? 5 + Math.random() * 6 : 14 + Math.random() * 11,
      alpha: theme === 'noel' ? 0.45 + Math.random() * 0.45 : 0.72 + Math.random() * 0.25,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.028,
      swayPhase: Math.random() * Math.PI * 2,
    });

    const particles: Particle[] = Array.from({ length: count }, () => createParticle(true));

    let rafId = 0;
    let lastTime = performance.now();
    let isPageHidden = typeof document !== 'undefined' ? document.hidden : false;

    const tick = (now: number) => {
      if (isPageHidden) {
        rafId = 0;
        return;
      }
      const dt = Math.min(3, Math.max(0.2, (now - lastTime) / 16.67));
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.swayPhase += 0.02 * dt;
        p.x += (p.vx + Math.sin(p.swayPhase) * (theme === 'noel' ? 0.35 : 0.65)) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;

        if (p.y > height + 28) {
          particles[i] = createParticle(false);
          continue;
        }
        if (p.x < -28) p.x = width + 24;
        if (p.x > width + 28) p.x = -24;

        ctx.globalAlpha = p.alpha;
        const half = p.size / 2;
        if (theme === 'noel') {
          ctx.drawImage(sprite, p.x - half, p.y - half, p.size, p.size);
        } else {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle);
          ctx.drawImage(sprite, -half, -half, p.size, p.size);
          ctx.restore();
        }
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      isPageHidden = document.hidden;
      if (isPageHidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleResizeDebounced = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => applyCanvasSize(false), 180);
    };

    rafId = requestAnimationFrame(tick);
    window.addEventListener('resize', handleResizeDebounced);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', handleResizeDebounced);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [theme, flowerType, prefersReducedMotion, isMobile]);

  if (theme === 'none' || prefersReducedMotion) return null;

  const isDao = flowerType === 'dao';
  const petalFill = isDao ? '#F9A8D4' : '#FACC15';
  const centerFill = isDao ? '#BE185D' : '#D97706';

  // On mobile: completely skip <canvas> so phones never allocate an extra GPU framebuffer over WebGL.
  // Also pause while a heavy 3D/MP4 model viewer is open on mobile to keep peak memory low.
  if (isMobile) {
    if (pauseOnMobile) return null;
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-20 overflow-hidden"
        style={{ contain: 'strict' }}
      >
        {cssParticles.map((p) =>
          theme === 'noel' ? (
            <span
              key={p.id}
              className="seasonal-css-particle absolute -top-4 rounded-full bg-slate-100"
              style={
                {
                  left: `${p.leftPct}%`,
                  width: `${p.sizePx}px`,
                  height: `${p.sizePx}px`,
                  opacity: p.opacity,
                  '--drift-x': `${p.driftPx}px`,
                  animation: `seasonal-fall-snow ${p.durationSec}s linear ${p.delaySec}s infinite`,
                } as React.CSSProperties
              }
            />
          ) : (
            <svg
              key={p.id}
              viewBox="0 0 32 32"
              className="seasonal-css-particle absolute -top-6"
              style={
                {
                  left: `${p.leftPct}%`,
                  width: `${p.sizePx}px`,
                  height: `${p.sizePx}px`,
                  opacity: p.opacity,
                  '--drift-x': `${p.driftPx}px`,
                  animation: `seasonal-fall-mai ${p.durationSec}s linear ${p.delaySec}s infinite`,
                } as React.CSSProperties
              }
            >
              <g fill={petalFill}>
                <circle cx="16" cy="8.5" r="5.3" />
                <circle cx="23.1" cy="13.7" r="5.3" />
                <circle cx="20.4" cy="22.1" r="5.3" />
                <circle cx="11.6" cy="22.1" r="5.3" />
                <circle cx="8.9" cy="13.7" r="5.3" />
              </g>
              <circle cx="16" cy="16" r="2.8" fill={centerFill} />
            </svg>
          )
        )}
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-20"
    />
  );
};

interface SeasonalBannerProps {
  settings: MuseumSettings;
  isIvory: boolean;
}

export const SeasonalBanner: React.FC<SeasonalBannerProps> = ({ settings, isIvory }) => {
  // Only render top banner for Noel; Tet uses floating vertical side couplets inside the museum viewport
  if (settings.seasonalTheme !== 'noel') return null;
  if (!settings.noelGreeting.trim()) return null;

  return (
    <div
      className={`border-b px-4 py-1.5 sm:px-6 sm:py-2.5 text-center text-xs font-medium tracking-wide ${
        isIvory
          ? 'border-emerald-800/20 bg-emerald-950 text-amber-100'
          : 'border-emerald-500/25 bg-[#0F241B] text-amber-100'
      }`}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 sm:gap-3">
        <span aria-hidden="true" className="text-sky-200">
          ❄
        </span>
        <span
          className="font-editorial text-xs sm:text-base font-semibold text-amber-100 truncate"
          style={{
            fontSize: settings.textStyles?.noelGreeting?.fontSize
              ? `${Math.max(11, Math.min(34, settings.textStyles.noelGreeting.fontSize))}px`
              : undefined,
            color: settings.textStyles?.noelGreeting?.color || undefined,
          }}
        >
          {settings.noelGreeting}
        </span>
        <span aria-hidden="true" className="text-sky-200">
          ❄
        </span>
      </div>
    </div>
  );
};

interface TetSideCoupletsProps {
  settings: MuseumSettings;
  hidden?: boolean;
}

function VerticalCoupletScroll({
  text,
  side,
  color,
  fontSize,
  isDao,
}: {
  text: string;
  side: 'left' | 'right';
  color?: string;
  fontSize?: number;
  isDao: boolean;
}) {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 12);
  if (words.length === 0) return null;

  const clampedDesktopSize = fontSize ? Math.max(10, Math.min(18, fontSize)) : 13;
  const flowerAccent = isDao ? 'text-pink-300' : 'text-yellow-300';
  const positionClass = side === 'left' ? 'left-1.5 sm:left-3' : 'right-1.5 sm:right-3';

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 flex flex-col items-center select-none ${positionClass}`}
    >
      {/* Hanging gold cord */}
      <div className="h-3 w-px bg-amber-300/80 sm:h-4" />
      <div className="h-1.5 w-1.5 rounded-full bg-amber-300 shadow-sm sm:h-2 sm:w-2" />

      {/* Top scroll dowel */}
      <div className="h-1.5 w-9 rounded-full border border-amber-200/60 bg-gradient-to-r from-[#8f6722] via-[#f0cf7b] to-[#8f6722] shadow sm:h-2 sm:w-[62px]" />

      {/* Vertical crimson lacquer scroll body */}
      <div className="relative flex w-8 flex-col items-center border-x border-amber-300/65 bg-gradient-to-b from-[#690D0A]/92 via-[#8D1914]/90 to-[#5A0B08]/92 px-0.5 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.55)] sm:w-12 sm:px-1 sm:py-2.5">
        <div className="absolute inset-x-0.5 inset-y-1 border border-amber-300/35 pointer-events-none" />
        <span className={`mb-1 text-[8px] leading-none sm:text-[10px] ${flowerAccent}`}>✿</span>

        <div className="flex max-h-[54vh] flex-col items-center justify-center gap-0.5 overflow-hidden sm:max-h-[60vh] sm:gap-1">
          {words.map((word, idx) => (
            <span
              key={`${idx}-${word}`}
              className="font-editorial font-bold leading-[1.08] tracking-tight text-amber-100 text-center text-[9px] sm:text-[length:var(--couplet-fs)]"
              style={
                {
                  color: color || '#FDE68A',
                  '--couplet-fs': `${clampedDesktopSize}px`,
                } as React.CSSProperties
              }
            >
              {word}
            </span>
          ))}
        </div>

        <span className={`mt-1 text-[8px] leading-none sm:text-[10px] ${flowerAccent}`}>✿</span>
      </div>

      {/* Bottom scroll dowel */}
      <div className="h-1.5 w-9 rounded-full border border-amber-200/60 bg-gradient-to-r from-[#8f6722] via-[#f0cf7b] to-[#8f6722] shadow sm:h-2 sm:w-[62px]" />

      {/* Gold tassel */}
      <div className="flex flex-col items-center">
        <div className="h-2 w-0.5 bg-amber-300/85" />
        <div className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        <div className="h-4 w-[3px] rounded-b-full bg-gradient-to-b from-amber-300 to-red-600/85 sm:h-5" />
      </div>
    </div>
  );
}

export const TetSideCouplets: React.FC<TetSideCoupletsProps> = ({ settings, hidden = false }) => {
  if (settings.seasonalTheme !== 'tet' || hidden) return null;

  const isDao = settings.tetFlowerType === 'dao';
  const greeting = settings.tetGreeting.trim();
  const leftText = settings.tetCoupletLeft.trim();
  const rightText = settings.tetCoupletRight.trim();

  if (!greeting && !leftText && !rightText) return null;

  return (
    <>
      {greeting && (
        <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-20 max-w-[74vw] sm:max-w-[60vw]">
          <div className="flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-[#6B0F0B]/85 px-3 py-1 shadow-lg sm:px-4 sm:py-1.5">
            <span
              aria-hidden="true"
              className={`shrink-0 text-[10px] sm:text-xs ${isDao ? 'text-pink-300' : 'text-yellow-300'}`}
            >
              ✿
            </span>
            <span
              className="truncate font-editorial text-xs font-bold tracking-wide text-amber-100 sm:text-sm"
              style={{
                fontSize: settings.textStyles?.tetGreeting?.fontSize
                  ? `${Math.max(11, Math.min(20, settings.textStyles.tetGreeting.fontSize))}px`
                  : undefined,
                color: settings.textStyles?.tetGreeting?.color || undefined,
              }}
            >
              {greeting}
            </span>
            <span
              aria-hidden="true"
              className={`shrink-0 text-[10px] sm:text-xs ${isDao ? 'text-pink-300' : 'text-yellow-300'}`}
            >
              ✿
            </span>
          </div>
        </div>
      )}

      {leftText && (
        <VerticalCoupletScroll
          text={leftText}
          side="left"
          color={settings.textStyles?.tetCoupletLeft?.color}
          fontSize={settings.textStyles?.tetCoupletLeft?.fontSize}
          isDao={isDao}
        />
      )}

      {rightText && (
        <VerticalCoupletScroll
          text={rightText}
          side="right"
          color={settings.textStyles?.tetCoupletRight?.color}
          fontSize={settings.textStyles?.tetCoupletRight?.fontSize}
          isDao={isDao}
        />
      )}
    </>
  );
};
