import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Frame,
  HelpCircle,
  Images,
  MessageSquareHeart,
  Move,
  RotateCw,
  Tv,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DEFAULT_LOBBY_HISTORY_PAINTINGS,
  clampLedMarqueeFontSize,
  resolveLedMarqueeFontSpec,
  sanitizeLedMarqueeFontFamily,
} from '../data/defaultMuseumData';
import { resolveDriveMediaFallbackUrl, resolveDriveMediaUrl } from '../lib/driveService';
import {
  getExhibitScratchLevel,
  getExhibitVintageWear,
  getExhibitVitrineScale,
} from '../lib/external3d';
import { loadGlbArrayBufferWithChunks } from '../lib/glbLoader';
import {
  clampLightingNumber,
  computeVitrineLighting,
  getWarmthPalette,
  sanitizeLightingWarmth,
} from '../lib/lightingPresets';
import { applyVintageWearToObject3D } from '../three/vintageWear';
import {
  attachLobbyTvAutoUnmute,
  cancelLobbyTvFade,
  clearLobbyTvAutoUnmute,
  disposePersistedLobbyTv,
  ensureLobbyTvVideoHost,
  getLobbyTvKeepAlive,
  persistedLobbyTvState,
  setLobbyTvKeepAlive,
  startLobbyTvVolumeRamp,
} from '../lib/lobbyTvMedia';
import {
  GalleryPainting,
  MuseumExhibit,
  MuseumSettings,
  MuseumVisitStats,
  TextStyleConfig,
  VisitorGuestbookEntry,
} from '../types/museum';
import { buildProceduralExhibit } from '../three/proceduralExhibits';
import { VisitorPhotoBoothModal } from './VisitorPhotoBoothModal';

export type HallRoom = 'lobby' | 'paintings' | 'exhibits' | 'guestbook';
export type SideRoom = 'paintings' | 'exhibits' | 'guestbook';

export interface MuseumHallActions {
  enterRoomSlowly: (target: SideRoom) => boolean;
  returnToLobbySlowly: () => boolean;
  focusLobbyOverview: () => void;
  focusLobbyVitrine: () => void;
  focusLobbyTv: () => void;
  focusLobbyPainting: (index: number) => void;
  closeModals: () => void;
  focusCorridorItem: (index: number) => void;
  focusPhotobooth: () => void;
  openPhotobooth: () => void;
  setLobbyTvPlaying: (playing: boolean) => void;
}

interface MuseumHall3DProps {
  settings: MuseumSettings;
  exhibits: MuseumExhibit[];
  guestbookEntries: VisitorGuestbookEntry[];
  visitOverview?: MuseumVisitStats;
  room: HallRoom;
  initialCorridorZ: number;
  onRoomChange: (nextRoom: HallRoom, corridorZ?: number) => void;
  onSelectExhibit: (exhibit: MuseumExhibit, corridorZ: number) => void;
  onCreateGuestbookEntry: (input: {
    visitorName: string;
    message: string;
    photoDataUrl: string;
  }) => Promise<void>;
  onLobbyTvPlaybackChange?: (playing: boolean) => void;
  onSideRoomEnterStart?: (target: SideRoom) => void;
  onLobbyReturnStart?: () => void;
  onStartGuidedTour?: () => void;
  isGuidedTourActive?: boolean;
  deferLobbyTv?: boolean;
  hallActionsRef?: React.MutableRefObject<MuseumHallActions | null>;
}

interface DoorAnimState {
  target: SideRoom;
  elapsed: number;
  duration: number;
  camP0: THREE.Vector3;
  camP1: THREE.Vector3;
  camP2: THREE.Vector3;
  camP3: THREE.Vector3;
  lookP0: THREE.Vector3;
  lookP1: THREE.Vector3;
  lookP2: THREE.Vector3;
}

interface ReturnAnimState {
  fromRoom: SideRoom;
  elapsed: number;
  duration: number;
  startZ: number;
  endZ: number;
  startYaw: number;
  endYaw: number;
  startPitch: number;
}

interface LobbyWalkAnimState {
  elapsed: number;
  duration: number;
  camP0: THREE.Vector3;
  camP1: THREE.Vector3;
  camP2: THREE.Vector3;
  camP3: THREE.Vector3;
  lookP0: THREE.Vector3;
  lookP1: THREE.Vector3;
  lookP2: THREE.Vector3;
  onArriveIndex: number | null;
}

const persistedLoadedImageCache = new Map<string, HTMLImageElement | HTMLCanvasElement>();
let persistedLobbyBackdropUrl = '';

const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _lobbyBgColor = new THREE.Color(0x110b0a);
const _corridorBgColor = new THREE.Color(0x1b140f);

let cachedSoftwareWebGL: boolean | null = null;
function detectSoftwareWebGL(): boolean {
  if (cachedSoftwareWebGL !== null) return cachedSoftwareWebGL;
  try {
    const c = document.createElement('canvas');
    const gl =
      (c.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (c.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) {
      cachedSoftwareWebGL = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareWebGL = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareWebGL;
  } catch {
    cachedSoftwareWebGL = false;
    return false;
  }
}

let cachedMobileDevice: boolean | null = null;
function detectMobileDevice(): boolean {
  if (cachedMobileDevice !== null) return cachedMobileDevice;
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Zalo|FBAN|FBAV|Line/i.test(ua)) {
    cachedMobileDevice = true;
    return true;
  }
  try {
    cachedMobileDevice =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    return cachedMobileDevice;
  } catch {
    cachedMobileDevice = false;
    return false;
  }
}

function isLegacyIOSHall(): boolean {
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

let persistedHallDracoLoader: DRACOLoader | null = null;
let persistedHallGltfLoader: GLTFLoader | null = null;
function getPersistedHallGltfLoader(): GLTFLoader {
  if (!persistedHallGltfLoader) {
    const legacyIos = isLegacyIOSHall();
    persistedHallDracoLoader = new DRACOLoader();
    persistedHallDracoLoader.setDecoderPath(
      'https://www.gstatic.com/draco/versioned/decoders/1.5.7/'
    );
    persistedHallDracoLoader.setWorkerLimit(detectMobileDevice() || legacyIos ? 1 : 2);
    if (legacyIos) {
      persistedHallDracoLoader.setDecoderConfig({ type: 'js' });
    }
    persistedHallDracoLoader.preload();
    persistedHallGltfLoader = new GLTFLoader();
    persistedHallGltfLoader.setDRACOLoader(persistedHallDracoLoader);
    persistedHallGltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }
  return persistedHallGltfLoader;
}

const persistedVitrineCache = new Map<string, THREE.Group>();
const MAX_VITRINE_CACHE_ENTRIES = 4;

function clampVitrineTextures(root: THREE.Object3D, maxDim: number, maxAniso: number) {
  const seenTex = new Set<THREE.Texture>();
  const downscaleTex = (tex: THREE.Texture | null | undefined): THREE.Texture | null => {
    if (!tex || seenTex.has(tex)) return tex || null;
    seenTex.add(tex);
    const img = tex.image as
      | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
      | undefined;
    const w = img?.naturalWidth || img?.width || 0;
    const h = img?.naturalHeight || img?.height || 0;
    tex.anisotropy = Math.min(2, maxAniso);
    if (!w || !h || Math.max(w, h) <= maxDim) {
      return tex;
    }
    try {
      const scale = maxDim / Math.max(w, h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return tex;
      ctx.drawImage(tex.image as CanvasImageSource, 0, 0, canvas.width, canvas.height);
      const resized = new THREE.CanvasTexture(canvas);
      resized.colorSpace = tex.colorSpace;
      resized.wrapS = tex.wrapS;
      resized.wrapT = tex.wrapT;
      resized.flipY = tex.flipY;
      resized.repeat.copy(tex.repeat);
      resized.offset.copy(tex.offset);
      resized.rotation = tex.rotation;
      resized.center.copy(tex.center);
      resized.anisotropy = Math.min(2, maxAniso);
      resized.needsUpdate = true;
      const closeable = tex.image as { close?: () => void } | undefined;
      if (!isLegacyIOSHall() && typeof closeable?.close === 'function') {
        try {
          closeable.close();
        } catch {
          // ignore
        }
      }
      tex.dispose();
      return resized;
    } catch {
      return tex;
    }
  };

  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) std.map = downscaleTex(std.map);
      if (std.normalMap) std.normalMap = downscaleTex(std.normalMap);
      if (std.roughnessMap) std.roughnessMap = downscaleTex(std.roughnessMap);
      if (std.metalnessMap) std.metalnessMap = downscaleTex(std.metalnessMap);
      if (std.emissiveMap) std.emissiveMap = downscaleTex(std.emissiveMap);
      if (std.aoMap) std.aoMap = downscaleTex(std.aoMap);
      if (std.bumpMap) std.bumpMap = downscaleTex(std.bumpMap);
      if (std.alphaMap) std.alphaMap = downscaleTex(std.alphaMap);
      std.needsUpdate = true;
    }
  });
}

function markSharedVitrineAssets(root: THREE.Object3D) {
  root.traverse((child) => {
    child.userData.__sharedVitrineAsset = true;
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.userData.__sharedVitrineAsset = true;
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.userData.__sharedVitrineAsset = true;
      }
    }
  });
}

function disposeVitrineTemplate(root: THREE.Object3D) {
  const seenTex = new Set<THREE.Texture>();
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        const maps = [
          std.map,
          std.normalMap,
          std.roughnessMap,
          std.metalnessMap,
          std.emissiveMap,
          std.aoMap,
          std.bumpMap,
          std.alphaMap,
        ];
        for (const t of maps) {
          if (t && !seenTex.has(t)) {
            seenTex.add(t);
            t.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

function downscaleImageForTexture(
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

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${line} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      line = next;
    } else {
      lines.push(line);
      line = words[i];
    }
  }
  lines.push(line);
  return lines;
}

const MUSEUM_SERIF_FONT = '"Cormorant Garamond", "Times New Roman", "Noto Serif", serif';
const MUSEUM_SANS_FONT = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';

/**
 * Glossy white patterned cement tile ("gạch bông trắng bóng bẩy") procedural color, roughness, and bump canvases (2x2 tiles)
 */
let cachedTileCanvases: {
  colorCanvas: HTMLCanvasElement;
  roughnessCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
} | null = null;
function createWhitePatternedTileCanvases(): {
  colorCanvas: HTMLCanvasElement;
  roughnessCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
} {
  if (cachedTileCanvases) return cachedTileCanvases;
  const size = 512;
  const tile = size / 2;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  const roughnessCanvas = document.createElement('canvas');
  roughnessCanvas.width = size;
  roughnessCanvas.height = size;
  const rCtx = roughnessCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Smooth porcelain-white glaze base + low-roughness mirror finish + raised flat tile face
  ctx.fillStyle = '#f8f7f3';
  ctx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#1b1b1b'; // ~0.106 base roughness on glazed porcelain
  rCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#ebebeb';
  bCtx.fillRect(0, 0, size, size);

  const tileShades = ['#fbfaf7', '#f5f4ef', '#f7f6f2', '#faf9f5'];

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const tx = col * tile;
      const ty = row * tile;
      const cx = tx + tile / 2;
      const cy = ty + tile / 2;

      // Subtle porcelain glaze gradient per tile
      const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, tile * 0.72);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, tileShades[(row * 2 + col) % tileShades.length]);
      ctx.fillStyle = grad;
      ctx.fillRect(tx + 3, ty + 3, tile - 6, tile - 6);

      // Subtle glossy polish sheen variance per tile
      rCtx.fillStyle = (row + col) % 2 === 0 ? '#161616' : '#1f1f1f';
      rCtx.fillRect(tx + 3, ty + 3, tile - 6, tile - 6);

      // Classic "gạch bông" delicate outer framing fillet
      ctx.strokeStyle = 'rgba(176, 168, 155, 0.42)';
      ctx.lineWidth = 2;
      ctx.strokeRect(tx + 12, ty + 12, tile - 24, tile - 24);

      ctx.strokeStyle = 'rgba(202, 168, 96, 0.34)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(tx + 18, ty + 18, tile - 36, tile - 36);

      // Corner quarter-rosettes that align seamlessly across adjacent tiles into full stars
      const cornerOffsets: Array<[number, number, number, number]> = [
        [tx, ty, 0, Math.PI / 2],
        [tx + tile, ty, Math.PI / 2, Math.PI],
        [tx + tile, ty + tile, Math.PI, Math.PI * 1.5],
        [tx, ty + tile, Math.PI * 1.5, Math.PI * 2],
      ];
      for (const [kx, ky, a0, a1] of cornerOffsets) {
        ctx.fillStyle = 'rgba(196, 189, 178, 0.36)';
        ctx.beginPath();
        ctx.moveTo(kx, ky);
        ctx.arc(kx, ky, 34, a0, a1);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(196, 158, 86, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(kx, ky, 40, a0, a1);
        ctx.stroke();
      }

      // Symmetrical 8-petal white/pearl-grey/champagne-gold encaustic floral medallion
      ctx.save();
      ctx.translate(cx, cy);

      // Octagonal halo lattice
      ctx.strokeStyle = 'rgba(164, 156, 144, 0.35)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let p = 0; p < 8; p++) {
        const ang = (p * Math.PI) / 4 + Math.PI / 8;
        const px = Math.cos(ang) * 76;
        const py = Math.sin(ang) * 76;
        if (p === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      // 8 delicate pointed petals
      for (let p = 0; p < 8; p++) {
        ctx.save();
        ctx.rotate((p * Math.PI) / 4);
        ctx.fillStyle = p % 2 === 0 ? 'rgba(182, 174, 162, 0.34)' : 'rgba(208, 176, 110, 0.28)';
        ctx.beginPath();
        ctx.moveTo(0, -14);
        ctx.quadraticCurveTo(18, -38, 0, -68);
        ctx.quadraticCurveTo(-18, -38, 0, -14);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(148, 140, 128, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      // Center champagne-gold floret ring
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(198, 162, 88, 0.65)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(198, 162, 88, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Crisp recessed tile grout seams
      ctx.strokeStyle = '#d4cfc5';
      ctx.lineWidth = 4;
      ctx.strokeRect(tx, ty, tile, tile);

      rCtx.strokeStyle = '#c8c8c8'; // Matte grout seams (~0.78 roughness)
      rCtx.lineWidth = 5;
      rCtx.strokeRect(tx, ty, tile, tile);

      bCtx.strokeStyle = '#404040'; // Recessed grout groove
      bCtx.lineWidth = 5;
      bCtx.strokeRect(tx, ty, tile, tile);
    }
  }

  cachedTileCanvases = { colorCanvas, roughnessCanvas, bumpCanvas };
  return cachedTileCanvases;
}

/**
 * Seamless wall-to-wall royal crimson damask velvet carpet canvas
 */
let cachedFullCrimsonCarpetCanvas: HTMLCanvasElement | null = null;
function createFullCrimsonCarpetCanvas(): HTMLCanvasElement {
  if (cachedFullCrimsonCarpetCanvas) return cachedFullCrimsonCarpetCanvas;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#751313';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle velvet woven cross-grain
  for (let y = 0; y < 512; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(165, 36, 36, 0.14)' : 'rgba(54, 6, 6, 0.16)';
    ctx.fillRect(0, y, 512, 2);
  }
  for (let x = 0; x < 512; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(150, 28, 28, 0.08)' : 'rgba(48, 5, 5, 0.09)';
    ctx.fillRect(x, 0, 2, 512);
  }

  // Seamless repeating royal damask diamond & gold-thread lattice motifs
  for (let y = 0; y < 512; y += 64) {
    for (let x = 0; x < 512; x += 64) {
      const cx = x + ((y / 64) % 2) * 32;
      const cy = y + 32;

      ctx.strokeStyle = 'rgba(66, 8, 8, 0.36)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 20);
      ctx.lineTo(cx + 18, cy);
      ctx.lineTo(cx, cy + 20);
      ctx.lineTo(cx - 18, cy);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(225, 178, 92, 0.11)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 12);
      ctx.lineTo(cx + 11, cy);
      ctx.lineTo(cx, cy + 12);
      ctx.lineTo(cx - 11, cy);
      ctx.closePath();
      ctx.stroke();
    }
  }

  cachedFullCrimsonCarpetCanvas = canvas;
  return canvas;
}

/**
 * Ornate gilded-gold & deep-crimson perimeter carpet border strip (u: wall -> interior, v: repeating fret)
 */
let cachedGoldCarpetBorderCanvas: HTMLCanvasElement | null = null;
function createGoldCarpetBorderCanvas(): HTMLCanvasElement {
  if (cachedGoldCarpetBorderCanvas) return cachedGoldCarpetBorderCanvas;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Rich crimson base transitioning smoothly into the main carpet at u=1
  ctx.fillStyle = '#751313';
  ctx.fillRect(0, 0, 256, 256);

  // Outer deep burgundy seam against the wall molding
  ctx.fillStyle = '#420808';
  ctx.fillRect(0, 0, 24, 256);

  // Primary satin-gold border band
  const outerGold = ctx.createLinearGradient(24, 0, 60, 0);
  outerGold.addColorStop(0, '#b5802b');
  outerGold.addColorStop(0.45, '#f6db92');
  outerGold.addColorStop(1, '#cf993e');
  ctx.fillStyle = outerGold;
  ctx.fillRect(24, 0, 36, 256);

  // Dark crimson decorative frieze band with repeating gold museum fret motifs
  ctx.fillStyle = '#530c0c';
  ctx.fillRect(60, 0, 92, 256);

  ctx.strokeStyle = '#e5b95d';
  ctx.lineWidth = 5;
  for (let y = 0; y < 256; y += 32) {
    ctx.strokeRect(72, y + 6, 68, 20);
    ctx.fillStyle = '#f3d485';
    ctx.fillRect(94, y + 12, 24, 8);
  }

  // Secondary gilded weave band
  const innerGold = ctx.createLinearGradient(152, 0, 182, 0);
  innerGold.addColorStop(0, '#c99338');
  innerGold.addColorStop(0.5, '#fae4a5');
  innerGold.addColorStop(1, '#bd882e');
  ctx.fillStyle = innerGold;
  ctx.fillRect(152, 0, 30, 256);

  // Fine inner crimson gap + crisp inner gold pinstripe
  ctx.fillStyle = '#5a0e0e';
  ctx.fillRect(182, 0, 20, 256);

  ctx.fillStyle = '#efd07c';
  ctx.fillRect(202, 0, 12, 256);

  // Soft transition onto wall-to-wall crimson carpet
  const edgeFade = ctx.createLinearGradient(214, 0, 256, 0);
  edgeFade.addColorStop(0, '#5a0e0e');
  edgeFade.addColorStop(1, '#751313');
  ctx.fillStyle = edgeFade;
  ctx.fillRect(214, 0, 42, 256);

  cachedGoldCarpetBorderCanvas = canvas;
  return canvas;
}

/**
 * Classical museum damask/boiserie plaster wall texture
 */
let cachedMuseumWallCanvas: HTMLCanvasElement | null = null;
function createMuseumWallTexture(): THREE.CanvasTexture {
  if (!cachedMuseumWallCanvas) {
    const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#3a2c22');
  grad.addColorStop(0.55, '#4b392b');
  grad.addColorStop(1, '#33261d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle vertical silk-damask stripes
  ctx.fillStyle = 'rgba(215, 175, 108, 0.04)';
  for (let x = 0; x < 512; x += 32) {
    ctx.fillRect(x, 0, 10, 512);
  }

  // Recessed gilded boiserie panel rectangle
  ctx.strokeStyle = 'rgba(218, 176, 94, 0.35)';
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 48, 440, 416);
  ctx.strokeStyle = 'rgba(20, 14, 10, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 60, 416, 392);

    cachedMuseumWallCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedMuseumWallCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Gala Stage Center Red Carpet — clean minimal royal crimson velvet with subtle thin double gold border
 */
function createGalaStageCarpetCanvas(w = 1024, h = 824): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const maxR = Math.max(w, h) * 0.62;

  // Deep royal crimson base with soft warm stage center gradient
  const bg = ctx.createRadialGradient(w / 2, h / 2, 48, w / 2, h / 2, maxR);
  bg.addColorStop(0, '#a81418');
  bg.addColorStop(0.55, '#820c0e');
  bg.addColorStop(1, '#580608');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle plush velvet pile texture
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(255, 190, 140, 0.03)' : 'rgba(28, 2, 2, 0.12)';
    ctx.fillRect(0, y, w, 2);
  }

  // Clean outer amber-gold border
  ctx.strokeStyle = '#ff9d24';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = '#ffe58f';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // Simple refined inner thin gold hairline border
  ctx.strokeStyle = 'rgba(234, 184, 84, 0.85)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  return canvas;
}

/**
 * Authentic 3:2 Vietnamese ceremonial woven-silk flag texture:
 * - 'party': Cờ Đảng Cộng sản Việt Nam (vivid crimson + golden yellow hammer & sickle)
 * - 'national': Cờ Tổ quốc Việt Nam (vivid crimson + exact golden yellow 5-point star)
 */
function createCeremonialFlagTexture(kind: 'party' | 'national'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 682;
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;

  // Official rich vermilion red silk field (#DA251D)
  ctx.fillStyle = '#da251d';
  ctx.fillRect(0, 0, w, h);

  // Subtle radial warm center lift so flag feels illuminated on the royal wall
  const sheen = ctx.createRadialGradient(cx, cy - 30, 40, cx, cy, w * 0.62);
  sheen.addColorStop(0, 'rgba(255, 92, 64, 0.22)');
  sheen.addColorStop(0.6, 'rgba(218, 37, 29, 0)');
  sheen.addColorStop(1, 'rgba(72, 6, 6, 0.28)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  const drawEmblem = () => {
    ctx.save();
    ctx.fillStyle = '#ffde00';
    ctx.shadowColor = 'rgba(110, 12, 8, 0.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;

    if (kind === 'national') {
      // Exact mathematically constructed 5-pointed star (outer radius = 1/5 flag width)
      const outerR = w * 0.2;
      const innerR = outerR * (Math.sin(Math.PI / 10) / Math.sin((3 * Math.PI) / 10));
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? outerR : innerR;
        const px = cx + Math.cos(angle) * rad;
        const py = cy + Math.sin(angle) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      // Authentic balanced Vietnamese Communist Party Hammer & Sickle emblem
      ctx.translate(cx, cy + 6);
      const s = 1.04;
      ctx.scale(s, s);

      // 1. Sickle (Lưỡi liềm & cán liềm)
      ctx.beginPath();
      // Smooth bold crescent blade sweeping from bottom-left heel around the right & over top to upper-left tip
      ctx.moveTo(-70, 92);
      ctx.bezierCurveTo(18, 128, 128, 72, 134, -22);
      ctx.bezierCurveTo(140, -118, 66, -182, -26, -172);
      ctx.bezierCurveTo(-56, -168, -74, -158, -86, -148);
      // Taper back along inner curve of the blade (sharp clean crescent profile)
      ctx.bezierCurveTo(-50, -152, -16, -148, 18, -128);
      ctx.bezierCurveTo(84, -90, 98, -2, 62, 54);
      ctx.bezierCurveTo(36, 94, -18, 108, -62, 82);
      ctx.closePath();
      ctx.fill();

      const fillRoundRect = (rx: number, ry: number, rw: number, rh: number, rr: number) => {
        const r = Math.min(rr, rw / 2, rh / 2);
        ctx.beginPath();
        ctx.moveTo(rx + r, ry);
        ctx.lineTo(rx + rw - r, ry);
        ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
        ctx.lineTo(rx + rw, ry + rh - r);
        ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
        ctx.lineTo(rx + r, ry + rh);
        ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
        ctx.lineTo(rx, ry + r);
        ctx.quadraticCurveTo(rx, ry, rx + r, ry);
        ctx.closePath();
        ctx.fill();
      };

      // Sickle heel + handle extending diagonally toward lower-left
      ctx.save();
      ctx.translate(-58, 72);
      ctx.rotate((46 * Math.PI) / 180);
      fillRoundRect(-16, -8, 32, 24, 6);
      fillRoundRect(-18, 10, 36, 86, 12);
      ctx.restore();

      // 2. Hammer (Chiếc búa: handle sloping down-right, heavy rectangular head upper-left)
      ctx.save();
      ctx.rotate((-45 * Math.PI) / 180);
      // Long sturdy hammer handle crossing cleanly in front of sickle
      fillRoundRect(-17, -96, 34, 246, 10);
      // Heavy rectangular hammer head perpendicular to handle at upper-left end
      ctx.beginPath();
      ctx.moveTo(-68, -138);
      ctx.lineTo(54, -138);
      ctx.lineTo(68, -104);
      ctx.lineTo(54, -76);
      ctx.lineTo(-68, -76);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  };

  drawEmblem();

  // Delicate vertical satin-silk drape folds across the flag for realistic 3D textile depth
  for (let x = 0; x < w; x += 2) {
    const wave = Math.sin((x / w) * Math.PI * 10);
    if (wave > 0) {
      ctx.fillStyle = `rgba(255, 224, 192, ${wave * 0.042})`;
    } else {
      ctx.fillStyle = `rgba(48, 2, 2, ${-wave * 0.075})`;
    }
    ctx.fillRect(x, 0, 2, h);
  }

  // Subtle top rod shadow right beneath the gilded hanging crossbar
  const topShadow = ctx.createLinearGradient(0, 0, 0, 34);
  topShadow.addColorStop(0, 'rgba(35, 2, 2, 0.34)');
  topShadow.addColorStop(1, 'rgba(35, 2, 2, 0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, w, 34);

  // Subtle fine woven silk horizontal threads
  ctx.fillStyle = 'rgba(255, 255, 255, 0.018)';
  for (let y = 0; y < h; y += 3) {
    ctx.fillRect(0, y, w, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dramatic Crimson & Gilded-Gold Stage Backdrop Canvas matching the Gala Stage style
 */
function createStageBackdropTexture(
  siteTitle = 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH',
  plaqueTitle = 'BẢO TÀNG SỐ HTV',
  redrawTasks?: Array<() => void>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 896;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const w = 1536;
    const h = 896;
    const cx = w / 2;

    // Rich theatrical crimson gradient with top stage floodlight glow
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#4f0407');
    bg.addColorStop(0.32, '#8f0b10');
    bg.addColorStop(0.75, '#72070a');
    bg.addColorStop(1, '#3b0304');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const topBloom = ctx.createRadialGradient(cx, 120, 40, cx, 310, 820);
    topBloom.addColorStop(0, 'rgba(255, 198, 92, 0.3)');
    topBloom.addColorStop(0.55, 'rgba(220, 52, 24, 0.16)');
    topBloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topBloom;
    ctx.fillRect(0, 0, w, h);

    // Sweeping gilded-gold heritage dragon/cloud arcs on left & right wings of backdrop
    const drawFlankOrnament = (side: -1 | 1) => {
      ctx.save();
      ctx.translate(cx + side * 535, 440);
      ctx.scale(side, 1);

      for (let r = 0; r < 5; r++) {
        ctx.strokeStyle = r % 2 === 0 ? 'rgba(246, 206, 108, 0.42)' : 'rgba(218, 152, 48, 0.25)';
        ctx.lineWidth = 4 - r * 0.45;
        ctx.beginPath();
        ctx.arc(40, 20, 130 + r * 40, Math.PI * 0.65, Math.PI * 1.48);
        ctx.stroke();
      }

      // Stylized golden clouds
      const clouds = [
        [-95, -225, 52],
        [45, -145, 40],
        [-75, 195, 58],
        [65, 250, 44],
      ];
      for (const [clx, cly, clr] of clouds) {
        ctx.fillStyle = 'rgba(244, 196, 92, 0.2)';
        ctx.strokeStyle = 'rgba(255, 224, 134, 0.48)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(clx, cly, clr * 0.52, 0, Math.PI * 2);
        ctx.arc(clx + clr * 0.42, cly + 8, clr * 0.38, 0, Math.PI * 2);
        ctx.arc(clx - clr * 0.4, cly + 10, clr * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Golden ceremonial pillar silhouettes at lower flank
      for (let k = 0; k < 4; k++) {
        const px = -110 + k * 54;
        const ph = 105 + (k % 3) * 40;
        const py = 448 - ph;
        const pGrad = ctx.createLinearGradient(px, py, px + 26, py);
        pGrad.addColorStop(0, '#96651b');
        pGrad.addColorStop(0.5, '#f6d67a');
        pGrad.addColorStop(1, '#8c5c16');
        ctx.fillStyle = pGrad;
        ctx.fillRect(px, py, 24, ph);
        ctx.fillStyle = '#ffe99d';
        ctx.fillRect(px - 6, py - 8, 36, 9);
      }
      ctx.restore();
    };
    drawFlankOrnament(-1);
    drawFlankOrnament(1);

    // Ornate double gold frame around the backdrop
    ctx.strokeStyle = '#e6b655';
    ctx.lineWidth = 10;
    ctx.strokeRect(22, 22, w - 44, h - 44);
    ctx.strokeStyle = 'rgba(255, 232, 162, 0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(38, 38, w - 76, h - 76);

    // Subtle golden sunburst medallion halo behind the upper-center HTV Logo mount zone
    const crestHalo = ctx.createRadialGradient(cx, 195, 22, cx, 195, 230);
    crestHalo.addColorStop(0, 'rgba(255, 224, 134, 0.36)');
    crestHalo.addColorStop(0.55, 'rgba(235, 166, 56, 0.14)');
    crestHalo.addColorStop(1, 'rgba(235, 166, 56, 0)');
    ctx.fillStyle = crestHalo;
    ctx.beginPath();
    ctx.arc(cx, 195, 230, 0, Math.PI * 2);
    ctx.fill();

    // Engraved divider & colossal ceremonial "BẢO TÀNG SỐ HTV" typography
    ctx.fillStyle = 'rgba(252, 214, 120, 0.78)';
    ctx.fillRect(cx - 430, 326, 860, 4);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const mainHeading = (plaqueTitle || 'BẢO TÀNG SỐ HTV').normalize('NFC').toUpperCase().slice(0, 36);
    let headingFontSize = 148;
    ctx.font = `800 ${headingFontSize}px ${MUSEUM_SERIF_FONT}`;
    const measuredW = ctx.measureText(mainHeading).width;
    const maxHeadingW = 1320;
    if (measuredW > maxHeadingW) {
      headingFontSize = Math.max(76, Math.floor((headingFontSize * maxHeadingW) / measuredW));
      ctx.font = `800 ${headingFontSize}px ${MUSEUM_SERIF_FONT}`;
    }

    const headingY = 468;
    ctx.fillStyle = 'rgba(18, 2, 2, 0.78)';
    ctx.fillText(mainHeading, cx, headingY + 7);

    ctx.save();
    ctx.shadowColor = 'rgba(255, 198, 72, 0.6)';
    ctx.shadowBlur = 26;
    const goldTextGrad = ctx.createLinearGradient(cx - 640, headingY - 76, cx + 640, headingY + 76);
    goldTextGrad.addColorStop(0, '#e8b347');
    goldTextGrad.addColorStop(0.28, '#fff5cc');
    goldTextGrad.addColorStop(0.5, '#ffffff');
    goldTextGrad.addColorStop(0.72, '#fff2bc');
    goldTextGrad.addColorStop(1, '#dfa238');
    ctx.fillStyle = goldTextGrad;
    ctx.fillText(mainHeading, cx, headingY);
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 244, 196, 0.68)';
    ctx.lineWidth = 2.4;
    ctx.strokeText(mainHeading, cx, headingY);

    const subHeading = (siteTitle || 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH').normalize('NFC').toUpperCase();
    ctx.font = `700 32px ${MUSEUM_SANS_FONT}`;
    ctx.fillStyle = 'rgba(16, 2, 2, 0.65)';
    ctx.fillText(subHeading.slice(0, 52), cx, 606 + 3);
    ctx.fillStyle = '#ffe8ad';
    ctx.fillText(subHeading.slice(0, 52), cx, 606);

    ctx.font = `600 22px ${MUSEUM_SANS_FONT}`;
    ctx.fillStyle = 'rgba(255, 224, 156, 0.88)';
    ctx.fillText('KHÔNG GIAN TRƯNG BÀY HIỆN VẬT & TƯ LIỆU LỊCH SỬ HTV'.normalize('NFC'), cx, 666);
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

/**
 * Vertical red / warm-amber architectural stage wall uplight cone wash
 */
const cachedUplightCanvases = new Map<string, HTMLCanvasElement>();
function createWallUplightWashTexture(rgbInner: string, rgbMid: string): THREE.CanvasTexture {
  const key = `${rgbInner}|${rgbMid}`;
  let canvas = cachedUplightCanvases.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    const vert = ctx.createLinearGradient(0, 512, 0, 0);
    vert.addColorStop(0, `rgba(${rgbInner}, 0.92)`);
    vert.addColorStop(0.32, `rgba(${rgbMid}, 0.56)`);
    vert.addColorStop(0.72, `rgba(${rgbMid}, 0.16)`);
    vert.addColorStop(1, `rgba(${rgbMid}, 0)`);
    ctx.fillStyle = vert;
    ctx.fillRect(0, 0, 256, 512);

    // Taper horizontally so it forms a soft dramatic uplight cone
    ctx.globalCompositeOperation = 'destination-in';
    const horiz = ctx.createRadialGradient(128, 430, 14, 128, 300, 178);
    horiz.addColorStop(0, 'rgba(255,255,255,1)');
    horiz.addColorStop(0.55, 'rgba(255,255,255,0.62)');
    horiz.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = horiz;
    ctx.fillRect(0, 0, 256, 512);
    cachedUplightCanvases.set(key, canvas);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Dark atmospheric arena wall paneling texture for the Gala Stage Lobby
 */
let cachedStageArenaWallCanvas: HTMLCanvasElement | null = null;
function createStageArenaWallTexture(): THREE.CanvasTexture {
  if (!cachedStageArenaWallCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#140c0b');
    grad.addColorStop(0.6, '#211413');
    grad.addColorStop(1, '#120b0a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = 'rgba(255, 168, 92, 0.025)';
    for (let x = 0; x < 512; x += 28) {
      ctx.fillRect(x, 0, 6, 512);
    }

    ctx.strokeStyle = 'rgba(218, 166, 78, 0.16)';
    ctx.lineWidth = 4;
    ctx.strokeRect(28, 36, 456, 440);
    cachedStageArenaWallCanvas = canvas;
  }

  const tex = new THREE.CanvasTexture(cachedStageArenaWallCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Seamless 3x-tall glowing RED LED marquee ticker texture wrapping 360° above the Grand Lobby
 */
function createLedMarqueeTexture(
  rawText: string,
  fontFamily: string | undefined,
  fontSizePx: number | undefined,
  marqueeRadius: number,
  marqueeH: number,
  maxTexWidth: number,
  redrawTasks?: Array<() => void>,
  onRepeatChange?: (repeatCount: number) => void
): { texture: THREE.CanvasTexture; repeatCount: number } {
  const canvas = document.createElement('canvas');
  canvas.width = maxTexWidth >= 4096 ? 4096 : 2048;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  const message =
    (rawText || '').trim() ||
    'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH';
  const displayUnit = `${message.toUpperCase()}   ✦   `;
  const fontSpec = resolveLedMarqueeFontSpec(fontFamily);
  const requestedFontSize = clampLedMarqueeFontSize(fontSizePx);
  const circumference = 2 * Math.PI * marqueeRadius;
  const fullVirtualW = canvas.height * (circumference / Math.max(0.25, marqueeH));

  let activeRepeatCount = 2;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;

  const draw = () => {
    const w = canvas.width;
    const h = canvas.height;

    // Deep jet-black / dark-crimson LED cabinet housing for vivid red LED pop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0a0102');
    bg.addColorStop(0.5, '#180305');
    bg.addColorStop(1, '#080102');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle red dot-matrix scanlines
    ctx.fillStyle = 'rgba(255, 42, 42, 0.08)';
    for (let y = 10; y < h; y += 10) {
      ctx.fillRect(0, y, w, 2);
    }

    // Bright glowing red LED top & bottom accent border strips
    ctx.fillStyle = '#ff2626';
    ctx.fillRect(0, 4, w, 8);
    ctx.fillRect(0, h - 12, w, 8);
    ctx.fillStyle = '#ff7b72';
    ctx.fillRect(0, 6, w, 2);
    ctx.fillRect(0, h - 10, w, 2);

    // Measure text at requested height in un-stretched virtual cylinder coordinates
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let fontSize = requestedFontSize;
    ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.cssFamily}`;
    let measuredW = Math.max(120, ctx.measureText(displayUnit).width);

    // Choose integer wrap count around 360° for crispness & seamless edge join
    activeRepeatCount = measuredW <= fullVirtualW / 2 - 140 ? 2 : 1;
    const segmentVirtualW = fullVirtualW / activeRepeatCount;

    // Only gently shrink if the message exceeds the entire available segment width
    if (measuredW > segmentVirtualW - 120) {
      const shrink = (segmentVirtualW - 120) / measuredW;
      fontSize = Math.max(48, Math.floor(fontSize * shrink));
      ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.cssFamily}`;
      measuredW = Math.max(120, ctx.measureText(displayUnit).width);
    }

    const xScale = w / segmentVirtualW;
    const unitCopies = Math.max(1, Math.floor((segmentVirtualW - 60) / measuredW));
    const cellW = segmentVirtualW / unitCopies;

    const textGrad = ctx.createLinearGradient(0, 32, 0, h - 32);
    textGrad.addColorStop(0, '#ff7272');
    textGrad.addColorStop(0.45, '#ff1e1e');
    textGrad.addColorStop(1, '#d91212');

    ctx.save();
    ctx.scale(xScale, 1);
    for (let r = 0; r < unitCopies; r++) {
      const startX = r * cellW + (cellW - measuredW) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(255, 24, 24, 0.92)';
      ctx.shadowBlur = 16;
      ctx.fillStyle = textGrad;
      ctx.fillText(displayUnit, startX, h / 2 + 4);
      ctx.restore();
    }
    ctx.restore();

    tex.repeat.set(-activeRepeatCount, 1);
    tex.needsUpdate = true;
    if (onRepeatChange) onRepeatChange(activeRepeatCount);
  };

  draw();
  if (redrawTasks) redrawTasks.push(draw);

  return { texture: tex, repeatCount: activeRepeatCount };
}

/**
 * Warm brushed plated-gold frieze texture for the upper Lobby crest plate
 */
function createBrushedGoldFriezeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#c68f2d');
  grad.addColorStop(0.28, '#edd07b');
  grad.addColorStop(0.55, '#d7a23f');
  grad.addColorStop(0.82, '#f5dc93');
  grad.addColorStop(1, '#b88224');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle metallic satin brushed grain
  for (let y = 0; y < 512; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(255, 248, 215, 0.055)' : 'rgba(92, 58, 12, 0.04)';
    ctx.fillRect(0, y, 512, 1);
  }

  // Soft warm radial center highlight
  const sheen = ctx.createRadialGradient(256, 256, 24, 256, 256, 280);
  sheen.addColorStop(0, 'rgba(255, 246, 208, 0.24)');
  sheen.addColorStop(1, 'rgba(130, 86, 16, 0.14)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Transparent-background HTV emblem designed to sit directly on the plated-gold Lobby wall
 */
function createHtvLogoTexture(
  titleText = 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH',
  redrawTasks?: Array<() => void>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 420;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const w = 1024;
    const h = 420;
    const cx = w / 2;

    ctx.clearRect(0, 0, w, h);

    // Classic RGB broadcast prism ribbons sweeping gracefully beside the HTV emblem
    const drawRibbon = (radius: number, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx - 120, 154, radius, Math.PI * 0.72, Math.PI * 1.28);
      ctx.stroke();
    };
    drawRibbon(122, '#dc2626', 12);
    drawRibbon(102, '#16a34a', 11);
    drawRibbon(82, '#2563eb', 10);

    // Sculpted deep royal bronze-crimson "HTV" typography with crisp highlight edge on gold
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 italic 164px ${MUSEUM_SANS_FONT}`;
    ctx.fillStyle = 'rgba(255, 248, 214, 0.55)';
    ctx.fillText('HTV', cx - 2, 152);

    const htvGrad = ctx.createLinearGradient(cx - 170, 66, cx + 170, 232);
    htvGrad.addColorStop(0, '#4f1212');
    htvGrad.addColorStop(0.5, '#2b0909');
    htvGrad.addColorStop(1, '#5d1814');
    ctx.fillStyle = htvGrad;
    ctx.fillText('HTV', cx, 156);

    ctx.strokeStyle = '#331206';
    ctx.lineWidth = 3;
    ctx.strokeText('HTV', cx, 156);

    // Clean engraved divider bar
    ctx.fillStyle = '#3b1808';
    ctx.fillRect(cx - 290, 256, 580, 4);

    // Heritage museum title + station subtitle in deep royal bronze
    ctx.fillStyle = '#2c0f06';
    ctx.font = `700 40px ${MUSEUM_SERIF_FONT}`;
    ctx.fillText('BẢO TÀNG SỐ HTV'.normalize('NFC'), cx, 304);

    ctx.fillStyle = '#471d0a';
    ctx.font = `700 20px ${MUSEUM_SANS_FONT}`;
    const safeSub = (titleText || 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH')
      .normalize('NFC')
      .toUpperCase()
      .slice(0, 44);
    ctx.fillText(safeSub, cx, 350);
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

/**
 * Soft warm radial spotlight glow sprite (zero extra dynamic WebGL lights)
 */
let cachedWarmGlowCanvas: HTMLCanvasElement | null = null;
function createWarmGlowTexture(): THREE.CanvasTexture {
  if (!cachedWarmGlowCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
    grad.addColorStop(0, 'rgba(255, 232, 178, 0.85)');
    grad.addColorStop(0.35, 'rgba(255, 204, 120, 0.35)');
    grad.addColorStop(1, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    cachedWarmGlowCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedWarmGlowCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crisp warm-yellow spotlight floor pool texture matching the vitrine pin-spots
 */
let cachedCarpetSpotPoolCanvas: HTMLCanvasElement | null = null;
function createCarpetSpotPoolTexture(): THREE.CanvasTexture {
  if (!cachedCarpetSpotPoolCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 124);
    grad.addColorStop(0, 'rgba(255, 248, 214, 0.72)');
    grad.addColorStop(0.45, 'rgba(255, 241, 192, 0.42)');
    grad.addColorStop(0.76, 'rgba(255, 232, 170, 0.14)');
    grad.addColorStop(1, 'rgba(255, 226, 156, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    cachedCarpetSpotPoolCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedCarpetSpotPoolCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDoorSignTexture(
  label: string,
  kicker: string,
  redrawTasks?: Array<() => void>,
  labelStyle?: TextStyleConfig
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 224;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const grad = ctx.createLinearGradient(0, 0, 768, 224);
    grad.addColorStop(0, '#1a120c');
    grad.addColorStop(0.5, '#332317');
    grad.addColorStop(1, '#1a120c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 768, 224);

    ctx.strokeStyle = '#e1b55c';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 748, 204);
    ctx.strokeStyle = 'rgba(248, 224, 160, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 22, 724, 180);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e5b961';
    ctx.font = `600 22px ${MUSEUM_SERIF_FONT}`;
    ctx.fillText((kicker || '').normalize('NFC'), 384, 56);

    ctx.fillStyle = labelStyle?.color || '#fff4d6';
    const labelSize = Math.max(18, Math.min(54, labelStyle?.fontSize ?? 36));
    ctx.font = `bold ${labelSize}px ${MUSEUM_SERIF_FONT}`;
    const lines = wrapCanvasText(ctx, (label || '').normalize('NFC'), 670).slice(0, 2);
    const startY = lines.length > 1 ? 114 : 132;
    const step = Math.max(26, Math.round(labelSize * 1.15));
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, 384, startY + idx * step);
    });
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

function createItemPlaqueTexture(
  title: string,
  subtitle: string,
  redrawTasks?: Array<() => void>,
  titleStyle?: TextStyleConfig,
  subtitleStyle?: TextStyleConfig
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const grad = ctx.createLinearGradient(0, 0, 640, 160);
    grad.addColorStop(0, '#c8983b');
    grad.addColorStop(0.5, '#ffe79c');
    grad.addColorStop(1, '#c8983b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 160);

    // Warm lifted dark bronze face instead of pitch black for crisp distance legibility
    const innerBg = ctx.createRadialGradient(320, 76, 30, 320, 80, 360);
    innerBg.addColorStop(0, '#3e2a16');
    innerBg.addColorStop(1, '#26180d');
    ctx.fillStyle = innerBg;
    ctx.fillRect(10, 10, 620, 140);

    ctx.strokeStyle = '#ffdf82';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(18, 18, 604, 124);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = titleStyle?.color || '#fff9e6';
    const titleSize = Math.max(16, Math.min(44, titleStyle?.fontSize ?? 31));
    ctx.font = `bold ${titleSize}px ${MUSEUM_SERIF_FONT}`;
    const safeTitle = (title || 'Hiện vật trưng bày').normalize('NFC');
    const lines = wrapCanvasText(ctx, safeTitle, 570).slice(0, 2);
    const y0 = lines.length > 1 ? 54 : 66;
    const step = Math.max(22, Math.round(titleSize * 1.08));
    lines.forEach((ln, idx) => ctx.fillText(ln, 320, y0 + idx * step));

    if (subtitle) {
      ctx.fillStyle = subtitleStyle?.color || '#ffe082';
      const subSize = Math.max(12, Math.min(28, subtitleStyle?.fontSize ?? 20));
      ctx.font = `600 ${subSize}px ${MUSEUM_SANS_FONT}`;
      ctx.fillText(subtitle.normalize('NFC').slice(0, 48), 320, 124);
    }
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

function createGuestbookPlaqueTexture(
  visitorName: string,
  dateLabel: string,
  message: string,
  redrawTasks?: Array<() => void>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 920;
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const grad = ctx.createLinearGradient(0, 0, 920, 240);
    grad.addColorStop(0, '#c8983b');
    grad.addColorStop(0.5, '#ffe79c');
    grad.addColorStop(1, '#c8983b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 920, 240);

    const innerBg = ctx.createRadialGradient(460, 120, 60, 460, 120, 520);
    innerBg.addColorStop(0, '#3a2715');
    innerBg.addColorStop(1, '#24160b');
    ctx.fillStyle = innerBg;
    ctx.fillRect(9, 9, 902, 222);

    ctx.strokeStyle = '#ffdf82';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(17, 17, 886, 206);

    // Visitor Name + Date inline header
    ctx.textBaseline = 'middle';
    const safeName = (visitorName || 'Khách tham quan').normalize('NFC');
    const safeDate = (dateLabel || '').trim().normalize('NFC');
    const nameFont = `bold 30px ${MUSEUM_SERIF_FONT}`;
    const dateFont = `600 19px ${MUSEUM_SANS_FONT}`;

    ctx.font = nameFont;
    let displayName = safeName;
    const maxNameW = safeDate ? 620 : 840;
    while (ctx.measureText(displayName).width > maxNameW && displayName.length > 4) {
      displayName = `${displayName.slice(0, -2)}…`;
    }
    const nameW = ctx.measureText(displayName).width;

    if (safeDate) {
      const sep = '  ·  ';
      ctx.font = dateFont;
      const dateStr = `${sep}${safeDate}`;
      const dateW = ctx.measureText(dateStr).width;
      const totalW = nameW + dateW;
      const startX = 460 - totalW / 2;

      ctx.textAlign = 'left';
      ctx.font = nameFont;
      ctx.fillStyle = '#fff3d2';
      ctx.fillText(displayName, startX, 46);

      ctx.font = dateFont;
      ctx.fillStyle = '#dfb25b';
      ctx.fillText(dateStr, startX + nameW, 47);
    } else {
      ctx.textAlign = 'center';
      ctx.font = nameFont;
      ctx.fillStyle = '#fff3d2';
      ctx.fillText(displayName, 460, 46);
    }

    // Gold divider line
    ctx.strokeStyle = 'rgba(225, 181, 92, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(56, 78);
    ctx.lineTo(864, 78);
    ctx.stroke();

    // Visitor souvenir message (up to 3 wrapped lines clearly legible above dado rail)
    const rawMsg = (message || '').trim().normalize('NFC');
    if (rawMsg) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8f1e4';
      ctx.font = `500 25px ${MUSEUM_SANS_FONT}`;
      const quoted = `“${rawMsg}”`;
      const allLines = wrapCanvasText(ctx, quoted, 824);
      const msgLines = allLines.slice(0, 3);
      if (allLines.length > 3) {
        msgLines[2] = `${msgLines[2].slice(0, Math.max(0, msgLines[2].length - 2))}…”`;
      }
      const lineStep = 38;
      const blockHeight = (msgLines.length - 1) * lineStep;
      const firstY = 152 - blockHeight / 2;
      msgLines.forEach((ln, idx) => {
        ctx.fillText(ln, 460, firstY + idx * lineStep);
      });
    }
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

function createArtworkPlaceholderTexture(
  title: string,
  redrawTasks?: Array<() => void>
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const grad = ctx.createLinearGradient(0, 0, 512, 384);
    grad.addColorStop(0, '#32251c');
    grad.addColorStop(1, '#18110c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 384);

    ctx.strokeStyle = 'rgba(225, 181, 92, 0.5)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, 464, 336);

    ctx.fillStyle = '#f0cc7a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 26px ${MUSEUM_SERIF_FONT}`;
    const lines = wrapCanvasText(ctx, (title || 'Tư liệu Bảo tàng HTV').normalize('NFC'), 400).slice(
      0,
      3
    );
    lines.forEach((ln, idx) => ctx.fillText(ln, 256, 175 + idx * 34));
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

function createLobbyTvIdleTexture(
  idleMessage: string,
  videoTitle: string,
  hasVideo: boolean,
  redrawTasks?: Array<() => void>,
  idleStyle?: TextStyleConfig,
  titleStyle?: TextStyleConfig
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const bg = ctx.createRadialGradient(640, 320, 40, 640, 360, 760);
    bg.addColorStop(0, '#2a1d13');
    bg.addColorStop(0.58, '#17100b');
    bg.addColorStop(1, '#0b0806');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1280, 720);

    // Subtle studio scanline sheen
    ctx.fillStyle = 'rgba(245, 200, 110, 0.035)';
    for (let y = 0; y < 720; y += 6) {
      ctx.fillRect(0, y, 1280, 1);
    }

    // Outer & inner broadcast gold border
    ctx.strokeStyle = '#d4a34a';
    ctx.lineWidth = 6;
    ctx.strokeRect(26, 26, 1228, 668);
    ctx.strokeStyle = 'rgba(245, 212, 138, 0.42)';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 42, 1196, 636);

    // Corner broadcast brackets
    ctx.fillStyle = '#f2cc7b';
    const bracketSize = 26;
    for (const [bx, by, sx, sy] of [
      [34, 34, 1, 1],
      [1246, 34, -1, 1],
      [34, 686, 1, -1],
      [1246, 686, -1, -1],
    ]) {
      ctx.fillRect(bx, by, sx * bracketSize, sy * 4);
      ctx.fillRect(bx, by, sx * 4, sy * bracketSize);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Top studio eyebrow
    ctx.fillStyle = '#d9ac56';
    ctx.font = `600 22px ${MUSEUM_SANS_FONT}`;
    ctx.fillText('HTV · ĐÀI TRUYỀN HÌNH THÀNH PHỐ HỒ CHÍ MINH'.normalize('NFC'), 640, 112);

    ctx.fillStyle = 'rgba(225, 178, 92, 0.5)';
    ctx.fillRect(420, 146, 440, 2);

    // Main Welcome / Idle Message (Admin editable)
    const msg = (idleMessage || 'Chào mừng bạn đến tham quan bảo tàng số HTV')
      .normalize('NFC')
      .trim();
    const baseMsgSize = Math.max(20, Math.min(72, idleStyle?.fontSize ?? 46));
    ctx.font = `700 ${baseMsgSize}px ${MUSEUM_SERIF_FONT}`;
    let msgLines = wrapCanvasText(ctx, msg, 1060);
    if (msgLines.length > 3) {
      const reduced = Math.max(20, Math.round(baseMsgSize * 0.78));
      ctx.font = `700 ${reduced}px ${MUSEUM_SERIF_FONT}`;
      msgLines = wrapCanvasText(ctx, msg, 1060).slice(0, 3);
    }
    const lineHeight = Math.max(34, Math.round(baseMsgSize * 1.24));
    const startY = 330 - ((msgLines.length - 1) * lineHeight) / 2;
    const msgFill = idleStyle?.color || '#FBE9B8';

    msgLines.forEach((ln, idx) => {
      const y = startY + idx * lineHeight;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillText(ln, 640, y + 3);
      ctx.fillStyle = msgFill;
      ctx.fillText(ln, 640, y);
    });

    // Bottom Call-to-Action Pill
    const pillW = 780;
    const pillH = 74;
    const pillX = 640 - pillW / 2;
    const pillY = 548;
    ctx.fillStyle = hasVideo ? 'rgba(212, 163, 74, 0.18)' : 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeStyle = hasVideo ? '#e5b860' : 'rgba(212, 163, 74, 0.4)';
    ctx.lineWidth = 2;
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    const titleSize = Math.max(14, Math.min(34, titleStyle?.fontSize ?? 22));
    ctx.font = `600 ${titleSize}px ${MUSEUM_SANS_FONT}`;
    ctx.fillStyle = hasVideo ? titleStyle?.color || '#F8DF9B' : '#A8A29E';
    const ctaText = hasVideo
      ? `▶  Nhấn vào tivi để phát: ${(videoTitle || 'Video giới thiệu HTV').normalize('NFC')}`.slice(
          0,
          64
        )
      : 'Màn hình Đại sảnh 16:9 · Chưa có video MP4 (tải lên trong Quản trị)'.normalize('NFC');
    ctx.fillText(ctaText, 640, pillY + pillH / 2);
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

function createInviteEaselTexture(
  inviteText: string,
  redrawTasks?: Array<() => void>,
  inviteStyle?: TextStyleConfig
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;

  const draw = () => {
    const bg = ctx.createLinearGradient(0, 0, 1024, 640);
    bg.addColorStop(0, '#190d0a');
    bg.addColorStop(0.5, '#3a1712');
    bg.addColorStop(1, '#190d0a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 640);

    // Subtle radial spotlight glow behind text
    const halo = ctx.createRadialGradient(512, 310, 30, 512, 310, 480);
    halo.addColorStop(0, 'rgba(232, 182, 86, 0.22)');
    halo.addColorStop(1, 'rgba(232, 182, 86, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, 1024, 640);

    // Ornate double gold border & corner brackets
    ctx.strokeStyle = '#e5b961';
    ctx.lineWidth = 10;
    ctx.strokeRect(18, 18, 988, 604);
    ctx.strokeStyle = 'rgba(255, 232, 168, 0.52)';
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, 952, 568);

    ctx.fillStyle = '#f5d27e';
    for (const [bx, by, sx, sy] of [
      [28, 28, 1, 1],
      [996, 28, -1, 1],
      [28, 612, 1, -1],
      [996, 612, -1, -1],
    ]) {
      ctx.fillRect(bx, by, sx * 36, sy * 5);
      ctx.fillRect(bx, by, sx * 5, sy * 36);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Top museum emblem kicker
    ctx.fillStyle = '#f0c469';
    ctx.font = `700 24px ${MUSEUM_SANS_FONT}`;
    ctx.fillText('✦  GÓC KỶ NIỆM · BẢO TÀNG SỐ HTV  ✦'.normalize('NFC'), 512, 92);

    ctx.fillStyle = 'rgba(229, 185, 97, 0.6)';
    ctx.fillRect(280, 126, 464, 3);

    // Main Admin-configurable invitation text
    const rawMsg =
      (inviteText || 'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG')
        .normalize('NFC')
        .trim() || 'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG';

    const basePx = Math.round((inviteStyle?.fontSize ?? 26) * 1.68);
    let fontSize = Math.max(24, Math.min(72, basePx));
    ctx.font = `800 ${fontSize}px ${MUSEUM_SERIF_FONT}`;
    let lines = wrapCanvasText(ctx, rawMsg, 860);
    while (lines.length > 4 && fontSize > 24) {
      fontSize -= 3;
      ctx.font = `800 ${fontSize}px ${MUSEUM_SERIF_FONT}`;
      lines = wrapCanvasText(ctx, rawMsg, 860);
    }
    lines = lines.slice(0, 4);

    const step = Math.max(36, Math.round(fontSize * 1.28));
    const blockMidY = 326;
    const firstLineY = blockMidY - ((lines.length - 1) * step) / 2;
    const fillCol = inviteStyle?.color || '#FFF4D6';

    lines.forEach((ln, idx) => {
      const y = firstLineY + idx * step;
      ctx.fillStyle = 'rgba(10, 4, 2, 0.72)';
      ctx.fillText(ln, 512, y + 4);
      ctx.fillStyle = fillCol;
      ctx.fillText(ln, 512, y);
    });

    // Bottom Call-to-Action pill
    const pillW = 640;
    const pillH = 62;
    const pillX = 512 - pillW / 2;
    const pillY = 516;
    ctx.fillStyle = 'rgba(225, 181, 92, 0.2)';
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeStyle = '#e5b961';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = '#fde6a8';
    ctx.font = `700 22px ${MUSEUM_SANS_FONT}`;
    ctx.fillText('▶  CHẠM ĐỂ VÀO PHÒNG CHỤP ẢNH & LƯU BÚT'.normalize('NFC'), 512, pillY + pillH / 2);
  };

  draw();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (redrawTasks) {
    redrawTasks.push(() => {
      draw();
      tex.needsUpdate = true;
    });
  }
  return tex;
}

export const MuseumHall3D: React.FC<MuseumHall3DProps> = ({
  settings,
  exhibits,
  guestbookEntries,
  visitOverview,
  room,
  initialCorridorZ,
  onRoomChange,
  onSelectExhibit,
  onCreateGuestbookEntry,
  onLobbyTvPlaybackChange,
  onSideRoomEnterStart,
  onLobbyReturnStart,
  onStartGuidedTour,
  isGuidedTourActive = false,
  deferLobbyTv = false,
  hallActionsRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<{
    label: string;
    sublabel?: string;
    x: number;
    y: number;
  } | null>(null);
  const [activePaintingModal, setActivePaintingModal] = useState<{
    source: 'wing' | 'lobby' | 'guestbook';
    index: number;
  } | null>(null);
  const [focusedLobbyPaintingIdx, setFocusedLobbyPaintingIdx] = useState<number | null>(null);
  const [photoBoothOpen, setPhotoBoothOpen] = useState(false);
  const [guestbookListOpen, setGuestbookListOpen] = useState(false);
  const [lobbyGuideOpen, setLobbyGuideOpen] = useState(false);
  const [ledExpanded, setLedExpanded] = useState(false);
  const [lobbyBackdropUrl, setLobbyBackdropUrl] = useState<string>(persistedLobbyBackdropUrl);
  const [webglLost, setWebglLost] = useState(false);
  const [sceneRecoveryKey, setSceneRecoveryKey] = useState(0);
  const [tvNotice, setTvNotice] = useState<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const isGuidedTourActiveRef = useRef(isGuidedTourActive);
  isGuidedTourActiveRef.current = isGuidedTourActive;
  const deferLobbyTvRef = useRef(deferLobbyTv);
  deferLobbyTvRef.current = deferLobbyTv;
  const pendingDeferredTvStartRef = useRef<(() => void) | null>(null);
  const focusedLobbyPaintingIdxRef = useRef<number | null>(null);
  focusedLobbyPaintingIdxRef.current = focusedLobbyPaintingIdx;

  useEffect(() => {
    if (!deferLobbyTv && pendingDeferredTvStartRef.current) {
      const startFn = pendingDeferredTvStartRef.current;
      pendingDeferredTvStartRef.current = null;
      startFn();
    }
  }, [deferLobbyTv]);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const envTargetRef = useRef<THREE.WebGLRenderTarget | null>(null);
  const pendingLobbyReturnFromRef = useRef<SideRoom | null>(null);
  const justPostedGuestbookRef = useRef<boolean>(false);

  const onRoomChangeRef = useRef(onRoomChange);
  const onSelectExhibitRef = useRef(onSelectExhibit);
  const onLobbyTvPlaybackChangeRef = useRef(onLobbyTvPlaybackChange);
  const onSideRoomEnterStartRef = useRef(onSideRoomEnterStart);
  const onLobbyReturnStartRef = useRef(onLobbyReturnStart);
  onRoomChangeRef.current = onRoomChange;
  onSelectExhibitRef.current = onSelectExhibit;
  onLobbyTvPlaybackChangeRef.current = onLobbyTvPlaybackChange;
  onSideRoomEnterStartRef.current = onSideRoomEnterStart;
  onLobbyReturnStartRef.current = onLobbyReturnStart;

  const corridorControlRef = useRef<{
    moveStep: (deltaZ: number) => void;
    lookStep: (deltaYaw: number) => void;
    focusItem: (index: number) => void;
    focusLobbyPainting: (index: number) => void;
    resetLobbyView: () => void;
    triggerDoor: (target: SideRoom) => void;
    triggerReturnToLobby: () => void;
    toggleLobbyTv: () => void;
    getCurrentZ: () => number;
  } | null>(null);
  const hallLightingRef = useRef<{
    apply: (s: MuseumSettings) => void;
  } | null>(null);
  const liveCorridorPoseRef = useRef<{
    room: HallRoom;
    z: number;
    yaw: number;
    pitch: number;
  }>({
    room,
    z: initialCorridorZ,
    yaw: 0,
    pitch: 0,
  });
  const prevEffectRoomRef = useRef<HallRoom>(room);

  const paintingsList: GalleryPainting[] = useMemo(
    () =>
      settings.artGalleryPaintings && settings.artGalleryPaintings.length > 0
        ? settings.artGalleryPaintings
        : settings.defaultPaintings,
    [settings.artGalleryPaintings, settings.defaultPaintings]
  );

  const lobbyHistoryList: GalleryPainting[] = useMemo(
    () =>
      settings.lobbyHistoryPaintings && settings.lobbyHistoryPaintings.length > 0
        ? settings.lobbyHistoryPaintings
        : DEFAULT_LOBBY_HISTORY_PAINTINGS,
    [settings.lobbyHistoryPaintings]
  );

  useEffect(() => {
    setActivePaintingModal(null);
    setFocusedLobbyPaintingIdx(null);
    setPhotoBoothOpen(false);
    setGuestbookListOpen(false);
    setLobbyGuideOpen(false);
    setTvNotice(null);
  }, [room]);

  useEffect(() => {
    const mount = containerRef.current;
    return () => {
      const mobile = detectMobileDevice();
      if (!getLobbyTvKeepAlive()) {
        disposePersistedLobbyTv();
      }
      if (mobile) {
        persistedVitrineCache.forEach((tpl) => {
          try {
            disposeVitrineTemplate(tpl);
          } catch {
            // ignore
          }
        });
        persistedVitrineCache.clear();
        persistedLoadedImageCache.clear();
      }
      if (envTargetRef.current) {
        try {
          envTargetRef.current.dispose();
        } catch {
          // ignore
        }
        envTargetRef.current = null;
      }
      if (rendererRef.current) {
        const r = rendererRef.current;
        rendererRef.current = null;
        try {
          r.dispose();
          if (mobile || isLegacyIOSHall()) {
            r.forceContextLoss();
          }
        } catch {
          // ignore
        }
        if (mount && r.domElement.parentNode === mount) {
          mount.removeChild(r.domElement);
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!tvNotice) return;
    const timer = window.setTimeout(() => setTvNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [tvNotice]);

  const sceneDataKey = useMemo(
    () =>
      JSON.stringify({
        siteTitle: settings.siteTitle,
        logoUrl: settings.logoUrl,
        lobbyPlaqueTitle: settings.lobbyPlaqueTitle,
        lobbyPlaqueSubtitle: settings.lobbyPlaqueSubtitle,
        leftHallTitle: settings.leftHallTitle,
        rightHallTitle: settings.rightHallTitle,
        guestbookHallTitle: settings.guestbookHallTitle,
        guestbookInviteText: settings.guestbookInviteText,
        lobbyTvVideoUrl: settings.lobbyTvVideoUrl,
        lobbyTvVideoTitle: settings.lobbyTvVideoTitle,
        lobbyTvIdleMessage: settings.lobbyTvIdleMessage,
        lobbyTvVisible: settings.lobbyTvVisible !== false,
        lobbyLedMarqueeEnabled: settings.lobbyLedMarqueeEnabled !== false,
        lobbyLedMarqueeText: settings.lobbyLedMarqueeText || '',
        lobbyLedMarqueeFontFamily: sanitizeLedMarqueeFontFamily(settings.lobbyLedMarqueeFontFamily),
        lobbyLedMarqueeFontSize: clampLedMarqueeFontSize(settings.lobbyLedMarqueeFontSize),
        lobbyVitrineExhibitIds: settings.lobbyVitrineExhibitIds,
        textStyles: settings.textStyles,
        paintingsList: paintingsList.map((p) => ({
          title: p.title,
          artist: p.artist,
          year: p.year,
          caption: p.caption,
          imageUrl: p.imageUrl,
          titleFontSize: p.titleFontSize,
          titleColor: p.titleColor,
          metaFontSize: p.metaFontSize,
          metaColor: p.metaColor,
        })),
        lobbyHistoryList: lobbyHistoryList.map((p) => ({
          title: p.title,
          artist: p.artist,
          year: p.year,
          caption: p.caption,
          imageUrl: p.imageUrl,
          titleFontSize: p.titleFontSize,
          titleColor: p.titleColor,
          metaFontSize: p.metaFontSize,
          metaColor: p.metaColor,
        })),
        exhibits: exhibits.map((ex) => ({
          id: ex.id,
          title: ex.title,
          accessionCode: ex.accessionCode,
          era: ex.era,
          manufacturer: ex.manufacturer,
          glbUrl: ex.glbUrl,
          proceduralModelKey: ex.proceduralModelKey,
          thumbnailUrl: ex.thumbnailUrl,
          textStyles: ex.textStyles,
        })),
        guestbookEntries: guestbookEntries.map((g) => ({
          id: g.id,
          visitorName: g.visitorName,
          message: g.message,
          photoDataUrl: g.photoDataUrl,
          createdAtMs: g.createdAtMs,
        })),
      }),
    [
      settings.siteTitle,
      settings.logoUrl,
      settings.lobbyPlaqueTitle,
      settings.lobbyPlaqueSubtitle,
      settings.leftHallTitle,
      settings.rightHallTitle,
      settings.guestbookHallTitle,
      settings.guestbookInviteText,
      settings.lobbyTvVideoUrl,
      settings.lobbyTvVideoTitle,
      settings.lobbyTvIdleMessage,
      settings.lobbyTvVisible,
      settings.lobbyLedMarqueeEnabled,
      settings.lobbyLedMarqueeText,
      settings.lobbyLedMarqueeFontFamily,
      settings.lobbyLedMarqueeFontSize,
      settings.lobbyVitrineExhibitIds,
      settings.textStyles,
      paintingsList,
      lobbyHistoryList,
      exhibits,
      guestbookEntries,
    ]
  );

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    let disposed = false;
    let frameId = 0;
    let tvPollTimerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickTime = performance.now();
    let autoStartLobbyTv: (() => void) | null = null;
    const isSoftwareGl = detectSoftwareWebGL();
    const isMobileDevice = detectMobileDevice();
    const disposables: Array<{ dispose: () => void }> = [];
    const canvasRedrawTasks: Array<() => void> = [];
    const registerDisposable = <T extends { dispose: () => void }>(d: T): T => {
      disposables.push(d);
      return d;
    };

    const width = mount.clientWidth || window.innerWidth;
    const height = mount.clientHeight || window.innerHeight;

    if (rendererRef.current) {
      const existingGl = rendererRef.current.getContext();
      if (existingGl && typeof existingGl.isContextLost === 'function' && existingGl.isContextLost()) {
        try {
          rendererRef.current.dispose();
        } catch {
          // ignore
        }
        if (rendererRef.current.domElement.parentNode === mount) {
          mount.removeChild(rendererRef.current.domElement);
        }
        rendererRef.current = null;
      }
    }

    const isLegacyIos = isLegacyIOSHall();
    if (!rendererRef.current) {
      let created: THREE.WebGLRenderer;
      try {
        created = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl && !isLegacyIos,
          powerPreference: isLegacyIos ? 'default' : 'high-performance',
        });
      } catch {
        setWebglLost(true);
        return;
      }
      created.outputColorSpace = THREE.SRGBColorSpace;
      created.toneMapping = THREE.ACESFilmicToneMapping;
      created.toneMappingExposure = 0.92;
      created.shadowMap.enabled = !isSoftwareGl && !isMobileDevice && !isLegacyIos;
      created.shadowMap.type = THREE.PCFSoftShadowMap;
      created.domElement.style.display = 'block';
      created.domElement.style.width = '100%';
      created.domElement.style.height = '100%';
      created.domElement.style.touchAction = 'none';
      rendererRef.current = created;
    }
    const renderer = rendererRef.current;
    renderer.setSize(width, height);
    renderer.setPixelRatio(
      isSoftwareGl || isLegacyIos ? 1 : Math.min(window.devicePixelRatio || 1, isMobileDevice ? 1.15 : 2)
    );
    renderer.shadowMap.enabled = !isSoftwareGl && !isMobileDevice && !isLegacyIos;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = !isSoftwareGl && !isMobileDevice && !isLegacyIos;
    if (renderer.domElement.parentNode !== mount) {
      mount.appendChild(renderer.domElement);
    }

    const maxAniso = Math.min(isMobileDevice ? 2 : 8, renderer.capabilities.getMaxAnisotropy() || 1);

    const ensureEnvironmentMap = () => {
      if (disposed) return;
      if (!envTargetRef.current) {
        const pmremGenerator = new THREE.PMREMGenerator(renderer);
        const roomEnv = new RoomEnvironment();
        envTargetRef.current = pmremGenerator.fromScene(roomEnv, 0.04);
        roomEnv.dispose();
        pmremGenerator.dispose();
      }
      scene.environment = envTargetRef.current.texture;
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (envTargetRef.current) {
        try {
          envTargetRef.current.dispose();
        } catch {
          // ignore
        }
        envTargetRef.current = null;
      }
      setWebglLost(true);
    };

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(room === 'lobby' ? 0x110b0a : 0x1b140f);
    scene.fog = new THREE.FogExp2(
      room === 'lobby' ? 0x110b0a : 0x1b140f,
      room === 'lobby' ? 0.0115 : 0.013
    );

    ensureEnvironmentMap();

    const camera = new THREE.PerspectiveCamera(room === 'lobby' ? 52 : 48, width / height, 0.1, 160);

    // Rich Museum Three-Point & Warm Chandelier Lighting
    const hemiLight = new THREE.HemisphereLight(0xfff1dc, 0x3b2a1e, 0.88);
    scene.add(hemiLight);

    const shadowMapDim = isMobileDevice ? 512 : 1024;
    const keyLight = new THREE.DirectionalLight(0xfff2db, 1.45);
    if (room === 'lobby') {
      keyLight.position.set(-8.6, 11.2, 7.4);
      keyLight.target.position.set(0, 1.0, -2.0);
      scene.add(keyLight.target);
      keyLight.shadow.mapSize.set(shadowMapDim, shadowMapDim);
      keyLight.shadow.camera.left = -18.5;
      keyLight.shadow.camera.right = 18.5;
      keyLight.shadow.camera.top = 18.5;
      keyLight.shadow.camera.bottom = -18.5;
      keyLight.shadow.camera.near = 1.0;
      keyLight.shadow.camera.far = 38;
      keyLight.shadow.bias = -0.00035;
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.radius = 2.6;
    } else {
      keyLight.position.set(2.8, 10.0, 5.2);
      keyLight.shadow.mapSize.set(shadowMapDim, shadowMapDim);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    keyLight.castShadow = !isSoftwareGl && !isMobileDevice;
    scene.add(keyLight);

    const accentPoint = new THREE.PointLight(0xffd796, 2.3, 38, 1.3);
    accentPoint.position.set(0, 7.2, 0.5);
    scene.add(accentPoint);

    const lobbySpotEntries: Array<{
      light: THREE.SpotLight;
      weight: number;
      tintHex?: number;
    }> = [];
    const vitrineSpotEntries: Array<{
      light: THREE.SpotLight;
      baseWeight: number;
      baseAngle: number;
    }> = [];
    const vitrineModelMaterials: THREE.MeshStandardMaterial[] = [];
    let lobbyVitrineInnerPoint: THREE.PointLight | null = null;
    let vitrineBulbMat: THREE.MeshStandardMaterial | null = null;
    let vitrineGlowMatRef: THREE.MeshBasicMaterial | null = null;
    let vitrineGlassMatRef: THREE.MeshPhysicalMaterial | null = null;
    let lobbyBeamShaderMat: THREE.ShaderMaterial | null = null;
    let carpetBeamShaderMat: THREE.ShaderMaterial | null = null;
    let ledMarqueeTexRef: THREE.CanvasTexture | null = null;
    let ledMarqueeScrollSpeed = 0.011;
    let currentVitrineReflection = computeVitrineLighting(settingsRef.current).modelReflection;

    const applyHallLighting = (s: MuseumSettings, corridorBlend = room === 'lobby' ? 0 : 1) => {
      const exp = clampLightingNumber(s.lightingExposure, 0.45, 1.35, 0.78);
      const keyVal = clampLightingNumber(s.lightingKeyIntensity, 0.2, 2.2, 0.95);
      const ambVal = clampLightingNumber(s.lightingAmbientIntensity, 0.05, 1.1, 0.24);
      const warmth = sanitizeLightingWarmth(s.lightingWarmth, 'warm-tungsten');
      const palette = getWarmthPalette(warmth);
      const vitrineCfg = computeVitrineLighting(s);
      currentVitrineReflection = vitrineCfg.modelReflection;

      const presetEnvBoost =
        s.lightingPreset === 'chiaroscuro'
          ? 0.8
          : s.lightingPreset === 'studio-restoration'
          ? 1.15
          : 1.0;

      const lobbyAmbientScale = THREE.MathUtils.lerp(0.94, 1.0, corridorBlend);

      if (scene.background instanceof THREE.Color) {
        scene.background.copy(_lobbyBgColor).lerp(_corridorBgColor, corridorBlend);
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(_lobbyBgColor).lerp(_corridorBgColor, corridorBlend);
        scene.fog.density = THREE.MathUtils.lerp(0.0115, 0.013, corridorBlend);
      }

      renderer.toneMappingExposure = THREE.MathUtils.clamp(exp * 1.06, 0.5, 1.36);
      scene.environmentIntensity = THREE.MathUtils.clamp(
        (0.15 + ambVal * 0.68) * presetEnvBoost * THREE.MathUtils.lerp(0.92, 1.0, corridorBlend),
        0.15,
        0.95
      );
      hemiLight.intensity = THREE.MathUtils.clamp(
        (0.5 + ambVal * 1.45) * lobbyAmbientScale,
        0.44,
        1.75
      );
      hemiLight.color.setHex(palette.hemiSky);
      hemiLight.groundColor.setHex(palette.hemiGround);

      keyLight.intensity = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(0.84 + keyVal * 0.88, 0.8 + keyVal * 0.85, corridorBlend),
        0.65,
        2.35
      );
      keyLight.color.setHex(palette.keyColor);

      accentPoint.intensity = THREE.MathUtils.clamp(
        (0.86 + keyVal * 1.16) * THREE.MathUtils.lerp(0.86, 1.0, corridorBlend),
        0.7,
        3.1
      );
      accentPoint.color.setHex(palette.spotColor);

      const spotScale = THREE.MathUtils.clamp(0.75 + keyVal * 0.85, 0.55, 2.35);
      for (const entry of lobbySpotEntries) {
        entry.light.intensity = entry.weight * spotScale;
        entry.light.color.setHex(entry.tintHex ?? palette.spotColor);
      }
      for (const vEntry of vitrineSpotEntries) {
        vEntry.light.intensity = vEntry.baseWeight * vitrineCfg.spotIntensity;
        vEntry.light.angle = THREE.MathUtils.clamp(
          vEntry.baseAngle * vitrineCfg.angleScale,
          Math.PI / 18,
          Math.PI / 4
        );
        vEntry.light.color.setHex(vitrineCfg.spotColor);
      }
      for (const vMat of vitrineModelMaterials) {
        vMat.envMapIntensity = vitrineCfg.modelReflection;
      }
      if (lobbyVitrineInnerPoint) {
        lobbyVitrineInnerPoint.intensity = vitrineCfg.innerPointIntensity;
        lobbyVitrineInnerPoint.color.setHex(vitrineCfg.innerColor);
      }
      if (vitrineBulbMat) {
        vitrineBulbMat.emissive.setHex(vitrineCfg.bulbColor);
        vitrineBulbMat.emissiveIntensity = vitrineCfg.bulbEmissiveIntensity;
      }
      if (vitrineGlowMatRef) {
        vitrineGlowMatRef.opacity = vitrineCfg.riserGlowOpacity;
      }
      if (vitrineGlassMatRef) {
        vitrineGlassMatRef.opacity = isSoftwareGl
          ? Math.min(0.28, vitrineCfg.glassOpacity + 0.015)
          : vitrineCfg.glassOpacity;
        vitrineGlassMatRef.envMapIntensity = Math.min(0.65, 0.14 + vitrineCfg.glassOpacity * 2.4);
      }
      if (lobbyBeamShaderMat) {
        lobbyBeamShaderMat.uniforms.uColor.value.setHex(vitrineCfg.spotColor);
        lobbyBeamShaderMat.uniforms.uOpacity.value = vitrineCfg.beamOpacity;
      }
      if (carpetBeamShaderMat) {
        carpetBeamShaderMat.uniforms.uOpacity.value = THREE.MathUtils.clamp(
          0.036 + keyVal * 0.02,
          0.025,
          0.075
        );
      }
    };
    applyHallLighting(settings);

    const onContextRestored = () => {
      if (disposed) return;
      setWebglLost(false);
      ensureEnvironmentMap();
      applyHallLighting(settingsRef.current, room === 'lobby' ? 0 : 1);
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Shared Luxury Architectural Materials
    const { colorCanvas: tileColorCanvas, roughnessCanvas: tileRoughCanvas, bumpCanvas: tileBumpCanvas } =
      createWhitePatternedTileCanvases();
    const lobbyTileColorTex = registerDisposable(new THREE.CanvasTexture(tileColorCanvas));
    lobbyTileColorTex.wrapS = THREE.RepeatWrapping;
    lobbyTileColorTex.wrapT = THREE.RepeatWrapping;
    lobbyTileColorTex.repeat.set(30, 30);
    lobbyTileColorTex.colorSpace = THREE.SRGBColorSpace;
    lobbyTileColorTex.anisotropy = maxAniso;

    const lobbyTileRoughTex = registerDisposable(new THREE.CanvasTexture(tileRoughCanvas));
    lobbyTileRoughTex.wrapS = THREE.RepeatWrapping;
    lobbyTileRoughTex.wrapT = THREE.RepeatWrapping;
    lobbyTileRoughTex.repeat.set(30, 30);
    lobbyTileRoughTex.anisotropy = maxAniso;

    const lobbyTileBumpTex = registerDisposable(new THREE.CanvasTexture(tileBumpCanvas));
    lobbyTileBumpTex.wrapS = THREE.RepeatWrapping;
    lobbyTileBumpTex.wrapT = THREE.RepeatWrapping;
    lobbyTileBumpTex.repeat.set(30, 30);
    lobbyTileBumpTex.anisotropy = maxAniso;

    const lobbyTileMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        map: lobbyTileColorTex,
        roughnessMap: lobbyTileRoughTex,
        bumpMap: lobbyTileBumpTex,
        bumpScale: 0.008,
        roughness: 1.0,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        reflectivity: 0.95,
        envMapIntensity: 1.15,
      })
    );

    const fullCarpetCanvas = createFullCrimsonCarpetCanvas();
    const makeFullCarpetMat = (repeatX: number, repeatY: number) => {
      const tex = registerDisposable(new THREE.CanvasTexture(fullCarpetCanvas));
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      return registerDisposable(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.87,
          metalness: 0.03,
        })
      );
    };
    const wingCarpetMat = makeFullCarpetMat(3, 7);

    const goldCarpetBorderCanvas = createGoldCarpetBorderCanvas();
    const borderMatCache = new Map<number, THREE.MeshStandardMaterial>();
    const getGoldBorderMat = (lengthVal: number) => {
      const repeatV = Math.max(1, Math.round(lengthVal / 0.82));
      const cached = borderMatCache.get(repeatV);
      if (cached) return cached;
      const bTex = registerDisposable(new THREE.CanvasTexture(goldCarpetBorderCanvas));
      bTex.wrapS = THREE.ClampToEdgeWrapping;
      bTex.wrapT = THREE.RepeatWrapping;
      bTex.repeat.set(1, repeatV);
      bTex.colorSpace = THREE.SRGBColorSpace;
      bTex.anisotropy = maxAniso;
      const mat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: bTex,
          roughness: 0.62,
          metalness: 0.24,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      borderMatCache.set(repeatV, mat);
      return mat;
    };

    const addGoldCarpetEdge = (
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
      lengthVal: number,
      rotZ = 0,
      borderWidth = 0.68
    ) => {
      const strip = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(borderWidth, lengthVal)),
        getGoldBorderMat(lengthVal)
      );
      strip.rotation.x = -Math.PI / 2;
      strip.rotation.z = rotZ;
      strip.position.set(x, y, z);
      strip.receiveShadow = true;
      parent.add(strip);
    };

    const goldMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xe0b458,
        metalness: 0.9,
        roughness: 0.18,
        envMapIntensity: 1.15,
      })
    );

    const walnutMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x452616,
        roughness: 0.36,
        metalness: 0.06,
      })
    );

    const wallTex = registerDisposable(createMuseumWallTexture());
    wallTex.anisotropy = maxAniso;
    const upperWallMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        map: wallTex,
        roughness: 0.72,
        metalness: 0.05,
      })
    );

    const stageArenaWallTex = registerDisposable(createStageArenaWallTexture());
    stageArenaWallTex.anisotropy = maxAniso;
    const lobbyStageWallMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        map: stageArenaWallTex,
        roughness: 0.78,
        metalness: 0.08,
      })
    );

    const crimsonClothMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x7e0e12,
        roughness: 0.82,
        metalness: 0.05,
      })
    );

    const darkSteelMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x262426,
        roughness: 0.34,
        metalness: 0.85,
      })
    );

    const redUplightTex = registerDisposable(createWallUplightWashTexture('255, 52, 24', '224, 24, 16'));
    const redUplightMat = registerDisposable(
      new THREE.MeshBasicMaterial({
        map: redUplightTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    const amberUplightTex = registerDisposable(createWallUplightWashTexture('255, 178, 56', '255, 118, 22'));
    const amberUplightMat = registerDisposable(
      new THREE.MeshBasicMaterial({
        map: amberUplightTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    const darkMarbleMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x1b1512,
        roughness: 0.18,
        metalness: 0.12,
        envMapIntensity: 1.05,
      })
    );

    const creamMarbleMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xd9cbb7,
        roughness: 0.25,
        metalness: 0.05,
      })
    );

    const velvetRopeMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x941919,
        roughness: 0.84,
        metalness: 0.04,
      })
    );

    const sconceBulbMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xfff6dc,
        emissive: 0xffd284,
        emissiveIntensity: 1.8,
        roughness: 0.2,
      })
    );

    const crystalMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xfff7e6,
        emissive: 0xffd796,
        emissiveIntensity: 0.48,
        roughness: 0.1,
        metalness: 0.15,
      })
    );

    const warmGlowTex = registerDisposable(createWarmGlowTexture());
    const warmGlowMat = registerDisposable(
      new THREE.MeshBasicMaterial({
        map: warmGlowTex,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    const carpetSpotPoolTex = registerDisposable(createCarpetSpotPoolTexture());
    const carpetSpotPoolMat = registerDisposable(
      new THREE.MeshBasicMaterial({
        map: carpetSpotPoolTex,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );

    lobbyBeamShaderMat = registerDisposable(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(0xffe4ad) },
          uOpacity: { value: 0.12 },
        },
        vertexShader: `
          varying float vHeightT;
          varying vec3 vViewNorm;
          varying vec3 vViewDir;
          void main() {
            vHeightT = clamp(position.y + 0.5, 0.0, 1.0);
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vViewNorm = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying float vHeightT;
          varying vec3 vViewNorm;
          varying vec3 vViewDir;
          void main() {
            float edgeFade = pow(abs(dot(normalize(vViewNorm), normalize(vViewDir))), 2.1);
            float verticalFade = smoothstep(0.0, 0.78, vHeightT) * smoothstep(1.0, 0.86, vHeightT);
            gl_FragColor = vec4(uColor, uOpacity * edgeFade * verticalFade);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    const beamShaderMat = lobbyBeamShaderMat;

    carpetBeamShaderMat = registerDisposable(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(0xfff1c4) },
          uOpacity: { value: 0.055 },
        },
        vertexShader: `
          varying float vHeightT;
          varying vec3 vViewNorm;
          varying vec3 vViewDir;
          void main() {
            vHeightT = clamp(position.y + 0.5, 0.0, 1.0);
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vViewNorm = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying float vHeightT;
          varying vec3 vViewNorm;
          varying vec3 vViewDir;
          void main() {
            float edgeFade = pow(abs(dot(normalize(vViewNorm), normalize(vViewDir))), 2.2);
            float verticalFade = smoothstep(0.0, 0.78, vHeightT) * smoothstep(1.0, 0.86, vHeightT);
            gl_FragColor = vec4(uColor, uOpacity * edgeFade * verticalFade);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    const softCarpetBeamMat = carpetBeamShaderMat;

    const smallSpotCanGeo = registerDisposable(new THREE.CylinderGeometry(0.095, 0.072, 0.2, 16));
    const smallSpotLensGeo = registerDisposable(new THREE.CircleGeometry(0.08, 16));
    const smallSpotYokeGeo = registerDisposable(new THREE.BoxGeometry(0.18, 0.025, 0.025));
    const smallSpotRodGeo = registerDisposable(new THREE.CylinderGeometry(0.016, 0.016, 1.05, 8));
    const smallSpotCanopyGeo = registerDisposable(new THREE.CylinderGeometry(0.06, 0.072, 0.04, 12));
    const smallSpotBeamGeo = registerDisposable(new THREE.CylinderGeometry(0.085, 1.32, 1, 24, 1, true));
    const smallSpotPoolGeo = registerDisposable(new THREE.PlaneGeometry(2.8, 2.8));

    const applyCachedTexture = (
      rawImageUrl: string | undefined,
      onTexture: (tex: THREE.Texture) => void
    ) => {
      if (!rawImageUrl || !rawImageUrl.trim()) return;
      const primaryResolved = resolveDriveMediaUrl(rawImageUrl, 'image');
      if (!primaryResolved) return;

      const makeTexFromSource = (source: HTMLImageElement | HTMLCanvasElement) => {
        const tex = new THREE.Texture(source);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        disposables.push(tex);
        return tex;
      };

      const cachedSource = persistedLoadedImageCache.get(primaryResolved);
      if (cachedSource) {
        const ready =
          cachedSource instanceof HTMLCanvasElement ||
          (cachedSource.complete && cachedSource.naturalWidth > 0);
        if (ready) {
          onTexture(makeTexFromSource(cachedSource));
          return;
        }
      }

      const maxTextureDim = isMobileDevice ? 640 : 1600;
      const maxCacheEntries = isMobileDevice ? 6 : 48;

      const attemptLoad = (urlToFetch: string, attemptIdx: number) => {
        if (disposed) return;
        const img = new Image();
        if (!urlToFetch.startsWith('data:')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          if (img.naturalWidth <= 0) return;
          const prepared = downscaleImageForTexture(img, maxTextureDim);
          while (persistedLoadedImageCache.size >= maxCacheEntries) {
            const firstKey = persistedLoadedImageCache.keys().next().value;
            if (firstKey) persistedLoadedImageCache.delete(firstKey);
            else break;
          }
          persistedLoadedImageCache.set(primaryResolved, prepared);
          if (disposed) return;
          onTexture(makeTexFromSource(prepared));
          requestRender();
        };
        img.onerror = () => {
          if (disposed || attemptIdx >= 2) return;
          const fallbackUrl = resolveDriveMediaFallbackUrl(rawImageUrl, 'image');
          const nextUrl =
            attemptIdx === 0
              ? primaryResolved
              : fallbackUrl && fallbackUrl !== primaryResolved
              ? fallbackUrl
              : null;
          if (!nextUrl) return;
          const tid = window.setTimeout(() => {
            if (!disposed) attemptLoad(nextUrl, attemptIdx + 1);
          }, 800 * (attemptIdx + 1));
          safetyTimers.push(tid);
        };
        img.src = urlToFetch;
      };

      attemptLoad(primaryResolved, 0);
    };

    // Helper: Build Grand Crystal & Gold Chandelier (reused in Lobby & Corridors)
    const buildChandelier = (scaleVal = 1.0): THREE.Group => {
      const ch = new THREE.Group();
      const rod = new THREE.Mesh(
        registerDisposable(new THREE.CylinderGeometry(0.045, 0.045, 1.35, 10)),
        goldMat
      );
      rod.position.y = 0.675;
      ch.add(rod);

      const canopy = new THREE.Mesh(
        registerDisposable(new THREE.ConeGeometry(0.28, 0.22, 16)),
        goldMat
      );
      canopy.position.y = 1.25;
      ch.add(canopy);

      const outerRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(1.15, 0.055, 12, 36)),
        goldMat
      );
      outerRing.rotation.x = Math.PI / 2;
      ch.add(outerRing);

      const innerRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(0.62, 0.04, 10, 28)),
        goldMat
      );
      innerRing.rotation.x = Math.PI / 2;
      innerRing.position.y = -0.35;
      ch.add(innerRing);

      const finial = new THREE.Mesh(
        registerDisposable(new THREE.OctahedronGeometry(0.18, 0)),
        crystalMat
      );
      finial.position.y = -0.68;
      ch.add(finial);

      const candleCount = 8;
      const candleGeo = registerDisposable(new THREE.CylinderGeometry(0.032, 0.036, 0.22, 8));
      const bulbGeo = registerDisposable(new THREE.SphereGeometry(0.065, 10, 10));
      const dropGeo = registerDisposable(new THREE.OctahedronGeometry(0.065, 0));
      for (let i = 0; i < candleCount; i++) {
        const a = (i / candleCount) * Math.PI * 2;
        const cx = Math.cos(a) * 1.15;
        const cz = Math.sin(a) * 1.15;

        const candle = new THREE.Mesh(candleGeo, creamMarbleMat);
        candle.position.set(cx, 0.14, cz);
        ch.add(candle);

        const bulb = new THREE.Mesh(bulbGeo, sconceBulbMat);
        bulb.position.set(cx, 0.3, cz);
        ch.add(bulb);

        const drop = new THREE.Mesh(dropGeo, crystalMat);
        drop.position.set(cx * 0.88, -0.18, cz * 0.88);
        ch.add(drop);
      }

      const halo = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(3.6, 3.6)),
        warmGlowMat
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = -0.2;
      ch.add(halo);

      ch.scale.setScalar(scaleVal);
      return ch;
    };

    // Helper: Build Continuous Brass Stanchions + Draped Red Velvet Ropes
    const addVelvetRopeLine = (
      parent: THREE.Object3D,
      points: Array<[number, number]>,
      postHeight = 0.88,
      closed = false,
      radiusScale = 1
    ) => {
      const baseGeo = registerDisposable(
        new THREE.CylinderGeometry(0.12 * radiusScale, 0.15 * radiusScale, 0.06, 16)
      );
      const poleGeo = registerDisposable(
        new THREE.CylinderGeometry(0.028 * radiusScale, 0.034 * radiusScale, postHeight, 12)
      );
      const knobGeo = registerDisposable(new THREE.SphereGeometry(0.06 * radiusScale, 12, 12));

      const addRopeSpan = (x1: number, z1: number, x2: number, z2: number) => {
        const midX = (x1 + x2) / 2;
        const midZ = (z1 + z2) / 2;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(x1, postHeight - 0.04, z1),
          new THREE.Vector3(midX, postHeight - 0.24, midZ),
          new THREE.Vector3(x2, postHeight - 0.04, z2),
        ]);
        const rope = new THREE.Mesh(
          registerDisposable(
            new THREE.TubeGeometry(curve, 16, 0.026 * Math.max(1, radiusScale * 0.9), 8, false)
          ),
          velvetRopeMat
        );
        rope.castShadow = !isSoftwareGl;
        parent.add(rope);
      };

      for (let i = 0; i < points.length; i++) {
        const [px, pz] = points[i];
        const base = new THREE.Mesh(baseGeo, goldMat);
        base.position.set(px, 0.03, pz);
        base.castShadow = !isSoftwareGl;
        base.receiveShadow = true;
        parent.add(base);

        const pole = new THREE.Mesh(poleGeo, goldMat);
        pole.position.set(px, postHeight / 2 + 0.03, pz);
        pole.castShadow = !isSoftwareGl;
        parent.add(pole);

        const knob = new THREE.Mesh(knobGeo, goldMat);
        knob.position.set(px, postHeight + 0.07, pz);
        knob.castShadow = !isSoftwareGl;
        parent.add(knob);

        if (i > 0) {
          const [prevX, prevZ] = points[i - 1];
          addRopeSpan(prevX, prevZ, px, pz);
        }
      }
      if (closed && points.length >= 3) {
        const [lastX, lastZ] = points[points.length - 1];
        const [firstX, firstZ] = points[0];
        addRopeSpan(lastX, lastZ, firstX, firstZ);
      }
    };

    const glbAbortController = new AbortController();
    const glbTaskQueue: Array<() => Promise<void>> = [];
    let activeGlbTasks = 0;

    const maxConcurrentGlb = isMobileDevice ? 1 : 2;
    let glbQueueReady = !isMobileDevice;

    const runGlbQueue = () => {
      if (!glbQueueReady) return;
      while (activeGlbTasks < maxConcurrentGlb && glbTaskQueue.length > 0 && !disposed) {
        const job = glbTaskQueue.shift();
        if (!job) break;
        activeGlbTasks++;
        void job().finally(() => {
          activeGlbTasks = Math.max(0, activeGlbTasks - 1);
          runGlbQueue();
        });
      }
    };

    const enqueueGlbLoad = (task: () => Promise<void>) => {
      glbTaskQueue.push(task);
      runGlbQueue();
    };

    let cachedPedestalShadowCanvas: HTMLCanvasElement | null = null;
    const getPedestalShadowCanvas = () => {
      if (cachedPedestalShadowCanvas) return cachedPedestalShadowCanvas;
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext('2d')!;
      const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
      g.addColorStop(0, 'rgba(0,0,0,0.85)');
      g.addColorStop(0.55, 'rgba(0,0,0,0.32)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      cachedPedestalShadowCanvas = c;
      return c;
    };

    const createPedestalContactShadow = (size = 1.45, opacity = 0.48) => {
      const shadowTex = registerDisposable(new THREE.CanvasTexture(getPedestalShadowCanvas()));
      const shadowMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          depthWrite: false,
          opacity,
        })
      );
      const plane = new THREE.Mesh(registerDisposable(new THREE.PlaneGeometry(size, size)), shadowMat);
      plane.rotation.x = -Math.PI / 2;
      return plane;
    };

    const normalizeAndGroundModel = (model: THREE.Object3D, maxFitSize: number) => {
      const box = new THREE.Box3().setFromObject(model);
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        if (Number.isFinite(maxDim) && maxDim > 0) {
          model.scale.setScalar(maxFitSize / maxDim);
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
    };

    const registerVitrineModelMaterials = (root: THREE.Object3D) => {
      root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          if (mesh.material) {
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats) {
              if ('envMapIntensity' in m) {
                const std = m as THREE.MeshStandardMaterial;
                std.envMapIntensity = currentVitrineReflection;
                vitrineModelMaterials.push(std);
              }
            }
          }
        }
      });
    };

    const mountLobbyVitrineExhibit = (
      ex: MuseumExhibit,
      holder: THREE.Group,
      maxFitSize: number
    ) => {
      if (!ex.glbUrl || !ex.glbUrl.trim()) {
        if (ex.proceduralModelKey && ex.proceduralModelKey !== 'none') {
          const { group: procModel } = buildProceduralExhibit(ex.proceduralModelKey, isSoftwareGl);
          normalizeAndGroundModel(procModel, maxFitSize);
          const wear = getExhibitVintageWear(ex);
          const scratch = getExhibitScratchLevel(ex);
          if (wear > 0 || scratch > 0) {
            applyVintageWearToObject3D(procModel, wear, scratch);
          }
          registerVitrineModelMaterials(procModel);
          holder.add(procModel);
          return;
        }

        // Photo-easel fallback inside vitrine when neither GLB nor procedural model is attached
        const frameGroup = new THREE.Group();
        const easelFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.92, 0.72, 0.05)),
          goldMat
        );
        easelFrame.position.y = 0.44;
        easelFrame.castShadow = !isSoftwareGl;
        frameGroup.add(easelFrame);

        const placeholderTex = registerDisposable(
          createArtworkPlaceholderTexture(ex.title, canvasRedrawTasks)
        );
        const photoMat = registerDisposable(
          new THREE.MeshStandardMaterial({
            map: placeholderTex,
            roughness: 0.35,
            metalness: 0.05,
            envMapIntensity: currentVitrineReflection,
          })
        );
        vitrineModelMaterials.push(photoMat);
        const photoFace = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(0.82, 0.62)),
          photoMat
        );
        photoFace.position.set(0, 0.44, 0.03);
        frameGroup.add(photoFace);
        applyCachedTexture(ex.thumbnailUrl, (loadedTex) => {
          photoMat.map = loadedTex;
          photoMat.needsUpdate = true;
        });
        holder.add(frameGroup);
        return;
      }

      const vitrineMaxTexDim = isMobileDevice ? 256 : 512;
      const resolvedGlbUrl = resolveDriveMediaUrl(ex.glbUrl, 'glb');
      const vitrineCacheKey = `${resolvedGlbUrl || ex.glbUrl}:${vitrineMaxTexDim}`;

      const mountClonedVitrineTemplate = (template: THREE.Group) => {
        const cloned = template.clone(true);
        normalizeAndGroundModel(cloned, maxFitSize);
        const wear = getExhibitVintageWear(ex);
        const scratch = getExhibitScratchLevel(ex);
        if (wear > 0 || scratch > 0) {
          applyVintageWearToObject3D(cloned, wear, scratch);
        }
        registerVitrineModelMaterials(cloned);
        holder.add(cloned);
      };

      const cachedTemplate = persistedVitrineCache.get(vitrineCacheKey);
      if (cachedTemplate) {
        persistedVitrineCache.delete(vitrineCacheKey);
        persistedVitrineCache.set(vitrineCacheKey, cachedTemplate);
        mountClonedVitrineTemplate(cachedTemplate);
        return;
      }

      // Subtle museum brass loading emblem while the .GLB model fetches from cache/network
      const loadingPlaceholder = new THREE.Group();
      const badgeDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.2, 0.025, 24),
        goldMat
      );
      badgeDisc.position.y = 0.015;
      loadingPlaceholder.add(badgeDisc);
      const gemBeacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.11, 0),
        crystalMat
      );
      gemBeacon.position.y = 0.26;
      loadingPlaceholder.add(gemBeacon);
      holder.add(loadingPlaceholder);

      const mountThumbnailFallbackPlaque = () => {
        if (disposed) return;
        holder.remove(loadingPlaceholder);
        loadingPlaceholder.traverse((child) => {
          const m = child as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
        });
        const frameGroup = new THREE.Group();
        const easelFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.92, 0.72, 0.05)),
          goldMat
        );
        easelFrame.position.y = 0.44;
        frameGroup.add(easelFrame);
        const placeholderTex = registerDisposable(
          createArtworkPlaceholderTexture(ex.title, canvasRedrawTasks)
        );
        const photoMat = registerDisposable(
          new THREE.MeshStandardMaterial({
            map: placeholderTex,
            roughness: 0.35,
            metalness: 0.05,
            envMapIntensity: currentVitrineReflection,
          })
        );
        vitrineModelMaterials.push(photoMat);
        const photoFace = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(0.82, 0.62)),
          photoMat
        );
        photoFace.position.set(0, 0.44, 0.03);
        frameGroup.add(photoFace);
        if (ex.thumbnailUrl) {
          applyCachedTexture(ex.thumbnailUrl, (loadedTex) => {
            photoMat.map = loadedTex;
            photoMat.needsUpdate = true;
          });
        }
        holder.add(frameGroup);
        requestRender();
      };

      enqueueGlbLoad(async () => {
        if (disposed || glbAbortController.signal.aborted) return;
        try {
          const alreadyCached = persistedVitrineCache.get(vitrineCacheKey);
          if (alreadyCached) {
            holder.remove(loadingPlaceholder);
            loadingPlaceholder.traverse((child) => {
              const m = child as THREE.Mesh;
              if (m.geometry) m.geometry.dispose();
            });
            mountClonedVitrineTemplate(alreadyCached);
            renderer.shadowMap.needsUpdate = true;
            requestRender();
            return;
          }

          const buf = await loadGlbArrayBufferWithChunks(ex.glbUrl, glbAbortController.signal);
          if (disposed || glbAbortController.signal.aborted) return;
          await new Promise<void>((resolve) => {
            getPersistedHallGltfLoader().parse(
              buf,
              '',
              (gltf) => {
                const template = gltf.scene;
                clampVitrineTextures(template, vitrineMaxTexDim, maxAniso);
                markSharedVitrineAssets(template);
                const maxVitrineLimit = isMobileDevice ? 1 : MAX_VITRINE_CACHE_ENTRIES;
                while (persistedVitrineCache.size >= maxVitrineLimit) {
                  const oldestKey = persistedVitrineCache.keys().next().value;
                  if (oldestKey) {
                    const evicted = persistedVitrineCache.get(oldestKey);
                    persistedVitrineCache.delete(oldestKey);
                    if (evicted) disposeVitrineTemplate(evicted);
                  } else {
                    break;
                  }
                }
                persistedVitrineCache.set(vitrineCacheKey, template);

                if (disposed) {
                  resolve();
                  return;
                }
                holder.remove(loadingPlaceholder);
                loadingPlaceholder.traverse((child) => {
                  const m = child as THREE.Mesh;
                  if (m.geometry) m.geometry.dispose();
                });
                mountClonedVitrineTemplate(template);
                renderer.shadowMap.needsUpdate = true;
                requestRender();
                resolve();
              },
              (parseErr) => {
                console.warn('Vitrine GLB parse failed:', ex.id, parseErr);
                mountThumbnailFallbackPlaque();
                resolve();
              }
            );
          });
        } catch (err) {
          if (!glbAbortController.signal.aborted) {
            console.warn('Vitrine GLB load failed:', ex.id, err);
            mountThumbnailFallbackPlaque();
          }
        }
      });
    };

    interface ClickTarget {
      portal?: 'paintings' | 'exhibits' | 'guestbook' | 'back-lobby' | 'tv-toggle' | 'photobooth-open';
      itemIndex?: number;
      lobbyHistoryIndex?: number;
      exhibitItem?: MuseumExhibit;
      label: string;
      sublabel?: string;
      focusCamPos?: THREE.Vector3;
      focusLookAt?: THREE.Vector3;
    }
    const clickTargets = new Map<THREE.Object3D, ClickTarget>();

    let doorAnim: DoorAnimState | null = null;
    let returnAnim: ReturnAnimState | null = null;
    let lobbyWalkAnim: LobbyWalkAnimState | null = null;
    let controls: OrbitControls | null = null;
    let tvVideoEl: HTMLVideoElement | null = null;
    let tvVideoTex: THREE.VideoTexture | null = null;
    let isTvPlaying = false;
    let isTvAutoMutedPending = false;
    let tvToggleFn: () => void = () => {};
    let tvStopFn: (notifyParent?: boolean) => void = () => {};
    let tvSetPlayingFn: (playing: boolean) => void = () => {};
    let tvFocusCamPos: THREE.Vector3 | null = null;
    let tvFocusLookPos: THREE.Vector3 | null = null;
    let cancelTvVolumeFadeFn: () => void = () => {};
    let lobbyResolvedTvUrlForCleanup = '';
    let lobbyGlideGoal: { camPos: THREE.Vector3; targetPos: THREE.Vector3 } | null = null;
    const lobbyPaintingPoses: Array<{
      camPos: THREE.Vector3;
      lookAt: THREE.Vector3;
      tourCamPos?: THREE.Vector3;
      tourLookAt?: THREE.Vector3;
    }> = [];

    const isSameCorridorRoom =
      prevEffectRoomRef.current === room && liveCorridorPoseRef.current.room === room;
    const startPoseZ = isSameCorridorRoom ? liveCorridorPoseRef.current.z : initialCorridorZ;
    const startPoseYaw = isSameCorridorRoom ? liveCorridorPoseRef.current.yaw : 0;
    const startPosePitch = isSameCorridorRoom ? liveCorridorPoseRef.current.pitch : 0;
    prevEffectRoomRef.current = room;
    liveCorridorPoseRef.current = {
      room,
      z: startPoseZ,
      yaw: startPoseYaw,
      pitch: startPosePitch,
    };

    let corridorTargetZ = startPoseZ;
    let corridorCurrentZ = startPoseZ;
    let corridorTargetYaw = startPoseYaw;
    let corridorCurrentYaw = startPoseYaw;
    let corridorTargetPitch = startPosePitch;
    let corridorCurrentPitch = startPosePitch;
    let minCorridorZ = -12;
    const maxCorridorZ = 2.6;
    let corridorFocusCam: THREE.Vector3 | null = null;
    let corridorFocusLook: THREE.Vector3 | null = null;
    let corridorFocusYaw: number | null = null;
    let corridorFocusPitch: number | null = null;
    const corridorItemPoses: Array<{
      camPos: THREE.Vector3;
      lookAt: THREE.Vector3;
      tourCamPos?: THREE.Vector3;
      tourLookAt?: THREE.Vector3;
    }> = [];

    if (room === 'lobby') {
      // ================= GRAND ROYAL MUSEUM ROTUNDA LOBBY (GLOSSY WHITE PATTERNED GẠCH BÔNG FLOOR) =================
      const floor = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(24, 64)),
        lobbyTileMat
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      // Full 360-degree 16-sided Classical Rotunda Walls so Left Wing (i=10) & Right Wing (i=6) sit visibly further from Center HTV Portal (i=8)
      const rotundaRadius = 18.8;
      const wallPanels = 16;
      const panelWidth = 2 * rotundaRadius * Math.tan(Math.PI / wallPanels) + 0.22;
      const rotundaUpperGeo = registerDisposable(new THREE.BoxGeometry(panelWidth, 8.75, 0.45));
      const rotundaLowerGeo = registerDisposable(new THREE.BoxGeometry(panelWidth, 1.45, 0.54));
      const rotundaCorniceGeo = registerDisposable(new THREE.BoxGeometry(panelWidth + 0.14, 0.36, 0.68));

      const openHalfW = 2.75;
      const openPierW = Math.max(0.95, (panelWidth - openHalfW * 2) / 2);
      const openPierCenterX = openHalfW + openPierW / 2;
      const openPierUpperGeo = registerDisposable(new THREE.BoxGeometry(openPierW, 8.75, 0.45));
      const openPierLowerGeo = registerDisposable(new THREE.BoxGeometry(openPierW, 1.45, 0.54));
      const openPierRailGeo = registerDisposable(new THREE.BoxGeometry(openPierW + 0.06, 0.12, 0.66));
      const openHeaderGeo = registerDisposable(new THREE.BoxGeometry(openHalfW * 2 + 0.2, 2.15, 0.45));

      const spandrelShape = new THREE.Shape();
      spandrelShape.moveTo(-2.82, 5.15);
      spandrelShape.lineTo(-2.82, 8.15);
      spandrelShape.lineTo(2.82, 8.15);
      spandrelShape.lineTo(2.82, 5.15);
      spandrelShape.lineTo(openHalfW, 5.15);
      spandrelShape.absarc(0, 5.15, openHalfW, 0, Math.PI, false);
      spandrelShape.closePath();
      const spandrelGeo = registerDisposable(
        new THREE.ExtrudeGeometry(spandrelShape, { depth: 0.45, bevelEnabled: false })
      );
      spandrelGeo.translate(0, 0, -0.225);

      const spandrelMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x1b1211,
          roughness: 0.78,
          metalness: 0.08,
        })
      );

      // Shared wing-preview geometries aligned 1:1 with the side room corridors so room entry has zero geometry jump
      const wingHalfW = 4.4;
      const wingFrameWoodGeo = registerDisposable(new THREE.BoxGeometry(2.96, 2.22, 0.11));
      const wingFrameGoldGeo = registerDisposable(new THREE.BoxGeometry(2.78, 2.04, 0.135));
      const wingFrameMatGeo = registerDisposable(new THREE.BoxGeometry(2.52, 1.78, 0.15));
      const wingArtPlaneGeo = registerDisposable(new THREE.PlaneGeometry(2.32, 1.58));
      const wingLightBarGeo = registerDisposable(new THREE.BoxGeometry(1.15, 0.08, 0.28));
      const wingLightStripGeo = registerDisposable(new THREE.BoxGeometry(1.02, 0.035, 0.06));
      const wingHaloGeo = registerDisposable(new THREE.PlaneGeometry(4.2, 3.4));
      const wingPlaqueGeo = registerDisposable(new THREE.PlaneGeometry(1.52, 0.38));
      const wingGuestbookPlaqueGeo = registerDisposable(new THREE.PlaneGeometry(2.32, 0.6));
      const wingPilasterGeo = registerDisposable(new THREE.BoxGeometry(0.16, 5.2, 0.34));
      const wingPilasterCapGeo = registerDisposable(new THREE.BoxGeometry(0.24, 0.22, 0.42));
      const wingArchRibGeo = registerDisposable(
        new THREE.TorusGeometry(wingHalfW + 0.02, 0.11, 10, 28, Math.PI)
      );
      const wingVaultMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x2a1f17,
          roughness: 0.84,
          emissive: new THREE.Color(0x1f140b),
          emissiveIntensity: 0.3,
          side: THREE.BackSide,
        })
      );
      const wingInteriorWallMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: wallTex,
          roughness: 0.72,
          metalness: 0.05,
          emissive: new THREE.Color(0x281a0e),
          emissiveIntensity: 0.4,
        })
      );
      const wingSkylightMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          color: 0xfff0cc,
          transparent: true,
          opacity: 0.34,
          side: THREE.DoubleSide,
        })
      );

      const buildOpenGalleryWing = (
        bayGroup: THREE.Group,
        opts: {
          title: string;
          kicker: string;
          target: SideRoom;
          items: Array<{
            title: string;
            subtitle: string;
            imageUrl: string;
            guestbookPlaque?: { visitorName: string; dateLabel: string; message: string };
          }>;
        }
      ) => {
        const previewItems = opts.items.slice(0, 6);
        const wingBays = Math.max(3, Math.ceil(previewItems.length / 2));
        const baySpacing = 4.4;
        const wingStartZ = -0.22;
        const wingEndZ = 2.4 - (wingBays * baySpacing + 7.2);
        const wingLength = wingStartZ - wingEndZ;
        const wingCenterZ = (wingStartZ + wingEndZ) / 2;

        // 1. Grand Open Archway Masonry Piers & Tall Curved Spandrel
        for (const side of [-1, 1]) {
          const upperPier = new THREE.Mesh(openPierUpperGeo, upperWallMat);
          upperPier.position.set(side * openPierCenterX, 5.82, 0);
          upperPier.receiveShadow = true;
          bayGroup.add(upperPier);

          const lowerPier = new THREE.Mesh(openPierLowerGeo, walnutMat);
          lowerPier.position.set(side * openPierCenterX, 0.725, 0);
          lowerPier.receiveShadow = true;
          bayGroup.add(lowerPier);

          const pierRail = new THREE.Mesh(openPierRailGeo, goldMat);
          pierRail.position.set(side * openPierCenterX, 1.48, 0);
          bayGroup.add(pierRail);
        }

        const headerWall = new THREE.Mesh(openHeaderGeo, upperWallMat);
        headerWall.position.set(0, 9.15, 0);
        headerWall.receiveShadow = true;
        bayGroup.add(headerWall);

        const spandrelMesh = new THREE.Mesh(spandrelGeo, spandrelMat);
        spandrelMesh.receiveShadow = true;
        bayGroup.add(spandrelMesh);

        // Tall fluted marble columns + grand gilded arch ring framing the monumental open entrance
        for (const sx of [-2.92, 2.92]) {
          const pBase = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.64, 0.42, 0.68)),
            creamMarbleMat
          );
          pBase.position.set(sx, 0.21, 0.18);
          pBase.castShadow = !isSoftwareGl;
          pBase.receiveShadow = true;
          bayGroup.add(pBase);

          const pCol = new THREE.Mesh(
            registerDisposable(new THREE.CylinderGeometry(0.23, 0.27, 4.72, 16)),
            creamMarbleMat
          );
          pCol.position.set(sx, 2.76, 0.18);
          pCol.castShadow = !isSoftwareGl;
          pCol.receiveShadow = true;
          bayGroup.add(pCol);

          const pCap = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.66, 0.3, 0.7)),
            goldMat
          );
          pCap.position.set(sx, 5.26, 0.18);
          pCap.castShadow = !isSoftwareGl;
          pCap.receiveShadow = true;
          bayGroup.add(pCap);

          const arm = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.14, 0.34, 0.2)),
            goldMat
          );
          arm.position.set(sx, 3.65, 0.46);
          bayGroup.add(arm);

          const bulb = new THREE.Mesh(
            registerDisposable(new THREE.SphereGeometry(0.125, 12, 12)),
            sconceBulbMat
          );
          bulb.position.set(sx, 3.89, 0.56);
          bayGroup.add(bulb);
        }

        const archRing = new THREE.Mesh(
          registerDisposable(new THREE.TorusGeometry(openHalfW + 0.05, 0.18, 14, 40, Math.PI)),
          goldMat
        );
        archRing.position.set(0, 5.15, 0.18);
        archRing.castShadow = !isSoftwareGl;
        bayGroup.add(archRing);

        const threshold = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(openHalfW * 2 + 0.48, 0.05, 0.68)),
          goldMat
        );
        threshold.position.set(0, 0.025, 0.12);
        threshold.receiveShadow = true;
        bayGroup.add(threshold);

        const signTex = registerDisposable(
          createDoorSignTexture(
            opts.title,
            opts.kicker,
            canvasRedrawTasks,
            opts.target === 'paintings'
              ? settings.textStyles?.leftHallTitle
              : opts.target === 'exhibits'
              ? settings.textStyles?.rightHallTitle
              : settings.textStyles?.guestbookHallTitle
          )
        );
        signTex.anisotropy = maxAniso;
        const signFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(3.96, 1.04, 0.18)),
          goldMat
        );
        signFrame.position.set(0, 8.92, 0.28);
        signFrame.castShadow = !isSoftwareGl;
        bayGroup.add(signFrame);

        const signFace = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(3.74, 0.86)),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: signTex,
              roughness: 0.3,
              metalness: 0.25,
            })
          )
        );
        signFace.position.set(0, 8.92, 0.38);
        bayGroup.add(signFace);

        // 2. Real Connected 3D Gallery Wing Matching Corridor Coordinates (z_wing = z_corr - 1.8)
        const wing = new THREE.Group();
        const wingFloorCarpetMat = makeFullCarpetMat(
          3.6,
          Math.max(4, Math.round((wingLength + 2) / 3))
        );
        const wingFloor = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(wingHalfW * 2 + 1, wingLength + 1.2)),
          wingFloorCarpetMat
        );
        wingFloor.rotation.x = -Math.PI / 2;
        wingFloor.position.set(0, 0.008, wingCenterZ + 0.25);
        wingFloor.receiveShadow = true;
        wing.add(wingFloor);

        addGoldCarpetEdge(wing, -(wingHalfW - 0.34), 0.016, wingCenterZ + 0.1, wingLength - 0.2, 0, 0.68);
        addGoldCarpetEdge(wing, wingHalfW - 0.34, 0.016, wingCenterZ + 0.1, wingLength - 0.2, Math.PI, 0.68);
        addGoldCarpetEdge(wing, 0, 0.017, wingEndZ + 0.52, wingHalfW * 2 + 0.2, -Math.PI / 2, 0.68);

        for (const side of [-1, 1]) {
          const trimRail = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.06, 0.028, wingLength - 0.1)),
            goldMat
          );
          trimRail.position.set(side * (wingHalfW - 0.04), 0.02, wingCenterZ + 0.1);
          wing.add(trimRail);

          addGoldCarpetEdge(
            wing,
            side * 3.55,
            0.017,
            wingStartZ - 0.38,
            1.65,
            -Math.PI / 2,
            0.58
          );
          const pierTrim = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(openPierW + 0.15, 0.034, 0.065)),
            goldMat
          );
          pierTrim.position.set(side * openPierCenterX, 0.017, 0.29);
          bayGroup.add(pierTrim);

          const wWall = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.35, 6.8, wingLength + 0.8)),
            wingInteriorWallMat
          );
          wWall.position.set(side * (wingHalfW + 0.16), 3.4, wingCenterZ);
          wing.add(wWall);

          const wReturn = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.75, 6.8, 0.28)),
            wingInteriorWallMat
          );
          wReturn.position.set(side * (wingHalfW - 0.65), 3.4, wingStartZ - 0.06);
          wing.add(wReturn);

          const wWain = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.44, 1.35, wingLength + 0.8)),
            walnutMat
          );
          wWain.position.set(side * (wingHalfW + 0.14), 0.675, wingCenterZ);
          wing.add(wWain);

          const wRail = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.5, 0.11, wingLength + 0.8)),
            goldMat
          );
          wRail.position.set(side * (wingHalfW + 0.14), 1.38, wingCenterZ);
          wing.add(wRail);

          const wCrown = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.58, 0.28, wingLength + 0.8)),
            goldMat
          );
          wCrown.position.set(side * (wingHalfW + 0.12), 6.65, wingCenterZ);
          wing.add(wCrown);
        }

        // Exact matching Vaulted Barrel Ceiling + Luminous Skylight Runner
        const wingVault = new THREE.Mesh(
          registerDisposable(
            new THREE.CylinderGeometry(
              wingHalfW + 0.25,
              wingHalfW + 0.25,
              wingLength + 0.8,
              24,
              1,
              true,
              0,
              Math.PI
            )
          ),
          wingVaultMat
        );
        wingVault.rotation.z = Math.PI / 2;
        wingVault.rotation.y = Math.PI / 2;
        wingVault.position.set(0, 6.6, wingCenterZ);
        wing.add(wingVault);

        const wingSkylight = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(1.75, Math.max(4, wingLength - 1.2))),
          wingSkylightMat
        );
        wingSkylight.rotation.x = Math.PI / 2;
        wingSkylight.position.set(0, 6.6 + wingHalfW - 0.15, wingCenterZ);
        wing.add(wingSkylight);

        // Matching Far-End Focal Arch Wall & Engraved Sign Plaque
        const wingEndWall = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(wingHalfW * 2 + 1, 7.6, 0.35)),
          wingInteriorWallMat
        );
        wingEndWall.position.set(0, 3.8, wingEndZ);
        wing.add(wingEndWall);

        const endArchCrest = new THREE.Mesh(
          registerDisposable(new THREE.TorusGeometry(2.6, 0.16, 12, 32, Math.PI)),
          goldMat
        );
        endArchCrest.position.set(0, 3.6, wingEndZ + 0.2);
        wing.add(endArchCrest);

        const wingEndSignTex = registerDisposable(
          createDoorSignTexture(
            opts.title,
            settings.lobbyPlaqueTitle,
            canvasRedrawTasks,
            opts.target === 'paintings'
              ? settings.textStyles?.leftHallTitle
              : opts.target === 'exhibits'
              ? settings.textStyles?.rightHallTitle
              : settings.textStyles?.guestbookHallTitle
          )
        );
        wingEndSignTex.anisotropy = maxAniso;
        const wingEndSignFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(4.5, 1.35, 0.15)),
          goldMat
        );
        wingEndSignFrame.position.set(0, 3.3, wingEndZ + 0.18);
        wing.add(wingEndSignFrame);

        const wingEndSignFace = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(4.3, 1.18)),
          registerDisposable(new THREE.MeshStandardMaterial({ map: wingEndSignTex, roughness: 0.3 }))
        );
        wingEndSignFace.position.set(0, 3.3, wingEndZ + 0.27);
        wing.add(wingEndSignFace);

        // Exact matching Pilasters & Vault Ribs midway between bays (z_corr - 1.8 => -1.2, -5.6, -10.0, ...)
        const firstWingSepZ = -3.4 + baySpacing / 2;
        for (let z = firstWingSepZ; z > wingEndZ + 1.0; z -= baySpacing) {
          const rib = new THREE.Mesh(wingArchRibGeo, goldMat);
          rib.position.set(0, 6.6, z);
          wing.add(rib);

          for (const side of [-1, 1]) {
            const pil = new THREE.Mesh(wingPilasterGeo, creamMarbleMat);
            pil.position.set(side * (wingHalfW - 0.02), 4.02, z);
            wing.add(pil);

            const pCap = new THREE.Mesh(wingPilasterCapGeo, goldMat);
            pCap.position.set(side * (wingHalfW - 0.03), 6.55, z);
            wing.add(pCap);
          }
        }

        // Exact matching Brass Stanchions & Velvet Ropes aligned at x=±1.75, z=-3.4 - row*4.4
        const wingLeftRopePts: Array<[number, number]> = [[-1.75, -0.6]];
        const wingRightRopePts: Array<[number, number]> = [[1.75, -0.6]];
        for (let z = -3.4; z >= wingEndZ + 2.4; z -= baySpacing) {
          wingLeftRopePts.push([-1.75, z]);
          wingRightRopePts.push([1.75, z]);
        }
        addVelvetRopeLine(wing, wingLeftRopePts, 0.86);
        addVelvetRopeLine(wing, wingRightRopePts, 0.86);

        // Exact matching Chandeliers (y=6.8, scale=0.76, z=-3.4 - row*4.4)
        for (let rowIdx = 0; rowIdx < wingBays; rowIdx++) {
          const chZ = -3.4 - rowIdx * baySpacing;
          const ch = buildChandelier(0.76);
          ch.position.set(0, 6.8, chZ);
          wing.add(ch);
        }

        // Hang matching Wall Frames & Plaques for visible front wing bays (full list renders upon entering room)
        previewItems.forEach((item, idx) => {
          const isLeftWall = idx % 2 === 0;
          const row = Math.floor(idx / 2);
          const fz = -3.4 - row * baySpacing;
          const fx = isLeftWall ? -(wingHalfW - 0.06) : wingHalfW - 0.06;

          const fGroup = new THREE.Group();
          fGroup.position.set(fx, item.guestbookPlaque ? 3.24 : 3.0, fz);
          fGroup.rotation.y = isLeftWall ? Math.PI / 2 : -Math.PI / 2;

          const halo = new THREE.Mesh(wingHaloGeo, warmGlowMat);
          halo.position.set(0, 0.1, 0.02);
          fGroup.add(halo);

          fGroup.add(new THREE.Mesh(wingFrameWoodGeo, walnutMat));
          fGroup.add(new THREE.Mesh(wingFrameGoldGeo, goldMat));
          fGroup.add(new THREE.Mesh(wingFrameMatGeo, creamMarbleMat));

          const pTex = registerDisposable(
            createArtworkPlaceholderTexture(item.title || opts.title, canvasRedrawTasks)
          );
          const fArtMat = registerDisposable(
            new THREE.MeshStandardMaterial({
              map: pTex,
              roughness: 0.4,
              metalness: 0.03,
            })
          );
          const fArtPlane = new THREE.Mesh(wingArtPlaneGeo, fArtMat);
          fArtPlane.position.z = 0.085;
          fGroup.add(fArtPlane);

          applyCachedTexture(item.imageUrl, (loadedTex) => {
            fArtMat.map = loadedTex;
            fArtMat.needsUpdate = true;
          });

          const lBar = new THREE.Mesh(wingLightBarGeo, goldMat);
          lBar.position.set(0, 1.28, 0.2);
          fGroup.add(lBar);

          const lStrip = new THREE.Mesh(wingLightStripGeo, sconceBulbMat);
          lStrip.position.set(0, 1.23, 0.28);
          fGroup.add(lStrip);

          const plaqueTex = registerDisposable(
            item.guestbookPlaque
              ? createGuestbookPlaqueTexture(
                  item.guestbookPlaque.visitorName,
                  item.guestbookPlaque.dateLabel,
                  item.guestbookPlaque.message,
                  canvasRedrawTasks
                )
              : createItemPlaqueTexture(item.title, item.subtitle, canvasRedrawTasks)
          );
          plaqueTex.anisotropy = maxAniso;
          const plaqueMesh = new THREE.Mesh(
            item.guestbookPlaque ? wingGuestbookPlaqueGeo : wingPlaqueGeo,
            registerDisposable(
              new THREE.MeshStandardMaterial({
                map: plaqueTex,
                emissive: 0xffe6b0,
                emissiveMap: plaqueTex,
                emissiveIntensity: 0.62,
                metalness: 0.14,
                roughness: 0.36,
              })
            )
          );
          plaqueMesh.position.set(0, item.guestbookPlaque ? -1.44 : -1.29, 0.075);
          fGroup.add(plaqueMesh);

          wing.add(fGroup);
        });

        bayGroup.add(wing);

        // Layer 1 clickable hitbox covering the grand open archway to step inside the wing
        const hitbox = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(openHalfW * 2 + 0.5, 8.6, 1.6)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.position.set(0, 4.3, 0.25);
        hitbox.layers.set(1);
        bayGroup.add(hitbox);

        bayGroup.updateMatrixWorld(true);
        const worldApproach = new THREE.Vector3(0, 2.24, 6.5).applyMatrix4(bayGroup.matrixWorld);
        const worldThrough = new THREE.Vector3(0, 2.15, -2.4).applyMatrix4(bayGroup.matrixWorld);

        clickTargets.set(hitbox, {
          portal: opts.target,
          label: opts.title,
          sublabel: 'Nhấn để bước chậm qua vòm mở vào phòng tham quan',
          focusCamPos: worldApproach,
          focusLookAt: worldThrough,
        });

        // Standing gilded museum signboard right in front of the Visitor Photo Room entrance
        if (opts.target === 'guestbook') {
          const inviteStand = new THREE.Group();
          inviteStand.position.set(-2.35, 0, 1.9);
          inviteStand.rotation.y = -0.38;

          const baseTier1 = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.72, 0.08, 0.5)),
            darkMarbleMat
          );
          baseTier1.position.y = 0.04;
          baseTier1.castShadow = !isSoftwareGl;
          baseTier1.receiveShadow = true;
          inviteStand.add(baseTier1);

          const baseTier2 = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.56, 0.06, 0.4)),
            goldMat
          );
          baseTier2.position.y = 0.11;
          inviteStand.add(baseTier2);

          for (const px of [-0.74, 0.74]) {
            const post = new THREE.Mesh(
              registerDisposable(new THREE.CylinderGeometry(0.035, 0.044, 1.98, 12)),
              goldMat
            );
            post.position.set(px, 1.1, 0);
            post.castShadow = !isSoftwareGl;
            inviteStand.add(post);

            const finial = new THREE.Mesh(
              registerDisposable(new THREE.SphereGeometry(0.062, 12, 12)),
              goldMat
            );
            finial.position.set(px, 2.12, 0);
            inviteStand.add(finial);
          }

          const boardBack = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.74, 1.12, 0.08)),
            walnutMat
          );
          boardBack.position.set(0, 1.48, 0);
          boardBack.castShadow = !isSoftwareGl;
          inviteStand.add(boardBack);

          const boardBevel = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.64, 1.02, 0.1)),
            goldMat
          );
          boardBevel.position.set(0, 1.48, 0);
          inviteStand.add(boardBevel);

          const inviteTex = registerDisposable(
            createInviteEaselTexture(
              settings.guestbookInviteText ||
                'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG',
              canvasRedrawTasks,
              settings.textStyles?.guestbookInviteText
            )
          );
          inviteTex.anisotropy = maxAniso;

          const boardFace = new THREE.Mesh(
            registerDisposable(new THREE.PlaneGeometry(1.52, 0.92)),
            registerDisposable(
              new THREE.MeshStandardMaterial({
                map: inviteTex,
                roughness: 0.28,
                metalness: 0.12,
                emissive: new THREE.Color(0x2a1407),
                emissiveIntensity: 0.35,
              })
            )
          );
          boardFace.position.set(0, 1.48, 0.056);
          inviteStand.add(boardFace);

          const lampHood = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.92, 0.07, 0.22)),
            goldMat
          );
          lampHood.position.set(0, 2.08, 0.12);
          inviteStand.add(lampHood);

          const lampGlow = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.8, 0.03, 0.06)),
            sconceBulbMat
          );
          lampGlow.position.set(0, 2.04, 0.18);
          inviteStand.add(lampGlow);

          const standHitbox = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.9, 2.25, 0.6)),
            registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
          );
          standHitbox.position.set(0, 1.12, 0.05);
          standHitbox.layers.set(1);
          inviteStand.add(standHitbox);

          bayGroup.add(inviteStand);

          clickTargets.set(standHitbox, {
            portal: 'guestbook',
            label: opts.title,
            sublabel: 'Nhấn để vào Phòng ảnh chụp hình lưu niệm cùng Bảo tàng HTV',
            focusCamPos: worldApproach,
            focusLookAt: worldThrough,
          });
        }
      };

      const leftWingItems = paintingsList.map((p) => ({
        title: p.title,
        subtitle: [p.artist, p.year].filter(Boolean).join(' · ') || 'Tranh tư liệu lịch sử',
        imageUrl: p.imageUrl,
      }));
      const rightWingItems = exhibits.map((ex) => ({
        title: ex.title,
        subtitle: [ex.accessionCode, ex.era].filter(Boolean).join(' · ') || ex.manufacturer || 'Hiện vật HTV',
        imageUrl: ex.thumbnailUrl || '',
      }));
      const guestbookWingTitle =
        (settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan';
      const guestbookWingItems =
        guestbookEntries.length > 0
          ? guestbookEntries.slice(0, 8).map((entry) => {
              const dateLabel = new Date(entry.createdAtMs).toLocaleDateString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              });
              return {
                title: entry.visitorName,
                subtitle: entry.message,
                imageUrl: entry.photoDataUrl,
                guestbookPlaque: {
                  visitorName: entry.visitorName,
                  dateLabel,
                  message: entry.message,
                },
              };
            })
          : [
              {
                title: 'Góc Chụp Ảnh Kỷ Niệm HTV',
                subtitle: 'Bước vào để chụp ảnh & để lại lời nhắn',
                imageUrl: settings.heroImageUrl || DEFAULT_LOBBY_HISTORY_PAINTINGS[0]?.imageUrl || '',
                guestbookPlaque: {
                  visitorName: 'Góc Chụp Ảnh Kỷ Niệm HTV',
                  dateLabel: 'Sảnh Lưu Niệm',
                  message: 'Bước vào để chụp ảnh & để lại lời nhắn kỷ niệm',
                },
              },
              {
                title: 'Tường Lưu Bút Khách Tham Quan',
                subtitle: 'Ảnh của bạn sẽ hiển thị cho khách kế tiếp',
                imageUrl: DEFAULT_LOBBY_HISTORY_PAINTINGS[6]?.imageUrl || '',
                guestbookPlaque: {
                  visitorName: 'Tường Lưu Bút Khách Tham Quan',
                  dateLabel: 'Bảo tàng Số HTV',
                  message: 'Ảnh của bạn kèm lời nhắn sẽ hiển thị cho khách kế tiếp',
                },
              },
            ];

      const sideWingGroups: Array<{ group: THREE.Group; bays: number }> = [];

      // Shared geometries & spotlight cone shader for 6 large illuminated Lobby TV History Paintings
      const lobbyPaintOuterGeo = registerDisposable(new THREE.BoxGeometry(5.28, 3.74, 0.12));
      const lobbyPaintGoldGeo = registerDisposable(new THREE.BoxGeometry(5.02, 3.48, 0.145));
      const lobbyPaintMatGeo = registerDisposable(new THREE.BoxGeometry(4.68, 3.14, 0.16));
      const lobbyPaintArtGeo = registerDisposable(new THREE.PlaneGeometry(4.42, 2.88));
      const lobbyPaintLightBarGeo = registerDisposable(new THREE.BoxGeometry(2.2, 0.09, 0.32));
      const lobbyPaintLightStripGeo = registerDisposable(new THREE.BoxGeometry(1.96, 0.036, 0.065));
      const lobbyPaintHaloGeo = registerDisposable(new THREE.PlaneGeometry(6.4, 5.0));
      const lobbyPaintPlaqueGeo = registerDisposable(new THREE.PlaneGeometry(1.9, 0.44));
      const lobbyLargePaintPlaqueGeo = registerDisposable(new THREE.PlaneGeometry(2.55, 0.56));
      const lobbyPaintHitGeo = registerDisposable(new THREE.BoxGeometry(5.35, 4.65, 0.5));
      const lobbyPaintWashGeo = registerDisposable(new THREE.PlaneGeometry(5.4, 8.6));
      const lobbyWallCanBodyGeo = registerDisposable(new THREE.CylinderGeometry(0.14, 0.17, 0.24, 14));
      const lobbyWallCanLensGeo = registerDisposable(new THREE.CircleGeometry(0.115, 14));
      const lobbyWallSpotCanGeo = registerDisposable(new THREE.CylinderGeometry(0.085, 0.065, 0.2, 12));
      const lobbyWallSpotLensGeo = registerDisposable(new THREE.CircleGeometry(0.072, 12));
      const lobbyWallSpotBeamGeo = registerDisposable(new THREE.CylinderGeometry(0.08, 1.65, 1, 20, 1, true));
      const lobbyWallSpotBeamMat = registerDisposable(
        new THREE.ShaderMaterial({
          uniforms: {
            uColor: { value: new THREE.Color(0xffe7b3) },
            uOpacity: { value: 0.075 },
          },
          vertexShader: `
            varying float vHeightT;
            varying vec3 vViewNorm;
            varying vec3 vViewDir;
            void main() {
              vHeightT = clamp(position.y + 0.5, 0.0, 1.0);
              vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
              vViewNorm = normalize(normalMatrix * normal);
              vViewDir = normalize(-mvPos.xyz);
              gl_Position = projectionMatrix * mvPos;
            }
          `,
          fragmentShader: `
            uniform vec3 uColor;
            uniform float uOpacity;
            varying float vHeightT;
            varying vec3 vViewNorm;
            varying vec3 vViewDir;
            void main() {
              float edgeFade = pow(abs(dot(normalize(vViewNorm), normalize(vViewDir))), 2.2);
              float verticalFade = smoothstep(0.0, 0.72, vHeightT) * smoothstep(1.0, 0.85, vHeightT);
              gl_FragColor = vec4(uColor, uOpacity * edgeFade * verticalFade);
            }
          `,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );

      // 6 large symmetrically spaced Lobby painting bays (3 left, 3 right; bays 9 & 7 hold Party & National flags)
      const litBaySequence = [11, 5, 13, 3, 15, 1];
      const litBaySlotMap = new Map<number, number>();
      litBaySequence.forEach((bayIdx, seqIdx) => {
        litBaySlotMap.set(bayIdx, seqIdx);
      });

      for (let i = 0; i < wallPanels; i++) {
        const a = (i / wallPanels) * Math.PI * 2;
        const wg = new THREE.Group();
        wg.position.set(Math.sin(a) * rotundaRadius, 0, Math.cos(a) * rotundaRadius);
        wg.rotation.y = a + Math.PI;

        const isLeftWingBay = i === 10;
        const isRightWingBay = i === 6;
        const isGuestbookWingBay = i === 12;
        const isCenterPortalBay = i === 8;

        if (isLeftWingBay) {
          sideWingGroups.push({
            group: wg,
            bays: Math.max(3, Math.ceil(leftWingItems.length / 2)),
          });
          buildOpenGalleryWing(wg, {
            title: settings.leftHallTitle,
            kicker: 'CÁNH TRÁI · TRIỂN LÃM MỸ THUẬT',
            target: 'paintings',
            items: leftWingItems,
          });
        } else if (isRightWingBay) {
          sideWingGroups.push({
            group: wg,
            bays: Math.max(3, Math.ceil(rightWingItems.length / 2)),
          });
          buildOpenGalleryWing(wg, {
            title: settings.rightHallTitle,
            kicker: 'CÁNH PHẢI · DI SẢN TRUYỀN HÌNH',
            target: 'exhibits',
            items: rightWingItems,
          });
        } else if (isGuestbookWingBay) {
          sideWingGroups.push({
            group: wg,
            bays: Math.max(3, Math.ceil(guestbookWingItems.length / 2)),
          });
          buildOpenGalleryWing(wg, {
            title: guestbookWingTitle,
            kicker: 'GÓC KỶ NIỆM · CHỤP ẢNH & LƯU BÚT',
            target: 'guestbook',
            items: guestbookWingItems,
          });
        } else {
          const upper = new THREE.Mesh(rotundaUpperGeo, lobbyStageWallMat);
          upper.position.y = 5.82;
          upper.receiveShadow = true;
          wg.add(upper);

          const lower = new THREE.Mesh(rotundaLowerGeo, darkMarbleMat);
          lower.position.y = 0.725;
          lower.receiveShadow = true;
          wg.add(lower);

          const dadoRail = new THREE.Mesh(rotundaCorniceGeo, goldMat);
          dadoRail.scale.y = 0.35;
          dadoRail.position.y = 1.48;
          dadoRail.castShadow = !isSoftwareGl;
          dadoRail.receiveShadow = true;
          wg.add(dadoRail);

          const baseEdgeTrim = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(panelWidth + 0.2, 0.034, 0.065)),
            goldMat
          );
          baseEdgeTrim.position.set(0, 0.017, 0.29);
          wg.add(baseEdgeTrim);

          if (!isCenterPortalBay) {
            const isPartyFlagBay = i === 9; // Viewer's LEFT of BẢO TÀNG SỐ HTV stage
            const isNationalFlagBay = i === 7; // Viewer's RIGHT of BẢO TÀNG SỐ HTV stage
            const isFlagBay = isPartyFlagBay || isNationalFlagBay;
            const isPaintingBay = litBaySlotMap.has(i) && lobbyHistoryList.length > 0;

            if (isFlagBay || isPaintingBay) {
              // Warm golden uplights behind crimson flags for crisp contrast; alternating crimson/amber for paintings
              const useRedWash = !isFlagBay && i % 2 === 0;
              const washPlane = new THREE.Mesh(
                lobbyPaintWashGeo,
                useRedWash ? redUplightMat : amberUplightMat
              );
              washPlane.position.set(0, 4.35, 0.245);
              washPlane.renderOrder = 2;
              wg.add(washPlane);

              const canBody = new THREE.Mesh(lobbyWallCanBodyGeo, darkSteelMat);
              canBody.position.set(0, 0.12, 0.56);
              wg.add(canBody);

              const canLens = new THREE.Mesh(
                lobbyWallCanLensGeo,
                registerDisposable(
                  new THREE.MeshBasicMaterial({
                    color: useRedWash ? 0xff462a : 0xffb340,
                  })
                )
              );
              canLens.rotation.x = -Math.PI / 2 + 0.22;
              canLens.position.set(0, 0.242, 0.55);
              wg.add(canLens);
            }

            if (isFlagBay) {
              // Ceremonial Party Flag (left) & National Flag (right) flanking the BẢO TÀNG SỐ HTV stage
              const flagGroup = new THREE.Group();
              flagGroup.position.set(0, 4.62, 0.34);

              const flagW = 3.96;
              const flagH = 2.64; // Official 3:2 ratio
              const flagKind = isPartyFlagBay ? 'party' : 'national';

              const flagTex = registerDisposable(createCeremonialFlagTexture(flagKind));
              flagTex.anisotropy = maxAniso;

              // Subtle gilded mounting backing plate slightly behind the silk flag
              const flagBackGlow = new THREE.Mesh(
                registerDisposable(new THREE.PlaneGeometry(flagW + 0.34, flagH + 0.34)),
                warmGlowMat
              );
              flagBackGlow.position.set(0, 0, -0.04);
              flagGroup.add(flagBackGlow);

              const flagMesh = new THREE.Mesh(
                registerDisposable(new THREE.PlaneGeometry(flagW, flagH, 20, 4)),
                registerDisposable(
                  new THREE.MeshStandardMaterial({
                    map: flagTex,
                    roughness: 0.56,
                    metalness: 0.08,
                    emissive: 0x3b0806,
                    emissiveIntensity: 0.22,
                  })
                )
              );
              // Gentle sculptural silk wave displacement for realistic hanging presence
              const fPos = flagMesh.geometry.attributes.position;
              for (let vi = 0; vi < fPos.count; vi++) {
                const vx = fPos.getX(vi);
                const vy = fPos.getY(vi);
                const topPin = 1 - (vy + flagH / 2) / flagH; // 0 at top bar -> 1 at bottom edge
                const waveZ = Math.sin((vx / flagW) * Math.PI * 5) * 0.032 * (0.25 + 0.75 * topPin);
                fPos.setZ(vi, waveZ);
              }
              flagMesh.geometry.computeVertexNormals();
              flagMesh.castShadow = !isSoftwareGl;
              flagMesh.receiveShadow = true;
              flagGroup.add(flagMesh);

              // Gilded brass ceremonial horizontal hanging rod with lotus/orb finials
              const rodBar = new THREE.Mesh(
                registerDisposable(new THREE.CylinderGeometry(0.042, 0.042, flagW + 0.42, 16)),
                goldMat
              );
              rodBar.rotation.z = Math.PI / 2;
              rodBar.position.set(0, flagH / 2 + 0.055, 0.03);
              flagGroup.add(rodBar);

              for (const endX of [-(flagW / 2 + 0.24), flagW / 2 + 0.24]) {
                const finial = new THREE.Mesh(
                  registerDisposable(new THREE.SphereGeometry(0.085, 16, 12)),
                  goldMat
                );
                finial.position.set(endX, flagH / 2 + 0.055, 0.03);
                flagGroup.add(finial);
              }

              // Brass wall suspension brackets above the rod
              for (const bx of [-flagW * 0.34, flagW * 0.34]) {
                const bracket = new THREE.Mesh(
                  registerDisposable(new THREE.CylinderGeometry(0.018, 0.018, 0.44, 8)),
                  goldMat
                );
                bracket.position.set(bx, flagH / 2 + 0.27, 0.01);
                flagGroup.add(bracket);
              }

              // Engraved ceremonial brass plaque beneath each flag
              const fPlaqueTex = registerDisposable(
                createItemPlaqueTexture(
                  isPartyFlagBay ? 'CỜ ĐẢNG CỘNG SẢN VIỆT NAM' : 'CỜ TỔ QUỐC VIỆT NAM',
                  isPartyFlagBay
                    ? 'Đảng Cộng sản Việt Nam quang vinh'
                    : 'Nước Cộng hòa Xã hội Chủ nghĩa Việt Nam',
                  canvasRedrawTasks
                )
              );
              fPlaqueTex.anisotropy = maxAniso;
              const fPlaque = new THREE.Mesh(
                lobbyPaintPlaqueGeo,
                registerDisposable(
                  new THREE.MeshStandardMaterial({
                    map: fPlaqueTex,
                    emissive: 0xffe6b0,
                    emissiveMap: fPlaqueTex,
                    emissiveIntensity: 0.62,
                    metalness: 0.14,
                    roughness: 0.36,
                  })
                )
              );
              fPlaque.position.set(0, -flagH / 2 - 0.38, -0.02);
              flagGroup.add(fPlaque);

              // Overhead spotlight aimed cleanly onto the ceremonial flag
              const spotFrom = new THREE.Vector3(0, 7.68, 1.38);
              const spotTo = new THREE.Vector3(0, 4.62, 0.38);
              const sFixture = new THREE.Group();
              sFixture.position.copy(spotFrom);
              sFixture.lookAt(spotTo);
              const sCan = new THREE.Mesh(lobbyWallSpotCanGeo, darkSteelMat);
              sCan.rotation.x = Math.PI / 2;
              sFixture.add(sCan);
              const sLens = new THREE.Mesh(lobbyWallSpotLensGeo, sconceBulbMat);
              sLens.position.z = 0.102;
              sFixture.add(sLens);
              wg.add(sFixture);

              const beamDist = spotFrom.distanceTo(spotTo);
              const sBeam = new THREE.Mesh(lobbyWallSpotBeamGeo, lobbyWallSpotBeamMat);
              sBeam.scale.set(1.12, beamDist, 1.12);
              const sDir = spotTo.clone().sub(spotFrom).normalize();
              sBeam.position.copy(spotFrom).addScaledVector(sDir, beamDist * 0.5);
              sBeam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), sDir);
              sBeam.renderOrder = 3;
              wg.add(sBeam);

              wg.add(flagGroup);
            } else if (litBaySlotMap.has(i) && lobbyHistoryList.length > 0) {
              const seqIdx = litBaySlotMap.get(i) ?? 0;
              const paintIdx = seqIdx % lobbyHistoryList.length;
              const histPainting = lobbyHistoryList[paintIdx];

              const pFrameGroup = new THREE.Group();
              pFrameGroup.position.set(0, 4.68, 0.28);

              // Warm light wash illuminating the framed canvas from top & wall uplight
              const pHalo = new THREE.Mesh(lobbyPaintHaloGeo, warmGlowMat);
              pHalo.position.set(0, 0.06, 0.025);
              pFrameGroup.add(pHalo);

              const outerWood = new THREE.Mesh(lobbyPaintOuterGeo, walnutMat);
              pFrameGroup.add(outerWood);

              const goldBevel = new THREE.Mesh(lobbyPaintGoldGeo, goldMat);
              pFrameGroup.add(goldBevel);

              const innerMat = new THREE.Mesh(lobbyPaintMatGeo, creamMarbleMat);
              pFrameGroup.add(innerMat);

              const pPlaceholder = registerDisposable(
                createArtworkPlaceholderTexture(histPainting.title, canvasRedrawTasks)
              );
              const pArtMat = registerDisposable(
                new THREE.MeshStandardMaterial({
                  map: pPlaceholder,
                  roughness: 0.36,
                  metalness: 0.04,
                  emissive: 0x3b2a14,
                  emissiveIntensity: 0.22,
                })
              );
              const pArtPlane = new THREE.Mesh(lobbyPaintArtGeo, pArtMat);
              pArtPlane.position.z = 0.082;
              pFrameGroup.add(pArtPlane);

              applyCachedTexture(histPainting.imageUrl, (loadedTex) => {
                pArtMat.map = loadedTex;
                pArtMat.emissiveMap = loadedTex;
                pArtMat.emissive.setHex(0xffe6b8);
                pArtMat.emissiveIntensity = 0.24;
                pArtMat.needsUpdate = true;
              });

              // Brass picture-light sconce hood right above the large frame
              const lightBar = new THREE.Mesh(lobbyPaintLightBarGeo, goldMat);
              lightBar.position.set(0, 2.08, 0.22);
              pFrameGroup.add(lightBar);

              const lightStrip = new THREE.Mesh(lobbyPaintLightStripGeo, sconceBulbMat);
              lightStrip.position.set(0, 2.02, 0.3);
              pFrameGroup.add(lightStrip);

              // Engraved museum plaque beneath large frame
              const histMeta = [histPainting.artist, histPainting.year].filter(Boolean).join(' · ');
              const pPlaqueTex = registerDisposable(
                createItemPlaqueTexture(
                  histPainting.title,
                  histMeta || 'Lịch sử Truyền hình HTV',
                  canvasRedrawTasks,
                  { fontSize: histPainting.titleFontSize, color: histPainting.titleColor },
                  { fontSize: histPainting.metaFontSize, color: histPainting.metaColor }
                )
              );
              pPlaqueTex.anisotropy = maxAniso;
              const pPlaque = new THREE.Mesh(
                lobbyLargePaintPlaqueGeo,
                registerDisposable(
                  new THREE.MeshStandardMaterial({
                    map: pPlaqueTex,
                    emissive: 0xffe6b0,
                    emissiveMap: pPlaqueTex,
                    emissiveIntensity: 0.65,
                    metalness: 0.14,
                    roughness: 0.36,
                  })
                )
              );
              pPlaque.position.set(0, -2.28, 0.04);
              pFrameGroup.add(pPlaque);

              // Overhead wall spotlight aimed cleanly at the large painting
              const spotFrom = new THREE.Vector3(0, 8.2, 1.55);
              const spotTo = new THREE.Vector3(0, 4.68, 0.36);
              const sFixture = new THREE.Group();
              sFixture.position.copy(spotFrom);
              sFixture.lookAt(spotTo);
              const sCan = new THREE.Mesh(lobbyWallSpotCanGeo, darkSteelMat);
              sCan.rotation.x = Math.PI / 2;
              sFixture.add(sCan);
              const sLens = new THREE.Mesh(lobbyWallSpotLensGeo, sconceBulbMat);
              sLens.position.z = 0.102;
              sFixture.add(sLens);
              wg.add(sFixture);

              const beamDist = spotFrom.distanceTo(spotTo);
              const sBeam = new THREE.Mesh(lobbyWallSpotBeamGeo, lobbyWallSpotBeamMat);
              sBeam.scale.set(1.48, beamDist, 1.48);
              const sDir = spotTo.clone().sub(spotFrom).normalize();
              sBeam.position.copy(spotFrom).addScaledVector(sDir, beamDist * 0.5);
              sBeam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), sDir);
              sBeam.renderOrder = 3;
              wg.add(sBeam);

              // Clickable Layer 1 hitbox for walking up to inspect the painting
              const pHitbox = new THREE.Mesh(
                lobbyPaintHitGeo,
                registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
              );
              pHitbox.position.set(0, -0.22, 0.15);
              pHitbox.layers.set(1);
              pFrameGroup.add(pHitbox);

              wg.add(pFrameGroup);
              wg.updateMatrixWorld(true);
              const paintCamPos = new THREE.Vector3(0, 3.25, 7.6).applyMatrix4(wg.matrixWorld);
              const paintLookAt = new THREE.Vector3(0, 4.45, 0.28).applyMatrix4(wg.matrixWorld);
              const lobbyAspect = Math.max(0.48, width / Math.max(1, height));
              const lobbyHalfVertTan = Math.tan(THREE.MathUtils.degToRad(52 / 2));
              const lobbyDistVert = 2.35 / lobbyHalfVertTan;
              const lobbyDistHoriz = 2.85 / (lobbyAspect * lobbyHalfVertTan);
              const lobbyTourDist = THREE.MathUtils.clamp(
                Math.max(lobbyDistVert, lobbyDistHoriz),
                4.6,
                7.4
              );
              const tourPaintCamPos = new THREE.Vector3(0, 4.42, 0.362 + lobbyTourDist).applyMatrix4(
                wg.matrixWorld
              );
              const tourPaintLookAt = new THREE.Vector3(0, 4.48, 0.362).applyMatrix4(wg.matrixWorld);

              if (seqIdx < lobbyHistoryList.length || !lobbyPaintingPoses[paintIdx]) {
                lobbyPaintingPoses[paintIdx] = {
                  camPos: paintCamPos.clone(),
                  lookAt: paintLookAt.clone(),
                  tourCamPos: tourPaintCamPos,
                  tourLookAt: tourPaintLookAt,
                };
              }

              clickTargets.set(pHitbox, {
                lobbyHistoryIndex: paintIdx,
                label: histPainting.title,
                sublabel: 'Lịch sử Truyền hình · Nhấn để đi lại xem tranh',
                focusCamPos: paintCamPos,
                focusLookAt: paintLookAt,
              });
            }
          } else {
            // === MONUMENTAL GALA STAGE BACKDROP, TRUSS LIGHTING BRIDGE & RED-DRAPED HONOR PODIUM ===
            const stageZ = 0.88;
            const backdropW = 9.0;
            const backdropH = 5.55;
            const backdropCenterY = 3.92;

            // 1. Metallic Lattice Truss Towers & Overhead Lighting Gantry
            const trussPostGeo = registerDisposable(new THREE.CylinderGeometry(0.036, 0.036, 7.6, 8));
            const trussBraceGeo = registerDisposable(new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6));
            for (const tx of [-4.72, 4.72]) {
              for (const cx of [-0.22, 0.22]) {
                for (const cz of [-0.22, 0.22]) {
                  const chord = new THREE.Mesh(trussPostGeo, darkSteelMat);
                  chord.position.set(tx + cx, 3.8, stageZ + 0.18 + cz);
                  wg.add(chord);
                }
              }
              for (let rungY = 0.65; rungY <= 7.0; rungY += 0.85) {
                const rung = new THREE.Mesh(
                  registerDisposable(new THREE.BoxGeometry(0.46, 0.036, 0.46)),
                  goldMat
                );
                rung.position.set(tx, rungY, stageZ + 0.18);
                wg.add(rung);

                const diag = new THREE.Mesh(trussBraceGeo, darkSteelMat);
                diag.position.set(tx, rungY + 0.4, stageZ + 0.4);
                diag.rotation.z = rungY % 1.7 < 0.9 ? 0.62 : -0.62;
                wg.add(diag);
              }
            }

            // Overhead Horizontal Truss Bridge
            const topTrussSpan = 10.2;
            const topChordGeo = registerDisposable(new THREE.BoxGeometry(topTrussSpan, 0.075, 0.075));
            for (const ty of [6.96, 7.46]) {
              for (const tz of [stageZ - 0.04, stageZ + 0.42]) {
                const bar = new THREE.Mesh(topChordGeo, darkSteelMat);
                bar.position.set(0, ty, tz);
                wg.add(bar);
              }
            }
            for (let bx = -4.8; bx <= 4.8; bx += 0.8) {
              const vStrut = new THREE.Mesh(
                registerDisposable(new THREE.BoxGeometry(0.045, 0.54, 0.48)),
                darkSteelMat
              );
              vStrut.position.set(bx, 7.21, stageZ + 0.19);
              wg.add(vStrut);
            }

            // 2. Towering Crimson & Gilded-Gold Stage Backdrop Panel
            const backdropFrame = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(backdropW + 0.28, backdropH + 0.28, 0.16)),
              goldMat
            );
            backdropFrame.position.set(0, backdropCenterY, stageZ - 0.08);
            backdropFrame.castShadow = !isSoftwareGl;
            backdropFrame.receiveShadow = true;
            wg.add(backdropFrame);

            const stageBackdropTex = registerDisposable(
              createStageBackdropTexture(
                settings.siteTitle || 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH',
                settings.lobbyPlaqueTitle || 'BẢO TÀNG SỐ HTV',
                canvasRedrawTasks
              )
            );
            stageBackdropTex.anisotropy = maxAniso;
            const stageBackdropPanel = new THREE.Mesh(
              registerDisposable(new THREE.PlaneGeometry(backdropW, backdropH)),
              registerDisposable(
                new THREE.MeshStandardMaterial({
                  map: stageBackdropTex,
                  roughness: 0.45,
                  metalness: 0.14,
                })
              )
            );
            stageBackdropPanel.position.set(0, backdropCenterY, stageZ + 0.015);
            wg.add(stageBackdropPanel);

            // 3. Sculpted HTV Crest / Uploaded Logo Mounted High on the Crimson-Gold Backdrop
            const htvCrestY = 5.56;
            const htvCrestZ = stageZ + 0.11;
            const defaultLogoAspect = 1024 / 420;
            const defaultLogoH = 0.94;
            const defaultLogoW = defaultLogoH * defaultLogoAspect;

            const goldFriezeTex = registerDisposable(createBrushedGoldFriezeTexture());
            goldFriezeTex.anisotropy = maxAniso;
            const goldFriezeMat = registerDisposable(
              new THREE.MeshPhysicalMaterial({
                map: goldFriezeTex,
                metalness: 0.78,
                roughness: 0.24,
                clearcoat: 0.55,
                clearcoatRoughness: 0.16,
              })
            );
            const goldLogoPlate = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(defaultLogoW + 0.44, defaultLogoH + 0.26, 0.05)),
              goldFriezeMat
            );
            goldLogoPlate.position.set(0, htvCrestY, htvCrestZ - 0.045);
            goldLogoPlate.castShadow = !isSoftwareGl;
            goldLogoPlate.receiveShadow = true;
            wg.add(goldLogoPlate);

            const htvLogoTex = registerDisposable(
              createHtvLogoTexture(settings.siteTitle || 'ĐÀI TRUYỀN HÌNH TP. HỒ CHÍ MINH', canvasRedrawTasks)
            );
            htvLogoTex.anisotropy = maxAniso;
            const htvLogoMat = registerDisposable(
              new THREE.MeshBasicMaterial({
                map: htvLogoTex,
                transparent: true,
                alphaTest: 0.04,
                toneMapped: false,
              })
            );
            const htvLogoBoard = new THREE.Mesh(
              registerDisposable(new THREE.PlaneGeometry(defaultLogoW, defaultLogoH)),
              htvLogoMat
            );
            htvLogoBoard.position.set(0, htvCrestY, htvCrestZ);
            wg.add(htvLogoBoard);

            if (settings.logoUrl && settings.logoUrl.trim()) {
              const resolvedLogo = resolveDriveMediaUrl(settings.logoUrl, 'image');
              const logoImg = new Image();
              logoImg.crossOrigin = 'anonymous';
              logoImg.onload = () => {
                if (disposed) return;
                const rawW = logoImg.naturalWidth || logoImg.width || 1;
                const rawH = logoImg.naturalHeight || logoImg.height || 1;
                let finalTex: THREE.Texture | null = null;
                let finalAspect = rawW / Math.max(1, rawH);

                try {
                  const maxSide = 1024;
                  const scale = Math.min(1, maxSide / Math.max(rawW, rawH));
                  const cw = Math.max(1, Math.round(rawW * scale));
                  const ch = Math.max(1, Math.round(rawH * scale));
                  const offscreen = document.createElement('canvas');
                  offscreen.width = cw;
                  offscreen.height = ch;
                  const octx = offscreen.getContext('2d');
                  if (octx) {
                    octx.drawImage(logoImg, 0, 0, cw, ch);
                    const imgData = octx.getImageData(0, 0, cw, ch);
                    const px = imgData.data;

                    let hasNativeAlpha = false;
                    for (let idxA = 3; idxA < px.length; idxA += 4) {
                      if (px[idxA] < 245) {
                        hasNativeAlpha = true;
                        break;
                      }
                    }

                    if (!hasNativeAlpha) {
                      const isWhiteLike = (idxPx: number) =>
                        px[idxPx] >= 232 && px[idxPx + 1] >= 232 && px[idxPx + 2] >= 232;
                      const visited = new Uint8Array(cw * ch);
                      const queue = new Int32Array(cw * ch);
                      let qHead = 0;
                      let qTail = 0;

                      const enqueueIfWhite = (x: number, y: number) => {
                        const p = y * cw + x;
                        if (visited[p]) return;
                        if (isWhiteLike(p * 4)) {
                          visited[p] = 1;
                          queue[qTail++] = p;
                        }
                      };

                      for (let x = 0; x < cw; x++) {
                        enqueueIfWhite(x, 0);
                        enqueueIfWhite(x, ch - 1);
                      }
                      for (let y = 0; y < ch; y++) {
                        enqueueIfWhite(0, y);
                        enqueueIfWhite(cw - 1, y);
                      }

                      while (qHead < qTail) {
                        const p = queue[qHead++];
                        px[p * 4 + 3] = 0;
                        const x = p % cw;
                        const y = (p / cw) | 0;
                        if (x > 0) enqueueIfWhite(x - 1, y);
                        if (x + 1 < cw) enqueueIfWhite(x + 1, y);
                        if (y > 0) enqueueIfWhite(x, y - 1);
                        if (y + 1 < ch) enqueueIfWhite(x, y + 1);
                      }
                    }

                    let minX = cw;
                    let minY = ch;
                    let maxX = -1;
                    let maxY = -1;
                    for (let y = 0; y < ch; y++) {
                      for (let x = 0; x < cw; x++) {
                        const aVal = px[(y * cw + x) * 4 + 3];
                        if (aVal > 12) {
                          if (x < minX) minX = x;
                          if (y < minY) minY = y;
                          if (x > maxX) maxX = x;
                          if (y > maxY) maxY = y;
                        }
                      }
                    }

                    octx.putImageData(imgData, 0, 0);
                    if (maxX >= minX && maxY >= minY) {
                      const cropW = maxX - minX + 1;
                      const cropH = maxY - minY + 1;
                      const trimmed = document.createElement('canvas');
                      trimmed.width = cropW;
                      trimmed.height = cropH;
                      const tctx = trimmed.getContext('2d');
                      if (tctx) {
                        tctx.drawImage(offscreen, minX, minY, cropW, cropH, 0, 0, cropW, cropH);
                        finalAspect = cropW / Math.max(1, cropH);
                        finalTex = new THREE.CanvasTexture(trimmed);
                      }
                    }
                    if (!finalTex) {
                      finalTex = new THREE.CanvasTexture(offscreen);
                    }
                  }
                } catch {
                  finalTex = new THREE.Texture(logoImg);
                }

                if (!finalTex) return;
                finalTex.colorSpace = THREE.SRGBColorSpace;
                finalTex.anisotropy = maxAniso;
                finalTex.needsUpdate = true;
                disposables.push(finalTex);

                const maxLogoW = 2.7;
                const maxLogoH = 1.15;
                let fitH = maxLogoH;
                let fitW = fitH * finalAspect;
                if (fitW > maxLogoW) {
                  fitW = maxLogoW;
                  fitH = fitW / Math.max(0.1, finalAspect);
                }

                htvLogoBoard.geometry = registerDisposable(new THREE.PlaneGeometry(fitW, fitH));
                goldLogoPlate.geometry = registerDisposable(
                  new THREE.BoxGeometry(fitW + 0.44, fitH + 0.26, 0.05)
                );
                htvLogoMat.map = finalTex;
                htvLogoMat.needsUpdate = true;
                requestRender();
              };
              logoImg.src = resolvedLogo;
            }

            // 4. Overhead Truss Stage Spotlights + Diagonal Volumetric Beams sweeping forward
            const parBodyGeo = registerDisposable(new THREE.CylinderGeometry(0.11, 0.14, 0.28, 12));
            const parLensGeo = registerDisposable(new THREE.CircleGeometry(0.105, 12));
            const parAmberMat = registerDisposable(new THREE.MeshBasicMaterial({ color: 0xffaa38 }));
            const parWarmMat = registerDisposable(new THREE.MeshBasicMaterial({ color: 0xfff0c4 }));
            const stageBeamGeo = registerDisposable(new THREE.CylinderGeometry(0.14, 1.35, 1, 20, 1, true));

            for (let sIdx = 0; sIdx < 9; sIdx++) {
              const sx = -4.0 + sIdx * 1.0;
              const isAmber = sIdx % 2 === 0;
              const parGrp = new THREE.Group();
              parGrp.position.set(sx, 6.86, stageZ + 0.42);
              parGrp.rotation.x = 0.62;

              const parCan = new THREE.Mesh(parBodyGeo, darkSteelMat);
              parCan.rotation.x = Math.PI / 2;
              parGrp.add(parCan);

              const parLens = new THREE.Mesh(parLensGeo, isAmber ? parAmberMat : parWarmMat);
              parLens.position.z = 0.145;
              parGrp.add(parLens);
              wg.add(parGrp);

              if (sIdx === 1 || sIdx === 3 || sIdx === 5 || sIdx === 7) {
                const beamFrom = new THREE.Vector3(sx, 6.76, stageZ + 0.54);
                const beamTo = new THREE.Vector3(sx * 0.55, 0.4, stageZ + 7.2);
                const bDist = beamFrom.distanceTo(beamTo);
                const beam = new THREE.Mesh(stageBeamGeo, beamShaderMat);
                beam.scale.set(1, bDist, 1);
                const bDir = beamTo.clone().sub(beamFrom).normalize();
                beam.position.copy(beamFrom).addScaledVector(bDir, bDist * 0.5);
                beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), bDir);
                beam.renderOrder = 3;
                wg.add(beam);
              }
            }

            // 5. Two-Step Crimson Velvet Stage Platform & Draped Honor Console
            const stageStep1 = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(8.8, 0.22, 2.55)),
              crimsonClothMat
            );
            stageStep1.position.set(0, 0.11, stageZ + 0.95);
            stageStep1.receiveShadow = true;
            wg.add(stageStep1);

            const stageStep1Trim = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(8.84, 0.035, 2.59)),
              goldMat
            );
            stageStep1Trim.position.set(0, 0.22, stageZ + 0.95);
            wg.add(stageStep1Trim);

            const stageStep2 = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(7.9, 0.22, 1.95)),
              crimsonClothMat
            );
            stageStep2.position.set(0, 0.33, stageZ + 0.72);
            stageStep2.receiveShadow = true;
            wg.add(stageStep2);

            const stageStep2Trim = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(7.94, 0.035, 1.99)),
              goldMat
            );
            stageStep2Trim.position.set(0, 0.44, stageZ + 0.72);
            wg.add(stageStep2Trim);

            // Long Crimson Velvet Draped Honor Table in front of the Backdrop
            const stageDesk = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(5.9, 0.84, 0.82)),
              crimsonClothMat
            );
            stageDesk.position.set(0, 0.86, stageZ + 0.86);
            stageDesk.castShadow = !isSoftwareGl;
            stageDesk.receiveShadow = true;
            wg.add(stageDesk);

            const stageDeskTop = new THREE.Mesh(
              registerDisposable(new THREE.BoxGeometry(6.02, 0.045, 0.9)),
              goldMat
            );
            stageDeskTop.position.set(0, 1.29, stageZ + 0.86);
            wg.add(stageDeskTop);

            // Engraved front brass honor plaque on the crimson-draped table
            const stageTablePlaqueTex = registerDisposable(
              createItemPlaqueTexture(
                settings.lobbyPlaqueTitle || 'BẢO TÀNG DI SẢN HTV',
                'SÂN KHẤU TRUNG TÂM · ĐÀI TRUYỀN HÌNH TP.HCM',
                canvasRedrawTasks
              )
            );
            stageTablePlaqueTex.anisotropy = maxAniso;
            const stageTablePlaque = new THREE.Mesh(
              registerDisposable(new THREE.PlaneGeometry(2.3, 0.44)),
              registerDisposable(
                new THREE.MeshStandardMaterial({
                  map: stageTablePlaqueTex,
                  emissive: 0xffe6b0,
                  emissiveMap: stageTablePlaqueTex,
                  emissiveIntensity: 0.65,
                  metalness: 0.16,
                  roughness: 0.34,
                })
              )
            );
            stageTablePlaque.position.set(0, 0.86, stageZ + 1.28);
            wg.add(stageTablePlaque);

            // Tabletop gold floral lamps along the honor table
            for (const lx of [-2.2, -1.1, 0, 1.1, 2.2]) {
              const cup = new THREE.Mesh(
                registerDisposable(new THREE.CylinderGeometry(0.11, 0.07, 0.14, 12)),
                goldMat
              );
              cup.position.set(lx, 1.38, stageZ + 0.86);
              wg.add(cup);

              const bloom = new THREE.Mesh(
                registerDisposable(new THREE.SphereGeometry(0.14, 10, 10)),
                registerDisposable(new THREE.MeshStandardMaterial({ color: 0xffe28a, emissive: 0xff9a28, emissiveIntensity: 0.65, roughness: 0.45 }))
              );
              bloom.scale.set(1.2, 0.75, 1.2);
              bloom.position.set(lx, 1.48, stageZ + 0.86);
              wg.add(bloom);
            }

            // Two Lush Potted Gold-Urn Plants flanking the Stage Platform corners
            const leafMat = registerDisposable(
              new THREE.MeshStandardMaterial({ color: 0x2f6a2e, roughness: 0.65, metalness: 0.05 })
            );
            for (const px of [-3.95, 3.95]) {
              const pot = new THREE.Mesh(
                registerDisposable(new THREE.CylinderGeometry(0.28, 0.2, 0.44, 14)),
                goldMat
              );
              pot.position.set(px, 0.45, stageZ + 1.65);
              wg.add(pot);

              for (let frond = 0; frond < 5; frond++) {
                const fAngle = (frond / 5) * Math.PI * 2;
                const foliage = new THREE.Mesh(
                  registerDisposable(new THREE.ConeGeometry(0.26, 0.72, 7)),
                  leafMat
                );
                foliage.position.set(
                  px + Math.cos(fAngle) * 0.16,
                  0.88 + (frond % 2) * 0.14,
                  stageZ + 1.65 + Math.sin(fAngle) * 0.16
                );
                foliage.rotation.z = -Math.cos(fAngle) * 0.35;
                foliage.rotation.x = Math.sin(fAngle) * 0.35;
                wg.add(foliage);
              }
            }
          }
        }

        const topCornice = new THREE.Mesh(rotundaCorniceGeo, goldMat);
        topCornice.position.y = 10.15;
        wg.add(topCornice);

        // Sleek dark obsidian & gold column at each rotunda corner so red/amber uplights pop
        const colBase = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.98, 0.48, 0.98)),
          goldMat
        );
        colBase.position.set(panelWidth / 2, 0.24, 0.44);
        colBase.castShadow = !isSoftwareGl;
        colBase.receiveShadow = true;
        wg.add(colBase);

        const shaft = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.32, 0.38, 8.95, 16)),
          darkMarbleMat
        );
        shaft.position.set(panelWidth / 2, 4.95, 0.44);
        shaft.castShadow = !isSoftwareGl;
        shaft.receiveShadow = true;
        wg.add(shaft);

        const cap = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.0, 0.42, 1.0)),
          goldMat
        );
        cap.position.set(panelWidth / 2, 9.64, 0.44);
        cap.castShadow = !isSoftwareGl;
        cap.receiveShadow = true;
        wg.add(cap);

        scene.add(wg);
      }

      // 3x-Tall Seamless 360° Wrapping RED LED Marquee Ticker Banner above the Top Cornice
      const isMarqueeEnabled = settings.lobbyLedMarqueeEnabled !== false;
      const marqueeTextVal =
        (settings.lobbyLedMarqueeText ?? '').trim() ||
        'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH · LƯU GIỮ DI SẢN PHÁT THANH & TRUYỀN HÌNH';
      const lobbyCeilingY = isMarqueeEnabled ? 11.78 : 10.22;

      if (isMarqueeEnabled) {
        const marqueeRadius = 18.08;
        const marqueeY = 10.94;
        const marqueeH = 1.5;

        // Solid dark crown drum behind the marquee so no gap appears above the top cornice
        const crownDrum = new THREE.Mesh(
          registerDisposable(
            new THREE.CylinderGeometry(18.6, 18.6, 1.72, 64, 1, true)
          ),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              color: 0x160d0b,
              roughness: 0.85,
              side: THREE.BackSide,
            })
          )
        );
        crownDrum.position.set(0, 10.98, 0);
        scene.add(crownDrum);

        const maxMarqueeTexW = isSoftwareGl
          ? 2048
          : Math.min(4096, renderer.capabilities.maxTextureSize || 2048);
        const marqueeResult = createLedMarqueeTexture(
          marqueeTextVal,
          settings.lobbyLedMarqueeFontFamily,
          settings.lobbyLedMarqueeFontSize,
          marqueeRadius,
          marqueeH,
          maxMarqueeTexW,
          canvasRedrawTasks,
          (nextRepeat) => {
            ledMarqueeScrollSpeed = 0.0055 * Math.max(1, nextRepeat);
          }
        );
        const marqueeTex = registerDisposable(marqueeResult.texture);
        marqueeTex.anisotropy = maxAniso;
        marqueeTex.offset.set(0, 0);
        ledMarqueeScrollSpeed = 0.0055 * Math.max(1, marqueeResult.repeatCount);
        ledMarqueeTexRef = marqueeTex;

        const marqueeBand = new THREE.Mesh(
          registerDisposable(
            new THREE.CylinderGeometry(marqueeRadius, marqueeRadius, marqueeH, 64, 1, true)
          ),
          registerDisposable(
            new THREE.MeshBasicMaterial({
              map: marqueeTex,
              side: THREE.BackSide,
              toneMapped: false,
            })
          )
        );
        marqueeBand.position.set(0, marqueeY, 0);
        scene.add(marqueeBand);

        for (const railY of [marqueeY + marqueeH / 2 + 0.04, marqueeY - marqueeH / 2 - 0.04]) {
          const marqueeRail = new THREE.Mesh(
            registerDisposable(new THREE.TorusGeometry(marqueeRadius - 0.02, 0.055, 8, 64)),
            goldMat
          );
          marqueeRail.rotation.x = Math.PI / 2;
          marqueeRail.position.set(0, railY, 0);
          scene.add(marqueeRail);
        }
      }

      // Grand Coffered Rotunda Ceiling + Illuminated Golden Skylight Oculus (original style)
      const ceiling = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(20.0, 64)),
        registerDisposable(new THREE.MeshStandardMaterial({ color: 0x241a13, roughness: 0.85 }))
      );
      ceiling.rotation.x = Math.PI / 2;
      ceiling.position.y = lobbyCeilingY;
      scene.add(ceiling);

      const skylightRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(5.2, 0.18, 12, 48)),
        goldMat
      );
      skylightRing.rotation.x = Math.PI / 2;
      skylightRing.position.set(0, lobbyCeilingY - 0.08, -1.4);
      scene.add(skylightRing);

      const skylightDome = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(5.1, 48)),
        registerDisposable(
          new THREE.MeshBasicMaterial({
            color: 0xfff0cc,
            transparent: true,
            opacity: 0.28,
          })
        )
      );
      skylightDome.rotation.x = Math.PI / 2;
      skylightDome.position.set(0, lobbyCeilingY - 0.04, -1.4);
      scene.add(skylightDome);

      // Suspension rod connecting chandelier smoothly to raised ceiling when marquee is active
      if (isMarqueeEnabled) {
        const rodLen = lobbyCeilingY - 8.9;
        const chandelierRod = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.035, 0.035, rodLen, 8)),
          goldMat
        );
        chandelierRod.position.set(0, 8.9 + rodLen / 2, -1.4);
        scene.add(chandelierRod);
      }

      // Central Grand Crystal Chandelier hanging gracefully high above the Large Vitrine
      const mainChandelier = buildChandelier(1.52);
      mainChandelier.position.set(0, 8.35, -1.4);
      scene.add(mainChandelier);

      // === GRAND RECTANGULAR GLASS VITRINE WITH 3 HERITAGE DEVICES + CLEAN GALA CARPET ===
      const vitrineZ = -1.4;
      const galaCarpetW = 13.2;
      const galaCarpetD = 10.6;

      // Clean Glowing Amber-Gold Bordered Red Gala Carpet centered under the Glass Vitrine
      const galaCarpetCanvas = createGalaStageCarpetCanvas(1024, 824);
      const galaCarpetTex = registerDisposable(new THREE.CanvasTexture(galaCarpetCanvas));
      galaCarpetTex.colorSpace = THREE.SRGBColorSpace;
      galaCarpetTex.anisotropy = maxAniso;
      const galaCarpetMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: galaCarpetTex,
          roughness: 0.78,
          metalness: 0.06,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      const galaCarpet = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(galaCarpetW, galaCarpetD)),
        galaCarpetMat
      );
      galaCarpet.rotation.x = -Math.PI / 2;
      galaCarpet.position.set(0, 0.014, vitrineZ);
      galaCarpet.receiveShadow = true;
      scene.add(galaCarpet);

      // Luminous LED Amber-Gold Perimeter Outline around the Expanded Red Gala Carpet
      const ledStripMat = registerDisposable(
        new THREE.MeshBasicMaterial({ color: 0xffb336 })
      );
      const ledGlowHaloMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          color: 0xff8a18,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      for (const sz of [-(galaCarpetD / 2 + 0.02), galaCarpetD / 2 + 0.02]) {
        const edgeBar = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(galaCarpetW + 0.08, 0.016, 0.055)),
          ledStripMat
        );
        edgeBar.position.set(0, 0.018, vitrineZ + sz);
        scene.add(edgeBar);

        const glowStrip = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(galaCarpetW + 0.5, 0.42)),
          ledGlowHaloMat
        );
        glowStrip.rotation.x = -Math.PI / 2;
        glowStrip.position.set(0, 0.012, vitrineZ + sz);
        scene.add(glowStrip);
      }
      for (const sx of [-(galaCarpetW / 2 + 0.02), galaCarpetW / 2 + 0.02]) {
        const edgeBar = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.055, 0.016, galaCarpetD + 0.08)),
          ledStripMat
        );
        edgeBar.position.set(sx, 0.018, vitrineZ);
        scene.add(edgeBar);

        const glowStrip = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(0.42, galaCarpetD + 0.4)),
          ledGlowHaloMat
        );
        glowStrip.rotation.x = -Math.PI / 2;
        glowStrip.position.set(sx, 0.012, vitrineZ);
        scene.add(glowStrip);
      }

      vitrineBulbMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x3b2c1a,
          emissive: 0xffd78a,
          emissiveIntensity: 0.34,
          roughness: 0.38,
          metalness: 0.1,
        })
      );

      const vitrineGroup = new THREE.Group();
      vitrineGroup.position.set(0, 0, vitrineZ);

      // Large classic dark marble, walnut & brass rectangular base plinth
      const plinthFloorTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.9, 0.08, 2.46)),
        darkMarbleMat
      );
      plinthFloorTrim.position.y = 0.04;
      plinthFloorTrim.castShadow = !isSoftwareGl;
      plinthFloorTrim.receiveShadow = true;
      vitrineGroup.add(plinthFloorTrim);

      const plinthStepGold = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.72, 0.04, 2.3)),
        goldMat
      );
      plinthStepGold.position.y = 0.1;
      plinthStepGold.castShadow = !isSoftwareGl;
      plinthStepGold.receiveShadow = true;
      vitrineGroup.add(plinthStepGold);

      const plinthBody = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.48, 0.74, 2.1)),
        darkMarbleMat
      );
      plinthBody.position.y = 0.49;
      plinthBody.castShadow = !isSoftwareGl;
      plinthBody.receiveShadow = true;
      vitrineGroup.add(plinthBody);

      // Classic walnut & brass recessed front/rear cabinet trim
      const plinthApron = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.16, 0.54, 2.12)),
        walnutMat
      );
      plinthApron.position.y = 0.49;
      plinthApron.castShadow = !isSoftwareGl;
      plinthApron.receiveShadow = true;
      vitrineGroup.add(plinthApron);

      const plinthUpperRim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.6, 0.06, 2.22)),
        goldMat
      );
      plinthUpperRim.position.y = 0.89;
      plinthUpperRim.castShadow = !isSoftwareGl;
      plinthUpperRim.receiveShadow = true;
      vitrineGroup.add(plinthUpperRim);

      // Deep royal velvet showcase interior floor deck
      const deckMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x261212,
          roughness: 0.9,
          metalness: 0.04,
        })
      );
      const vitrineDeck = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(6.3, 0.028, 1.92)),
        deckMat
      );
      vitrineDeck.position.y = 0.934;
      vitrineDeck.receiveShadow = true;
      vitrineGroup.add(vitrineDeck);

      // Refined engraved brass nameplate on front face of plinth
      const lobbyPlaqueTex = registerDisposable(
        createItemPlaqueTexture(
          settings.lobbyPlaqueTitle || 'BẢO TÀNG SỐ HTV',
          settings.lobbyPlaqueSubtitle || 'Hiện vật Tiêu biểu Đài Truyền hình TP.HCM',
          canvasRedrawTasks,
          settings.textStyles?.lobbyPlaqueTitle,
          settings.textStyles?.lobbyPlaqueSubtitle
        )
      );
      lobbyPlaqueTex.anisotropy = maxAniso;
      const lobbyPlaqueBacking = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.34, 0.56, 0.032)),
        goldMat
      );
      lobbyPlaqueBacking.position.set(0, 0.49, 1.076);
      vitrineGroup.add(lobbyPlaqueBacking);

      const lobbyPlaquePlate = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(2.25, 0.5)),
        registerDisposable(
          new THREE.MeshStandardMaterial({
            map: lobbyPlaqueTex,
            emissive: 0xffe6b0,
            emissiveMap: lobbyPlaqueTex,
            emissiveIntensity: 0.68,
            metalness: 0.16,
            roughness: 0.34,
          })
        )
      );
      lobbyPlaquePlate.position.set(0, 0.49, 1.094);
      vitrineGroup.add(lobbyPlaquePlate);

      // Large Rectangular Museum Glass Hood (6.30m x 1.92m x 1.82m)
      const vHalfW = 3.15;
      const vHalfD = 0.96;
      const vBottomY = 0.948;
      const vHeight = 1.82;
      const vTopY = vBottomY + vHeight;

      const mullionGeo = registerDisposable(new THREE.BoxGeometry(0.028, vHeight, 0.028));
      const finialGeo = registerDisposable(new THREE.ConeGeometry(0.024, 0.055, 4));
      const glassEdgeGeo = registerDisposable(new THREE.BoxGeometry(0.012, vHeight - 0.02, 0.012));
      const glassEdgeMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          color: 0xe2f4ff,
          transparent: true,
          opacity: 0.3,
          depthWrite: false,
        })
      );
      for (const [mx, mz] of [
        [-vHalfW, -vHalfD],
        [vHalfW, -vHalfD],
        [vHalfW, vHalfD],
        [-vHalfW, vHalfD],
      ]) {
        const mullion = new THREE.Mesh(mullionGeo, goldMat);
        mullion.position.set(mx, vBottomY + vHeight / 2, mz);
        mullion.castShadow = !isSoftwareGl;
        vitrineGroup.add(mullion);

        const edgeSheen = new THREE.Mesh(glassEdgeGeo, glassEdgeMat);
        edgeSheen.position.set(mx * 0.994, vBottomY + vHeight / 2, mz * 0.99);
        vitrineGroup.add(edgeSheen);

        const finial = new THREE.Mesh(finialGeo, goldMat);
        finial.rotation.y = Math.PI / 4;
        finial.position.set(mx, vTopY + 0.032, mz);
        vitrineGroup.add(finial);
      }

      // Slim top perimeter brass frame rails + interior micro-track downlights
      const topRailXGeo = registerDisposable(new THREE.BoxGeometry(vHalfW * 2 + 0.036, 0.03, 0.032));
      const topRailZGeo = registerDisposable(new THREE.BoxGeometry(0.032, 0.03, vHalfD * 2 + 0.036));
      for (const sign of [-1, 1]) {
        const rx = new THREE.Mesh(topRailXGeo, goldMat);
        rx.position.set(0, vTopY, sign * vHalfD);
        rx.castShadow = !isSoftwareGl;
        vitrineGroup.add(rx);

        const rz = new THREE.Mesh(topRailZGeo, goldMat);
        rz.position.set(sign * vHalfW, vTopY, 0);
        rz.castShadow = !isSoftwareGl;
        vitrineGroup.add(rz);
      }

      const innerLightBar = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(5.8, 0.018, 0.036)),
        vitrineBulbMat
      );
      innerLightBar.position.set(0, vTopY - 0.024, 0);
      vitrineGroup.add(innerLightBar);

      const microCanGeo = registerDisposable(new THREE.CylinderGeometry(0.038, 0.048, 0.075, 12));
      const microLensGeo = registerDisposable(new THREE.CircleGeometry(0.036, 12));
      for (const mx of [-2.02, 0, 2.02]) {
        const microCan = new THREE.Mesh(microCanGeo, darkMarbleMat);
        microCan.position.set(mx, vTopY - 0.045, 0);
        vitrineGroup.add(microCan);

        const microLens = new THREE.Mesh(microLensGeo, vitrineBulbMat);
        microLens.rotation.x = Math.PI / 2;
        microLens.position.set(mx, vTopY - 0.084, 0);
        vitrineGroup.add(microLens);
      }

      lobbyVitrineInnerPoint = new THREE.PointLight(0xffe4b8, 0.16, 4.2, 2.0);
      lobbyVitrineInnerPoint.position.set(0, vTopY - 0.16, vitrineZ);
      scene.add(lobbyVitrineInnerPoint);

      // Subtle lightly-frosted FrontSide museum glass (clearly registers as glass without obscuring GLB devices)
      const glassMat = registerDisposable(
        new THREE.MeshPhysicalMaterial({
          color: 0xeaf5fc,
          roughness: 0.065,
          metalness: 0.03,
          reflectivity: 0.3,
          ior: 1.22,
          clearcoat: 0.58,
          clearcoatRoughness: 0.055,
          envMapIntensity: 0.34,
          transparent: true,
          opacity: isSoftwareGl ? 0.095 : 0.08,
          depthWrite: false,
          side: THREE.FrontSide,
        })
      );
      vitrineGlassMatRef = glassMat;

      const frontBackGlassGeo = registerDisposable(new THREE.PlaneGeometry(vHalfW * 2 - 0.028, vHeight - 0.022));
      const leftRightGlassGeo = registerDisposable(new THREE.PlaneGeometry(vHalfD * 2 - 0.028, vHeight - 0.022));
      const glassMidY = vBottomY + vHeight / 2;

      const frontGlass = new THREE.Mesh(frontBackGlassGeo, glassMat);
      frontGlass.position.set(0, glassMidY, vHalfD);
      frontGlass.renderOrder = 4;
      vitrineGroup.add(frontGlass);

      const backGlass = new THREE.Mesh(frontBackGlassGeo, glassMat);
      backGlass.rotation.y = Math.PI;
      backGlass.position.set(0, glassMidY, -vHalfD);
      backGlass.renderOrder = 4;
      vitrineGroup.add(backGlass);

      const rightGlass = new THREE.Mesh(leftRightGlassGeo, glassMat);
      rightGlass.rotation.y = Math.PI / 2;
      rightGlass.position.set(vHalfW, glassMidY, 0);
      rightGlass.renderOrder = 4;
      vitrineGroup.add(rightGlass);

      const leftGlass = new THREE.Mesh(leftRightGlassGeo, glassMat);
      leftGlass.rotation.y = -Math.PI / 2;
      leftGlass.position.set(-vHalfW, glassMidY, 0);
      leftGlass.renderOrder = 4;
      vitrineGroup.add(leftGlass);

      const topGlass = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(vHalfW * 2 - 0.028, vHalfD * 2 - 0.028)),
        glassMat
      );
      topGlass.rotation.x = -Math.PI / 2;
      topGlass.position.y = vTopY + 0.008;
      topGlass.renderOrder = 4;
      vitrineGroup.add(topGlass);

      // Resolve up to 3 Lobby Vitrine slots: prioritize per-exhibit lobbyVitrineSlot (1=Left, 2=Center, 3=Right),
      // falling back to legacy settings.lobbyVitrineExhibitIds or auto-picking up to 3 featured .GLB exhibits.
      const publicExhibits = exhibits.filter((ex) => ex.visibility !== 'draft');
      const perExhibitAssigned = [1, 2, 3].map(
        (slotNum) => publicExhibits.find((ex) => ex.lobbyVitrineSlot === slotNum) || null
      );
      const hasPerExhibitVitrine = perExhibitAssigned.some((ex) => Boolean(ex));
      const configuredVitrineIds = settings.lobbyVitrineExhibitIds || [];
      const hasCustomVitrineConfig = configuredVitrineIds.some((id) => Boolean(id && id.trim()));
      const autoGlbPool = [...publicExhibits]
        .filter((ex) => Boolean(ex.glbUrl && ex.glbUrl.trim().length > 0))
        .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));

      type ResolvedVitrineSlot = {
        sx: number;
        yaw: number;
        exhibit: MuseumExhibit | null;
      };
      const vitrineSlotsToRender: ResolvedVitrineSlot[] = [];

      if (hasPerExhibitVitrine) {
        const defaultXs = [-2.02, 0, 2.02];
        const defaultYaws = [0.28, 0.08, -0.28];
        for (let i = 0; i < 3; i++) {
          vitrineSlotsToRender.push({
            sx: defaultXs[i],
            yaw: defaultYaws[i],
            exhibit: perExhibitAssigned[i],
          });
        }
      } else if (hasCustomVitrineConfig) {
        const defaultXs = [-2.02, 0, 2.02];
        const defaultYaws = [0.28, 0.08, -0.28];
        const usedIds = new Set<string>();
        for (let i = 0; i < 3; i++) {
          const cid = (configuredVitrineIds[i] || '').trim();
          if (cid && cid !== '__empty__' && exhibits.some((ex) => ex.id === cid)) {
            usedIds.add(cid);
          }
        }
        for (let i = 0; i < 3; i++) {
          const cid = (configuredVitrineIds[i] || '').trim();
          let chosen: MuseumExhibit | null = null;
          if (cid === '__empty__') {
            chosen = null;
          } else if (cid) {
            chosen = exhibits.find((ex) => ex.id === cid) || null;
          }
          if (!chosen && cid !== '__empty__') {
            const autoNext = autoGlbPool.find((ex) => !usedIds.has(ex.id)) || null;
            if (autoNext) {
              usedIds.add(autoNext.id);
              chosen = autoNext;
            }
          }
          vitrineSlotsToRender.push({
            sx: defaultXs[i],
            yaw: defaultYaws[i],
            exhibit: chosen,
          });
        }
      } else {
        const autoExhibits = autoGlbPool.slice(0, 3);
        const xs =
          autoExhibits.length === 1
            ? [0]
            : autoExhibits.length === 2
            ? [-1.32, 1.32]
            : [-2.02, 0, 2.02];
        const yaws =
          autoExhibits.length === 1
            ? [0.08]
            : autoExhibits.length === 2
            ? [0.22, -0.22]
            : [0.28, 0.08, -0.28];
        if (autoExhibits.length > 0) {
          autoExhibits.forEach((ex, i) => {
            vitrineSlotsToRender.push({ sx: xs[i], yaw: yaws[i], exhibit: ex });
          });
        } else {
          [-2.02, 0, 2.02].forEach((sx) => {
            vitrineSlotsToRender.push({ sx, yaw: 0, exhibit: null });
          });
        }
      }

      const slotXs = vitrineSlotsToRender.map((s) => s.sx);
      const riserBaseGeo = registerDisposable(new THREE.CylinderGeometry(0.62, 0.68, 0.06, 36));
      const riserGoldGeo = registerDisposable(new THREE.TorusGeometry(0.64, 0.018, 8, 36));

      const vitrineGlowMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          map: warmGlowTex,
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      vitrineGlowMatRef = vitrineGlowMat;
      const miniPlaqueFootGeo = registerDisposable(new THREE.BoxGeometry(0.58, 0.024, 0.14));
      const miniPlaqueBackingGeo = registerDisposable(new THREE.BoxGeometry(0.98, 0.25, 0.028));
      const miniPlaqueFaceGeo = registerDisposable(new THREE.PlaneGeometry(0.94, 0.22));

      vitrineSlotsToRender.forEach(({ sx, yaw, exhibit: slotExhibit }) => {
        const riser = new THREE.Mesh(riserBaseGeo, darkMarbleMat);
        riser.position.set(sx, 0.975, 0);
        riser.castShadow = !isSoftwareGl;
        riser.receiveShadow = true;
        vitrineGroup.add(riser);

        const riserTrim = new THREE.Mesh(riserGoldGeo, goldMat);
        riserTrim.rotation.x = Math.PI / 2;
        riserTrim.position.set(sx, 1.005, 0);
        vitrineGroup.add(riserTrim);

        const riserGlow = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(1.34, 1.34)),
          vitrineGlowMat
        );
        riserGlow.rotation.x = -Math.PI / 2;
        riserGlow.position.set(sx, 1.007, 0);
        vitrineGroup.add(riserGlow);

        if (!slotExhibit) return;

        const contactShadow = createPedestalContactShadow(1.16, 0.48);
        contactShadow.position.set(sx, 1.009, 0);
        vitrineGroup.add(contactShadow);

        const modelHolder = new THREE.Group();
        modelHolder.position.set(sx, 1.012, 0);
        modelHolder.rotation.y = yaw;
        vitrineGroup.add(modelHolder);

        const explicitVitrineScale = getExhibitVitrineScale(slotExhibit);
        const exhibitScale =
          explicitVitrineScale !== null
            ? explicitVitrineScale
            : Math.min(2.5, Math.max(0.3, Number(slotExhibit.modelScale) || 1));
        mountLobbyVitrineExhibit(slotExhibit, modelHolder, 1.32 * exhibitScale);

        const miniPlaqueTex = registerDisposable(
          createItemPlaqueTexture(
            slotExhibit.title,
            slotExhibit.accessionCode || slotExhibit.era,
            canvasRedrawTasks,
            slotExhibit.textStyles?.title,
            slotExhibit.textStyles?.accessionCode
          )
        );
        miniPlaqueTex.anisotropy = maxAniso;

        const plaqueFoot = new THREE.Mesh(miniPlaqueFootGeo, goldMat);
        plaqueFoot.position.set(sx, 0.96, 0.785);
        vitrineGroup.add(plaqueFoot);

        const plaqueStand = new THREE.Group();
        plaqueStand.position.set(sx, 1.062, 0.785);
        plaqueStand.rotation.x = -0.54;

        const plaqueBacking = new THREE.Mesh(miniPlaqueBackingGeo, goldMat);
        plaqueBacking.castShadow = !isSoftwareGl;
        plaqueStand.add(plaqueBacking);

        const miniPlaque = new THREE.Mesh(
          miniPlaqueFaceGeo,
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: miniPlaqueTex,
              emissive: 0xffe6b0,
              emissiveMap: miniPlaqueTex,
              emissiveIntensity: 0.68,
              metalness: 0.14,
              roughness: 0.34,
            })
          )
        );
        miniPlaque.position.set(0, 0, 0.016);
        plaqueStand.add(miniPlaque);
        vitrineGroup.add(plaqueStand);

        const slotHitbox = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.82, 1.95, 1.65)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        slotHitbox.position.set(sx, 1.85, 0);
        slotHitbox.layers.set(1);
        vitrineGroup.add(slotHitbox);

        clickTargets.set(slotHitbox, {
          exhibitItem: slotExhibit,
          label: slotExhibit.title,
          sublabel: 'Nhấn để mở thiết bị 3D xoay 360°',
        });
      });

      scene.add(vitrineGroup);

      // 4 Golden Stanchion Columns + Red Velvet Ropes surrounding all 4 sides of the Glass Vitrine
      addVelvetRopeLine(
        scene,
        [
          [-4.25, vitrineZ + 2.05],
          [4.25, vitrineZ + 2.05],
          [4.25, vitrineZ - 2.05],
          [-4.25, vitrineZ - 2.05],
        ],
        1.02,
        true,
        1.25
      );

      // === ARTISTIC MUSEUM TRACK LIGHTING RING & VOLUMETRIC GALLERY SPOTLIGHTS ===
      const trackRingGroup = new THREE.Group();
      trackRingGroup.position.set(0, 6.9, vitrineZ);

      const trackRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(4.15, 0.052, 10, 56)),
        darkMarbleMat
      );
      trackRing.rotation.x = Math.PI / 2;
      trackRingGroup.add(trackRing);

      const trackAccentRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(4.15, 0.02, 8, 56)),
        goldMat
      );
      trackAccentRing.rotation.x = Math.PI / 2;
      trackAccentRing.position.y = 0.045;
      trackRingGroup.add(trackAccentRing);

      const suspRodGeo = registerDisposable(new THREE.CylinderGeometry(0.018, 0.018, 3.3, 8));
      for (const a of [0.35, Math.PI - 0.35, Math.PI + 0.35, -0.35]) {
        const rod = new THREE.Mesh(suspRodGeo, goldMat);
        rod.position.set(Math.cos(a) * 4.15, 1.65, Math.sin(a) * 4.15);
        trackRingGroup.add(rod);
      }
      scene.add(trackRingGroup);

      const spotCanBodyGeo = registerDisposable(new THREE.CylinderGeometry(0.095, 0.125, 0.26, 16));
      const spotCanLensGeo = registerDisposable(new THREE.CircleGeometry(0.105, 16));
      const spotYokeGeo = registerDisposable(new THREE.BoxGeometry(0.24, 0.032, 0.032));
      const beamConeGeo = registerDisposable(new THREE.CylinderGeometry(0.12, 0.98, 1, 24, 1, true));

      const addMuseumArtSpot = (opts: {
        from: THREE.Vector3;
        to: THREE.Vector3;
        weight: number;
        angle: number;
        distance: number;
        withBeam?: boolean;
        castShadow?: boolean;
        isVitrine?: boolean;
      }) => {
        const spot = new THREE.SpotLight(0xffe4ad, opts.weight, opts.distance, opts.angle, 0.88, 1.85);
        spot.position.copy(opts.from);
        spot.target.position.copy(opts.to);
        if (opts.castShadow && !isSoftwareGl && !isMobileDevice) {
          spot.castShadow = true;
          spot.shadow.mapSize.set(shadowMapDim, shadowMapDim);
          spot.shadow.camera.near = 1.5;
          spot.shadow.camera.far = 16;
          spot.shadow.camera.fov = 44;
          spot.shadow.bias = -0.0003;
          spot.shadow.normalBias = 0.02;
          spot.shadow.radius = 2.6;
        }
        scene.add(spot);
        scene.add(spot.target);
        if (opts.isVitrine) {
          vitrineSpotEntries.push({ light: spot, baseWeight: opts.weight, baseAngle: opts.angle });
        } else {
          lobbySpotEntries.push({ light: spot, weight: opts.weight });
        }

        // Sculpted gimbal spotlight fixture oriented cleanly toward target
        const fixture = new THREE.Group();
        fixture.position.copy(opts.from);
        fixture.lookAt(opts.to);

        const yoke = new THREE.Mesh(spotYokeGeo, goldMat);
        yoke.position.set(0, 0.1, 0);
        fixture.add(yoke);

        const can = new THREE.Mesh(spotCanBodyGeo, darkMarbleMat);
        can.rotation.x = Math.PI / 2;
        fixture.add(can);

        const lens = new THREE.Mesh(spotCanLensGeo, opts.isVitrine ? vitrineBulbMat || sconceBulbMat : sconceBulbMat);
        lens.position.set(0, 0, 0.135);
        fixture.add(lens);
        scene.add(fixture);

        if (opts.withBeam) {
          const dist = opts.from.distanceTo(opts.to);
          const beamLen = Math.max(1.5, dist - 0.15);
          const beam = new THREE.Mesh(beamConeGeo, beamShaderMat);
          beam.scale.set(1, beamLen, 1);
          const dir = opts.to.clone().sub(opts.from).normalize();
          beam.position.copy(opts.from).addScaledVector(dir, beamLen * 0.5 + 0.12);
          beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
          beam.renderOrder = 3;
          scene.add(beam);
        }
      };

      // 3 Hero Museum Spotlights carving highlights & sculptural shadows onto the 3 GLB exhibit slots
      const heroSpotSources =
        slotXs.length === 1
          ? [{ sx: 0, cam: new THREE.Vector3(-1.1, 6.85, 2.5) }]
          : slotXs.length === 2
          ? [
              { sx: -1.32, cam: new THREE.Vector3(-1.9, 6.85, 2.2) },
              { sx: 1.32, cam: new THREE.Vector3(1.9, 6.85, 2.2) },
            ]
          : [
              { sx: -2.02, cam: new THREE.Vector3(-2.55, 6.85, 1.85) },
              { sx: 0, cam: new THREE.Vector3(-0.95, 6.85, 2.55) },
              { sx: 2.02, cam: new THREE.Vector3(2.55, 6.85, 1.85) },
            ];
      const heroShadowIdx = Math.floor(heroSpotSources.length / 2);

      heroSpotSources.forEach(({ sx, cam }, idx) => {
        const isCenterSpot = idx === heroShadowIdx;
        addMuseumArtSpot({
          from: cam,
          to: new THREE.Vector3(sx, 1.58, vitrineZ),
          weight: isCenterSpot ? 1.05 : 0.92,
          angle: isCenterSpot ? Math.PI / 8.5 : Math.PI / 13,
          distance: 15,
          withBeam: true,
          castShadow: false,
          isVitrine: true,
        });
      });
      applyHallLighting(settingsRef.current);

      // Grazing Accent Spotlights for Gala Stage Backdrop & Grand 16:9 Lobby TV (lean count to stay well within WebGL uniform budgets)
      addMuseumArtSpot({
        from: new THREE.Vector3(0, 8.2, -10.8),
        to: new THREE.Vector3(0, 4.4, -17.9),
        weight: 2.75,
        angle: Math.PI / 4.2,
        distance: 18,
      });
      addMuseumArtSpot({
        from: new THREE.Vector3(4.6, 7.2, 0.4),
        to: new THREE.Vector3(9.6, 2.55, -1.8),
        weight: 1.9,
        angle: Math.PI / 7.5,
        distance: 17,
      });

      // Matching spaced pale-yellow spotlight fixtures, beams & carpet pools down the wing red carpets (no extra WebGL SpotLights to keep Lobby shaders fast & reliable)
      sideWingGroups.forEach(({ group: wingBay, bays: wingBays }) => {
        wingBay.updateMatrixWorld(true);
        const wingEndLimit = 2.4 - (wingBays * 4.4 + 7.2) + 3.2;

        for (let zPool = -3.4, idx = 0; zPool > wingEndLimit; zPool -= 6.0, idx++) {
          const spotLocalPos = new THREE.Vector3(idx % 2 === 0 ? -0.95 : 0.95, 6.75, zPool + 0.5);
          const carpetTargetLocal = new THREE.Vector3(0, 0.025, zPool);

          const rodLen = 6.6 + Math.sqrt(Math.max(0.1, (wingHalfW + 0.25) ** 2 - spotLocalPos.x ** 2)) - spotLocalPos.y;
          const mountRod = new THREE.Mesh(smallSpotRodGeo, goldMat);
          mountRod.scale.y = rodLen / 1.05;
          mountRod.position.set(spotLocalPos.x, spotLocalPos.y + rodLen / 2, spotLocalPos.z);
          wingBay.add(mountRod);

          const worldFrom = spotLocalPos.clone().applyMatrix4(wingBay.matrixWorld);
          const worldTo = carpetTargetLocal.clone().applyMatrix4(wingBay.matrixWorld);

          const fixture = new THREE.Group();
          fixture.position.copy(worldFrom);
          fixture.lookAt(worldTo);

          const yoke = new THREE.Mesh(smallSpotYokeGeo, goldMat);
          yoke.position.set(0, 0.08, 0);
          fixture.add(yoke);

          const can = new THREE.Mesh(smallSpotCanGeo, darkMarbleMat);
          can.rotation.x = Math.PI / 2;
          fixture.add(can);

          const lens = new THREE.Mesh(smallSpotLensGeo, sconceBulbMat);
          lens.position.set(0, 0, 0.104);
          fixture.add(lens);
          scene.add(fixture);

          const dist = worldFrom.distanceTo(worldTo);
          const beamLen = Math.max(1.5, dist - 0.12);
          const beam = new THREE.Mesh(smallSpotBeamGeo, softCarpetBeamMat);
          beam.scale.set(1, beamLen, 1);
          const dir = worldTo.clone().sub(worldFrom).normalize();
          beam.position.copy(worldFrom).addScaledVector(dir, beamLen * 0.5 + 0.1);
          beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
          beam.renderOrder = 3;
          scene.add(beam);

          const pool = new THREE.Mesh(smallSpotPoolGeo, carpetSpotPoolMat);
          pool.rotation.x = -Math.PI / 2;
          pool.position.set(worldTo.x, 0.026, worldTo.z);
          scene.add(pool);
        }
      });

      applyHallLighting(settings);

      // === GRAND 16:9 LUXURY LOBBY TELEVISION DISPLAY & MP4 PLAYER ===
      const isLobbyTvVisible = settings.lobbyTvVisible !== false;
      const hasLobbyTvVideo = Boolean(settings.lobbyTvVideoUrl && settings.lobbyTvVideoUrl.trim());
      const resolvedLobbyTvUrl = hasLobbyTvVideo
        ? resolveDriveMediaUrl(settings.lobbyTvVideoUrl, 'video')
        : '';
      lobbyResolvedTvUrlForCleanup = resolvedLobbyTvUrl;

      if (persistedLobbyTvState.url !== resolvedLobbyTvUrl) {
        disposePersistedLobbyTv();
        persistedLobbyTvState.url = resolvedLobbyTvUrl;
        persistedLobbyTvState.currentTime = 0;
        persistedLobbyTvState.pausedForSideRoom = false;
        persistedLobbyTvState.userStopped = false;
      }

      const tvGroup = new THREE.Group();
      tvGroup.position.set(9.6, 0, -1.8);
      tvGroup.rotation.y = -0.82;
      tvGroup.visible = isLobbyTvVisible;

      // Tiered Nero Marquina marble & brushed-gold museum credenza base
      const tvPlinth = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.08, 0.12, 1.06)),
        darkMarbleMat
      );
      tvPlinth.position.y = 0.06;
      tvPlinth.castShadow = !isSoftwareGl;
      tvPlinth.receiveShadow = true;
      tvGroup.add(tvPlinth);

      const tvPlinthTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.92, 0.05, 0.94)),
        goldMat
      );
      tvPlinthTrim.position.y = 0.145;
      tvPlinthTrim.castShadow = !isSoftwareGl;
      tvPlinthTrim.receiveShadow = true;
      tvGroup.add(tvPlinthTrim);

      const tvCabinet = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.5, 0.84, 0.56)),
        crimsonClothMat
      );
      tvCabinet.position.y = 0.59;
      tvCabinet.castShadow = !isSoftwareGl;
      tvCabinet.receiveShadow = true;
      tvGroup.add(tvCabinet);

      const tvCabinetTop = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.64, 0.06, 0.64)),
        darkMarbleMat
      );
      tvCabinetTop.position.y = 1.03;
      tvCabinetTop.castShadow = !isSoftwareGl;
      tvCabinetTop.receiveShadow = true;
      tvGroup.add(tvCabinetTop);

      // Fluted vertical brushed-gold slats adorning left & right sides of the console cabinet
      const slatGeo = registerDisposable(new THREE.BoxGeometry(0.035, 0.66, 0.04));
      for (const side of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const slat = new THREE.Mesh(slatGeo, goldMat);
          slat.position.set(side * (0.88 + k * 0.095), 0.59, 0.285);
          tvGroup.add(slat);
        }
      }

      const tvCabTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(1.56, 0.5, 0.04)),
        goldMat
      );
      tvCabTrim.position.set(0, 0.59, 0.275);
      tvGroup.add(tvCabTrim);

      const tvPedestalPlaqueTex = registerDisposable(
        createItemPlaqueTexture(
          settings.lobbyTvVideoTitle || 'Tivi Đại Sảnh HTV 16:9',
          hasLobbyTvVideo ? 'Bấm vào màn hình để phát MP4' : 'Màn hình chào mừng 16:9',
          canvasRedrawTasks,
          settings.textStyles?.lobbyTvVideoTitle
        )
      );
      tvPedestalPlaqueTex.anisotropy = maxAniso;
      const tvPedestalPlaque = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(1.44, 0.38)),
        registerDisposable(
          new THREE.MeshStandardMaterial({
            map: tvPedestalPlaqueTex,
            emissive: 0xffe6b0,
            emissiveMap: tvPedestalPlaqueTex,
            emissiveIntensity: 0.65,
            metalness: 0.16,
            roughness: 0.34,
          })
        )
      );
      tvPedestalPlaque.position.set(0, 0.59, 0.3);
      tvGroup.add(tvPedestalPlaque);

      // Architectural dual brass stanchion columns & back spine supporting the oversized screen
      for (const sx of [-0.74, 0.74]) {
        const riserBase = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.2, 0.06, 0.22)),
          goldMat
        );
        riserBase.position.set(sx, 1.09, -0.02);
        tvGroup.add(riserBase);

        const riser = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.11, 0.56, 0.14)),
          goldMat
        );
        riser.position.set(sx, 1.38, -0.04);
        riser.castShadow = !isSoftwareGl;
        tvGroup.add(riser);
      }

      // Soft ambient warm gallery halo behind the screen chassis
      const tvBackHalo = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(4.5, 2.85)),
        warmGlowMat
      );
      tvBackHalo.position.set(0, 2.52, -0.1);
      tvGroup.add(tvBackHalo);

      const tvScreenCenterY = 2.52;

      // Sculpted Brushed-Gold Outer Frame + Obsidian Glass Inner Bezel + Crown Rail
      const tvOuterFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.98, 2.37, 0.11)),
        goldMat
      );
      tvOuterFrame.position.set(0, tvScreenCenterY, 0);
      tvOuterFrame.castShadow = !isSoftwareGl;
      tvOuterFrame.receiveShadow = true;
      tvGroup.add(tvOuterFrame);

      const tvCrownRail = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.1, 0.075, 0.15)),
        goldMat
      );
      tvCrownRail.position.set(0, tvScreenCenterY + 1.21, 0.01);
      tvCrownRail.castShadow = !isSoftwareGl;
      tvGroup.add(tvCrownRail);

      const tvInnerBezel = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.82, 2.21, 0.125)),
        darkMarbleMat
      );
      tvInnerBezel.position.set(0, tvScreenCenterY, 0.008);
      tvGroup.add(tvInnerBezel);

      // Architectural Soundbar with Brushed Gold Accent Trim
      const tvSoundbar = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.68, 0.13, 0.16)),
        darkMarbleMat
      );
      tvSoundbar.position.set(0, 1.43, 0.025);
      tvSoundbar.castShadow = !isSoftwareGl;
      tvGroup.add(tvSoundbar);

      const tvSoundbarTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.52, 0.024, 0.172)),
        goldMat
      );
      tvSoundbarTrim.position.set(0, 1.43, 0.026);
      tvGroup.add(tvSoundbarTrim);

      const tvPowerLedMat = registerDisposable(
        new THREE.MeshBasicMaterial({ color: hasLobbyTvVideo ? 0x34d399 : 0xfbbf24 })
      );
      const tvPowerLed = new THREE.Mesh(
        registerDisposable(new THREE.SphereGeometry(0.026, 10, 10)),
        tvPowerLedMat
      );
      tvPowerLed.position.set(1.74, 1.43, 0.112);
      tvGroup.add(tvPowerLed);

      const tvIdleTex = registerDisposable(
        createLobbyTvIdleTexture(
          settings.lobbyTvIdleMessage,
          settings.lobbyTvVideoTitle,
          hasLobbyTvVideo,
          canvasRedrawTasks,
          settings.textStyles?.lobbyTvIdleMessage,
          settings.textStyles?.lobbyTvVideoTitle
        )
      );
      tvIdleTex.anisotropy = maxAniso;

      const tvScreenMat = registerDisposable(
        new THREE.MeshBasicMaterial({
          map: tvIdleTex,
        })
      );
      // Larger exact 16:9 screen dimensions (3.68m x 2.07m)
      const tvScreen = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(3.68, 2.07)),
        tvScreenMat
      );
      tvScreen.position.set(0, tvScreenCenterY, 0.082);
      tvGroup.add(tvScreen);

      const tvHitbox = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.15, 3.85, 0.95)),
        registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
      );
      tvHitbox.position.set(0, 1.98, 0.12);
      tvHitbox.layers.set(isLobbyTvVisible ? 1 : 0);
      tvGroup.add(tvHitbox);

      scene.add(tvGroup);

      tvGroup.updateMatrixWorld(true);
      const tvViewCamPos = new THREE.Vector3(0.15, 2.54, 5.45).applyMatrix4(tvGroup.matrixWorld);
      const tvViewLookPos = new THREE.Vector3(0, 2.46, 0).applyMatrix4(tvGroup.matrixWorld);
      tvFocusCamPos = tvViewCamPos.clone();
      tvFocusLookPos = tvViewLookPos.clone();

      isTvAutoMutedPending = false;

      const tvTargetInfo: ClickTarget = {
        portal: 'tv-toggle',
        label: settings.lobbyTvVideoTitle || 'Tivi Đại Sảnh 16:9',
        sublabel: hasLobbyTvVideo
          ? 'Đang chuẩn bị phát video · Nhấn vào tivi để điều khiển'
          : 'Chưa có file MP4 · Hãy tải lên trong Quản trị',
        focusCamPos: tvViewCamPos,
        focusLookAt: tvViewLookPos,
      };
      if (isLobbyTvVisible) {
        clickTargets.set(tvHitbox, tvTargetInfo);
      }

      cancelTvVolumeFadeFn = cancelLobbyTvFade;

      tvStopFn = (notifyParent = true) => {
        cancelLobbyTvFade();
        isTvAutoMutedPending = false;
        clearLobbyTvAutoUnmute();
        if (tvVideoEl) {
          try {
            tvVideoEl.pause();
            tvVideoEl.currentTime = 0;
            tvVideoEl.volume = 1;
          } catch {
            // ignore
          }
        }
        persistedLobbyTvState.currentTime = 0;
        persistedLobbyTvState.pausedForSideRoom = false;
        persistedLobbyTvState.userStopped = true;
        tvScreenMat.map = tvIdleTex;
        tvScreenMat.needsUpdate = true;
        tvPowerLedMat.color.setHex(hasLobbyTvVideo ? 0x34d399 : 0xfbbf24);
        isTvPlaying = false;
        tvTargetInfo.sublabel = hasLobbyTvVideo
          ? 'Nhấn để phát video MP4'
          : 'Chưa có file MP4 · Hãy tải lên trong Quản trị';
        if (notifyParent) {
          onLobbyTvPlaybackChangeRef.current?.(false);
        }
        requestRender();
      };

      const startTvPlayback = (glideCamera: boolean, resumeFromSaved = false) => {
        if (!resolvedLobbyTvUrl) {
          if (glideCamera) {
            setTvNotice(
              'Chưa có tệp video MP4 cho Tivi Đại sảnh. Hãy vào Quản trị → Giao diện, Sảnh 3D & Nhạc nền để tải file MP4.'
            );
          }
          return;
        }

        cancelLobbyTvFade();
        persistedLobbyTvState.url = resolvedLobbyTvUrl;
        persistedLobbyTvState.userStopped = false;
        persistedLobbyTvState.pausedForSideRoom = false;

        onLobbyTvPlaybackChangeRef.current?.(true);

        if (
          !tvVideoEl &&
          persistedLobbyTvState.videoEl &&
          persistedLobbyTvState.url === resolvedLobbyTvUrl
        ) {
          tvVideoEl = persistedLobbyTvState.videoEl;
          ensureLobbyTvVideoHost(tvVideoEl);
          tvVideoTex = new THREE.VideoTexture(tvVideoEl);
          tvVideoTex.colorSpace = THREE.SRGBColorSpace;
          tvVideoTex.minFilter = THREE.LinearFilter;
          tvVideoTex.magFilter = THREE.LinearFilter;
          tvVideoTex.generateMipmaps = false;
        }

        const wasAlreadyPlaying = Boolean(
          tvVideoEl && !tvVideoEl.paused && !tvVideoEl.ended && tvVideoEl.readyState >= 2
        );

        const seekToTimeSafely = (videoEl: HTMLVideoElement, targetTime: number) => {
          const applySeek = () => {
            try {
              const clamped =
                Number.isFinite(videoEl.duration) && videoEl.duration > 0
                  ? Math.min(targetTime, Math.max(0, videoEl.duration - 0.15))
                  : targetTime;
              videoEl.currentTime = clamped;
            } catch {
              // ignore
            }
          };
          if (videoEl.readyState >= 1) {
            applySeek();
          } else {
            const onMeta = () => {
              videoEl.removeEventListener('loadedmetadata', onMeta);
              if (!disposed && tvVideoEl === videoEl) {
                applySeek();
              }
            };
            videoEl.addEventListener('loadedmetadata', onMeta);
          }
        };

        if (!tvVideoEl) {
          tvVideoEl = document.createElement('video');
          tvVideoEl.crossOrigin = 'anonymous';
          tvVideoEl.playsInline = true;
          tvVideoEl.setAttribute('playsinline', '');
          tvVideoEl.setAttribute('webkit-playsinline', '');
          tvVideoEl.preload = isLegacyIos ? 'metadata' : 'auto';
          tvVideoEl.loop = true;
          tvVideoEl.muted = false;
          tvVideoEl.src = resolvedLobbyTvUrl;
          ensureLobbyTvVideoHost(tvVideoEl);
          persistedLobbyTvState.videoEl = tvVideoEl;

          tvVideoTex = new THREE.VideoTexture(tvVideoEl);
          tvVideoTex.colorSpace = THREE.SRGBColorSpace;
          tvVideoTex.minFilter = THREE.LinearFilter;
          tvVideoTex.magFilter = THREE.LinearFilter;
          tvVideoTex.generateMipmaps = false;

          if (resumeFromSaved && persistedLobbyTvState.currentTime > 0) {
            seekToTimeSafely(tvVideoEl, persistedLobbyTvState.currentTime);
          }
        } else if (!wasAlreadyPlaying) {
          if (!resumeFromSaved) {
            persistedLobbyTvState.currentTime = 0;
            try {
              tvVideoEl.currentTime = 0;
            } catch {
              // ignore
            }
          } else if (
            persistedLobbyTvState.currentTime > 0 &&
            Math.abs(tvVideoEl.currentTime - persistedLobbyTvState.currentTime) > 0.4
          ) {
            seekToTimeSafely(tvVideoEl, persistedLobbyTvState.currentTime);
          }
        }

        let tvStreamRetries = 0;
        let tvStallRecoverTimer = 0;
        const clearTvStallTimer = () => {
          if (tvStallRecoverTimer) {
            window.clearTimeout(tvStallRecoverTimer);
            tvStallRecoverTimer = 0;
          }
        };
        const activeVideoElForError = tvVideoEl;
        const attemptTvStreamRecover = (forceReload: boolean) => {
          if (disposed || tvVideoEl !== activeVideoElForError || !isTvPlaying) return;
          if (persistedLobbyTvState.userStopped) return;
          if (!forceReload && activeVideoElForError.readyState >= 2) {
            void activeVideoElForError.play().catch(() => {
              // Keep waiting for user gesture if autoplay blocked
            });
            return;
          }
          if (tvStreamRetries >= 3) return;
          tvStreamRetries += 1;
          const resumeTime = Number.isFinite(activeVideoElForError.currentTime)
            ? activeVideoElForError.currentTime
            : persistedLobbyTvState.currentTime;
          const fallbackVideoUrl =
            tvStreamRetries >= 2
              ? resolveDriveMediaFallbackUrl(settingsRef.current.lobbyTvVideoUrl || '', 'video')
              : null;
          const nextSrc = fallbackVideoUrl || resolvedLobbyTvUrl;
          const tid = window.setTimeout(() => {
            if (disposed || tvVideoEl !== activeVideoElForError || !isTvPlaying) return;
            try {
              activeVideoElForError.src = nextSrc;
              activeVideoElForError.load();
              if (resumeTime > 0.5) {
                seekToTimeSafely(activeVideoElForError, resumeTime);
              }
              void activeVideoElForError.play().catch(() => {
                // Let mute fallback or user tap handle play
              });
            } catch {
              tvStopFn(true);
            }
          }, 900);
          safetyTimers.push(tid);
        };
        const scheduleTvStallRecovery = () => {
          if (disposed || tvVideoEl !== activeVideoElForError || !isTvPlaying) return;
          if (tvStallRecoverTimer || activeVideoElForError.paused || activeVideoElForError.ended) {
            return;
          }
          const frozenAt = activeVideoElForError.currentTime;
          tvStallRecoverTimer = window.setTimeout(() => {
            tvStallRecoverTimer = 0;
            if (disposed || tvVideoEl !== activeVideoElForError || !isTvPlaying) return;
            if (activeVideoElForError.paused || activeVideoElForError.ended) return;
            if (Math.abs(activeVideoElForError.currentTime - frozenAt) < 0.05) {
              attemptTvStreamRecover(activeVideoElForError.readyState < 2);
            }
          }, 4000);
          safetyTimers.push(tvStallRecoverTimer);
        };
        tvVideoEl.onloadeddata = () => {
          tvStreamRetries = 0;
          clearTvStallTimer();
        };
        tvVideoEl.onplaying = () => {
          clearTvStallTimer();
          requestRender();
        };
        tvVideoEl.ontimeupdate = () => {
          clearTvStallTimer();
        };
        tvVideoEl.onwaiting = () => {
          scheduleTvStallRecovery();
        };
        tvVideoEl.onstalled = () => {
          scheduleTvStallRecovery();
        };
        tvVideoEl.onended = () => {
          if (disposed || tvVideoEl !== activeVideoElForError || !isTvPlaying) return;
          try {
            activeVideoElForError.currentTime = 0;
            void activeVideoElForError.play().catch(() => undefined);
          } catch {
            // ignore
          }
        };
        tvVideoEl.onerror = () => {
          if (disposed || tvVideoEl !== activeVideoElForError) return;
          clearTvStallTimer();
          if (tvStreamRetries < 3) {
            attemptTvStreamRecover(true);
            return;
          }
          tvStopFn(true);
          if (glideCamera) {
            setTvNotice(
              'Không thể phát video MP4 này. Hãy kiểm tra file MP4 chuẩn H.264/AAC và quyền chia sẻ công khai.'
            );
          }
        };

        const keepMutedPending =
          wasAlreadyPlaying &&
          Boolean(tvVideoEl.muted) &&
          persistedLobbyTvState.isAutoMutedPending;

        if (keepMutedPending) {
          isTvAutoMutedPending = true;
          attachLobbyTvAutoUnmute(tvVideoEl, () => {
            if (!disposed) {
              isTvAutoMutedPending = false;
              tvTargetInfo.sublabel = 'Đang phát video · Nhấn vào tivi để dừng';
            }
          });
        } else {
          tvVideoEl.muted = false;
          try {
            tvVideoEl.volume = wasAlreadyPlaying ? 1 : resumeFromSaved ? 0.04 : 1;
          } catch {
            // ignore
          }
          isTvAutoMutedPending = false;
          clearLobbyTvAutoUnmute();
        }

        tvScreenMat.map = tvVideoTex;
        tvScreenMat.needsUpdate = true;
        tvPowerLedMat.color.setHex(0xf87171);
        isTvPlaying = true;
        tvTargetInfo.sublabel = keepMutedPending
          ? 'Đang phát video (chạm màn hình để bật tiếng)'
          : 'Đang phát video · Nhấn vào tivi để dừng';
        if (glideCamera) {
          lobbyGlideGoal = {
            camPos: tvViewCamPos.clone(),
            targetPos: tvViewLookPos.clone(),
          };
        }
        requestRender();

        if (wasAlreadyPlaying) {
          return;
        }

        const activeVideoEl = tvVideoEl;
        void activeVideoEl
          .play()
          .then(() => {
            if (disposed || !isTvPlaying || tvVideoEl !== activeVideoEl) return;
            if (resumeFromSaved) {
              startLobbyTvVolumeRamp(activeVideoEl, 0.04, 1, 950);
            }
          })
          .catch(() => {
            if (disposed || !isTvPlaying || tvVideoEl !== activeVideoEl) return;
            // Autoplay with sound blocked on initial load: play visually muted and unmute on first interaction
            activeVideoEl.muted = true;
            try {
              activeVideoEl.volume = 1;
            } catch {
              // ignore
            }
            isTvAutoMutedPending = true;
            tvTargetInfo.sublabel = 'Đang phát video (chạm màn hình để bật tiếng)';
            attachLobbyTvAutoUnmute(activeVideoEl, () => {
              isTvAutoMutedPending = false;
              if (!disposed) {
                tvTargetInfo.sublabel = 'Đang phát video · Nhấn vào tivi để dừng';
              }
            });
            void activeVideoEl
              .play()
              .catch(() => {
                if (disposed) return;
                // Keep listener alive so the visitor's first tap on mobile can still start audio cleanly
                if (glideCamera) {
                  setTvNotice(
                    'Trình duyệt điện thoại chặn tự phát âm thanh. Hãy chạm vào màn hình hoặc bấm vào tivi để mở tiếng.'
                  );
                }
              });
          });
      };

      tvToggleFn = () => {
        if (isTvPlaying) {
          if (isTvAutoMutedPending && tvVideoEl) {
            tvVideoEl.removeAttribute('muted');
            tvVideoEl.muted = false;
            tvVideoEl.defaultMuted = false;
            tvVideoEl.volume = 1;
            if (tvVideoEl.paused) {
              void tvVideoEl.play().catch(() => undefined);
            }
            isTvAutoMutedPending = false;
            clearLobbyTvAutoUnmute();
            tvTargetInfo.sublabel = 'Đang phát video · Nhấn vào tivi để dừng';
            lobbyGlideGoal = {
              camPos: tvViewCamPos.clone(),
              targetPos: tvViewLookPos.clone(),
            };
            requestRender();
            return;
          }
          tvStopFn(true);
          return;
        }
        startTvPlayback(true, false);
      };

      tvSetPlayingFn = (playing: boolean) => {
        if (playing) {
          if (!isTvPlaying) {
            startTvPlayback(false, false);
          } else if (isTvAutoMutedPending && tvVideoEl) {
            tvVideoEl.removeAttribute('muted');
            tvVideoEl.muted = false;
            tvVideoEl.defaultMuted = false;
            tvVideoEl.volume = 1;
            if (tvVideoEl.paused) {
              void tvVideoEl.play().catch(() => undefined);
            }
            isTvAutoMutedPending = false;
            clearLobbyTvAutoUnmute();
            tvTargetInfo.sublabel = 'Đang phát video · Nhấn vào tivi để dừng';
          }
        } else if (isTvPlaying) {
          tvStopFn(true);
        }
      };

      // Auto-start or seamlessly reattach the 16:9 Lobby TV across Lobby, side rooms, and Guided Tour
      if (resolvedLobbyTvUrl && !persistedLobbyTvState.userStopped) {
        const shouldResume =
          persistedLobbyTvState.pausedForSideRoom ||
          Boolean(
            persistedLobbyTvState.videoEl &&
              persistedLobbyTvState.url === resolvedLobbyTvUrl &&
              !persistedLobbyTvState.videoEl.paused
          );
        autoStartLobbyTv = () => startTvPlayback(false, shouldResume);
      }

      // Setup Grand Lobby Camera & Full-360° OrbitControls (allowing walking right up to any rotunda wall painting)
      const returningFromRoom = pendingLobbyReturnFromRef.current;
      pendingLobbyReturnFromRef.current = null;
      const returnPortalHit = returningFromRoom
        ? Array.from(clickTargets.values()).find((t) => t.portal === returningFromRoom)
        : null;

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enablePan = false;
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.minDistance = 2.2;
      controls.maxDistance = 19.5;
      controls.minPolarAngle = 0.72;
      controls.maxPolarAngle = 2.15;
      controls.minAzimuthAngle = -Infinity;
      controls.maxAzimuthAngle = Infinity;

      if (returnPortalHit?.focusCamPos) {
        const startCam = returnPortalHit.focusCamPos.clone();
        const startLook = new THREE.Vector3(0, 2.2, -1.5);
        const endCam = new THREE.Vector3(0, 3.65, 13.5);
        const endLook = new THREE.Vector3(0, 2.1, -2.5);
        const p1 = startCam.clone().lerp(endCam, 0.36);
        const p2 = startCam.clone().lerp(endCam, 0.72);
        const sideHint = startCam.x >= 0 ? 1 : -1;

        const keepClear = (pt: THREE.Vector3) => {
          const dxVit = pt.x;
          const dzVit = pt.z + 1.4;
          const vitDist = Math.hypot(dxVit, dzVit);
          if (vitDist < 6.0) {
            const sc = vitDist > 0.05 ? 6.0 / vitDist : 1;
            pt.x = vitDist > 0.05 ? dxVit * sc : sideHint * 6.0;
            pt.z = -1.4 + (vitDist > 0.05 ? dzVit * sc : 0);
          }
        };
        keepClear(p1);
        keepClear(p2);

        camera.position.copy(startCam);
        controls.target.copy(startLook);
        controls.enabled = false;
        controls.update();

        const glideDist = startCam.distanceTo(p1) + p1.distanceTo(p2) + p2.distanceTo(endCam);
        lobbyWalkAnim = {
          elapsed: 0,
          duration: THREE.MathUtils.clamp(glideDist / 7.2, 2.1, 3.1),
          camP0: startCam,
          camP1: p1,
          camP2: p2,
          camP3: endCam,
          lookP0: startLook,
          lookP1: startLook.clone().lerp(endLook, 0.55),
          lookP2: endLook,
          onArriveIndex: null,
        };
      } else {
        camera.position.set(0, 3.65, 13.5);
        controls.target.set(0, 2.1, -2.5);
      }

      controls.addEventListener('start', () => {
        lobbyGlideGoal = null;
        lobbyWalkAnim = null;
      });
      controls.addEventListener('change', () => {
        if (camera.position.y < 1.3) camera.position.y = 1.3;
        if (camera.position.y > 9.4) camera.position.y = 9.4;
        const r = Math.hypot(camera.position.x, camera.position.z);
        if (r > 17.6) {
          const s = 17.6 / r;
          camera.position.x *= s;
          camera.position.z *= s;
        }
      });
      controls.update();
    } else {
      // ================= GRAND ROYAL RED-CARPET CORRIDOR (PAINTINGS, EXHIBITS, OR VISITOR GUESTBOOK) =================
      const isPaintingsRoom = room === 'paintings';
      const isExhibitsRoom = room === 'exhibits';
      const isGuestbookRoom = room === 'guestbook';
      const itemsCount = isPaintingsRoom
        ? paintingsList.length
        : isExhibitsRoom
        ? exhibits.length
        : Math.max(2, guestbookEntries.length);
      const bays = Math.max(3, Math.ceil(itemsCount / 2));
      const baySpacing = 4.4;
      const corridorLength = bays * baySpacing + 7.2;
      const halfWidth = 4.4;
      const startZ = 4.2;
      const endZ = startZ - corridorLength;
      minCorridorZ = endZ + 3.8;

      corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, startPoseZ));
      corridorCurrentZ = corridorTargetZ;
      liveCorridorPoseRef.current.z = corridorTargetZ;

      const midZ = (startZ + endZ) / 2;

      // Wall-to-wall plush royal crimson damask carpet across entire gallery corridor
      const corridorFullCarpetMat = makeFullCarpetMat(
        3.6,
        Math.max(4, Math.round((corridorLength + 2) / 3))
      );
      const floor = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(halfWidth * 2 + 1, corridorLength + 2)),
        corridorFullCarpetMat
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(0, 0, midZ);
      floor.receiveShadow = true;
      scene.add(floor);

      // Gold-trimmed carpet borders framing all 4 perimeter edges of the gallery room
      addGoldCarpetEdge(scene, -(halfWidth - 0.34), 0.015, midZ, corridorLength + 0.4, 0, 0.68);
      addGoldCarpetEdge(scene, halfWidth - 0.34, 0.015, midZ, corridorLength + 0.4, Math.PI, 0.68);
      addGoldCarpetEdge(scene, 0, 0.016, endZ + 0.52, halfWidth * 2 + 0.2, -Math.PI / 2, 0.68);
      addGoldCarpetEdge(scene, 0, 0.016, startZ - 0.52, halfWidth * 2 + 0.2, Math.PI / 2, 0.68);

      for (const side of [-1, 1]) {
        const wallBaseTrim = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.06, 0.028, corridorLength + 0.5)),
          goldMat
        );
        wallBaseTrim.position.set(side * (halfWidth - 0.04), 0.02, midZ);
        scene.add(wallBaseTrim);
      }

      // Continuous Brass Stanchions + Catenary Red Velvet Ropes lining BOTH sides of the red carpet!
      const leftRopePts: Array<[number, number]> = [];
      const rightRopePts: Array<[number, number]> = [];
      for (let z = startZ - 1.4; z >= endZ + 2.4; z -= baySpacing) {
        leftRopePts.push([-1.75, z]);
        rightRopePts.push([1.75, z]);
      }
      addVelvetRopeLine(scene, leftRopePts, 0.86);
      addVelvetRopeLine(scene, rightRopePts, 0.86);

      // Side walls + walnut wainscoting + gilded dado & crown moldings
      const sideWallGeo = registerDisposable(new THREE.BoxGeometry(0.35, 6.8, corridorLength + 1));
      const sideWainscotGeo = registerDisposable(new THREE.BoxGeometry(0.44, 1.35, corridorLength + 1));
      const sideRailGeo = registerDisposable(new THREE.BoxGeometry(0.5, 0.11, corridorLength + 1));
      const sideCrownGeo = registerDisposable(new THREE.BoxGeometry(0.58, 0.28, corridorLength + 1));

      for (const side of [-1, 1]) {
        const wall = new THREE.Mesh(sideWallGeo, upperWallMat);
        wall.position.set(side * (halfWidth + 0.16), 3.4, midZ);
        scene.add(wall);

        const wainscot = new THREE.Mesh(sideWainscotGeo, walnutMat);
        wainscot.position.set(side * (halfWidth + 0.14), 0.675, midZ);
        scene.add(wainscot);

        const rail = new THREE.Mesh(sideRailGeo, goldMat);
        rail.position.set(side * (halfWidth + 0.14), 1.38, midZ);
        scene.add(rail);

        const crown = new THREE.Mesh(sideCrownGeo, goldMat);
        crown.position.set(side * (halfWidth + 0.12), 6.65, midZ);
        scene.add(crown);
      }

      // Vaulted Barrel Coffered Ceiling with Glowing Golden Skylight Spine & Crystal Chandeliers
      const vaultGeo = registerDisposable(
        new THREE.CylinderGeometry(
          halfWidth + 0.25,
          halfWidth + 0.25,
          corridorLength + 1,
          24,
          1,
          true,
          0,
          Math.PI
        )
      );
      const vaultMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x2a1f17,
          roughness: 0.84,
          side: THREE.BackSide,
        })
      );
      const vault = new THREE.Mesh(vaultGeo, vaultMat);
      vault.rotation.z = Math.PI / 2;
      vault.rotation.y = Math.PI / 2;
      vault.position.set(0, 6.6, midZ);
      scene.add(vault);

      // Luminous skylight runner along the apex of the vault
      const skylightStrip = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(1.75, corridorLength - 1.2)),
        registerDisposable(
          new THREE.MeshBasicMaterial({
            color: 0xfff0cc,
            transparent: true,
            opacity: 0.24,
            side: THREE.DoubleSide,
          })
        )
      );
      skylightStrip.rotation.x = Math.PI / 2;
      skylightStrip.position.set(0, 6.6 + halfWidth - 0.15, midZ);
      scene.add(skylightStrip);

      // Architectural wall pilasters + vault ribs placed strictly midway between framed bays
      const pilasterGeo = registerDisposable(new THREE.BoxGeometry(0.16, 5.2, 0.34));
      const pilasterCapGeo = registerDisposable(new THREE.BoxGeometry(0.24, 0.22, 0.42));
      const archRibGeo = registerDisposable(
        new THREE.TorusGeometry(halfWidth + 0.02, 0.11, 10, 28, Math.PI)
      );
      const firstBaySepZ = -1.6 + baySpacing / 2; // +0.6, -3.8, -8.2, ... (exactly between frames at -1.6, -6.0, -10.4)
      for (let z = firstBaySepZ; z > endZ + 1.0; z -= baySpacing) {
        const rib = new THREE.Mesh(archRibGeo, goldMat);
        rib.position.set(0, 6.6, z);
        scene.add(rib);

        for (const side of [-1, 1]) {
          const pilaster = new THREE.Mesh(pilasterGeo, creamMarbleMat);
          pilaster.position.set(side * (halfWidth - 0.02), 4.02, z);
          scene.add(pilaster);

          const pCap = new THREE.Mesh(pilasterCapGeo, goldMat);
          pCap.position.set(side * (halfWidth - 0.03), 6.55, z);
          scene.add(pCap);
        }
      }

      for (let rowIdx = 0; rowIdx < bays; rowIdx++) {
        const bayCenterZ = -1.6 - rowIdx * baySpacing;
        const ch = buildChandelier(0.76);
        ch.position.set(0, 6.8, bayCenterZ);
        scene.add(ch);
      }

      // Matching spaced pale-yellow spotlights down the corridor red carpet (wider, softer warm pools spaced apart)
      for (let zPool = -1.6, idx = 0; zPool > endZ + 3.2; zPool -= 6.0, idx++) {
        const spotFrom = new THREE.Vector3(idx % 2 === 0 ? -0.95 : 0.95, 6.75, zPool + 0.5);
        const spotTo = new THREE.Vector3(0, 0.025, zPool);

        if (idx < 3) {
          const cSpot = new THREE.SpotLight(0xfff1c4, 1.45, 16, Math.PI / 6.5, 0.78, 1.4);
          cSpot.position.copy(spotFrom);
          cSpot.target.position.copy(spotTo);
          scene.add(cSpot);
          scene.add(cSpot.target);
          lobbySpotEntries.push({ light: cSpot, weight: 1.45, tintHex: 0xfff1c4 });
        }

        const cFixture = new THREE.Group();
        cFixture.position.copy(spotFrom);
        cFixture.lookAt(spotTo);
        const cYoke = new THREE.Mesh(smallSpotYokeGeo, goldMat);
        cYoke.position.set(0, 0.08, 0);
        cFixture.add(cYoke);
        const cCan = new THREE.Mesh(smallSpotCanGeo, darkMarbleMat);
        cCan.rotation.x = Math.PI / 2;
        cFixture.add(cCan);
        const cLens = new THREE.Mesh(smallSpotLensGeo, sconceBulbMat);
        cLens.position.set(0, 0, 0.104);
        cFixture.add(cLens);
        scene.add(cFixture);

        const rodLen = 6.6 + Math.sqrt(Math.max(0.1, (halfWidth + 0.25) ** 2 - spotFrom.x ** 2)) - spotFrom.y;
        const cRod = new THREE.Mesh(smallSpotRodGeo, goldMat);
        cRod.scale.y = rodLen / 1.05;
        cRod.position.set(spotFrom.x, spotFrom.y + rodLen / 2, spotFrom.z);
        scene.add(cRod);

        const dist = spotFrom.distanceTo(spotTo);
        const beamLen = Math.max(1.5, dist - 0.12);
        const beam = new THREE.Mesh(smallSpotBeamGeo, softCarpetBeamMat);
        beam.scale.set(1, beamLen, 1);
        const dir = spotTo.clone().sub(spotFrom).normalize();
        beam.position.copy(spotFrom).addScaledVector(dir, beamLen * 0.5 + 0.1);
        beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
        beam.renderOrder = 3;
        scene.add(beam);

        const pool = new THREE.Mesh(smallSpotPoolGeo, carpetSpotPoolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(spotTo.x, 0.026, spotTo.z);
        scene.add(pool);
      }

      const corridorDeepLight = new THREE.PointLight(0xffcf87, 1.15, 22, 1.35);
      corridorDeepLight.position.set(0, 5.8, -12.0);
      scene.add(corridorDeepLight);

      applyHallLighting(settings);

      // Grand Far-End Focal Arch Wall with Sculpted Gold Crest
      const farWall = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(halfWidth * 2 + 1, 7.6, 0.35)),
        upperWallMat
      );
      farWall.position.set(0, 3.8, endZ);
      scene.add(farWall);

      const farArchRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(2.6, 0.16, 12, 32, Math.PI)),
        goldMat
      );
      farArchRing.position.set(0, 3.6, endZ + 0.2);
      scene.add(farArchRing);

      const farSignTex = registerDisposable(
        createDoorSignTexture(
          isPaintingsRoom
            ? settings.leftHallTitle
            : isExhibitsRoom
            ? settings.rightHallTitle
            : (settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan',
          settings.lobbyPlaqueTitle,
          canvasRedrawTasks,
          isPaintingsRoom
            ? settings.textStyles?.leftHallTitle
            : isExhibitsRoom
            ? settings.textStyles?.rightHallTitle
            : settings.textStyles?.guestbookHallTitle
        )
      );
      farSignTex.anisotropy = maxAniso;
      const farSignFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.5, 1.35, 0.15)),
        goldMat
      );
      farSignFrame.position.set(0, 3.3, endZ + 0.18);
      scene.add(farSignFrame);

      const farPlaque = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(4.3, 1.18)),
        registerDisposable(new THREE.MeshStandardMaterial({ map: farSignTex, roughness: 0.3 }))
      );
      farPlaque.position.set(0, 3.3, endZ + 0.27);
      scene.add(farPlaque);

      // Rear Wall behind visitor with ornate Double Doors back to Lobby
      const rearWall = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(halfWidth * 2 + 1, 7.6, 0.35)),
        upperWallMat
      );
      rearWall.position.set(0, 3.8, startZ);
      scene.add(rearWall);

      const backDoorPanel = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.8, 4.1, 0.16)),
        walnutMat
      );
      backDoorPanel.position.set(0, 2.05, startZ - 0.18);
      scene.add(backDoorPanel);

      const backDoorTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.1, 4.35, 0.12)),
        goldMat
      );
      backDoorTrim.position.set(0, 2.15, startZ - 0.15);
      scene.add(backDoorTrim);

      const backDoorSignTex = registerDisposable(
        createDoorSignTexture(
          'Quay lại Đại sảnh',
          'CỬA RA ĐẠI SẢNH CHÍNH',
          canvasRedrawTasks
        )
      );
      const backDoorSign = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(2.6, 0.76)),
        registerDisposable(new THREE.MeshStandardMaterial({ map: backDoorSignTex, roughness: 0.32 }))
      );
      backDoorSign.rotation.y = Math.PI;
      backDoorSign.position.set(0, 4.95, startZ - 0.22);
      scene.add(backDoorSign);

      const backHitbox = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.0, 4.8, 0.4)),
        registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
      );
      backHitbox.position.set(0, 2.4, startZ - 0.2);
      backHitbox.layers.set(1);
      scene.add(backHitbox);
      clickTargets.set(backHitbox, {
        portal: 'back-lobby',
        label: 'Quay lại Đại sảnh',
        sublabel: 'Trở về sảnh trung tâm BẢO TÀNG SỐ HTV',
      });

      // Hang Ornate Gilded Wall Frames on Left & Right Walls
      const hangFramedWallItem = (opts: {
        index: number;
        title: string;
        subtitle: string;
        imageUrl: string;
        hoverHint: string;
        titleStyle?: TextStyleConfig;
        subtitleStyle?: TextStyleConfig;
        guestbookPlaque?: {
          visitorName: string;
          dateLabel: string;
          message: string;
        };
      }) => {
        const isLeft = opts.index % 2 === 0;
        const row = Math.floor(opts.index / 2);
        const z = -1.6 - row * baySpacing;
        const wallX = isLeft ? -(halfWidth - 0.06) : halfWidth - 0.06;
        const rotY = isLeft ? Math.PI / 2 : -Math.PI / 2;

        const isGuestbookPlaque = Boolean(opts.guestbookPlaque);
        const frameGroup = new THREE.Group();
        frameGroup.position.set(wallX, isGuestbookPlaque ? 3.24 : 3.0, z);
        frameGroup.rotation.y = rotY;

        // Warm gallery light wash around the artwork on the wall
        const halo = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(4.2, 3.4)),
          warmGlowMat
        );
        halo.position.set(0, 0.1, 0.02);
        frameGroup.add(halo);

        // Stepped Royal Walnut & Gilded Gold Frame
        const outerWood = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(2.96, 2.22, 0.11)),
          walnutMat
        );
        frameGroup.add(outerWood);

        const goldBevel = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(2.78, 2.04, 0.135)),
          goldMat
        );
        frameGroup.add(goldBevel);

        const innerMat = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(2.52, 1.78, 0.15)),
          creamMarbleMat
        );
        frameGroup.add(innerMat);

        const placeholderTex = registerDisposable(
          createArtworkPlaceholderTexture(opts.title, canvasRedrawTasks)
        );
        const artMat = registerDisposable(
          new THREE.MeshStandardMaterial({
            map: placeholderTex,
            roughness: 0.4,
            metalness: 0.03,
          })
        );
        const artPlane = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(2.32, 1.58)),
          artMat
        );
        artPlane.position.z = 0.085;
        frameGroup.add(artPlane);

        applyCachedTexture(opts.imageUrl, (loadedTex) => {
          artMat.map = loadedTex;
          artMat.needsUpdate = true;
        });

        // Brass picture-light sconce hood above frame
        const lightBar = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.15, 0.08, 0.28)),
          goldMat
        );
        lightBar.position.set(0, 1.28, 0.2);
        frameGroup.add(lightBar);

        const lightStrip = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.02, 0.035, 0.06)),
          sconceBulbMat
        );
        lightStrip.position.set(0, 1.23, 0.28);
        frameGroup.add(lightStrip);

        // Engraved museum plaque beneath frame (above the dado rail with clear margin)
        const plaqueTex = registerDisposable(
          opts.guestbookPlaque
            ? createGuestbookPlaqueTexture(
                opts.guestbookPlaque.visitorName,
                opts.guestbookPlaque.dateLabel,
                opts.guestbookPlaque.message,
                canvasRedrawTasks
              )
            : createItemPlaqueTexture(
                opts.title,
                opts.subtitle,
                canvasRedrawTasks,
                opts.titleStyle,
                opts.subtitleStyle
              )
        );
        plaqueTex.anisotropy = maxAniso;
        if (!isGuestbookPlaque) {
          const plaqueBezel = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.58, 0.44, 0.026)),
            goldMat
          );
          plaqueBezel.position.set(0, -1.29, 0.056);
          frameGroup.add(plaqueBezel);
        }
        const plaqueMesh = new THREE.Mesh(
          registerDisposable(
            new THREE.PlaneGeometry(isGuestbookPlaque ? 2.32 : 1.52, isGuestbookPlaque ? 0.6 : 0.38)
          ),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: plaqueTex,
              emissive: 0xffe6b0,
              emissiveMap: plaqueTex,
              emissiveIntensity: 0.64,
              metalness: 0.14,
              roughness: 0.36,
            })
          )
        );
        plaqueMesh.position.set(0, isGuestbookPlaque ? -1.44 : -1.29, isGuestbookPlaque ? 0.068 : 0.072);
        frameGroup.add(plaqueMesh);

        // Layer 1 clickable hitbox
        const hitbox = new THREE.Mesh(
          registerDisposable(
            new THREE.BoxGeometry(3.0, isGuestbookPlaque ? 3.05 : 2.8, 0.4)
          ),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.position.set(0, isGuestbookPlaque ? -0.25 : -0.15, 0.15);
        hitbox.layers.set(1);
        frameGroup.add(hitbox);

        scene.add(frameGroup);

        const camX = isLeft ? wallX + 3.25 : wallX - 3.25;
        const camPose = new THREE.Vector3(camX, isGuestbookPlaque ? 2.68 : 2.6, z);
        const lookPose = new THREE.Vector3(wallX, isGuestbookPlaque ? 2.95 : 2.85, z);

        const viewAspect = Math.max(0.45, width / Math.max(1, height));
        const wingHalfVertTan = Math.tan(THREE.MathUtils.degToRad(48 / 2));
        const wingDistVert = 1.39 / wingHalfVertTan;
        const wingDistHoriz = 1.54 / (viewAspect * wingHalfVertTan);
        const tourDist = THREE.MathUtils.clamp(
          Math.max(wingDistVert, wingDistHoriz),
          2.95,
          4.15
        );
        const artFaceX = isLeft ? wallX + 0.085 : wallX - 0.085;
        const tourCamX = isLeft ? artFaceX + tourDist : artFaceX - tourDist;
        const tourCamPose = isPaintingsRoom ? new THREE.Vector3(tourCamX, 2.7, z) : camPose;
        const tourLookPose = isPaintingsRoom ? new THREE.Vector3(artFaceX, 2.75, z) : lookPose;

        corridorItemPoses[opts.index] = {
          camPos: camPose,
          lookAt: lookPose,
          tourCamPos: tourCamPose,
          tourLookAt: tourLookPose,
        };

        clickTargets.set(hitbox, {
          itemIndex: opts.index,
          label: opts.title,
          sublabel: opts.hoverHint,
          focusCamPos: camPose,
          focusLookAt: lookPose,
        });
      };

      if (isPaintingsRoom) {
        paintingsList.forEach((p, idx) => {
          const metaParts = [p.artist, p.year].filter(Boolean);
          hangFramedWallItem({
            index: idx,
            title: p.title,
            subtitle: metaParts.join(' · ') || 'Tranh tư liệu lịch sử',
            imageUrl: p.imageUrl,
            hoverHint: 'Nhấn để phóng to & đọc thông tin tác phẩm',
            titleStyle: { fontSize: p.titleFontSize, color: p.titleColor },
            subtitleStyle: { fontSize: p.metaFontSize, color: p.metaColor },
          });
        });
      } else if (isExhibitsRoom) {
        exhibits.forEach((ex, idx) => {
          const metaParts = [ex.accessionCode, ex.era].filter(Boolean);
          hangFramedWallItem({
            index: idx,
            title: ex.title,
            subtitle: metaParts.join(' · ') || ex.manufacturer || 'Hiện vật HTV',
            imageUrl: ex.thumbnailUrl || '',
            hoverHint: 'Nhấn để mở thiết bị 3D xoay 360° & thông số chi tiết',
            titleStyle: ex.textStyles?.title,
            subtitleStyle: ex.textStyles?.accessionCode || ex.textStyles?.meta,
          });
        });
      } else if (isGuestbookRoom) {
        // Ornate 3D Visitor Photobooth Kiosk placed visibly ahead along the left aisle
        const boothGroup = new THREE.Group();
        boothGroup.position.set(-2.35, 0, -3.55);
        boothGroup.rotation.y = 0.72;

        const boothPedestal = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.46, 0.56, 1.05, 18)),
          darkMarbleMat
        );
        boothPedestal.position.y = 0.525;
        boothPedestal.castShadow = !isSoftwareGl;
        boothPedestal.receiveShadow = true;
        boothGroup.add(boothPedestal);

        const boothTrim = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 18)),
          goldMat
        );
        boothTrim.position.y = 1.07;
        boothGroup.add(boothTrim);

        const boothPillar = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.055, 0.07, 0.85, 12)),
          goldMat
        );
        boothPillar.position.y = 1.5;
        boothGroup.add(boothPillar);

        const camHeadFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.95, 0.68, 0.14)),
          goldMat
        );
        camHeadFrame.position.set(0, 2.02, 0);
        camHeadFrame.castShadow = !isSoftwareGl;
        boothGroup.add(camHeadFrame);

        const boothSignTex = registerDisposable(
          createDoorSignTexture(
            'Chụp Ảnh Lưu Niệm',
            'BẤM ĐỂ CHỤP ẢNH & ĐĂNG LỜI NHẮN',
            canvasRedrawTasks
          )
        );
        const camHeadScreen = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(0.84, 0.56)),
          registerDisposable(
            new THREE.MeshBasicMaterial({
              map: boothSignTex,
            })
          )
        );
        camHeadScreen.position.set(0, 2.02, 0.075);
        boothGroup.add(camHeadScreen);

        const lensBarrel = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.09, 0.11, 0.12, 16)),
          darkSteelMat
        );
        lensBarrel.rotation.x = Math.PI / 2;
        lensBarrel.position.set(0, 2.46, 0.04);
        boothGroup.add(lensBarrel);

        const lensGlass = new THREE.Mesh(
          registerDisposable(new THREE.CircleGeometry(0.075, 16)),
          registerDisposable(
            new THREE.MeshBasicMaterial({
              color: 0x38bdf8,
            })
          )
        );
        lensGlass.position.set(0, 2.46, 0.105);
        boothGroup.add(lensGlass);

        const boothHitbox = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.3, 2.6, 0.9)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        boothHitbox.position.set(0, 1.35, 0.05);
        boothHitbox.layers.set(1);
        boothGroup.add(boothHitbox);
        scene.add(boothGroup);

        clickTargets.set(boothHitbox, {
          portal: 'photobooth-open',
          label: 'Chụp Ảnh & Gửi Lời Nhắn',
          sublabel: 'Nhấn để mở máy ảnh và treo ảnh kỷ niệm lên tường',
        });

        if (guestbookEntries.length === 0) {
          const welcomeSamples = [
            {
              title: 'Bức Ảnh Đầu Tiên Chờ Bạn',
              subtitle: 'Nhấn để chụp ảnh & để lại lời nhắn đầu tiên',
              dateLabel: 'Sảnh Lưu Niệm',
              message: 'Bấm để tự chụp ảnh kỷ niệm & gửi lời nhắn đầu tiên tới Bảo tàng Số HTV',
              imageUrl: settings.heroImageUrl || DEFAULT_LOBBY_HISTORY_PAINTINGS[0]?.imageUrl || '',
            },
            {
              title: 'Góc Lưu Bút Khách Tham Quan',
              subtitle: 'Mọi khách ghé thăm sau sẽ thấy ảnh của bạn tại đây',
              dateLabel: 'Bảo tàng Số HTV',
              message: 'Mọi khách ghé thăm sau đều thấy ảnh kèm tên & lời nhắn của bạn trên tường',
              imageUrl: DEFAULT_LOBBY_HISTORY_PAINTINGS[6]?.imageUrl || '',
            },
          ];
          welcomeSamples.forEach((sample, idx) => {
            hangFramedWallItem({
              index: idx,
              title: sample.title,
              subtitle: sample.subtitle,
              imageUrl: sample.imageUrl,
              hoverHint: 'Nhấn để mở máy ảnh và đăng bức ảnh đầu tiên',
              guestbookPlaque: {
                visitorName: sample.title,
                dateLabel: sample.dateLabel,
                message: sample.message,
              },
            });
          });
        } else {
          guestbookEntries.forEach((entry, idx) => {
            const dateLabel = new Date(entry.createdAtMs).toLocaleDateString('vi-VN', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
            });
            hangFramedWallItem({
              index: idx,
              title: entry.visitorName,
              subtitle: `${dateLabel} · "${entry.message}"`,
              imageUrl: entry.photoDataUrl,
              hoverHint: 'Nhấn để phóng to ảnh & đọc trọn vẹn lời nhắn',
              guestbookPlaque: {
                visitorName: entry.visitorName,
                dateLabel,
                message: entry.message,
              },
            });
          });
        }

        if (justPostedGuestbookRef.current && guestbookEntries.length > 0 && corridorItemPoses[0]) {
          justPostedGuestbookRef.current = false;
          corridorFocusCam = corridorItemPoses[0].camPos;
          corridorFocusLook = corridorItemPoses[0].lookAt;
          liveCorridorPoseRef.current.z = corridorItemPoses[0].camPos.z;
        }
      }

      camera.position.set(0, 2.15, corridorCurrentZ);
      camera.lookAt(
        Math.sin(corridorCurrentYaw) * 6.0,
        2.4 + corridorCurrentPitch * 2.5,
        corridorCurrentZ - Math.cos(corridorCurrentYaw) * 6.0
      );
    }

    scene.updateMatrixWorld(true);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ============ RENDER LOOP & INTERACTION ============

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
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
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    let pendingBackdropCaptureAt =
      room === 'lobby' && !persistedLobbyBackdropUrl && !isMobileDevice
        ? performance.now() + 650
        : 0;

    const captureLobbyBackdropSnapshot = () => {
      if (disposed || room !== 'lobby' || isMobileDevice) return;
      try {
        const canvasW = mount.clientWidth || window.innerWidth || 1280;
        const canvasH = Math.max(1, mount.clientHeight || window.innerHeight || 720);
        const aspect = canvasW / canvasH;
        const snapCam = new THREE.PerspectiveCamera(aspect < 1 ? 58 : 50, aspect, 0.2, 120);
        snapCam.position.set(0, 2.75, 11.2);
        snapCam.lookAt(0, 2.35, -3.5);
        snapCam.updateProjectionMatrix();
        renderer.render(scene, snapCam);
        const dataUrl = renderer.domElement.toDataURL('image/jpeg', 0.86);
        if (dataUrl && dataUrl.startsWith('data:image/jpeg')) {
          persistedLobbyBackdropUrl = dataUrl;
          setLobbyBackdropUrl(dataUrl);
        }
      } catch {
        // Fallback procedural museum lobby canvas remains active
      }
    };

    let lastTvVideoTime = -1;
    function requestRender() {
      if (disposed) return;
      if (tvPollTimerId) {
        window.clearTimeout(tvPollTimerId);
        tvPollTimerId = 0;
      }
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        const hadRenderDirty = renderDirty;
        renderDirty = false;
        const now = performance.now();
        const rawDt = Math.max(0.001, (now - lastTickTime) / 1000);
        const dt = Math.min(0.05, rawDt);
        lastTickTime = now;

        if (pendingBackdropCaptureAt > 0 && now >= pendingBackdropCaptureAt && room === 'lobby') {
          pendingBackdropCaptureAt = 0;
          captureLobbyBackdropSnapshot();
        }

        let needsMoreFrames = false;

        if (
          isTvPlaying &&
          settingsRef.current.lobbyTvVisible !== false &&
          tvVideoTex &&
          tvVideoEl &&
          tvVideoEl.readyState >= 2
        ) {
          const curTvTime = tvVideoEl.currentTime;
          if (curTvTime !== lastTvVideoTime) {
            lastTvVideoTime = curTvTime;
            tvVideoTex.needsUpdate = true;
          }
        }

        if (ledMarqueeTexRef && room === 'lobby') {
          ledMarqueeTexRef.offset.x =
            (ledMarqueeTexRef.offset.x + Math.min(0.08, rawDt) * ledMarqueeScrollSpeed) % 1;
        }

        if (doorAnim) {
          doorAnim.elapsed += Math.min(0.12, rawDt);
          const rawT = Math.min(1, doorAnim.elapsed / doorAnim.duration);
          // Smoothstep pacing for an unhurried, steady museum stroll into the room
          const easeT = rawT * rawT * (3 - 2 * rawT);

          // Smoothly match Lobby FOV (52 -> 48), background, fog, & ambient lighting so handoff is 100% seamless
          const nextFov = THREE.MathUtils.lerp(52, 48, easeT);
          if (Math.abs(camera.fov - nextFov) > 0.02) {
            camera.fov = nextFov;
            camera.updateProjectionMatrix();
          }
          applyHallLighting(settingsRef.current, easeT);

          const u = 1 - easeT;
          const w0 = u * u * u;
          const w1 = 3 * u * u * easeT;
          const w2 = 3 * u * easeT * easeT;
          const w3 = easeT * easeT * easeT;
          camera.position.set(
            w0 * doorAnim.camP0.x + w1 * doorAnim.camP1.x + w2 * doorAnim.camP2.x + w3 * doorAnim.camP3.x,
            w0 * doorAnim.camP0.y + w1 * doorAnim.camP1.y + w2 * doorAnim.camP2.y + w3 * doorAnim.camP3.y,
            w0 * doorAnim.camP0.z + w1 * doorAnim.camP1.z + w2 * doorAnim.camP2.z + w3 * doorAnim.camP3.z
          );

          const lw0 = u * u;
          const lw1 = 2 * u * easeT;
          const lw2 = easeT * easeT;
          _lookGoal.set(
            lw0 * doorAnim.lookP0.x + lw1 * doorAnim.lookP1.x + lw2 * doorAnim.lookP2.x,
            lw0 * doorAnim.lookP0.y + lw1 * doorAnim.lookP1.y + lw2 * doorAnim.lookP2.y,
            lw0 * doorAnim.lookP0.z + lw1 * doorAnim.lookP1.z + lw2 * doorAnim.lookP2.z
          );
          camera.lookAt(_lookGoal);

          if (rawT >= 1) {
            const nextRoom = doorAnim.target;
            doorAnim = null;
            if (isTvPlaying && !persistedLobbyTvState.userStopped) {
              setLobbyTvKeepAlive(true);
            }
            onRoomChangeRef.current(nextRoom, -0.6);
          } else {
            needsMoreFrames = true;
          }
        } else if (lobbyWalkAnim) {
          lobbyWalkAnim.elapsed += Math.min(0.1, rawDt);
          const rawT = Math.min(1, lobbyWalkAnim.elapsed / lobbyWalkAnim.duration);
          const easeT = rawT * rawT * (3 - 2 * rawT);

          const u = 1 - easeT;
          const w0 = u * u * u;
          const w1 = 3 * u * u * easeT;
          const w2 = 3 * u * easeT * easeT;
          const w3 = easeT * easeT * easeT;
          camera.position.set(
            w0 * lobbyWalkAnim.camP0.x + w1 * lobbyWalkAnim.camP1.x + w2 * lobbyWalkAnim.camP2.x + w3 * lobbyWalkAnim.camP3.x,
            w0 * lobbyWalkAnim.camP0.y + w1 * lobbyWalkAnim.camP1.y + w2 * lobbyWalkAnim.camP2.y + w3 * lobbyWalkAnim.camP3.y,
            w0 * lobbyWalkAnim.camP0.z + w1 * lobbyWalkAnim.camP1.z + w2 * lobbyWalkAnim.camP2.z + w3 * lobbyWalkAnim.camP3.z
          );

          const lw0 = u * u;
          const lw1 = 2 * u * easeT;
          const lw2 = easeT * easeT;
          _lookGoal.set(
            lw0 * lobbyWalkAnim.lookP0.x + lw1 * lobbyWalkAnim.lookP1.x + lw2 * lobbyWalkAnim.lookP2.x,
            lw0 * lobbyWalkAnim.lookP0.y + lw1 * lobbyWalkAnim.lookP1.y + lw2 * lobbyWalkAnim.lookP2.y,
            lw0 * lobbyWalkAnim.lookP0.z + lw1 * lobbyWalkAnim.lookP1.z + lw2 * lobbyWalkAnim.lookP2.z
          );
          if (controls) {
            controls.target.copy(_lookGoal);
          }
          camera.lookAt(_lookGoal);

          if (rawT >= 1) {
            const arrivedIdx = lobbyWalkAnim.onArriveIndex;
            lobbyWalkAnim = null;
            if (controls) {
              controls.enabled = true;
              controls.update();
            }
            setFocusedLobbyPaintingIdx(arrivedIdx);
          } else {
            needsMoreFrames = true;
          }
        } else if (room === 'lobby') {
          if (lobbyGlideGoal && controls) {
            const lobbyLambda = isGuidedTourActiveRef.current ? 2.2 : 5.5;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, lobbyGlideGoal.camPos.x, lobbyLambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, lobbyGlideGoal.camPos.y, lobbyLambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, lobbyGlideGoal.camPos.z, lobbyLambda, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, lobbyGlideGoal.targetPos.x, lobbyLambda, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, lobbyGlideGoal.targetPos.y, lobbyLambda, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, lobbyGlideGoal.targetPos.z, lobbyLambda, dt);
            if (
              camera.position.distanceTo(lobbyGlideGoal.camPos) < 0.04 &&
              controls.target.distanceTo(lobbyGlideGoal.targetPos) < 0.04
            ) {
              lobbyGlideGoal = null;
            } else {
              needsMoreFrames = true;
            }
          }
          if (controls) {
            const changed = controls.update();
            if (changed) needsMoreFrames = true;
          }
        } else if (returnAnim) {
          returnAnim.elapsed += Math.min(0.1, rawDt);
          const rawT = Math.min(1, returnAnim.elapsed / returnAnim.duration);
          const easeT = rawT * rawT * (3 - 2 * rawT);

          const nextFov = THREE.MathUtils.lerp(48, 52, easeT);
          if (Math.abs(camera.fov - nextFov) > 0.02) {
            camera.fov = nextFov;
            camera.updateProjectionMatrix();
          }
          applyHallLighting(settingsRef.current, 1 - easeT);

          const curZ = THREE.MathUtils.lerp(returnAnim.startZ, returnAnim.endZ, easeT);
          const curYaw = THREE.MathUtils.lerp(returnAnim.startYaw, returnAnim.endYaw, easeT);
          const curPitch = THREE.MathUtils.lerp(returnAnim.startPitch, 0, easeT);
          camera.position.set(0, 2.18, curZ);
          _camGoal.set(
            Math.sin(curYaw) * 6.0,
            2.38 + curPitch * 2.5,
            curZ - Math.cos(curYaw) * 6.0
          );
          camera.lookAt(_camGoal);

          if (rawT >= 1) {
            const exitRoom = returnAnim.fromRoom;
            returnAnim = null;
            pendingLobbyReturnFromRef.current = exitRoom;
            onRoomChangeRef.current('lobby', 1.8);
          } else {
            needsMoreFrames = true;
          }
        } else {
          const camEyeY = 2.15;
          const camLookY = 2.4;
          if (corridorFocusCam && corridorFocusLook) {
            const isGentlePaintings = isGuidedTourActiveRef.current && room === 'paintings';
            const posLambda = isGentlePaintings
              ? 1.15
              : isGuidedTourActiveRef.current
              ? 1.8
              : 5.5;
            const lookLambda = isGentlePaintings
              ? 1.25
              : isGuidedTourActiveRef.current
              ? 2.0
              : 6.5;

            camera.position.x = THREE.MathUtils.damp(camera.position.x, corridorFocusCam.x, posLambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, corridorFocusCam.y, posLambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, corridorFocusCam.z, posLambda, dt);

            const tgtDx = corridorFocusLook.x - corridorFocusCam.x;
            const tgtDy = corridorFocusLook.y - corridorFocusCam.y;
            const tgtDz = corridorFocusLook.z - corridorFocusCam.z;
            const targetYaw = Math.atan2(tgtDx, -tgtDz);
            const targetPitch = Math.atan2(tgtDy, Math.max(0.1, Math.hypot(tgtDx, tgtDz)));

            if (corridorFocusYaw === null || corridorFocusPitch === null) {
              corridorFocusYaw = targetYaw;
              corridorFocusPitch = targetPitch;
            } else {
              let diffYaw = targetYaw - corridorFocusYaw;
              diffYaw = Math.atan2(Math.sin(diffYaw), Math.cos(diffYaw));
              // If turning 180 deg between opposite walls, always pan gently via the front of the hall (yaw 0)
              if (Math.abs(Math.abs(diffYaw) - Math.PI) < 0.08) {
                diffYaw = corridorFocusYaw <= 0 ? Math.PI : -Math.PI;
              }
              corridorFocusYaw = THREE.MathUtils.damp(
                corridorFocusYaw,
                corridorFocusYaw + diffYaw,
                lookLambda,
                dt
              );
              corridorFocusPitch = THREE.MathUtils.damp(
                corridorFocusPitch,
                targetPitch,
                lookLambda,
                dt
              );
            }

            const cosP = Math.cos(corridorFocusPitch);
            _lookGoal.set(
              camera.position.x + Math.sin(corridorFocusYaw) * cosP * 5.0,
              camera.position.y + Math.sin(corridorFocusPitch) * 5.0,
              camera.position.z - Math.cos(corridorFocusYaw) * cosP * 5.0
            );
            camera.lookAt(_lookGoal);
            corridorCurrentZ = camera.position.z;
            corridorTargetZ = camera.position.z;

            const remYaw = Math.abs(Math.atan2(Math.sin(targetYaw - corridorFocusYaw), Math.cos(targetYaw - corridorFocusYaw)));
            const remPitch = Math.abs(targetPitch - corridorFocusPitch);
            if (
              camera.position.distanceTo(corridorFocusCam) > 0.025 ||
              remYaw > 0.008 ||
              remPitch > 0.008
            ) {
              needsMoreFrames = true;
            }
          } else {
            corridorCurrentZ = THREE.MathUtils.damp(corridorCurrentZ, corridorTargetZ, 7.5, dt);
            corridorCurrentYaw = THREE.MathUtils.damp(corridorCurrentYaw, corridorTargetYaw, 8.0, dt);
            corridorCurrentPitch = THREE.MathUtils.damp(
              corridorCurrentPitch,
              corridorTargetPitch,
              8.0,
              dt
            );
            liveCorridorPoseRef.current = {
              room,
              z: corridorTargetZ,
              yaw: corridorTargetYaw,
              pitch: corridorTargetPitch,
            };

            camera.position.set(0, camEyeY, corridorCurrentZ);
            _camGoal.set(
              Math.sin(corridorCurrentYaw) * 6.0,
              camLookY + corridorCurrentPitch * 2.5,
              corridorCurrentZ - Math.cos(corridorCurrentYaw) * 6.0
            );
            camera.lookAt(_camGoal);

            accentPoint.position.set(0, 5.8, corridorCurrentZ - 3.0);

            if (
              Math.abs(corridorCurrentZ - corridorTargetZ) > 0.015 ||
              Math.abs(corridorCurrentYaw - corridorTargetYaw) > 0.004 ||
              Math.abs(corridorCurrentPitch - corridorTargetPitch) > 0.004
            ) {
              needsMoreFrames = true;
            }
          }
        }

        renderer.render(scene, camera);

        const tvActivelyAnimating =
          isTvPlaying &&
          settingsRef.current.lobbyTvVisible !== false &&
          Boolean(tvVideoEl && !tvVideoEl.paused && !tvVideoEl.ended);
        const marqueeActivelyAnimating = Boolean(ledMarqueeTexRef && room === 'lobby');

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (renderDirty || hadRenderDirty || needsMoreFrames) {
            requestRender();
          } else if (tvActivelyAnimating || marqueeActivelyAnimating) {
            if (isSoftwareGl) {
              tvPollTimerId = window.setTimeout(requestRender, 65);
            } else if (isLegacyIos) {
              tvPollTimerId = window.setTimeout(requestRender, 30);
            } else {
              // Pace stationary ambient TV/marquee cleanly around 30 FPS on rAF so GPU never chokes or freezes frames
              const elapsedSinceRender = performance.now() - now;
              const waitMs = Math.max(0, 28 - elapsedSinceRender);
              if (waitMs > 4) {
                tvPollTimerId = window.setTimeout(requestRender, Math.round(waitMs));
              } else {
                requestRender();
              }
            }
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    if (controls) {
      controls.addEventListener('change', requestRender);
    }

    const avoidLobbyObstacles = (pt: THREE.Vector3, sideHint: number) => {
      // Keep curved walk clear of the central vitrine & velvet perimeter (centered at 0, -1.4)
      const dxVit = pt.x;
      const dzVit = pt.z + 1.4;
      const vitDist = Math.hypot(dxVit, dzVit);
      if (vitDist < 6.0) {
        const scale = vitDist > 0.05 ? 6.0 / vitDist : 1;
        pt.x = vitDist > 0.05 ? dxVit * scale : (sideHint >= 0 ? 6.0 : -6.0);
        pt.z = -1.4 + (vitDist > 0.05 ? dzVit * scale : 0);
      }
      // Keep curved walk clear of the grand 16:9 Lobby TV console (when visible)
      if (settingsRef.current.lobbyTvVisible !== false) {
        const dxTv = pt.x - 9.6;
        const dzTv = pt.z + 1.8;
        const tvDist = Math.hypot(dxTv, dzTv);
        if (tvDist < 3.4) {
          const scale = tvDist > 0.05 ? 3.4 / tvDist : 1;
          pt.x = 9.6 + (tvDist > 0.05 ? dxTv * scale : -3.4);
          pt.z = -1.8 + (tvDist > 0.05 ? dzTv * scale : 0);
        }
      }
      // Keep inside rotunda perimeter
      const rad = Math.hypot(pt.x, pt.z);
      if (rad > 17.2) {
        const s = 17.2 / rad;
        pt.x *= s;
        pt.z *= s;
      }
    };

    const startLobbyWalk = (
      targetCamPos: THREE.Vector3,
      targetLookAt: THREE.Vector3,
      onArriveIndex: number | null
    ) => {
      if (room !== 'lobby' || doorAnim) return;
      lobbyGlideGoal = null;
      if (controls) controls.enabled = false;
      if (onArriveIndex === null) {
        setFocusedLobbyPaintingIdx(null);
      }

      const camP0 = camera.position.clone();
      const camP3 = targetCamPos.clone();
      const sideHint = camP0.x + camP3.x >= 0 ? 1 : -1;
      const camP1 = camP0.clone().lerp(camP3, 0.35);
      const camP2 = camP0.clone().lerp(camP3, 0.68);
      camP1.y = THREE.MathUtils.lerp(camP0.y, camP3.y, 0.45);
      camP2.y = THREE.MathUtils.lerp(camP0.y, camP3.y, 0.8);
      avoidLobbyObstacles(camP1, sideHint);
      avoidLobbyObstacles(camP2, sideHint);

      const lookP0 = controls ? controls.target.clone() : new THREE.Vector3(0, 2.1, -2.5);
      const lookP2 = targetLookAt.clone();
      const lookP1 = lookP0.clone().lerp(lookP2, 0.55);

      const dist = camP0.distanceTo(camP1) + camP1.distanceTo(camP2) + camP2.distanceTo(camP3);
      const walkDuration = isGuidedTourActiveRef.current
        ? THREE.MathUtils.clamp(dist / 4.0, 2.3, 4.2)
        : THREE.MathUtils.clamp(dist / 8.5, 1.15, 2.45);

      lobbyWalkAnim = {
        elapsed: 0,
        duration: walkDuration,
        camP0,
        camP1,
        camP2,
        camP3,
        lookP0,
        lookP1,
        lookP2,
        onArriveIndex,
      };
      requestRender();
    };

    const startDoorTransition = (target: SideRoom) => {
      if (room !== 'lobby' || doorAnim) return;
      if (!persistedLobbyBackdropUrl) {
        pendingBackdropCaptureAt = 0;
        captureLobbyBackdropSnapshot();
        renderer.render(scene, camera);
      }
      if (!persistedLobbyTvState.userStopped && isTvPlaying) {
        setLobbyTvKeepAlive(true);
      }
      onSideRoomEnterStartRef.current?.(target);
      lobbyGlideGoal = null;
      lobbyWalkAnim = null;
      setFocusedLobbyPaintingIdx(null);
      if (controls) controls.enabled = false;
      const targetHit = Array.from(clickTargets.values()).find((t) => t.portal === target);
      if (!targetHit || !targetHit.focusCamPos || !targetHit.focusLookAt) {
        if (isTvPlaying && !persistedLobbyTvState.userStopped) {
          setLobbyTvKeepAlive(true);
        }
        onRoomChangeRef.current(target, -0.6);
        return;
      }
      const camP0 = camera.position.clone();
      const camP2 = targetHit.focusCamPos.clone();
      const camP3 = targetHit.focusLookAt.clone();
      const camP1 = camP0.clone().lerp(camP2, 0.55);

      avoidLobbyObstacles(camP1, target === 'exhibits' ? 1 : -1);

      const forwardDir = camP3.clone().sub(camP2).normalize();
      const lookP0 = controls ? controls.target.clone() : new THREE.Vector3(0, 2.2, -2.5);
      const lookP1 = camP2.clone().addScaledVector(forwardDir, 9.0);
      lookP1.y = 2.38;
      const lookP2 = camP3.clone().addScaledVector(forwardDir, 6.0);
      lookP2.y = 2.4;

      const travelDist = camP0.distanceTo(camP2) + camP2.distanceTo(camP3);
      const walkDuration = isGuidedTourActiveRef.current
        ? THREE.MathUtils.clamp(travelDist / 4.8, 3.2, 4.8)
        : THREE.MathUtils.clamp(travelDist / 9.0, 2.3, 3.6);

      doorAnim = {
        target,
        elapsed: 0,
        duration: walkDuration,
        camP0,
        camP1,
        camP2,
        camP3,
        lookP0,
        lookP1,
        lookP2,
      };
      requestRender();
    };

    const startReturnToLobbyTransition = () => {
      if (room === 'lobby' || returnAnim) return;
      corridorFocusCam = null;
      corridorFocusLook = null;
      corridorFocusYaw = null;
      corridorFocusPitch = null;
      setHoveredTarget(null);
      setActivePaintingModal(null);
      setPhotoBoothOpen(false);
      setGuestbookListOpen(false);
      onLobbyReturnStartRef.current?.();

      const endZ = 3.25;
      const targetReturnYaw = corridorCurrentYaw >= 0 ? Math.PI : -Math.PI;
      const travelDist =
        Math.abs(endZ - corridorCurrentZ) +
        Math.abs(targetReturnYaw - corridorCurrentYaw) * 1.6;

      returnAnim = {
        fromRoom: room,
        elapsed: 0,
        duration: THREE.MathUtils.clamp(travelDist / 3.4, 1.8, 2.75),
        startZ: corridorCurrentZ,
        endZ,
        startYaw: corridorCurrentYaw,
        endYaw: targetReturnYaw,
        startPitch: corridorCurrentPitch,
      };
      requestRender();
    };

    if (hallActionsRef) {
      hallActionsRef.current = {
        enterRoomSlowly: (target: SideRoom) => {
          if (room !== 'lobby' || doorAnim) return false;
          startDoorTransition(target);
          return true;
        },
        returnToLobbySlowly: () => {
          if (room === 'lobby' || returnAnim) return false;
          startReturnToLobbyTransition();
          return true;
        },
        focusLobbyOverview: () => {
          if (room !== 'lobby') return;
          setActivePaintingModal(null);
          setFocusedLobbyPaintingIdx(null);
          startLobbyWalk(new THREE.Vector3(0, 3.65, 13.5), new THREE.Vector3(0, 2.1, -2.5), null);
        },
        focusLobbyVitrine: () => {
          if (room !== 'lobby') return;
          setActivePaintingModal(null);
          setFocusedLobbyPaintingIdx(null);
          startLobbyWalk(new THREE.Vector3(0, 2.45, 5.15), new THREE.Vector3(0, 1.52, -1.4), null);
        },
        focusLobbyTv: () => {
          if (room !== 'lobby' || !tvFocusCamPos || !tvFocusLookPos) return;
          setActivePaintingModal(null);
          setFocusedLobbyPaintingIdx(null);
          startLobbyWalk(tvFocusCamPos.clone(), tvFocusLookPos.clone(), null);
        },
        focusLobbyPainting: (index: number) => {
          if (room !== 'lobby') return;
          setActivePaintingModal(null);
          const pose = lobbyPaintingPoses[index];
          if (!pose) return;
          const camPos =
            isGuidedTourActiveRef.current && pose.tourCamPos ? pose.tourCamPos : pose.camPos;
          const lookAt =
            isGuidedTourActiveRef.current && pose.tourLookAt ? pose.tourLookAt : pose.lookAt;
          startLobbyWalk(camPos, lookAt, index);
        },
        closeModals: () => {
          setActivePaintingModal(null);
          setPhotoBoothOpen(false);
          setGuestbookListOpen(false);
          setLobbyGuideOpen(false);
          setFocusedLobbyPaintingIdx(null);
        },
        focusCorridorItem: (index: number) => {
          if (room === 'lobby' || returnAnim) return;
          setActivePaintingModal(null);
          const pose = corridorItemPoses[index];
          if (!pose) return;
          if (corridorFocusYaw === null || corridorFocusPitch === null) {
            const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
            corridorFocusYaw = Math.atan2(fwd.x, -fwd.z);
            corridorFocusPitch = Math.atan2(fwd.y, Math.max(0.1, Math.hypot(fwd.x, fwd.z)));
          }
          const camPos =
            isGuidedTourActiveRef.current && pose.tourCamPos ? pose.tourCamPos : pose.camPos;
          const lookAt =
            isGuidedTourActiveRef.current && pose.tourLookAt ? pose.tourLookAt : pose.lookAt;
          corridorFocusCam = camPos;
          corridorFocusLook = lookAt;
          liveCorridorPoseRef.current.z = camPos.z;
          requestRender();
        },
        focusPhotobooth: () => {
          if (room !== 'guestbook' || returnAnim) return;
          setActivePaintingModal(null);
          const targetCam = new THREE.Vector3(-0.28, 1.86, -1.18);
          const targetLook = new THREE.Vector3(-2.35, 1.72, -3.55);
          if (corridorFocusYaw === null || corridorFocusPitch === null) {
            const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
            corridorFocusYaw = Math.atan2(fwd.x, -fwd.z);
            corridorFocusPitch = Math.atan2(fwd.y, Math.max(0.1, Math.hypot(fwd.x, fwd.z)));
          }
          corridorFocusCam = targetCam;
          corridorFocusLook = targetLook;
          liveCorridorPoseRef.current.z = -1.18;
          requestRender();
        },
        openPhotobooth: () => {
          if (room !== 'guestbook') return;
          setActivePaintingModal(null);
          setGuestbookListOpen(false);
          setPhotoBoothOpen(true);
        },
        setLobbyTvPlaying: (playing: boolean) => {
          if (room !== 'lobby') return;
          tvSetPlayingFn(playing);
        },
      };
    }

    corridorControlRef.current = {
      moveStep: (deltaZ: number) => {
        if (returnAnim) return;
        corridorFocusCam = null;
        corridorFocusLook = null;
        corridorFocusYaw = null;
        corridorFocusPitch = null;
        corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, corridorTargetZ + deltaZ));
        liveCorridorPoseRef.current.z = corridorTargetZ;
        requestRender();
      },
      lookStep: (deltaYaw: number) => {
        if (returnAnim) return;
        corridorFocusCam = null;
        corridorFocusLook = null;
        corridorFocusYaw = null;
        corridorFocusPitch = null;
        corridorTargetYaw = Math.max(-1.45, Math.min(1.45, corridorTargetYaw + deltaYaw));
        liveCorridorPoseRef.current.yaw = corridorTargetYaw;
        requestRender();
      },
      focusItem: (index: number) => {
        if (returnAnim) return;
        const pose = corridorItemPoses[index];
        if (!pose) return;
        if (corridorFocusYaw === null || corridorFocusPitch === null) {
          const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
          corridorFocusYaw = Math.atan2(fwd.x, -fwd.z);
          corridorFocusPitch = Math.atan2(fwd.y, Math.max(0.1, Math.hypot(fwd.x, fwd.z)));
        }
        corridorFocusCam = pose.camPos;
        corridorFocusLook = pose.lookAt;
        liveCorridorPoseRef.current.z = pose.camPos.z;
        requestRender();
      },
      focusLobbyPainting: (index: number) => {
        const pose = lobbyPaintingPoses[index];
        if (!pose) return;
        startLobbyWalk(pose.camPos, pose.lookAt, index);
      },
      resetLobbyView: () => {
        startLobbyWalk(new THREE.Vector3(0, 3.65, 13.5), new THREE.Vector3(0, 2.1, -2.5), null);
      },
      triggerDoor: startDoorTransition,
      triggerReturnToLobby: startReturnToLobbyTransition,
      toggleLobbyTv: () => tvToggleFn(),
      getCurrentZ: () => corridorTargetZ,
    };

    hallLightingRef.current = {
      apply: (nextSettings: MuseumSettings) => {
        if (disposed) return;
        applyHallLighting(nextSettings);
        requestRender();
      },
    };

    const rayTargets = Array.from(clickTargets.keys());
    let pointerDownPos = { x: 0, y: 0 };
    let isDraggingCorridor = false;
    let lastDragPos = { x: 0, y: 0 };
    let lastHoverTime = 0;

    const getRaycastHit = (clientX: number, clientY: number): ClickTarget | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.layers.set(1);
      _raycaster.setFromCamera(_pointer, camera);
      const hits = _raycaster.intersectObjects(rayTargets, false);
      if (hits.length === 0) return null;
      return clickTargets.get(hits[0].object) || null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      if (room !== 'lobby') {
        isDraggingCorridor = true;
        lastDragPos = { x: e.clientX, y: e.clientY };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (room !== 'lobby' && isDraggingCorridor) {
        const dx = e.clientX - lastDragPos.x;
        const dy = e.clientY - lastDragPos.y;
        lastDragPos = { x: e.clientX, y: e.clientY };
        corridorFocusCam = null;
        corridorFocusLook = null;
        corridorFocusYaw = null;
        corridorFocusPitch = null;
        corridorTargetYaw = Math.max(-1.48, Math.min(1.48, corridorTargetYaw - dx * 0.0045));
        corridorTargetPitch = Math.max(-0.34, Math.min(0.38, corridorTargetPitch + dy * 0.0025));
        if (Math.abs(dy) > 1.5 && e.pointerType === 'touch') {
          corridorTargetZ = Math.max(
            minCorridorZ,
            Math.min(maxCorridorZ, corridorTargetZ - dy * 0.018)
          );
        }
        liveCorridorPoseRef.current = {
          room,
          z: corridorTargetZ,
          yaw: corridorTargetYaw,
          pitch: corridorTargetPitch,
        };
        requestRender();
        return;
      }

      const now = performance.now();
      if (now - lastHoverTime < 40) return;
      lastHoverTime = now;

      const hit = getRaycastHit(e.clientX, e.clientY);
      if (hit) {
        renderer.domElement.style.cursor = 'pointer';
        setHoveredTarget({
          label: hit.label,
          sublabel: hit.sublabel,
          x: e.clientX,
          y: e.clientY,
        });
      } else {
        renderer.domElement.style.cursor = 'grab';
        setHoveredTarget(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      isDraggingCorridor = false;
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 8) return;

      const hit = getRaycastHit(e.clientX, e.clientY);
      if (!hit) return;

      if (hit.portal === 'paintings' || hit.portal === 'exhibits' || hit.portal === 'guestbook') {
        setHoveredTarget(null);
        startDoorTransition(hit.portal);
      } else if (hit.portal === 'tv-toggle') {
        setFocusedLobbyPaintingIdx(null);
        tvToggleFn();
      } else if (hit.portal === 'photobooth-open') {
        setHoveredTarget(null);
        setPhotoBoothOpen(true);
      } else if (hit.portal === 'back-lobby') {
        setHoveredTarget(null);
        startReturnToLobbyTransition();
      } else if (typeof hit.lobbyHistoryIndex === 'number') {
        setHoveredTarget(null);
        const idx = hit.lobbyHistoryIndex;
        if (
          focusedLobbyPaintingIdxRef.current === idx ||
          !hit.focusCamPos ||
          !hit.focusLookAt
        ) {
          setActivePaintingModal({ source: 'lobby', index: idx });
        } else {
          startLobbyWalk(hit.focusCamPos, hit.focusLookAt, idx);
        }
      } else if (hit.exhibitItem) {
        if (room === 'lobby' && isTvPlaying && tvVideoEl && tvVideoEl.muted) {
          tvVideoEl.muted = false;
          isTvAutoMutedPending = false;
          clearLobbyTvAutoUnmute();
        }
        onSelectExhibitRef.current(
          hit.exhibitItem,
          room === 'lobby' ? 1.8 : corridorTargetZ
        );
      } else if (typeof hit.itemIndex === 'number') {
        if (room === 'paintings') {
          const idx = hit.itemIndex;
          corridorControlRef.current?.focusItem(idx);
          setActivePaintingModal({ source: 'wing', index: idx });
        } else if (room === 'exhibits') {
          const selected = exhibits[hit.itemIndex];
          if (selected) {
            onSelectExhibitRef.current(selected, corridorTargetZ);
          }
        } else if (room === 'guestbook') {
          if (guestbookEntries.length === 0) {
            setPhotoBoothOpen(true);
          } else {
            const idx = hit.itemIndex;
            corridorControlRef.current?.focusItem(idx);
            setActivePaintingModal({ source: 'guestbook', index: idx });
          }
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (room === 'lobby') return;
      e.preventDefault();
      corridorFocusCam = null;
      corridorFocusLook = null;
      corridorFocusYaw = null;
      corridorFocusPitch = null;
      const delta = e.deltaY * 0.008;
      corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, corridorTargetZ - delta));
      liveCorridorPoseRef.current.z = corridorTargetZ;
      requestRender();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (room === 'lobby') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        corridorControlRef.current?.moveStep(-1.8);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        corridorControlRef.current?.moveStep(1.8);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        corridorControlRef.current?.lookStep(-0.35);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        corridorControlRef.current?.lookStep(0.35);
      }
    };

    const onResize = () => {
      const w = mount.clientWidth || window.innerWidth;
      const h = mount.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };

    const onVisibilityChange = () => {
      if (document.hidden || disposed) return;
      const gl = renderer.getContext();
      if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        setWebglLost(true);
        return;
      }
      ensureEnvironmentMap();
      applyHallLighting(settingsRef.current, room === 'lobby' ? 0 : 1);
      renderer.shadowMap.needsUpdate = true;
      requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (autoStartLobbyTv) {
      if (deferLobbyTvRef.current) {
        pendingDeferredTvStartRef.current = autoStartLobbyTv;
      } else {
        autoStartLobbyTv();
      }
      autoStartLobbyTv = null;
    }

    // Ensure exact room lighting is applied right before the first synchronous frame
    applyHallLighting(settingsRef.current, room === 'lobby' ? 0 : 1);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    requestRender();

    const safetyTimers: number[] = [
      window.setTimeout(() => {
        if (!disposed) {
          applyHallLighting(settingsRef.current, room === 'lobby' ? 0 : 1);
          renderer.shadowMap.needsUpdate = true;
          requestRender();
        }
      }, 80),
      window.setTimeout(() => {
        if (!disposed) requestRender();
      }, 260),
      window.setTimeout(() => {
        if (!disposed) requestRender();
      }, 650),
    ];

    if (isMobileDevice) {
      safetyTimers.push(
        window.setTimeout(() => {
          if (disposed) return;
          glbQueueReady = true;
          runGlbQueue();
        }, 280)
      );
    }

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void Promise.all([
        document.fonts.load('700 68px "Cormorant Garamond"').catch(() => []),
        document.fonts.load('600 26px "Cormorant Garamond"').catch(() => []),
        document.fonts.load('500 19px "Plus Jakarta Sans"').catch(() => []),
        document.fonts.ready,
      ]).then(() => {
        if (disposed) return;
        canvasRedrawTasks.forEach((fn) => fn());
        requestRender();
      });
    }

    return () => {
      disposed = true;
      safetyTimers.forEach((tid) => window.clearTimeout(tid));
      glbAbortController.abort();
      cancelAnimationFrame(frameId);
      if (tvPollTimerId) {
        window.clearTimeout(tvPollTimerId);
        tvPollTimerId = 0;
      }
      corridorControlRef.current = null;
      hallLightingRef.current = null;
      pendingDeferredTvStartRef.current = null;
      if (hallActionsRef) {
        hallActionsRef.current = null;
      }
      cancelTvVolumeFadeFn();
      if (tvVideoEl) {
        tvVideoEl.onerror = null;
        tvVideoEl.onloadeddata = null;
        tvVideoEl.onplaying = null;
        tvVideoEl.ontimeupdate = null;
        tvVideoEl.onwaiting = null;
        tvVideoEl.onstalled = null;
        tvVideoEl.onended = null;
        if (Number.isFinite(tvVideoEl.currentTime)) {
          persistedLobbyTvState.currentTime = tvVideoEl.currentTime;
        }
        persistedLobbyTvState.url = lobbyResolvedTvUrlForCleanup;
        persistedLobbyTvState.pausedForSideRoom = false;
        // Keep Lobby TV video & audio playing continuously across all rooms & 360° viewer
        setLobbyTvKeepAlive(true);
        tvVideoEl = null;
      }
      if (tvVideoTex) {
        tvVideoTex.dispose();
        tvVideoTex = null;
      }
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls?.dispose();
      scene.traverse((obj) => {
        if (obj.userData?.__sharedVitrineAsset) return;
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !mesh.geometry.userData?.__sharedVitrineAsset) {
          mesh.geometry.dispose();
        }
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m.userData?.__sharedVitrineAsset) continue;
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
          }
        }
      });
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
    };
  }, [room, sceneRecoveryKey, sceneDataKey]);

  useEffect(() => {
    hallLightingRef.current?.apply(settings);
  }, [
    settings,
    settings.lightingPreset,
    settings.lightingExposure,
    settings.lightingKeyIntensity,
    settings.lightingAmbientIntensity,
    settings.lightingWarmth,
    settings.vitrineLightingPreset,
    settings.vitrineSpotIntensity,
    settings.vitrineModelReflection,
    settings.vitrineInnerFill,
    settings.vitrineGlassOpacity,
    settings.vitrineWarmth,
  ]);

  const guestbookAsPaintings: GalleryPainting[] = useMemo(
    () =>
      guestbookEntries.map((entry) => ({
        title: entry.visitorName,
        artist: new Date(entry.createdAtMs).toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        year: '',
        caption: entry.message,
        imageUrl: entry.photoDataUrl,
        driveFileId: '',
      })),
    [guestbookEntries]
  );

  const modalCollection =
    activePaintingModal?.source === 'lobby'
      ? lobbyHistoryList
      : activePaintingModal?.source === 'guestbook'
      ? guestbookAsPaintings
      : paintingsList;
  const activePainting =
    activePaintingModal !== null
      ? modalCollection[activePaintingModal.index] || null
      : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#1b140f]">
      <div ref={containerRef} className="h-full w-full" />

      {hoveredTarget &&
        activePaintingModal === null &&
        !photoBoothOpen &&
        !guestbookListOpen &&
        !lobbyGuideOpen && (
        <div
          className="pointer-events-none fixed z-20 hidden sm:block max-w-xs -translate-x-1/2 -translate-y-full rounded-lg border border-amber-500/40 bg-[#14100d]/95 px-3.5 py-2 text-center shadow-2xl"
          style={{
            left: Math.max(130, Math.min(window.innerWidth - 130, hoveredTarget.x)),
            top: Math.max(84, hoveredTarget.y - 16),
          }}
        >
          <p className="font-editorial text-sm font-semibold text-amber-100">{hoveredTarget.label}</p>
          {hoveredTarget.sublabel && (
            <p className="mt-0.5 text-[11px] text-amber-300/85">{hoveredTarget.sublabel}</p>
          )}
        </div>
      )}

      {webglLost && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#130f0c]/95 p-6 text-center">
          <div className="max-w-md rounded-2xl border border-amber-500/30 bg-[#1c1612] p-6 space-y-3">
            <h3 className="font-editorial text-xl font-semibold text-amber-100">
              Không gian 3D đang tạm nghỉ
            </h3>
            <p className="text-xs text-stone-300">
              Trình duyệt vừa giải phóng bộ nhớ đồ họa. Bạn có thể khôi phục hoặc chuyển phòng ngay bên dưới.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const r = rendererRef.current;
                  try {
                    r?.getContext()?.getExtension('WEBGL_lose_context')?.restoreContext();
                  } catch {
                    // ignore
                  }
                  setWebglLost(false);
                  setSceneRecoveryKey((k) => k + 1);
                }}
                className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
              >
                Khôi phục không gian 3D
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebglLost(false);
                  onRoomChange('paintings', -0.6);
                }}
                className="rounded-lg border border-amber-500/40 bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-100"
              >
                {settings.leftHallTitle}
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebglLost(false);
                  onRoomChange('exhibits', -0.6);
                }}
                className="rounded-lg border border-amber-500/40 bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-100"
              >
                {settings.rightHallTitle}
              </button>
              <button
                type="button"
                onClick={() => {
                  setWebglLost(false);
                  onRoomChange('guestbook', -0.6);
                }}
                className="rounded-lg border border-amber-500/40 bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-100"
              >
                {(settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {activePainting && activePaintingModal !== null && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-4">
          <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-[#17120e] shadow-2xl md:flex-row">
            <button
              type="button"
              onClick={() => setActivePaintingModal(null)}
              aria-label="Đóng khung ảnh"
              className="absolute right-3 top-3 z-10 rounded-full border border-amber-500/30 bg-black/75 p-2 text-amber-100 hover:bg-black"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center justify-center bg-black/60 p-4 md:w-3/5">
              <img
                src={resolveDriveMediaUrl(activePainting.imageUrl, 'image')}
                alt={activePainting.title}
                referrerPolicy="no-referrer"
                className="max-h-[48vh] w-auto rounded-lg border border-amber-500/25 object-contain md:max-h-[72vh]"
              />
            </div>

            <div className="flex flex-1 flex-col justify-between overflow-y-auto p-6">
              <div>
                <p className="font-tabular text-[11px] uppercase tracking-widest text-amber-400">
                  {activePaintingModal.source === 'lobby'
                    ? 'Lịch sử Truyền hình · Đại sảnh HTV'
                    : activePaintingModal.source === 'guestbook'
                    ? (settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan'
                    : settings.leftHallTitle}{' '}
                  · {activePaintingModal.source === 'guestbook' ? 'Ảnh lưu niệm' : 'Bức số'}{' '}
                  {activePaintingModal.index + 1}/{modalCollection.length}
                </p>
                <h3
                  className="font-editorial mt-2 font-semibold text-amber-100"
                  style={{
                    fontSize: activePainting.titleFontSize
                      ? `${Math.max(14, Math.min(48, activePainting.titleFontSize))}px`
                      : '24px',
                    color: activePainting.titleColor || undefined,
                  }}
                >
                  {activePainting.title}
                </h3>
                {(activePainting.artist || activePainting.year) && (
                  <p
                    className="mt-1.5 text-stone-400"
                    style={{
                      fontSize: activePainting.metaFontSize
                        ? `${Math.max(10, Math.min(28, activePainting.metaFontSize))}px`
                        : '12px',
                      color: activePainting.metaColor || undefined,
                    }}
                  >
                    {[activePainting.artist, activePainting.year].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="my-4 h-px bg-amber-500/20" />
                <p
                  className="whitespace-pre-line leading-relaxed text-stone-200"
                  style={{
                    fontSize: activePainting.captionFontSize
                      ? `${Math.max(11, Math.min(28, activePainting.captionFontSize))}px`
                      : '14px',
                    color: activePainting.captionColor || undefined,
                  }}
                >
                  {activePainting.caption || 'Tác phẩm trưng bày tại Không gian Di sản HTV.'}
                </p>
              </div>

              <div className="mt-6 flex items-center justify-between gap-3 border-t border-stone-800 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    const prev =
                      (activePaintingModal.index - 1 + modalCollection.length) %
                      modalCollection.length;
                    if (
                      activePaintingModal.source === 'wing' ||
                      activePaintingModal.source === 'guestbook'
                    ) {
                      corridorControlRef.current?.focusItem(prev);
                    } else if (activePaintingModal.source === 'lobby') {
                      corridorControlRef.current?.focusLobbyPainting(prev);
                    }
                    setActivePaintingModal({ source: activePaintingModal.source, index: prev });
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>{activePaintingModal.source === 'guestbook' ? 'Ảnh trước' : 'Tranh trước'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = (activePaintingModal.index + 1) % modalCollection.length;
                    if (
                      activePaintingModal.source === 'wing' ||
                      activePaintingModal.source === 'guestbook'
                    ) {
                      corridorControlRef.current?.focusItem(next);
                    } else if (activePaintingModal.source === 'lobby') {
                      corridorControlRef.current?.focusLobbyPainting(next);
                    }
                    setActivePaintingModal({ source: activePaintingModal.source, index: next });
                  }}
                  className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-stone-950"
                >
                  <span>{activePaintingModal.source === 'guestbook' ? 'Ảnh tiếp' : 'Tranh tiếp'}</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {guestbookListOpen && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-3 sm:p-5">
          <div className="relative flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-[#17120e] shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
              <div>
                <p className="font-tabular text-[11px] uppercase tracking-widest text-amber-400">
                  {(settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan'}
                </p>
                <h3 className="font-editorial text-xl font-semibold text-amber-100">
                  Tường Ảnh &amp; Lời Nhắn Khách Tham Quan ({guestbookEntries.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setGuestbookListOpen(false);
                    setPhotoBoothOpen(true);
                  }}
                  className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-stone-950"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>Chụp ảnh ngay</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGuestbookListOpen(false)}
                  aria-label="Đóng tường lưu bút"
                  className="rounded-full border border-stone-700 bg-stone-900 p-2 text-stone-200 hover:bg-stone-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {guestbookEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                  <MessageSquareHeart className="h-10 w-10 text-amber-400/75" />
                  <p className="font-editorial text-lg text-amber-100">
                    Chưa có ảnh lưu niệm nào được đăng
                  </p>
                  <p className="max-w-md text-xs text-stone-400">
                    Hãy bấm &ldquo;Chụp ảnh ngay&rdquo; để tự chụp khoảnh khắc kỷ niệm kèm lời nhắn gửi Bảo tàng Số HTV.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {guestbookEntries.map((entry, idx) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => {
                        setGuestbookListOpen(false);
                        corridorControlRef.current?.focusItem(idx);
                        setActivePaintingModal({ source: 'guestbook', index: idx });
                      }}
                      className="group flex flex-col overflow-hidden rounded-xl border border-amber-500/25 bg-black/40 text-left transition hover:border-amber-400/60"
                    >
                      <div className="aspect-[4/3] w-full overflow-hidden bg-black">
                        <img
                          src={entry.photoDataUrl}
                          alt={entry.visitorName}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-3.5">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate font-editorial text-base font-semibold text-amber-100">
                              {entry.visitorName}
                            </p>
                            <span className="shrink-0 font-tabular text-[10px] text-amber-400/80">
                              {new Date(entry.createdAtMs).toLocaleDateString('vi-VN')}
                            </span>
                          </div>
                          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-300">
                            {entry.message}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <VisitorPhotoBoothModal
        open={photoBoothOpen}
        lobbyBackdropUrl={lobbyBackdropUrl}
        onClose={() => setPhotoBoothOpen(false)}
        onSubmitEntry={async (input) => {
          justPostedGuestbookRef.current = true;
          try {
            await onCreateGuestbookEntry(input);
            const postedNotice =
              'Đã đăng ảnh & lời nhắn thành công! Ảnh đã hiển thị ngay trên tường bảo tàng.';
            setTvNotice(postedNotice);
            window.setTimeout(() => {
              setTvNotice((cur) => (cur === postedNotice ? null : cur));
            }, 5000);
          } catch (err) {
            justPostedGuestbookRef.current = false;
            throw err;
          }
        }}
      />

      {!isGuidedTourActive &&
        room === 'lobby' &&
        focusedLobbyPaintingIdx !== null &&
        activePaintingModal === null &&
        lobbyHistoryList[focusedLobbyPaintingIdx] && (
          <div className="pointer-events-none fixed bottom-4 left-1/2 z-20 w-full max-w-2xl -translate-x-1/2 px-3 sm:bottom-5">
            <div className="pointer-events-auto rounded-2xl border border-amber-500/40 bg-[#14100d]/95 p-3.5 shadow-2xl sm:p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-tabular text-[10px] uppercase tracking-widest text-amber-400">
                    Lịch sử Truyền hình · Bức {focusedLobbyPaintingIdx + 1}/{lobbyHistoryList.length}
                  </p>
                  <h4 className="font-editorial mt-0.5 truncate text-base font-semibold text-amber-100 sm:text-lg">
                    {lobbyHistoryList[focusedLobbyPaintingIdx].title}
                  </h4>
                  {(lobbyHistoryList[focusedLobbyPaintingIdx].artist ||
                    lobbyHistoryList[focusedLobbyPaintingIdx].year) && (
                    <p className="text-[11px] text-amber-300/80">
                      {[
                        lobbyHistoryList[focusedLobbyPaintingIdx].artist,
                        lobbyHistoryList[focusedLobbyPaintingIdx].year,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => corridorControlRef.current?.resetLobbyView()}
                  className="shrink-0 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 hover:bg-stone-800"
                >
                  Về giữa sảnh
                </button>
              </div>
              {lobbyHistoryList[focusedLobbyPaintingIdx].caption && (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-stone-300">
                  {lobbyHistoryList[focusedLobbyPaintingIdx].caption}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-800 pt-2.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const prev =
                        (focusedLobbyPaintingIdx - 1 + lobbyHistoryList.length) %
                        lobbyHistoryList.length;
                      corridorControlRef.current?.focusLobbyPainting(prev);
                    }}
                    className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Tranh trước</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = (focusedLobbyPaintingIdx + 1) % lobbyHistoryList.length;
                      corridorControlRef.current?.focusLobbyPainting(next);
                    }}
                    className="flex items-center gap-1 rounded-lg border border-amber-500/35 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800"
                  >
                    <span>Tranh tiếp</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setActivePaintingModal({ source: 'lobby', index: focusedLobbyPaintingIdx })
                  }
                  className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-950"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                  <span>Phóng to &amp; Đọc thêm</span>
                </button>
              </div>
            </div>
          </div>
        )}

      {tvNotice && (
        <div className="pointer-events-auto fixed left-1/2 top-20 z-30 w-full max-w-md -translate-x-1/2 px-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/45 bg-[#17120e]/95 px-4 py-2.5 text-xs text-amber-100 shadow-2xl">
            <span>{tvNotice}</span>
            <button
              type="button"
              onClick={() => setTvNotice(null)}
              className="shrink-0 text-amber-300/80 hover:text-amber-100"
              aria-label="Đóng thông báo"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {!isGuidedTourActive && room !== 'lobby' && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-20 w-full max-w-5xl -translate-x-1/2 px-3">
          <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-[#14100d]/92 px-4 py-2.5 shadow-2xl">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (corridorControlRef.current) {
                    corridorControlRef.current.triggerReturnToLobby();
                  } else {
                    onRoomChange('lobby', 1.8);
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-stone-900 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Quay lại Đại sảnh</span>
              </button>
              <span className="hidden lg:inline text-xs text-stone-400">
                {room === 'paintings'
                  ? 'Lăn chuột / vuốt để đi trên thảm đỏ · Bấm vào tranh để xem chi tiết'
                  : room === 'guestbook'
                  ? 'Chụp ảnh & để lại lời nhắn kỷ niệm · Bấm vào khung ảnh để đọc lời nhắn'
                  : 'Lăn chuột / vuốt để đi trên thảm đỏ · Bấm vào khung hiện vật để xem thiết bị 3D xoay 360°'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {room === 'guestbook' && (
                <>
                  <button
                    type="button"
                    onClick={() => setPhotoBoothOpen(true)}
                    className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-950 whitespace-nowrap"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>Chụp ảnh &amp; Gửi lời nhắn</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuestbookListOpen(true)}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800 whitespace-nowrap"
                  >
                    <Images className="h-3.5 w-3.5" />
                    <span>Tường ảnh ({guestbookEntries.length})</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => corridorControlRef.current?.lookStep(-0.45)}
                aria-label="Quay trái"
                className="rounded-lg border border-stone-700 bg-stone-900 p-2 text-amber-100 hover:bg-stone-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => corridorControlRef.current?.moveStep(-2.2)}
                aria-label="Đi tới"
                className="museum-gold-sheen flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-stone-950"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                <span>Đi tới</span>
              </button>
              <button
                type="button"
                onClick={() => corridorControlRef.current?.moveStep(2.2)}
                aria-label="Lùi lại"
                className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                <span>Lùi</span>
              </button>
              <button
                type="button"
                onClick={() => corridorControlRef.current?.lookStep(0.45)}
                aria-label="Quay phải"
                className="rounded-lg border border-stone-700 bg-stone-900 p-2 text-amber-100 hover:bg-stone-800"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {room === 'exhibits' && exhibits.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectExhibit(
                      exhibits[0],
                      corridorControlRef.current?.getCurrentZ() ?? 1.8
                    )
                  }
                  className="hidden sm:flex items-center gap-1 rounded-lg border border-amber-500/40 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-stone-800 whitespace-nowrap"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>Xem 360° nhanh</span>
                </button>
              )}
            </div>
          </div>
          {settings.footerText && (
            <p
              className="mt-1.5 hidden text-center text-[11px] text-stone-400/80 sm:block"
              style={{
                fontSize: settings.textStyles?.footerText?.fontSize
                  ? `${Math.max(10, Math.min(24, settings.textStyles.footerText.fontSize))}px`
                  : undefined,
                color: settings.textStyles?.footerText?.color || undefined,
              }}
            >
              {settings.footerText}
            </p>
          )}
        </div>
      )}

      {room === 'lobby' &&
        !isGuidedTourActive &&
        activePaintingModal === null &&
        !photoBoothOpen &&
        !guestbookListOpen &&
        !lobbyGuideOpen && (
          <div className="fixed bottom-2.5 left-2.5 z-20 sm:bottom-3.5 sm:left-4">
            <div
              className={`origin-bottom-left overflow-hidden rounded-lg border border-amber-500/45 bg-[#0c0907]/90 shadow-[0_6px_16px_rgba(0,0,0,0.75)] backdrop-blur-sm transition-transform duration-150 ${
                ledExpanded ? 'scale-[0.92]' : 'scale-[0.78]'
              }`}
            >
              {ledExpanded && (
                <div className="w-[158px] sm:w-[176px] border-b border-amber-500/20 p-1.5 space-y-1">
                  <div className="grid grid-cols-2 gap-1">
                    <div className="rounded border border-stone-800 bg-black/55 px-1.5 py-0.5">
                      <p className="truncate text-[8px] text-stone-400">Phòng Tranh</p>
                      <p className="font-tabular text-[10px] font-bold text-amber-200">
                        {(visitOverview?.paintingsVisits ?? 0).toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <div className="rounded border border-stone-800 bg-black/55 px-1.5 py-0.5">
                      <p className="truncate text-[8px] text-stone-400">Thiết bị</p>
                      <p className="font-tabular text-[10px] font-bold text-amber-200">
                        {(visitOverview?.exhibitsVisits ?? 0).toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <div className="rounded border border-stone-800 bg-black/55 px-1.5 py-0.5">
                      <p className="truncate text-[8px] text-stone-400">Phòng Ảnh</p>
                      <p className="font-tabular text-[10px] font-bold text-amber-200">
                        {(visitOverview?.guestbookVisits ?? 0).toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <div className="rounded border border-stone-800 bg-black/55 px-1.5 py-0.5">
                      <p className="truncate text-[8px] text-stone-400">Xem 360°</p>
                      <p className="font-tabular text-[10px] font-bold text-emerald-300">
                        {(visitOverview?.viewer360Opens ?? 0).toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setLedExpanded((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 bg-black/40 px-2 py-1 text-left transition hover:bg-black/65"
                aria-expanded={ledExpanded}
                aria-label="Mở hoặc thu gọn số khách đã tham quan"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.95)] animate-pulse" />
                  <span className="truncate font-tabular text-[9px] font-semibold uppercase tracking-[0.06em] text-amber-200">
                    Số khách đã tham quan
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="font-tabular text-[11px] font-bold text-red-400 drop-shadow-[0_0_5px_rgba(248,113,113,0.55)]">
                    {(visitOverview?.totalVisits ?? 0).toLocaleString('vi-VN')}
                  </span>
                  {ledExpanded ? (
                    <ChevronDown className="h-3 w-3 text-amber-300/80" />
                  ) : (
                    <ChevronUp className="h-3 w-3 text-amber-300/80" />
                  )}
                </span>
              </button>
            </div>
          </div>
        )}

      {room === 'lobby' &&
        !isGuidedTourActive &&
        !lobbyGuideOpen &&
        activePaintingModal === null &&
        !photoBoothOpen &&
        !guestbookListOpen && (
          <button
            type="button"
            onClick={() => setLobbyGuideOpen(true)}
            aria-label="Mở hướng dẫn tham quan bảo tàng"
            className="fixed right-3 top-[68px] z-20 flex items-center gap-1.5 rounded-xl border border-amber-500/45 bg-[#16110d]/90 px-3 py-2 text-xs font-semibold text-amber-100 shadow-2xl backdrop-blur-sm transition hover:border-amber-400 hover:bg-[#231a13] sm:right-5 sm:top-[76px]"
          >
            <HelpCircle className="h-4 w-4 text-amber-300" />
            <span>Hướng dẫn</span>
          </button>
        )}

      {room === 'lobby' && lobbyGuideOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-3 sm:p-5"
          onClick={() => setLobbyGuideOpen(false)}
        >
          <div
            className="relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-[#17120e] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
              <div>
                <p className="font-tabular text-[11px] uppercase tracking-widest text-amber-400">
                  Bảo tàng Số HTV · Trợ giúp nhanh
                </p>
                <h3 className="font-editorial mt-0.5 text-xl font-semibold text-amber-100 sm:text-2xl">
                  Hướng Dẫn Tham Quan Bảo Tàng
                </h3>
                <p className="mt-0.5 text-xs text-stone-400">
                  Thao tác đơn giản để khám phá không gian 3D hoặc bấm nút bên dưới để vào thẳng từng khu vực.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLobbyGuideOpen(false)}
                aria-label="Đóng hướng dẫn"
                className="shrink-0 rounded-full border border-stone-700 bg-stone-900 p-2 text-stone-200 hover:bg-stone-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2 sm:p-5">
              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <Move className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">Xoay &amp; Phóng to sảnh 3D</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Kéo chuột hoặc vuốt màn hình để xoay 360°; cuộn chuột hoặc chụm 2 ngón để phóng to, thu nhỏ.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <Tv className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">Xem Tivi Đại sảnh 16:9</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Bấm thẳng vào màn hình Tivi bên phải sảnh để bật, dừng hoặc xem lại video tư liệu HTV.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLobbyGuideOpen(false);
                      corridorControlRef.current?.toggleLobbyTv();
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
                  >
                    <span>Bật / Tạm dừng Tivi</span>
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <Frame className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">Xem Tranh &amp; Hiện vật</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Bấm vào tranh trên tường để đi lại gần xem rõ; bấm vào hiện vật trong lồng kính để xoay 3D.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <Images className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">{settings.leftHallTitle}</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Bấm vào vòm cửa bên trái sảnh để dạo bước xem bộ sưu tập tranh &amp; tư liệu lịch sử.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLobbyGuideOpen(false);
                      corridorControlRef.current?.triggerDoor('paintings');
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
                  >
                    <span>Vào phòng tranh</span>
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <RotateCw className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">{settings.rightHallTitle}</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Vào vòm cửa bên phải, bấm vào từng khung hiện vật để mở thiết bị 3D xoay 360° chi tiết.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLobbyGuideOpen(false);
                      corridorControlRef.current?.triggerDoor('exhibits');
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
                  >
                    <span>Vào xem thiết bị</span>
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-black/35 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
                  <Camera className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-semibold text-amber-100">
                    {(settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan'}
                  </h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-stone-300">
                    Bấm bảng mời trước cửa để tự chụp ảnh ghép nền Đại sảnh 3D và treo lời nhắn lên tường.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setLobbyGuideOpen(false);
                      corridorControlRef.current?.triggerDoor('guestbook');
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
                  >
                    <span>Vào chụp ảnh lưu niệm</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 bg-black/30 px-5 py-3.5">
              <div className="flex items-center gap-2 text-[11px] text-stone-400">
                <Volume2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Nhạc nền tự phát khi vào các phòng bên trong · Phòng ảnh khách là điểm kết thúc tham quan.</span>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {onStartGuidedTour && (
                  <button
                    type="button"
                    onClick={() => {
                      setLobbyGuideOpen(false);
                      onStartGuidedTour();
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-950/60 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-900/70"
                  >
                    <Compass className="h-3.5 w-3.5 text-amber-300" />
                    <span>Đi Guided Tour tự động</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLobbyGuideOpen(false)}
                  className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
                >
                  Đã hiểu · Tham quan ngay
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
