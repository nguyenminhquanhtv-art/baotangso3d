import { resolveDriveMediaUrl } from './driveService';

const INITIAL_GLB_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB safe initial probe for Vercel (4.5 MB cap) & Node
const MAX_GLB_CHUNK_SIZE = 24 * 1024 * 1024;
const MAX_CONCURRENT_CHUNKS = 6;
const GLB_CACHE_NAME = 'htv-museum-glb-v1';
const sessionGlbCache = new Map<string, ArrayBuffer>();

export function normalizeGlbFetchUrl(rawUrl: string): string {
  return resolveDriveMediaUrl(rawUrl, 'glb');
}

function isLikely3DAsset(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 64) return false;
  const head = new Uint8Array(buf, 0, 1);
  // Reject HTML error pages ('<') while accepting GLB ('glTF' = 0x67) or glTF JSON ('{')
  return head[0] !== 0x3c;
}

function getGlbCacheKey(url: string): string {
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

function saveSessionCache(key: string, buf: ArrayBuffer) {
  if (sessionGlbCache.size >= 6) {
    const oldest = sessionGlbCache.keys().next().value;
    if (oldest) sessionGlbCache.delete(oldest);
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

async function readResponseBytesWithProgress(
  res: Response,
  onBytesReceived: (receivedInResponse: number) => void
): Promise<Uint8Array> {
  if (!res.body) {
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

async function fetchChunkWithRetry(
  url: string,
  start: number,
  end: number,
  signal: AbortSignal,
  onAttemptBytes: (bytesInChunk: number) => void,
  maxRetries = 2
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
        throw new Error(await readErrorMessage(res));
      }
      return await readResponseBytesWithProgress(res, onAttemptBytes);
    } catch (err) {
      onAttemptBytes(0);
      if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err;
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Không thể tải phân đoạn dữ liệu 3D.');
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

  const startedAt = performance.now();
  const calcSpeed = (bytes: number) => {
    const elapsedSec = Math.max(0.15, (performance.now() - startedAt) / 1000);
    return bytes / elapsedSec;
  };

  const firstRes = await fetch(url, {
    headers: { Range: `bytes=0-${INITIAL_GLB_CHUNK_SIZE - 1}` },
    signal,
  });

  if (!firstRes.ok && firstRes.status !== 206) {
    throw new Error(await readErrorMessage(firstRes));
  }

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
    notify(99, merged.byteLength, total || merged.byteLength, calcSpeed(merged.byteLength));
    void writeCachedGlb(cacheKey, ab);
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
    notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
    void writeCachedGlb(cacheKey, ab);
    return ab;
  }

  if (match[3] === '*') {
    if (firstBuf.byteLength < INITIAL_GLB_CHUNK_SIZE) {
      const ab = toExactArrayBuffer(firstBuf);
      notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
      void writeCachedGlb(cacheKey, ab);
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
    notify(99, totalLoaded, totalLoaded, calcSpeed(totalLoaded));
    void writeCachedGlb(cacheKey, merged.buffer);
    return merged.buffer;
  }

  const startByte = Number(match[1]);
  const endByte = Number(match[2]);
  const totalBytes = Number(match[3]);

  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || endByte + 1 >= totalBytes) {
    const ab = toExactArrayBuffer(firstBuf);
    notify(99, firstBuf.byteLength, firstBuf.byteLength, calcSpeed(firstBuf.byteLength));
    void writeCachedGlb(cacheKey, ab);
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
  const workerCount = Math.min(MAX_CONCURRENT_CHUNKS, ranges.length);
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
  void writeCachedGlb(cacheKey, fullBytes.buffer);
  return fullBytes.buffer;
}
