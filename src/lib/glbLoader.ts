import { resolveDriveMediaFallbackUrl, resolveDriveMediaUrl } from './driveService';

const INITIAL_GLB_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB safe initial probe for Vercel (4.5 MB cap) & Node
const MAX_GLB_CHUNK_SIZE = 24 * 1024 * 1024;
const GLB_CACHE_NAME = 'htv-museum-glb-v1';
const MP4_CACHE_NAME = 'htv-museum-mp4-v1';
export const IMAGE_CACHE_NAME = 'htv-museum-img-v1';
const sessionGlbCache = new Map<string, ArrayBuffer>();

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Zalo|FBAN|FBAV|Line/i.test(ua)) return true;
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function normalizeGlbFetchUrl(rawUrl: string): string {
  return resolveDriveMediaUrl(rawUrl, 'glb');
}

function isLikely3DAsset(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 64) return false;
  const head = new Uint8Array(buf, 0, 12);
  // Reject HTML error pages ('<')
  if (head[0] === 0x3c) return false;
  // For binary GLB ('glTF' = 0x67 0x6c 0x54 0x46), verify declared byte length fits inside buffer
  if (head[0] === 0x67 && head[1] === 0x6c && head[2] === 0x54 && head[3] === 0x46) {
    const view = new DataView(buf, 0, 12);
    const declaredLength = view.getUint32(8, true);
    if (declaredLength < 20 || declaredLength > buf.byteLength) {
      return false;
    }
  }
  return true;
}

function getGlbCacheKey(url: string): string {
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

function saveSessionCache(key: string, buf: ArrayBuffer) {
  // On mobile, never duplicate multi-MB GLB ArrayBuffers in JS heap RAM;
  // read directly from persistent CacheStorage disk cache instead.
  if (isMobileBrowser()) {
    return;
  }
  const maxEntries = 10;
  while (sessionGlbCache.size >= maxEntries) {
    const oldest = sessionGlbCache.keys().next().value;
    if (oldest) sessionGlbCache.delete(oldest);
    else break;
  }
  sessionGlbCache.set(key, buf);
}

async function readCachedGlb(key: string): Promise<ArrayBuffer | null> {
  const memHit = sessionGlbCache.get(key);
  if (memHit && isLikely3DAsset(memHit)) {
    return memHit.slice(0);
  }
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open(GLB_CACHE_NAME);
      const match = await cache.match(key);
      if (match) {
        const ab = await match.arrayBuffer();
        if (isLikely3DAsset(ab)) {
          if (isMobileBrowser()) {
            // Avoid doubling multi-MB ArrayBuffer in JS RAM on mobile (e.g. 2 GB iPhone 7)
            return ab;
          }
          saveSessionCache(key, ab);
          return ab.slice(0);
        }
        await cache.delete(key);
      }
    }
  } catch {
    // CacheStorage may be blocked in private browsing; ignore silently
  }
  return null;
}

async function writeCachedGlb(key: string, buf: ArrayBuffer): Promise<void> {
  if (!isLikely3DAsset(buf)) return;
  // On legacy/low-RAM iOS (<=15, e.g. iPhone 7 2 GB), skip caching oversized GLBs in CacheStorage
  // so putting a duplicate multi-MB Response doesn't spike RAM during active parsing.
  if (isLegacyIOSBrowser() && buf.byteLength > 12 * 1024 * 1024) return;
  saveSessionCache(key, buf);
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open(GLB_CACHE_NAME);
      await cache.put(
        key,
        new Response(buf, {
          headers: {
            'Content-Type': 'model/gltf-binary',
            'Cache-Control': 'public, max-age=604800',
          },
        })
      );
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function toExactArrayBuffer(view: Uint8Array): ArrayBuffer {
  if (
    view.buffer instanceof ArrayBuffer &&
    view.byteOffset === 0 &&
    view.byteLength === view.buffer.byteLength
  ) {
    return view.buffer;
  }
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const data = (await res.json()) as { error?: string };
      if (data?.error) return data.error;
    }
  } catch {
    // ignore parse failure
  }
  return `Lỗi tải mô hình 3D (HTTP ${res.status}).`;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

const RETRY_DELAYS_MS = [450, 1100, 2200];

async function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function readResponseBytesWithProgress(
  res: Response,
  onBytesReceived: (receivedInResponse: number) => void
): Promise<Uint8Array> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytesReceived(buf.byteLength);
    return buf;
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
      onBytesReceived(received);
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

async function fetchFirstRangeWithRetry(
  url: string,
  signal: AbortSignal,
  maxRetries = 3
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=0-${INITIAL_GLB_CHUNK_SIZE - 1}` },
        signal,
      });
      if (res.ok || res.status === 206) {
        return res;
      }
      const errMsg = await readErrorMessage(res);
      if (!isRetryableStatus(res.status) || attempt >= maxRetries) {
        throw new Error(errMsg);
      }
      lastErr = new Error(errMsg);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
      lastErr = err;
      if (attempt >= maxRetries) break;
    }
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    await waitWithAbort(delay, signal);
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không thể kết nối tải mô hình 3D.');
}

async function fetchChunkWithRetry(
  url: string,
  start: number,
  end: number,
  signal: AbortSignal,
  onAttemptBytes: (bytesInChunk: number) => void,
  maxRetries = 3
): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    onAttemptBytes(0);
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal,
      });
      if (!res.ok && res.status !== 206) {
        const msg = await readErrorMessage(res);
        if (!isRetryableStatus(res.status) || attempt >= maxRetries) {
          throw new Error(msg);
        }
        lastErr = new Error(msg);
      } else {
        return await readResponseBytesWithProgress(res, onAttemptBytes);
      }
    } catch (err) {
      onAttemptBytes(0);
      if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
      lastErr = err;
      if (attempt >= maxRetries) break;
    }
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    await waitWithAbort(delay, signal);
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không thể tải phân đoạn dữ liệu 3D.');
}

async function downloadGlbFromUrl(
  url: string,
  signal: AbortSignal,
  notify: (percent: number, loadedBytes: number, totalBytes: number, speedBps: number) => void
): Promise<ArrayBuffer> {
  const startedAt = performance.now();
  const calcSpeed = (bytes: number) => {
    const elapsedSec = Math.max(0.15, (performance.now() - startedAt) / 1000);
    return bytes / elapsedSec;
  };

  const firstRes = await fetchFirstRangeWithRetry(url, signal, 3);

  const serverMaxChunk = Number(firstRes.headers.get('x-max-chunk-bytes') || 0);
  const effectiveChunkSize =
    Number.isFinite(serverMaxChunk) && serverMaxChunk >= 1024 * 1024
      ? Math.min(serverMaxChunk, MAX_GLB_CHUNK_SIZE)
      : INITIAL_GLB_CHUNK_SIZE;

  if (firstRes.status === 200) {
    const total = Number(firstRes.headers.get('content-length') || 0);
    const merged = await readResponseBytesWithProgress(firstRes, (received) => {
      const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
      notify(pct, received, total, calcSpeed(received));
    });
    const ab = toExactArrayBuffer(merged);
    if (!isLikely3DAsset(ab)) {
      throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc không hợp lệ.');
    }
    notify(99, merged.byteLength, total || merged.byteLength, calcSpeed(merged.byteLength));
    return ab;
  }

  const contentRange = firstRes.headers.get('content-range') || '';
  const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  const approxTotal = match && match[3] !== '*' ? Number(match[3]) : 0;

  const firstBuf = await readResponseBytesWithProgress(firstRes, (received) => {
    const pct = approxTotal > 0 ? Math.min(99, Math.round((received / approxTotal) * 100)) : 15;
    notify(pct, received, approxTotal, calcSpeed(received));
  });

  if (!match) {
    const ab = toExactArrayBuffer(firstBuf);
    if (!isLikely3DAsset(ab)) {
      throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc không hợp lệ.');
    }
    notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
    return ab;
  }

  if (match[3] === '*') {
    if (firstBuf.byteLength < INITIAL_GLB_CHUNK_SIZE) {
      const ab = toExactArrayBuffer(firstBuf);
      if (!isLikely3DAsset(ab)) {
        throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc không hợp lệ.');
      }
      notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
      return ab;
    }
    const parts: Uint8Array[] = [firstBuf];
    let totalLoaded = firstBuf.byteLength;
    let cursor = Number(match[2]) + 1;
    while (true) {
      notify(50, totalLoaded, 0, calcSpeed(totalLoaded));
      const nextChunk = await fetchChunkWithRetry(
        url,
        cursor,
        cursor + effectiveChunkSize - 1,
        signal,
        (inChunk) => {
          notify(50, totalLoaded + inChunk, 0, calcSpeed(totalLoaded + inChunk));
        }
      );
      if (nextChunk.byteLength === 0) break;
      parts.push(nextChunk);
      totalLoaded += nextChunk.byteLength;
      if (nextChunk.byteLength < effectiveChunkSize) break;
      cursor += nextChunk.byteLength;
    }
    const merged = new Uint8Array(totalLoaded);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    if (!isLikely3DAsset(merged.buffer)) {
      throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc không hợp lệ.');
    }
    notify(99, totalLoaded, totalLoaded, calcSpeed(totalLoaded));
    return merged.buffer;
  }

  const startByte = Number(match[1]);
  const endByte = Number(match[2]);
  const totalBytes = Number(match[3]);

  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || endByte + 1 >= totalBytes) {
    const ab = toExactArrayBuffer(firstBuf);
    if (!isLikely3DAsset(ab)) {
      throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc không hợp lệ.');
    }
    notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
    return ab;
  }

  const fullBytes = new Uint8Array(totalBytes);
  fullBytes.set(firstBuf, startByte);
  let completedBytes = firstBuf.byteLength;
  notify(
    Math.min(99, Math.round((completedBytes / totalBytes) * 100)),
    completedBytes,
    totalBytes,
    calcSpeed(completedBytes)
  );

  const ranges: Array<{ start: number; end: number }> = [];
  for (let cursor = endByte + 1; cursor < totalBytes; cursor += effectiveChunkSize) {
    ranges.push({
      start: cursor,
      end: Math.min(cursor + effectiveChunkSize - 1, totalBytes - 1),
    });
  }

  let nextIdx = 0;
  const maxConcurrent = isMobileBrowser() ? 1 : 4;
  const workerCount = Math.min(maxConcurrent, ranges.length);
  const workerInFlight = new Array<number>(workerCount).fill(0);

  const reportAggregateProgress = () => {
    let inFlightSum = 0;
    for (let i = 0; i < workerInFlight.length; i++) {
      inFlightSum += workerInFlight[i];
    }
    const currentTotal = Math.min(totalBytes, completedBytes + inFlightSum);
    notify(
      Math.min(99, Math.round((currentTotal / totalBytes) * 100)),
      currentTotal,
      totalBytes,
      calcSpeed(currentTotal)
    );
  };

  const workers = Array.from({ length: workerCount }, async (_unused, workerIdx) => {
    while (nextIdx < ranges.length) {
      const idx = nextIdx++;
      const { start, end } = ranges[idx];
      const chunk = await fetchChunkWithRetry(url, start, end, signal, (inChunk) => {
        workerInFlight[workerIdx] = inChunk;
        reportAggregateProgress();
      });
      if (signal.aborted) return;
      fullBytes.set(chunk, start);
      completedBytes += chunk.byteLength;
      workerInFlight[workerIdx] = 0;
      reportAggregateProgress();
    }
  });

  await Promise.all(workers);
  if (!isLikely3DAsset(fullBytes.buffer)) {
    throw new Error('Dữ liệu mô hình 3D tải về không đầy đủ hoặc bị hỏng.');
  }
  return fullBytes.buffer;
}

export async function loadGlbArrayBufferWithChunks(
  rawUrl: string,
  signal: AbortSignal,
  onProgress?: (percent: number, loadedBytes: number, totalBytes: number, speedBps: number) => void
): Promise<ArrayBuffer> {
  const url = normalizeGlbFetchUrl(rawUrl);
  const cacheKey = getGlbCacheKey(url);
  const notify = onProgress ?? (() => {});

  const cached = await readCachedGlb(cacheKey);
  if (cached) {
    notify(100, cached.byteLength, cached.byteLength, 0);
    return cached;
  }

  try {
    const ab = await downloadGlbFromUrl(url, signal, notify);
    void writeCachedGlb(cacheKey, ab);
    return ab;
  } catch (primaryErr) {
    if ((primaryErr as Error)?.name === 'AbortError' || signal.aborted) {
      throw primaryErr;
    }
    const fallbackUrl = resolveDriveMediaFallbackUrl(rawUrl, 'glb');
    if (fallbackUrl && fallbackUrl !== url) {
      const abFallback = await downloadGlbFromUrl(fallbackUrl, signal, notify);
      void writeCachedGlb(cacheKey, abFallback);
      return abFallback;
    }
    throw primaryErr;
  }
}

export interface TourPreloadItem {
  kind: 'glb' | 'image' | 'video';
  rawUrl: string;
  label: string;
}

export interface TourPreloadProgress {
  completedCount: number;
  totalCount: number;
  percent: number;
  currentLabel: string;
  failedCount: number;
}

async function preloadImageAsset(rawUrl: string, signal: AbortSignal): Promise<void> {
  const url = resolveDriveMediaUrl(rawUrl, 'image');
  if (!url) return;
  await new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let settled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const done = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      window.clearTimeout(timer);
      resolve();
    };
    const onAbort = () => {
      img.src = '';
      done();
    };
    const timer = window.setTimeout(done, 12000);
    signal.addEventListener('abort', onAbort, { once: true });
    img.onload = done;
    img.onerror = done;
    img.src = url;
  });
}

function isLegacyIOSBrowser(): boolean {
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

async function preloadVideoMetadata(rawUrl: string, signal: AbortSignal): Promise<void> {
  const url = resolveDriveMediaUrl(rawUrl, 'video');
  if (!url) return;
  if (isLegacyIOSBrowser()) {
    // Legacy/low-RAM iOS (<=15, e.g. iPhone 7) streams MP4 directly via HTTP Range; avoid bloating Safari RAM with blob cache
    return;
  }
  const cacheKey = getGlbCacheKey(url);
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open('htv-museum-mp4-v1');
      const hit = await cache.match(cacheKey);
      if (hit) {
        const expectedLen = Number(hit.headers.get('x-complete-size') || 0);
        const hitBuf = await hit.arrayBuffer();
        if (hitBuf.byteLength > 64 && (!expectedLen || hitBuf.byteLength >= expectedLen)) {
          return;
        }
        await cache.delete(cacheKey);
      }

      const firstRes = await fetch(url, {
        headers: { Range: `bytes=0-${INITIAL_GLB_CHUNK_SIZE - 1}` },
        signal,
      });
      if (firstRes.status === 200) {
        const blob = await firstRes.blob();
        if (blob.size > 64 && blob.size <= 45 * 1024 * 1024) {
          await cache.put(
            cacheKey,
            new Response(blob, {
              headers: {
                'Content-Type': firstRes.headers.get('content-type') || 'video/mp4',
                'Cache-Control': 'public, max-age=604800',
                'X-Complete-Size': String(blob.size),
              },
            })
          );
        }
        return;
      }

      if (firstRes.status === 206) {
        const mimeType = firstRes.headers.get('content-type') || 'video/mp4';
        const contentRange = firstRes.headers.get('content-range') || '';
        const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
        const totalBytes = match && match[3] !== '*' ? Number(match[3]) : 0;
        const firstBuf = new Uint8Array(await firstRes.arrayBuffer());

        if (totalBytes > 64 && totalBytes <= 45 * 1024 * 1024) {
          const fullBytes = new Uint8Array(totalBytes);
          const startByte = match ? Number(match[1]) : 0;
          fullBytes.set(firstBuf, startByte);
          let cursor = startByte + firstBuf.byteLength;
          const serverMaxChunk = Number(firstRes.headers.get('x-max-chunk-bytes') || 0);
          const chunkStep =
            Number.isFinite(serverMaxChunk) && serverMaxChunk >= 1024 * 1024
              ? Math.min(serverMaxChunk, MAX_GLB_CHUNK_SIZE)
              : INITIAL_GLB_CHUNK_SIZE;

          while (cursor < totalBytes) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const end = Math.min(totalBytes - 1, cursor + chunkStep - 1);
            const part = await fetchChunkWithRetry(url, cursor, end, signal, () => undefined);
            if (part.byteLength === 0) break;
            fullBytes.set(part, cursor);
            cursor += part.byteLength;
          }

          if (cursor >= totalBytes) {
            const completeBlob = new Blob([fullBytes.buffer], { type: mimeType });
            await cache.put(
              cacheKey,
              new Response(completeBlob, {
                headers: {
                  'Content-Type': mimeType,
                  'Cache-Control': 'public, max-age=604800',
                  'X-Complete-Size': String(totalBytes),
                },
              })
            );
            return;
          }
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
  }
}

export async function preloadMuseumTourAssets(
  items: TourPreloadItem[],
  signal: AbortSignal,
  onProgress?: (progress: TourPreloadProgress) => void
): Promise<{ totalCount: number; failedCount: number }> {
  // Deduplicate by kind + normalized rawUrl
  const seen = new Set<string>();
  const queue: TourPreloadItem[] = [];
  for (const item of items) {
    const trimmed = (item.rawUrl || '').trim();
    if (!trimmed) continue;
    const key = `${item.kind}:${trimmed}`;
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push({ ...item, rawUrl: trimmed });
  }

  // Prioritize GLB models first so progress reflects heavy downloads clearly
  const orderWeight: Record<TourPreloadItem['kind'], number> = {
    glb: 0,
    video: 1,
    image: 2,
  };
  queue.sort((a, b) => orderWeight[a.kind] - orderWeight[b.kind]);

  const totalCount = queue.length;
  if (totalCount === 0) {
    onProgress?.({
      completedCount: 0,
      totalCount: 0,
      percent: 100,
      currentLabel: 'Không gian tham quan đã sẵn sàng',
      failedCount: 0,
    });
    return { totalCount: 0, failedCount: 0 };
  }

  let completedCount = 0;
  let failedCount = 0;
  let nextIdx = 0;
  const activeFractions = new Map<number, number>();
  let currentLabel = queue[0].label;

  const emitProgress = (labelOverride?: string) => {
    if (labelOverride) currentLabel = labelOverride;
    let inFlightFrac = 0;
    for (const frac of activeFractions.values()) {
      inFlightFrac += frac;
    }
    const rawPct = Math.round(((completedCount + inFlightFrac) / totalCount) * 100);
    onProgress?.({
      completedCount,
      totalCount,
      percent: Math.min(99, Math.max(0, completedCount >= totalCount ? 100 : rawPct)),
      currentLabel,
      failedCount,
    });
  };

  emitProgress(queue[0].label);

  const concurrency = isMobileBrowser() ? 1 : 2;
  const workers = Array.from({ length: Math.min(concurrency, totalCount) }, async () => {
    while (nextIdx < queue.length) {
      if (signal.aborted) return;
      const idx = nextIdx++;
      const item = queue[idx];
      activeFractions.set(idx, 0);
      emitProgress(item.label);

      try {
        if (item.kind === 'glb') {
          await loadGlbArrayBufferWithChunks(item.rawUrl, signal, (pct) => {
            activeFractions.set(idx, Math.max(0, Math.min(0.99, pct / 100)));
            emitProgress(item.label);
          });
        } else if (item.kind === 'video') {
          await preloadVideoMetadata(item.rawUrl, signal);
        } else {
          await preloadImageAsset(item.rawUrl, signal);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || signal.aborted) {
          throw err;
        }
        failedCount += 1;
        console.warn(`Tour preload warning (${item.label}):`, err);
      } finally {
        activeFractions.delete(idx);
        completedCount += 1;
        emitProgress();
      }
    }
  });

  await Promise.all(workers);

  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  onProgress?.({
    completedCount: totalCount,
    totalCount,
    percent: 100,
    currentLabel: 'Đã hoàn tất chuẩn bị tất cả mô hình 3D & tư liệu!',
    failedCount,
  });

  return { totalCount, failedCount };
}

export async function isImageCachedOnDisk(rawUrl: string): Promise<boolean> {
  const url = resolveDriveMediaUrl(rawUrl, 'image');
  if (!url || typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const key = getGlbCacheKey(url);
    const cache = await window.caches.open(IMAGE_CACHE_NAME);
    const hit = await cache.match(key);
    return Boolean(hit);
  } catch {
    return false;
  }
}

export async function isGlbCachedOnDisk(rawUrl: string): Promise<boolean> {
  const url = normalizeGlbFetchUrl(rawUrl);
  if (!url || typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const key = getGlbCacheKey(url);
    const cache = await window.caches.open(GLB_CACHE_NAME);
    const hit = await cache.match(key);
    return Boolean(hit);
  } catch {
    return false;
  }
}

export async function isVideoCachedOnDisk(rawUrl: string): Promise<boolean> {
  const url = resolveDriveMediaUrl(rawUrl, 'video');
  if (!url || typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const key = getGlbCacheKey(url);
    const cache = await window.caches.open(MP4_CACHE_NAME);
    const hit = await cache.match(key);
    return Boolean(hit);
  } catch {
    return false;
  }
}

export async function prefetchImageToDiskOnly(
  rawUrl: string,
  signal: AbortSignal
): Promise<void> {
  const url = resolveDriveMediaUrl(rawUrl, 'image');
  if (!url || typeof window === 'undefined' || !('caches' in window)) return;
  const key = getGlbCacheKey(url);
  try {
    const cache = await window.caches.open(IMAGE_CACHE_NAME);
    if (await cache.match(key)) return;
    const res = await fetch(url, { signal, mode: 'cors', credentials: 'omit' });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('text/html')) {
        await cache.put(key, res);
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
    // Fallback to no-cors opaque warm-up for cross-origin images without CORS headers
    try {
      const cache = await window.caches.open(IMAGE_CACHE_NAME);
      const res = await fetch(url, { signal, mode: 'no-cors', credentials: 'omit' });
      if (res.type === 'opaque') {
        await cache.put(key, res);
      }
    } catch (innerErr) {
      if ((innerErr as Error)?.name === 'AbortError' || signal.aborted) throw innerErr;
    }
  }
}

export async function prefetchGlbToDiskOnly(
  rawUrl: string,
  signal: AbortSignal
): Promise<void> {
  const url = normalizeGlbFetchUrl(rawUrl);
  if (!url || typeof window === 'undefined' || !('caches' in window)) return;
  const key = getGlbCacheKey(url);
  const cache = await window.caches.open(GLB_CACHE_NAME);
  if (await cache.match(key)) return;

  try {
    const ab = await downloadGlbFromUrl(url, signal, () => undefined);
    if (isLikely3DAsset(ab)) {
      await cache.put(
        key,
        new Response(ab, {
          headers: {
            'Content-Type': 'model/gltf-binary',
            'Cache-Control': 'public, max-age=604800',
          },
        })
      );
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
    const fallbackUrl = resolveDriveMediaFallbackUrl(rawUrl, 'glb');
    if (fallbackUrl && fallbackUrl !== url) {
      const abFallback = await downloadGlbFromUrl(fallbackUrl, signal, () => undefined);
      if (isLikely3DAsset(abFallback)) {
        await cache.put(
          key,
          new Response(abFallback, {
            headers: {
              'Content-Type': 'model/gltf-binary',
              'Cache-Control': 'public, max-age=604800',
            },
          })
        );
      }
    }
  }
}

export async function prefetchVideoToDiskOnly(
  rawUrl: string,
  signal: AbortSignal
): Promise<void> {
  await preloadVideoMetadata(rawUrl, signal);
}

/**
 * Retrieve a cached painting/image Blob from persistent CacheStorage if available,
 * avoiding repeat network fetches when navigating between rooms.
 */
export async function readCachedImageObjectUrl(rawUrl: string): Promise<string | null> {
  const url = resolveDriveMediaUrl(rawUrl, 'image');
  if (!url || typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    const key = getGlbCacheKey(url);
    const cache = await window.caches.open(IMAGE_CACHE_NAME);
    const hit = await cache.match(key);
    if (!hit || hit.type === 'opaque') return null;
    const blob = await hit.blob();
    if (!blob || blob.size < 32 || blob.type.includes('text/html')) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}


