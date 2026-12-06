import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Frame,
  Play,
  RotateCw,
  Square,
  Tv,
  X,
} from 'lucide-react';
import { resolveDriveMediaUrl } from '../lib/driveService';
import { loadGlbArrayBufferWithChunks } from '../lib/glbLoader';
import {
  clampLightingNumber,
  getWarmthPalette,
  sanitizeLightingWarmth,
} from '../lib/lightingPresets';
import { buildProceduralExhibit } from '../three/proceduralExhibits';
import {
  GalleryPainting,
  MuseumExhibit,
  MuseumSettings,
  ProceduralModelKey,
  TextStyleConfig,
} from '../types/museum';

export type HallRoom = 'lobby' | 'paintings' | 'exhibits';

interface MuseumHall3DProps {
  settings: MuseumSettings;
  exhibits: MuseumExhibit[];
  room: HallRoom;
  initialCorridorZ: number;
  onRoomChange: (nextRoom: HallRoom, corridorZ?: number) => void;
  onSelectExhibit: (exhibit: MuseumExhibit, corridorZ: number) => void;
  onLobbyTvPlaybackChange?: (playing: boolean) => void;
}

interface DoorAnimState {
  target: 'paintings' | 'exhibits';
  elapsed: number;
  duration: number;
  startCamPos: THREE.Vector3;
  startTargetPos: THREE.Vector3;
  endCamPos: THREE.Vector3;
  endTargetPos: THREE.Vector3;
}

const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl =
      (c.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (c.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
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

/**
 * Calacatta Gold & Nero Marquina inlaid luxury museum marble floor
 */
function createLuxuryMarbleFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#251d17';
  ctx.fillRect(0, 0, 512, 512);

  // Warm cream-beige & deep espresso marble diamond tiles
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const light = (gx + gy) % 2 === 0;
      const grad = ctx.createLinearGradient(gx * 256, gy * 256, (gx + 1) * 256, (gy + 1) * 256);
      if (light) {
        grad.addColorStop(0, '#cfc2ae');
        grad.addColorStop(0.5, '#dfd4c1');
        grad.addColorStop(1, '#bfb09a');
      } else {
        grad.addColorStop(0, '#2a211b');
        grad.addColorStop(0.5, '#372b23');
        grad.addColorStop(1, '#211914');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(gx * 256 + 3, gy * 256 + 3, 250, 250);
    }
  }

  // Organic marble veining across tiles
  for (let i = 0; i < 28; i++) {
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(205, 165, 92, 0.22)' : 'rgba(60, 42, 28, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const y0 = (i * 37) % 512;
    ctx.moveTo(0, y0);
    ctx.bezierCurveTo(
      170,
      y0 + Math.sin(i) * 42,
      340,
      y0 + Math.cos(i) * 42,
      512,
      y0 + Math.sin(i * 1.7) * 28
    );
    ctx.stroke();
  }

  // Brass inlay borders
  ctx.strokeStyle = 'rgba(218, 175, 92, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 7);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Rich royal crimson damask wall & carpet texture
 */
function createRedCarpetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#4f0c0c');
  grad.addColorStop(0.1, '#9d1e1e');
  grad.addColorStop(0.5, '#821515');
  grad.addColorStop(0.9, '#9d1e1e');
  grad.addColorStop(1, '#4f0c0c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Damask floral diamond motifs
  ctx.strokeStyle = 'rgba(225, 178, 92, 0.14)';
  ctx.lineWidth = 1.5;
  for (let y = 0; y < 512; y += 64) {
    for (let x = 64; x < 448; x += 64) {
      const cx = x + ((y / 64) % 2) * 32;
      const cy = y + 32;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 16);
      ctx.lineTo(cx + 14, cy);
      ctx.lineTo(cx, cy + 16);
      ctx.lineTo(cx - 14, cy);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Twin gilded runner borders
  ctx.fillStyle = '#d9ac52';
  ctx.fillRect(14, 0, 12, 512);
  ctx.fillRect(486, 0, 12, 512);
  ctx.fillStyle = '#f8df9b';
  ctx.fillRect(32, 0, 5, 512);
  ctx.fillRect(475, 0, 5, 512);

  ctx.fillStyle = '#5e0f0f';
  for (let y = 0; y < 512; y += 24) {
    ctx.fillRect(17, y + 7, 6, 10);
    ctx.fillRect(489, y + 7, 6, 10);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Classical museum damask/boiserie plaster wall texture
 */
function createMuseumWallTexture(): THREE.CanvasTexture {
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft warm radial spotlight glow sprite (zero extra dynamic WebGL lights)
 */
function createWarmGlowTexture(): THREE.CanvasTexture {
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
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const MUSEUM_SERIF_FONT = '"Cormorant Garamond", "Times New Roman", "Noto Serif", serif';
const MUSEUM_SANS_FONT = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';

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
    grad.addColorStop(0, '#966c26');
    grad.addColorStop(0.5, '#f0cc7a');
    grad.addColorStop(1, '#966c26');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 160);

    ctx.fillStyle = '#1b130c';
    ctx.fillRect(10, 10, 620, 140);

    ctx.strokeStyle = '#e1b55c';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 18, 604, 124);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = titleStyle?.color || '#faebc2';
    const titleSize = Math.max(16, Math.min(44, titleStyle?.fontSize ?? 30));
    ctx.font = `bold ${titleSize}px ${MUSEUM_SERIF_FONT}`;
    const safeTitle = (title || 'Hiện vật trưng bày').normalize('NFC');
    const lines = wrapCanvasText(ctx, safeTitle, 570).slice(0, 2);
    const y0 = lines.length > 1 ? 54 : 66;
    const step = Math.max(22, Math.round(titleSize * 1.08));
    lines.forEach((ln, idx) => ctx.fillText(ln, 320, y0 + idx * step));

    if (subtitle) {
      ctx.fillStyle = subtitleStyle?.color || '#e0b35a';
      const subSize = Math.max(12, Math.min(28, subtitleStyle?.fontSize ?? 19));
      ctx.font = `500 ${subSize}px ${MUSEUM_SANS_FONT}`;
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

export const MuseumHall3D: React.FC<MuseumHall3DProps> = ({
  settings,
  exhibits,
  room,
  initialCorridorZ,
  onRoomChange,
  onSelectExhibit,
  onLobbyTvPlaybackChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<{
    label: string;
    sublabel?: string;
    x: number;
    y: number;
  } | null>(null);
  const [activePaintingIdx, setActivePaintingIdx] = useState<number | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [tvPlaying, setTvPlaying] = useState(false);
  const [tvNotice, setTvNotice] = useState<string | null>(null);

  const onRoomChangeRef = useRef(onRoomChange);
  const onSelectExhibitRef = useRef(onSelectExhibit);
  const onLobbyTvPlaybackChangeRef = useRef(onLobbyTvPlaybackChange);
  onRoomChangeRef.current = onRoomChange;
  onSelectExhibitRef.current = onSelectExhibit;
  onLobbyTvPlaybackChangeRef.current = onLobbyTvPlaybackChange;

  const corridorControlRef = useRef<{
    moveStep: (deltaZ: number) => void;
    lookStep: (deltaYaw: number) => void;
    focusItem: (index: number) => void;
    triggerDoor: (target: 'paintings' | 'exhibits') => void;
    toggleLobbyTv: () => void;
    getCurrentZ: () => number;
  } | null>(null);
  const hallLightingRef = useRef<{
    apply: (s: MuseumSettings) => void;
  } | null>(null);

  const paintingsList: GalleryPainting[] =
    settings.artGalleryPaintings && settings.artGalleryPaintings.length > 0
      ? settings.artGalleryPaintings
      : settings.defaultPaintings;

  useEffect(() => {
    setActivePaintingIdx(null);
    setTvPlaying(false);
    setTvNotice(null);
  }, [room]);

  useEffect(() => {
    if (!tvNotice) return;
    const timer = window.setTimeout(() => setTvNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [tvNotice]);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    let disposed = false;
    const isSoftwareGl = detectSoftwareWebGL();
    const disposables: Array<{ dispose: () => void }> = [];
    const canvasRedrawTasks: Array<() => void> = [];
    const registerDisposable = <T extends { dispose: () => void }>(d: T): T => {
      disposables.push(d);
      return d;
    };

    const width = mount.clientWidth || window.innerWidth;
    const height = mount.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    mount.appendChild(renderer.domElement);

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglLost(true);
    };
    const onContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1b140f);
    scene.fog = new THREE.FogExp2(
      0x1b140f,
      room === 'lobby' ? 0.015 : room === 'exhibits' ? 0.0085 : 0.013
    );

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();
    disposables.push(envTarget);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 160);

    // Rich Museum Three-Point & Warm Chandelier Lighting (3 lights max for smooth mobile FPS)
    const hemiLight = new THREE.HemisphereLight(0xfff1dc, 0x3b2a1e, 0.88);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff2db, 1.45);
    keyLight.position.set(2.8, 10.0, 5.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const accentPoint = new THREE.PointLight(0xffd796, 2.3, 32, 1.3);
    accentPoint.position.set(0, 6.2, 0.5);
    scene.add(accentPoint);

    const applyHallLighting = (s: MuseumSettings) => {
      const exp = clampLightingNumber(s.lightingExposure, 0.45, 1.35, 0.78);
      const keyVal = clampLightingNumber(s.lightingKeyIntensity, 0.2, 2.2, 0.95);
      const ambVal = clampLightingNumber(s.lightingAmbientIntensity, 0.05, 1.1, 0.24);
      const warmth = sanitizeLightingWarmth(s.lightingWarmth, 'warm-tungsten');
      const palette = getWarmthPalette(warmth);

      const presetEnvBoost =
        s.lightingPreset === 'chiaroscuro'
          ? 0.78
          : s.lightingPreset === 'studio-restoration'
          ? 1.15
          : 1.0;

      renderer.toneMappingExposure = THREE.MathUtils.clamp(exp * 1.16, 0.62, 1.35);
      scene.environmentIntensity = THREE.MathUtils.clamp(
        (0.14 + ambVal * 0.72) * presetEnvBoost,
        0.12,
        0.92
      );
      hemiLight.intensity = THREE.MathUtils.clamp(0.42 + ambVal * 1.65, 0.36, 1.72);
      hemiLight.color.setHex(palette.hemiSky);
      hemiLight.groundColor.setHex(palette.hemiGround);

      keyLight.intensity = THREE.MathUtils.clamp(0.62 + keyVal * 0.85, 0.52, 2.25);
      keyLight.color.setHex(palette.keyColor);

      accentPoint.intensity = THREE.MathUtils.clamp(0.9 + keyVal * 1.45, 0.75, 3.6);
      accentPoint.color.setHex(palette.spotColor);
    };
    applyHallLighting(settings);

    // Shared Luxury Architectural Materials
    const marbleFloorTex = registerDisposable(createLuxuryMarbleFloorTexture());
    marbleFloorTex.anisotropy = maxAniso;
    const marbleFloorMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        map: marbleFloorTex,
        roughness: 0.18,
        metalness: 0.08,
        clearcoat: 0.85,
        clearcoatRoughness: 0.14,
      })
    );

    const redCarpetTex = registerDisposable(createRedCarpetTexture());
    redCarpetTex.anisotropy = maxAniso;
    const redCarpetMat = registerDisposable(
      new THREE.MeshStandardMaterial({
        map: redCarpetTex,
        roughness: 0.85,
        metalness: 0.03,
      })
    );

    const goldMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        color: 0xe0b458,
        metalness: 0.92,
        roughness: 0.17,
        clearcoat: 0.65,
      })
    );

    const walnutMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        color: 0x452616,
        roughness: 0.36,
        metalness: 0.05,
        clearcoat: 0.5,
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

    const darkMarbleMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        color: 0x1b1512,
        roughness: 0.16,
        metalness: 0.1,
        clearcoat: 0.9,
      })
    );

    const creamMarbleMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        color: 0xd9cbb7,
        roughness: 0.24,
        metalness: 0.04,
        clearcoat: 0.75,
      })
    );

    const velvetRopeMat = registerDisposable(
      new THREE.MeshPhysicalMaterial({
        color: 0x8f1717,
        roughness: 0.9,
        metalness: 0.02,
        sheen: 1.0,
        sheenColor: new THREE.Color(0xd93a3a),
        sheenRoughness: 0.45,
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
      new THREE.MeshPhysicalMaterial({
        color: 0xfff7e6,
        emissive: 0xffd796,
        emissiveIntensity: 0.45,
        roughness: 0.08,
        metalness: 0.1,
        clearcoat: 1.0,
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

    const textureLoader = new THREE.TextureLoader();
    textureLoader.setCrossOrigin('anonymous');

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
      postHeight = 0.88
    ) => {
      const baseGeo = registerDisposable(new THREE.CylinderGeometry(0.12, 0.15, 0.06, 16));
      const poleGeo = registerDisposable(new THREE.CylinderGeometry(0.028, 0.034, postHeight, 12));
      const knobGeo = registerDisposable(new THREE.SphereGeometry(0.06, 12, 12));

      for (let i = 0; i < points.length; i++) {
        const [px, pz] = points[i];
        const base = new THREE.Mesh(baseGeo, goldMat);
        base.position.set(px, 0.03, pz);
        parent.add(base);

        const pole = new THREE.Mesh(poleGeo, goldMat);
        pole.position.set(px, postHeight / 2 + 0.03, pz);
        parent.add(pole);

        const knob = new THREE.Mesh(knobGeo, goldMat);
        knob.position.set(px, postHeight + 0.07, pz);
        parent.add(knob);

        if (i > 0) {
          const [prevX, prevZ] = points[i - 1];
          const midX = (prevX + px) / 2;
          const midZ = (prevZ + pz) / 2;
          const curve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(prevX, postHeight - 0.04, prevZ),
            new THREE.Vector3(midX, postHeight - 0.24, midZ),
            new THREE.Vector3(px, postHeight - 0.04, pz),
          ]);
          const rope = new THREE.Mesh(
            registerDisposable(new THREE.TubeGeometry(curve, 14, 0.025, 8, false)),
            velvetRopeMat
          );
          parent.add(rope);
        }
      }
    };

    const glbAbortController = new AbortController();
    let sharedDracoLoader: DRACOLoader | null = null;
    let sharedGltfLoader: GLTFLoader | null = null;
    const glbTaskQueue: Array<() => Promise<void>> = [];
    let activeGlbTasks = 0;

    const getSharedGltfLoader = () => {
      if (!sharedGltfLoader) {
        sharedDracoLoader = new DRACOLoader();
        sharedDracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
        sharedDracoLoader.preload();
        sharedGltfLoader = new GLTFLoader();
        sharedGltfLoader.setDRACOLoader(sharedDracoLoader);
        sharedGltfLoader.setMeshoptDecoder(MeshoptDecoder);
      }
      return sharedGltfLoader;
    };

    const runGlbQueue = () => {
      while (activeGlbTasks < 2 && glbTaskQueue.length > 0 && !disposed) {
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

    const createPedestalContactShadow = (size = 1.45, opacity = 0.48) => {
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
      const shadowTex = registerDisposable(new THREE.CanvasTexture(c));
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

    const buildFramedShowcaseStand = (ex: MuseumExhibit, maxFitSize: number): THREE.Group => {
      const stand = new THREE.Group();
      const s = maxFitSize / 1.35;

      const foot = new THREE.Mesh(
        registerDisposable(new THREE.CylinderGeometry(0.32 * s, 0.36 * s, 0.045 * s, 28)),
        goldMat
      );
      foot.position.y = 0.0225 * s;
      stand.add(foot);

      for (const sx of [-0.42 * s, 0.42 * s]) {
        const post = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.018 * s, 0.022 * s, 0.92 * s, 12)),
          goldMat
        );
        post.position.set(sx, 0.48 * s, 0);
        stand.add(post);
      }

      const outerFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(0.98 * s, 0.98 * s, 0.055 * s)),
        goldMat
      );
      outerFrame.position.y = 0.66 * s;
      outerFrame.castShadow = !isSoftwareGl;
      stand.add(outerFrame);

      const innerBacking = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(0.88 * s, 0.88 * s, 0.068 * s)),
        darkMarbleMat
      );
      innerBacking.position.y = 0.66 * s;
      stand.add(innerBacking);

      const placeholderTex = registerDisposable(
        createArtworkPlaceholderTexture(ex.title, canvasRedrawTasks)
      );
      const cardMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: placeholderTex,
          roughness: 0.35,
          metalness: 0.05,
        })
      );
      const frontImg = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(0.82 * s, 0.82 * s)),
        cardMat
      );
      frontImg.position.set(0, 0.66 * s, 0.038 * s);
      stand.add(frontImg);

      const backImg = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(0.82 * s, 0.82 * s)),
        cardMat
      );
      backImg.rotation.y = Math.PI;
      backImg.position.set(0, 0.66 * s, -0.038 * s);
      stand.add(backImg);

      const resolvedImg = resolveDriveMediaUrl(ex.thumbnailUrl, 'image');
      if (resolvedImg) {
        textureLoader.load(
          resolvedImg,
          (loadedTex) => {
            if (disposed) {
              loadedTex.dispose();
              return;
            }
            loadedTex.colorSpace = THREE.SRGBColorSpace;
            loadedTex.anisotropy = maxAniso;
            cardMat.map = loadedTex;
            cardMat.needsUpdate = true;
            disposables.push(loadedTex);
            requestRender();
          },
          undefined,
          () => {
            // Keep graceful placeholder texture
          }
        );
      }

      const crown = new THREE.Mesh(
        registerDisposable(new THREE.OctahedronGeometry(0.065 * s, 0)),
        goldMat
      );
      crown.position.y = 1.22 * s;
      stand.add(crown);

      return stand;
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

    const disposeObjectTree = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            const std = m as THREE.MeshStandardMaterial;
            std.map?.dispose();
            std.normalMap?.dispose();
            std.roughnessMap?.dispose();
            std.metalnessMap?.dispose();
            std.emissiveMap?.dispose();
            m.dispose();
          }
        }
      });
    };

    const mountExhibitModelOnHolder = (
      ex: MuseumExhibit,
      holder: THREE.Group,
      maxFitSize: number,
      fallbackKey: ProceduralModelKey
    ) => {
      let placeholderObj: THREE.Object3D;
      const effectiveKey: ProceduralModelKey =
        ex.proceduralModelKey && ex.proceduralModelKey !== 'none'
          ? ex.proceduralModelKey
          : ex.thumbnailUrl
          ? 'none'
          : fallbackKey;

      if (effectiveKey !== 'none') {
        const built = buildProceduralExhibit(effectiveKey, isSoftwareGl);
        normalizeAndGroundModel(built.group, maxFitSize);
        placeholderObj = built.group;
      } else {
        placeholderObj = buildFramedShowcaseStand(ex, maxFitSize);
      }
      holder.add(placeholderObj);

      if (ex.glbUrl && ex.glbUrl.trim().length > 0) {
        enqueueGlbLoad(async () => {
          if (disposed || glbAbortController.signal.aborted) return;
          try {
            const buf = await loadGlbArrayBufferWithChunks(ex.glbUrl, glbAbortController.signal);
            if (disposed || glbAbortController.signal.aborted) return;
            await new Promise<void>((resolve) => {
              getSharedGltfLoader().parse(
                buf,
                '',
                (gltf) => {
                  if (disposed) {
                    disposeObjectTree(gltf.scene);
                    resolve();
                    return;
                  }
                  const model = gltf.scene;
                  normalizeAndGroundModel(model, maxFitSize);
                  model.traverse((child) => {
                    if ((child as THREE.Mesh).isMesh) {
                      const mesh = child as THREE.Mesh;
                      mesh.castShadow = !isSoftwareGl;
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
                  holder.remove(placeholderObj);
                  disposeObjectTree(placeholderObj);
                  holder.add(model);
                  requestRender();
                  resolve();
                },
                () => resolve()
              );
            });
          } catch {
            // Keep procedural or framed showcase fallback cleanly
          }
        });
      }
    };

    interface ClickTarget {
      portal?: 'paintings' | 'exhibits' | 'back-lobby' | 'tv-toggle';
      itemIndex?: number;
      exhibitItem?: MuseumExhibit;
      label: string;
      sublabel?: string;
      focusCamPos?: THREE.Vector3;
      focusLookAt?: THREE.Vector3;
    }
    const clickTargets = new Map<THREE.Object3D, ClickTarget>();

    let doorAnim: DoorAnimState | null = null;
    let controls: OrbitControls | null = null;
    let tvVideoEl: HTMLVideoElement | null = null;
    let tvVideoTex: THREE.VideoTexture | null = null;
    let isTvPlaying = false;
    let tvToggleFn: () => void = () => {};
    let tvStopFn: (notifyParent?: boolean) => void = () => {};
    let lobbyGlideGoal: { camPos: THREE.Vector3; targetPos: THREE.Vector3 } | null = null;

    let corridorTargetZ = initialCorridorZ;
    let corridorCurrentZ = initialCorridorZ;
    let corridorTargetYaw = 0;
    let corridorCurrentYaw = 0;
    let corridorTargetPitch = 0;
    let corridorCurrentPitch = 0;
    let minCorridorZ = -12;
    const maxCorridorZ = room === 'exhibits' ? 3.2 : 2.6;
    let corridorFocusCam: THREE.Vector3 | null = null;
    let corridorFocusLook: THREE.Vector3 | null = null;
    const corridorItemPoses: Array<{ camPos: THREE.Vector3; lookAt: THREE.Vector3 }> = [];
    const pedestalSpinners: THREE.Group[] = [];

    let leftDoorPivotL: THREE.Group | null = null;
    let leftDoorPivotR: THREE.Group | null = null;
    let rightDoorPivotL: THREE.Group | null = null;
    let rightDoorPivotR: THREE.Group | null = null;
    let leftGlowMesh: THREE.Mesh | null = null;
    let rightGlowMesh: THREE.Mesh | null = null;

    if (room === 'lobby') {
      // ================= GRAND ROYAL MUSEUM ROTUNDA LOBBY =================
      const floor = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(20, 64)),
        marbleFloorMat
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      // Royal Red Carpet Runners leading into Left & Right arched doorways
      const addCarpetRunner = (x1: number, z1: number, x2: number, z2: number, widthVal: number) => {
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        const mesh = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(widthVal, len)),
          redCarpetMat
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.rotation.z = -Math.atan2(dx, dz);
        mesh.position.set((x1 + x2) / 2, 0.018, (z1 + z2) / 2);
        mesh.receiveShadow = true;
        scene.add(mesh);
      };
      addCarpetRunner(0, 9.2, 0, 0.55, 2.6);
      addCarpetRunner(-1.8, -1.2, -5.6, -5.2, 2.25);
      addCarpetRunner(1.8, -1.2, 5.6, -5.2, 2.25);

      // Velvet stanchions lining the grand entrance approach cleanly around the rectangular vitrine
      addVelvetRopeLine(scene, [
        [-1.55, 6.8],
        [-1.55, 3.6],
        [-2.75, 0.55],
      ]);
      addVelvetRopeLine(scene, [
        [1.55, 6.8],
        [1.55, 3.6],
        [2.75, 0.55],
      ]);

      // Full 360-degree 12-sided Classical Rotunda Walls so no empty void appears anywhere
      const rotundaRadius = 13.8;
      const wallPanels = 12;
      const panelWidth = 2 * rotundaRadius * Math.tan(Math.PI / wallPanels) + 0.18;
      const rotundaUpperGeo = registerDisposable(new THREE.BoxGeometry(panelWidth, 7.6, 0.4));
      const rotundaLowerGeo = registerDisposable(new THREE.BoxGeometry(panelWidth, 1.45, 0.48));
      const rotundaCorniceGeo = registerDisposable(new THREE.BoxGeometry(panelWidth + 0.12, 0.34, 0.6));

      for (let i = 0; i < wallPanels; i++) {
        const a = (i / wallPanels) * Math.PI * 2;
        const wg = new THREE.Group();
        wg.position.set(Math.sin(a) * rotundaRadius, 0, Math.cos(a) * rotundaRadius);
        wg.rotation.y = a + Math.PI;

        const upper = new THREE.Mesh(rotundaUpperGeo, upperWallMat);
        upper.position.y = 5.25;
        wg.add(upper);

        const lower = new THREE.Mesh(rotundaLowerGeo, walnutMat);
        lower.position.y = 0.725;
        wg.add(lower);

        const dadoRail = new THREE.Mesh(rotundaCorniceGeo, goldMat);
        dadoRail.scale.y = 0.35;
        dadoRail.position.y = 1.48;
        wg.add(dadoRail);

        const topCornice = new THREE.Mesh(rotundaCorniceGeo, goldMat);
        topCornice.position.y = 9.0;
        wg.add(topCornice);

        // Fluted Corinthian column at each rotunda corner
        const colBase = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.95, 0.45, 0.95)),
          creamMarbleMat
        );
        colBase.position.set(panelWidth / 2, 0.225, 0.45);
        wg.add(colBase);

        const shaft = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.32, 0.37, 7.9, 16)),
          creamMarbleMat
        );
        shaft.position.set(panelWidth / 2, 4.4, 0.45);
        wg.add(shaft);

        const cap = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.96, 0.38, 0.96)),
          goldMat
        );
        cap.position.set(panelWidth / 2, 8.55, 0.45);
        wg.add(cap);

        // Warm wall sconce between columns
        const sconcePlate = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.22, 0.42, 0.08)),
          goldMat
        );
        sconcePlate.position.set(0, 4.2, 0.24);
        wg.add(sconcePlate);

        const sconceBulb = new THREE.Mesh(
          registerDisposable(new THREE.SphereGeometry(0.11, 10, 10)),
          sconceBulbMat
        );
        sconceBulb.position.set(0, 4.42, 0.36);
        wg.add(sconceBulb);

        scene.add(wg);
      }

      // Grand Coffered Rotunda Ceiling + Illuminated Golden Skylight Oculus
      const ceiling = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(14.5, 48)),
        registerDisposable(new THREE.MeshStandardMaterial({ color: 0x241a13, roughness: 0.85 }))
      );
      ceiling.rotation.x = Math.PI / 2;
      ceiling.position.y = 9.05;
      scene.add(ceiling);

      const skylightRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(4.2, 0.16, 12, 48)),
        goldMat
      );
      skylightRing.rotation.x = Math.PI / 2;
      skylightRing.position.set(0, 8.98, -1.2);
      scene.add(skylightRing);

      const skylightDome = new THREE.Mesh(
        registerDisposable(new THREE.CircleGeometry(4.1, 48)),
        registerDisposable(
          new THREE.MeshBasicMaterial({
            color: 0xfff0cc,
            transparent: true,
            opacity: 0.28,
          })
        )
      );
      skylightDome.rotation.x = Math.PI / 2;
      skylightDome.position.set(0, 9.02, -1.2);
      scene.add(skylightDome);

      // Central Grand Crystal Chandelier hanging gracefully high above the Rectangular Vitrine
      const mainChandelier = buildChandelier(1.32);
      mainChandelier.position.set(0, 7.35, -1.2);
      scene.add(mainChandelier);

      // Decorative Rear Center Arch Alcove behind the Showcase (between Left & Right Doors)
      const rearArch = new THREE.Group();
      rearArch.position.set(0, 0, -10.8);
      const rearFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.8, 5.4, 0.25)),
        darkMarbleMat
      );
      rearFrame.position.y = 2.7;
      rearArch.add(rearFrame);
      const rearTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(5.1, 5.7, 0.15)),
        goldMat
      );
      rearTrim.position.set(0, 2.7, -0.05);
      rearArch.add(rearTrim);
      const rearCrest = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(4.2, 4.8)),
        registerDisposable(
          new THREE.MeshStandardMaterial({
            color: 0x5c1111,
            roughness: 0.78,
          })
        )
      );
      rearCrest.position.set(0, 2.7, 0.14);
      rearArch.add(rearCrest);
      scene.add(rearArch);

      // === REFINED RECTANGULAR GLASS VITRINE WITH 3 HERITAGE DEVICES ===
      const vitrineGroup = new THREE.Group();
      vitrineGroup.position.set(0, 0, -1.2);

      // Sleek dark marble & brass rectangular base plinth
      const plinthFloorTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(5.04, 0.08, 1.66)),
        darkMarbleMat
      );
      plinthFloorTrim.position.y = 0.04;
      plinthFloorTrim.receiveShadow = true;
      vitrineGroup.add(plinthFloorTrim);

      const plinthStepGold = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.88, 0.04, 1.52)),
        goldMat
      );
      plinthStepGold.position.y = 0.1;
      vitrineGroup.add(plinthStepGold);

      const plinthBody = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.68, 0.72, 1.36)),
        darkMarbleMat
      );
      plinthBody.position.y = 0.48;
      plinthBody.castShadow = !isSoftwareGl;
      plinthBody.receiveShadow = true;
      vitrineGroup.add(plinthBody);

      // Subtle walnut & brass recessed front/rear cabinet trim
      const plinthApron = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.42, 0.54, 1.38)),
        walnutMat
      );
      plinthApron.position.y = 0.48;
      vitrineGroup.add(plinthApron);

      const plinthUpperRim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.78, 0.06, 1.46)),
        goldMat
      );
      plinthUpperRim.position.y = 0.87;
      vitrineGroup.add(plinthUpperRim);

      // Deep velvet showcase interior floor deck
      const deckMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x261212,
          roughness: 0.9,
          metalness: 0.04,
        })
      );
      const vitrineDeck = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.56, 0.028, 1.24)),
        deckMat
      );
      vitrineDeck.position.y = 0.914;
      vitrineDeck.receiveShadow = true;
      vitrineGroup.add(vitrineDeck);

      // Refined engraved brass nameplate on front face of plinth (lightweight replacement for heavy slab)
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
      const lobbyPlaquePlate = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(1.92, 0.44)),
        registerDisposable(
          new THREE.MeshStandardMaterial({
            map: lobbyPlaqueTex,
            metalness: 0.72,
            roughness: 0.24,
          })
        )
      );
      lobbyPlaquePlate.position.set(0, 0.48, 0.696);
      vitrineGroup.add(lobbyPlaquePlate);

      // Rectangular Tempered Glass Hood (4.56m x 1.24m x 1.42m) — transparent & airy
      const vHalfW = 2.28;
      const vHalfD = 0.62;
      const vBottomY = 0.928;
      const vHeight = 1.42;
      const vTopY = vBottomY + vHeight;

      const mullionGeo = registerDisposable(new THREE.BoxGeometry(0.036, vHeight, 0.036));
      const finialGeo = registerDisposable(new THREE.ConeGeometry(0.028, 0.055, 4));
      for (const [mx, mz] of [
        [-vHalfW, -vHalfD],
        [vHalfW, -vHalfD],
        [vHalfW, vHalfD],
        [-vHalfW, vHalfD],
      ]) {
        const mullion = new THREE.Mesh(mullionGeo, goldMat);
        mullion.position.set(mx, vBottomY + vHeight / 2, mz);
        vitrineGroup.add(mullion);

        const finial = new THREE.Mesh(finialGeo, goldMat);
        finial.rotation.y = Math.PI / 4;
        finial.position.set(mx, vTopY + 0.035, mz);
        vitrineGroup.add(finial);
      }

      // Top perimeter brass frame rails + warm interior showcase light bar
      const topRailXGeo = registerDisposable(new THREE.BoxGeometry(vHalfW * 2 + 0.04, 0.04, 0.044));
      const topRailZGeo = registerDisposable(new THREE.BoxGeometry(0.044, 0.04, vHalfD * 2 + 0.04));
      for (const sign of [-1, 1]) {
        const rx = new THREE.Mesh(topRailXGeo, goldMat);
        rx.position.set(0, vTopY, sign * vHalfD);
        vitrineGroup.add(rx);

        const rz = new THREE.Mesh(topRailZGeo, goldMat);
        rz.position.set(sign * vHalfW, vTopY, 0);
        vitrineGroup.add(rz);
      }

      const innerLightBar = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(4.15, 0.025, 0.05)),
        sconceBulbMat
      );
      innerLightBar.position.set(0, vTopY - 0.03, 0);
      vitrineGroup.add(innerLightBar);

      const glassMat = registerDisposable(
        new THREE.MeshPhysicalMaterial({
          color: 0xeef8ff,
          roughness: 0.04,
          metalness: 0.02,
          transmission: isSoftwareGl ? 0 : 0.92,
          ior: 1.5,
          thickness: 0.04,
          clearcoat: 1.0,
          transparent: true,
          opacity: isSoftwareGl ? 0.16 : 1,
          depthWrite: false,
        })
      );

      const frontBackGlassGeo = registerDisposable(new THREE.PlaneGeometry(vHalfW * 2 - 0.036, vHeight - 0.03));
      const leftRightGlassGeo = registerDisposable(new THREE.PlaneGeometry(vHalfD * 2 - 0.036, vHeight - 0.03));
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
        registerDisposable(new THREE.PlaneGeometry(vHalfW * 2 - 0.04, vHalfD * 2 - 0.04)),
        glassMat
      );
      topGlass.rotation.x = -Math.PI / 2;
      topGlass.position.y = vTopY + 0.01;
      topGlass.renderOrder = 4;
      vitrineGroup.add(topGlass);

      // 3 Vintage Exhibits Displayed Side-by-Side Inside the Rectangular Glass Case
      const prioritizedExhibits = [...exhibits].sort(
        (a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured))
      );
      const fallbackKeys: ProceduralModelKey[] = ['camera', 'microphone', 'recorder'];
      const slotXs = [-1.42, 0, 1.42];
      const slotYaw = [0.28, 0.08, -0.28];

      const riserBaseGeo = registerDisposable(new THREE.CylinderGeometry(0.45, 0.49, 0.055, 32));
      const riserGoldGeo = registerDisposable(new THREE.TorusGeometry(0.46, 0.015, 8, 32));

      slotXs.forEach((sx, slotIdx) => {
        const slotExhibit = prioritizedExhibits[slotIdx] || exhibits[slotIdx % Math.max(1, exhibits.length)];
        const riser = new THREE.Mesh(riserBaseGeo, darkMarbleMat);
        riser.position.set(sx, 0.955, 0);
        riser.receiveShadow = true;
        vitrineGroup.add(riser);

        const riserTrim = new THREE.Mesh(riserGoldGeo, goldMat);
        riserTrim.rotation.x = Math.PI / 2;
        riserTrim.position.set(sx, 0.982, 0);
        vitrineGroup.add(riserTrim);

        const contactShadow = createPedestalContactShadow(0.84, 0.45);
        contactShadow.position.set(sx, 0.986, 0);
        vitrineGroup.add(contactShadow);

        const modelHolder = new THREE.Group();
        modelHolder.position.set(sx, 0.988, 0);
        modelHolder.rotation.y = slotYaw[slotIdx];
        vitrineGroup.add(modelHolder);

        if (slotExhibit) {
          mountExhibitModelOnHolder(slotExhibit, modelHolder, 0.94, fallbackKeys[slotIdx]);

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
          const miniPlaque = new THREE.Mesh(
            registerDisposable(new THREE.PlaneGeometry(0.76, 0.19)),
            registerDisposable(
              new THREE.MeshStandardMaterial({
                map: miniPlaqueTex,
                metalness: 0.65,
                roughness: 0.25,
              })
            )
          );
          miniPlaque.position.set(sx, 0.98, 0.47);
          miniPlaque.rotation.x = -0.52;
          vitrineGroup.add(miniPlaque);

          const slotHitbox = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(1.34, 1.55, 1.15)),
            registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
          );
          slotHitbox.position.set(sx, 1.62, 0);
          slotHitbox.layers.set(1);
          vitrineGroup.add(slotHitbox);

          clickTargets.set(slotHitbox, {
            exhibitItem: slotExhibit,
            label: slotExhibit.title,
            sublabel: 'Nhấn để mở thiết bị 3D xoay 360°',
          });
        } else {
          const built = buildProceduralExhibit(fallbackKeys[slotIdx], isSoftwareGl);
          normalizeAndGroundModel(built.group, 0.94);
          modelHolder.add(built.group);
        }
      });

      scene.add(vitrineGroup);

      // === LEFT & RIGHT GRAND NEOCLASSICAL ARCHED PORTALS ===
      const buildGrandPortal = (opts: {
        x: number;
        z: number;
        rotY: number;
        title: string;
        kicker: string;
        target: 'paintings' | 'exhibits';
      }) => {
        const portal = new THREE.Group();
        portal.position.set(opts.x, 0, opts.z);
        portal.rotation.y = opts.rotY;

        // Flanking boiserie wall bay behind portal
        const wallSlab = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(6.8, 8.6, 0.35)),
          upperWallMat
        );
        wallSlab.position.set(0, 4.3, -0.32);
        portal.add(wallSlab);

        const wallLower = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(6.8, 1.45, 0.42)),
          walnutMat
        );
        wallLower.position.set(0, 0.725, -0.28);
        portal.add(wallLower);

        // Warm golden interior portal glow behind double doors
        const glowMat = registerDisposable(
          new THREE.MeshBasicMaterial({
            color: 0xffe4b3,
            transparent: true,
            opacity: 0.42,
          })
        );
        const innerGlow = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(2.75, 4.3)),
          glowMat
        );
        innerGlow.position.set(0, 2.15, -0.1);
        portal.add(innerGlow);

        // Fluted marble columns + gilded jambs flanking portal
        for (const sx of [-1.72, 1.72]) {
          const pBase = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.56, 0.38, 0.56)),
            creamMarbleMat
          );
          pBase.position.set(sx, 0.19, 0.12);
          portal.add(pBase);

          const pCol = new THREE.Mesh(
            registerDisposable(new THREE.CylinderGeometry(0.2, 0.23, 4.15, 16)),
            creamMarbleMat
          );
          pCol.position.set(sx, 2.45, 0.12);
          portal.add(pCol);

          const pCap = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.58, 0.26, 0.58)),
            goldMat
          );
          pCap.position.set(sx, 4.62, 0.12);
          portal.add(pCap);
        }

        // Semicircular gilded arch ring & keystone above doors
        const archRing = new THREE.Mesh(
          registerDisposable(new THREE.TorusGeometry(1.52, 0.16, 14, 36, Math.PI)),
          goldMat
        );
        archRing.position.set(0, 4.55, 0.12);
        portal.add(archRing);

        // Glowing stained-glass lunette fanlight inside the arch
        const fanlight = new THREE.Mesh(
          registerDisposable(new THREE.CircleGeometry(1.38, 32, 0, Math.PI)),
          registerDisposable(
            new THREE.MeshBasicMaterial({
              color: 0xffdf9e,
              transparent: true,
              opacity: 0.42,
            })
          )
        );
        fanlight.position.set(0, 4.55, 0.04);
        portal.add(fanlight);

        // Ornate gilded signboard suspended cleanly over the arch
        const signTex = registerDisposable(
          createDoorSignTexture(
            opts.title,
            opts.kicker,
            canvasRedrawTasks,
            opts.target === 'paintings'
              ? settings.textStyles?.leftHallTitle
              : settings.textStyles?.rightHallTitle
          )
        );
        signTex.anisotropy = maxAniso;
        const signFrame = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(3.85, 1.12, 0.18)),
          goldMat
        );
        signFrame.position.set(0, 6.72, 0.15);
        portal.add(signFrame);

        const signFace = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(3.64, 0.96)),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: signTex,
              roughness: 0.3,
              metalness: 0.25,
            })
          )
        );
        signFace.position.set(0, 6.72, 0.25);
        portal.add(signFace);

        // Warm wall torches flanking the arch
        for (const sx of [-2.35, 2.35]) {
          const arm = new THREE.Mesh(
            registerDisposable(new THREE.BoxGeometry(0.12, 0.32, 0.2)),
            goldMat
          );
          arm.position.set(sx, 3.2, 0.04);
          portal.add(arm);

          const bulb = new THREE.Mesh(
            registerDisposable(new THREE.SphereGeometry(0.13, 12, 12)),
            sconceBulbMat
          );
          bulb.position.set(sx, 3.42, 0.14);
          portal.add(bulb);
        }

        // Animated Double Doors with gold molding panels
        const doorLeafGeo = registerDisposable(new THREE.BoxGeometry(1.34, 4.45, 0.12));
        const panelInsetGeo = registerDisposable(new THREE.BoxGeometry(0.94, 1.62, 0.145));
        const handleGeo = registerDisposable(new THREE.SphereGeometry(0.075, 12, 12));

        const pivotL = new THREE.Group();
        pivotL.position.set(-1.36, 2.225, 0.08);
        const leafL = new THREE.Mesh(doorLeafGeo, walnutMat);
        leafL.position.x = 0.67;
        pivotL.add(leafL);
        const insetL1 = new THREE.Mesh(panelInsetGeo, goldMat);
        insetL1.position.set(0.67, 0.95, 0.01);
        pivotL.add(insetL1);
        const insetL2 = new THREE.Mesh(panelInsetGeo, goldMat);
        insetL2.position.set(0.67, -0.95, 0.01);
        pivotL.add(insetL2);
        const handleL = new THREE.Mesh(handleGeo, goldMat);
        handleL.position.set(1.16, -0.1, 0.1);
        pivotL.add(handleL);
        portal.add(pivotL);

        const pivotR = new THREE.Group();
        pivotR.position.set(1.36, 2.225, 0.08);
        const leafR = new THREE.Mesh(doorLeafGeo, walnutMat);
        leafR.position.x = -0.67;
        pivotR.add(leafR);
        const insetR1 = new THREE.Mesh(panelInsetGeo, goldMat);
        insetR1.position.set(-0.67, 0.95, 0.01);
        pivotR.add(insetR1);
        const insetR2 = new THREE.Mesh(panelInsetGeo, goldMat);
        insetR2.position.set(-0.67, -0.95, 0.01);
        pivotR.add(insetR2);
        const handleR = new THREE.Mesh(handleGeo, goldMat);
        handleR.position.set(-1.16, -0.1, 0.1);
        pivotR.add(handleR);
        portal.add(pivotR);

        // Layer 1 clickable hitbox covering archway + signboard
        const hitbox = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(4.0, 7.2, 0.7)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.position.set(0, 3.6, 0.2);
        hitbox.layers.set(1);
        portal.add(hitbox);

        portal.updateMatrixWorld(true);
        const worldApproach = new THREE.Vector3(0, 2.15, 4.2).applyMatrix4(portal.matrixWorld);
        const worldThrough = new THREE.Vector3(0, 2.0, -2.0).applyMatrix4(portal.matrixWorld);

        clickTargets.set(hitbox, {
          portal: opts.target,
          label: opts.title,
          sublabel: 'Nhấn vào cửa để bước vào phòng thảm đỏ',
          focusCamPos: worldApproach,
          focusLookAt: worldThrough,
        });

        const threshold = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(3.4, 0.07, 0.7)),
          goldMat
        );
        threshold.position.set(0, 0.035, 0.18);
        portal.add(threshold);

        scene.add(portal);
        return { pivotL, pivotR, innerGlow };
      };

      const leftP = buildGrandPortal({
        x: -5.85,
        z: -5.4,
        rotY: 0.42,
        title: settings.leftHallTitle,
        kicker: 'CÁNH TRÁI · TRIỂN LÃM MỸ THUẬT',
        target: 'paintings',
      });
      leftDoorPivotL = leftP.pivotL;
      leftDoorPivotR = leftP.pivotR;
      leftGlowMesh = leftP.innerGlow;

      const rightP = buildGrandPortal({
        x: 5.85,
        z: -5.4,
        rotY: -0.42,
        title: settings.rightHallTitle,
        kicker: 'CÁNH PHẢI · DI SẢN TRUYỀN HÌNH',
        target: 'exhibits',
      });
      rightDoorPivotL = rightP.pivotL;
      rightDoorPivotR = rightP.pivotR;
      rightGlowMesh = rightP.innerGlow;

      // === 16:9 GRAND LOBBY TELEVISION DISPLAY & MP4 PLAYER ===
      const hasLobbyTvVideo = Boolean(settings.lobbyTvVideoUrl && settings.lobbyTvVideoUrl.trim());
      const resolvedLobbyTvUrl = hasLobbyTvVideo
        ? resolveDriveMediaUrl(settings.lobbyTvVideoUrl, 'video')
        : '';

      const tvGroup = new THREE.Group();
      tvGroup.position.set(5.45, 0, 0.45);
      tvGroup.rotation.y = -0.64;

      const tvPlinth = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.28, 0.14, 0.92)),
        darkMarbleMat
      );
      tvPlinth.position.y = 0.07;
      tvPlinth.receiveShadow = true;
      tvGroup.add(tvPlinth);

      const tvPlinthTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.34, 0.04, 0.96)),
        goldMat
      );
      tvPlinthTrim.position.y = 0.15;
      tvGroup.add(tvPlinthTrim);

      const tvCabinet = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(1.62, 0.86, 0.46)),
        walnutMat
      );
      tvCabinet.position.y = 0.6;
      tvCabinet.castShadow = !isSoftwareGl;
      tvCabinet.receiveShadow = true;
      tvGroup.add(tvCabinet);

      const tvCabTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(1.42, 0.66, 0.04)),
        goldMat
      );
      tvCabTrim.position.set(0, 0.6, 0.22);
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
        registerDisposable(new THREE.PlaneGeometry(1.26, 0.34)),
        registerDisposable(
          new THREE.MeshStandardMaterial({
            map: tvPedestalPlaqueTex,
            metalness: 0.65,
            roughness: 0.24,
          })
        )
      );
      tvPedestalPlaque.position.set(0, 0.6, 0.246);
      tvGroup.add(tvPedestalPlaque);

      for (const sx of [-0.56, 0.56]) {
        const riser = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(0.11, 0.52, 0.14)),
          goldMat
        );
        riser.position.set(sx, 1.24, -0.02);
        tvGroup.add(riser);
      }

      const tvOuterFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.18, 1.88, 0.12)),
        goldMat
      );
      tvOuterFrame.position.set(0, 2.24, 0);
      tvOuterFrame.castShadow = !isSoftwareGl;
      tvGroup.add(tvOuterFrame);

      const tvInnerBezel = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.02, 1.72, 0.135)),
        darkMarbleMat
      );
      tvInnerBezel.position.set(0, 2.24, 0.008);
      tvGroup.add(tvInnerBezel);

      const tvSoundbar = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.88, 0.1, 0.15)),
        darkMarbleMat
      );
      tvSoundbar.position.set(0, 1.38, 0.02);
      tvGroup.add(tvSoundbar);

      const tvPowerLedMat = registerDisposable(
        new THREE.MeshBasicMaterial({ color: hasLobbyTvVideo ? 0x34d399 : 0xfbbf24 })
      );
      const tvPowerLed = new THREE.Mesh(
        registerDisposable(new THREE.SphereGeometry(0.022, 10, 10)),
        tvPowerLedMat
      );
      tvPowerLed.position.set(1.34, 1.38, 0.095);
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
      // Exact 16:9 screen dimensions (2.88m x 1.62m)
      const tvScreen = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(2.88, 1.62)),
        tvScreenMat
      );
      tvScreen.position.set(0, 2.24, 0.082);
      tvGroup.add(tvScreen);

      const tvHitbox = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.32, 3.15, 0.85)),
        registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
      );
      tvHitbox.position.set(0, 1.78, 0.12);
      tvHitbox.layers.set(1);
      tvGroup.add(tvHitbox);

      scene.add(tvGroup);

      tvGroup.updateMatrixWorld(true);
      const tvViewCamPos = new THREE.Vector3(0.15, 2.28, 4.35).applyMatrix4(tvGroup.matrixWorld);
      const tvViewLookPos = new THREE.Vector3(0, 2.15, 0).applyMatrix4(tvGroup.matrixWorld);

      const tvTargetInfo: ClickTarget = {
        portal: 'tv-toggle',
        label: settings.lobbyTvVideoTitle || 'Tivi Đại Sảnh 16:9',
        sublabel: hasLobbyTvVideo
          ? 'Nhấn để phát video MP4 (nhạc nền sẽ tự tạm dừng)'
          : 'Chưa có file MP4 · Hãy tải lên trong Quản trị',
        focusCamPos: tvViewCamPos,
        focusLookAt: tvViewLookPos,
      };
      clickTargets.set(tvHitbox, tvTargetInfo);

      tvStopFn = (notifyParent = true) => {
        if (tvVideoEl) {
          try {
            tvVideoEl.pause();
            tvVideoEl.currentTime = 0;
          } catch {
            // ignore
          }
        }
        tvScreenMat.map = tvIdleTex;
        tvScreenMat.needsUpdate = true;
        tvPowerLedMat.color.setHex(hasLobbyTvVideo ? 0x34d399 : 0xfbbf24);
        isTvPlaying = false;
        setTvPlaying(false);
        tvTargetInfo.sublabel = hasLobbyTvVideo
          ? 'Nhấn để phát video MP4 (nhạc nền sẽ tự tạm dừng)'
          : 'Chưa có file MP4 · Hãy tải lên trong Quản trị';
        if (notifyParent) {
          onLobbyTvPlaybackChangeRef.current?.(false);
        }
        requestRender();
      };

      tvToggleFn = () => {
        if (isTvPlaying) {
          tvStopFn(true);
          return;
        }
        if (!resolvedLobbyTvUrl) {
          setTvNotice(
            'Chưa có tệp video MP4 cho Tivi Đại sảnh. Hãy vào Quản trị → Giao diện, Sảnh 3D & Nhạc nền để tải file MP4.'
          );
          return;
        }

        onLobbyTvPlaybackChangeRef.current?.(true);

        if (!tvVideoEl) {
          tvVideoEl = document.createElement('video');
          tvVideoEl.crossOrigin = 'anonymous';
          tvVideoEl.playsInline = true;
          tvVideoEl.preload = 'auto';
          tvVideoEl.loop = false;
          tvVideoEl.muted = false;
          tvVideoEl.src = resolvedLobbyTvUrl;

          tvVideoEl.addEventListener('ended', () => {
            if (disposed) return;
            tvStopFn(true);
          });

          tvVideoEl.addEventListener('error', () => {
            if (disposed) return;
            tvStopFn(true);
            setTvNotice(
              'Không thể phát video MP4 này. Hãy kiểm tra file MP4 chuẩn H.264/AAC và quyền chia sẻ công khai.'
            );
          });

          tvVideoTex = new THREE.VideoTexture(tvVideoEl);
          tvVideoTex.colorSpace = THREE.SRGBColorSpace;
          tvVideoTex.minFilter = THREE.LinearFilter;
          tvVideoTex.magFilter = THREE.LinearFilter;
          tvVideoTex.generateMipmaps = false;
        } else {
          try {
            tvVideoEl.currentTime = 0;
          } catch {
            // ignore
          }
        }

        tvScreenMat.map = tvVideoTex;
        tvScreenMat.needsUpdate = true;
        tvPowerLedMat.color.setHex(0xf87171);
        isTvPlaying = true;
        setTvPlaying(true);
        tvTargetInfo.sublabel = 'Đang phát video · Nhấn vào tivi để dừng và phát lại nhạc nền';
        lobbyGlideGoal = {
          camPos: tvViewCamPos.clone(),
          targetPos: tvViewLookPos.clone(),
        };
        requestRender();

        void tvVideoEl.play().catch(() => {
          if (disposed) return;
          tvStopFn(true);
          setTvNotice('Trình duyệt không thể phát video MP4. Vui lòng bấm lại vào màn hình tivi.');
        });
      };

      // Setup Grand Lobby Camera & OrbitControls (focused slightly lower & wider so vitrine + both portals read cleanly)
      camera.position.set(0, 2.65, 8.85);
      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 1.85, -2.0);
      controls.enablePan = false;
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.minDistance = 4.4;
      controls.maxDistance = 12.6;
      controls.minPolarAngle = 0.85;
      controls.maxPolarAngle = 1.48;
      controls.minAzimuthAngle = -0.96;
      controls.maxAzimuthAngle = 0.96;
      controls.addEventListener('start', () => {
        lobbyGlideGoal = null;
      });
      controls.update();
    } else if (room === 'paintings') {
      // ================= GRAND ROYAL RED-CARPET PAINTINGS CORRIDOR =================
      const isPaintingsRoom = true;
      const itemsCount = paintingsList.length;
      const bays = Math.max(3, Math.ceil(itemsCount / 2));
      const baySpacing = 4.4;
      const corridorLength = bays * baySpacing + 7.2;
      const halfWidth = 4.9;
      const startZ = 4.2;
      const endZ = startZ - corridorLength;
      minCorridorZ = endZ + 3.8;

      corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, initialCorridorZ));
      corridorCurrentZ = corridorTargetZ;

      const midZ = (startZ + endZ) / 2;

      // Luxury marble floor across corridor
      const floor = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(halfWidth * 2 + 1, corridorLength + 2)),
        marbleFloorMat
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(0, 0, midZ);
      floor.receiveShadow = true;
      scene.add(floor);

      // Plush Royal Red Carpet runner down center
      const carpetTex = registerDisposable(createRedCarpetTexture());
      carpetTex.anisotropy = maxAniso;
      carpetTex.repeat.set(1, Math.max(4, Math.round(corridorLength / 3)));
      const corridorCarpetMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: carpetTex,
          roughness: 0.85,
          metalness: 0.03,
        })
      );
      const carpet = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(3.2, corridorLength - 0.8)),
        corridorCarpetMat
      );
      carpet.rotation.x = -Math.PI / 2;
      carpet.position.set(0, 0.018, midZ);
      carpet.receiveShadow = true;
      scene.add(carpet);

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
          isPaintingsRoom ? settings.leftHallTitle : settings.rightHallTitle,
          settings.lobbyPlaqueTitle,
          canvasRedrawTasks,
          isPaintingsRoom
            ? settings.textStyles?.leftHallTitle
            : settings.textStyles?.rightHallTitle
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
      }) => {
        const isLeft = opts.index % 2 === 0;
        const row = Math.floor(opts.index / 2);
        const z = -1.6 - row * baySpacing;
        const wallX = isLeft ? -(halfWidth - 0.06) : halfWidth - 0.06;
        const rotY = isLeft ? Math.PI / 2 : -Math.PI / 2;

        const frameGroup = new THREE.Group();
        frameGroup.position.set(wallX, 2.85, z);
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

        const resolvedImg = resolveDriveMediaUrl(opts.imageUrl, 'image');
        if (resolvedImg) {
          textureLoader.load(
            resolvedImg,
            (loadedTex) => {
              if (disposed) {
                loadedTex.dispose();
                return;
              }
              loadedTex.colorSpace = THREE.SRGBColorSpace;
              loadedTex.anisotropy = maxAniso;
              artMat.map = loadedTex;
              artMat.needsUpdate = true;
              disposables.push(loadedTex);
              requestRender();
            },
            undefined,
            () => {
              // Keep graceful placeholder texture
            }
          );
        }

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

        // Engraved museum plaque beneath frame
        const plaqueTex = registerDisposable(
          createItemPlaqueTexture(
            opts.title,
            opts.subtitle,
            canvasRedrawTasks,
            opts.titleStyle,
            opts.subtitleStyle
          )
        );
        plaqueTex.anisotropy = maxAniso;
        const plaqueMesh = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(1.52, 0.38)),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: plaqueTex,
              metalness: 0.62,
              roughness: 0.26,
            })
          )
        );
        plaqueMesh.position.set(0, -1.36, 0.04);
        frameGroup.add(plaqueMesh);

        // Layer 1 clickable hitbox
        const hitbox = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(3.0, 2.8, 0.4)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.position.set(0, -0.15, 0.15);
        hitbox.layers.set(1);
        frameGroup.add(hitbox);

        scene.add(frameGroup);

        const camX = isLeft ? wallX + 3.25 : wallX - 3.25;
        const camPose = new THREE.Vector3(camX, 2.45, z);
        const lookPose = new THREE.Vector3(wallX, 2.7, z);
        corridorItemPoses[opts.index] = { camPos: camPose, lookAt: lookPose };

        clickTargets.set(hitbox, {
          itemIndex: opts.index,
          label: opts.title,
          sublabel: opts.hoverHint,
          focusCamPos: camPose,
          focusLookAt: lookPose,
        });
      };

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

      camera.position.set(0, 2.15, corridorCurrentZ);
      camera.lookAt(0, 2.4, corridorCurrentZ - 6);
    } else {
      // ================= GRAND EXPANSIVE 3D EQUIPMENT PAVILION (ROUND PEDESTALS) =================
      const rows = Math.max(2, Math.ceil(exhibits.length / 2));
      const rowSpacing = 7.4;
      const hallLength = rows * rowSpacing + 10.6;
      const halfWidth = 11.4; // 22.8m total width for an airy, expansive museum feel
      const startZ = 5.4;
      const endZ = startZ - hallLength;
      minCorridorZ = endZ + 4.8;

      corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, initialCorridorZ));
      corridorCurrentZ = corridorTargetZ;

      const midZ = (startZ + endZ) / 2;

      // Wide inlaid Calacatta & Nero Marquina marble floor
      const wideFloorTex = registerDisposable(createLuxuryMarbleFloorTexture());
      wideFloorTex.anisotropy = maxAniso;
      wideFloorTex.repeat.set(14, Math.max(10, Math.round(hallLength / 2.2)));
      const wideMarbleMat = registerDisposable(
        new THREE.MeshPhysicalMaterial({
          map: wideFloorTex,
          roughness: 0.18,
          metalness: 0.08,
          clearcoat: 0.85,
          clearcoatRoughness: 0.14,
        })
      );
      const floor = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(halfWidth * 2 + 1, hallLength + 2)),
        wideMarbleMat
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(0, 0, midZ);
      floor.receiveShadow = true;
      scene.add(floor);

      // Central Royal Red Carpet promenade (open vista without dense fence clutter)
      const carpetTex = registerDisposable(createRedCarpetTexture());
      carpetTex.anisotropy = maxAniso;
      carpetTex.repeat.set(1, Math.max(6, Math.round(hallLength / 3)));
      const hallCarpetMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          map: carpetTex,
          roughness: 0.85,
          metalness: 0.03,
        })
      );
      const carpet = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(3.4, hallLength - 1.2)),
        hallCarpetMat
      );
      carpet.rotation.x = -Math.PI / 2;
      carpet.position.set(0, 0.02, midZ);
      carpet.receiveShadow = true;
      scene.add(carpet);

      // Distant perimeter walls + walnut wainscoting + gilded dado & crown moldings
      const sideWallGeo = registerDisposable(new THREE.BoxGeometry(0.4, 7.6, hallLength + 1));
      const sideWainscotGeo = registerDisposable(new THREE.BoxGeometry(0.48, 1.45, hallLength + 1));
      const sideRailGeo = registerDisposable(new THREE.BoxGeometry(0.54, 0.12, hallLength + 1));
      const sideCrownGeo = registerDisposable(new THREE.BoxGeometry(0.64, 0.3, hallLength + 1));

      for (const side of [-1, 1]) {
        const wall = new THREE.Mesh(sideWallGeo, upperWallMat);
        wall.position.set(side * (halfWidth + 0.18), 3.8, midZ);
        scene.add(wall);

        const wainscot = new THREE.Mesh(sideWainscotGeo, walnutMat);
        wainscot.position.set(side * (halfWidth + 0.16), 0.725, midZ);
        scene.add(wainscot);

        const rail = new THREE.Mesh(sideRailGeo, goldMat);
        rail.position.set(side * (halfWidth + 0.16), 1.48, midZ);
        scene.add(rail);

        const crown = new THREE.Mesh(sideCrownGeo, goldMat);
        crown.position.set(side * (halfWidth + 0.14), 7.45, midZ);
        scene.add(crown);
      }

      // Soaring Elliptical Coffered Vault Ceiling + Central Luminous Skylight Spine
      const vaultGeo = registerDisposable(
        new THREE.CylinderGeometry(
          halfWidth + 0.25,
          halfWidth + 0.25,
          hallLength + 1,
          28,
          1,
          true,
          0,
          Math.PI
        )
      );
      const vaultMat = registerDisposable(
        new THREE.MeshStandardMaterial({
          color: 0x241a13,
          roughness: 0.84,
          side: THREE.BackSide,
        })
      );
      const vault = new THREE.Mesh(vaultGeo, vaultMat);
      vault.rotation.z = Math.PI / 2;
      vault.rotation.y = Math.PI / 2;
      vault.scale.y = 0.42;
      vault.position.set(0, 7.4, midZ);
      scene.add(vault);

      const skylightStrip = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(3.2, hallLength - 1.6)),
        registerDisposable(
          new THREE.MeshBasicMaterial({
            color: 0xfff0cc,
            transparent: true,
            opacity: 0.26,
            side: THREE.DoubleSide,
          })
        )
      );
      skylightStrip.rotation.x = Math.PI / 2;
      skylightStrip.position.set(0, 7.4 + halfWidth * 0.42 - 0.18, midZ);
      scene.add(skylightStrip);

      // Architectural pilasters, sconces & elliptical vault ribs spaced generously along the vast hall
      const pilasterGeo = registerDisposable(new THREE.BoxGeometry(0.24, 5.8, 0.42));
      const pilasterCapGeo = registerDisposable(new THREE.BoxGeometry(0.36, 0.26, 0.54));
      const archRibGeo = registerDisposable(
        new THREE.TorusGeometry(halfWidth + 0.02, 0.13, 10, 36, Math.PI)
      );

      for (let z = 1.6; z > endZ + 1.2; z -= rowSpacing) {
        const rib = new THREE.Mesh(archRibGeo, goldMat);
        rib.scale.y = 0.42;
        rib.position.set(0, 7.4, z);
        scene.add(rib);

        for (const side of [-1, 1]) {
          const pilaster = new THREE.Mesh(pilasterGeo, creamMarbleMat);
          pilaster.position.set(side * (halfWidth - 0.04), 4.45, z);
          scene.add(pilaster);

          const pCap = new THREE.Mesh(pilasterCapGeo, goldMat);
          pCap.position.set(side * (halfWidth - 0.05), 7.3, z);
          scene.add(pCap);
        }
      }

      for (let rowIdx = 0; rowIdx < rows; rowIdx++) {
        const rowZ = -2.0 - rowIdx * rowSpacing;
        const ch = buildChandelier(1.1);
        ch.position.set(0, 10.78, rowZ);
        scene.add(ch);
      }

      // Grand Far-End Focal Arch Wall
      const farWall = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(halfWidth * 2 + 1, 11.2, 0.4)),
        upperWallMat
      );
      farWall.position.set(0, 5.6, endZ);
      scene.add(farWall);

      const farArchRing = new THREE.Mesh(
        registerDisposable(new THREE.TorusGeometry(3.2, 0.18, 12, 36, Math.PI)),
        goldMat
      );
      farArchRing.position.set(0, 4.1, endZ + 0.24);
      scene.add(farArchRing);

      const farSignTex = registerDisposable(
        createDoorSignTexture(
          settings.rightHallTitle,
          settings.lobbyPlaqueTitle,
          canvasRedrawTasks,
          settings.textStyles?.rightHallTitle
        )
      );
      farSignTex.anisotropy = maxAniso;
      const farSignFrame = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(5.2, 1.45, 0.16)),
        goldMat
      );
      farSignFrame.position.set(0, 3.8, endZ + 0.22);
      scene.add(farSignFrame);

      const farPlaque = new THREE.Mesh(
        registerDisposable(new THREE.PlaneGeometry(4.95, 1.25)),
        registerDisposable(new THREE.MeshStandardMaterial({ map: farSignTex, roughness: 0.3 }))
      );
      farPlaque.position.set(0, 3.8, endZ + 0.31);
      scene.add(farPlaque);

      // Rear Wall behind visitor with ornate Double Doors back to Lobby
      const rearWall = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(halfWidth * 2 + 1, 11.2, 0.4)),
        upperWallMat
      );
      rearWall.position.set(0, 5.6, startZ);
      scene.add(rearWall);

      const backDoorPanel = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(2.8, 4.1, 0.16)),
        walnutMat
      );
      backDoorPanel.position.set(0, 2.05, startZ - 0.22);
      scene.add(backDoorPanel);

      const backDoorTrim = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.1, 4.35, 0.12)),
        goldMat
      );
      backDoorTrim.position.set(0, 2.15, startZ - 0.18);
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
      backDoorSign.position.set(0, 4.95, startZ - 0.26);
      scene.add(backDoorSign);

      const backHitbox = new THREE.Mesh(
        registerDisposable(new THREE.BoxGeometry(3.0, 4.8, 0.4)),
        registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
      );
      backHitbox.position.set(0, 2.4, startZ - 0.22);
      backHitbox.layers.set(1);
      scene.add(backHitbox);
      clickTargets.set(backHitbox, {
        portal: 'back-lobby',
        label: 'Quay lại Đại sảnh',
        sublabel: 'Trở về sảnh trung tâm BẢO TÀNG SỐ HTV',
      });

      // === ROUND MUSEUM PEDESTALS ("BỤC TRÒN") SPACED GENEROUSLY ACROSS THE WIDE GALLERY ===
      const medallionGeo = registerDisposable(new THREE.CylinderGeometry(1.92, 2.02, 0.024, 48));
      const medallionRingGeo = registerDisposable(new THREE.TorusGeometry(1.96, 0.032, 8, 48));
      const pedBaseGeo = registerDisposable(new THREE.CylinderGeometry(1.18, 1.28, 0.12, 48));
      const pedColGeo = registerDisposable(new THREE.CylinderGeometry(0.98, 1.06, 0.78, 48));
      const pedCollarGeo = registerDisposable(new THREE.TorusGeometry(1.01, 0.028, 10, 48));
      const pedTopRimGeo = registerDisposable(new THREE.CylinderGeometry(1.12, 1.04, 0.08, 48));
      const pedVelvetTopGeo = registerDisposable(new THREE.CylinderGeometry(1.04, 1.04, 0.024, 48));
      const pedVelvetMat = registerDisposable(
        new THREE.MeshStandardMaterial({ color: 0x261212, roughness: 0.9, metalness: 0.04 })
      );
      const pendantRodGeo = registerDisposable(new THREE.CylinderGeometry(0.02, 0.02, 1, 8));
      const pendantCapGeo = registerDisposable(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 16));
      const pendantCanGeo = registerDisposable(new THREE.CylinderGeometry(0.11, 0.15, 0.26, 16));
      const pendantLensGeo = registerDisposable(new THREE.CircleGeometry(0.11, 16));

      const domeGlassMat = registerDisposable(
        new THREE.MeshPhysicalMaterial({
          color: 0xeaf6ff,
          roughness: 0.04,
          metalness: 0.02,
          transmission: isSoftwareGl ? 0 : 0.9,
          ior: 1.5,
          thickness: 0.04,
          clearcoat: 1.0,
          transparent: true,
          opacity: isSoftwareGl ? 0.16 : 1,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );

      const fallbackKeys: ProceduralModelKey[] = ['camera', 'microphone', 'recorder'];

      exhibits.forEach((ex, idx) => {
        const row = Math.floor(idx / 2);
        const isOddLastCenter = exhibits.length % 2 === 1 && idx === exhibits.length - 1;
        const isLeft = idx % 2 === 0;
        const px = isOddLastCenter ? 0 : isLeft ? -4.95 : 4.95;
        const pz = -2.0 - row * rowSpacing;

        const pedGroup = new THREE.Group();
        pedGroup.position.set(px, 0, pz);

        // Floor marble medallion + brass ring grounding the round pedestal
        const medallion = new THREE.Mesh(medallionGeo, creamMarbleMat);
        medallion.position.y = 0.022;
        medallion.receiveShadow = true;
        pedGroup.add(medallion);

        const medallionRing = new THREE.Mesh(medallionRingGeo, goldMat);
        medallionRing.rotation.x = Math.PI / 2;
        medallionRing.position.y = 0.036;
        pedGroup.add(medallionRing);

        // Tiered round marble & brushed brass museum pedestal
        const pBase = new THREE.Mesh(pedBaseGeo, goldMat);
        pBase.position.y = 0.09;
        pBase.receiveShadow = true;
        pedGroup.add(pBase);

        const pCol = new THREE.Mesh(pedColGeo, darkMarbleMat);
        pCol.position.y = 0.54;
        pCol.castShadow = !isSoftwareGl;
        pCol.receiveShadow = true;
        pedGroup.add(pCol);

        const pCollar = new THREE.Mesh(pedCollarGeo, goldMat);
        pCollar.rotation.x = Math.PI / 2;
        pCollar.position.y = 0.92;
        pedGroup.add(pCollar);

        const pTopRim = new THREE.Mesh(pedTopRimGeo, goldMat);
        pTopRim.position.y = 0.96;
        pTopRim.receiveShadow = true;
        pedGroup.add(pTopRim);

        const pVelvetTop = new THREE.Mesh(pedVelvetTopGeo, pedVelvetMat);
        pVelvetTop.position.y = 1.008;
        pVelvetTop.receiveShadow = true;
        pedGroup.add(pVelvetTop);

        // Warm overhead spotlight pool on top of pedestal
        const topGlow = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(2.35, 2.35)),
          warmGlowMat
        );
        topGlow.rotation.x = -Math.PI / 2;
        topGlow.position.y = 1.024;
        pedGroup.add(topGlow);

        const contactShadow = createPedestalContactShadow(1.48, 0.52);
        contactShadow.position.y = 1.028;
        pedGroup.add(contactShadow);

        // Overhead suspended track pendant lamp anchored cleanly into the elliptical vault ceiling
        const ceilY = 7.4 + 0.42 * Math.sqrt(Math.max(1, (halfWidth + 0.25) ** 2 - px * px));
        const pRodHeight = Math.max(2.0, ceilY - 5.84);
        const pRod = new THREE.Mesh(pendantRodGeo, goldMat);
        pRod.scale.y = pRodHeight;
        pRod.position.set(0, 5.84 + pRodHeight * 0.5, 0);
        pedGroup.add(pRod);

        const pCapDisc = new THREE.Mesh(pendantCapGeo, goldMat);
        pCapDisc.position.set(0, ceilY - 0.03, 0);
        pedGroup.add(pCapDisc);

        const pCan = new THREE.Mesh(pendantCanGeo, darkMarbleMat);
        pCan.position.set(0, 5.75, 0);
        pedGroup.add(pCan);

        const pLens = new THREE.Mesh(pendantLensGeo, sconceBulbMat);
        pLens.rotation.x = Math.PI / 2;
        pLens.position.set(0, 5.61, 0);
        pedGroup.add(pLens);

        // Optional circular protective glass vitrine if configured on exhibit
        if (ex.hasGlassCase) {
          const glassCyl = new THREE.Mesh(
            registerDisposable(new THREE.CylinderGeometry(0.95, 0.95, 1.72, 36, 1, true)),
            domeGlassMat
          );
          glassCyl.position.y = 1.88;
          glassCyl.renderOrder = 4;
          pedGroup.add(glassCyl);

          const domeTopRing = new THREE.Mesh(
            registerDisposable(new THREE.TorusGeometry(0.95, 0.025, 10, 36)),
            goldMat
          );
          domeTopRing.rotation.x = Math.PI / 2;
          domeTopRing.position.y = 2.74;
          pedGroup.add(domeTopRing);

          const domeCap = new THREE.Mesh(
            registerDisposable(new THREE.CircleGeometry(0.95, 36)),
            domeGlassMat
          );
          domeCap.rotation.x = -Math.PI / 2;
          domeCap.position.y = 2.745;
          domeCap.renderOrder = 4;
          pedGroup.add(domeCap);
        }

        // Angled brass plaque oriented cleanly toward the central promenade visitor
        const plaqueTex = registerDisposable(
          createItemPlaqueTexture(
            ex.title,
            `${ex.accessionCode} · ${ex.era}`,
            canvasRedrawTasks,
            ex.textStyles?.title,
            ex.textStyles?.meta
          )
        );
        plaqueTex.anisotropy = maxAniso;
        const plaquePivot = new THREE.Group();
        const plaqueAngle = isOddLastCenter ? 0 : isLeft ? 0.56 : -0.56;
        plaquePivot.rotation.y = plaqueAngle;

        const plaquePost = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(0.02, 0.024, 0.45, 10)),
          goldMat
        );
        plaquePost.position.set(0, 0.25, 1.24);
        plaquePivot.add(plaquePost);

        const plaqueHead = new THREE.Group();
        plaqueHead.position.set(0, 0.54, 1.28);
        plaqueHead.rotation.x = -0.35;

        const plaqueStandBacking = new THREE.Mesh(
          registerDisposable(new THREE.BoxGeometry(1.16, 0.34, 0.04)),
          goldMat
        );
        plaqueHead.add(plaqueStandBacking);

        const plaqueMesh = new THREE.Mesh(
          registerDisposable(new THREE.PlaneGeometry(1.08, 0.28)),
          registerDisposable(
            new THREE.MeshStandardMaterial({
              map: plaqueTex,
              metalness: 0.65,
              roughness: 0.24,
            })
          )
        );
        plaqueMesh.position.set(0, 0, 0.024);
        plaqueHead.add(plaqueMesh);
        plaquePivot.add(plaqueHead);

        pedGroup.add(plaquePivot);

        // 3D Exhibit Model mounted on top of the round pedestal (y = 1.028)
        const modelHolder = new THREE.Group();
        modelHolder.position.y = 1.03;
        modelHolder.rotation.y = plaqueAngle;
        pedGroup.add(modelHolder);

        mountExhibitModelOnHolder(
          ex,
          modelHolder,
          ex.hasGlassCase ? 1.22 : 1.56,
          fallbackKeys[idx % fallbackKeys.length]
        );
        if (ex.autoRotateOnOpen !== false) {
          pedestalSpinners.push(modelHolder);
        }

        // Layer 1 Hitbox covering round pedestal + 3D model
        const hitbox = new THREE.Mesh(
          registerDisposable(new THREE.CylinderGeometry(1.42, 1.42, 2.95, 16)),
          registerDisposable(new THREE.MeshBasicMaterial({ visible: false }))
        );
        hitbox.position.y = 1.48;
        hitbox.layers.set(1);
        pedGroup.add(hitbox);

        scene.add(pedGroup);

        const approachZ = pz + 3.8;
        const approachX = isOddLastCenter ? 0 : isLeft ? -1.4 : 1.4;
        const camPose = new THREE.Vector3(approachX, 2.35, approachZ);
        const lookPose = new THREE.Vector3(px, 1.7, pz);
        corridorItemPoses[idx] = { camPos: camPose, lookAt: lookPose };

        clickTargets.set(hitbox, {
          itemIndex: idx,
          exhibitItem: ex,
          label: ex.title,
          sublabel: 'Nhấn để mở mô hình 3D xoay 360° & chi tiết hiện vật',
          focusCamPos: camPose,
          focusLookAt: lookPose,
        });
      });

      camera.position.set(0, 2.38, corridorCurrentZ);
      camera.lookAt(0, 2.1, corridorCurrentZ - 6);
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ============ RENDER LOOP & INTERACTION ============
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickTime = performance.now();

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
        const now = performance.now();
        const rawDt = Math.max(0.001, (now - lastTickTime) / 1000);
        const dt = Math.min(0.05, rawDt);
        lastTickTime = now;

        let needsMoreFrames = isTvPlaying;

        if (isTvPlaying && tvVideoTex && tvVideoEl && tvVideoEl.readyState >= 2) {
          tvVideoTex.needsUpdate = true;
        }

        if (room === 'exhibits' && !isSoftwareGl && pedestalSpinners.length > 0) {
          for (let i = 0; i < pedestalSpinners.length; i++) {
            pedestalSpinners[i].rotation.y += dt * 0.28;
          }
          needsMoreFrames = true;
        }

        if (doorAnim) {
          doorAnim.elapsed += dt;
          const rawT = Math.min(1, doorAnim.elapsed / doorAnim.duration);
          const easeT = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

          const openAngle = Math.min(1, rawT * 1.45) * 1.38;
          if (doorAnim.target === 'paintings' && leftDoorPivotL && leftDoorPivotR) {
            leftDoorPivotL.rotation.y = -openAngle;
            leftDoorPivotR.rotation.y = openAngle;
            if (leftGlowMesh) {
              (leftGlowMesh.material as THREE.MeshBasicMaterial).opacity = 0.42 + easeT * 0.52;
            }
          } else if (doorAnim.target === 'exhibits' && rightDoorPivotL && rightDoorPivotR) {
            rightDoorPivotL.rotation.y = -openAngle;
            rightDoorPivotR.rotation.y = openAngle;
            if (rightGlowMesh) {
              (rightGlowMesh.material as THREE.MeshBasicMaterial).opacity = 0.42 + easeT * 0.52;
            }
          }

          camera.position.lerpVectors(doorAnim.startCamPos, doorAnim.endCamPos, easeT);
          _lookGoal.lerpVectors(doorAnim.startTargetPos, doorAnim.endTargetPos, easeT);
          camera.lookAt(_lookGoal);

          if (rawT >= 1) {
            const nextRoom = doorAnim.target;
            doorAnim = null;
            onRoomChangeRef.current(nextRoom, 1.8);
          } else {
            needsMoreFrames = true;
          }
        } else if (room === 'lobby') {
          if (lobbyGlideGoal && controls) {
            camera.position.x = THREE.MathUtils.damp(camera.position.x, lobbyGlideGoal.camPos.x, 5.5, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, lobbyGlideGoal.camPos.y, 5.5, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, lobbyGlideGoal.camPos.z, 5.5, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, lobbyGlideGoal.targetPos.x, 5.5, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, lobbyGlideGoal.targetPos.y, 5.5, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, lobbyGlideGoal.targetPos.z, 5.5, dt);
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
        } else {
          const camEyeY = room === 'exhibits' ? 2.38 : 2.15;
          const camLookY = room === 'exhibits' ? 2.1 : 2.4;
          if (corridorFocusCam && corridorFocusLook) {
            camera.position.x = THREE.MathUtils.damp(camera.position.x, corridorFocusCam.x, 6.5, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, corridorFocusCam.y, 6.5, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, corridorFocusCam.z, 6.5, dt);
            _lookGoal.copy(corridorFocusLook);
            camera.lookAt(_lookGoal);
            corridorCurrentZ = camera.position.z;
            corridorTargetZ = camera.position.z;
            if (camera.position.distanceTo(corridorFocusCam) > 0.02) {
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

            camera.position.set(0, camEyeY, corridorCurrentZ);
            _camGoal.set(
              Math.sin(corridorCurrentYaw) * 6.5,
              camLookY + corridorCurrentPitch * 2.5,
              corridorCurrentZ - Math.cos(corridorCurrentYaw) * 6.5
            );
            camera.lookAt(_camGoal);

            accentPoint.position.set(0, room === 'exhibits' ? 7.4 : 5.8, corridorCurrentZ - 3.0);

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

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    if (controls) {
      controls.addEventListener('change', requestRender);
    }

    const startDoorTransition = (target: 'paintings' | 'exhibits') => {
      if (room !== 'lobby' || doorAnim) return;
      if (isTvPlaying) {
        tvStopFn(true);
      }
      lobbyGlideGoal = null;
      if (controls) controls.enabled = false;
      const targetHit = Array.from(clickTargets.values()).find((t) => t.portal === target);
      if (!targetHit || !targetHit.focusCamPos || !targetHit.focusLookAt) {
        onRoomChangeRef.current(target, 1.8);
        return;
      }
      doorAnim = {
        target,
        elapsed: 0,
        duration: isSoftwareGl ? 0.55 : 0.9,
        startCamPos: camera.position.clone(),
        startTargetPos: controls ? controls.target.clone() : new THREE.Vector3(0, 2.2, -2.5),
        endCamPos: targetHit.focusLookAt.clone(),
        endTargetPos: targetHit.focusLookAt
          .clone()
          .add(
            targetHit.focusLookAt
              .clone()
              .sub(targetHit.focusCamPos)
              .normalize()
              .multiplyScalar(4)
          ),
      };
      requestRender();
    };

    corridorControlRef.current = {
      moveStep: (deltaZ: number) => {
        corridorFocusCam = null;
        corridorFocusLook = null;
        corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, corridorTargetZ + deltaZ));
        requestRender();
      },
      lookStep: (deltaYaw: number) => {
        corridorFocusCam = null;
        corridorFocusLook = null;
        const nextYaw = corridorTargetYaw + deltaYaw;
        corridorTargetYaw =
          room === 'exhibits' ? nextYaw : Math.max(-1.45, Math.min(1.45, nextYaw));
        requestRender();
      },
      focusItem: (index: number) => {
        const pose = corridorItemPoses[index];
        if (!pose) return;
        corridorFocusCam = pose.camPos;
        corridorFocusLook = pose.lookAt;
        requestRender();
      },
      triggerDoor: startDoorTransition,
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
        const nextYaw = corridorTargetYaw - dx * 0.0045;
        corridorTargetYaw =
          room === 'exhibits' ? nextYaw : Math.max(-1.48, Math.min(1.48, nextYaw));
        corridorTargetPitch = Math.max(-0.34, Math.min(0.38, corridorTargetPitch + dy * 0.0025));
        if (Math.abs(dy) > 1.5 && e.pointerType === 'touch') {
          corridorTargetZ = Math.max(
            minCorridorZ,
            Math.min(maxCorridorZ, corridorTargetZ - dy * 0.018)
          );
        }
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

      if (hit.portal === 'paintings' || hit.portal === 'exhibits') {
        setHoveredTarget(null);
        startDoorTransition(hit.portal);
      } else if (hit.portal === 'tv-toggle') {
        tvToggleFn();
      } else if (hit.portal === 'back-lobby') {
        setHoveredTarget(null);
        onRoomChangeRef.current('lobby', 1.8);
      } else if (hit.exhibitItem) {
        onSelectExhibitRef.current(
          hit.exhibitItem,
          room === 'lobby' ? 1.8 : corridorTargetZ
        );
      } else if (typeof hit.itemIndex === 'number') {
        if (room === 'paintings') {
          const idx = hit.itemIndex;
          corridorControlRef.current?.focusItem(idx);
          setActivePaintingIdx(idx);
        } else if (room === 'exhibits') {
          const selected = exhibits[hit.itemIndex];
          if (selected) {
            onSelectExhibitRef.current(selected, corridorTargetZ);
          }
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (room === 'lobby') return;
      e.preventDefault();
      corridorFocusCam = null;
      corridorFocusLook = null;
      const delta = e.deltaY * 0.008;
      corridorTargetZ = Math.max(minCorridorZ, Math.min(maxCorridorZ, corridorTargetZ - delta));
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

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);

    requestRender();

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
      glbAbortController.abort();
      sharedDracoLoader?.dispose();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      corridorControlRef.current = null;
      hallLightingRef.current = null;
      if (isTvPlaying) {
        isTvPlaying = false;
        onLobbyTvPlaybackChangeRef.current?.(false);
      }
      if (tvVideoEl) {
        try {
          tvVideoEl.pause();
          tvVideoEl.removeAttribute('src');
          tvVideoEl.load();
        } catch {
          // ignore
        }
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
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls?.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            const std = m as THREE.MeshStandardMaterial;
            std.map?.dispose();
            std.normalMap?.dispose();
            std.roughnessMap?.dispose();
            std.metalnessMap?.dispose();
            std.emissiveMap?.dispose();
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
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [
    room,
    settings.lobbyPlaqueTitle,
    settings.lobbyPlaqueSubtitle,
    settings.leftHallTitle,
    settings.rightHallTitle,
    settings.lobbyTvVideoUrl,
    settings.lobbyTvVideoTitle,
    settings.lobbyTvIdleMessage,
    settings.textStyles,
    paintingsList,
    exhibits,
    initialCorridorZ,
  ]);

  useEffect(() => {
    hallLightingRef.current?.apply(settings);
  }, [
    settings,
    settings.lightingPreset,
    settings.lightingExposure,
    settings.lightingKeyIntensity,
    settings.lightingAmbientIntensity,
    settings.lightingWarmth,
  ]);

  const activePainting =
    room === 'paintings' && activePaintingIdx !== null ? paintingsList[activePaintingIdx] || null : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#1b140f]">
      <div ref={containerRef} className="h-full w-full" />

      {hoveredTarget && activePaintingIdx === null && (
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
              Trình duyệt vừa giải phóng bộ nhớ đồ họa. Bạn vẫn có thể chọn phòng ngay bên dưới.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => onRoomChange('paintings', 1.8)}
                className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
              >
                {settings.leftHallTitle}
              </button>
              <button
                type="button"
                onClick={() => onRoomChange('exhibits', 1.8)}
                className="rounded-lg border border-amber-500/40 bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-100"
              >
                {settings.rightHallTitle}
              </button>
            </div>
          </div>
        </div>
      )}

      {activePainting && activePaintingIdx !== null && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-4">
          <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-[#17120e] shadow-2xl md:flex-row">
            <button
              type="button"
              onClick={() => setActivePaintingIdx(null)}
              aria-label="Đóng khung tranh"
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
                  {settings.leftHallTitle} · Bức số {activePaintingIdx + 1}/{paintingsList.length}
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
                  className="leading-relaxed text-stone-200"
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
                      (activePaintingIdx - 1 + paintingsList.length) % paintingsList.length;
                    corridorControlRef.current?.focusItem(prev);
                    setActivePaintingIdx(prev);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Tranh trước</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = (activePaintingIdx + 1) % paintingsList.length;
                    corridorControlRef.current?.focusItem(next);
                    setActivePaintingIdx(next);
                  }}
                  className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-stone-950"
                >
                  <span>Tranh tiếp</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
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

      <div className="pointer-events-none fixed bottom-4 left-1/2 z-20 w-full max-w-4xl -translate-x-1/2 px-3">
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-[#14100d]/92 px-4 py-2.5 shadow-2xl">
          {room === 'lobby' ? (
            <>
              <div className="flex items-center gap-2 text-xs text-stone-300">
                <Compass className="h-4 w-4 shrink-0 text-amber-400" />
                <span className="truncate">
                  Kéo chuột để ngắm đại sảnh · Nhấn vào 3 thiết bị trong lồng kính, Tivi 16:9 hoặc 2 cửa phòng
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-tv-toggle="true"
                  onClick={() => corridorControlRef.current?.toggleLobbyTv()}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    tvPlaying
                      ? 'border-red-400/50 bg-red-950/70 text-red-100 hover:bg-red-900/70'
                      : 'border-amber-500/40 bg-stone-900 text-amber-100 hover:bg-stone-800'
                  }`}
                >
                  {tvPlaying ? (
                    <>
                      <Square className="h-3 w-3 fill-current text-red-300" />
                      <span>Dừng Tivi Đại sảnh</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-amber-400" />
                      <span>Phát Tivi Đại sảnh</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => corridorControlRef.current?.triggerDoor('paintings')}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-stone-900 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800 whitespace-nowrap"
                >
                  <Frame className="h-3.5 w-3.5 text-amber-400" />
                  <span>{settings.leftHallTitle}</span>
                </button>
                <button
                  type="button"
                  onClick={() => corridorControlRef.current?.triggerDoor('exhibits')}
                  className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-950 whitespace-nowrap"
                >
                  <Tv className="h-3.5 w-3.5" />
                  <span>{settings.rightHallTitle}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onRoomChange('lobby', 1.8)}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-stone-900 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800 whitespace-nowrap"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Quay lại Đại sảnh</span>
                </button>
                <span className="hidden md:inline text-xs text-stone-400">
                  {room === 'paintings'
                    ? 'Lăn chuột / vuốt để đi trên thảm đỏ · Bấm vào tranh để xem chi tiết'
                    : 'Đi dọc đại sảnh · Kéo để xoay nhìn 360° · Bấm vào thiết bị trên bục tròn để xem 360°'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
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
            </>
          )}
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
    </div>
  );
};
