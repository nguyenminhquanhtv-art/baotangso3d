import * as THREE from 'three';

interface ChipCluster {
  x: number;
  y: number;
  radius: number;
}

interface ChipPolygon {
  points: Array<{ x: number; y: number }>;
  metalShade: number;
  alpha: number;
  hasLightRim: boolean;
}

interface MicroFleck {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rot: number;
  metalShade: number;
  alpha: number;
}

interface FineScratch {
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  width: number;
  alpha: number;
  metalShade: number;
}

interface WearPatternData {
  size: number;
  chips: ChipPolygon[];
  flecks: MicroFleck[];
  scratches: FineScratch[];
}

// Cache ONLY plain data & HTMLCanvasElements globally (never shared THREE.CanvasTexture instances),
// because MuseumViewer3D disposes every texture attached to its scene on unmount.
let cachedPatternData: WearPatternData | null = null;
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

/**
 * Builds one shared deterministic map of clustered paint chips, micro-flakes,
 * and sparse fine hairline scratches so color, roughness, and bump layers align 1:1.
 */
function getWearPatternData(): WearPatternData {
  if (cachedPatternData) return cachedPatternData;

  const size = 512;
  const rand = createSeededRandom(19750430);

  // Cluster wear organically in realistic patches (leaving clean untouched resting areas)
  const clusters: ChipCluster[] = [];
  for (let i = 0; i < 14; i++) {
    clusters.push({
      x: rand() * size,
      y: rand() * size,
      radius: 18 + rand() * 48,
    });
  }

  const pickClusterPoint = (spread = 1): { x: number; y: number } => {
    const c = clusters[Math.floor(rand() * clusters.length)];
    const a = rand() * Math.PI * 2;
    const d = Math.pow(rand(), 0.72) * c.radius * spread;
    return {
      x: (c.x + Math.cos(a) * d + size) % size,
      y: (c.y + Math.sin(a) * d + size) % size,
    };
  };

  // Irregular jagged polygons simulating flaked/chipped paint revealing bare metal
  const chips: ChipPolygon[] = [];
  for (let i = 0; i < 64; i++) {
    const center = pickClusterPoint(0.95);
    const verts = 6 + Math.floor(rand() * 5);
    const baseRx = 3 + rand() * 11;
    const baseRy = baseRx * (0.38 + rand() * 0.65);
    const rot = rand() * Math.PI * 2;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const points: Array<{ x: number; y: number }> = [];

    for (let v = 0; v < verts; v++) {
      const theta = (v / verts) * Math.PI * 2 + (rand() - 0.5) * 0.42;
      const jag = 0.55 + rand() * 0.78;
      const lx = Math.cos(theta) * baseRx * jag;
      const ly = Math.sin(theta) * baseRy * jag;
      points.push({
        x: center.x + lx * cosR - ly * sinR,
        y: center.y + lx * sinR + ly * cosR,
      });
    }

    chips.push({
      points,
      metalShade: Math.round(148 + rand() * 58), // dull aluminum / worn gunmetal
      alpha: 0.72 + rand() * 0.25,
      hasLightRim: rand() > 0.35,
    });
  }

  // Tiny chipped pinholes / paint flecks clustered around the larger chips
  const flecks: MicroFleck[] = [];
  for (let i = 0; i < 240; i++) {
    const pt = pickClusterPoint(1.3);
    flecks.push({
      x: pt.x,
      y: pt.y,
      rx: 0.6 + rand() * 2.1,
      ry: 0.45 + rand() * 1.4,
      rot: rand() * Math.PI,
      metalShade: Math.round(145 + rand() * 68),
      alpha: 0.58 + rand() * 0.36,
    });
  }

  // Sparse, delicate hairline surface scratches (never thick spiderweb veins)
  const scratches: FineScratch[] = [];
  for (let i = 0; i < 58; i++) {
    const start = rand() > 0.28 ? pickClusterPoint(1.25) : { x: rand() * size, y: rand() * size };
    const len = 12 + rand() * 58;
    const angle = (rand() - 0.5) * Math.PI * 1.8;
    const endX = start.x + Math.cos(angle) * len;
    const endY = start.y + Math.sin(angle) * len;
    const bend = (rand() - 0.5) * 8;
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    scratches.push({
      x1: start.x,
      y1: start.y,
      cx: (start.x + endX) * 0.5 + nx * bend,
      cy: (start.y + endY) * 0.5 + ny * bend,
      x2: endX,
      y2: endY,
      width: 0.45 + rand() * 0.55,
      alpha: 0.45 + rand() * 0.42,
      metalShade: Math.round(170 + rand() * 55),
    });
  }

  cachedPatternData = { size, chips, flecks, scratches };
  return cachedPatternData;
}

function tracePolyPath(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
  ox = 0,
  oy = 0
) {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x + ox, points[0].y + oy);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x + ox, points[i].y + oy);
  }
  ctx.closePath();
}

function getTileOffsets(x: number, y: number, margin: number, size: number): Array<[number, number]> {
  const offs: Array<[number, number]> = [[0, 0]];
  if (x < margin) offs.push([size, 0]);
  if (x > size - margin) offs.push([-size, 0]);
  if (y < margin) offs.push([0, size]);
  if (y > size - margin) offs.push([0, -size]);
  return offs;
}

/**
 * Generates the transparent realistic chipped-paint & fine-scratch overlay canvas
 * used for 3D diffuse blending and .MP4 turntable overlays.
 */
export function getVintageScratchOverlayCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedOverlayCanvas) return cachedOverlayCanvas;

  const data = getWearPatternData();
  const { size, chips, flecks, scratches } = data;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 1. Subtle soft scuff streaks around wear clusters
  for (let i = 0; i < Math.min(28, chips.length); i++) {
    const p = chips[i].points[0];
    const r = 8 + (i % 5) * 4;
    const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r);
    grad.addColorStop(0, 'rgba(32, 26, 22, 0.16)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Chipped / peeling paint flakes exposing bare dull metal underneath
  for (const chip of chips) {
    const first = chip.points[0];
    const offsets = getTileOffsets(first.x, first.y, 26, size);
    for (const [ox, oy] of offsets) {
      // Crisp dark primer / shadow lip along the broken paint edge
      ctx.save();
      tracePolyPath(ctx, chip.points, ox + 0.7, oy + 0.7);
      ctx.strokeStyle = `rgba(22, 18, 15, ${(chip.alpha * 0.72).toFixed(2)})`;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Subtle bright lip on opposite rim (peeling paint thickness)
      if (chip.hasLightRim) {
        tracePolyPath(ctx, chip.points, ox - 0.5, oy - 0.5);
        ctx.strokeStyle = `rgba(228, 224, 214, ${(chip.alpha * 0.48).toFixed(2)})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // Exposed matte/satin bare metal interior
      tracePolyPath(ctx, chip.points, ox, oy);
      const s = chip.metalShade;
      ctx.fillStyle = `rgba(${s}, ${Math.min(255, s + 2)}, ${Math.min(255, s + 4)}, ${chip.alpha.toFixed(2)})`;
      ctx.fill();

      // Inner dark oxidation edge inside chip so it sits cleanly recessed below paint
      ctx.strokeStyle = `rgba(46, 42, 38, ${(chip.alpha * 0.46).toFixed(2)})`;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. Clustered tiny paint flecks / micro-chips
  for (const f of flecks) {
    const s = f.metalShade;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    // Tiny dark shadow rim
    ctx.fillStyle = `rgba(24, 20, 16, ${(f.alpha * 0.45).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0.4, 0.4, f.rx + 0.35, f.ry + 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    // Exposed metal fleck
    ctx.fillStyle = `rgba(${s}, ${s + 1}, ${s + 3}, ${f.alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, f.rx, f.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 4. Fine delicate hairline surface scratches (grazed paint exposing bare metal)
  for (const sc of scratches) {
    const s = sc.metalShade;
    ctx.save();
    ctx.lineCap = 'round';
    // Micro recessed edge
    ctx.strokeStyle = `rgba(26, 22, 18, ${(sc.alpha * 0.32).toFixed(2)})`;
    ctx.lineWidth = sc.width + 0.65;
    ctx.beginPath();
    ctx.moveTo(sc.x1 + 0.4, sc.y1 + 0.4);
    ctx.quadraticCurveTo(sc.cx + 0.4, sc.cy + 0.4, sc.x2 + 0.4, sc.y2 + 0.4);
    ctx.stroke();
    // Exposed bright metallic hairline
    ctx.strokeStyle = `rgba(${s}, ${Math.min(255, s + 2)}, ${Math.min(255, s + 4)}, ${sc.alpha.toFixed(2)})`;
    ctx.lineWidth = sc.width;
    ctx.beginPath();
    ctx.moveTo(sc.x1, sc.y1);
    ctx.quadraticCurveTo(sc.cx, sc.cy, sc.x2, sc.y2);
    ctx.stroke();
    ctx.restore();
  }

  cachedOverlayCanvas = canvas;
  return canvas;
}

/**
 * Generates a flat painted surface bump map where ONLY chipped paint flakes and
 * delicate scratches dip slightly inward (zero raised ridges/veins).
 */
function getOrCreateScratchesBumpCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchesBumpCanvas) return cachedScratchesBumpCanvas;

  const { size, chips, flecks, scratches } = getWearPatternData();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Flat untouched top paint layer
  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);

  // Recessed chipped-paint depressions
  for (const chip of chips) {
    const first = chip.points[0];
    const offsets = getTileOffsets(first.x, first.y, 26, size);
    for (const [ox, oy] of offsets) {
      tracePolyPath(ctx, chip.points, ox, oy);
      ctx.fillStyle = '#6f6f6f';
      ctx.fill();
      ctx.strokeStyle = '#555555';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
  }

  for (const f of flecks) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.fillStyle = '#7b7b7b';
    ctx.beginPath();
    ctx.ellipse(0, 0, f.rx, f.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Faintly indented hairline scratches
  for (const sc of scratches) {
    ctx.strokeStyle = '#8b8b8b';
    ctx.lineWidth = sc.width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sc.x1, sc.y1);
    ctx.quadraticCurveTo(sc.cx, sc.cy, sc.x2, sc.y2);
    ctx.stroke();
  }

  cachedScratchesBumpCanvas = canvas;
  return canvas;
}

/**
 * Generates a matching roughness map so exposed bare-metal chips & hairlines
 * glint realistically under museum spotlights while untouched paint stays matte.
 */
function getOrCreateScratchRoughnessCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedScratchRoughnessCanvas) return cachedScratchRoughnessCanvas;

  const { size, chips, flecks, scratches } = getWearPatternData();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Untouched paint (semi-matte)
  ctx.fillStyle = '#bdbdbd';
  ctx.fillRect(0, 0, size, size);

  // Bare exposed metal chips catch crisper specular glints
  for (const chip of chips) {
    const first = chip.points[0];
    const offsets = getTileOffsets(first.x, first.y, 26, size);
    for (const [ox, oy] of offsets) {
      tracePolyPath(ctx, chip.points, ox, oy);
      ctx.fillStyle = '#3d3d3d';
      ctx.fill();
    }
  }

  for (const f of flecks) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.fillStyle = '#4a4a4a';
    ctx.beginPath();
    ctx.ellipse(0, 0, f.rx, f.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const sc of scratches) {
    ctx.strokeStyle = '#383838';
    ctx.lineWidth = sc.width + 0.25;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sc.x1, sc.y1);
    ctx.quadraticCurveTo(sc.cx, sc.cy, sc.x2, sc.y2);
    ctx.stroke();
  }

  cachedScratchRoughnessCanvas = canvas;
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
    ctx.globalAlpha = Math.max(0, Math.min(0.95, scratchAlpha));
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
    return null;
  }
}

const ANTIQUE_PATINA_COLOR = new THREE.Color(0xb8a07a);

/**
 * Applies independent antique aging (patina/oxidation) and realistic chipped-paint
 * surface scratches onto a cloned/owned 3D exhibit. Each call allocates its own
 * lightweight CanvasTextures backed by cached canvases so disposing one scene never corrupts another.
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
      s >= 0.1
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

          // 2. Realistic Chipped Paint & Fine Scratches (subtle paper-thin relief, crisp metal contrast)
          if (s > 0 && hasUv) {
            if (bumpTex && !mat.bumpMap) {
              mat.bumpMap = bumpTex;
              // Keep relief paper-thin so chips look peeled inward rather than raised veins
              mat.bumpScale = 0.004 + s * 0.012;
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
                  Math.min(0.95, 0.12 + s * 0.83)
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
