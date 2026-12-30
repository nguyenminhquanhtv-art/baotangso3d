import * as THREE from 'three';

let cachedScratchesBumpTex: THREE.CanvasTexture | null = null;
let cachedScratchRoughnessTex: THREE.CanvasTexture | null = null;
let cachedOverlayCanvas: HTMLCanvasElement | null = null;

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
  ctx.fillStyle = '#8a8a8a';
  ctx.fillRect(0, 0, size, size);

  // Soft mottled oxidation & grime patches
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 44;
    const shade = Math.round(98 + rand() * 68);
    const alpha = 0.06 + rand() * 0.14;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${shade},${shade},${shade},${alpha})`);
    grad.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine brushed wear & diagonal micro-scratches
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 10 + rand() * 96;
    const angle = (rand() - 0.5) * Math.PI * 0.9;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const isDeep = rand() > 0.72;
    ctx.strokeStyle = isDeep
      ? `rgba(26, 26, 26, ${0.32 + rand() * 0.36})`
      : `rgba(222, 222, 222, ${0.18 + rand() * 0.3})`;
    ctx.lineWidth = isDeep ? 1.1 + rand() * 1.4 : 0.6 + rand() * 0.9;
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
  for (let i = 0; i < 280; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.6 + rand() * 2.2;
    const dark = rand() > 0.35;
    ctx.fillStyle = dark
      ? `rgba(38, 38, 38, ${0.22 + rand() * 0.35})`
      : `rgba(215, 215, 215, ${0.18 + rand() * 0.28})`;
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

  // Bright base roughness (matte aged feel) with darker worn streaks
  ctx.fillStyle = '#cfcfcf';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 120; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 14 + rand() * 52;
    const shade = Math.round(150 + rand() * 95);
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${shade},${shade},${shade},0.22)`);
    grad.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 280; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 14 + rand() * 110;
    const angle = (rand() - 0.5) * Math.PI;
    const isShinyScratch = rand() > 0.45;
    ctx.strokeStyle = isShinyScratch
      ? `rgba(85, 85, 85, ${0.28 + rand() * 0.35})`
      : `rgba(248, 248, 248, ${0.26 + rand() * 0.36})`;
    ctx.lineWidth = 0.8 + rand() * 1.6;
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

const ANTIQUE_PATINA_COLOR = new THREE.Color(0xb8a07a);

/**
 * Applies a subtle antique patina, matte oxidation, and procedural micro-scratches
 * onto a cloned/owned 3D exhibit without modifying cached shared textures.
 */
export function applyVintageWearToObject3D(
  root: THREE.Object3D,
  wearPercent: number
): void {
  const clamped = Math.max(0, Math.min(100, Number(wearPercent) || 0));
  if (clamped <= 0) return;

  const t = clamped / 100;
  const bumpTex = getOrCreateScratchesBumpTexture();
  const roughTex = getOrCreateScratchRoughnessTexture();
  const clonedMaterialMap = new Map<THREE.Material, THREE.Material>();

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

      // Gentle antique warm aging tint (keeps original details legible)
      if (mat.color) {
        mat.color.lerp(ANTIQUE_PATINA_COLOR, t * 0.34);
      }

      // Slightly dulled, oxidized vintage finish
      mat.roughness = THREE.MathUtils.clamp(mat.roughness + t * 0.22, 0.15, 0.98);
      if (mat.metalness > 0.08) {
        mat.metalness = THREE.MathUtils.clamp(mat.metalness * (1 - t * 0.2), 0.05, 1);
      }
      mat.envMapIntensity = Math.max(0.28, (mat.envMapIntensity ?? 1) * (1 - t * 0.24));

      // Attach procedural micro-scratches only when mesh has UV coordinates
      if (hasUv && bumpTex && !mat.bumpMap) {
        mat.bumpMap = bumpTex;
        mat.bumpScale = 0.008 + t * 0.032;
      }
      if (hasUv && roughTex && !mat.roughnessMap) {
        mat.roughnessMap = roughTex;
      }

      mat.needsUpdate = true;
      clonedMaterialMap.set(rawMat, mat);
      return mat;
    });

    mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
  });
}

/**
 * Generates a reusable transparent scratch/patina overlay canvas for .MP4 turntable exhibits.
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

  // Fine hairline scratches & soft dust flecks
  for (let i = 0; i < 110; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 18 + rand() * 140;
    const angle = (rand() - 0.5) * Math.PI * 0.95;
    const light = rand() > 0.4;
    ctx.strokeStyle = light
      ? `rgba(255, 244, 214, ${0.14 + rand() * 0.24})`
      : `rgba(30, 20, 10, ${0.16 + rand() * 0.28})`;
    ctx.lineWidth = 0.6 + rand() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  for (let i = 0; i < 200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.5 + rand() * 1.6;
    ctx.fillStyle =
      rand() > 0.45
        ? `rgba(246, 224, 180, ${0.12 + rand() * 0.2})`
        : `rgba(32, 22, 12, ${0.15 + rand() * 0.26})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedOverlayCanvas = canvas;
  return canvas;
}
