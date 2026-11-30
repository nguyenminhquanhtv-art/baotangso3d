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

function sampleBorderPalette(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { bgR: number; bgG: number; bgB: number; spread: number } {
  const samples: Array<[number, number, number]> = [];
  const stepX = Math.max(4, Math.floor(width / 24));
  const stepY = Math.max(4, Math.floor(height / 16));

  // Sample top edge and upper/mid left & right edges (avoiding bottom center pedestal)
  for (let x = 2; x < width - 2; x += stepX) {
    const idx = (2 * width + x) * 4;
    samples.push([data[idx], data[idx + 1], data[idx + 2]]);
  }
  const sideLimitY = Math.floor(height * 0.78);
  for (let y = 4; y < sideLimitY; y += stepY) {
    const leftIdx = (y * width + 2) * 4;
    const rightIdx = (y * width + (width - 3)) * 4;
    samples.push([data[leftIdx], data[leftIdx + 1], data[leftIdx + 2]]);
    samples.push([data[rightIdx], data[rightIdx + 1], data[rightIdx + 2]]);
  }

  if (samples.length === 0) {
    return { bgR: 20, bgG: 20, bgB: 20, spread: 24 };
  }

  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const bgR = rs[mid];
  const bgG = gs[mid];
  const bgB = bs[mid];

  const dists = samples
    .map(([r, g, b]) => Math.sqrt((r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2))
    .sort((a, b) => a - b);
  const p85 = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.85))] || 10;
  const spread = Math.max(18, Math.min(44, p85 + 16));

  return { bgR, bgG, bgB, spread };
}

/**
 * Multi-stage studio cutout for 360° turntable videos:
 * 1. Strict border-connected flood fill (protects interior dark equipment details 100%).
 * 2. Lower-zone cast floor-shadow sweep (cleans turntable floor shadows under the base).
 * 3. Connected-component island removal (erases detached UI icons / QR watermarks / stray specks).
 * 4. 2px anti-aliased boundary feathering + color despill.
 */
function processChromaFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  try {
    const img = ctx.getImageData(0, 0, width, height);
    const data = img.data;
    const total = width * height;
    const { bgR, bgG, bgB, spread } = sampleBorderPalette(data, width, height);
    const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

    const maxBgDist = spread;
    const maxBgDistSq = maxBgDist * maxBgDist;
    const maxStepDiffSq = 26 * 26;

    // 0 = foreground, 1 = background
    const isBg = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const trySeed = (pIdx: number) => {
      if (isBg[pIdx] !== 0) return;
      const off = pIdx * 4;
      const dr = data[off] - bgR;
      const dg = data[off + 1] - bgG;
      const db = data[off + 2] - bgB;
      if (dr * dr + dg * dg + db * db <= maxBgDistSq * 1.25) {
        isBg[pIdx] = 1;
        queue[tail++] = pIdx;
      }
    };

    for (let x = 0; x < width; x++) {
      trySeed(x);
      trySeed((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y++) {
      trySeed(y * width);
      trySeed(y * width + (width - 1));
    }

    // Stage 1: Strict global BFS flood fill
    while (head < tail) {
      const pIdx = queue[head++];
      const pOff = pIdx * 4;
      const pr = data[pOff];
      const pg = data[pOff + 1];
      const pb = data[pOff + 2];

      const x = pIdx % width;
      const y = (pIdx - x) / width;

      const checkNeighbor = (nIdx: number) => {
        if (isBg[nIdx] !== 0) return;
        const nOff = nIdx * 4;
        const nr = data[nOff];
        const ng = data[nOff + 1];
        const nb = data[nOff + 2];
        const dBgSq = (nr - bgR) ** 2 + (ng - bgG) ** 2 + (nb - bgB) ** 2;
        const dStepSq = (nr - pr) ** 2 + (ng - pg) ** 2 + (nb - pb) ** 2;
        if (dBgSq <= maxBgDistSq && dStepSq <= maxStepDiffSq) {
          isBg[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      };

      if (x > 0) checkNeighbor(pIdx - 1);
      if (x + 1 < width) checkNeighbor(pIdx + 1);
      if (y > 0) checkNeighbor(pIdx - width);
      if (y + 1 < height) checkNeighbor(pIdx + width);
    }

    // Stage 2: Lower-zone floor shadow cleanup (turntable cast shadow below the object base)
    const shadowZoneStartY = Math.floor(height * 0.62);
    const maxShadowDistSq = Math.max(62, maxBgDist * 2.6) ** 2;
    const maxShadowStepSq = 24 * 24;
    const maxShadowLuma = Math.max(72, bgLuma + 24);

    head = 0;
    tail = 0;
    for (let y = shadowZoneStartY; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const pIdx = rowOffset + x;
        if (isBg[pIdx] === 1) {
          // Only enqueue boundary bg pixels touching foreground to keep BFS super fast
          const touchesFg =
            (x > 0 && isBg[pIdx - 1] === 0) ||
            (x + 1 < width && isBg[pIdx + 1] === 0) ||
            (y > shadowZoneStartY && isBg[pIdx - width] === 0) ||
            (y + 1 < height && isBg[pIdx + width] === 0);
          if (touchesFg) {
            queue[tail++] = pIdx;
          }
        }
      }
    }

    while (head < tail) {
      const pIdx = queue[head++];
      const pOff = pIdx * 4;
      const pr = data[pOff];
      const pg = data[pOff + 1];
      const pb = data[pOff + 2];

      const x = pIdx % width;
      const y = (pIdx - x) / width;

      const checkShadowNeighbor = (nIdx: number, ny: number) => {
        if (ny < shadowZoneStartY || isBg[nIdx] !== 0) return;
        const nOff = nIdx * 4;
        const nr = data[nOff];
        const ng = data[nOff + 1];
        const nb = data[nOff + 2];

        const luma = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
        if (luma > maxShadowLuma || chroma > 24) return;

        const dBgSq = (nr - bgR) ** 2 + (ng - bgG) ** 2 + (nb - bgB) ** 2;
        const dStepSq = (nr - pr) ** 2 + (ng - pg) ** 2 + (nb - pb) ** 2;
        if (dBgSq <= maxShadowDistSq && dStepSq <= maxShadowStepSq) {
          isBg[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      };

      if (x > 0) checkShadowNeighbor(pIdx - 1, y);
      if (x + 1 < width) checkShadowNeighbor(pIdx + 1, y);
      if (y > shadowZoneStartY) checkShadowNeighbor(pIdx - width, y - 1);
      if (y + 1 < height) checkShadowNeighbor(pIdx + width, y + 1);
    }

    // Stage 3: Connected-component filter — removes floating QR codes, corner watermarks & stray specks
    const compLabel = new Int32Array(total);
    const compSizes: number[] = [0];
    let currentLabel = 0;
    let largestSize = 0;

    for (let i = 0; i < total; i++) {
      if (isBg[i] === 0 && compLabel[i] === 0) {
        currentLabel += 1;
        let qHead = 0;
        let qTail = 0;
        compLabel[i] = currentLabel;
        queue[qTail++] = i;

        while (qHead < qTail) {
          const pIdx = queue[qHead++];
          const x = pIdx % width;
          const y = (pIdx - x) / width;

          if (x > 0) {
            const n = pIdx - 1;
            if (isBg[n] === 0 && compLabel[n] === 0) {
              compLabel[n] = currentLabel;
              queue[qTail++] = n;
            }
          }
          if (x + 1 < width) {
            const n = pIdx + 1;
            if (isBg[n] === 0 && compLabel[n] === 0) {
              compLabel[n] = currentLabel;
              queue[qTail++] = n;
            }
          }
          if (y > 0) {
            const n = pIdx - width;
            if (isBg[n] === 0 && compLabel[n] === 0) {
              compLabel[n] = currentLabel;
              queue[qTail++] = n;
            }
          }
          if (y + 1 < height) {
            const n = pIdx + width;
            if (isBg[n] === 0 && compLabel[n] === 0) {
              compLabel[n] = currentLabel;
              queue[qTail++] = n;
            }
          }
        }

        compSizes[currentLabel] = qTail;
        if (qTail > largestSize) {
          largestSize = qTail;
        }
      }
    }

    if (largestSize > 0) {
      const minKeepSize = largestSize * 0.08;
      for (let i = 0; i < total; i++) {
        const lbl = compLabel[i];
        if (lbl > 0 && compSizes[lbl] < minKeepSize) {
          isBg[i] = 1;
        }
      }
    }

    // Stage 4: Apply transparency + crisp 1-2px outer silhouette anti-aliasing & despill
    const featherThresh = maxBgDist * 1.55;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const pIdx = rowOffset + x;
        const off = pIdx * 4;
        if (isBg[pIdx] === 1) {
          data[off + 3] = 0;
          continue;
        }

        const touchesBg =
          (x > 0 && isBg[pIdx - 1] === 1) ||
          (x + 1 < width && isBg[pIdx + 1] === 1) ||
          (y > 0 && isBg[pIdx - width] === 1) ||
          (y + 1 < height && isBg[pIdx + width] === 1);

        if (touchesBg) {
          const dist = Math.sqrt(
            (data[off] - bgR) ** 2 + (data[off + 1] - bgG) ** 2 + (data[off + 2] - bgB) ** 2
          );
          if (dist < featherThresh) {
            const alphaFactor = Math.max(0.25, Math.min(1, dist / featherThresh));
            data[off + 3] = Math.round(255 * alphaFactor);
            const keep = 0.72;
            const inv = 1 - keep;
            data[off] = Math.max(0, Math.min(255, Math.round((data[off] - bgR * inv) / keep)));
            data[off + 1] = Math.max(
              0,
              Math.min(255, Math.round((data[off + 1] - bgG * inv) / keep))
            );
            data[off + 2] = Math.max(
              0,
              Math.min(255, Math.round((data[off + 2] - bgB * inv) / keep))
            );
          }
        }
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
  const progressRef = useRef<number>(0);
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

        const maxDim = window.innerWidth < 768 ? 640 : 960;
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

        // Subtle museum spotlight disc & pedestal shadow underneath object
        const shadowW = drawW * 0.64;
        const shadowH = Math.max(18 * dpr, drawH * 0.11);
        const shadowY = Math.min(ch - bottomSafe * 0.72, drawY + drawH * 0.9);
        const grad = ctx.createRadialGradient(
          cw / 2,
          shadowY,
          shadowW * 0.08,
          cw / 2,
          shadowY,
          shadowW * 0.55
        );
        grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
        grad.addColorStop(0.55, 'rgba(212, 175, 55, 0.14)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(cw / 2, shadowY, shadowW * 0.55, shadowH, 0, 0, Math.PI * 2);
        ctx.fill();

        if (chromaRemove) {
          ctx.strokeStyle = 'rgba(212, 175, 55, 0.24)';
          ctx.lineWidth = 1.5 * dpr;
          ctx.beginPath();
          ctx.ellipse(cw / 2, shadowY, shadowW * 0.42, shadowH * 0.62, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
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
      // ignore
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const next = Math.min(2.4, Math.max(0.75, zoomLevel - e.deltaY * 0.001));
    onZoomChange(Math.round(next * 100) / 100);
  };

  const bgColorHex = `#${computedLight.bgHex.toString(16).padStart(6, '0')}`;
  const exposureFilter = Math.max(0.86, Math.min(1.16, computedLight.exposure + 0.14));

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
          style={{ filter: `brightness(${exposureFilter}) contrast(1.06) saturate(1.04)` }}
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
