import * as THREE from 'three';

let cachedScratchesBumpTex: THREE.CanvasTexture | null = null;
let cachedScratchRoughnessTex: THREE.CanvasTexture | null = null;
let cachedOverlayCanvas: HTMLCanvasElement | null = null;
let cachedScratchNeutralBaseTex: THREE.CanvasTexture | null = null;
let cachedOverlayDataUrl: string | null = null;

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getOrCreateScratchesBumpTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchesBumpTex) return cachedScratchesBumpTex;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createSeededRandom(19750430);

  // Neutral mid-gray base height
  ctx.fillStyle = '#888888';
  ctx.fillRect(0, 0, size, size);

  // Crisp brushed wear & deep diagonal scratches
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

    // Wrap across seam edges for clean tiling
    if (x + dx > size || x + dx < 0 || y + dy > size || y + dy < 0) {
      const ox = x + dx > size ? -size : x + dx < 0 ? size : 0;
      const oy = y + dy > size ? -size : y + dy < 0 ? size : 0;
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.lineTo(x + dx + ox, y + dy + oy);
      ctx.stroke();
    }
  }

  // Small surface dings / pits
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cachedScratchesBumpTex = tex;
  return tex;
}

function getOrCreateScratchRoughnessTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchRoughnessTex) return cachedScratchRoughnessTex;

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

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cachedScratchRoughnessTex = tex;
  return tex;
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

  // Scuff patches & wear smudges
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

  // Primary bright metallic scratches + dark recessed edge shadows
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

    // Slight dark shadow line beside major bright scratches for depth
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

    // Seam wrapping for clean tiling on 3D UVs
    if (x + dx > size || x + dx < 0 || y + dy > size || y + dy < 0) {
      const ox = x + dx > size ? -size : x + dx < 0 ? size : 0;
      const oy = y + dy > size ? -size : y + dy < 0 ? size : 0;
      ctx.beginPath();
      ctx.moveTo(x + ox, y + oy);
      ctx.lineTo(x + dx + ox, y + dy + oy);
      ctx.stroke();
    }
  }

  // Tiny chip marks / flecks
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

function getOrCreateNeutralScratchMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchNeutralBaseTex) return cachedScratchNeutralBaseTex;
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedScratchNeutralBaseTex = tex;
  return tex;
}

function createScratchedDiffuseMap(
  origMap: THREE.Texture,
  scratchAlpha: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const overlay = getVintageScratchOverlayCanvas();
  const img = origMap.image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  if (!overlay || !img) return null;

  const srcW =
    (img as HTMLImageElement).naturalWidth ||
    (img as HTMLCanvasElement).width ||
    0;
  const srcH =
    (img as HTMLImageElement).naturalHeight ||
    (img as HTMLCanvasElement).height ||
    0;
  if (!srcW || !srcH) return null;

  const maxDim = 512;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));

  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);

    // Tile overlay cleanly across diffuse texture UV space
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
    tex.wrapS = origMap.wrapS;
    tex.wrapT = origMap.wrapT;
    tex.repeat.copy(origMap.repeat);
    tex.offset.copy(origMap.offset);
    tex.center.copy(origMap.center);
    tex.rotation = origMap.rotation;
    tex.flipY = origMap.flipY;
    tex.colorSpace = origMap.colorSpace || THREE.SRGBColorSpace;
    tex.anisotropy = origMap.anisotropy;
    tex.needsUpdate = true;
    return tex;
  } catch {
    // Tainted/unreadable cross-origin image: fall back safely to bump/roughness scratches
    return null;
  }
}

const ANTIQUE_PATINA_COLOR = new THREE.Color(0xb8a07a);

/**
 * Applies independent antique aging (patina/oxidation) and visible surface scratches
 * onto a cloned/owned 3D exhibit without modifying cached shared templates.
 */
export function applyVintageWearToObject3D(
  root: THREE.Object3D,
  wearPercent: number,
  scratchPercent = 0
): void {
  const clampedWear = Math.max(0, Math.min(100, Number(wearPercent) || 0));
  const clampedScratch = Math.max(0, Math.min(100, Number(scratchPercent) || 0));
  if (clampedWear <= 0 && clampedScratch <= 0) return;

  const t = clampedWear / 100;
  const s = clampedScratch / 100;
  const bumpTex = s > 0 ? getOrCreateScratchesBumpTexture() : null;
  const roughTex = s > 0 ? getOrCreateScratchRoughnessTexture() : null;
  const neutralScratchMap = s > 0 ? getOrCreateNeutralScratchMap() : null;
  const clonedMaterialMap = new Map<THREE.Material, THREE.Material>();
  const scratchedMapCache = new Map<string, THREE.CanvasTexture | null>();

  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;

    const hasUv = Boolean(mesh.geometry?.attributes?.uv);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const nextMats = mats.map((rawMat) => {
      if (!(rawMat instanceof THREE.MeshStandardMaterial)) {
        return rawMat;
      }
      // Leave clear glass panes & pure light-emitting screens untouched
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
            scratchedTex = createScratchedDiffuseMap(mat.map, Math.min(0.92, s * 0.88));
            scratchedMapCache.set(cacheKey, scratchedTex);
          }
          if (scratchedTex) {
            mat.map = scratchedTex;
          }
        } else if (neutralScratchMap && s >= 0.12) {
          mat.map = neutralScratchMap;
        }
      }

      mat.needsUpdate = true;
      clonedMaterialMap.set(rawMat, mat);
      return mat;
    });

    mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
  });
}
