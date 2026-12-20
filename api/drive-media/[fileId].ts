import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ALLOWED_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'lh3.googleusercontent.com',
]);

function isAllowedDriveUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (ALLOWED_DRIVE_HOSTS.has(parsed.hostname)) return true;
    if (parsed.hostname.endsWith('.googleusercontent.com')) return true;
    return false;
  } catch {
    return false;
  }
}

function getSetCookieHeaders(headers: Headers): string[] {
  const anyHeaders = headers as unknown as { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeCookies(existingCookie: string, setCookies: string[]): string {
  const jar = new Map<string, string>();
  for (const part of existingCookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      jar.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  for (const header of setCookies) {
    const firstPart = header.split(';')[0] || '';
    const idx = firstPart.indexOf('=');
    if (idx > 0) {
      jar.set(firstPart.slice(0, idx).trim(), firstPart.slice(idx + 1).trim());
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

const MAX_VERCEL_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB stays safely under Vercel's 4.5 MB limit
const DRIVE_TARGET_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedDriveTarget {
  url: string;
  cookie: string;
  expiresAt: number;
}

const resolvedDriveTargets = new Map<string, CachedDriveTarget>();

function cacheResolvedDriveTarget(fileId: string, url: string, cookie: string) {
  if (!isAllowedDriveUrl(url)) return;
  if (resolvedDriveTargets.size >= 100) {
    const oldestKey = resolvedDriveTargets.keys().next().value;
    if (oldestKey) resolvedDriveTargets.delete(oldestKey);
  }
  resolvedDriveTargets.set(fileId, {
    url,
    cookie,
    expiresAt: Date.now() + DRIVE_TARGET_CACHE_TTL_MS,
  });
}

async function fetchDriveWithSafeRedirects(
  initialUrl: string,
  options: { method?: string; range?: string; cookie?: string; signal?: AbortSignal } = {},
  maxRedirects = 6
): Promise<{ response: globalThis.Response; cookie: string; finalUrl: string }> {
  let currentUrl = initialUrl;
  let cookie = options.cookie || '';

  for (let i = 0; i < maxRedirects; i++) {
    if (!isAllowedDriveUrl(currentUrl)) {
      throw new Error('Disallowed redirect host');
    }
    const headers: Record<string, string> = {
      'User-Agent': 'HTV-Museum-Proxy/1.0',
    };
    if (options.range) headers['Range'] = options.range;
    if (cookie) headers['Cookie'] = cookie;

    const resp = await fetch(currentUrl, {
      method: options.method || 'GET',
      redirect: 'manual',
      headers,
      signal: options.signal,
    });

    const newCookies = getSetCookieHeaders(resp.headers);
    if (newCookies.length > 0) {
      cookie = mergeCookies(cookie, newCookies);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) return { response: resp, cookie, finalUrl: currentUrl };
      await resp.body?.cancel().catch(() => undefined);
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return { response: resp, cookie, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects');
}

function buildVirusScanConfirmUrl(html: string, baseUrl: string): string | null {
  const formMatch =
    html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i) ||
    html.match(/<form[^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
  if (!formMatch) {
    const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/);
    const uuidMatch = html.match(/uuid=([0-9A-Za-z_-]+)/);
    if (confirmMatch) {
      const u = new URL(baseUrl);
      u.searchParams.set('confirm', confirmMatch[1]);
      if (uuidMatch) u.searchParams.set('uuid', uuidMatch[1]);
      return u.toString();
    }
    return null;
  }

  const rawAction = formMatch[1].replace(/&amp;/g, '&');
  const formBody = formMatch[2];
  const targetUrl = new URL(rawAction, baseUrl);
  const inputRegex = /<input[^>]*type=["']hidden["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(formBody)) !== null) {
    const tag = match[0];
    const nameMatch = tag.match(/name=["']([^"']+)["']/i);
    const valueMatch = tag.match(/value=["']([^"']*)["']/i);
    if (nameMatch && valueMatch) {
      targetUrl.searchParams.set(nameMatch[1], valueMatch[1]);
    }
  }
  return targetUrl.toString();
}

async function openDriveMediaUpstream(
  fileId: string,
  method: string,
  range: string | undefined,
  signal: AbortSignal
): Promise<globalThis.Response> {
  const cached = resolvedDriveTargets.get(fileId);
  if (cached && cached.expiresAt > Date.now()) {
    const cachedAttempt = await fetchDriveWithSafeRedirects(cached.url, {
      method,
      range,
      cookie: cached.cookie,
      signal,
    });
    const cachedCt = cachedAttempt.response.headers.get('content-type') || '';
    if ((cachedAttempt.response.ok || cachedAttempt.response.status === 206) && !cachedCt.includes('text/html')) {
      cacheResolvedDriveTarget(fileId, cachedAttempt.finalUrl, cachedAttempt.cookie);
      return cachedAttempt.response;
    }
    resolvedDriveTargets.delete(fileId);
    await cachedAttempt.response.body?.cancel().catch(() => undefined);
  }

  const primaryUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const attempt1 = await fetchDriveWithSafeRedirects(primaryUrl, { method: 'GET', range, signal });
  const ct1 = attempt1.response.headers.get('content-type') || '';
  if ((attempt1.response.ok || attempt1.response.status === 206) && !ct1.includes('text/html')) {
    cacheResolvedDriveTarget(fileId, attempt1.finalUrl, attempt1.cookie);
    return attempt1.response;
  }

  if (ct1.includes('text/html')) {
    const html = await attempt1.response.text();
    const confirmUrl = buildVirusScanConfirmUrl(html, primaryUrl);
    if (confirmUrl && isAllowedDriveUrl(confirmUrl)) {
      const attempt2 = await fetchDriveWithSafeRedirects(confirmUrl, {
        method,
        range,
        cookie: attempt1.cookie,
        signal,
      });
      const ct2 = attempt2.response.headers.get('content-type') || '';
      if ((attempt2.response.ok || attempt2.response.status === 206) && !ct2.includes('text/html')) {
        cacheResolvedDriveTarget(fileId, attempt2.finalUrl, attempt2.cookie);
        return attempt2.response;
      }
      await attempt2.response.body?.cancel().catch(() => undefined);
    }
  } else {
    await attempt1.response.body?.cancel().catch(() => undefined);
  }

  const fallbackUrl = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
  const attempt3 = await fetchDriveWithSafeRedirects(fallbackUrl, { method, range, signal });
  const ct3 = attempt3.response.headers.get('content-type') || '';
  if ((attempt3.response.ok || attempt3.response.status === 206) && !ct3.includes('text/html')) {
    cacheResolvedDriveTarget(fileId, attempt3.finalUrl, attempt3.cookie);
  }
  return attempt3.response;
}

function parseByteRange(rangeHeader: string): { start: number; end: number | null } | null {
  const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : null;
  if (!Number.isFinite(start) || start < 0) return null;
  if (end !== null && (!Number.isFinite(end) || end < start)) return null;
  return { start, end };
}

async function readStreamWindow(
  body: ReadableStream<Uint8Array>,
  start: number,
  end: number,
  controller: AbortController
): Promise<Uint8Array> {
  const reader = body.getReader();
  const targetLen = end - start + 1;
  const collected: Uint8Array[] = [];
  let collectedLen = 0;
  let streamPos = 0;

  try {
    while (streamPos <= end) {
      const { done, value } = await reader.read();
      if (done || !value) break;

      const chunkStart = streamPos;
      const chunkEnd = streamPos + value.byteLength - 1;
      streamPos += value.byteLength;

      if (chunkEnd < start) continue;

      const sliceFrom = Math.max(0, start - chunkStart);
      const sliceTo = Math.min(value.byteLength, end - chunkStart + 1);
      if (sliceTo > sliceFrom) {
        const piece = value.subarray(sliceFrom, sliceTo);
        collected.push(piece);
        collectedLen += piece.byteLength;
        if (collectedLen >= targetLen) break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    controller.abort();
  }

  const out = new Uint8Array(collectedLen);
  let offset = 0;
  for (const part of collected) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

type VercelReq = IncomingMessage & { query?: Record<string, string | string[]> };

export default async function handler(req: VercelReq, res: ServerResponse) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const urlObj = new URL(req.url || '/', 'http://localhost');
  const queryFileId = Array.isArray(req.query?.fileId) ? req.query?.fileId[0] : req.query?.fileId;
  const pathSegment = urlObj.pathname.split('/').filter(Boolean).pop() || '';
  const fileId = String(queryFileId || pathSegment);

  if (!/^[a-zA-Z0-9_-]{10,128}$/.test(fileId)) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Invalid Drive file ID' }));
    return;
  }

  const kindParam = Array.isArray(req.query?.kind) ? req.query?.kind[0] : req.query?.kind;
  const kind = String(kindParam || urlObj.searchParams.get('kind') || '');
  const rawRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
  const parsedRange = rawRange ? parseByteRange(rawRange) : null;
  const videoInitialChunkBytes = 2 * 1024 * 1024;
  const maxChunkForKind =
    kind === 'video' && !parsedRange ? videoInitialChunkBytes : MAX_VERCEL_CHUNK_BYTES;
  let validRange: string | undefined;
  if (parsedRange) {
    const requestedSpan =
      parsedRange.end !== null ? parsedRange.end - parsedRange.start + 1 : Infinity;
    const effectiveEnd =
      parsedRange.end !== null && requestedSpan <= maxChunkForKind
        ? parsedRange.end
        : parsedRange.start + maxChunkForKind - 1;
    validRange = `bytes=${parsedRange.start}-${effectiveEnd}`;
  } else if (method === 'GET' && kind === 'video') {
    validRange = `bytes=0-${videoInitialChunkBytes - 1}`;
  }

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const upstream = await openDriveMediaUpstream(
      fileId,
      method === 'HEAD' ? 'HEAD' : 'GET',
      validRange,
      controller.signal
    );

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => undefined);
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Không thể tải tệp từ Google Drive. Hãy kiểm tra quyền chia sẻ công khai của tệp.',
        })
      );
      return;
    }

    const finalContentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (finalContentType.includes('text/html')) {
      await upstream.body?.cancel().catch(() => undefined);
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Tệp Google Drive chưa được bật chia sẻ công khai hoặc bị giới hạn tải xuống.',
        })
      );
      return;
    }

    let resolvedType = finalContentType;
    if (kind === 'glb') {
      resolvedType = 'model/gltf-binary';
    } else if (kind === 'audio' && finalContentType === 'application/octet-stream') {
      resolvedType = 'audio/mpeg';
    } else if (kind === 'video' && finalContentType === 'application/octet-stream') {
      resolvedType = 'video/mp4';
    }

    res.setHeader('Content-Type', resolvedType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    res.setHeader('X-Max-Chunk-Bytes', String(MAX_VERCEL_CHUNK_BYTES));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'X-Max-Chunk-Bytes, Content-Range, Content-Length');

    const upstreamLength = Number(upstream.headers.get('content-length') || 0);

    // If client requested a Range chunk (e.g. 4MB) but Drive responded 200 OK for a larger file,
    // slice only the requested byte window so we never hit Vercel's 4.5MB response limit.
    if (
      method === 'GET' &&
      parsedRange &&
      upstream.status === 200 &&
      upstream.body &&
      (upstreamLength === 0 || upstreamLength > (parsedRange.end ?? parsedRange.start) + 1)
    ) {
      const requestedEnd =
        parsedRange.end !== null ? parsedRange.end : parsedRange.start + MAX_VERCEL_CHUNK_BYTES - 1;
      const clampedEnd = upstreamLength > 0 ? Math.min(requestedEnd, upstreamLength - 1) : requestedEnd;
      const slice = await readStreamWindow(upstream.body, parsedRange.start, clampedEnd, controller);
      const actualEnd = parsedRange.start + slice.byteLength - 1;

      res.statusCode = 206;
      res.setHeader(
        'Content-Range',
        `bytes ${parsedRange.start}-${actualEnd}/${upstreamLength > 0 ? upstreamLength : '*'}`
      );
      res.setHeader('Content-Length', String(slice.byteLength));
      res.end(Buffer.from(slice));
      return;
    }

    res.statusCode = upstream.status === 206 ? 206 : 200;
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    if (method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => undefined);
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0]
    );
    await pipeline(nodeStream, res);
  } catch (err) {
    if (controller.signal.aborted || res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    console.error('Vercel Drive proxy error:', err);
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Lỗi kết nối máy chủ Google Drive.' }));
  } finally {
    res.off('close', onClose);
  }
}
