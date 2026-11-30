import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeViewerLighting } from '../lib/lightingPresets';
import { resolveDriveMediaUrl } from '../lib/driveService';
import { ExhibitLightingPreset, MuseumSettings } from '../types/museum';

interface TurntableVideoStageProps {
  videoUrl: string;
  chromaRemove?: boolean;
  cropMargin?: number;
  autoRotate: boolean;
  zoomLevel: number;
  onZoomChange: (nextZoom: number) => void;
  activePreset: ExhibitLightingPreset;
  lightingSettings: Pick<
    MuseumSettings,
    'lightingExposure' | 'lightingKeyIntensity' | 'lightingAmbientIntensity' | 'lightingWarmth'
  >;
  usePresetDefaults: boolean;
  title: string;
}

const TARGET_FRAMES = 54;
const MAX_FRAME_WIDTH = 780;

function applySolidBackdropRemoval(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  keyColor: [number, number, number]
) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const [kr, kg, kb] = keyColor;
  const lowThresh = 26;
  const highThresh = 64;
  const span = highThresh - lowThresh;

  for (let i = 0; i < d.length; i += 4) {
    const dr = d[i] - kr;
    const dg = d[i + 1] - kg;
    const db = d[i + 2] - kb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist <= lowThresh) {
      d[i + 3] = 0;
    } else if (dist < highThresh) {
      const t = (dist - lowThresh) / span;
      d[i + 3] = Math.round(d[i + 3] * t * t);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function sampleCornerBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): [number, number, number] {
  const pts: Array<[number, number]> = [
    [6, 6],
    [Math.max(6, w - 7), 6],
    [6, Math.max(6, h - 7)],
    [Math.max(6, w - 7), Math.max(6, h - 7)],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y] of pts) {
    const px = ctx.getImageData(x, y, 1, 1).data;
    r += px[0];
    g += px[1];
    b += px[2];
  }
  return [Math.round(r / 4), Math.round(g / 4), Math.round(b / 4)];
}

export const TurntableVideoStage: React.FC<TurntableVideoStageProps> = ({
  videoUrl,
  chromaRemove = false,
  cropMargin = 0,
  autoRotate,
  zoomLevel,
  onZoomChange,
  activePreset,
  lightingSettings,
  usePresetDefaults,
  title,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoFallbackRef = useRef<HTMLVideoElement | null>(null);
  const framesRef = useRef<HTMLCanvasElement[]>([]);

  const angleRef = useRef(0); // 0..1 wraps continuously
  const velocityRef = useRef(0);
  const isDraggingRef = useRef(false);
  const dragLastXRef = useRef(0);
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const zoomRef = useRef(zoomLevel);
  zoomRef.current = zoomLevel;

  const [extractProgress, setExtractProgress] = useState<number | null>(0);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [corsFallback, setCorsFallback] = useState(false);
  const [angleDeg, setAngleDeg] = useState(0);

  const resolvedUrl = useMemo(() => resolveDriveMediaUrl(videoUrl, 'video'), [videoUrl]);
  const safeCrop = Math.min(0.25, Math.max(0, Number(cropMargin) || 0));

  const lightingCssFilter = useMemo(() => {
    const cfg = computeViewerLighting(activePreset, lightingSettings, usePresetDefaults);
    const brightness = Math.min(1.32, Math.max(0.62, cfg.exposure * 1.15));
    const contrast =
      activePreset === 'chiaroscuro' ? 1.14 : activePreset === 'soft-museum' ? 0.96 : 1.04;
    const sepia =
      lightingSettings.lightingWarmth === 'candle-amber'
        ? 0.14
        : lightingSettings.lightingWarmth === 'warm-tungsten'
        ? 0.06
        : 0;
    return `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) sepia(${sepia.toFixed(2)})`;
  }, [activePreset, lightingSettings, usePresetDefaults]);

  const stageBgStyle = useMemo(() => {
    const cfg = computeViewerLighting(activePreset, lightingSettings, usePresetDefaults);
    const hex = `#${cfg.bgHex.toString(16).padStart(6, '0')}`;
    return {
      background: `radial-gradient(circle at 50% 42%, rgba(200,157,84,0.14) 0%, rgba(42,29,18,0.45) 38%, ${hex} 78%)`,
    };
  }, [activePreset, lightingSettings, usePresetDefaults]);

  // Extract evenly-spaced turntable frames for instant zero-lag 360° scrubbing
  useEffect(() => {
    if (!resolvedUrl) return;

    let cancelled = false;
    framesRef.current = [];
    setCorsFallback(false);
    setExtractError(null);
    setExtractProgress(2);

    const hiddenVideo = document.createElement('video');
    hiddenVideo.crossOrigin = 'anonymous';
    hiddenVideo.playsInline = true;
    hiddenVideo.muted = true;
    hiddenVideo.preload = 'auto';
    hiddenVideo.src = resolvedUrl;

    const waitForSeek = (targetTime: number) =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          hiddenVideo.removeEventListener('seeked', finish);
          window.clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(finish, 1400);
        hiddenVideo.addEventListener('seeked', finish, { once: true });
        try {
          hiddenVideo.currentTime = targetTime;
        } catch {
          finish();
        }
      });

    const runExtraction = async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          const onReady = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Không thể tải video MP4 360°. Hãy kiểm tra quyền chia sẻ công khai trên Google Drive.'));
          };
          const cleanup = () => {
            hiddenVideo.removeEventListener('loadeddata', onReady);
            hiddenVideo.removeEventListener('error', onErr);
          };
          if (hiddenVideo.readyState >= 2) {
            resolve();
            return;
          }
          hiddenVideo.addEventListener('loadeddata', onReady);
          hiddenVideo.addEventListener('error', onErr);
        });

        if (cancelled) return;

        const vw = hiddenVideo.videoWidth || 1280;
        const vh = hiddenVideo.videoHeight || 720;
        const duration = hiddenVideo.duration;
        if (!Number.isFinite(duration) || duration <= 0.1) {
          throw new Error('Tệp video quá ngắn hoặc không đọc được thời lượng.');
        }

        const sx = Math.round(vw * safeCrop);
        const sy = Math.round(vh * safeCrop);
        const sw = Math.max(64, Math.round(vw * (1 - 2 * safeCrop)));
        const sh = Math.max(64, Math.round(vh * (1 - 2 * safeCrop)));

        const outW = Math.min(MAX_FRAME_WIDTH, sw);
        const outH = Math.max(64, Math.round((outW / sw) * sh));

        const extracted: HTMLCanvasElement[] = [];
        let keyColor: [number, number, number] | null = null;

        for (let i = 0; i < TARGET_FRAMES; i++) {
          if (cancelled) return;
          const t = Math.min(Math.max(0, duration - 0.03), (i / TARGET_FRAMES) * duration);
          await waitForSeek(t);
          if (cancelled) return;

          const frameCanvas = document.createElement('canvas');
          frameCanvas.width = outW;
          frameCanvas.height = outH;
          const fCtx = frameCanvas.getContext('2d', { willReadFrequently: chromaRemove });
          if (!fCtx) continue;

          fCtx.drawImage(hiddenVideo, sx, sy, sw, sh, 0, 0, outW, outH);

          if (chromaRemove) {
            try {
              if (!keyColor) {
                keyColor = sampleCornerBackground(fCtx, outW, outH);
              }
              applySolidBackdropRemoval(fCtx, outW, outH, keyColor);
            } catch {
              // Ignore if pixel read is tainted; fallback below handles SecurityError
            }
          }

          extracted.push(frameCanvas);
          if (i === 0) {
            framesRef.current = [frameCanvas];
          }
          setExtractProgress(Math.round(((i + 1) / TARGET_FRAMES) * 100));
        }

        if (!cancelled && extracted.length > 0) {
          framesRef.current = extracted;
          setExtractProgress(null);
        }
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : '';
        if (
          err instanceof DOMException &&
          (err.name === 'SecurityError' || message.toLowerCase().includes('tainted'))
        ) {
          setCorsFallback(true);
          setExtractProgress(null);
        } else {
          setExtractError(
            message || 'Không thể tách khung hình video 360°. Đang dùng trình phát dự phòng.'
          );
          setCorsFallback(true);
          setExtractProgress(null);
        }
      } finally {
        hiddenVideo.pause();
        hiddenVideo.removeAttribute('src');
        hiddenVideo.load();
      }
    };

    void runExtraction();

    return () => {
      cancelled = true;
      hiddenVideo.pause();
      hiddenVideo.removeAttribute('src');
      hiddenVideo.load();
    };
  }, [resolvedUrl, chromaRemove, safeCrop]);

  // Continuous smooth Canvas renderer for extracted turntable frames
  useEffect(() => {
    if (corsFallback) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let lastShownDeg = -1;

    const resizeCanvas = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = parent.clientWidth || window.innerWidth;
      const h = parent.clientHeight || window.innerHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (!isDraggingRef.current) {
        if (Math.abs(velocityRef.current) > 0.0002) {
          angleRef.current += velocityRef.current * dt * 60;
          velocityRef.current *= Math.pow(0.88, dt * 60);
        } else if (autoRotateRef.current && framesRef.current.length > 1) {
          angleRef.current += dt / 11;
        }
      }

      const normAngle = ((angleRef.current % 1) + 1) % 1;
      const deg = Math.round(normAngle * 360) % 360;
      if (deg !== lastShownDeg) {
        lastShownDeg = deg;
        setAngleDeg(deg);
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const frames = framesRef.current;
      if (frames.length > 0) {
        const frameIdx = Math.min(frames.length - 1, Math.floor(normAngle * frames.length));
        const frame = frames[frameIdx];

        const maxDrawW = w * 0.78 * zoomRef.current;
        const maxDrawH = h * 0.68 * zoomRef.current;
        const scale = Math.min(maxDrawW / frame.width, maxDrawH / frame.height);
        const drawW = frame.width * scale;
        const drawH = frame.height * scale;
        const dx = (w - drawW) / 2;
        const dy = (h - drawH) / 2 - h * 0.02;

        // Subtle pedestal ellipse underneath the exhibit
        ctx.save();
        const pedY = dy + drawH * 0.92;
        const pedGrad = ctx.createRadialGradient(w / 2, pedY, drawW * 0.05, w / 2, pedY, drawW * 0.46);
        pedGrad.addColorStop(0, 'rgba(212, 168, 86, 0.24)');
        pedGrad.addColorStop(0.55, 'rgba(30, 22, 15, 0.55)');
        pedGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = pedGrad;
        ctx.beginPath();
        ctx.ellipse(w / 2, pedY, drawW * 0.45, drawH * 0.11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Draw turntable frame
        ctx.save();
        if (!chromaRemove) {
          // Soft rounded museum stage mask so edges blend cleanly into dark gallery
          const rad = Math.min(drawW, drawH) * 0.06;
          ctx.beginPath();
          ctx.roundRect(dx, dy, drawW, drawH, rad);
          ctx.clip();
        }
        ctx.drawImage(frame, dx, dy, drawW, drawH);

        if (!chromaRemove) {
          // Subtle inner edge vignette
          const vig = ctx.createRadialGradient(
            w / 2,
            dy + drawH / 2,
            Math.min(drawW, drawH) * 0.32,
            w / 2,
            dy + drawH / 2,
            Math.max(drawW, drawH) * 0.58
          );
          vig.addColorStop(0, 'rgba(15, 12, 10, 0)');
          vig.addColorStop(1, 'rgba(15, 12, 10, 0.72)');
          ctx.fillStyle = vig;
          ctx.fillRect(dx, dy, drawW, drawH);
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resizeCanvas);
    };
  }, [corsFallback, chromaRemove]);

  // Fallback video autoplay control when CORS blocks frame extraction
  useEffect(() => {
    if (!corsFallback || !videoFallbackRef.current) return;
    const vid = videoFallbackRef.current;
    if (autoRotate) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [corsFallback, autoRotate]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    dragLastXRef.current = e.clientX;
    velocityRef.current = 0;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - dragLastXRef.current;
    dragLastXRef.current = e.clientX;

    const delta = dx / 420;
    angleRef.current += delta;
    velocityRef.current = delta * 0.65;

    if (corsFallback && videoFallbackRef.current && videoFallbackRef.current.duration > 0) {
      const dur = videoFallbackRef.current.duration;
      const norm = ((angleRef.current % 1) + 1) % 1;
      videoFallbackRef.current.currentTime = norm * dur;
      setAngleDeg(Math.round(norm * 360) % 360);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = false;
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const next = Math.min(2.2, Math.max(0.75, zoomRef.current - e.deltaY * 0.0012));
    onZoomChange(Math.round(next * 100) / 100);
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      style={stageBgStyle}
      className="relative flex h-full w-full cursor-grab items-center justify-center overflow-hidden touch-none active:cursor-grabbing"
    >
      {!corsFallback ? (
        <canvas
          ref={canvasRef}
          aria-label={`Mô phỏng xoay 360 độ: ${title}`}
          style={{ filter: lightingCssFilter }}
          className="h-full w-full"
        />
      ) : (
        <div
          className="flex items-center justify-center transition-transform duration-100"
          style={{ transform: `scale(${zoomLevel})`, filter: lightingCssFilter }}
        >
          <video
            ref={videoFallbackRef}
            src={resolvedUrl}
            playsInline
            muted
            loop
            className="max-h-[68vh] max-w-[82vw] rounded-2xl border border-amber-500/25 shadow-2xl"
          />
        </div>
      )}

      {/* Extraction progress indicator */}
      {extractProgress !== null && (
        <div className="pointer-events-none fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-amber-500/30 bg-[#171310]/95 px-5 py-2.5 text-center shadow-2xl">
          <p className="text-xs font-medium text-amber-200">
            Đang tách khung hình xoay 360°… <span className="font-tabular">{extractProgress}%</span>
          </p>
          <div className="mx-auto mt-1.5 h-1.5 w-48 overflow-hidden rounded-full bg-stone-800">
            <div
              className="museum-gold-sheen h-full transition-all duration-150"
              style={{ width: `${extractProgress}%` }}
            />
          </div>
        </div>
      )}

      {extractError && (
        <div className="pointer-events-none fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-amber-500/30 bg-[#171310]/95 px-4 py-2 text-xs text-amber-200">
          {extractError}
        </div>
      )}

      {/* Live 360° angle readout */}
      <div className="pointer-events-none fixed bottom-24 left-1/2 z-10 -translate-x-1/2 rounded-full border border-amber-500/25 bg-[#171310]/85 px-3.5 py-1 text-[11px] font-medium text-amber-200/90">
        Góc xoay 360°: <span className="font-tabular font-semibold">{angleDeg}°</span> · Kéo trái/phải để xoay · Cuộn để phóng to
      </div>
    </div>
  );
};
