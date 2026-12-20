import {
  DEFAULT_LOBBY_HISTORY_PAINTINGS,
  DEFAULT_PAINTINGS,
} from '../data/defaultMuseumData';
import { MuseumExhibit, MuseumSettings } from '../types/museum';
import { resolveDriveMediaUrl } from './driveService';
import {
  IMAGE_CACHE_NAME,
  isGlbCachedOnDisk,
  isImageCachedOnDisk,
  isVideoCachedOnDisk,
  prefetchGlbToDiskOnly,
  prefetchImageToDiskOnly,
  prefetchVideoToDiskOnly,
} from './glbLoader';

export { IMAGE_CACHE_NAME };

interface PrefetchAsset {
  kind: 'image' | 'glb' | 'video';
  rawUrl: string;
  key: string;
}

let activeController: AbortController | null = null;
let pausedReasons = new Set<string>();
let pauseListeners = new Set<() => void>();
let lastSignature = '';
let isRunning = false;
let completedKeys = new Set<string>();
let pendingQueue: PrefetchAsset[] = [];

function detectMobilePrefetch(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Zalo|FBAN|FBAV|Line/i.test(ua)) return true;
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function shouldSkipHeavyPrefetchOnMobileNetwork(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
}

function notifyPauseStateChange() {
  for (const listener of pauseListeners) {
    listener();
  }
}

/**
 * Temporarily pause silent background downloads while a heavy 3D model or video
 * is actively loading/parsing so phones never contend for RAM, CPU, or network.
 */
export function setBackgroundPrefetchPaused(reason: string, paused: boolean): void {
  const prevEmpty = pausedReasons.size === 0;
  if (paused) {
    pausedReasons.add(reason);
  } else {
    pausedReasons.delete(reason);
  }
  const nextEmpty = pausedReasons.size === 0;
  if (prevEmpty !== nextEmpty) {
    notifyPauseStateChange();
    if (nextEmpty && pendingQueue.length > 0 && !isRunning) {
      void drainQueue();
    }
  }
}

function isPrefetchPaused(): boolean {
  if (pausedReasons.size > 0) return true;
  if (typeof document !== 'undefined' && document.hidden) return true;
  return false;
}

function waitUntilResumed(signal: AbortSignal): Promise<void> {
  if (!isPrefetchPaused()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      if (!isPrefetchPaused()) {
        cleanup();
        resolve();
      }
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const onVis = () => check();
    const cleanup = () => {
      pauseListeners.delete(check);
      signal.removeEventListener('abort', onAbort);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
    pauseListeners.add(check);
    signal.addEventListener('abort', onAbort, { once: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
  });
}

function idlePause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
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

function collectMuseumAssets(
  settings: MuseumSettings,
  exhibits: MuseumExhibit[],
  priorityExhibitId?: string | null
): PrefetchAsset[] {
  const seen = new Set<string>();
  const images: PrefetchAsset[] = [];
  const glbs: PrefetchAsset[] = [];
  const videos: PrefetchAsset[] = [];

  const pushAsset = (kind: PrefetchAsset['kind'], rawUrl?: string | null) => {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return;
    const resolved = resolveDriveMediaUrl(trimmed, kind);
    if (!resolved) return;
    const key = `${kind}:${resolved}`;
    if (seen.has(key) || completedKeys.has(key)) return;
    seen.add(key);
    const asset: PrefetchAsset = { kind, rawUrl: trimmed, key };
    if (kind === 'image') images.push(asset);
    else if (kind === 'glb') glbs.push(asset);
    else videos.push(asset);
  };

  if (settings.logoUrl) pushAsset('image', settings.logoUrl);

  const lobbyHistory =
    settings.lobbyHistoryPaintings && settings.lobbyHistoryPaintings.length > 0
      ? settings.lobbyHistoryPaintings
      : DEFAULT_LOBBY_HISTORY_PAINTINGS;
  lobbyHistory.forEach((p) => pushAsset('image', p.imageUrl));

  const artPaintings =
    settings.artGalleryPaintings && settings.artGalleryPaintings.length > 0
      ? settings.artGalleryPaintings
      : settings.defaultPaintings && settings.defaultPaintings.length > 0
      ? settings.defaultPaintings
      : DEFAULT_PAINTINGS;
  artPaintings.forEach((p) => pushAsset('image', p.imageUrl));

  // Put currently viewed exhibit assets right after paintings (if uncached)
  const orderedExhibits = priorityExhibitId
    ? [
        ...exhibits.filter((e) => e.id === priorityExhibitId),
        ...exhibits.filter((e) => e.id !== priorityExhibitId),
      ]
    : exhibits;

  for (const ex of orderedExhibits) {
    pushAsset('image', ex.thumbnailUrl);
    (ex.paintings || []).forEach((p) => pushAsset('image', p.imageUrl));
    if (ex.glbUrl?.trim()) {
      pushAsset('glb', ex.glbUrl);
    } else if (ex.turntableVideoUrl?.trim()) {
      pushAsset('video', ex.turntableVideoUrl);
    }
  }

  // Always cache lightweight paintings first so room transitions feel instantaneous,
  // then stream GLB models and MP4 turntable videos one-by-one directly to disk cache.
  return [...images, ...glbs, ...videos];
}

async function drainQueue(): Promise<void> {
  if (isRunning) return;
  if (pendingQueue.length === 0) return;

  const mobile = detectMobilePrefetch();
  const skipHeavy = mobile && shouldSkipHeavyPrefetchOnMobileNetwork();

  if (!activeController || activeController.signal.aborted) {
    activeController = new AbortController();
  }
  const signal = activeController.signal;
  isRunning = true;

  try {
    while (pendingQueue.length > 0) {
      if (signal.aborted) break;
      if (isPrefetchPaused()) {
        await waitUntilResumed(signal);
      }

      const item = pendingQueue.shift();
      if (!item || completedKeys.has(item.key)) continue;

      if (skipHeavy && (item.kind === 'glb' || item.kind === 'video')) {
        continue;
      }

      try {
        if (item.kind === 'image') {
          const already = await isImageCachedOnDisk(item.rawUrl);
          if (!already) {
            await prefetchImageToDiskOnly(item.rawUrl, signal);
          }
          completedKeys.add(item.key);
          await idlePause(mobile ? 120 : 60, signal);
        } else if (item.kind === 'glb') {
          const already = await isGlbCachedOnDisk(item.rawUrl);
          if (!already) {
            await prefetchGlbToDiskOnly(item.rawUrl, signal);
          }
          completedKeys.add(item.key);
          // Give mobile GC & GPU time to breathe between multi-MB model downloads
          await idlePause(mobile ? 1200 : 350, signal);
        } else {
          const already = await isVideoCachedOnDisk(item.rawUrl);
          if (!already) {
            await prefetchVideoToDiskOnly(item.rawUrl, signal);
          }
          completedKeys.add(item.key);
          await idlePause(mobile ? 1200 : 350, signal);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || signal.aborted) {
          break;
        }
        // Mark attempted so we don't spin endlessly on a broken URL
        completedKeys.add(item.key);
        await idlePause(300, signal);
      }
    }
  } finally {
    isRunning = false;
  }
}

/**
 * Schedule silent background downloading of all museum paintings, 3D GLB models,
 * and MP4 turntable videos directly into persistent CacheStorage (disk) so
 * visitors move between rooms and re-open exhibits instantaneously without lag or RAM bloat.
 */
export function scheduleMuseumBackgroundPrefetch(
  settings: MuseumSettings,
  exhibits: MuseumExhibit[],
  priorityExhibitId?: string | null
): void {
  if (typeof window === 'undefined' || !('caches' in window)) return;

  const sig = [
    settings.logoUrl || '',
    (settings.lobbyHistoryPaintings || []).map((p) => p.imageUrl).join('|'),
    (settings.artGalleryPaintings || []).map((p) => p.imageUrl).join('|'),
    (settings.defaultPaintings || []).map((p) => p.imageUrl).join('|'),
    exhibits.map((e) => `${e.id}:${e.glbUrl || ''}:${e.turntableVideoUrl || ''}:${e.thumbnailUrl || ''}`).join('|'),
    priorityExhibitId || '',
  ].join('##');

  if (sig === lastSignature && (isRunning || pendingQueue.length === 0)) {
    return;
  }
  lastSignature = sig;

  pendingQueue = collectMuseumAssets(settings, exhibits, priorityExhibitId);
  if (pendingQueue.length > 0 && !isRunning) {
    void drainQueue();
  }
}

export function stopMuseumBackgroundPrefetch(): void {
  activeController?.abort();
  activeController = null;
  pendingQueue = [];
  isRunning = false;
  lastSignature = '';
}
