import React, { useEffect, useRef, useState } from 'react';
import {
  formatBytes,
  resolveDriveMediaFallbackUrl,
  resolveDriveMediaUrl,
} from '../lib/driveService';
import { setBackgroundPrefetchPaused } from '../lib/assetPrefetcher';
import { computeViewerLighting } from '../lib/lightingPresets';
import {
  getVintageScratchOverlayCanvas,
  getVintageScratchOverlayDataUrl,
} from '../three/vintageWear';
import { ExhibitLightingPreset, MuseumSettings } from '../types/museum';

interface TurntableVideoStageProps {
  videoUrl: string;
  chromaRemove: boolean;
  cropMargin: number;
  autoRotate: boolean;
  zoomLevel: number;
  baseScale?: number;
  offsetX?: number;
  offsetY?: number;
  vintageWear?: number;
  scratchLevel?: number;
  onZoomChange: (nextZoom: number) => void;
  activePreset: ExhibitLightingPreset;
  lightingSettings: Pick<
    MuseumSettings,
    'lightingExposure' | 'lightingKeyIntensity' | 'lightingAmbientIntensity' | 'lightingWarmth'
  >;
  usePresetDefaults: boolean;
  title: string;
  transparentBackground?: boolean;
  isGuidedTourActive?: boolean;
}

const TARGET_FRAME_COUNT = 36;
const MP4_CACHE_NAME = 'htv-museum-mp4-v1';
const INITIAL_MP4_CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_MP4_CHUNK_SIZE = 24 * 1024 * 1024;
const MAX_PARALLEL_MP4_CHUNKS = 6;

const sessionMp4BlobCache = new Map<string, Blob>();
const sessionExtractedFramesCache = new Map<string, HTMLCanvasElement[]>();

function detectLegacyIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const m = ua.match(/OS\s+(\d+)[_\d]*/i);
    const major = m ? Number(m[1]) : 99;
    return Number.isFinite(major) && major <= 15;
  }
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
    const v = ua.match(/Version\/(\d+)/i);
    const major = v ? Number(v[1]) : 99;
    return Number.isFinite(major) && major <= 15;
  }
  return false;
}

function appendFirstFrameFragment(url: string): string {
  if (!url || url.startsWith('blob:') || url.startsWith('data:') || url.includes('#')) {
    return url;
  }
  return `${url}#t=0.001`;
}

function stripUrlFragment(url: string): string {
  const hashIdx = url.indexOf('#');
  return hashIdx >= 0 ? url.slice(0, hashIdx) : url;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function getMp4CacheKey(url: string): string {
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

function isMobileTurntableDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Zalo|FBAN|FBAV|Line/i.test(ua)) return true;
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function saveSessionMp4Blob(key: string, blob: Blob) {
  // On mobile, read/write MP4 directly via CacheStorage disk cache to avoid duplicating multi-MB blobs in JS RAM
  if (isMobileTurntableDevice()) {
    return;
  }
  if (sessionMp4BlobCache.size >= 4) {
    const oldest = sessionMp4BlobCache.keys().next().value;
    if (oldest) sessionMp4BlobCache.delete(oldest);
  }
  sessionMp4BlobCache.set(key, blob);
}

function saveSessionExtractedFrames(key: string, frames: HTMLCanvasElement[]) {
  const maxEntries = isMobileTurntableDevice() ? 1 : 6;
  while (sessionExtractedFramesCache.size >= maxEntries) {
    const oldest = sessionExtractedFramesCache.keys().next().value;
    if (!oldest) break;
    const oldFrames = sessionExtractedFramesCache.get(oldest);
    sessionExtractedFramesCache.delete(oldest);
    // Explicitly release backing canvas memory on iOS/Android
    if (oldFrames && oldest !== key) {
      for (const c of oldFrames) {
        c.width = 0;
        c.height = 0;
      }
    }
  }
  sessionExtractedFramesCache.set(key, frames);
}

function isLikelyVideoPayload(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 64) return false;
  const head = new Uint8Array(buf, 0, 1);
  return head[0] !== 0x3c; // reject HTML error pages ('<')
}

async function readCachedMp4Blob(key: string): Promise<Blob | null> {
  const mem = sessionMp4BlobCache.get(key);
  if (mem && mem.size > 64) return mem;
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open(MP4_CACHE_NAME);
      const match = await cache.match(key);
      if (match) {
        const expectedLen = Number(match.headers.get('x-complete-size') || 0);
        const ab = await match.arrayBuffer();
        if (isLikelyVideoPayload(ab) && (!expectedLen || ab.byteLength >= expectedLen)) {
          const blob = new Blob([ab], { type: match.headers.get('Content-Type') || 'video/mp4' });
          saveSessionMp4Blob(key, blob);
          return blob;
        }
        await cache.delete(key);
      }
    }
  } catch {
    // CacheStorage may be disabled in private browsing
  }
  return null;
}

async function writeCachedMp4Blob(key: string, blob: Blob): Promise<void> {
  if (blob.size < 64) return;
  saveSessionMp4Blob(key, blob);
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open(MP4_CACHE_NAME);
      await cache.put(
        key,
        new Response(blob, {
          headers: {
            'Content-Type': blob.type || 'video/mp4',
            'Cache-Control': 'public, max-age=604800',
            'X-Complete-Size': String(blob.size),
          },
        })
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function readResponseWithProgress(
  res: Response,
  onBytes: (received: number) => void
): Promise<Uint8Array> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const arr = new Uint8Array(await res.arrayBuffer());
    onBytes(arr.byteLength);
    return arr;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      parts.push(value);
      received += value.byteLength;
      onBytes(received);
    }
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

async function fetchMp4ChunkWithRetry(
  url: string,
  start: number,
  end: number,
  signal: AbortSignal,
  onAttemptBytes: (bytesInChunk: number) => void,
  maxRetries = 2
): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    onAttemptBytes(0);
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal,
      });
      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status}`);
      }
      return await readResponseWithProgress(res, onAttemptBytes);
    } catch (err) {
      onAttemptBytes(0);
      if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không thể tải phân đoạn video MP4.');
}

async function loadMp4BlobFast(
  resolvedUrl: string,
  signal: AbortSignal,
  onProgress: (percent: number, loadedBytes: number, totalBytes: number, speedBps: number) => void
): Promise<Blob> {
  const cacheKey = getMp4CacheKey(resolvedUrl);
  const cachedBlob = await readCachedMp4Blob(cacheKey);
  if (cachedBlob) {
    onProgress(100, cachedBlob.size, cachedBlob.size, 0);
    return cachedBlob;
  }

  const startedAt = performance.now();
  const calcSpeed = (bytes: number) => {
    const elapsedSec = Math.max(0.12, (performance.now() - startedAt) / 1000);
    return bytes / elapsedSec;
  };

  const firstRes = await fetch(resolvedUrl, {
    headers: { Range: `bytes=0-${INITIAL_MP4_CHUNK_SIZE - 1}` },
    signal,
  });

  if (!firstRes.ok && firstRes.status !== 206) {
    throw new Error(`Không thể tải video MP4 (HTTP ${firstRes.status}).`);
  }

  const mimeType = firstRes.headers.get('content-type') || 'video/mp4';
  const serverMaxChunk = Number(firstRes.headers.get('x-max-chunk-bytes') || 0);
  const effectiveChunkSize =
    Number.isFinite(serverMaxChunk) && serverMaxChunk >= 1024 * 1024
      ? Math.min(serverMaxChunk, MAX_MP4_CHUNK_SIZE)
      : INITIAL_MP4_CHUNK_SIZE;

  if (firstRes.status === 200) {
    const total = Number(firstRes.headers.get('content-length') || 0);
    const merged = await readResponseWithProgress(firstRes, (received) => {
      const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
      onProgress(pct, received, total, calcSpeed(received));
    });
    const blob = new Blob([merged.buffer as ArrayBuffer], { type: mimeType });
    void writeCachedMp4Blob(cacheKey, blob);
    return blob;
  }

  const contentRange = firstRes.headers.get('content-range') || '';
  const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  const approxTotal = match && match[3] !== '*' ? Number(match[3]) : 0;

  const firstBuf = await readResponseWithProgress(firstRes, (received) => {
    const pct = approxTotal > 0 ? Math.min(99, Math.round((received / approxTotal) * 100)) : 20;
    onProgress(pct, received, approxTotal, calcSpeed(received));
  });

  if (!match) {
    const blob = new Blob([firstBuf.buffer as ArrayBuffer], { type: mimeType });
    void writeCachedMp4Blob(cacheKey, blob);
    return blob;
  }

  if (match[3] === '*') {
    if (firstBuf.byteLength < INITIAL_MP4_CHUNK_SIZE) {
      const blob = new Blob([firstBuf.buffer as ArrayBuffer], { type: mimeType });
      void writeCachedMp4Blob(cacheKey, blob);
      return blob;
    }
    const parts: Uint8Array[] = [firstBuf];
    let totalLoaded = firstBuf.byteLength;
    let cursor = Number(match[2]) + 1;
    while (true) {
      const nextChunk = await fetchMp4ChunkWithRetry(
        resolvedUrl,
        cursor,
        cursor + effectiveChunkSize - 1,
        signal,
        (inChunk) => onProgress(60, totalLoaded + inChunk, 0, calcSpeed(totalLoaded + inChunk))
      );
      if (nextChunk.byteLength === 0) break;
      parts.push(nextChunk);
      totalLoaded += nextChunk.byteLength;
      if (nextChunk.byteLength < effectiveChunkSize) break;
      cursor += nextChunk.byteLength;
    }
    const blob = new Blob(
      parts.map((p) => p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer),
      { type: mimeType }
    );
    void writeCachedMp4Blob(cacheKey, blob);
    return blob;
  }

  const endByte = Number(match[2]);
  const totalBytes = Number(match[3]);
  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || endByte + 1 >= totalBytes) {
    const blob = new Blob([firstBuf.buffer as ArrayBuffer], { type: mimeType });
    void writeCachedMp4Blob(cacheKey, blob);
    return blob;
  }

  const fullBytes = new Uint8Array(totalBytes);
  fullBytes.set(firstBuf, 0);

  const remainingRanges: Array<{ start: number; end: number }> = [];
  let cursor = firstBuf.byteLength;
  while (cursor < totalBytes) {
    const end = Math.min(totalBytes - 1, cursor + effectiveChunkSize - 1);
    remainingRanges.push({ start: cursor, end });
    cursor = end + 1;
  }

  const chunkLoaded = new Int32Array(remainingRanges.length);
  const reportMergedProgress = () => {
    let sum = firstBuf.byteLength;
    for (let i = 0; i < chunkLoaded.length; i++) sum += chunkLoaded[i];
    const pct = Math.min(99, Math.round((sum / totalBytes) * 100));
    onProgress(pct, sum, totalBytes, calcSpeed(sum));
  };
  reportMergedProgress();

  let nextRangeIdx = 0;
  const maxWorkers = isMobileTurntableDevice() ? 1 : MAX_PARALLEL_MP4_CHUNKS;
  const workerCount = Math.min(maxWorkers, remainingRanges.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextRangeIdx < remainingRanges.length) {
        const idx = nextRangeIdx++;
        const { start, end } = remainingRanges[idx];
        const chunk = await fetchMp4ChunkWithRetry(resolvedUrl, start, end, signal, (bytesInChunk) => {
          chunkLoaded[idx] = bytesInChunk;
          reportMergedProgress();
        });
        fullBytes.set(chunk, start);
        chunkLoaded[idx] = chunk.byteLength;
        reportMergedProgress();
      }
    })
  );

  const blob = new Blob([fullBytes.buffer], { type: mimeType });
  onProgress(100, totalBytes, totalBytes, calcSpeed(totalBytes));
  void writeCachedMp4Blob(cacheKey, blob);
  return blob;
}

function sampleBorderPalette(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { bgR: number; bgG: number; bgB: number; spread: number } {
  const samples: Array<[number, number, number]> = [];
  const stepX = Math.max(4, Math.floor(width / 24));
  const stepY = Math.max(4, Math.floor(height / 16));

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

    // Stage 2: Lower-zone floor shadow cleanup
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

    // Stage 3: Connected-component filter (erases floating QR / corner watermarks / stray specks)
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

    // Stage 4: Anti-aliased silhouette edge + despill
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
  baseScale = 1,
  offsetX = 0,
  offsetY = 0,
  vintageWear = 0,
  scratchLevel = 0,
  onZoomChange,
  activePreset,
  lightingSettings,
  usePresetDefaults,
  title,
  transparentBackground = false,
  isGuidedTourActive = false,
}) => {
  const safeBaseScale = Number.isFinite(baseScale)
    ? Math.min(2.5, Math.max(0.3, baseScale))
    : 1;
  const safeOffsetX = Number.isFinite(offsetX) ? Math.max(-0.35, Math.min(0.35, offsetX)) : 0;
  const safeOffsetY = Number.isFinite(offsetY) ? Math.max(-0.35, Math.min(0.35, offsetY)) : 0;
  const safeVintageWear = Number.isFinite(vintageWear)
    ? Math.max(0, Math.min(100, Math.round(vintageWear)))
    : 0;
  const safeScratchLevel = Number.isFinite(scratchLevel)
    ? Math.max(0, Math.min(100, Math.round(scratchLevel)))
    : 0;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const framesRef = useRef<HTMLCanvasElement[]>([]);
  const progressRef = useRef<number>(1);
  const autoDirRef = useRef<1 | -1>(-1);
  const velocityRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const lastPointerXRef = useRef<number>(0);
  const autoRotateRef = useRef<boolean>(autoRotate);
  autoRotateRef.current = autoRotate;
  const guidedTourRef = useRef<boolean>(isGuidedTourActive);
  guidedTourRef.current = isGuidedTourActive;
  const zoomRef = useRef<number>(zoomLevel);
  zoomRef.current = zoomLevel;
  const baseScaleRef = useRef<number>(safeBaseScale);
  baseScaleRef.current = safeBaseScale;
  const offsetXRef = useRef<number>(safeOffsetX);
  offsetXRef.current = safeOffsetX;
  const offsetYRef = useRef<number>(safeOffsetY);
  offsetYRef.current = safeOffsetY;
  const vintageWearRef = useRef<number>(safeVintageWear);
  vintageWearRef.current = safeVintageWear;
  const scratchLevelRef = useRef<number>(safeScratchLevel);
  scratchLevelRef.current = safeScratchLevel;

  const [loadingState, setLoadingState] = useState<{
    percent: number;
    loadedBytes?: number;
    totalBytes?: number;
    speedBps?: number;
  } | null>({ percent: 2 });
  const [fallbackVideoMode, setFallbackVideoMode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const [fallbackDuration, setFallbackDuration] = useState(0);

  const resolvedUrl = resolveDriveMediaUrl(videoUrl, 'video');
  const fallbackDriveUrl = resolveDriveMediaFallbackUrl(videoUrl, 'video');
  const [activeFallbackSrc, setActiveFallbackSrc] = useState(() =>
    appendFirstFrameFragment(resolvedUrl)
  );
  const [fallbackPlayBlocked, setFallbackPlayBlocked] = useState(false);
  const fallbackPlayBlockedRef = useRef(false);
  fallbackPlayBlockedRef.current = fallbackPlayBlocked;
  const lastManualSeekAtRef = useRef(0);
  const computedLight = computeViewerLighting(activePreset, lightingSettings, usePresetDefaults);

  useEffect(() => {
    setActiveFallbackSrc(appendFirstFrameFragment(resolvedUrl));
    setFallbackPlayBlocked(false);
    setFallbackDuration(0);
  }, [resolvedUrl]);

  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();
    let objectBlobUrl: string | null = null;
    const isLegacyIOS = detectLegacyIOS();

    const frameCacheKey = `${resolvedUrl}|${chromaRemove ? 1 : 0}|${cropMargin || 0}`;
    const cachedFrames = sessionExtractedFramesCache.get(frameCacheKey);
    if (cachedFrames && cachedFrames.length > 0) {
      framesRef.current = cachedFrames;
      setLoadingState(null);
      setFallbackVideoMode(false);
      setErrorMsg(null);
      progressRef.current = 1;
      autoDirRef.current = -1;
      velocityRef.current = 0;
      return;
    }

    framesRef.current = [];
    setBackgroundPrefetchPaused('viewer-mp4', true);
    setLoadingState({ percent: 3 });
    setFallbackVideoMode(false);
    setErrorMsg(null);
    const useLegacyNativeVideo = isLegacyIOS && !chromaRemove;
    progressRef.current = useLegacyNativeVideo ? 0 : 1;
    autoDirRef.current = useLegacyNativeVideo ? 1 : -1;
    velocityRef.current = 0;

    // On legacy/low-RAM iOS (<=15, e.g. iPhone 7), blob: MP4 decoding & 20-frame extraction can stall or OOM.
    // Stream directly with native HTTP Range <video> when chroma-keying isn't required.
    if (useLegacyNativeVideo) {
      setLoadingState({ percent: 35 });
      setFallbackVideoMode(true);
      setBackgroundPrefetchPaused('viewer-mp4', false);
      return;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', 'true');
    video.setAttribute('webkit-playsinline', 'true');
    video.preload = 'auto';
    video.style.position = 'fixed';
    video.style.left = '-10px';
    video.style.top = '-10px';
    video.style.width = '2px';
    video.style.height = '2px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';
    video.style.zIndex = '-1';
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(video);
    }

    const waitForSeek = (targetTime: number): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        if (Math.abs(video.currentTime - targetTime) < 0.015 && video.readyState >= 2) {
          resolve(true);
          return;
        }
        let done = false;
        const finish = (seekedOk: boolean) => {
          if (done) return;
          done = true;
          video.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
          resolve(seekedOk);
        };
        const onSeeked = () => finish(true);
        const timer = window.setTimeout(() => finish(false), isLegacyIOS ? 1200 : 450);
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = targetTime;
        } catch {
          finish(false);
        }
      });

    const waitForVideoReady = (src: string, useCors: boolean, timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        let done = false;
        const cleanup = () => {
          video.removeEventListener('loadeddata', onLoaded);
          video.removeEventListener('canplay', onLoaded);
          video.removeEventListener('error', onErr);
          clearTimeout(timer);
        };
        const onLoaded = () => {
          if (done) return;
          done = true;
          cleanup();
          resolve();
        };
        const onErr = () => {
          if (done) return;
          done = true;
          cleanup();
          reject(new Error('Không thể nạp video MP4 vào bộ giải mã.'));
        };
        const timer = window.setTimeout(() => {
          if (done) return;
          done = true;
          cleanup();
          reject(new Error('Quá thời gian nạp dữ liệu khung hình MP4.'));
        }, timeoutMs);

        if (useCors) {
          video.crossOrigin = 'anonymous';
        } else {
          video.removeAttribute('crossorigin');
        }
        video.addEventListener('loadeddata', onLoaded);
        video.addEventListener('canplay', onLoaded);
        video.addEventListener('error', onErr);
        video.src = src;
        try {
          video.load();
        } catch {
          // ignore load error, error listener or timeout handles it
        }
        if (video.readyState >= 2) {
          onLoaded();
        }
      });

    const extractFrames = async () => {
      try {
        let sourceLoaded = false;

        // Step 1: On modern browsers, download MP4 fast into RAM Blob (0-55%).
        // Skip blob: video decoding on legacy iOS (<=13) where AVPlayer stalls on blob: URLs.
        if (!isLegacyIOS) {
          try {
            const blob = await loadMp4BlobFast(
              resolvedUrl,
              abortController.signal,
              (dlPct, loadedBytes, totalBytes, speedBps) => {
                if (!cancelled) {
                  setLoadingState({
                    percent: Math.max(4, Math.min(55, Math.round(dlPct * 0.55))),
                    loadedBytes,
                    totalBytes,
                    speedBps,
                  });
                }
              }
            );
            if (cancelled) return;
            objectBlobUrl = URL.createObjectURL(blob);
            await waitForVideoReady(objectBlobUrl, false, 6000);
            sourceLoaded = true;
          } catch (blobErr) {
            if (cancelled || (blobErr as Error)?.name === 'AbortError') return;
            if (objectBlobUrl) {
              URL.revokeObjectURL(objectBlobUrl);
              objectBlobUrl = null;
            }
          }
        }

        // Fallback to direct HTTP Range stream if blob: decode failed or on legacy iOS
        if (!sourceLoaded) {
          const isSameOrigin =
            resolvedUrl.startsWith('/') || resolvedUrl.startsWith(window.location.origin);
          if (!cancelled) {
            setLoadingState({ percent: 55 });
          }
          await waitForVideoReady(resolvedUrl, !isSameOrigin, isLegacyIOS ? 7000 : 12000);
        }

        if (cancelled) return;

        // Prime hardware decoder briefly on iOS WebKit so subsequent seeks decode crisp frames
        try {
          const playPromise = video.play();
          if (playPromise && typeof playPromise.then === 'function') {
            await playPromise.then(() => {
              video.pause();
            }).catch(() => undefined);
          }
        } catch {
          // ignore autoplay rejection during silent background prime
        }

        if (cancelled) return;

        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 6;
        const vw = video.videoWidth || 960;
        const vh = video.videoHeight || 540;
        const safeCrop = Math.max(0, Math.min(0.25, cropMargin || 0));
        const sx = Math.round(vw * safeCrop);
        const sy = Math.round(vh * safeCrop);
        const sw = Math.max(16, Math.round(vw * (1 - safeCrop * 2)));
        const sh = Math.max(16, Math.round(vh * (1 - safeCrop * 2)));

        const isCompactMobile = isMobileTurntableDevice() || window.innerWidth < 768;
        const maxDim = isLegacyIOS ? 360 : isCompactMobile ? 480 : 800;
        const scale = Math.min(1, maxDim / Math.max(sw, sh));
        const outW = Math.max(64, Math.round(sw * scale));
        const outH = Math.max(64, Math.round(sh * scale));

        const targetMaxFrames = isLegacyIOS ? 12 : isCompactMobile ? 20 : TARGET_FRAME_COUNT;
        const frameCount = Math.min(
          targetMaxFrames,
          Math.max(
            isLegacyIOS ? 10 : isCompactMobile ? 16 : 24,
            Math.round(duration * (isLegacyIOS ? 3 : isCompactMobile ? 5 : 7))
          )
        );
        const extracted: HTMLCanvasElement[] = [];
        let allowChroma = chromaRemove;
        let consecutiveSeekTimeouts = 0;

        // Step 2: Frame extraction (55-100%)
        for (let i = 0; i < frameCount; i++) {
          if (cancelled) return;
          const t = Math.min(duration - 0.04, (i / frameCount) * duration);
          const seekedOk = await waitForSeek(Math.max(0, t));
          if (cancelled) return;

          if (!seekedOk && i > 0) {
            consecutiveSeekTimeouts += 1;
            if (consecutiveSeekTimeouts >= 3) {
              throw new Error('Trình duyệt không hỗ trợ tua từng khung hình MP4.');
            }
          } else {
            consecutiveSeekTimeouts = 0;
          }

          const frameCanvas = document.createElement('canvas');
          frameCanvas.width = outW;
          frameCanvas.height = outH;
          const fCtx = frameCanvas.getContext('2d');
          if (fCtx) {
            fCtx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
            if (allowChroma) {
              const ok = processChromaFrame(fCtx, outW, outH);
              if (!ok) {
                // Canvas tainted by CORS or failed pixel access; fall back to direct <video> playback
                throw new Error('Chroma canvas access unavailable');
              }
            }
          }
          extracted.push(frameCanvas);
          // Show Frame 0 immediately so visitor sees the artifact while remaining frames finish
          if (i === 0) {
            framesRef.current = [frameCanvas];
          }
          setLoadingState({
            percent: Math.min(99, 55 + Math.round(((i + 1) / frameCount) * 45)),
          });
        }

        if (!cancelled) {
          framesRef.current = extracted;
          saveSessionExtractedFrames(frameCacheKey, extracted);
          setLoadingState(null);
        }
      } catch {
        if (!cancelled) {
          framesRef.current = [];
          setLoadingState({ percent: 65 });
          setFallbackVideoMode(true);
        }
      } finally {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // ignore cleanup
        }
        if (video.parentNode) {
          video.parentNode.removeChild(video);
        }
        if (objectBlobUrl) {
          URL.revokeObjectURL(objectBlobUrl);
          objectBlobUrl = null;
        }
        setBackgroundPrefetchPaused('viewer-mp4', false);
      }
    };

    void extractFrames();

    return () => {
      cancelled = true;
      setBackgroundPrefetchPaused('viewer-mp4', false);
      abortController.abort();
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup
      }
      if (video.parentNode) {
        video.parentNode.removeChild(video);
      }
      if (objectBlobUrl) {
        URL.revokeObjectURL(objectBlobUrl);
      }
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
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && canvas.parentElement
        ? new ResizeObserver(() => resize())
        : null;
    if (resizeObserver && canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }
    window.addEventListener('resize', resize);

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const frames = framesRef.current;
      // Hold at frame 0 until all frames finish extracting so first rotation is seamless
      if (frames.length > 1 && !isDraggingRef.current) {
        if (Math.abs(velocityRef.current) > 0.0005) {
          progressRef.current = (progressRef.current + velocityRef.current * dt + 10) % 1;
          velocityRef.current *= Math.pow(0.06, dt);
        } else if (autoRotateRef.current) {
          const speed = guidedTourRef.current ? 0.115 : 0.11;
          let next = progressRef.current + autoDirRef.current * dt * speed;
          if (next >= 1) {
            next = 1;
            autoDirRef.current = -1;
          } else if (next <= 0) {
            next = 0;
            autoDirRef.current = 1;
          }
          progressRef.current = next;
        }
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);

      if (frames.length > 0) {
        const idx =
          frames.length === 1
            ? 0
            : Math.min(
                frames.length - 1,
                Math.max(0, Math.round(progressRef.current * (frames.length - 1)))
              );
        const frame = frames[idx] || frames[0];
        const cssH = ch / dpr;
        const topSafe = Math.min(88, Math.max(24, Math.round(cssH * 0.14))) * dpr;
        const bottomSafe = Math.min(108, Math.max(28, Math.round(cssH * 0.16))) * dpr;
        const availW = cw * 0.9;
        const availH = Math.max(120, ch - topSafe - bottomSafe);
        const fitScale = Math.min(availW / frame.width, availH / frame.height);
        const drawW = frame.width * fitScale * zoomRef.current * baseScaleRef.current;
        const drawH = frame.height * fitScale * zoomRef.current * baseScaleRef.current;
        const baseDrawX = (cw - drawW) / 2;
        const baseDrawY = topSafe + (availH - drawH) / 2;
        const drawX = baseDrawX + offsetXRef.current * cw;
        const drawY = baseDrawY + offsetYRef.current * ch;

        // Keep rotating pedestal shadow anchored beneath the model base so positive Y lowers the device onto the pedestal
        const shadowCenterX = cw / 2 + offsetXRef.current * cw;
        const shadowW = drawW * 0.64;
        const shadowH = Math.max(18 * dpr, drawH * 0.11);
        const shadowY = Math.min(ch - bottomSafe * 0.55, baseDrawY + drawH * 0.9);
        const grad = ctx.createRadialGradient(
          shadowCenterX,
          shadowY,
          shadowW * 0.08,
          shadowCenterX,
          shadowY,
          shadowW * 0.55
        );
        grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
        grad.addColorStop(0.55, 'rgba(212, 175, 55, 0.14)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(shadowCenterX, shadowY, shadowW * 0.55, shadowH, 0, 0, Math.PI * 2);
        ctx.fill();

        if (chromaRemove) {
          ctx.strokeStyle = 'rgba(212, 175, 55, 0.24)';
          ctx.lineWidth = 1.5 * dpr;
          ctx.beginPath();
          ctx.ellipse(shadowCenterX, shadowY, shadowW * 0.42, shadowH * 0.62, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (!chromaRemove) {
          const r = 16 * dpr;
          drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, r);
          ctx.clip();
        }
        ctx.drawImage(frame, drawX, drawY, drawW, drawH);
        const scratchPct = scratchLevelRef.current;
        if (scratchPct > 0) {
          const overlay = getVintageScratchOverlayCanvas();
          if (overlay) {
            ctx.globalAlpha = Math.min(0.92, (scratchPct / 100) * 0.88);
            ctx.globalCompositeOperation = chromaRemove ? 'source-atop' : 'source-over';
            ctx.drawImage(overlay, drawX, drawY, drawW, drawH);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1;
          }
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [fallbackVideoMode, chromaRemove]);

  useEffect(() => {
    if (!fallbackVideoMode) return;
    const safetyClear = window.setTimeout(() => {
      setLoadingState(null);
    }, 6000);
    return () => window.clearTimeout(safetyClear);
  }, [fallbackVideoMode, activeFallbackSrc]);

  useEffect(() => {
    if (!fallbackVideoMode || !fallbackVideoRef.current || fallbackDuration <= 0) return;
    const vid = fallbackVideoRef.current;
    let rafId = 0;
    let last = performance.now();
    let lastReverseSeekAt = 0;

    const tryPlayForward = () => {
      if (!vid.paused || fallbackPlayBlockedRef.current) return;
      const p = vid.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          setFallbackPlayBlocked(false);
        }).catch(() => {
          setFallbackPlayBlocked(true);
        });
      }
    };

    if (autoRotateRef.current && autoDirRef.current === 1 && !isDraggingRef.current) {
      tryPlayForward();
    }

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      if (!isDraggingRef.current && autoRotateRef.current && fallbackVideoRef.current) {
        const video = fallbackVideoRef.current;
        const speed = guidedTourRef.current ? 0.115 : 0.11;

        if (autoDirRef.current === 1) {
          if (video.paused && !fallbackPlayBlockedRef.current) {
            tryPlayForward();
          }
          if (fallbackPlayBlockedRef.current) {
            // Autoplay blocked (e.g. Low Power Mode): gently step forward at ~11fps
            if (!video.seeking && now - lastReverseSeekAt >= 90) {
              lastReverseSeekAt = now;
              const next = progressRef.current + 0.09 * speed;
              if (next >= 0.99) {
                progressRef.current = 1;
                autoDirRef.current = -1;
              } else {
                progressRef.current = next;
                video.currentTime = Math.min(fallbackDuration - 0.04, next * fallbackDuration);
              }
            }
          } else {
            progressRef.current = Math.min(1, Math.max(0, video.currentTime / fallbackDuration));
            if (video.ended || video.currentTime >= fallbackDuration - 0.08) {
              video.pause();
              progressRef.current = 1;
              autoDirRef.current = -1;
              lastReverseSeekAt = now;
            }
          }
        } else {
          // Reverse sweep: pause native playback & throttle seeks so iOS 12 AVPlayer never stalls
          if (!video.paused) {
            video.pause();
          }
          if (!video.seeking && now - lastReverseSeekAt >= 90) {
            const stepSec = Math.min(0.25, (now - lastReverseSeekAt) / 1000);
            lastReverseSeekAt = now;
            const next = progressRef.current - stepSec * speed;
            if (next <= 0.02) {
              progressRef.current = 0;
              autoDirRef.current = 1;
              video.currentTime = 0;
              tryPlayForward();
            } else {
              progressRef.current = next;
              video.currentTime = Math.max(0, next * fallbackDuration);
            }
          }
        }
      } else if (!autoRotateRef.current && !isDraggingRef.current && !vid.paused) {
        vid.pause();
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      try {
        vid.pause();
      } catch {
        // ignore
      }
    };
  }, [fallbackVideoMode, fallbackDuration, autoRotate]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    lastPointerXRef.current = e.clientX;
    velocityRef.current = 0;
    if (fallbackVideoMode && fallbackVideoRef.current) {
      if (fallbackPlayBlockedRef.current) {
        const p = fallbackVideoRef.current.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            setFallbackPlayBlocked(false);
            if (autoDirRef.current === -1) fallbackVideoRef.current?.pause();
          }).catch(() => undefined);
        }
      } else {
        fallbackVideoRef.current.pause();
      }
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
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
      const now = performance.now();
      const vid = fallbackVideoRef.current;
      if (!vid.seeking && now - lastManualSeekAtRef.current >= 40) {
        lastManualSeekAtRef.current = now;
        vid.currentTime = Math.min(
          Math.max(0, fallbackDuration - 0.04),
          progressRef.current * fallbackDuration
        );
      }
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
  const wearT = safeVintageWear / 100;
  const vintageFilterSuffix =
    wearT > 0
      ? ` sepia(${(wearT * 0.42).toFixed(2)}) saturate(${(1 - wearT * 0.28).toFixed(2)})`
      : '';

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className="relative h-full w-full cursor-grab active:cursor-grabbing overflow-hidden touch-none select-none"
      style={
        transparentBackground
          ? undefined
          : {
              background: `radial-gradient(circle at 50% 44%, #261d15 0%, ${bgColorHex} 72%, #080605 100%)`,
            }
      }
      aria-label={`Trình xoay 360 độ cho ${title}`}
    >
      {!transparentBackground && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[55%] opacity-55"
          style={{
            background:
              'radial-gradient(ellipse 46% 70% at 50% 0%, rgba(255, 224, 166, 0.16) 0%, transparent 75%)',
          }}
        />
      )}

      {!fallbackVideoMode ? (
        <canvas
          ref={canvasRef}
          className="h-full w-full block"
          style={{
            filter: `brightness(${exposureFilter}) contrast(${(
              1.06 + wearT * 0.08
            ).toFixed(2)}) saturate(1.04)${vintageFilterSuffix}`,
          }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center px-4 pb-16 pt-16">
          <div
            className="relative flex min-h-[160px] min-w-[240px] items-center justify-center overflow-hidden rounded-2xl border border-amber-500/30 bg-black shadow-2xl transition-transform duration-150"
            style={{
              transform: `translate(${Math.round(safeOffsetX * 100)}%, ${Math.round(
                safeOffsetY * 100
              )}%) scale(${zoomLevel * safeBaseScale})`,
            }}
          >
            <video
              ref={(el) => {
                fallbackVideoRef.current = el;
                if (el) {
                  el.muted = true;
                  el.defaultMuted = true;
                  el.playsInline = true;
                  el.setAttribute('muted', '');
                  el.setAttribute('playsinline', 'true');
                  el.setAttribute('webkit-playsinline', 'true');
                }
              }}
              src={activeFallbackSrc}
              autoPlay
              muted
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                setFallbackDuration(e.currentTarget.duration || 0);
                setLoadingState(null);
              }}
              onLoadedData={() => {
                setLoadingState(null);
                setErrorMsg(null);
              }}
              onCanPlay={() => {
                setLoadingState(null);
              }}
              onPlaying={() => {
                setLoadingState(null);
                setErrorMsg(null);
              }}
              onError={() => {
                const plainCurrent = stripUrlFragment(activeFallbackSrc);
                if (activeFallbackSrc !== plainCurrent) {
                  setActiveFallbackSrc(plainCurrent);
                  return;
                }
                if (fallbackDriveUrl && plainCurrent !== fallbackDriveUrl) {
                  setActiveFallbackSrc(fallbackDriveUrl);
                  return;
                }
                setLoadingState(null);
                setErrorMsg(
                  'Không thể tải video xoay 360°. Vui lòng kiểm tra quyền chia sẻ Google Drive hoặc định dạng .MP4.'
                );
              }}
              className="max-h-[62vh] max-w-full min-h-[140px] min-w-[220px] object-contain pointer-events-none"
              style={{
                filter: `brightness(${exposureFilter})${vintageFilterSuffix}`,
              }}
            />
            {safeScratchLevel > 0 && (() => {
              const overlayUrl = getVintageScratchOverlayDataUrl();
              if (!overlayUrl) return null;
              return (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundImage: `url(${overlayUrl})`,
                    backgroundSize: '360px 360px',
                    opacity: Math.min(0.92, (safeScratchLevel / 100) * 0.88),
                  }}
                />
              );
            })()}
            {fallbackPlayBlocked && (
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  const vid = fallbackVideoRef.current;
                  if (vid) {
                    void vid.play().then(() => setFallbackPlayBlocked(false)).catch(() => undefined);
                  }
                }}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-400/50 bg-black/80 px-3.5 py-1.5 text-[11px] font-medium text-amber-200 shadow-lg"
              >
                Chạm để phát xoay 360°
              </button>
            )}
          </div>
        </div>
      )}

      {loadingState !== null && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-amber-500/35 bg-[#171310]/95 px-5 py-3 text-center shadow-2xl whitespace-nowrap">
          <p className="text-xs font-medium text-amber-200">
            Bạn đợi tí, thiết bị đang phục dựng…{' '}
            <span className="font-tabular">{loadingState.percent}%</span>
            {loadingState.totalBytes && loadingState.totalBytes > 0 && loadingState.loadedBytes ? (
              <span className="ml-2 font-tabular text-stone-400">
                ({formatBytes(loadingState.loadedBytes)} / {formatBytes(loadingState.totalBytes)}
                {loadingState.speedBps && loadingState.speedBps > 0
                  ? ` · ${formatBytes(loadingState.speedBps)}/s`
                  : ''}
                )
              </span>
            ) : null}
          </p>
          <div className="mx-auto mt-2 h-1.5 w-60 overflow-hidden rounded-full bg-stone-800">
            <div
              className="museum-gold-sheen h-full transition-all duration-150"
              style={{ width: `${loadingState.percent}%` }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="absolute left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-red-500/40 bg-red-950/90 px-5 py-2.5 text-xs text-red-100">
          {errorMsg}
        </div>
      )}
    </div>
  );
};
