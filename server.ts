import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OWNER_ADMIN_EMAIL = 'nguyenminhquanhtv@gmail.com';
let firebaseApiKey = '';
try {
  const cfg = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
  );
  firebaseApiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey : '';
} catch {
  firebaseApiKey = '';
}

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredCredential {
  salt: string;
  hash: string;
}

// In-memory claimed passcode when ADMIN_PASSCODE env var is not configured
let claimedAdminCredential: StoredCredential | null = null;

// Salted scrypt credential for maintenance bypass when MAINTENANCE_PASSCODE env var is not set
const DEFAULT_MAINTENANCE_CREDENTIAL: StoredCredential = {
  salt: '9b3c39b3044fc1f8e3d8a9c005aa0d4a',
  hash: '9892be22c2a241503cb25bf50a4e7c0ae087db59b974de4c7fd35b98a89c8a4ec4057d7ac3a78f76e6f62bc4752b98596163a45afbce087c464491b4b8c67775',
};

const MAINTENANCE_CRED_FILE = path.join(os.tmpdir(), 'htv-museum-maintenance-cred.json');

function loadCustomMaintenanceCredential(): StoredCredential | null {
  try {
    if (!fs.existsSync(MAINTENANCE_CRED_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(MAINTENANCE_CRED_FILE, 'utf8')) as Partial<StoredCredential>;
    if (
      typeof raw.salt === 'string' &&
      /^[0-9a-f]{32}$/.test(raw.salt) &&
      typeof raw.hash === 'string' &&
      /^[0-9a-f]{128}$/.test(raw.hash)
    ) {
      return { salt: raw.salt, hash: raw.hash };
    }
  } catch {
    // ignore malformed or unreadable temp credential cache
  }
  return null;
}

function saveCustomMaintenanceCredential(cred: StoredCredential): void {
  try {
    fs.writeFileSync(MAINTENANCE_CRED_FILE, JSON.stringify(cred), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // keep in-memory credential active even if temp dir write fails
  }
}

let customMaintenanceCredential: StoredCredential | null = loadCustomMaintenanceCredential();

// Simple rate limiter for login attempts
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const maintenanceAttempts = new Map<string, { count: number; resetAt: number }>();

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function verifyPasscode(passcode: string, stored: StoredCredential): boolean {
  const derived = crypto.scryptSync(passcode, stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function createSessionToken(): string {
  const exp = Date.now() + 8 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed?.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireAdminSession(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !verifySessionToken(token)) {
    res.status(401).json({ error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
    return;
  }
  next();
}

const ALLOWED_DRIVE_HOSTS = new Set([
  'www.googleapis.com',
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

function getSetCookieHeaders(headers: Headers): string[] {
  const anyHeaders = headers as unknown as { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

const MAX_NODE_CHUNK_BYTES = 24 * 1024 * 1024; // 24 MiB stays safely under Cloud Run 32 MB cap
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
  const formMatch = html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i)
    || html.match(/<form[^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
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

  // 1) Primary: drive.usercontent.google.com with automatic HTML virus-scan form bypass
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

  // 3) Final fallback: drive.google.com/uc
  const fallbackUrl = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
  const attempt3 = await fetchDriveWithSafeRedirects(fallbackUrl, { method, range, signal });
  const ct3 = attempt3.response.headers.get('content-type') || '';
  if ((attempt3.response.ok || attempt3.response.status === 206) && !ct3.includes('text/html')) {
    cacheResolvedDriveTarget(fileId, attempt3.finalUrl, attempt3.cookie);
  }
  return attempt3.response;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/admin/status', (req: Request, res: Response) => {
    const envSet = getEnvPasscode().length > 0;
    const isClaimed = claimedAdminCredential !== null;
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const authenticated = token ? verifySessionToken(token) : false;

    const envMaintSet = (process.env.MAINTENANCE_PASSCODE || '').trim().length > 0;
    res.json({
      requiresClaim: !envSet && !isClaimed,
      usingEnvPasscode: envSet,
      usingEnvMaintenancePasscode: envMaintSet,
      hasCustomMaintenancePasscode: customMaintenanceCredential !== null,
      authenticated,
    });
  });

  app.post('/api/admin/claim', (req: Request, res: Response) => {
    if (getEnvPasscode().length > 0) {
      res.status(409).json({ error: 'Mật khẩu quản trị đã được cấu hình qua biến môi trường.' });
      return;
    }
    if (claimedAdminCredential !== null) {
      res.status(409).json({ error: 'Mật khẩu quản trị đã được thiết lập trước đó.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 128) {
      res.status(400).json({ error: 'Mật khẩu phải có từ 6 đến 128 ký tự.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode, salt);
    claimedAdminCredential = { salt, hash };
    const token = createSessionToken();
    res.json({ token, usingEnvPasscode: false });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const record = loginAttempts.get(ip);
    if (record && record.resetAt > now && record.count >= 12) {
      res.status(429).json({ error: 'Thử quá nhiều lần. Vui lòng đợi ít phút.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const envPass = getEnvPasscode();

    let valid = false;
    if (envPass.length > 0) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPass);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (claimedAdminCredential) {
      valid = verifyPasscode(passcode, claimedAdminCredential);
    } else {
      res.status(409).json({ error: 'Chưa thiết lập mật khẩu quản trị lần đầu.' });
      return;
    }

    if (!valid) {
      const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
      loginAttempts.set(ip, { count: nextCount, resetAt: now + 15 * 60 * 1000 });
      res.status(401).json({ error: 'Mật khẩu quản trị không chính xác.' });
      return;
    }

    loginAttempts.delete(ip);
    const token = createSessionToken();
    res.json({ token, usingEnvPasscode: envPass.length > 0 });
  });

  app.post('/api/admin/login-google', async (req: Request, res: Response) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken || idToken.length > 4096 || !firebaseApiKey) {
      res.status(400).json({ error: 'Thiếu thông tin xác thực Google.' });
      return;
    }

    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Phiên đăng nhập Google không hợp lệ.' });
        return;
      }
      const data = (await verifyRes.json()) as {
        users?: Array<{ email?: string; emailVerified?: boolean }>;
      };
      const account = data.users?.[0];
      if (!account || account.email !== OWNER_ADMIN_EMAIL || account.emailVerified !== true) {
        res.status(403).json({
          error: `Tài khoản Google này không có quyền quản trị (chỉ chấp nhận ${OWNER_ADMIN_EMAIL}).`,
        });
        return;
      }

      const token = createSessionToken();
      res.json({ token, usingEnvPasscode: getEnvPasscode().length > 0 });
    } catch {
      res.status(502).json({ error: 'Không thể xác minh tài khoản Google.' });
    }
  });

  app.post('/api/admin/change-password', requireAdminSession, (req: Request, res: Response) => {
    if (getEnvPasscode().length > 0) {
      res.status(400).json({
        error: 'Mật khẩu đang được khóa theo biến môi trường ADMIN_PASSCODE. Vui lòng đổi trong phần Secrets.',
      });
      return;
    }
    const currentPasscode = typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
    if (!claimedAdminCredential || !verifyPasscode(currentPasscode, claimedAdminCredential)) {
      res.status(401).json({ error: 'Mật khẩu hiện tại không chính xác.' });
      return;
    }
    if (newPasscode.length < 6 || newPasscode.length > 128) {
      res.status(400).json({ error: 'Mật khẩu mới phải có từ 6 đến 128 ký tự.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    claimedAdminCredential = { salt, hash: hashPasscode(newPasscode, salt) };
    res.json({ ok: true });
  });

  app.post(
    '/api/admin/change-maintenance-password',
    requireAdminSession,
    (req: Request, res: Response) => {
      if ((process.env.MAINTENANCE_PASSCODE || '').trim().length > 0) {
        res.status(400).json({
          error:
            'Mật khẩu bảo trì đang được khóa theo biến môi trường MAINTENANCE_PASSCODE. Vui lòng cập nhật trong phần Secrets.',
        });
        return;
      }
      const newPasscode =
        typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
      if (newPasscode.length < 6 || newPasscode.length > 128) {
        res.status(400).json({ error: 'Mật khẩu bảo trì mới phải có từ 6 đến 128 ký tự.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const nextCred: StoredCredential = { salt, hash: hashPasscode(newPasscode, salt) };
      customMaintenanceCredential = nextCred;
      saveCustomMaintenanceCredential(nextCred);
      maintenanceAttempts.clear();
      res.json({ ok: true, hasCustomMaintenancePasscode: true });
    }
  );

  app.post('/api/maintenance/verify', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const record = maintenanceAttempts.get(ip);
    if (record && record.resetAt > now && record.count >= 15) {
      res.status(429).json({ error: 'Thử sai quá nhiều lần. Vui lòng đợi ít phút.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || passcode.length > 128) {
      res.status(400).json({ error: 'Vui lòng nhập mật khẩu bảo trì.' });
      return;
    }

    const envMaint = (process.env.MAINTENANCE_PASSCODE || '').trim();
    let valid = false;
    if (envMaint.length > 0) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envMaint);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      let checkedCloud = false;
      try {
        const fsResp = await fetch(
          'https://firestore.googleapis.com/v1/projects/gen-lang-client-0390842798/databases/ai-studio-0e6eb50a-ae0e-4921-b751-6519ffede478/documents/settings/museum',
          { signal: AbortSignal.timeout(3500) }
        );
        if (fsResp.ok) {
          const doc = (await fsResp.json()) as {
            fields?: {
              maintenancePasscodeSalt?: { stringValue?: string };
              maintenancePasscodeHash?: { stringValue?: string };
              textStyles?: {
                mapValue?: {
                  fields?: {
                    _maintAuth?: {
                      mapValue?: {
                        fields?: {
                          salt?: { stringValue?: string };
                          hash?: { stringValue?: string };
                        };
                      };
                    };
                  };
                };
              };
            };
          };
          const nested = doc.fields?.textStyles?.mapValue?.fields?._maintAuth?.mapValue?.fields;
          const salt = String(
            nested?.salt?.stringValue || doc.fields?.maintenancePasscodeSalt?.stringValue || ''
          )
            .trim()
            .toLowerCase();
          const hash = String(
            nested?.hash?.stringValue || doc.fields?.maintenancePasscodeHash?.stringValue || ''
          )
            .trim()
            .toLowerCase();
          if (/^[0-9a-f]{32}$/.test(salt) && /^[0-9a-f]{64}$/.test(hash)) {
            checkedCloud = true;
            const derived = crypto.pbkdf2Sync(passcode, salt, 100000, 32, 'sha256');
            const expected = Buffer.from(hash, 'hex');
            valid = derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
          }
        }
      } catch {
        // fall through to local credential if Firestore check is unavailable
      }
      if (!checkedCloud) {
        valid = verifyPasscode(
          passcode,
          customMaintenanceCredential || DEFAULT_MAINTENANCE_CREDENTIAL
        );
      }
    }

    if (!valid) {
      const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
      maintenanceAttempts.set(ip, { count: nextCount, resetAt: now + 10 * 60 * 1000 });
      res.status(401).json({ error: 'Mật khẩu bảo trì không chính xác.' });
      return;
    }

    maintenanceAttempts.delete(ip);
    const exp = Date.now() + 12 * 60 * 60 * 1000;
    const payload = Buffer.from(JSON.stringify({ scope: 'maintenance_bypass', exp })).toString(
      'base64url'
    );
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    res.json({ ok: true, token: `${payload}.${sig}` });
  });

  // Public Google Drive media proxy with HTTP Range streaming so mobile/desktop visitors
  // can stream large GLB models (>50MB), images, and audio directly without CORS or payload caps.
  const handleDriveMediaProxy = async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    if (!/^[a-zA-Z0-9_-]{10,128}$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid Drive file ID' });
      return;
    }

    const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
    const rawRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    const validRange = /^bytes=\d*-\d*$/i.test(rawRange) ? rawRange : undefined;

    const controller = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on('close', onClientClose);

    try {
      const upstream = await openDriveMediaUpstream(
        fileId,
        req.method === 'HEAD' ? 'HEAD' : 'GET',
        validRange,
        controller.signal
      );

      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => undefined);
        res.status(upstream.status).json({
          error: 'Không thể tải tệp từ Google Drive. Hãy kiểm tra quyền chia sẻ công khai của tệp.',
        });
        return;
      }

      const finalContentType = upstream.headers.get('content-type') || 'application/octet-stream';
      if (finalContentType.includes('text/html')) {
        await upstream.body?.cancel().catch(() => undefined);
        res.status(403).json({
          error: 'Tệp Google Drive chưa được bật chia sẻ công khai hoặc bị giới hạn tải xuống.',
        });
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

      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', resolvedType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Max-Chunk-Bytes', String(MAX_NODE_CHUNK_BYTES));
      res.setHeader('Access-Control-Expose-Headers', 'X-Max-Chunk-Bytes, Content-Range, Content-Length');

      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      if (req.method === 'HEAD' || !upstream.body) {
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
      console.error('Drive proxy error:', err);
      res.status(502).json({ error: 'Lỗi kết nối máy chủ Google Drive.' });
    } finally {
      res.off('close', onClientClose);
    }
  };

  app.head('/api/drive-media/:fileId', handleDriveMediaProxy);
  app.get('/api/drive-media/:fileId', handleDriveMediaProxy);

  const publicPath = path.resolve(__dirname, 'public');
  app.use(express.static(publicPath));

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HTV Museum Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
