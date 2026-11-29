import React, { useEffect, useRef } from 'react';
import { MuseumSettings, SeasonalTheme } from '../types/museum';

interface SeasonalParticlesProps {
  theme: SeasonalTheme;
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

export const SeasonalParticles: React.FC<SeasonalParticlesProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (theme === 'none') return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const isMobile = width < 768;
    const count = theme === 'noel' ? (isMobile ? 40 : 72) : isMobile ? 26 : 44;

    const createParticle = (randomY: boolean): Particle => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -20 - Math.random() * 40,
      vx: (Math.random() - 0.5) * (theme === 'noel' ? 0.5 : 0.9),
      vy:
        theme === 'noel'
          ? 0.75 + Math.random() * 1.45
          : 0.9 + Math.random() * 1.35,
      size:
        theme === 'noel'
          ? 2 + Math.random() * 3.6
          : 6 + Math.random() * 6.5,
      alpha: theme === 'noel' ? 0.45 + Math.random() * 0.45 : 0.7 + Math.random() * 0.28,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.03,
      swayPhase: Math.random() * Math.PI * 2,
    });

    const particles: Particle[] = Array.from({ length: count }, () => createParticle(true));

    const drawMaiBlossom = (p: Particle) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.globalAlpha = p.alpha;

      // 5 golden apricot petals (hoa mai vàng)
      const petalRadius = p.size * 0.48;
      const petalDist = p.size * 0.42;
      ctx.fillStyle = '#FACC15';
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        const px = Math.cos(a) * petalDist;
        const py = Math.sin(a) * petalDist;
        ctx.beginPath();
        ctx.ellipse(px, py, petalRadius, petalRadius * 0.78, a, 0, Math.PI * 2);
        ctx.fill();
      }

      // Warm amber pistil center
      ctx.fillStyle = '#D97706';
      ctx.beginPath();
      ctx.arc(0, 0, p.size * 0.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawSnowflake = (p: Particle) => {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(3, Math.max(0.2, (now - lastTime) / 16.67));
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.swayPhase += 0.02 * dt;
        p.x += (p.vx + Math.sin(p.swayPhase) * (theme === 'noel' ? 0.35 : 0.7)) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;

        if (p.y > height + 24) {
          particles[i] = createParticle(false);
          continue;
        }
        if (p.x < -24) p.x = width + 20;
        if (p.x > width + 24) p.x = -20;

        if (theme === 'noel') {
          drawSnowflake(p);
        } else {
          drawMaiBlossom(p);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    window.addEventListener('resize', resize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [theme]);

  if (theme === 'none') return null;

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
  if (settings.seasonalTheme === 'none') return null;

  if (settings.seasonalTheme === 'noel') {
    if (!settings.noelGreeting.trim()) return null;
    return (
      <div
        className={`border-b px-6 py-2.5 text-center text-xs font-medium tracking-wide ${
          isIvory
            ? 'border-emerald-800/20 bg-emerald-950 text-amber-100'
            : 'border-emerald-500/25 bg-[#0F241B] text-amber-100'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-center gap-3">
          <span aria-hidden="true" className="text-sky-200">
            ❄
          </span>
          <span
            className="font-editorial text-sm sm:text-base font-semibold text-amber-100"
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
  }

  // Tet Nguyen Dan banner with editable greeting + couplet verses (câu đối / câu chúc Tết)
  const hasAnyTetText =
    settings.tetGreeting.trim() ||
    settings.tetCoupletLeft.trim() ||
    settings.tetCoupletRight.trim();

  if (!hasAnyTetText) return null;

  return (
    <div className="border-b border-amber-400/40 bg-gradient-to-r from-[#5E0E0B] via-[#8B1A14] to-[#5E0E0B] px-4 py-3 text-amber-100 shadow-inner">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-2 text-center lg:grid-cols-12 lg:gap-4">
        <div className="lg:col-span-4">
          {settings.tetCoupletLeft.trim() && (
            <p
              className="rounded border border-amber-400/35 bg-black/25 px-3 py-1 font-editorial text-sm italic text-amber-200"
              style={{
                fontSize: settings.textStyles?.tetCoupletLeft?.fontSize
                  ? `${Math.max(11, Math.min(30, settings.textStyles.tetCoupletLeft.fontSize))}px`
                  : undefined,
                color: settings.textStyles?.tetCoupletLeft?.color || undefined,
              }}
            >
              “{settings.tetCoupletLeft}”
            </p>
          )}
        </div>

        <div className="lg:col-span-4">
          {settings.tetGreeting.trim() && (
            <div className="flex items-center justify-center gap-2">
              <span aria-hidden="true" className="text-yellow-300">
                ✿
              </span>
              <p
                className="font-editorial text-base sm:text-lg font-bold tracking-wide text-yellow-200"
                style={{
                  fontSize: settings.textStyles?.tetGreeting?.fontSize
                    ? `${Math.max(12, Math.min(36, settings.textStyles.tetGreeting.fontSize))}px`
                    : undefined,
                  color: settings.textStyles?.tetGreeting?.color || undefined,
                }}
              >
                {settings.tetGreeting}
              </p>
              <span aria-hidden="true" className="text-yellow-300">
                ✿
              </span>
            </div>
          )}
        </div>

        <div className="lg:col-span-4">
          {settings.tetCoupletRight.trim() && (
            <p
              className="rounded border border-amber-400/35 bg-black/25 px-3 py-1 font-editorial text-sm italic text-amber-200"
              style={{
                fontSize: settings.textStyles?.tetCoupletRight?.fontSize
                  ? `${Math.max(11, Math.min(30, settings.textStyles.tetCoupletRight.fontSize))}px`
                  : undefined,
                color: settings.textStyles?.tetCoupletRight?.color || undefined,
              }}
            >
              “{settings.tetCoupletRight}”
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
