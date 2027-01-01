import * as THREE from 'three';
import { ComputedViewerLighting } from '../lib/lightingPresets';
import { resolveDriveMediaUrl } from '../lib/driveService';

export interface TurntablePedestalHandle {
  group: THREE.Group;
  update: (dt: number, cameraPos: THREE.Vector3, autoRotate: boolean) => void;
  applyLighting: (cfg: ComputedViewerLighting) => void;
  dispose: () => void;
}

interface MountTurntableOptions {
  videoUrl: string;
  chromaRemove: boolean;
  cropMargin: number;
  hasGlassCase: boolean;
  onProgress?: (pct: number | null) => void;
  onError?: (message: string) => void;
  onRequestRender: () => void;
}

const TARGET_FRAMES = 54;
const MAX_FRAME_WIDTH = 720;

function sampleCornerColor(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): [number, number, number] {
  const pts: Array<[number, number]> = [
    [6, 6],
    [Math.max(6, w - 7), 6],
    [6, Math.max(6, h - 7)],
    [Math.max(6, w - 7), Math.max(6, h - 7)],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  let valid = 0;
  for (const [x, y] of pts) {
    const px = ctx.getImageData(x, y, 1, 1).data;
    if (px[3] > 20) {
      r += px[0];
      g += px[1];
      b += px[2];
      valid++;
    }
  }
  if (valid === 0) return [18, 18, 18];
  return [Math.round(r / valid), Math.round(g / valid), Math.round(b / valid)];
}

/**
 * Keys out solid studio backdrops or applies a crisp elliptical mask.
 * Returns the ratio of opaque pixels remaining so we can abort chroma-keying
 * if a dark scene accidentally matches the key color.
 */
function applyBackdropKeyAndFeather(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  chromaRemove: boolean,
  keyColor: [number, number, number] | null
): number {
  if (chromaRemove && keyColor) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const [kr, kg, kb] = keyColor;
    const low = 24;
    const high = 56;
    const span = high - low;
    const cx = w / 2;
    const cy = h / 2;
    let visiblePixels = 0;
    const totalPixels = w * h;

    for (let y = 0; y < h; y++) {
      const ny = (y - cy) / cy;
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const dr = d[idx] - kr;
        const dg = d[idx + 1] - kg;
        const db = d[idx + 2] - kb;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);

        if (dist <= low) {
          d[idx + 3] = 0;
        } else if (dist < high) {
          const t = (dist - low) / span;
          d[idx + 3] = Math.round(d[idx + 3] * t * t);
        }

        // Trim outermost 5% rim so corner studio icons never leak into the 3D scene
        const nx = (x - cx) / cx;
        const edgeDist = Math.max(Math.abs(nx), Math.abs(ny));
        if (edgeDist > 0.92) {
          const edgeAlpha = Math.max(0, 1 - (edgeDist - 0.92) / 0.08);
          d[idx + 3] = Math.round(d[idx + 3] * edgeAlpha);
        }

        if (d[idx + 3] > 90) {
          visiblePixels++;
        }
      }
    }

    const visibleRatio = visiblePixels / Math.max(1, totalPixels);
    // Safety guard: only commit chroma mask if the foreground object remains intact
    if (visibleRatio >= 0.04) {
      ctx.putImageData(img, 0, 0);
      return visibleRatio;
    }
  }

  // Clean elliptical cutout mask (keeps center 100% opaque, clips corners)
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const cx = w / 2;
  const cy = h / 2;
  ctx.translate(cx, cy);
  ctx.scale(1, h / w);
  const grad = ctx.createRadialGradient(0, 0, w * 0.36, 0, 0, w * 0.49);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.95)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return 0.72;
}

export function mountTurntablePedestalExhibit(
  opts: MountTurntableOptions
): TurntablePedestalHandle {
  const {
    videoUrl,
    chromaRemove,
    cropMargin,
    hasGlassCase,
    onProgress,
    onError,
    onRequestRender,
  } = opts;

  const group = new THREE.Group();
  const resolvedUrl = resolveDriveMediaUrl(videoUrl, 'video');
  const safeCrop = Math.min(0.25, Math.max(0, Number(cropMargin) || 0));

  const displayCanvas = document.createElement('canvas');
  displayCanvas.width = 512;
  displayCanvas.height = 512;
  const displayCtx = displayCanvas.getContext('2d');

  // Seed initial canvas with a subtle warm placeholder dot so texture upload never fails
  if (displayCtx) {
    displayCtx.fillStyle = 'rgba(42, 32, 22, 0.9)';
    displayCtx.beginPath();
    displayCtx.arc(256, 256, 70, 0, Math.PI * 2);
    displayCtx.fill();
  }

  let canvasTex = new THREE.CanvasTexture(displayCanvas);
  canvasTex.colorSpace = THREE.SRGBColorSpace;
  canvasTex.minFilter = THREE.LinearFilter;
  canvasTex.magFilter = THREE.LinearFilter;

  // CRITICAL: Keep transparent = false + alphaTest so Three.js includes the exhibit
  // in the opaque & MeshPhysicalMaterial transmission pass (visible inside glass vitrine!).
  const mat = new THREE.MeshStandardMaterial({
    map: canvasTex,
    emissiveMap: canvasTex,
    emissive: new THREE.Color(0xfff5e4),
    emissiveIntensity: 0.82,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.1,
    transparent: false,
    alphaTest: 0.3,
    side: THREE.DoubleSide,
  });

  const geo = new THREE.PlaneGeometry(1.4, 1.4);
  const planeMesh = new THREE.Mesh(geo, mat);
  planeMesh.position.y = 0.78;
  planeMesh.frustumCulled = false;
  planeMesh.renderOrder = 1;
  group.add(planeMesh);

  let disposed = false;
  let frames: HTMLCanvasElement[] = [];
  let spinAngle = 0;
  let swayPhase = 0;
  let lastDrawnIdx = -1;
  let corsFallbackVideo: HTMLVideoElement | null = null;
  let corsVideoTex: THREE.VideoTexture | null = null;
  let videoDuration = 0;

  const resizePlaneToAspect = (w: number, h: number) => {
    const aspect = Math.max(0.4, Math.min(2.4, w / Math.max(1, h)));
    const maxW = hasGlassCase ? 1.42 : 1.88;
    const maxH = hasGlassCase ? 1.48 : 1.8;
    let planeW = maxW;
    let planeH = planeW / aspect;
    if (planeH > maxH) {
      planeH = maxH;
      planeW = planeH * aspect;
    }
    planeMesh.scale.set(planeW / 1.4, planeH / 1.4, 1);
    planeMesh.position.y = planeH / 2 + 0.03;
  };

  const replaceCanvasTexture = () => {
    const nextTex = new THREE.CanvasTexture(displayCanvas);
    nextTex.colorSpace = THREE.SRGBColorSpace;
    nextTex.minFilter = THREE.LinearFilter;
    nextTex.magFilter = THREE.LinearFilter;
    nextTex.needsUpdate = true;

    const prevTex = canvasTex;
    canvasTex = nextTex;
    mat.map = canvasTex;
    mat.emissiveMap = canvasTex;
    mat.needsUpdate = true;
    prevTex.dispose();
  };

  const hiddenVideo = document.createElement('video');
  hiddenVideo.crossOrigin = 'anonymous';
  hiddenVideo.playsInline = true;
  hiddenVideo.muted = true;
  hiddenVideo.preload = 'auto';
  hiddenVideo.src = resolvedUrl;

  const waitForSeek = (vid: HTMLVideoElement, t: number) =>
    new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        vid.removeEventListener('seeked', finish);
        window.clearTimeout(timer);
        requestAnimationFrame(() => resolve());
      };
      if (Math.abs(vid.currentTime - t) < 0.002 && vid.readyState >= 2) {
        requestAnimationFrame(() => resolve());
        return;
      }
      const timer = window.setTimeout(finish, 1400);
      vid.addEventListener('seeked', finish, { once: true });
      try {
        vid.currentTime = t;
      } catch {
        finish();
      }
    });

  const drawFrameIndex = (idx: number) => {
    if (!displayCtx || !frames[idx]) return;
    lastDrawnIdx = idx;
    displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
    displayCtx.drawImage(frames[idx], 0, 0);
    canvasTex.needsUpdate = true;
  };

  const extractAllFrames = async () => {
    onProgress?.(3);
    try {
      await new Promise<void>((resolve, reject) => {
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(
            new Error(
              'Không tải được video 360° từ Google Drive. Hãy kiểm tra định dạng .mp4 và quyền chia sẻ công khai.'
            )
          );
        };
        const cleanup = () => {
          hiddenVideo.removeEventListener('loadeddata', onReady);
          hiddenVideo.removeEventListener('error', onErr);
        };
        if (hiddenVideo.readyState >= 2) {
          resolve();
          return;
        }
        hiddenVideo.addEventListener('loadeddata', onReady);
        hiddenVideo.addEventListener('error', onErr);
      });

      if (disposed) return;

      const vw = hiddenVideo.videoWidth || 1280;
      const vh = hiddenVideo.videoHeight || 720;
      const duration = hiddenVideo.duration;
      if (!Number.isFinite(duration) || duration <= 0.1) {
        throw new Error('Video xoay 360° quá ngắn hoặc không đọc được thời lượng.');
      }
      videoDuration = duration;

      const sx = Math.round(vw * safeCrop);
      const sy = Math.round(vh * safeCrop);
      const sw = Math.max(64, Math.round(vw * (1 - 2 * safeCrop)));
      const sh = Math.max(64, Math.round(vh * (1 - 2 * safeCrop)));

      const outW = Math.min(MAX_FRAME_WIDTH, sw);
      const outH = Math.max(64, Math.round((outW / sw) * sh));

      displayCanvas.width = outW;
      displayCanvas.height = outH;
      resizePlaneToAspect(outW, outH);
      replaceCanvasTexture();

      let useChroma = chromaRemove;
      let keyColor: [number, number, number] | null = null;
      const nextFrames: HTMLCanvasElement[] = [];

      for (let i = 0; i < TARGET_FRAMES; i++) {
        if (disposed) return;
        const t = Math.min(
          Math.max(0.02, duration - 0.03),
          ((i + 0.5) / TARGET_FRAMES) * duration
        );
        await waitForSeek(hiddenVideo, t);
        if (disposed) return;

        const fc = document.createElement('canvas');
        fc.width = outW;
        fc.height = outH;
        const fCtx = fc.getContext('2d', { willReadFrequently: useChroma });
        if (!fCtx) continue;

        fCtx.drawImage(hiddenVideo, sx, sy, sw, sh, 0, 0, outW, outH);

        if (useChroma && !keyColor) {
          keyColor = sampleCornerColor(fCtx, outW, outH);
        }
        const remaining = applyBackdropKeyAndFeather(fCtx, outW, outH, useChroma, keyColor);
        if (useChroma && i === 0 && remaining < 0.04) {
          useChroma = false;
        }

        nextFrames.push(fc);
        if (i === 0) {
          frames = [fc];
          drawFrameIndex(0);
          onRequestRender();
        }
        onProgress?.(Math.round(((i + 1) / TARGET_FRAMES) * 100));
      }

      if (!disposed && nextFrames.length > 0) {
        frames = nextFrames;
        lastDrawnIdx = -1;
        drawFrameIndex(0);
        onProgress?.(null);
        onRequestRender();
      }
    } catch (err) {
      if (disposed) return;
      const msg = err instanceof Error ? err.message : '';
      if (
        err instanceof DOMException &&
        (err.name === 'SecurityError' || msg.toLowerCase().includes('tainted'))
      ) {
        corsFallbackVideo = document.createElement('video');
        corsFallbackVideo.playsInline = true;
        corsFallbackVideo.muted = true;
        corsFallbackVideo.loop = true;
        corsFallbackVideo.src = resolvedUrl;
        corsFallbackVideo.addEventListener('loadeddata', () => {
          if (disposed || !corsFallbackVideo) return;
          if (corsFallbackVideo.duration && Number.isFinite(corsFallbackVideo.duration)) {
            videoDuration = corsFallbackVideo.duration;
          }
          resizePlaneToAspect(
            corsFallbackVideo.videoWidth || 1280,
            corsFallbackVideo.videoHeight || 720
          );
          onRequestRender();
        });
        corsVideoTex = new THREE.VideoTexture(corsFallbackVideo);
        corsVideoTex.colorSpace = THREE.SRGBColorSpace;
        mat.map = corsVideoTex;
        mat.emissiveMap = corsVideoTex;
        mat.transparent = false;
        mat.alphaTest = 0;
        mat.needsUpdate = true;
        onProgress?.(null);
        void corsFallbackVideo.play().catch(() => {});
        onRequestRender();
      } else {
        onProgress?.(null);
        onError?.(msg || 'Không thể tách khung hình video xoay 360°.');
      }
    } finally {
      hiddenVideo.pause();
      hiddenVideo.removeAttribute('src');
      hiddenVideo.load();
    }
  };

  void extractAllFrames();

  return {
    group,
    update: (dt: number, cameraPos: THREE.Vector3, autoRotate: boolean) => {
      if (disposed) return;

      const camAzimuth = Math.atan2(cameraPos.x, cameraPos.z);
      planeMesh.rotation.y = camAzimuth;

      if (autoRotate) {
        swayPhase += dt * 0.65;
        spinAngle = -Math.sin(swayPhase) * (Math.PI * 0.19);
      }

      if (corsFallbackVideo && corsVideoTex) {
        if (autoRotate && corsFallbackVideo.paused) {
          void corsFallbackVideo.play().catch(() => {});
        } else if (!autoRotate && !corsFallbackVideo.paused) {
          corsFallbackVideo.pause();
        }
        if (!autoRotate && videoDuration > 0.1) {
          const norm = (((camAzimuth - spinAngle) / (Math.PI * 2)) % 1 + 1) % 1;
          corsFallbackVideo.currentTime = norm * videoDuration;
        }
        if (corsFallbackVideo.readyState >= 2) {
          corsVideoTex.needsUpdate = true;
        }
        return;
      }

      if (frames.length === 0 || !displayCtx) return;

      const norm = (((camAzimuth - spinAngle) / (Math.PI * 2)) % 1 + 1) % 1;
      const idx = Math.min(frames.length - 1, Math.floor(norm * frames.length));
      if (idx !== lastDrawnIdx) {
        drawFrameIndex(idx);
      }
    },
    applyLighting: (cfg: ComputedViewerLighting) => {
      const boost = THREE.MathUtils.clamp(cfg.exposure * 0.95, 0.55, 1.05);
      mat.emissiveIntensity = boost;
      mat.emissive.setHex(cfg.spotColor);
      mat.color.setHex(0xffffff);
    },
    dispose: () => {
      disposed = true;
      frames = [];
      hiddenVideo.pause();
      hiddenVideo.removeAttribute('src');
      hiddenVideo.load();
      if (corsFallbackVideo) {
        corsFallbackVideo.pause();
        corsFallbackVideo.removeAttribute('src');
        corsFallbackVideo.load();
        corsFallbackVideo = null;
      }
      corsVideoTex?.dispose();
      canvasTex.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
