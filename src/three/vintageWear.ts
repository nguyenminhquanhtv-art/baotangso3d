import * as THREE from 'three';

// Cache ONLY plain HTMLCanvasElements globally (never shared THREE.CanvasTexture instances),
// because MuseumViewer3D disposes every texture attached to its scene on unmount.
let cachedScratchesBumpCanvas: HTMLCanvasElement | null = null;
let cachedScratchRoughnessCanvas: HTMLCanvasElement | null = null;
let cachedOverlayCanvas: HTMLCanvasElement | null = null;
let cachedNeutralScratchCanvas: HTMLCanvasElement | null = null;
let cachedOverlayDataUrl: string | null = null;

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getOrCreateScratchesBumpCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchesBumpCanvas) return cachedScratchesBumpCanvas;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createSeededRandom(19750430);

  ctx.fillStyle = '#888888';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 480; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 14 + rand() * 118;
    const angle = (rand() - 0.5) * Math.PI * 0.92;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const isDeep = rand() > 0.6;
    ctx.strokeStyle = isDeep
      ? `rgba(12, 12, 12, ${0.48 + rand() * 0.44})`
      : `rgba(244, 244, 244, ${0.28 + rand() * 0.42})`;
    ctx.lineWidth = isDeep ? 1.2 + rand() * 2.1 : 0.7 + rand() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();

    if (x + dx > size || x + dx < 0 || y + dy > size || y + dy < 0) {
      const ox = x + dx > size ? -size : x + dx < 0 ? size : 0;
      const oy = y + dy > size ? -size : y + dy < 0 ? size : 0;
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.lineTo(x + dx + ox, y + dy + oy);
      ctx.stroke();
    }
  }

  for (let i = 0; i < 320; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 2.5;
    const dark = rand() > 0.35;
    ctx.fillStyle = dark
      ? `rgba(18, 18, 18, ${0.32 + rand() * 0.45})`
      : `rgba(235, 235, 235, ${0.24 + rand() * 0.34})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedScratchesBumpCanvas = canvas;
  return canvas;
}

function getOrCreateScratchRoughnessCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchRoughnessCanvas) return cachedScratchRoughnessCanvas;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createSeededRandom(20260715);

  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 360; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 130;
    const angle = (rand() - 0.5) * Math.PI;
    const isShinyScratch = rand() > 0.42;
    ctx.strokeStyle = isShinyScratch
      ? `rgba(38, 38, 38, ${0.42 + rand() * 0.44})`
      : `rgba(255, 255, 255, ${0.35 + rand() * 0.44})`;
    ctx.lineWidth = 0.9 + rand() * 2.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  cachedScratchRoughnessCanvas = canvas;
  return canvas;
}

/**
 * Generates a reusable transparent scratch/scuff overlay canvas with bright metallic
 * scrapes and dark recessed hairlines for both 3D diffuse blending and .MP4 overlays.
 */
export function getVintageScratchOverlayCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedOverlayCanvas) return cachedOverlayCanvas;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createSeededRandom(19861224);

  for (let i = 0; i < 42; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 34;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    const bright = rand() > 0.45;
    grad.addColorStop(0, bright ? 'rgba(245, 240, 228, 0.22)' : 'rgba(20, 16, 12, 0.24)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 165;
    const angle = (rand() - 0.5) * Math.PI * 0.96;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const isMajor = rand() > 0.72;
    const isLight = rand() > 0.34;
    const width = isMajor ? 1.5 + rand() * 1.9 : 0.7 + rand() * 1.0;

    if (isMajor && isLight) {
      ctx.strokeStyle = 'rgba(18, 14, 10, 0.38)';
      ctx.lineWidth = width + 0.9;
      ctx.beginPath();
      ctx.moveTo(x + 1, y + 1);
      ctx.lineTo(x + dx + 1, y + dy + 1);
      ctx.stroke();
    }

    ctx.strokeStyle = isLight
      ? `rgba(255, 250, 238, ${isMajor ? 0.55 + rand() * 0.32 : 0.28 + rand() * 0.28})`
      : `rgba(22, 16, 12, ${isMajor ? 0.58 + rand() * 0.28 : 0.3 + rand() * 0.28})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();

    if (x + dx > size || x + dx < 0 || y + dy > size || y + dy < 0) {
      const ox = x + dx > size ? -size : x + dx < 0 ? size : 0;
      const oy = y + dy > size ? -size : y + dy < 0 ? size : 0;
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.lineTo(x + dx + ox, y + dy + oy);
      ctx.stroke();
    }
  }

  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.6 + rand() * 1.9;
    ctx.fillStyle =
      rand() > 0.42
        ? `rgba(252, 245, 228, ${0.24 + rand() * 0.32})`
        : `rgba(20, 14, 10, ${0.26 + rand() * 0.34})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedOverlayCanvas = canvas;
  return canvas;
}

export function getVintageScratchOverlayDataUrl(): string | null {
  if (cachedOverlayDataUrl) return cachedOverlayDataUrl;
  const canvas = getVintageScratchOverlayCanvas();
  if (!canvas) return null;
  try {
    cachedOverlayDataUrl = canvas.toDataURL('image/png');
    return cachedOverlayDataUrl;
  } catch {
    return null;
  }
}

function getOrCreateNeutralScratchCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedNeutralScratchCanvas) return cachedNeutralScratchCanvas;
  const overlay = getVintageScratchOverlayCanvas();
  if (!overlay) return null;

  const canvas = document.createElement('canvas');
  canvas.width = overlay.width;
  canvas.height = overlay.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(overlay, 0, 0);

  cachedNeutralScratchCanvas = canvas;
  return canvas;
}

function createFreshTiledTexture(
  sourceCanvas: HTMLCanvasElement | null,
  colorSpace: THREE.ColorSpace
): THREE.CanvasTexture | null {
  if (!sourceCanvas) return null;
  const tex = new THREE.CanvasTexture(sourceCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = colorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createScratchedDiffuseMap(
  origMap: THREE.Texture,
  scratchAlpha: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const overlay = getVintageScratchOverlayCanvas();
  const img = origMap.image as
    | (HTMLImageElement & { naturalWidth?: number; naturalHeight?: number })
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  if (!overlay || !img) return null;

  try {
    const srcW = Number(
      ('naturalWidth' in img ? img.naturalWidth : 0) ||
        ('width' in img ? img.width : 0) ||
        0
    );
    const srcH = Number(
      ('naturalHeight' in img ? img.naturalHeight : 0) ||
        ('height' in img ? img.height : 0) ||
        0
    );
    if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || srcW < 1 || srcH < 1) {
      return null;
    }

    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(32, Math.round(srcW * scale));
    const h = Math.max(32, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(0.92, scratchAlpha));
    const pattern = ctx.createPattern(overlay, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.drawImage(overlay, 0, 0, w, h);
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = origMap.wrapS ?? THREE.RepeatWrapping;
    tex.wrapT = origMap.wrapT ?? THREE.RepeatWrapping;
    if (origMap.repeat) tex.repeat.copy(origMap.repeat);
    if (origMap.offset) tex.offset.copy(origMap.offset);
    if (origMap.center) tex.center.copy(origMap.center);
    if (Number.isFinite(origMap.rotation)) tex.rotation = origMap.rotation;
    tex.flipY = Boolean(origMap.flipY);
    tex.colorSpace = origMap.colorSpace || THREE.SRGBColorSpace;
    tex.anisotropy = Math.max(1, Number(origMap.anisotropy) || 1);
    tex.needsUpdate = true;
    return tex;
  } catch {
    // Tainted/closed ImageBitmap or unreadable texture: skip diffuse overlay safely
    return null;
  }
}

const ANTIQUE_PATINA_COLOR = new THREE.Color(0xb8a07a);

/**
 * Applies independent antique aging (patina/oxidation) and visible surface scratches
 * onto a cloned/owned 3D exhibit. Each call allocates its own lightweight CanvasTextures
 * backed by cached canvases so disposing one scene never corrupts another.
 */
export function applyVintageWearToObject3D(
  root: THREE.Object3D,
  wearPercent: number,
  scratchPercent = 0
): void {
  const clampedWear = Math.max(0, Math.min(100, Number(wearPercent) || 0));
  const clampedScratch = Math.max(0, Math.min(100, Number(scratchPercent) || 0));
  if (clampedWear <= 0 && clampedScratch <= 0) return;

  try {
    const t = clampedWear / 100;
    const s = clampedScratch / 100;

    // Fresh per-instance textures so scene unmount .dispose() never kills cached globals
    const bumpTex =
      s > 0 ? createFreshTiledTexture(getOrCreateScratchesBumpCanvas(), THREE.NoColorSpace) : null;
    const roughTex =
      s > 0 ? createFreshTiledTexture(getOrCreateScratchRoughnessCanvas(), THREE.NoColorSpace) : null;
    const neutralScratchMap =
      s >= 0.12
        ? createFreshTiledTexture(getOrCreateNeutralScratchCanvas(), THREE.SRGBColorSpace)
        : null;

    const clonedMaterialMap = new Map<THREE.Material, THREE.Material>();
    const scratchedMapCache = new Map<string, THREE.CanvasTexture | null>();

    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;

      const hasUv = Boolean(mesh.geometry?.attributes?.uv);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats = mats.map((rawMat) => {
        try {
          if (!(rawMat instanceof THREE.MeshStandardMaterial)) {
            return rawMat;
          }
          if (rawMat.transparent && rawMat.opacity < 0.65) {
            return rawMat;
          }
          if (rawMat.userData?.__vintageWearApplied) {
            return rawMat;
          }

          const existingClone = clonedMaterialMap.get(rawMat);
          if (existingClone) return existingClone;

          const mat = rawMat.clone();
          mat.userData = { ...mat.userData, __vintageWearApplied: true };

          // 1. Aging / Patina (independent from scratches)
          if (t > 0) {
            if (mat.color) {
              mat.color.lerp(ANTIQUE_PATINA_COLOR, t * 0.34);
            }
            mat.roughness = THREE.MathUtils.clamp(mat.roughness + t * 0.22, 0.15, 0.98);
            if (mat.metalness > 0.08) {
              mat.metalness = THREE.MathUtils.clamp(mat.metalness * (1 - t * 0.2), 0.05, 1);
            }
            mat.envMapIntensity = Math.max(0.28, (mat.envMapIntensity ?? 1) * (1 - t * 0.24));
          }

          // 2. Visible Surface Scratches (independent from aging)
          if (s > 0 && hasUv) {
            if (bumpTex && !mat.bumpMap) {
              mat.bumpMap = bumpTex;
              mat.bumpScale = 0.024 + s * 0.095;
            }
            if (roughTex && !mat.roughnessMap) {
              mat.roughnessMap = roughTex;
            }
            if (mat.map) {
              const cacheKey = `${mat.map.uuid}`;
              let scratchedTex = scratchedMapCache.get(cacheKey);
              if (scratchedTex === undefined) {
                scratchedTex = createScratchedDiffuseMap(
                  mat.map,
                  Math.min(0.92, s * 0.88)
                );
                scratchedMapCache.set(cacheKey, scratchedTex);
              }
              if (scratchedTex) {
                mat.map = scratchedTex;
              }
            } else if (neutralScratchMap) {
              mat.map = neutralScratchMap;
            }
          }

          mat.needsUpdate = true;
          clonedMaterialMap.set(rawMat, mat);
          return mat;
        } catch {
          return rawMat;
        }
      });

      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
    });
  } catch (err) {
    console.warn('Skipped vintage wear/scratches effect safely:', err);
  }
}
