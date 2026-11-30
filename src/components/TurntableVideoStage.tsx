import React, { useEffect, useRef, useState } from 'react';
import { resolveDriveMediaUrl } from '../lib/driveService';
import { computeViewerLighting } from '../lib/lightingPresets';
import { ExhibitLightingPreset, MuseumSettings } from '../types/museum';

interface TurntableVideoStageProps {
  videoUrl: string;
  chromaRemove: boolean;
  cropMargin: number;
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

const TARGET_FRAME_COUNT = 48;

function sampleBackgroundColor(data: Uint8ClampedArray, width: number, height: number): [number, number, number] {
  const samplePoints: Array<[number, number]> = [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
    [Math.floor(width / 2), 2],
    [Math.floor(width / 2), height - 3],
  ];
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (const [x, y] of samplePoints) {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    const idx = (cy * width + cx) * 4;
    rSum += data[idx];
    gSum += data[idx + 1];
    bSum += data[idx + 2];
    count += 1;
  }
  return [rSum / count, gSum / count, bSum / count];
}

function processChromaFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  try {
    const img = ctx.getImageData(0, 0, width, height);
    const data = img.data;
    const [bgR, bgG, bgB] = sampleBackgroundColor(data, width, height);
    const lowThresh = 24;
    const highThresh = 64;

    for (let i = 0; i < data.length; i += 4) {
      const dr = data[i] - bgR;
      const dg = data[i + 1] - bgG;
      const db = data[i + 2] - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= lowThresh) {
        data[i + 3] = 0;
      } else if (dist < highThresh) {
        const factor = (dist - lowThresh) / (highThresh - lowThresh);
        data[i + 3] = Math.round(data[i + 3] * factor);
      }
    }
    ctx.putImageData(img, 0, 0);
    return true;
  } catch {
    return false;
  }
}

export const TurntableVideoStage: React.FC<TurntableVideoStageProps> = ({
  videoUrl,
  chromaRemove,
  cropMargin,
  autoRotate,
  zoomLevel,
  onZoomChange,
  activePreset,
  lightingSettings,
  usePresetDefaults,
  title,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const framesRef = useRef<HTMLCanvasElement[]>([]);
  const progressRef = useRef<number>(0); // 0..1 normalized rotation
  const velocityRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const lastPointerXRef = useRef<number>(0);
  const autoRotateRef = useRef<boolean>(autoRotate);
  autoRotateRef.current = autoRotate;
  const zoomRef = useRef<number>(zoomLevel);
  zoomRef.current = zoomLevel;

  const [extractProgress, setExtractProgress] = useState<number | null>(0);
  const [fallbackVideoMode, setFallbackVideoMode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const [fallbackDuration, setFallbackDuration] = useState(0);

  const resolvedUrl = resolveDriveMediaUrl(videoUrl, 'video');
  const computedLight = computeViewerLighting(activePreset, lightingSettings, usePresetDefaults);

  // Extract evenly-spaced turntable frames for instant zero-lag 360° scrubbing
  useEffect(() => {
    let cancelled = false;
    framesRef.current = [];
    setExtractProgress(0);
    setFallbackVideoMode(false);
    setErrorMsg(null);
    progressRef.current = 0;
    velocityRef.current = 0;

    const video = document.createElement('video');
    const isSameOrigin = resolvedUrl.startsWith('/') || resolvedUrl.startsWith(window.location.origin);
    if (!isSameOrigin) {
      video.crossOrigin = 'anonymous';
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = resolvedUrl;

    const waitForSeek = (targetTime: number) =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          video.removeEventListener('seeked', finish);
          clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(finish, 750);
        video.addEventListener('seeked', finish);
        try {
          video.currentTime = targetTime;
        } catch {
          finish();
        }
      });

    const extractFrames = async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Không thể tải dữ liệu video MP4.'));
          };
          const timer = window.setTimeout(() => {
            cleanup();
            reject(new Error('Quá thời gian nạp video MP4.'));
          }, 18000);
          const cleanup = () => {
            video.removeEventListener('loadeddata', onLoaded);
            video.removeEventListener('error', onErr);
            clearTimeout(timer);
          };
          if (video.readyState >= 2) {
            cleanup();
            resolve();
          } else {
            video.addEventListener('loadeddata', onLoaded);
            video.addEventListener('error', onErr);
          }
        });

        if (cancelled) return;

        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 6;
        const vw = video.videoWidth || 960;
        const vh = video.videoHeight || 540;
        const safeCrop = Math.max(0, Math.min(0.25, cropMargin || 0));
        const sx = Math.round(vw * safeCrop);
        const sy = Math.round(vh * safeCrop);
        const sw = Math.max(16, Math.round(vw * (1 - safeCrop * 2)));
        const sh = Math.max(16, Math.round(vh * (1 - safeCrop * 2)));

        const maxDim = 720;
        const scale = Math.min(1, maxDim / Math.max(sw, sh));
        const outW = Math.max(64, Math.round(sw * scale));
        const outH = Math.max(64, Math.round(sh * scale));

        const frameCount = Math.min(TARGET_FRAME_COUNT, Math.max(24, Math.round(duration * 8)));
        const extracted: HTMLCanvasElement[] = [];
        let allowChroma = chromaRemove;

        for (let i = 0; i < frameCount; i++) {
          if (cancelled) return;
          const t = Math.min(duration - 0.04, (i / frameCount) * duration);
          await waitForSeek(Math.max(0, t));
          if (cancelled) return;

          const frameCanvas = document.createElement('canvas');
          frameCanvas.width = outW;
          frameCanvas.height = outH;
          const fCtx = frameCanvas.getContext('2d');
          if (fCtx) {
            fCtx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
            if (allowChroma) {
              const ok = processChromaFrame(fCtx, outW, outH);
              if (!ok) allowChroma = false;
            }
          }
          extracted.push(frameCanvas);
          framesRef.current = extracted;
          setExtractProgress(Math.round(((i + 1) / frameCount) * 100));
        }

        if (!cancelled) {
          setExtractProgress(null);
        }
      } catch {
        if (!cancelled) {
          // Graceful fallback to direct video scrubbing if canvas extraction is blocked
          setExtractProgress(null);
          setFallbackVideoMode(true);
        }
      } finally {
        video.removeAttribute('src');
        video.load();
      }
    };

    void extractFrames();

    return () => {
      cancelled = true;
      video.removeAttribute('src');
      video.load();
    };
  }, [resolvedUrl, chromaRemove, cropMargin]);

  // Continuous smooth Canvas renderer for extracted turntable frames
  useEffect(() => {
    if (fallbackVideoMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const resize = () => {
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

    resize();
    window.addEventListener('resize', resize);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!isDraggingRef.current) {
        if (Math.abs(velocityRef.current) > 0.0005) {
          progressRef.current = (progressRef.current + velocityRef.current * dt + 10) % 1;
          velocityRef.current *= Math.pow(0.06, dt);
        } else if (autoRotateRef.current) {
          progressRef.current = (progressRef.current + dt * 0.095) % 1;
        }
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);

      const frames = framesRef.current;
      if (frames.length > 0) {
        const idx = Math.floor(progressRef.current * frames.length) % frames.length;
        const frame = frames[idx] || frames[0];
        const topSafe = 84 * dpr;
        const bottomSafe = 112 * dpr;
        const availW = cw * 0.88;
        const availH = Math.max(120, ch - topSafe - bottomSafe);
        const baseScale = Math.min(availW / frame.width, availH / frame.height);
        const drawW = frame.width * baseScale * zoomRef.current;
        const drawH = frame.height * baseScale * zoomRef.current;
        const drawX = (cw - drawW) / 2;
        const drawY = topSafe + (availH - drawH) / 2;

        // Subtle museum spotlight shadow ring under object
        const shadowW = drawW * 0.62;
        const shadowH = Math.max(18 * dpr, drawH * 0.11);
        const shadowY = Math.min(ch - bottomSafe * 0.72, drawY + drawH * 0.94);
        const grad = ctx.createRadialGradient(
          cw / 2,
          shadowY,
          shadowW * 0.08,
          cw / 2,
          shadowY,
          shadowW * 0.55
        );
        grad.addColorStop(0, 'rgba(0, 0, 0, 0.75)');
        grad.addColorStop(0.6, 'rgba(212, 175, 55, 0.12)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(cw / 2, shadowY, shadowW * 0.55, shadowH, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        if (!chromaRemove) {
          const r = 16 * dpr;
          ctx.beginPath();
          ctx.roundRect(drawX, drawY, drawW, drawH, r);
          ctx.clip();
        }
        ctx.drawImage(frame, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [fallbackVideoMode, chromaRemove]);

  // Fallback video autoRotate scrubber if frame extraction wasn't possible
  useEffect(() => {
    if (!fallbackVideoMode || !fallbackVideoRef.current || fallbackDuration <= 0) return;
    let rafId = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!isDraggingRef.current && autoRotateRef.current && fallbackVideoRef.current) {
        progressRef.current = (progressRef.current + dt * 0.095) % 1;
        fallbackVideoRef.current.currentTime = progressRef.current * fallbackDuration;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [fallbackVideoMode, fallbackDuration]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    lastPointerXRef.current = e.clientX;
    velocityRef.current = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - lastPointerXRef.current;
    lastPointerXRef.current = e.clientX;
    const sensitivity = 1 / Math.max(360, window.innerWidth * 0.55);
    const delta = dx * sensitivity;
    progressRef.current = (progressRef.current + delta + 10) % 1;
    velocityRef.current = delta * 32;

    if (fallbackVideoMode && fallbackVideoRef.current && fallbackDuration > 0) {
      fallbackVideoRef.current.currentTime = progressRef.current * fallbackDuration;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const next = Math.min(2.4, Math.max(0.75, zoomLevel - e.deltaY * 0.001));
    onZoomChange(Math.round(next * 100) / 100);
  };

  const bgColorHex = `#${computedLight.bgHex.toString(16).padStart(6, '0')}`;
  const exposureFilter = Math.max(0.7, Math.min(1.25, computedLight.exposure + 0.16));

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className="relative h-full w-full cursor-grab active:cursor-grabbing overflow-hidden touch-none select-none"
      style={{
        background: `radial-gradient(circle at 50% 44%, #261d15 0%, ${bgColorHex} 72%, #080605 100%)`,
      }}
      aria-label={`Trình xoay 360 độ cho ${title}`}
    >
      {/* Subtle overhead museum spotlight cone */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[55%] opacity-55"
        style={{
          background:
            'radial-gradient(ellipse 46% 70% at 50% 0%, rgba(255, 224, 166, 0.16) 0%, transparent 75%)',
        }}
      />

      {!fallbackVideoMode ? (
        <canvas
          ref={canvasRef}
          className="h-full w-full block"
          style={{ filter: `brightness(${exposureFilter}) contrast(1.04)` }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center px-4 pb-24 pt-20">
          <div
            className="overflow-hidden rounded-2xl border border-amber-500/30 bg-black shadow-2xl transition-transform duration-150"
            style={{ transform: `scale(${zoomLevel})` }}
          >
            <video
              ref={fallbackVideoRef}
              src={resolvedUrl}
              muted
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                setFallbackDuration(e.currentTarget.duration || 0);
              }}
              onError={() =>
                setErrorMsg(
                  'Không thể tải video xoay 360°. Vui lòng kiểm tra quyền chia sẻ Google Drive hoặc định dạng .MP4.'
                )
              }
              className="max-h-[68vh] max-w-[88vw] object-contain pointer-events-none"
              style={{ filter: `brightness(${exposureFilter})` }}
            />
          </div>
        </div>
      )}

      {/* Frame Extraction Progress Toast */}
      {extractProgress !== null && (
        <div className="pointer-events-none fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-amber-500/30 bg-[#171310]/95 px-6 py-3 text-center shadow-2xl">
          <p className="text-xs font-medium text-amber-200">
            Đang dựng vòng xoay 360° từ video…{' '}
            <span className="font-tabular">{extractProgress}%</span>
          </p>
          <div className="mx-auto mt-2 h-1.5 w-52 overflow-hidden rounded-full bg-stone-800">
            <div
              className="museum-gold-sheen h-full transition-all duration-150"
              style={{ width: `${extractProgress}%` }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-red-500/40 bg-red-950/90 px-5 py-2.5 text-xs text-red-100">
          {errorMsg}
        </div>
      )}
    </div>
  );
};
