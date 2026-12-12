import { DriveAssetFile, DriveQuotaInfo } from '../types/museum';

const MUSEUM_FOLDER_NAME = 'HTV_Museum_Assets';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i >= 2 ? 2 : 1)} ${units[i]}`;
}

export class DriveApiDisabledError extends Error {
  public readonly activationUrl: string;
  constructor(activationUrl: string) {
    super('Google Drive API chưa được bật trên dự án Google Cloud của bạn.');
    this.name = 'DriveApiDisabledError';
    this.activationUrl = activationUrl;
  }
}

function maybeThrowDriveDisabledError(status: number, bodyText: string) {
  if (status === 403 && (bodyText.includes('SERVICE_DISABLED') || bodyText.includes('drive.googleapis.com'))) {
    const urlMatch = bodyText.match(/https:\/\/console\.developers\.google\.com\/apis\/api\/drive\.googleapis\.com[^\s"']+/);
    const activationUrl =
      urlMatch?.[0] ||
      'https://console.developers.google.com/apis/api/drive.googleapis.com/overview';
    throw new DriveApiDisabledError(activationUrl);
  }
}

export async function getDriveStorageQuota(accessToken: string): Promise<DriveQuotaInfo> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=storageQuota,user(emailAddress,displayName)',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok) {
    const text = await res.text();
    maybeThrowDriveDisabledError(res.status, text);
    throw new Error(`Không đọc được dung lượng Google Drive (${res.status}).`);
  }
  const data = await res.json();
  const q = data.storageQuota || {};
  const limit = Number(q.limit || 0);
  const usage = Number(q.usage || 0);
  const usageInDrive = Number(q.usageInDrive || 0);
  const isUnlimited = !limit || limit <= 0;
  const remaining = isUnlimited ? 0 : Math.max(0, limit - usage);

  return {
    limit,
    usage,
    usageInDrive,
    remaining,
    isUnlimited,
    userEmail: data.user?.emailAddress,
    userName: data.user?.displayName,
  };
}

export async function ensureMuseumFolder(
  accessToken: string,
  knownFolderId?: string
): Promise<string> {
  if (knownFolderId) {
    const check = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(knownFolderId)}?fields=id,trashed`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (check.ok) {
      const meta = await check.json();
      if (meta.id && !meta.trashed) return meta.id;
    }
  }

  const query = encodeURIComponent(
    `name='${MUSEUM_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (listRes.ok) {
    const listData = await listRes.json();
    if (Array.isArray(listData.files) && listData.files.length > 0) {
      return listData.files[0].id;
    }
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: MUSEUM_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });

  if (!createRes.ok) {
    throw new Error('Không thể tạo thư mục lưu trữ HTV_Museum_Assets trên Google Drive.');
  }
  const created = await createRes.json();
  return created.id;
}

export async function listDriveMuseumFiles(
  accessToken: string,
  folderId: string
): Promise<DriveAssetFile[]> {
  if (!folderId) return [];
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=50&fields=files(id,name,size,mimeType,createdTime,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error('Không thể tải danh sách tệp trên Google Drive.');
  }
  const data = await res.json();
  const files = Array.isArray(data.files) ? data.files : [];
  return files.map((f: Record<string, unknown>) => ({
    id: String(f.id || ''),
    name: String(f.name || ''),
    size: Number(f.size || 0),
    mimeType: String(f.mimeType || 'application/octet-stream'),
    createdTime: String(f.createdTime || ''),
    webViewLink: typeof f.webViewLink === 'string' ? f.webViewLink : undefined,
  }));
}

const UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB (multiple of 256 KB per Drive resumable upload spec)

function uploadChunkXhr(
  uploadUrl: string,
  chunk: Blob,
  start: number,
  end: number,
  totalSize: number,
  mimeType: string,
  onChunkProgress: (loadedInChunk: number) => void
): Promise<{ status: number; rangeHeader: string | null; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);
    if (totalSize > 0) {
      xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        onChunkProgress(e.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 308 || (xhr.status >= 200 && xhr.status < 300)) {
        resolve({
          status: xhr.status,
          rangeHeader: xhr.getResponseHeader('Range'),
          responseText: xhr.responseText,
        });
      } else {
        reject(new Error(`Lỗi tải lên Google Drive (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Mất kết nối khi đang tải phân đoạn lên Google Drive.'));
    xhr.send(chunk);
  });
}

export async function uploadFileToDrive(
  accessToken: string,
  file: File,
  folderId: string,
  kind: 'glb' | 'image' | 'audio' | 'video',
  onProgress?: (percent: number) => void
): Promise<{
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  proxyUrl: string;
}> {
  const mimeType =
    kind === 'glb'
      ? 'model/gltf-binary'
      : file.type || (kind === 'audio' ? 'audio/mpeg' : kind === 'video' ? 'video/mp4' : 'image/jpeg');

  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({
        name: file.name,
        parents: folderId ? [folderId] : undefined,
      }),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    maybeThrowDriveDisabledError(initRes.status, errText);
    throw new Error(`Không khởi tạo được phiên tải lên Google Drive (${initRes.status}): ${errText}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive không trả về đường dẫn tải lên.');
  }

  let uploadedMeta: { id: string; name: string; size?: string; mimeType?: string } | null = null;
  let offset = 0;

  while (offset < file.size || file.size === 0) {
    const end = file.size === 0 ? 0 : Math.min(offset + UPLOAD_CHUNK_SIZE - 1, file.size - 1);
    const slice = file.size === 0 ? file : file.slice(offset, end + 1);

    let result: { status: number; rangeHeader: string | null; responseText: string } | null = null;
    let lastErr: unknown;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await uploadChunkXhr(
          uploadUrl,
          slice,
          offset,
          end,
          file.size,
          mimeType,
          (loadedInChunk) => {
            if (onProgress && file.size > 0) {
              const pct = Math.min(95, Math.round(((offset + loadedInChunk) / file.size) * 95));
              onProgress(pct);
            }
          }
        );
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
      }
    }

    if (!result) {
      throw lastErr instanceof Error ? lastErr : new Error('Tải lên Google Drive thất bại.');
    }

    if (result.status >= 200 && result.status < 300) {
      try {
        uploadedMeta = JSON.parse(result.responseText);
      } catch {
        throw new Error('Phản hồi tải lên Google Drive không hợp lệ.');
      }
      break;
    }

    // 308 Resume Incomplete: advance offset using Range header if provided
    if (result.rangeHeader) {
      const m = result.rangeHeader.match(/bytes=0-(\d+)/i);
      if (m) {
        offset = Number(m[1]) + 1;
        continue;
      }
    }
    offset = end + 1;
  }

  if (!uploadedMeta) {
    throw new Error('Không nhận được thông tin tệp sau khi tải lên Google Drive.');
  }

  // Share as anyone-with-link reader so mobile visitors can load the model when PC is off
  const permRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploadedMeta.id)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );

  if (!permRes.ok) {
    throw new Error('Đã tải tệp lên Drive nhưng không thể bật quyền xem công khai cho người dùng di động.');
  }

  if (onProgress) onProgress(100);

  return {
    fileId: uploadedMeta.id,
    name: uploadedMeta.name || file.name,
    size: Number(uploadedMeta.size || file.size),
    mimeType: uploadedMeta.mimeType || mimeType,
    proxyUrl: `/api/drive-media/${uploadedMeta.id}?kind=${kind}`,
  };
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Không thể xóa tệp trên Google Drive (${res.status}).`);
  }
}

export function extractDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{15,128}$/.test(trimmed)) return trimmed;
  const match =
    trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,128})/) ||
    trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,128})/) ||
    trimmed.match(/\/api\/drive-media\/([a-zA-Z0-9_-]{10,128})/) ||
    trimmed.match(/\/drive\/v3\/files\/([a-zA-Z0-9_-]{10,128})/);
  return match ? match[1] : null;
}

function normalizeMediaProxyBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const DRIVE_MEDIA_PROXY_BASE = normalizeMediaProxyBase(
  String(import.meta.env.VITE_DRIVE_MEDIA_BASE || '')
);

function buildDriveMediaProxyUrl(pathAndQuery: string): string {
  return DRIVE_MEDIA_PROXY_BASE ? `${DRIVE_MEDIA_PROXY_BASE}${pathAndQuery}` : pathAndQuery;
}

export function resolveDriveMediaUrl(
  rawUrl: string,
  kind: 'glb' | 'image' | 'audio' | 'video' = 'image'
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/drive-media/')) {
    return buildDriveMediaProxyUrl(trimmed);
  }
  const isDriveRef =
    trimmed.includes('drive.google.com') ||
    trimmed.includes('drive.usercontent.google.com') ||
    trimmed.includes('googleapis.com/drive/') ||
    /^[a-zA-Z0-9_-]{20,128}$/.test(trimmed);

  if (isDriveRef) {
    const fileId = extractDriveFileId(trimmed);
    if (fileId) {
      return buildDriveMediaProxyUrl(`/api/drive-media/${encodeURIComponent(fileId)}?kind=${kind}`);
    }
  }
  return trimmed;
}

export function resolveDriveMediaFallbackUrl(
  rawUrl: string,
  kind: 'glb' | 'image' | 'audio' | 'video' = 'image'
): string | null {
  if (!DRIVE_MEDIA_PROXY_BASE) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/drive-media/')) {
    return trimmed;
  }
  const isDriveRef =
    trimmed.includes('drive.google.com') ||
    trimmed.includes('drive.usercontent.google.com') ||
    trimmed.includes('googleapis.com/drive/') ||
    /^[a-zA-Z0-9_-]{20,128}$/.test(trimmed);

  if (isDriveRef) {
    const fileId = extractDriveFileId(trimmed);
    if (fileId) {
      return `/api/drive-media/${encodeURIComponent(fileId)}?kind=${kind}`;
    }
  }
  return null;
}
