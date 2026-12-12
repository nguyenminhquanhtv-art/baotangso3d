import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const MAINTENANCE_CREDENTIAL = {
  salt: '9b3c39b3044fc1f8e3d8a9c005aa0d4a',
  hash: '9892be22c2a241503cb25bf50a4e7c0ae087db59b974de4c7fd35b98a89c8a4ec4057d7ac3a78f76e6f62bc4752b98596163a45afbce087c464491b4b8c67775',
};

const EPHEMERAL_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const attemptsByIp = new Map<string, { count: number; resetAt: number }>();

const FIREBASE_PROJECT_ID = 'gen-lang-client-0390842798';
const FIRESTORE_DATABASE_ID = 'ai-studio-0e6eb50a-ae0e-4921-b751-6519ffede478';

async function fetchFirestoreMaintenanceCredential(): Promise<{ salt: string; hash: string } | null> {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents/settings/museum`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!resp.ok) return null;
    const doc = (await resp.json()) as {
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
      return { salt, hash };
    }
  } catch {
    // Fall back cleanly to default/env credential if Firestore REST lookup is unavailable
  }
  return null;
}

async function verifyMaintenancePasscode(input: string): Promise<boolean> {
  const envPass = (process.env.MAINTENANCE_PASSCODE || '').trim();
  if (envPass.length > 0) {
    const a = Buffer.from(input);
    const b = Buffer.from(envPass);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const cloudCred = await fetchFirestoreMaintenanceCredential();
  if (cloudCred) {
    const derived = crypto.pbkdf2Sync(input, cloudCred.salt, 100000, 32, 'sha256');
    const expected = Buffer.from(cloudCred.hash, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  const derived = crypto.scryptSync(input, MAINTENANCE_CREDENTIAL.salt, 64);
  const expected = Buffer.from(MAINTENANCE_CREDENTIAL.hash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function signBypassToken(): string {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ scope: 'maintenance_bypass', exp })).toString(
    'base64url'
  );
  const sig = crypto.createHmac('sha256', EPHEMERAL_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const existingBody = (req as IncomingMessage & { body?: unknown }).body;
  if (existingBody && typeof existingBody === 'object' && !Array.isArray(existingBody)) {
    return existingBody as Record<string, unknown>;
  }

  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 8192) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : '') ||
    req.socket?.remoteAddress ||
    'unknown';
  const now = Date.now();
  const rec = attemptsByIp.get(ip);
  if (rec && rec.resetAt > now && rec.count >= 15) {
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Thử sai quá nhiều lần. Vui lòng đợi ít phút.' }));
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Yêu cầu không hợp lệ.' }));
    return;
  }

  const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
  if (!passcode || passcode.length > 128) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Vui lòng nhập mật khẩu bảo trì.' }));
    return;
  }

  if (!(await verifyMaintenancePasscode(passcode))) {
    const nextCount = rec && rec.resetAt > now ? rec.count + 1 : 1;
    attemptsByIp.set(ip, { count: nextCount, resetAt: now + 10 * 60 * 1000 });
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Mật khẩu bảo trì không chính xác.' }));
    return;
  }

  attemptsByIp.delete(ip);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ ok: true, token: signBypassToken() }));
}
