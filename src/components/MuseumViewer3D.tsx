import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  FileText,
  RotateCw,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DEFAULT_PAINTINGS } from '../data/defaultMuseumData';
import { formatBytes, resolveDriveMediaFallbackUrl, resolveDriveMediaUrl } from '../lib/driveService';
import { setBackgroundPrefetchPaused } from '../lib/assetPrefetcher';
import {
  classifyExternal3dUrl,
  getExhibitExternal3dUrl,
  getExhibitFrontYawDeg,
  getExhibitScratchLevel,
  getExhibitTurntableOffset,
  getExhibitVintageWear,
  isHiddenInternalCustomField,
  resolveExhibitAutoRotate,
} from '../lib/external3d';
import { loadGlbArrayBufferWithChunks } from '../lib/glbLoader';
import {
  LIGHTING_PRESETS,
  LIGHTING_PRESET_ORDER,
  computeViewerLighting,
  resolveExhibitBaseLighting,
} from '../lib/lightingPresets';
import { buildProceduralExhibit } from '../three/proceduralExhibits';
import { applyVintageWearToObject3D } from '../three/vintageWear';
import {
  ExhibitLightingPreset,
  GalleryPainting,
  MuseumExhibit,
  MuseumSettings,
  TextStyleConfig,
} from '../types/museum';
import { TurntableVideoStage } from './TurntableVideoStage';

interface MuseumViewer3DProps {
  exhibit: MuseumExhibit;
  defaultPaintings: GalleryPainting[];
  lightingSettings: Pick<
    MuseumSettings,
    | 'lightingPreset'
    | 'lightingExposure'
    | 'lightingKeyIntensity'
    | 'lightingAmbientIntensity'
    | 'lightingWarmth'
    | 'exhibitLightingCustomEnabled'
    | 'exhibitLightingPreset'
    | 'exhibitLightingExposure'
    | 'exhibitLightingKeyIntensity'
    | 'exhibitLightingAmbientIntensity'
    | 'exhibitLightingWarmth'
    | 'exhibitDefaultAutoRotate'
  >;
  origin?: 'lobby' | 'exhibits';
  isMusicPlaying: boolean;
  onToggleMusic: () => void;
  onClose: () => void;
  isGuidedTourActive?: boolean;
}

const _camTargetPos = new THREE.Vector3();
const _orbitTarget = new THREE.Vector3();

let cachedSoftwareGlViewer: boolean | null = null;
function detectSoftwareGl(): boolean {
  if (cachedSoftwareGlViewer !== null) return cachedSoftwareGlViewer;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) {
      cachedSoftwareGlViewer = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGlViewer = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareGlViewer;
  } catch {
    cachedSoftwareGlViewer = true;
    return true;
  }
}

let cachedMobileDeviceViewer: boolean | null = null;
function detectMobileDevice(): boolean {
  if (cachedMobileDeviceViewer !== null) return cachedMobileDeviceViewer;
  if (typeof navigator === 'undefined') {
    cachedMobileDeviceViewer = false;
    return false;
  }
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Zalo|FBAN|FBAV|Line/i.test(ua)) {
    cachedMobileDeviceViewer = true;
    return true;
  }
  try {
    cachedMobileDeviceViewer = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    return cachedMobileDeviceViewer;
  } catch {
    cachedMobileDeviceViewer = false;
    return false;
  }
}

function isLegacyIOSViewer(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const m = ua.match(/OS\s+(\d+)[_\d]*/i);
    const major = m ? Number(m[1]) : 99;
    return Number.isFinite(major) && major <= 15;
  }
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
    const v = ua.match(/Version\/(\d+)/i);
    const major = v ? Number(v[1]) : 99;
    return Number.isFinite(major) && major <= 15;
  }
  return false;
}

function clampGltfModelTextures(root: THREE.Object3D, maxDim: number, maxAniso: number): void {
  const seenTextures = new Set<THREE.Texture>();
  const mapKeys: Array<keyof THREE.MeshStandardMaterial> = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'bumpMap',
    'alphaMap',
  ];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      for (const key of mapKeys) {
        const tex = std[key] as THREE.Texture | null | undefined;
        if (!tex || seenTextures.has(tex)) continue;
        seenTextures.add(tex);
        tex.anisotropy = Math.min(tex.anisotropy || 1, maxAniso);
        const img = tex.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; close?: () => void } | undefined;
        if (!img) continue;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (w > 0 && h > 0 && Math.max(w, h) > maxDim) {
          const scale = maxDim / Math.max(w, h);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            try {
              ctx.drawImage(img as CanvasImageSource, 0, 0, canvas.width, canvas.height);
              tex.image = canvas;
              tex.needsUpdate = true;
              if (!isLegacyIOSViewer() && typeof img.close === 'function') {
                img.close();
              }
            } catch {
              // ignore non-drawable image sources
            }
          }
        }
      }
    }
  });
}

function downscaleTextureSource(
  img: HTMLImageElement,
  maxDim: number
): HTMLImageElement | HTMLCanvasElement {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h || Math.max(w, h) <= maxDim) {
    return img;
  }
  const scale = maxDim / Math.max(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return img;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function createMarbleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b1815';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 22; i++) {
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(200, 157, 84, 0.16)' : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    let x = (i * 47) % 512;
    let y = 0;
    ctx.moveTo(x, y);
    while (y < 512) {
      y += 32;
      x += Math.sin(y * 0.03 + i) * 24;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function drawPlaqueCanvas(
  ctx: CanvasRenderingContext2D,
  title: string,
  code: string,
  titleStyle?: TextStyleConfig,
  codeStyle?: TextStyleConfig
) {
  const grad = ctx.createLinearGradient(0, 0, 640, 192);
  grad.addColorStop(0, '#c89d54');
  grad.addColorStop(0.5, '#e2bd78');
  grad.addColorStop(1, '#9c7330');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 192);

  ctx.strokeStyle = '#3a2709';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, 616, 168);

  const safeTitle = (title || '').normalize('NFC');
  const safeCode = (code || '').normalize('NFC');

  ctx.fillStyle = titleStyle?.color || '#1b1206';
  const tSize = Math.max(18, Math.min(48, titleStyle?.fontSize ?? 34));
  ctx.font = `bold ${tSize}px "Cormorant Garamond", "Times New Roman", "Noto Serif", serif`;
  ctx.textAlign = 'center';
  const truncated = safeTitle.length > 34 ? `${safeTitle.slice(0, 32)}…` : safeTitle;
  ctx.fillText(truncated, 320, 82);

  const cSize = Math.max(12, Math.min(34, codeStyle?.fontSize ?? 22));
  ctx.font = `600 ${cSize}px "JetBrains Mono", monospace`;
  ctx.fillStyle = codeStyle?.color || '#3c290c';
  ctx.fillText(safeCode, 320, 134);
}

function createPlaqueCanvasTexture(
  title: string,
  code: string,
  titleStyle?: TextStyleConfig,
  codeStyle?: TextStyleConfig
): { texture: THREE.CanvasTexture; redraw: () => void } {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  drawPlaqueCanvas(ctx, title, code, titleStyle, codeStyle);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return {
    texture,
    redraw: () => {
      drawPlaqueCanvas(ctx, title, code, titleStyle, codeStyle);
      texture.needsUpdate = true;
    },
  };
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const normalized = (text || '').normalize('NFC').trim();
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const normalized = (text || '').normalize('NFC').trim();
  if (ctx.measureText(normalized).width <= maxWidth) return normalized;
  let out = normalized;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out.trimEnd()}…`;
}

function drawExhibitInfoBoardCanvas(
  ctx: CanvasRenderingContext2D,
  exhibit: MuseumExhibit
) {
  const W = 2048;
  const H = 2240;

  // Brushed gilded gold plate background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#f3da91');
  bgGrad.addColorStop(0.28, '#e3be66');
  bgGrad.addColorStop(0.55, '#efd386');
  bgGrad.addColorStop(0.82, '#cfa045');
  bgGrad.addColorStop(1, '#e7c46e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle soft highlight glow near center-top
  const radialGlow = ctx.createRadialGradient(W * 0.45, H * 0.25, 80, W * 0.5, H * 0.45, W * 0.72);
  radialGlow.addColorStop(0, 'rgba(255, 248, 214, 0.36)');
  radialGlow.addColorStop(0.6, 'rgba(255, 242, 196, 0.08)');
  radialGlow.addColorStop(1, 'rgba(90, 55, 10, 0.16)');
  ctx.fillStyle = radialGlow;
  ctx.fillRect(0, 0, W, H);

  // Subtle horizontal brushed-gold micro grain
  for (let y = 0; y < H; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(255, 250, 220, 0.06)' : 'rgba(92, 56, 12, 0.045)';
    ctx.fillRect(0, y, W, 2);
  }

  // Engraved museum double border
  ctx.strokeStyle = '#3d2409';
  ctx.lineWidth = 14;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  ctx.strokeStyle = '#6c4516';
  ctx.lineWidth = 5;
  ctx.strokeRect(68, 68, W - 136, H - 136);

  // Corner engraved diamonds
  const corners: Array<[number, number]> = [
    [68, 68],
    [W - 68, 68],
    [W - 68, H - 68],
    [68, H - 68],
  ];
  ctx.fillStyle = '#3d2409';
  for (const [cx, cy] of corners) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-11, -11, 22, 22);
    ctx.restore();
  }

  const padX = 116;
  const contentW = W - padX * 2;
  let cursorY = 128;

  // Accession code & category tag
  const tagText = `${(exhibit.accessionCode || 'HIỆN VẬT').normalize('NFC')}  ·  ${(
    exhibit.category || 'BẢO TÀNG SỐ'
  ).normalize('NFC')}`.toUpperCase();
  ctx.fillStyle = '#4e2f0b';
  ctx.font = '700 40px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(truncateCanvasText(ctx, tagText, contentW), padX, cursorY);
  cursorY += 68;

  // Exhibit Title (1-3 lines, large high-legibility serif)
  const titleText = (exhibit.title || 'Hiện vật trưng bày').normalize('NFC');
  let titleFontSize = 96;
  ctx.font = `700 ${titleFontSize}px "Cormorant Garamond", "Times New Roman", Georgia, serif`;
  let titleLines = wrapCanvasLines(ctx, titleText, contentW);
  if (titleLines.length > 2) {
    titleFontSize = 78;
    ctx.font = `700 ${titleFontSize}px "Cormorant Garamond", "Times New Roman", Georgia, serif`;
    titleLines = wrapCanvasLines(ctx, titleText, contentW).slice(0, 3);
  }
  ctx.fillStyle = '#150b02';
  const titleLineH = Math.round(titleFontSize * 1.15);
  for (const line of titleLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += titleLineH;
  }
  cursorY += 24;

  // Ornamental engraved rule with center diamond
  ctx.strokeStyle = '#5f3b12';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(padX, cursorY);
  ctx.lineTo(W / 2 - 30, cursorY);
  ctx.moveTo(W / 2 + 30, cursorY);
  ctx.lineTo(W - padX, cursorY);
  ctx.stroke();

  ctx.save();
  ctx.translate(W / 2, cursorY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#4e2f0b';
  ctx.fillRect(-10, -10, 20, 20);
  ctx.restore();
  cursorY += 48;

  // Collect metadata specifications (bottom-up reservation)
  const specs: Array<{ label: string; value: string }> = [
    { label: 'Phân loại', value: exhibit.category || 'Hiện vật' },
    { label: 'Niên đại', value: exhibit.era || 'Đang cập nhật' },
  ];
  if (exhibit.manufacturer && exhibit.manufacturer.trim()) {
    specs.push({ label: 'Hãng chế tạo', value: exhibit.manufacturer });
  }
  for (const cf of exhibit.customFields || []) {
    if (isHiddenInternalCustomField(cf.key)) continue;
    if (cf.value && cf.value.trim()) {
      specs.push({ label: cf.label || cf.key, value: cf.value });
    }
  }
  const visibleSpecs = specs.slice(0, 6);
  const cols = visibleSpecs.length <= 2 ? Math.max(1, visibleSpecs.length) : 2;
  const rows = Math.ceil(visibleSpecs.length / cols);
  const rowH = 148;
  const specPanelPadY = 30;
  const specPanelH = rows * rowH + specPanelPadY * 2;
  const specPanelBottom = H - 102;
  const specPanelTop = specPanelBottom - specPanelH;

  // Auto-fit description inside remaining vertical region with bold, large fonts
  const descAvailH = Math.max(240, specPanelTop - 40 - cursorY);
  const descText = (exhibit.description || '').normalize('NFC');
  const candidateSizes = [62, 56, 50, 44, 38];
  let chosenFont = 38;
  let descLines: string[] = [];

  for (const size of candidateSizes) {
    ctx.font = `500 ${size}px "Be Vietnam Pro", "Inter", system-ui, sans-serif`;
    const wrapped = wrapCanvasLines(ctx, descText, contentW);
    const lineH = Math.round(size * 1.42);
    if (wrapped.length * lineH <= descAvailH) {
      chosenFont = size;
      descLines = wrapped;
      break;
    }
    if (size === candidateSizes[candidateSizes.length - 1]) {
      chosenFont = size;
      const maxLines = Math.max(3, Math.floor(descAvailH / lineH));
      descLines = wrapped.slice(0, maxLines);
      if (wrapped.length > maxLines && descLines.length > 0) {
        descLines[descLines.length - 1] = truncateCanvasText(
          ctx,
          `${descLines[descLines.length - 1].replace(/[…\s]+$/, '')}…`,
          contentW
        );
      }
    }
  }

  ctx.fillStyle = '#201304';
  ctx.font = `500 ${chosenFont}px "Be Vietnam Pro", "Inter", system-ui, sans-serif`;
  const descLineH = Math.round(chosenFont * 1.42);
  for (const line of descLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += descLineH;
  }

  // Draw bottom recessed gold/bronze specifications plate
  ctx.fillStyle = 'rgba(62, 37, 8, 0.095)';
  ctx.fillRect(padX, specPanelTop, contentW, specPanelH);

  ctx.strokeStyle = '#654014';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(padX, specPanelTop);
  ctx.lineTo(padX + contentW, specPanelTop);
  ctx.stroke();

  if (cols === 2) {
    ctx.strokeStyle = 'rgba(95, 59, 18, 0.35)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(padX + contentW / 2, specPanelTop + 22);
    ctx.lineTo(padX + contentW / 2, specPanelBottom - 22);
    ctx.stroke();
  }

  const colW = contentW / cols;
  visibleSpecs.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = padX + col * colW + (col === 1 ? 36 : 26);
    const cellY = specPanelTop + specPanelPadY + row * rowH;
    const maxCellW = colW - 62;

    ctx.fillStyle = '#4f300b';
    ctx.font = '700 34px "JetBrains Mono", monospace';
    ctx.fillText(
      truncateCanvasText(ctx, item.label.normalize('NFC').toUpperCase(), maxCellW),
      cellX,
      cellY
    );

    ctx.fillStyle = '#150b02';
    ctx.font = '700 48px "Be Vietnam Pro", "Inter", system-ui, sans-serif';
    ctx.fillText(
      truncateCanvasText(ctx, item.value.normalize('NFC'), maxCellW),
      cellX,
      cellY + 48
    );
  });
}

function createExhibitInfoBoardTexture(
  exhibit: MuseumExhibit,
  compactMobile = false
): { texture: THREE.CanvasTexture; redraw: () => void } {
  const scale = compactMobile ? 0.5 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(2048 * scale);
  canvas.height = Math.round(2240 * scale);
  const ctx = canvas.getContext('2d')!;
  const render = () => {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawExhibitInfoBoardCanvas(ctx, exhibit);
  };
  render();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return {
    texture,
    redraw: () => {
      render();
      texture.needsUpdate = true;
    },
  };
}

function createFullCrimsonCarpetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#731212';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 6500; i++) {
    const x = (i * 79) % 512;
    const y = (i * 193) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(138, 22, 22, 0.14)' : 'rgba(54, 7, 7, 0.16)';
    ctx.fillRect(x, y, 2, 2);
  }

  const cell = 64;
  ctx.strokeStyle = 'rgba(201, 154, 70, 0.16)';
  ctx.lineWidth = 1.6;
  for (let gx = -cell; gx <= 512 + cell; gx += cell) {
    for (let gy = -cell; gy <= 512 + cell; gy += cell) {
      ctx.beginPath();
      ctx.moveTo(gx + cell / 2, gy + 5);
      ctx.lineTo(gx + cell - 5, gy + cell / 2);
      ctx.lineTo(gx + cell / 2, gy + cell - 5);
      ctx.lineTo(gx + 5, gy + cell / 2);
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = 'rgba(218, 173, 88, 0.18)';
      ctx.beginPath();
      ctx.arc(gx + cell / 2, gy + cell / 2, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  return tex;
}

function createGoldCarpetBorderTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#731212';
  ctx.fillRect(0, 0, 256, 256);

  const outerGold = ctx.createLinearGradient(0, 0, 34, 0);
  outerGold.addColorStop(0, '#a67626');
  outerGold.addColorStop(0.5, '#f2cf7e');
  outerGold.addColorStop(1, '#c89b42');
  ctx.fillStyle = outerGold;
  ctx.fillRect(0, 0, 34, 256);

  ctx.fillStyle = '#4e0a0a';
  ctx.fillRect(34, 0, 14, 256);

  ctx.fillStyle = '#620e0e';
  ctx.fillRect(48, 0, 102, 256);

  ctx.strokeStyle = '#e7c16b';
  ctx.lineWidth = 7;
  const step = 64;
  for (let y = 0; y < 256; y += step) {
    ctx.beginPath();
    ctx.moveTo(64, y + 6);
    ctx.lineTo(132, y + 6);
    ctx.lineTo(132, y + 44);
    ctx.lineTo(94, y + 44);
    ctx.lineTo(94, y + 24);
    ctx.lineTo(114, y + 24);
    ctx.moveTo(64, y + 58);
    ctx.lineTo(132, y + 58);
    ctx.stroke();
  }

  const innerGold = ctx.createLinearGradient(150, 0, 178, 0);
  innerGold.addColorStop(0, '#c89b42');
  innerGold.addColorStop(0.5, '#f6d586');
  innerGold.addColorStop(1, '#9e7022');
  ctx.fillStyle = innerGold;
  ctx.fillRect(150, 0, 28, 256);

  ctx.fillStyle = '#4a0909';
  ctx.fillRect(178, 0, 14, 256);

  ctx.fillStyle = '#e6c069';
  ctx.fillRect(192, 0, 7, 256);

  const fadeGrad = ctx.createLinearGradient(199, 0, 256, 0);
  fadeGrad.addColorStop(0, '#620e0e');
  fadeGrad.addColorStop(1, '#731212');
  ctx.fillStyle = fadeGrad;
  ctx.fillRect(199, 0, 57, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createRadialShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

export const MuseumViewer3D: React.FC<MuseumViewer3DProps> = ({
  exhibit,
  defaultPaintings,
  lightingSettings,
  origin = 'exhibits',
  isMusicPlaying,
  onToggleMusic,
  onClose,
  isGuidedTourActive = false,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const exhibitBaseLighting = useMemo(
    () => resolveExhibitBaseLighting(lightingSettings),
    [
      lightingSettings.lightingPreset,
      lightingSettings.lightingExposure,
      lightingSettings.lightingKeyIntensity,
      lightingSettings.lightingAmbientIntensity,
      lightingSettings.lightingWarmth,
      lightingSettings.exhibitLightingCustomEnabled,
      lightingSettings.exhibitLightingPreset,
      lightingSettings.exhibitLightingExposure,
      lightingSettings.exhibitLightingKeyIntensity,
      lightingSettings.exhibitLightingAmbientIntensity,
      lightingSettings.exhibitLightingWarmth,
    ]
  );
  const exhibitBaseLightingRef = useRef(exhibitBaseLighting);
  exhibitBaseLightingRef.current = exhibitBaseLighting;

  const configuredPreset: ExhibitLightingPreset =
    exhibit.lightingPreset && exhibit.lightingPreset !== 'inherit'
      ? exhibit.lightingPreset
      : exhibitBaseLighting.lightingPreset;

  const hasGlbModel = Boolean(exhibit.glbUrl && exhibit.glbUrl.trim().length > 0);
  const hasTurntableVideo =
    !hasGlbModel && Boolean(exhibit.turntableVideoUrl && exhibit.turntableVideoUrl.trim().length > 0);
  const external3dInfo = useMemo(
    () => classifyExternal3dUrl(getExhibitExternal3dUrl(exhibit)),
    [exhibit]
  );
  const hasExternal3dOnly = !hasGlbModel && !hasTurntableVideo && Boolean(external3dInfo);
  const turntableOffset = useMemo(() => getExhibitTurntableOffset(exhibit), [exhibit]);
  const vintageWear = useMemo(() => getExhibitVintageWear(exhibit), [exhibit]);
  const scratchLevel = useMemo(() => getExhibitScratchLevel(exhibit), [exhibit]);
  const frontYawDeg = useMemo(() => getExhibitFrontYawDeg(exhibit), [exhibit]);

  const defaultExhibitAutoRotate = useMemo(
    () => resolveExhibitAutoRotate(exhibit, lightingSettings.exhibitDefaultAutoRotate !== false),
    [exhibit, lightingSettings.exhibitDefaultAutoRotate]
  );

  const [autoRotate, setAutoRotate] = useState(
    isGuidedTourActive || defaultExhibitAutoRotate
  );
  const [turntableZoom, setTurntableZoom] = useState(1);
  const [activePreset, setActivePreset] = useState<ExhibitLightingPreset>(configuredPreset);
  const [usePresetDefaults, setUsePresetDefaults] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [loadProgress, setLoadProgress] = useState<number | null>(exhibit.glbUrl ? 5 : null);
  const [loadStats, setLoadStats] = useState<{ loaded: number; total: number; speedBps?: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPainting, setSelectedPainting] = useState<{
    painting: GalleryPainting;
    index: number;
  } | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [sceneRecoveryKey, setSceneRecoveryKey] = useState(0);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const sceneActionsRef = useRef<{
    focusCenter: (preset?: 'overview' | 'closeup' | 'gallery' | 'info') => void;
    applyLighting: (preset: ExhibitLightingPreset, useRecommended: boolean) => void;
    triggerRender: () => void;
  } | null>(null);

  useEffect(() => {
    setActivePreset(configuredPreset);
    setUsePresetDefaults(false);
    setAutoRotate(isGuidedTourActive || defaultExhibitAutoRotate);
    setTurntableZoom(1);
  }, [configuredPreset, exhibit.id, defaultExhibitAutoRotate, isGuidedTourActive]);

  const paintingsKey = useMemo(() => {
    const src =
      exhibit.paintings && exhibit.paintings.length > 0
        ? exhibit.paintings
        : defaultPaintings.length > 0
        ? defaultPaintings
        : DEFAULT_PAINTINGS;
    return src.map((p) => `${p.title}|${p.imageUrl || ''}|${p.caption || ''}`).join('||');
  }, [exhibit.paintings, defaultPaintings]);

  const paintingsToDisplay = useMemo(
    () =>
      exhibit.paintings && exhibit.paintings.length > 0
        ? exhibit.paintings
        : defaultPaintings.length > 0
        ? defaultPaintings
        : DEFAULT_PAINTINGS,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [paintingsKey]
  );

  useEffect(() => {
    if (hasTurntableVideo || hasExternal3dOnly) return;
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const isMobileDevice = detectMobileDevice();
    const isLegacyIos = isLegacyIOSViewer();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const initialAspect = width / Math.max(1, height);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x110e0c);
    scene.fog = new THREE.FogExp2(0x110e0c, 0.032);

    const computeOverviewFraming = (aspect: number) => {
      const target = new THREE.Vector3(1.36, 1.7, 0.14);
      const baseOffset = new THREE.Vector3(0.12, 0.44, 5.15);
      const scale = aspect < 1.38 ? THREE.MathUtils.clamp(1.38 / Math.max(0.55, aspect), 1.0, 1.85) : 1.0;
      const camPos = target.clone().addScaledVector(baseOffset, scale);
      return { target, camPos };
    };
    const initialFraming = computeOverviewFraming(initialAspect);

    const camera = new THREE.PerspectiveCamera(45, initialAspect, 0.1, 80);
    camera.position.copy(initialFraming.camPos);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl && !isLegacyIos,
        powerPreference: isLegacyIos ? 'default' : 'high-performance',
      });
    } catch {
      setWebglLost(true);
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl || isLegacyIos ? 1 : Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.15 : 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    renderer.shadowMap.enabled = !isSoftwareGl && !isMobileDevice && !isLegacyIos;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const onContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Render loop state & controls initialized before async texture/model callbacks
    const baseYawRad = THREE.MathUtils.degToRad(frontYawDeg);
    const exhibitHolder = new THREE.Group();
    exhibitHolder.position.y = 0.94;
    exhibitHolder.rotation.y = baseYawRad;
    scene.add(exhibitHolder);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(initialFraming.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.45;
    controls.maxDistance = 10.5;
    controls.minPolarAngle = 0.2;
    controls.maxPolarAngle = Math.PI * 0.56;
    controls.enablePan = false;
    controls.update();

    let activeModelUpdate: ((dt: number) => void) | undefined;
    let disposed = false;
    let transitionActive = false;
    let spinAngle = 0;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(clock.getDelta(), 0.05);

        if (autoRotateRef.current && !isSoftwareGl) {
          const spinSpeed = isGuidedTourActive ? 0.36 : 0.42;
          spinAngle += dt * spinSpeed;
          exhibitHolder.rotation.y = baseYawRad + spinAngle;
        }
        if (activeModelUpdate) {
          activeModelUpdate(dt);
        }

        if (transitionActive) {
          const lambda = 5.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, lambda, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _orbitTarget.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _orbitTarget.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _orbitTarget.z, lambda, dt);

          if (
            camera.position.distanceTo(_camTargetPos) < 0.02 &&
            controls.target.distanceTo(_orbitTarget) < 0.02
          ) {
            transitionActive = false;
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || transitionActive || (autoRotateRef.current && !isSoftwareGl))) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    // Studio reflection map via RoomEnvironment (modulated down via scene.environmentIntensity so vintage gear never looks plastic)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.22;
    pmremGenerator.dispose();

    // Lighting rig (<= 3 shadow casters)
    const hemiLight = new THREE.HemisphereLight(0xd6cfc6, 0x2b1d12, 0.34);
    scene.add(hemiLight);

    const shadowMapDim = isMobileDevice ? 512 : 1024;
    const keyLight = new THREE.DirectionalLight(0xffe2b0, 0.95);
    keyLight.position.set(4.4, 7.2, 4.0);
    keyLight.castShadow = !isSoftwareGl && !isMobileDevice;
    keyLight.shadow.mapSize.set(shadowMapDim, shadowMapDim);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffc878, 0.36);
    rimLight.position.set(-5, 4, -4.5);
    scene.add(rimLight);

    const heroSpot = new THREE.SpotLight(0xffdbb0, 13.5, 16, Math.PI / 6.8, 0.78, 1.4);
    heroSpot.position.set(0.1, 6.2, 1.15);
    heroSpot.target.position.set(0, 1.45, 0);
    scene.add(heroSpot);
    scene.add(heroSpot.target);

    // Classical Museum Room Architecture
    const roomGroup = new THREE.Group();
    const maxAniso = Math.min(isMobileDevice ? 2 : 8, renderer.capabilities.getMaxAnisotropy() || 1);

    const floorTex = createFullCrimsonCarpetTexture();
    floorTex.anisotropy = maxAniso;
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.87,
      metalness: 0.03,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    roomGroup.add(floor);

    const goldBorderTex = createGoldCarpetBorderTexture();
    goldBorderTex.anisotropy = maxAniso;
    const goldBorderMat = new THREE.MeshStandardMaterial({
      map: goldBorderTex,
      roughness: 0.56,
      metalness: 0.28,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    // Octagonal gallery walls with walnut wainscoting
    const wallRadius = 8.4;
    const wallCount = 8;
    const wallWidth = 2 * wallRadius * Math.tan(Math.PI / wallCount) + 0.15;
    const upperWallMat = new THREE.MeshStandardMaterial({
      color: 0x241d18,
      roughness: 0.82,
      metalness: 0.05,
    });
    const wainscotMat = new THREE.MeshPhysicalMaterial({
      color: 0x3b2214,
      roughness: 0.42,
      metalness: 0.06,
      clearcoat: 0.45,
    });
    const goldTrimMat = new THREE.MeshPhysicalMaterial({
      color: 0xc99c4a,
      metalness: 0.9,
      roughness: 0.22,
      clearcoat: 0.6,
    });

    const borderOuterZ = 0.15;
    const borderWidth = 0.68;
    const borderInnerZ = borderOuterZ + borderWidth;
    const octHalfTan = Math.tan(Math.PI / wallCount);
    const outerHalfSpan = (wallRadius - borderOuterZ) * octHalfTan + 0.01;
    const innerHalfSpan = (wallRadius - borderInnerZ) * octHalfTan + 0.01;
    const borderGeo = new THREE.BufferGeometry();
    borderGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          -outerHalfSpan, 0.015, borderOuterZ,
          -innerHalfSpan, 0.015, borderInnerZ,
          innerHalfSpan, 0.015, borderInnerZ,
          outerHalfSpan, 0.015, borderOuterZ,
        ],
        3
      )
    );
    borderGeo.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute(
        [
          0, -outerHalfSpan / 0.72,
          1, -innerHalfSpan / 0.72,
          1, innerHalfSpan / 0.72,
          0, outerHalfSpan / 0.72,
        ],
        2
      )
    );
    borderGeo.setIndex([0, 1, 2, 0, 2, 3]);
    borderGeo.computeVertexNormals();

    const baseEdgeGeo = new THREE.BoxGeometry(outerHalfSpan * 2, 0.028, 0.045);

    for (let i = 0; i < wallCount; i++) {
      const angle = (i / wallCount) * Math.PI * 2;
      const wallContainer = new THREE.Group();
      wallContainer.position.set(Math.sin(angle) * wallRadius, 0, Math.cos(angle) * wallRadius);
      wallContainer.rotation.y = angle + Math.PI;

      const upper = new THREE.Mesh(new THREE.BoxGeometry(wallWidth, 5.4, 0.24), upperWallMat);
      upper.position.y = 3.9;
      wallContainer.add(upper);

      const lower = new THREE.Mesh(new THREE.BoxGeometry(wallWidth, 1.2, 0.3), wainscotMat);
      lower.position.y = 0.6;
      wallContainer.add(lower);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(wallWidth, 0.08, 0.34), goldTrimMat);
      rail.position.y = 1.22;
      wallContainer.add(rail);

      const carpetGoldEdge = new THREE.Mesh(borderGeo, goldBorderMat);
      carpetGoldEdge.receiveShadow = true;
      wallContainer.add(carpetGoldEdge);

      const baseGoldTrim = new THREE.Mesh(baseEdgeGeo, goldTrimMat);
      baseGoldTrim.position.set(0, 0.014, borderOuterZ + 0.02);
      wallContainer.add(baseGoldTrim);

      roomGroup.add(wallContainer);
    }

    // Central dark veined marble & brass museum pedestal
    const marbleTex = createMarbleTexture();
    marbleTex.anisotropy = maxAniso;
    const marbleMat = new THREE.MeshPhysicalMaterial({
      map: marbleTex,
      roughness: 0.18,
      metalness: 0.08,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });

    const pedestalBase = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.16, 0.14, 48), goldTrimMat);
    pedestalBase.position.y = 0.07;
    pedestalBase.receiveShadow = true;
    roomGroup.add(pedestalBase);

    const pedestalColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.98, 0.72, 48), marbleMat);
    pedestalColumn.position.y = 0.5;
    pedestalColumn.castShadow = true;
    pedestalColumn.receiveShadow = true;
    roomGroup.add(pedestalColumn);

    const pedestalTop = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 0.96, 0.08, 48), goldTrimMat);
    pedestalTop.position.y = 0.9;
    pedestalTop.receiveShadow = true;
    roomGroup.add(pedestalTop);

    // Engraved brass plaque on front of pedestal
    const plaqueData = createPlaqueCanvasTexture(
      exhibit.title,
      exhibit.accessionCode,
      exhibit.textStyles?.title,
      exhibit.textStyles?.accessionCode
    );
    const plaqueMat = new THREE.MeshStandardMaterial({
      map: plaqueData.texture,
      metalness: 0.78,
      roughness: 0.25,
    });
    const frontPlaque = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.26), plaqueMat);
    frontPlaque.position.set(0, 0.54, 0.96);
    roomGroup.add(frontPlaque);

    // Standing Gilded Gold Museum Information Board next to the exhibit pedestal (tall portrait profile)
    const infoBoardData = createExhibitInfoBoardTexture(exhibit, isMobileDevice);
    infoBoardData.texture.anisotropy = maxAniso;

    const infoBoardPos = new THREE.Vector3(2.82, 0, 0.26);
    const infoBoardRotY = -0.24;
    const infoBoardGroup = new THREE.Group();
    infoBoardGroup.position.copy(infoBoardPos);
    infoBoardGroup.rotation.y = infoBoardRotY;

    // Stepped dark marble & gilded brass floor base
    const boardPlinth = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.54), marbleMat);
    boardPlinth.position.y = 0.05;
    boardPlinth.castShadow = !isSoftwareGl;
    boardPlinth.receiveShadow = true;
    infoBoardGroup.add(boardPlinth);

    const boardBrassStep = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.055, 0.4), goldTrimMat);
    boardBrassStep.position.y = 0.125;
    boardBrassStep.receiveShadow = true;
    infoBoardGroup.add(boardBrassStep);

    // Twin vertical polished brass stanchion posts supporting the tall gold board
    for (const postX of [-0.72, 0.72]) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.082, 0.08, 24), goldTrimMat);
      collar.position.set(postX, 0.185, 0);
      infoBoardGroup.add(collar);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.044, 2.9, 24), goldTrimMat);
      post.position.set(postX, 1.61, 0);
      post.castShadow = !isSoftwareGl;
      infoBoardGroup.add(post);

      const midRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.011, 10, 20), goldTrimMat);
      midRing.rotation.x = Math.PI / 2;
      midRing.position.set(postX, 0.58, 0);
      infoBoardGroup.add(midRing);

      const topRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.011, 10, 20), goldTrimMat);
      topRing.rotation.x = Math.PI / 2;
      topRing.position.set(postX, 3.0, 0);
      infoBoardGroup.add(topRing);

      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.062, 20, 16), goldTrimMat);
      finial.position.set(postX, 3.1, 0);
      infoBoardGroup.add(finial);
    }

    // Crossbar supporting bottom of frame
    const lowerCrossbar = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.06, 0.065), goldTrimMat);
    lowerCrossbar.position.set(0, 0.56, 0);
    infoBoardGroup.add(lowerCrossbar);

    // Ornate Gilded Frame & Brushed Gold Engraved Plaque Face (2.02m x 2.21m tall, centered at y = 1.77)
    const boardCenterY = 1.77;
    const boardOuterFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.38, 0.115), goldTrimMat);
    boardOuterFrame.position.set(0, boardCenterY, 0);
    boardOuterFrame.castShadow = !isSoftwareGl;
    boardOuterFrame.receiveShadow = true;
    infoBoardGroup.add(boardOuterFrame);

    const boardWalnutBevel = new THREE.Mesh(new THREE.BoxGeometry(2.08, 2.26, 0.128), wainscotMat);
    boardWalnutBevel.position.set(0, boardCenterY, 0);
    infoBoardGroup.add(boardWalnutBevel);

    const boardFaceMat = new THREE.MeshStandardMaterial({
      map: infoBoardData.texture,
      emissiveMap: infoBoardData.texture,
      emissive: new THREE.Color(0xffe6ad),
      emissiveIntensity: 0.34,
      metalness: 0.32,
      roughness: 0.32,
    });
    const boardFace = new THREE.Mesh(new THREE.PlaneGeometry(2.02, 2.21), boardFaceMat);
    boardFace.position.set(0, boardCenterY, 0.068);
    infoBoardGroup.add(boardFace);

    const boardBackMat = new THREE.MeshStandardMaterial({
      color: 0xb88b3d,
      metalness: 0.72,
      roughness: 0.32,
    });
    const boardBack = new THREE.Mesh(new THREE.PlaneGeometry(2.02, 2.21), boardBackMat);
    boardBack.position.set(0, boardCenterY, -0.068);
    boardBack.rotation.y = Math.PI;
    infoBoardGroup.add(boardBack);

    // Overhead gallery brass picture lamp illuminating the tall standing gold board
    for (const armX of [-0.48, 0.48]) {
      const armStem = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.14, 12), goldTrimMat);
      armStem.position.set(armX, boardCenterY + 1.25, 0.02);
      infoBoardGroup.add(armStem);

      const armReach = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.32, 12), goldTrimMat);
      armReach.rotation.x = Math.PI / 2;
      armReach.position.set(armX, boardCenterY + 1.31, 0.17);
      infoBoardGroup.add(armReach);
    }
    const boardLampHood = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 1.42, 18), goldTrimMat);
    boardLampHood.rotation.z = Math.PI / 2;
    boardLampHood.position.set(0, boardCenterY + 1.3, 0.31);
    infoBoardGroup.add(boardLampHood);

    const boardLampGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 0.038),
      new THREE.MeshBasicMaterial({ color: 0xffefc2 })
    );
    boardLampGlow.rotation.x = Math.PI / 2;
    boardLampGlow.position.set(0, boardCenterY + 1.261, 0.31);
    infoBoardGroup.add(boardLampGlow);

    // Layer 1 raycast hitbox for clicking the gold info board
    const infoBoardHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(2.3, 2.48, 0.34),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    infoBoardHitbox.position.set(0, boardCenterY, 0.03);
    infoBoardHitbox.layers.set(1);
    infoBoardHitbox.userData.isInfoBoard = true;
    infoBoardGroup.add(infoBoardHitbox);

    roomGroup.add(infoBoardGroup);

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void Promise.all([
        document.fonts.load('700 34px "Cormorant Garamond"').catch(() => []),
        document.fonts.load('500 38px "Be Vietnam Pro"').catch(() => []),
        document.fonts.ready,
      ]).then(() => {
        if (!disposed) {
          plaqueData.redraw();
          infoBoardData.redraw();
          requestRender();
        }
      });
    }

    // Contact shadow plane on top of pedestal (offset +0.015 so zero z-fighting)
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.75),
      new THREE.MeshBasicMaterial({
        map: createRadialShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.955;
    roomGroup.add(contactShadow);

    // Optional: Museum Glass Display Case ("Lồng kính trưng bày")
    if (exhibit.hasGlassCase) {
      const vitrineBaseTrim = new THREE.Mesh(
        new THREE.BoxGeometry(1.98, 0.06, 1.98),
        goldTrimMat
      );
      vitrineBaseTrim.position.y = 0.91;
      vitrineBaseTrim.receiveShadow = true;
      roomGroup.add(vitrineBaseTrim);

      const vitrineDeck = new THREE.Mesh(
        new THREE.BoxGeometry(1.88, 0.025, 1.88),
        marbleMat
      );
      vitrineDeck.position.y = 0.938;
      vitrineDeck.receiveShadow = true;
      roomGroup.add(vitrineDeck);

      const vitrineHalf = 0.93;
      const vitrineBottomY = 0.95;
      const vitrineHeight = 2.02;
      const vitrineTopY = vitrineBottomY + vitrineHeight;

      // 4 brass corner mullions
      const mullionGeo = new THREE.BoxGeometry(0.046, vitrineHeight, 0.046);
      const corners: Array<[number, number]> = [
        [-vitrineHalf, -vitrineHalf],
        [vitrineHalf, -vitrineHalf],
        [vitrineHalf, vitrineHalf],
        [-vitrineHalf, vitrineHalf],
      ];
      for (const [cx, cz] of corners) {
        const post = new THREE.Mesh(mullionGeo, goldTrimMat);
        post.position.set(cx, vitrineBottomY + vitrineHeight / 2, cz);
        post.castShadow = !isSoftwareGl;
        roomGroup.add(post);

        const finial = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.07, 4), goldTrimMat);
        finial.rotation.y = Math.PI / 4;
        finial.position.set(cx, vitrineTopY + 0.045, cz);
        roomGroup.add(finial);
      }

      // Top cornice brass frame (4 perimeter rails)
      const railLen = vitrineHalf * 2 + 0.05;
      const xRailGeo = new THREE.BoxGeometry(railLen, 0.05, 0.055);
      const zRailGeo = new THREE.BoxGeometry(0.055, 0.05, railLen);
      for (const sign of [-1, 1]) {
        const railFB = new THREE.Mesh(xRailGeo, goldTrimMat);
        railFB.position.set(0, vitrineTopY, sign * vitrineHalf);
        roomGroup.add(railFB);

        const railLR = new THREE.Mesh(zRailGeo, goldTrimMat);
        railLR.position.set(sign * vitrineHalf, vitrineTopY, 0);
        roomGroup.add(railLR);
      }

      // Tempered museum glass panels (4 walls + top glass)
      const useTransmissionGlass = !isSoftwareGl && !isMobileDevice;
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xeaf6ff,
        roughness: 0.04,
        metalness: 0.02,
        transmission: useTransmissionGlass ? 0.9 : 0,
        ior: 1.5,
        thickness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: useTransmissionGlass ? 1 : 0.18,
        depthWrite: false,
      });

      const paneSpan = vitrineHalf * 2 - 0.046;
      const sidePaneGeo = new THREE.PlaneGeometry(paneSpan, vitrineHeight - 0.04);
      const paneSides: Array<{ pos: [number, number, number]; rotY: number }> = [
        { pos: [0, vitrineBottomY + vitrineHeight / 2, vitrineHalf], rotY: 0 },
        { pos: [0, vitrineBottomY + vitrineHeight / 2, -vitrineHalf], rotY: Math.PI },
        { pos: [vitrineHalf, vitrineBottomY + vitrineHeight / 2, 0], rotY: Math.PI / 2 },
        { pos: [-vitrineHalf, vitrineBottomY + vitrineHeight / 2, 0], rotY: -Math.PI / 2 },
      ];
      for (const side of paneSides) {
        const pane = new THREE.Mesh(sidePaneGeo, glassMat);
        pane.position.set(...side.pos);
        pane.rotation.y = side.rotY;
        pane.renderOrder = 4;
        roomGroup.add(pane);
      }

      const topPane = new THREE.Mesh(new THREE.PlaneGeometry(paneSpan, paneSpan), glassMat);
      topPane.rotation.x = -Math.PI / 2;
      topPane.position.y = vitrineTopY + 0.015;
      topPane.renderOrder = 4;
      roomGroup.add(topPane);
    }

    // Optional: 4 Small Spotlight Pillars around the pedestal ("4 trụ đèn spotlight nhỏ")
    const miniSpotLights: THREE.SpotLight[] = [];
    const miniSpotLensMats: THREE.MeshStandardMaterial[] = [];
    if (exhibit.hasSpotlights) {
      const matteBlackMetal = new THREE.MeshStandardMaterial({
        color: 0x1a1816,
        roughness: 0.45,
        metalness: 0.65,
      });
      const spotRadius = 1.66;
      const spotTarget = new THREE.Vector3(0, 1.65, 0);

      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2 + Math.PI / 4;
        const px = Math.sin(angle) * spotRadius;
        const pz = Math.cos(angle) * spotRadius;

        const pillar = new THREE.Group();
        pillar.position.set(px, 0, pz);

        // Weighted circular brass base
        const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.05, 24), goldTrimMat);
        basePlate.position.y = 0.025;
        basePlate.receiveShadow = true;
        pillar.add(basePlate);

        const baseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.06, 20), matteBlackMetal);
        baseCollar.position.y = 0.08;
        pillar.add(baseCollar);

        // Slender telescopic shaft
        const lowerShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.92, 16), matteBlackMetal);
        lowerShaft.position.y = 0.56;
        lowerShaft.castShadow = !isSoftwareGl;
        pillar.add(lowerShaft);

        const midRing = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.04, 16), goldTrimMat);
        midRing.position.y = 1.02;
        pillar.add(midRing);

        const upperShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.4, 16), goldTrimMat);
        upperShaft.position.y = 1.24;
        pillar.add(upperShaft);

        // Articulated spotlight head aimed directly at the exhibit center
        const headPivot = new THREE.Group();
        headPivot.position.set(0, 1.46, 0);
        headPivot.lookAt(spotTarget.x - px, spotTarget.y - 1.46, spotTarget.z - pz);

        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.2, 24), matteBlackMetal);
        barrel.rotation.x = Math.PI / 2;
        headPivot.add(barrel);

        const frontBezel = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.009, 10, 24), goldTrimMat);
        frontBezel.position.z = 0.1;
        headPivot.add(frontBezel);

        const lensMat = new THREE.MeshStandardMaterial({
          color: 0xfff5d6,
          emissive: 0xffd78a,
          emissiveIntensity: 2.1,
          roughness: 0.2,
        });
        miniSpotLensMats.push(lensMat);
        const lensDisc = new THREE.Mesh(new THREE.CircleGeometry(0.056, 20), lensMat);
        lensDisc.position.z = 0.102;
        headPivot.add(lensDisc);

        pillar.add(headPivot);
        roomGroup.add(pillar);

        const spotLight = new THREE.SpotLight(0xffe1a8, 12, 7.5, Math.PI / 6, 0.72, 1.5);
        spotLight.position.set(px, 1.46, pz);
        spotLight.target.position.copy(spotTarget);
        roomGroup.add(spotLight);
        roomGroup.add(spotLight.target);
        miniSpotLights.push(spotLight);
      }
    }

    // Optional: 4 Gold Stanchion Pillars with Draped Red Velvet Ropes ("4 trụ vàng có vải đỏ")
    if (exhibit.hasVelvetStanchions) {
      const stanchionRadius = 2.24;
      const ropeHookY = 0.88;
      const postPositions: THREE.Vector3[] = [];

      const velvetMat = new THREE.MeshPhysicalMaterial({
        color: 0x8d1418,
        roughness: 0.85,
        metalness: 0.04,
        sheen: 1.0,
        sheenRoughness: 0.5,
        sheenColor: new THREE.Color(0xff525a),
      });

      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2 + Math.PI / 4;
        const sx = Math.sin(angle) * stanchionRadius;
        const sz = Math.cos(angle) * stanchionRadius;
        postPositions.push(new THREE.Vector3(sx, ropeHookY, sz));

        const postGroup = new THREE.Group();
        postGroup.position.set(sx, 0, sz);

        // Stepped domed brass base
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.045, 28), goldTrimMat);
        foot.position.y = 0.0225;
        foot.receiveShadow = true;
        postGroup.add(foot);

        const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.165, 0.055, 28), goldTrimMat);
        dome.position.y = 0.072;
        postGroup.add(dome);

        // Polished vertical brass column
        const column = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.88, 24), goldTrimMat);
        column.position.y = 0.54;
        column.castShadow = !isSoftwareGl;
        postGroup.add(column);

        // Rope collar ring + ball finial crown
        const ropeRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.01, 12, 24), goldTrimMat);
        ropeRing.rotation.x = Math.PI / 2;
        ropeRing.position.y = ropeHookY;
        postGroup.add(ropeRing);

        const neckCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.034, 0.035, 24), goldTrimMat);
        neckCollar.position.y = 0.985;
        postGroup.add(neckCollar);

        const sphereFinial = new THREE.Mesh(new THREE.SphereGeometry(0.058, 24, 18), goldTrimMat);
        sphereFinial.position.y = 1.045;
        postGroup.add(sphereFinial);

        roomGroup.add(postGroup);
      }

      // Connect adjacent gold stanchions with draped crimson velvet ropes
      for (let i = 0; i < 4; i++) {
        const a = postPositions[i];
        const b = postPositions[(i + 1) % 4];
        const dir = new THREE.Vector3().subVectors(b, a).normalize();
        const start = a.clone().addScaledVector(dir, 0.055);
        const end = b.clone().addScaledVector(dir, -0.055);
        const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
        const q1 = new THREE.Vector3().lerpVectors(start, end, 0.25);
        const q3 = new THREE.Vector3().lerpVectors(start, end, 0.75);

        q1.y -= 0.17;
        mid.y -= 0.25;
        q3.y -= 0.17;

        const ropeCurve = new THREE.CatmullRomCurve3([start, q1, mid, q3, end]);
        const ropeGeo = new THREE.TubeGeometry(ropeCurve, 26, 0.026, 12, false);
        const ropeMesh = new THREE.Mesh(ropeGeo, velvetMat);
        ropeMesh.castShadow = !isSoftwareGl;
        roomGroup.add(ropeMesh);

        // Brass snap clasps at both rope ends
        for (const claspPos of [start, end]) {
          const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.06, 16), goldTrimMat);
          clasp.position.copy(claspPos);
          clasp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          roomGroup.add(clasp);
        }
      }
    }

    scene.add(roomGroup);

    // Surrounding Framed Classical Paintings (hung on the octagonal walls around the exhibit)
    const activePaintingImgs: HTMLImageElement[] = [];
    const paintingHitboxes: THREE.Mesh[] = [];
    const paintingCameraTargets: Array<{
      camPos: THREE.Vector3;
      lookAt: THREE.Vector3;
      painting: GalleryPainting;
      index: number;
    }> = [];

    const paintingCount = Math.min(8, Math.max(4, paintingsToDisplay.length));
    const wallPaintingMaxDim = isMobileDevice ? 512 : 1600;
    for (let i = 0; i < paintingCount; i++) {
      const painting = paintingsToDisplay[i % paintingsToDisplay.length];
      const angle = (i / paintingCount) * Math.PI * 2 + Math.PI / 8;
      const dist = wallRadius - 0.22;

      const frameGroup = new THREE.Group();
      frameGroup.position.set(Math.sin(angle) * dist, 2.85, Math.cos(angle) * dist);
      frameGroup.rotation.y = angle + Math.PI;

      const frameW = 2.6;
      const frameH = 1.95;

      // Ornate gilded gold-leaf frame
      const outerFrame = new THREE.Mesh(new THREE.BoxGeometry(frameW + 0.24, frameH + 0.24, 0.1), goldTrimMat);
      frameGroup.add(outerFrame);

      const innerMat = new THREE.MeshStandardMaterial({ color: 0x1e1813, roughness: 0.8 });
      const matBoard = new THREE.Mesh(new THREE.BoxGeometry(frameW + 0.06, frameH + 0.06, 0.115), innerMat);
      frameGroup.add(matBoard);

      const artMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.55,
        metalness: 0.05,
      });
      if (painting.imageUrl) {
        const loadPaintingImg = (rawUrl: string, attempt = 0) => {
          if (disposed) return;
          const url =
            attempt === 0
              ? resolveDriveMediaUrl(rawUrl, 'image')
              : resolveDriveMediaFallbackUrl(rawUrl, 'image') || resolveDriveMediaUrl(rawUrl, 'image');
          if (!url) return;
          const img = new Image();
          activePaintingImgs.push(img);
          if (!url.startsWith('data:')) {
            img.crossOrigin = 'anonymous';
          }
          img.onload = () => {
            if (disposed || img.naturalWidth <= 0) return;
            const source = downscaleTextureSource(img, wallPaintingMaxDim);
            const tex = new THREE.Texture(source);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            tex.needsUpdate = true;
            artMat.map = tex;
            artMat.needsUpdate = true;
            requestRender();
          };
          img.onerror = () => {
            if (disposed || attempt >= 1) return;
            window.setTimeout(() => {
              if (!disposed) loadPaintingImg(rawUrl, attempt + 1);
            }, 800);
          };
          img.src = url;
        };
        loadPaintingImg(painting.imageUrl, 0);
      }
      const canvasPlane = new THREE.Mesh(new THREE.PlaneGeometry(frameW - 0.06, frameH - 0.06), artMat);
      canvasPlane.position.z = 0.065;
      frameGroup.add(canvasPlane);

      // Picture gallery brass lamp bar above each painting
      const lampBar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.85, 16), goldTrimMat);
      lampBar.rotation.z = Math.PI / 2;
      lampBar.position.set(0, frameH / 2 + 0.24, 0.26);
      frameGroup.add(lampBar);

      // Dedicated raycast hitbox on Layer 1
      const hitbox = new THREE.Mesh(
        new THREE.BoxGeometry(frameW + 0.24, frameH + 0.24, 0.25),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitbox.layers.set(1);
      hitbox.userData.paintingIndex = i;
      frameGroup.add(hitbox);
      paintingHitboxes.push(hitbox);

      // Calculate smooth inspection camera position 3.1m in front of the painting
      const inwardX = -Math.sin(angle);
      const inwardZ = -Math.cos(angle);
      paintingCameraTargets.push({
        camPos: new THREE.Vector3(
          frameGroup.position.x + inwardX * 3.1,
          2.75,
          frameGroup.position.z + inwardZ * 3.1
        ),
        lookAt: frameGroup.position.clone(),
        painting,
        index: i,
      });

      scene.add(frameGroup);
    }

    // Centerpiece Exhibit Holder is already added to scene above

    const abortController = new AbortController();
    let dracoLoader: DRACOLoader | null = null;

    const exhibitModelScale = Math.min(
      2.5,
      Math.max(0.3, Number(exhibit.modelScale) || 1)
    );

    const mountProceduralFallback = () => {
      if (disposed) return;
      const built = buildProceduralExhibit(exhibit.proceduralModelKey, isSoftwareGl);
      const procScale = (exhibit.hasGlassCase ? 0.75 : 1) * exhibitModelScale;
      if (procScale !== 1) {
        built.group.scale.setScalar(procScale);
      }
      if (vintageWear > 0 || scratchLevel > 0) {
        try {
          applyVintageWearToObject3D(built.group, vintageWear, scratchLevel);
        } catch (wearErr) {
          console.warn('Could not apply wear/scratches to procedural model:', wearErr);
        }
      }
      exhibitHolder.add(built.group);
      activeModelUpdate = built.update;
      setLoadProgress(null);
      setLoadStats(null);
      requestRender();
    };

    if (exhibit.glbUrl && exhibit.glbUrl.trim().length > 0) {
      setLoadProgress(2);
      setLoadStats(null);
      setLoadError(null);
      setBackgroundPrefetchPaused('viewer-glb', true);

      dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
      dracoLoader.setWorkerLimit(isMobileDevice || isLegacyIos ? 1 : 2);
      if (isLegacyIos) {
        // Safari <= 15 on 2 GB devices (e.g. iPhone 7) can fail/hang in WASM Blob Workers
        dracoLoader.setDecoderConfig({ type: 'js' });
      }
      dracoLoader.preload();

      const gltfLoader = new GLTFLoader();
      gltfLoader.setDRACOLoader(dracoLoader);
      gltfLoader.setMeshoptDecoder(MeshoptDecoder);

      void loadGlbArrayBufferWithChunks(
        exhibit.glbUrl,
        abortController.signal,
        (pct, loaded, total, speedBps) => {
          if (disposed) return;
          setLoadProgress(pct);
          if (total > 0 || loaded > 0) {
            setLoadStats({ loaded, total, speedBps });
          }
        }
      )
        .then((arrayBuffer) => {
          if (disposed) {
            setBackgroundPrefetchPaused('viewer-glb', false);
            return;
          }
          gltfLoader.parse(
            arrayBuffer,
            '',
            (gltf) => {
              setBackgroundPrefetchPaused('viewer-glb', false);
              if (disposed) return;
              const model = gltf.scene;
              clampGltfModelTextures(
                model,
                isLegacyIos ? 512 : isMobileDevice ? 768 : 1536,
                isMobileDevice || isLegacyIos ? 2 : 4
              );

              // Normalize scale and ground onto pedestal surface (y = 0 in exhibitHolder)
              const box = new THREE.Box3().setFromObject(model);
              if (!box.isEmpty()) {
                const size = box.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z);
                if (Number.isFinite(maxDim) && maxDim > 0) {
                  const maxFit = (exhibit.hasGlassCase ? 1.28 : 1.72) * exhibitModelScale;
                  const scale = maxFit / maxDim;
                  model.scale.setScalar(scale);
                  model.updateMatrixWorld(true);
                }

                const scaledBox = new THREE.Box3().setFromObject(model);
                if (!scaledBox.isEmpty()) {
                  const center = scaledBox.getCenter(new THREE.Vector3());
                  model.position.x -= center.x;
                  model.position.z -= center.z;
                  model.position.y -= scaledBox.min.y;
                }
              }

              model.traverse((child) => {
                if ((child as THREE.Mesh).isMesh) {
                  const mesh = child as THREE.Mesh;
                  mesh.castShadow = !isSoftwareGl && !isMobileDevice;
                  mesh.receiveShadow = true;
                  if (mesh.material) {
                    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                    for (const m of mats) {
                      if ('envMapIntensity' in m) {
                        (m as THREE.MeshStandardMaterial).envMapIntensity = 0.85;
                      }
                    }
                  }
                }
              });

              if (gltf.animations && gltf.animations.length > 0 && !isSoftwareGl) {
                const mixer = new THREE.AnimationMixer(model);
                for (const clip of gltf.animations) {
                  mixer.clipAction(clip).play();
                }
                activeModelUpdate = (dt: number) => mixer.update(dt);
              }

              if (vintageWear > 0 || scratchLevel > 0) {
                try {
                  applyVintageWearToObject3D(model, vintageWear, scratchLevel);
                } catch (wearErr) {
                  console.warn('Could not apply wear/scratches to GLB model:', wearErr);
                }
              }
              exhibitHolder.add(model);
              setLoadProgress(null);
              setLoadStats(null);
              setLoadError(null);
              requestRender();
            },
            (err) => {
              setBackgroundPrefetchPaused('viewer-glb', false);
              console.error('Failed to parse GLB model:', err);
              if (disposed) return;
              setLoadError(
                'Tệp .glb đã tải về nhưng cấu trúc 3D không hợp lệ hoặc vượt quá bộ nhớ đồ họa trình duyệt. Đang hiển thị mô hình dự phòng.'
              );
              mountProceduralFallback();
            }
          );
        })
        .catch((err) => {
          setBackgroundPrefetchPaused('viewer-glb', false);
          if (disposed || (err as Error)?.name === 'AbortError') return;
          console.error('Failed to load GLB model:', err);
          const msg = err instanceof Error && err.message ? err.message : '';
          setLoadError(
            msg
              ? `${msg} Đang hiển thị mô hình dự phòng.`
              : 'Không thể tải mô hình 3D. Đang hiển thị mô hình dự phòng.'
          );
          mountProceduralFallback();
        });
    } else {
      mountProceduralFallback();
    }

    // Smooth camera transition state
    const closeupTarget = new THREE.Vector3(0, 1.65, 0);
    const galleryTarget = new THREE.Vector3(0.65, 1.68, 0);
    const boardFocusTarget = new THREE.Vector3(infoBoardPos.x, boardCenterY, infoBoardPos.z);
    const boardNormal = new THREE.Vector3(Math.sin(infoBoardRotY), 0, Math.cos(infoBoardRotY));

    const startTransition = (camPos: THREE.Vector3, target: THREE.Vector3) => {
      _camTargetPos.copy(camPos);
      _orbitTarget.copy(target);
      transitionActive = true;
      requestRender();
    };

    controls.addEventListener('start', () => {
      transitionActive = false;
    });
    controls.addEventListener('change', () => {
      requestRender();
    });

    const applyLightingRig = (presetId: ExhibitLightingPreset, useRecommended: boolean) => {
      const cfg = computeViewerLighting(presetId, exhibitBaseLightingRef.current, useRecommended);
      renderer.toneMappingExposure = cfg.exposure;
      scene.environmentIntensity = cfg.environmentIntensity;
      scene.background = new THREE.Color(cfg.bgHex);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(cfg.bgHex);
      }

      hemiLight.color.setHex(cfg.hemiSky);
      hemiLight.groundColor.setHex(cfg.hemiGround);
      hemiLight.intensity = cfg.hemiIntensity;

      keyLight.color.setHex(cfg.keyColor);
      keyLight.intensity = cfg.keyIntensity;
      keyLight.position.set(...cfg.keyPosition);

      rimLight.color.setHex(cfg.rimColor);
      rimLight.intensity = cfg.rimIntensity;

      heroSpot.color.setHex(cfg.spotColor);
      heroSpot.intensity = cfg.spotIntensity;
      heroSpot.angle = cfg.spotAngle;
      heroSpot.penumbra = cfg.spotPenumbra;
      heroSpot.position.set(...cfg.spotPosition);

      for (const sl of miniSpotLights) {
        sl.color.setHex(cfg.miniSpotColor);
        sl.intensity = cfg.miniSpotIntensity;
      }
      for (const lm of miniSpotLensMats) {
        lm.emissive.setHex(cfg.miniSpotLensEmissive);
      }
      requestRender();
    };

    applyLightingRig(activePreset, usePresetDefaults);

    sceneActionsRef.current = {
      focusCenter: (preset = 'overview') => {
        setSelectedPainting(null);
        const curAspect = camera.aspect || initialAspect;
        if (preset === 'closeup') {
          startTransition(new THREE.Vector3(1.55, 1.92, 2.12), closeupTarget);
        } else if (preset === 'gallery') {
          startTransition(new THREE.Vector3(4.9, 3.05, 5.45), galleryTarget);
        } else if (preset === 'info') {
          const dist = Math.max(3.08, 1.32 / Math.max(0.42, curAspect * 0.4142));
          const infoCam = boardFocusTarget.clone().addScaledVector(boardNormal, dist);
          infoCam.y = boardCenterY + 0.03;
          startTransition(infoCam, boardFocusTarget);
        } else {
          const framing = computeOverviewFraming(curAspect);
          startTransition(framing.camPos, framing.target);
        }
      },
      applyLighting: (preset, useRecommended) => {
        applyLightingRig(preset, useRecommended);
      },
      triggerRender: () => {
        requestRender();
      },
    };

    // Throttled Raycaster for clicking the gold info board & surrounding paintings
    const interactiveHitboxes: THREE.Mesh[] = [infoBoardHitbox, ...paintingHitboxes];
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastMoveCheck = 0;

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      if (Math.hypot(dx, dy) > 8) return; // Ignore drag-rotations

      updatePointer(e.clientX, e.clientY);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveHitboxes, false);
      if (hits.length > 0) {
        const hitObj = hits[0].object;
        if (hitObj.userData.isInfoBoard) {
          sceneActionsRef.current?.focusCenter('info');
          return;
        }
        const idx = hitObj.userData.paintingIndex as number;
        const target = paintingCameraTargets[idx];
        if (target) {
          setAutoRotate(false);
          setSelectedPainting({ painting: target.painting, index: target.index });
          startTransition(target.camPos, target.lookAt);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMoveCheck < 75) return;
      lastMoveCheck = now;
      updatePointer(e.clientX, e.clientY);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveHitboxes, false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);

    // Render loop initialized at top of effect

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      setBackgroundPrefetchPaused('viewer-glb', false);
      abortController.abort();
      for (const img of activePaintingImgs) {
        img.onload = null;
        img.onerror = null;
        img.src = '';
      }
      activePaintingImgs.length = 0;
      dracoLoader?.dispose();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      envTex.dispose();
      floorTex.dispose();
      goldBorderTex.dispose();
      marbleTex.dispose();
      plaqueData.texture.dispose();
      infoBoardData.texture.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            const std = m as THREE.MeshStandardMaterial;
            std.map?.dispose();
            std.normalMap?.dispose();
            std.roughnessMap?.dispose();
            std.metalnessMap?.dispose();
            std.emissiveMap?.dispose();
            std.aoMap?.dispose();
            std.bumpMap?.dispose();
            std.alphaMap?.dispose();
            m.dispose();
          });
        }
      });
      renderer.dispose();
      if (isMobileDevice || isLegacyIOSViewer()) {
        try {
          renderer.forceContextLoss();
        } catch {
          // ignore if already lost
        }
      }
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [exhibit, paintingsToDisplay, hasTurntableVideo, hasExternal3dOnly, sceneRecoveryKey]);

  // Trigger render loop again when autoRotate is toggled back on
  useEffect(() => {
    if (autoRotate && sceneActionsRef.current) {
      sceneActionsRef.current.triggerRender();
    }
  }, [autoRotate]);

  useEffect(() => {
    sceneActionsRef.current?.applyLighting(activePreset, usePresetDefaults);
  }, [
    activePreset,
    usePresetDefaults,
    exhibitBaseLighting.lightingPreset,
    exhibitBaseLighting.lightingExposure,
    exhibitBaseLighting.lightingKeyIntensity,
    exhibitBaseLighting.lightingAmbientIntensity,
    exhibitBaseLighting.lightingWarmth,
  ]);

  const handleCycleLightingPreset = () => {
    const idx = LIGHTING_PRESET_ORDER.indexOf(activePreset);
    const next = LIGHTING_PRESET_ORDER[(idx + 1) % LIGHTING_PRESET_ORDER.length];
    const isAdminConfigured = next === configuredPreset;
    setActivePreset(next);
    setUsePresetDefaults(!isAdminConfigured);
  };

  const isSideBySideStage = hasTurntableVideo || hasExternal3dOnly;
  const turntableLight = isSideBySideStage
    ? computeViewerLighting(activePreset, exhibitBaseLighting, usePresetDefaults)
    : null;
  const turntableBgHex = turntableLight
    ? `#${turntableLight.bgHex.toString(16).padStart(6, '0')}`
    : '#110e0c';

  return (
    <div className="fixed inset-0 z-50 bg-[#110e0c] text-stone-100 select-none">
      {/* Isolated WebGL Mount Container or Side-by-Side 360° Turntable / External 3D + Gold Board */}
      {isSideBySideStage ? (
        <div
          className="relative flex h-full w-full flex-col md:flex-row overflow-hidden"
          style={{
            background: `radial-gradient(circle at 34% 46%, #261d15 0%, ${turntableBgHex} 72%, #080605 100%)`,
          }}
        >
          <div
            className="pointer-events-none absolute inset-y-0 left-0 w-full md:w-[62%] opacity-60"
            style={{
              background:
                'radial-gradient(ellipse 56% 52% at 50% 0%, rgba(255, 224, 166, 0.16) 0%, transparent 75%)',
            }}
          />

          {/* Left / Top Stage: 360° Turntable Video, Sketchfab Clean Embed, or Tripo3D Showcase Card */}
          <div className="relative h-[52%] md:h-full md:flex-1 min-w-0 pt-16 md:pt-0">
            {hasTurntableVideo ? (
              <TurntableVideoStage
                videoUrl={exhibit.turntableVideoUrl!}
                chromaRemove={Boolean(exhibit.turntableChromaRemove)}
                cropMargin={exhibit.turntableCropMargin || 0}
                autoRotate={autoRotate}
                zoomLevel={turntableZoom}
                baseScale={Math.min(2.5, Math.max(0.3, Number(exhibit.modelScale) || 1))}
                offsetX={turntableOffset.x}
                offsetY={turntableOffset.y}
                initialYawDeg={frontYawDeg}
                vintageWear={vintageWear}
                scratchLevel={scratchLevel}
                onZoomChange={setTurntableZoom}
                activePreset={activePreset}
                lightingSettings={exhibitBaseLighting}
                usePresetDefaults={usePresetDefaults}
                title={exhibit.title}
                transparentBackground
                isGuidedTourActive={isGuidedTourActive}
              />
            ) : external3dInfo?.kind === 'sketchfab' ? (
              <div className="flex h-full w-full items-center justify-center p-3 pt-4 md:p-8 md:pt-24 md:pb-20">
                <div className="relative h-full w-full overflow-hidden rounded-2xl border border-amber-500/35 bg-[#0c0c0d] shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
                  <iframe
                    src={external3dInfo.embedUrl}
                    title={exhibit.title}
                    allow="autoplay; fullscreen; xr-spatial-tracking"
                    allowFullScreen
                    className="h-full w-full border-0"
                  />
                </div>
              </div>
            ) : external3dInfo ? (
              <div className="flex h-full w-full items-center justify-center p-4 pt-6 md:p-10 md:pt-24 md:pb-20">
                <div className="flex max-h-full w-full max-w-lg flex-col items-center gap-4 rounded-2xl border border-amber-500/35 bg-[#15110e]/90 p-5 text-center shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
                  {exhibit.thumbnailUrl ? (
                    <div className="w-full overflow-hidden rounded-xl border border-amber-500/25 bg-[#0c0c0d]">
                      <img
                        src={resolveDriveMediaUrl(exhibit.thumbnailUrl, 'image')}
                        alt={exhibit.title}
                        className="mx-auto max-h-[34vh] md:max-h-[46vh] w-full object-contain"
                      />
                    </div>
                  ) : null}
                  <div className="space-y-1.5">
                    <p className="font-editorial text-xl sm:text-2xl font-semibold text-amber-100">
                      Mô hình 3D tương tác trên {external3dInfo.label}
                    </p>
                    <p className="text-xs leading-relaxed text-stone-300">
                      {external3dInfo.kind === 'tripo'
                        ? 'Tripo3D không cho phép nhúng trực tiếp vào trang web khác để bảo vệ dữ liệu. Bấm nút bên dưới để xoay mô hình 3D đầy đủ.'
                        : 'Bấm nút bên dưới để mở mô hình 3D tương tác trong tab mới.'}
                    </p>
                  </div>
                  <a
                    href={external3dInfo.openUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="museum-gold-sheen inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-stone-950 shadow-lg transition hover:brightness-110"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Mở xem 3D trên {external3dInfo.label}</span>
                  </a>
                </div>
              </div>
            ) : null}
          </div>

          {/* Right / Bottom Stage: Framed Standing Gilded Gold Information Board */}
          <div className="relative z-10 flex h-[48%] md:h-full w-full md:w-[440px] lg:w-[500px] xl:w-[550px] shrink-0 items-start md:items-center justify-center px-3 pb-16 pt-1 md:pt-24 md:pb-20 md:pl-0 md:pr-8 overflow-y-auto">
            <div className="w-full max-w-[520px] flex flex-col items-center">
              {/* Brass Gallery Picture Lamp above Gold Board */}
              <div className="hidden md:flex flex-col items-center">
                <div className="h-1.5 w-36 rounded-full bg-gradient-to-r from-[#8f6722] via-[#f0cf7b] to-[#8f6722] shadow-[0_6px_18px_rgba(255,224,148,0.55)]" />
                <div className="flex w-24 justify-between">
                  <div className="h-2.5 w-1.5 bg-[#b88933]" />
                  <div className="h-2.5 w-1.5 bg-[#b88933]" />
                </div>
              </div>

              {/* Outer Gilded Frame + Walnut Inner Bevel + Brushed Gold Plate */}
              <aside className="w-full max-h-full md:max-h-[calc(100vh-12.5rem)] overflow-y-auto rounded-xl border-[5px] border-[#c89a45] bg-[#3b2214] p-[5px] shadow-[0_24px_60px_rgba(0,0,0,0.8)] ring-1 ring-[#3d2409]">
                <div className="rounded-md bg-gradient-to-br from-[#f3da91] via-[#e4bf67] to-[#cfa044] p-3.5 sm:p-5 text-[#180e03]">
                  <div className="border-2 border-[#3d2409]/80 p-3.5 sm:p-5 ring-1 ring-inset ring-[#6c4516]/45">
                    <p className="font-tabular text-xs sm:text-[13px] font-bold uppercase tracking-widest text-[#4e2f0b]">
                      {exhibit.accessionCode} · {exhibit.category}
                    </p>
                    <h3 className="font-editorial mt-1.5 text-2xl sm:text-[32px] font-bold leading-tight text-[#150b02]">
                      {exhibit.title}
                    </h3>

                    <div className="my-3.5 flex items-center gap-2">
                      <div className="h-px flex-1 bg-[#5f3b12]/65" />
                      <div className="h-2 w-2 rotate-45 bg-[#4e2f0b]" />
                      <div className="h-px flex-1 bg-[#5f3b12]/65" />
                    </div>

                    <p className="text-base sm:text-[18px] font-medium leading-relaxed text-[#201304]">
                      {exhibit.description}
                    </p>

                    <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3 border-t border-[#654014]/70 bg-[#3e2508]/[0.09] px-3.5 py-3">
                      <div>
                        <dt className="font-tabular text-[11px] font-bold uppercase tracking-wider text-[#4f300b]">
                          Phân loại
                        </dt>
                        <dd className="mt-0.5 text-sm sm:text-base font-bold text-[#150b02]">
                          {exhibit.category}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-tabular text-[11px] font-bold uppercase tracking-wider text-[#4f300b]">
                          Niên đại
                        </dt>
                        <dd className="mt-0.5 text-sm sm:text-base font-bold text-[#150b02]">
                          {exhibit.era}
                        </dd>
                      </div>
                      {exhibit.manufacturer && (
                        <div>
                          <dt className="font-tabular text-[11px] font-bold uppercase tracking-wider text-[#4f300b]">
                            Hãng chế tạo
                          </dt>
                          <dd className="mt-0.5 text-sm sm:text-base font-bold text-[#150b02]">
                            {exhibit.manufacturer}
                          </dd>
                        </div>
                      )}
                      {exhibit.customFields.map((cf) =>
                        cf.value && !isHiddenInternalCustomField(cf.key) ? (
                          <div key={cf.key}>
                            <dt className="font-tabular text-[11px] font-bold uppercase tracking-wider text-[#4f300b]">
                              {cf.label}
                            </dt>
                            <dd className="mt-0.5 text-sm sm:text-base font-bold text-[#150b02]">
                              {cf.value}
                            </dd>
                          </div>
                        ) : null
                      )}
                    </dl>
                    {hasTurntableVideo && external3dInfo && (
                      <div className="mt-3.5 flex justify-end">
                        <a
                          href={external3dInfo.openUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#5f3b12]/60 bg-[#3d2409]/15 px-3 py-1.5 text-xs font-semibold text-[#3a2006] transition hover:bg-[#3d2409]/25"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Mở bản 3D gốc trên {external3dInfo.label}</span>
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </aside>
            </div>
          </div>
        </div>
      ) : (
        <div ref={mountRef} className="h-full w-full" />
      )}

      {/* Top Left Minimal Exhibit Header */}
      <div className="pointer-events-none fixed left-4 right-4 top-4 z-10 flex items-start justify-between gap-4">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-amber-500/25 bg-[#171310]/90 px-4 py-2.5 shadow-xl">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/50 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-900/70 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{origin === 'lobby' ? 'Trở về Đại sảnh' : 'Trở về sảnh'}</span>
          </button>
          <div className="min-w-0">
            <p
              className="font-tabular text-[11px] uppercase tracking-widest text-amber-400/90"
              style={{
                fontSize: exhibit.textStyles?.accessionCode?.fontSize
                  ? `${Math.max(10, Math.min(20, exhibit.textStyles.accessionCode.fontSize))}px`
                  : undefined,
                color: exhibit.textStyles?.accessionCode?.color || undefined,
              }}
            >
              {exhibit.accessionCode} · {exhibit.category}
            </p>
            <h2
              className="font-editorial truncate text-lg sm:text-xl font-semibold text-amber-50"
              style={{
                fontSize: exhibit.textStyles?.title?.fontSize
                  ? `${Math.max(14, Math.min(32, exhibit.textStyles.title.fontSize))}px`
                  : undefined,
                color: exhibit.textStyles?.title?.color || undefined,
              }}
            >
              {exhibit.title}
            </h2>
          </div>
        </div>

        {/* Painting & Board Interaction Hint */}
        <div className="hidden md:block rounded-xl border border-amber-500/20 bg-[#171310]/85 px-4 py-2 text-xs text-stone-300">
          {hasTurntableVideo
            ? 'Kéo chuột trái/phải để xoay mô hình 360° · Cuộn chuột để phóng to / thu nhỏ'
            : hasExternal3dOnly
            ? external3dInfo?.kind === 'sketchfab'
              ? 'Kéo chuột trực tiếp trong khung để xoay mô hình 3D · Cuộn để phóng to'
              : 'Bấm nút mở để xem mô hình 3D tương tác đầy đủ ở tab mới'
            : 'Kéo chuột để xoay 360° · Cuộn để phóng to · Bấm vào bảng vàng hoặc tranh để xem rõ'}
        </div>
      </div>

      {/* GLB Streaming Progress Indicator */}
      {loadProgress !== null && (
        <div className="fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-amber-500/30 bg-[#171310]/95 px-6 py-3 text-center shadow-2xl">
          <p className="text-xs font-medium text-amber-200">
            Thiết bị đang được tạo… <span className="font-tabular">{loadProgress}%</span>
          </p>
          <div className="mx-auto mt-2 h-1.5 w-56 overflow-hidden rounded-full bg-stone-800">
            <div
              className="museum-gold-sheen h-full transition-all duration-200"
              style={{ width: `${loadProgress}%` }}
            />
          </div>
        </div>
      )}

      {loadError && (
        <div className="fixed left-1/2 top-24 z-20 -translate-x-1/2 rounded-xl border border-red-500/40 bg-red-950/90 px-5 py-2.5 text-xs text-red-100">
          {loadError}
        </div>
      )}

      {webglLost && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/85 p-6 text-center">
          <div className="max-w-sm rounded-xl border border-amber-500/30 bg-[#181411] p-6">
            <p className="font-editorial text-2xl text-amber-200">Không gian 3D đang tạm nghỉ</p>
            <p className="mt-2 text-sm text-stone-300">
              Trình duyệt vừa giải phóng bộ nhớ đồ họa. Bạn có thể bấm khôi phục ngay bên dưới.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setWebglLost(false);
                  setSceneRecoveryKey((k) => k + 1);
                }}
                className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
              >
                Khôi phục đồ họa 3D
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-amber-500/35 bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-100"
              >
                Quay lại sảnh
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Selected Surrounding Painting Caption Card */}
      {selectedPainting && (
        <div className="fixed right-4 top-24 z-20 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-amber-500/30 bg-[#171310]/95 p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-tabular text-[11px] uppercase tracking-widest text-amber-400">
                Bức tranh số 0{selectedPainting.index + 1}
              </p>
              <h3
                className="font-editorial mt-1 text-xl font-semibold text-amber-100"
                style={{
                  fontSize: selectedPainting.painting.titleFontSize
                    ? `${Math.max(14, Math.min(32, selectedPainting.painting.titleFontSize))}px`
                    : undefined,
                  color: selectedPainting.painting.titleColor || undefined,
                }}
              >
                {selectedPainting.painting.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => sceneActionsRef.current?.focusCenter('overview')}
              className="rounded-lg p-1 text-stone-400 hover:bg-white/10 hover:text-stone-100"
              aria-label="Đóng xem tranh"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p
            className="mt-2.5 text-xs leading-relaxed text-stone-300"
            style={{
              fontSize: selectedPainting.painting.captionFontSize
                ? `${Math.max(10, Math.min(22, selectedPainting.painting.captionFontSize))}px`
                : undefined,
              color: selectedPainting.painting.captionColor || undefined,
            }}
          >
            {selectedPainting.painting.caption || 'Tư liệu lịch sử trưng bày xung quanh hiện vật.'}
          </p>
          <button
            type="button"
            onClick={() => sceneActionsRef.current?.focusCenter('overview')}
            className="museum-gold-sheen mt-4 w-full rounded-lg px-3 py-2 text-xs font-semibold text-stone-950"
          >
            Quay lại xoay hiện vật 360°
          </button>
        </div>
      )}

      {/* 3D WebGL displays the standing Gold Board in-scene; Turntable Video displays its Gold Board side-by-side above */}

      {/* Collapsible Unified Bottom Control Dock (hidden during Guided Tour so bottom-left Tour HUD stays clear) */}
      {!isGuidedTourActive && (
      <div className="fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="mb-1.5 flex items-center gap-1.5 rounded-t-lg border border-b-0 border-amber-500/25 bg-[#171310]/95 px-3 py-1 text-[11px] font-medium text-amber-200 transition-colors hover:bg-[#241d18] whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>{dockCollapsed ? 'Hiện điều khiển' : 'Thu gọn'}</span>
        </button>

        {!dockCollapsed && (
          <div className="flex max-w-[94vw] flex-wrap items-center justify-center gap-2 rounded-xl border border-amber-500/25 bg-[#171310]/95 px-3 py-2 shadow-2xl">
            {!hasExternal3dOnly && (
              <>
                <button
                  type="button"
                  onClick={() => setAutoRotate((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    autoRotate
                      ? 'bg-amber-600/25 text-amber-200 border border-amber-500/40'
                      : 'bg-stone-900 text-stone-300 border border-stone-800 hover:text-white'
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>{autoRotate ? 'Đang tự xoay' : 'Tự xoay 360°'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (hasTurntableVideo) {
                      setTurntableZoom(1);
                    } else {
                      sceneActionsRef.current?.focusCenter('overview');
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0"
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>Toàn cảnh</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (hasTurntableVideo) {
                      setTurntableZoom((z) => (z > 1.25 ? 1 : 1.45));
                    } else {
                      sceneActionsRef.current?.focusCenter('closeup');
                    }
                  }}
                  className="rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0"
                >
                  Cận cảnh
                </button>
              </>
            )}

            {!hasTurntableVideo && !hasExternal3dOnly && (
              <>
                <button
                  type="button"
                  onClick={() => sceneActionsRef.current?.focusCenter('info')}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-950/60 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-900/70 whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5 text-amber-300" />
                  <span>Bảng thông tin</span>
                </button>
                <button
                  type="button"
                  onClick={() => sceneActionsRef.current?.focusCenter('gallery')}
                  className="rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0"
                >
                  Phòng tranh
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleCycleLightingPreset}
              title="Nhấn để đổi kiểu đánh đèn trưng bày 3D"
              className="flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0"
            >
              <Sun className="h-3.5 w-3.5 text-amber-300" />
              <span>Đèn: {LIGHTING_PRESETS[activePreset].shortLabel}</span>
            </button>

            <button
              type="button"
              data-music-toggle="true"
              onClick={onToggleMusic}
              className="flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0"
            >
              {isMusicPlaying ? <Volume2 className="h-3.5 w-3.5 text-amber-300" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span>{isMusicPlaying ? 'Tắt nhạc' : 'Nhạc nền'}</span>
            </button>
          </div>
        )}
      </div>
      )}
    </div>
  );
};
