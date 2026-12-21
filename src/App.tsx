import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { Lock, Compass, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  GuidedTourPhase,
  GuidedTourStep,
  TourHudBar,
  TourPreloadModal,
} from './components/GuidedTourOverlay';
import {
  IntroOverlayPhase,
  IntroVideoOverlay,
} from './components/IntroVideoOverlay';
import type { HallRoom, MuseumHallActions, SideRoom } from './components/MuseumHall3D';
import {
  SeasonalBanner,
  SeasonalParticles,
  TetSideCouplets,
} from './components/SeasonalOverlay';
import {
  DEFAULT_EXHIBITS,
  DEFAULT_LOBBY_HISTORY_PAINTINGS,
  DEFAULT_MUSEUM_SETTINGS,
  DEFAULT_PAINTINGS,
} from './data/defaultMuseumData';
import {
  scheduleMuseumBackgroundPrefetch,
  stopMuseumBackgroundPrefetch,
} from './lib/assetPrefetcher';
import { museumAudio } from './lib/ambientAudio';
import { resolveDriveMediaUrl } from './lib/driveService';
import { initAuth } from './lib/firebase';
import {
  TourPreloadItem,
  TourPreloadProgress,
  preloadMuseumTourAssets,
} from './lib/glbLoader';
import {
  disposePersistedLobbyTv,
  pausePersistedLobbyTv,
  setLobbyTvKeepAlive,
} from './lib/lobbyTvMedia';
import {
  createGuestbookEntry,
  recordVisitEvent,
  subscribeGuestbookEntries,
  subscribeMuseumSettings,
  subscribePublicExhibits,
  subscribePublicVisitOverview,
} from './lib/museumStore';
import { verifyPbkdf2Passcode } from './lib/passcodeCrypto';
import {
  MuseumExhibit,
  MuseumSettings,
  MuseumVisitStats,
  VisitorGuestbookEntry,
} from './types/museum';

const MuseumHall3D = lazy(() =>
  import('./components/MuseumHall3D').then((m) => ({ default: m.MuseumHall3D }))
);
const MuseumViewer3D = lazy(() =>
  import('./components/MuseumViewer3D').then((m) => ({ default: m.MuseumViewer3D }))
);
const AdminPortal = lazy(() =>
  import('./components/AdminPortal').then((m) => ({ default: m.AdminPortal }))
);

const MAINT_GRANT_STORAGE_KEY = 'htv_museum_maint_grant_v1';
const MAINT_GRANT_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const INTRO_SEEN_SESSION_KEY = 'htv_intro_seen_v1';
const LAST_ROOM_SESSION_KEY = 'htv_last_room_v1';

function readSessionIntroSeen(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(INTRO_SEEN_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSessionIntroSeen(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(INTRO_SEEN_SESSION_KEY, '1');
    }
  } catch {
    // ignore private browsing restrictions
  }
}

function readSessionLastRoom(): HallRoom {
  try {
    if (typeof sessionStorage === 'undefined') return 'lobby';
    const v = sessionStorage.getItem(LAST_ROOM_SESSION_KEY);
    if (v === 'lobby' || v === 'paintings' || v === 'exhibits' || v === 'guestbook') {
      return v;
    }
  } catch {
    // ignore
  }
  return 'lobby';
}

function writeSessionLastRoom(room: HallRoom): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(LAST_ROOM_SESSION_KEY, room);
    }
  } catch {
    // ignore
  }
}

interface StoredMaintenanceGrant {
  token: string;
  passSig: string;
  savedAt: number;
}

function getMaintenancePasscodeSig(s: MuseumSettings): string {
  const hash = (s.maintenancePasscodeHash || '').trim().toLowerCase();
  return hash ? `hash:${hash}` : 'env';
}

function readStoredMaintenanceGrant(expectedSig: string): string | null {
  try {
    const raw =
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(MAINT_GRANT_STORAGE_KEY)) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem(MAINT_GRANT_STORAGE_KEY)) ||
      '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMaintenanceGrant>;
    if (
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      parsed.passSig !== expectedSig ||
      typeof parsed.savedAt !== 'number' ||
      Date.now() - parsed.savedAt > MAINT_GRANT_TTL_MS
    ) {
      clearStoredMaintenanceGrant();
      return null;
    }
    return parsed.token;
  } catch {
    return null;
  }
}

function saveStoredMaintenanceGrant(token: string, passSig: string): void {
  const payload = JSON.stringify({
    token,
    passSig,
    savedAt: Date.now(),
  } satisfies StoredMaintenanceGrant);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(MAINT_GRANT_STORAGE_KEY, payload);
    }
  } catch {
    // Ignore storage restrictions in private browsing
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MAINT_GRANT_STORAGE_KEY, payload);
    }
  } catch {
    // Ignore storage restrictions in private browsing
  }
}

function clearStoredMaintenanceGrant(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(MAINT_GRANT_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(MAINT_GRANT_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

function computeExhibitReadingDurationMs(exhibit: MuseumExhibit): number {
  const customTexts = (exhibit.customFields || [])
    .map((f) => [f.label, f.value].filter(Boolean).join(' '))
    .filter(Boolean);
  const fullText = [
    exhibit.title,
    exhibit.accessionCode,
    exhibit.category,
    exhibit.era,
    exhibit.manufacturer,
    exhibit.description,
    ...customTexts,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const words = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  const chars = fullText.length;
  const isVideoOnly = !exhibit.glbUrl?.trim() && Boolean(exhibit.turntableVideoUrl?.trim());
  const minMs = isVideoOnly ? 14000 : 7500;
  const estimatedMs = Math.max(words * 360, chars * 70) + 4500;
  return Math.round(Math.max(minMs, Math.min(45000, estimatedMs)));
}

function MuseumApp() {
  const [settings, setSettings] = useState<MuseumSettings>(DEFAULT_MUSEUM_SETTINGS);
  const [lightingPreview, setLightingPreview] = useState<Partial<MuseumSettings> | null>(null);
  const [settingsInCloud, setSettingsInCloud] = useState(false);

  const effectiveSettings = useMemo(
    () => (lightingPreview ? { ...settings, ...lightingPreview } : settings),
    [settings, lightingPreview]
  );

  const [exhibits, setExhibits] = useState<MuseumExhibit[]>(DEFAULT_EXHIBITS);
  const [exhibitsInCloud, setExhibitsInCloud] = useState(false);
  const [guestbookEntries, setGuestbookEntries] = useState<VisitorGuestbookEntry[]>([]);
  const approvedGuestbookIdSet = useMemo(
    () => new Set(settings.guestbookApprovedIds || []),
    [settings.guestbookApprovedIds]
  );
  const approvedGuestbookEntries = useMemo(
    () => guestbookEntries.filter((entry) => approvedGuestbookIdSet.has(entry.id)),
    [guestbookEntries, approvedGuestbookIdSet]
  );
  const [visitOverview, setVisitOverview] = useState<MuseumVisitStats>({
    id: 'overview',
    totalVisits: 0,
    lobbyVisits: 0,
    paintingsVisits: 0,
    exhibitsVisits: 0,
    guestbookVisits: 0,
    viewer360Opens: 0,
  });

  const [currentRoom, setCurrentRoom] = useState<HallRoom>(() => readSessionLastRoom());
  const [corridorZ, setCorridorZ] = useState<number>(() =>
    readSessionLastRoom() === 'lobby' ? 1.8 : -0.6
  );
  const [selectedExhibit, setSelectedExhibit] = useState<MuseumExhibit | null>(null);
  const [selectedExhibitOrigin, setSelectedExhibitOrigin] = useState<'lobby' | 'exhibits'>('exhibits');
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminEverOpened, setAdminEverOpened] = useState(false);
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);

  const [introPhase, setIntroPhase] = useState<IntroOverlayPhase>(() =>
    readSessionIntroSeen() ? 'done' : 'playing'
  );
  const [hallMounted, setHallMounted] = useState<boolean>(() => readSessionIntroSeen());

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const pendingGuestbookCount = useMemo(() => {
    if (!settingsLoaded) return 0;
    return guestbookEntries.filter((entry) => !approvedGuestbookIdSet.has(entry.id)).length;
  }, [settingsLoaded, guestbookEntries, approvedGuestbookIdSet]);
  const [maintenanceToken, setMaintenanceToken] = useState<string | null>(null);
  const [maintenancePasscodeInput, setMaintenancePasscodeInput] = useState('');
  const [maintenanceAuthBusy, setMaintenanceAuthBusy] = useState(false);
  const [maintenanceAuthError, setMaintenanceAuthError] = useState<string | null>(null);
  const hallActionsRef = useRef<MuseumHallActions | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);

  // Guided Tour state
  const [tourPhase, setTourPhase] = useState<GuidedTourPhase>('idle');
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourPaused, setTourPaused] = useState(false);
  const [tourTransitioning, setTourTransitioning] = useState(false);
  const [tourPreloadProgress, setTourPreloadProgress] = useState<TourPreloadProgress>({
    completedCount: 0,
    totalCount: 0,
    percent: 0,
    currentLabel: '',
    failedCount: 0,
  });
  const tourPreloadAbortRef = useRef<AbortController | null>(null);
  const tourReadyTimerRef = useRef<number | null>(null);
  const tourStepTimerRef = useRef<number | null>(null);
  const tourActionDelayRef = useRef<number | null>(null);

  const maintenancePassSig = getMaintenancePasscodeSig(settings);
  const effectiveMaintenanceToken =
    maintenanceToken ||
    (settingsLoaded && settings.maintenanceMode
      ? readStoredMaintenanceGrant(maintenancePassSig)
      : null);

  const isMaintenanceLocked =
    settingsLoaded && Boolean(settings.maintenanceMode) && !effectiveMaintenanceToken;

  useEffect(() => {
    if (!settingsLoaded || !settings.maintenanceMode) return;
    if (!maintenanceToken) {
      const restored = readStoredMaintenanceGrant(maintenancePassSig);
      if (restored) {
        setMaintenanceToken(restored);
      }
    }
  }, [settingsLoaded, settings.maintenanceMode, maintenancePassSig, maintenanceToken]);

  useEffect(() => {
    const unsubAuth = initAuth((user, token) => {
      setFirebaseUser(user);
      setDriveToken(token);
    });
    const unsubAudio = museumAudio.subscribe((playing) => {
      setIsMusicPlaying(playing);
    });
    const unsubSettings = subscribeMuseumSettings((data, exists) => {
      setSettings(data);
      setSettingsInCloud(exists);
      setSettingsLoaded(true);
    });
    const unsubExhibits = subscribePublicExhibits((list, fromCloud) => {
      setExhibits(list);
      setExhibitsInCloud(fromCloud);
    });
    const unsubGuestbook = subscribeGuestbookEntries(
      (entries) => {
        setGuestbookEntries(entries);
      },
      (err) => {
        console.warn('Guestbook subscription error:', err.message);
      }
    );
    const unsubVisitOverview = subscribePublicVisitOverview((overview) => {
      setVisitOverview(overview);
    });

    void recordVisitEvent('visit');

    return () => {
      unsubAuth();
      unsubAudio();
      unsubSettings();
      unsubExhibits();
      unsubGuestbook();
      unsubVisitOverview();
      museumAudio.stop();
      disposePersistedLobbyTv();
      stopMuseumBackgroundPrefetch();
    };
  }, []);

  // Apply dynamic theme colors from Admin Settings to CSS custom properties
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--museum-primary', settings.primaryColor);
    root.style.setProperty('--museum-accent', settings.accentColor);
    root.style.setProperty(
      '--museum-bg',
      settings.themeMode === 'archival-ivory' ? '#F6F1E7' : settings.backgroundColor
    );
    document.title = settings.siteTitle;
  }, [settings]);

  const resolvedMusicUrl = useMemo(
    () => resolveDriveMediaUrl(settings.bgMusicUrl, 'audio'),
    [settings.bgMusicUrl]
  );

  useEffect(() => {
    museumAudio.setSourceUrl(resolvedMusicUrl);
  }, [resolvedMusicUrl]);

  useEffect(() => {
    if (settingsLoaded && !isMaintenanceLocked && settings.introVideoEnabled === false) {
      setIntroPhase('done');
      setHallMounted(true);
    }
  }, [settingsLoaded, isMaintenanceLocked, settings.introVideoEnabled]);

  // Persist current room in sessionStorage so tab reloads return directly to the last room
  useEffect(() => {
    writeSessionLastRoom(currentRoom);
  }, [currentRoom]);

  // Silently cache museum assets to local disk storage without bloating mobile RAM
  useEffect(() => {
    if (!settingsLoaded || isMaintenanceLocked || introPhase !== 'done') return;
    const delayMs = selectedExhibit ? 900 : 1800;
    const timer = window.setTimeout(() => {
      scheduleMuseumBackgroundPrefetch(settings, exhibits, selectedExhibit?.id || null);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [settingsLoaded, isMaintenanceLocked, introPhase, settings, exhibits, selectedExhibit]);

  // Stop music, Lobby TV & Guided Tour immediately if museum enters maintenance mode
  useEffect(() => {
    if (isMaintenanceLocked) {
      setIntroPhase('done');
      setHallMounted(true);
      tourPreloadAbortRef.current?.abort();
      setTourPhase('idle');
      pausePersistedLobbyTv(300);
      if (museumAudio.getPlaying()) {
        museumAudio.stop();
        setIsMusicPlaying(false);
      }
    }
  }, [isMaintenanceLocked]);

  // Build ordered Guided Tour itinerary ending at Phòng ảnh khách tham quan (final room)
  const tourSteps = useMemo<GuidedTourStep[]>(() => {
    const steps: GuidedTourStep[] = [];
    const lobbyHistory =
      settings.lobbyHistoryPaintings && settings.lobbyHistoryPaintings.length > 0
        ? settings.lobbyHistoryPaintings
        : DEFAULT_LOBBY_HISTORY_PAINTINGS;
    const artPaintings =
      settings.artGalleryPaintings && settings.artGalleryPaintings.length > 0
        ? settings.artGalleryPaintings
        : settings.defaultPaintings && settings.defaultPaintings.length > 0
        ? settings.defaultPaintings
        : DEFAULT_PAINTINGS;
    const leftTitle = settings.leftHallTitle || 'Phòng Tranh Truyền thống';
    const rightTitle = settings.rightHallTitle || 'Phòng Thiết bị Cổ HTV';
    const guestbookTitle = (settings.guestbookHallTitle || '').trim() || 'Phòng ảnh khách tham quan';

    // 1. Đại sảnh 3D
    steps.push({
      id: 'lobby-overview',
      room: 'lobby',
      kind: 'lobby-overview',
      title: 'Đại sảnh Danh dự Bảo tàng Số HTV',
      subtitle: 'Khởi hành tham quan tổng quan không gian rotunda cổ điển và kiến trúc trưng bày.',
      roomLabel: 'Đại sảnh 3D',
      durationMs: 4800,
    });

    steps.push({
      id: 'lobby-vitrine',
      room: 'lobby',
      kind: 'lobby-vitrine',
      title: settings.lobbyPlaqueTitle || 'Tủ kính Trung tâm Đại sảnh',
      subtitle: settings.lobbyPlaqueSubtitle || 'Chiêm ngưỡng các hiện vật tiêu biểu đặt tại bệ trung tâm.',
      roomLabel: 'Đại sảnh 3D',
      durationMs: 5600,
    });

    lobbyHistory.slice(0, 4).forEach((p, idx) => {
      steps.push({
        id: `lobby-painting-${idx}`,
        room: 'lobby',
        kind: 'lobby-painting',
        title: p.title,
        subtitle: [p.year, p.caption].filter(Boolean).join(' · ') || 'Tranh tư liệu Đại sảnh',
        roomLabel: 'Đại sảnh 3D',
        itemIndex: idx,
        durationMs: 5200,
      });
    });

    // 2. Phòng Tranh: đi hết dãy tranh bên trái (từ ngoài vào trong cùng), quay nhẹ sang tranh trong cùng bên phải rồi ra dần ngoài cửa
    const tourArtPaintings = artPaintings.slice(0, 12);
    const leftWallIndices: number[] = [];
    const rightWallIndices: number[] = [];
    tourArtPaintings.forEach((_p, idx) => {
      if (idx % 2 === 0) leftWallIndices.push(idx);
      else rightWallIndices.push(idx);
    });
    rightWallIndices.reverse();
    const orderedPaintingIndices = [...leftWallIndices, ...rightWallIndices];

    orderedPaintingIndices.forEach((idx, orderPos) => {
      const p = tourArtPaintings[idx];
      if (!p) return;
      const isCrossWallTurn = orderPos === leftWallIndices.length && leftWallIndices.length > 0;
      steps.push({
        id: `wing-painting-${idx}`,
        room: 'paintings',
        kind: 'wing-painting',
        title: p.title,
        subtitle: [p.artist, p.year, p.caption].filter(Boolean).join(' · ') || 'Tác phẩm trưng bày',
        roomLabel: leftTitle,
        itemIndex: idx,
        durationMs: isCrossWallTurn ? 6500 : 5600,
      });
    });

    // 3. Phòng Thiết bị Cổ + 360° Viewer (thời gian dừng phụ thuộc vào độ dài thông tin chi tiết của thiết bị)
    exhibits.forEach((ex, idx) => {
      const hasVideoOnly = !ex.glbUrl?.trim() && Boolean(ex.turntableVideoUrl?.trim());
      steps.push({
        id: `exhibit-corridor-${ex.id}`,
        room: 'exhibits',
        kind: 'exhibit-corridor',
        title: ex.title,
        subtitle: `Di chuyển đến bục trưng bày ${ex.accessionCode} (${ex.era})`,
        roomLabel: rightTitle,
        itemIndex: idx,
        exhibitId: ex.id,
        durationMs: 3000,
      });
      steps.push({
        id: `exhibit-viewer-${ex.id}`,
        room: 'exhibits',
        kind: 'exhibit-viewer',
        title: ex.title,
        subtitle: hasVideoOnly
          ? 'Đang xoay tiến & lùi tự động để quan sát rõ các mặt thiết bị…'
          : `${ex.accessionCode} · ${ex.era}${ex.manufacturer ? ` · ${ex.manufacturer}` : ''}`,
        roomLabel: rightTitle,
        itemIndex: idx,
        exhibitId: ex.id,
        durationMs: computeExhibitReadingDurationMs(ex),
      });
    });

    // 4. Phòng cuối cùng: Phòng ảnh khách tham quan (chỉ hiển thị ảnh đã duyệt)
    approvedGuestbookEntries.slice(0, 3).forEach((entry, idx) => {
      steps.push({
        id: `guestbook-photo-${entry.id}`,
        room: 'guestbook',
        kind: 'guestbook-photo',
        title: `Lưu niệm của ${entry.visitorName}`,
        subtitle: entry.message,
        roomLabel: guestbookTitle,
        isFinalRoom: true,
        itemIndex: idx,
        durationMs: 5000,
      });
    });

    steps.push({
      id: 'guestbook-photobooth',
      room: 'guestbook',
      kind: 'guestbook-photobooth',
      title: 'Điểm dừng cuối: Chụp ảnh lưu niệm cùng Bảo tàng',
      subtitle:
        settings.guestbookInviteText ||
        'Mời bạn chụp ảnh lưu niệm tại máy chụp ảnh 3D và treo lời nhắn lên tường kỷ niệm!',
      roomLabel: guestbookTitle,
      isFinalRoom: true,
      durationMs: 0,
    });

    return steps;
  }, [settings, exhibits, approvedGuestbookEntries]);

  const exitGuidedTour = () => {
    tourPreloadAbortRef.current?.abort();
    tourPreloadAbortRef.current = null;
    if (tourReadyTimerRef.current !== null) {
      window.clearTimeout(tourReadyTimerRef.current);
      tourReadyTimerRef.current = null;
    }
    if (tourStepTimerRef.current !== null) {
      window.clearTimeout(tourStepTimerRef.current);
      tourStepTimerRef.current = null;
    }
    if (tourActionDelayRef.current !== null) {
      window.clearTimeout(tourActionDelayRef.current);
      tourActionDelayRef.current = null;
    }
    setTourPhase('idle');
    setTourPaused(false);
    setTourTransitioning(false);
  };

  const handleStartGuidedTour = async () => {
    if (isMaintenanceLocked || tourPhase === 'preloading') return;

    exitGuidedTour();
    setLobbyTvKeepAlive(true);
    hallActionsRef.current?.closeModals();
    setSelectedExhibit(null);

    const items: TourPreloadItem[] = [];
    exhibits.forEach((ex) => {
      if (ex.glbUrl?.trim()) {
        items.push({
          kind: 'glb',
          rawUrl: ex.glbUrl,
          label: ex.title,
        });
      } else if (ex.turntableVideoUrl?.trim()) {
        items.push({
          kind: 'video',
          rawUrl: ex.turntableVideoUrl,
          label: ex.title,
        });
      }
      if (ex.thumbnailUrl?.trim()) {
        items.push({
          kind: 'image',
          rawUrl: ex.thumbnailUrl,
          label: ex.title,
        });
      }
      (ex.paintings || []).forEach((p) => {
        if (p.imageUrl?.trim()) {
          items.push({ kind: 'image', rawUrl: p.imageUrl, label: p.title });
        }
      });
    });

    const lobbyHistory =
      settings.lobbyHistoryPaintings && settings.lobbyHistoryPaintings.length > 0
        ? settings.lobbyHistoryPaintings
        : DEFAULT_LOBBY_HISTORY_PAINTINGS;
    lobbyHistory.forEach((p) => {
      if (p.imageUrl?.trim()) {
        items.push({ kind: 'image', rawUrl: p.imageUrl, label: p.title });
      }
    });

    const artPaintings =
      settings.artGalleryPaintings && settings.artGalleryPaintings.length > 0
        ? settings.artGalleryPaintings
        : settings.defaultPaintings && settings.defaultPaintings.length > 0
        ? settings.defaultPaintings
        : DEFAULT_PAINTINGS;
    artPaintings.forEach((p) => {
      if (p.imageUrl?.trim()) {
        items.push({ kind: 'image', rawUrl: p.imageUrl, label: p.title });
      }
    });

    const controller = new AbortController();
    tourPreloadAbortRef.current = controller;
    setTourPreloadProgress({
      completedCount: 0,
      totalCount: items.length,
      percent: 0,
      currentLabel: '',
      failedCount: 0,
    });
    setTourPhase('preloading');

    try {
      await preloadMuseumTourAssets(items, controller.signal, (prog) => {
        setTourPreloadProgress(prog);
      });
      if (controller.signal.aborted) return;
      setTourPhase('ready_notice');
      tourReadyTimerRef.current = window.setTimeout(() => {
        setTourStepIndex(0);
        setTourPaused(false);
        setTourPhase('active');
      }, 1500);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setTourPhase('ready_notice');
      tourReadyTimerRef.current = window.setTimeout(() => {
        setTourStepIndex(0);
        setTourPaused(false);
        setTourPhase('active');
      }, 1500);
    }
  };

  // Guided Tour Orchestrator Effect
  useEffect(() => {
    if (tourStepTimerRef.current !== null) {
      window.clearTimeout(tourStepTimerRef.current);
      tourStepTimerRef.current = null;
    }
    if (tourActionDelayRef.current !== null) {
      window.clearTimeout(tourActionDelayRef.current);
      tourActionDelayRef.current = null;
    }
    if (tourPhase !== 'active') return;

    const step = tourSteps[tourStepIndex];
    if (!step) {
      exitGuidedTour();
      return;
    }

    // Close 360° viewer if current step is not this exhibit's viewer
    if (
      selectedExhibit !== null &&
      (step.kind !== 'exhibit-viewer' || selectedExhibit.id !== step.exhibitId)
    ) {
      setSelectedExhibit(null);
      return;
    }

    // Move to the target room first if we're in a different room
    if (currentRoom !== step.room) {
      setTourTransitioning(true);
      if (
        currentRoom === 'lobby' &&
        step.room !== 'lobby' &&
        hallActionsRef.current?.enterRoomSlowly(step.room as SideRoom)
      ) {
        return;
      }
      tourActionDelayRef.current = window.setTimeout(() => {
        setCurrentRoom(step.room);
        setCorridorZ(step.room === 'lobby' ? 1.8 : -0.6);
        if (step.room !== 'lobby') {
          void recordVisitEvent(step.room);
        }
      }, 90);
      return;
    }

    setTourTransitioning(false);

    // Handle 360° Exhibit Viewer step (dwell time dynamically scaled by exhibit info length)
    if (step.kind === 'exhibit-viewer') {
      const targetExhibit = exhibits.find((e) => e.id === step.exhibitId);
      if (!targetExhibit) {
        setTourStepIndex((idx) => idx + 1);
        return;
      }
      if (selectedExhibit?.id !== targetExhibit.id) {
        setSelectedExhibitOrigin('exhibits');
        setSelectedExhibit(targetExhibit);
        void recordVisitEvent('viewer360');
        return;
      }
      if (!tourPaused && step.durationMs > 0) {
        tourStepTimerRef.current = window.setTimeout(() => {
          setTourStepIndex((idx) => idx + 1);
        }, step.durationMs);
      }
      return;
    }

    // Trigger camera walk / focus inside MuseumHall3D
    tourActionDelayRef.current = window.setTimeout(() => {
      const actions = hallActionsRef.current;
      if (!actions) return;
      if (step.kind === 'lobby-overview') {
        actions.focusLobbyOverview();
      } else if (step.kind === 'lobby-vitrine') {
        actions.focusLobbyVitrine();
      } else if (step.kind === 'lobby-tv') {
        actions.focusLobbyTv();
      } else if (step.kind === 'lobby-painting') {
        actions.focusLobbyPainting(step.itemIndex ?? 0);
      } else if (step.kind === 'wing-painting' || step.kind === 'exhibit-corridor' || step.kind === 'guestbook-photo') {
        actions.focusCorridorItem(step.itemIndex ?? 0);
      } else if (step.kind === 'guestbook-photobooth') {
        actions.focusPhotobooth();
      }
    }, 180);

    if (!tourPaused && step.durationMs > 0) {
      tourStepTimerRef.current = window.setTimeout(() => {
        setTourStepIndex((idx) => idx + 1);
      }, step.durationMs);
    }

    return () => {
      if (tourStepTimerRef.current !== null) {
        window.clearTimeout(tourStepTimerRef.current);
        tourStepTimerRef.current = null;
      }
      if (tourActionDelayRef.current !== null) {
        window.clearTimeout(tourActionDelayRef.current);
        tourActionDelayRef.current = null;
      }
    };
  }, [
    tourPhase,
    tourStepIndex,
    tourSteps,
    currentRoom,
    selectedExhibit,
    tourPaused,
    exhibits,
  ]);

  const handleMaintenanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMaintenanceAuthError(null);
    const trimmed = maintenancePasscodeInput.trim();
    if (!trimmed) {
      setMaintenanceAuthError('Vui lòng nhập mật khẩu bảo trì.');
      return;
    }

    setMaintenanceAuthBusy(true);
    try {
      const res = await fetch('/api/maintenance/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed }),
      });
      if (res.status === 404 || res.status >= 500) {
        if (settings.maintenancePasscodeSalt && settings.maintenancePasscodeHash) {
          const ok = await verifyPbkdf2Passcode(
            trimmed,
            settings.maintenancePasscodeSalt,
            settings.maintenancePasscodeHash
          );
          if (ok) {
            saveStoredMaintenanceGrant('cloud-verified', getMaintenancePasscodeSig(settings));
            setMaintenanceToken('cloud-verified');
            setMaintenancePasscodeInput('');
            return;
          }
          setMaintenanceAuthError('Mật khẩu bảo trì không chính xác.');
          return;
        }
      }
      const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (!res.ok || !data.token) {
        setMaintenanceAuthError(data.error || 'Mật khẩu bảo trì không chính xác.');
        return;
      }
      saveStoredMaintenanceGrant(data.token, getMaintenancePasscodeSig(settings));
      setMaintenanceToken(data.token);
      setMaintenancePasscodeInput('');
    } catch {
      if (settings.maintenancePasscodeSalt && settings.maintenancePasscodeHash) {
        const ok = await verifyPbkdf2Passcode(
          trimmed,
          settings.maintenancePasscodeSalt,
          settings.maintenancePasscodeHash
        );
        if (ok) {
          saveStoredMaintenanceGrant('cloud-verified', getMaintenancePasscodeSig(settings));
          setMaintenanceToken('cloud-verified');
          setMaintenancePasscodeInput('');
          return;
        }
        setMaintenanceAuthError('Mật khẩu bảo trì không chính xác.');
      } else {
        setMaintenanceAuthError('Không thể kết nối máy chủ xác thực bảo trì.');
      }
    } finally {
      setMaintenanceAuthBusy(false);
    }
  };

  const handleToggleMusic = async () => {
    if (museumAudio.getPlaying()) {
      museumAudio.stop();
      setIsMusicPlaying(false);
    } else {
      pausePersistedLobbyTv(700);
      const playing = await museumAudio.play(resolvedMusicUrl);
      setIsMusicPlaying(playing);
    }
  };

  const handleLobbyTvPlaybackChange = (playing: boolean) => {
    if (playing && museumAudio.getPlaying()) {
      museumAudio.stop();
      setIsMusicPlaying(false);
    }
  };

  const handleNavigateToLobby = () => {
    if (tourPhase !== 'idle') exitGuidedTour();
    setLobbyTvKeepAlive(true);
    if (selectedExhibit) {
      setSelectedExhibit(null);
      setCurrentRoom('lobby');
      setCorridorZ(1.8);
      return;
    }
    if (currentRoom !== 'lobby' && hallActionsRef.current) {
      hallActionsRef.current.returnToLobbySlowly();
      return;
    }
    setCurrentRoom('lobby');
    setCorridorZ(1.8);
  };

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#12100E] text-stone-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="relative z-30 shrink-0 border-b border-amber-500/20 bg-[#12100E]/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:gap-6 sm:px-6">
          {/* Zone 1: Single-line brand mark */}
          <button
            type="button"
            onClick={handleNavigateToLobby}
            className="flex min-w-0 items-center gap-2.5 text-left whitespace-nowrap"
          >
            {settings.logoUrl && (
              <img
                src={resolveDriveMediaUrl(settings.logoUrl, 'image')}
                alt={settings.siteTitle}
                referrerPolicy="no-referrer"
                className="h-7 w-7 shrink-0 rounded object-contain"
              />
            )}
            <span
              className="font-editorial truncate max-w-[190px] sm:max-w-[260px] lg:max-w-[300px] text-base sm:text-xl font-bold tracking-tight text-[#FBF5E9]"
              style={{
                fontSize: settings.textStyles?.siteTitle?.fontSize
                  ? `${Math.max(12, Math.min(28, settings.textStyles.siteTitle.fontSize))}px`
                  : undefined,
                color: settings.textStyles?.siteTitle?.color || undefined,
              }}
            >
              {settings.siteTitle}
            </span>
          </button>

          {/* Zone 2: Clean single-line room navigation links (hidden while maintenance locked) */}
          {!isMaintenanceLocked ? (
            <nav className="hidden lg:flex items-center gap-5 text-sm font-medium text-stone-300">
              <button
                type="button"
                onClick={handleNavigateToLobby}
                className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                  currentRoom === 'lobby' && (!selectedExhibit || selectedExhibitOrigin === 'lobby')
                    ? 'text-amber-300 underline'
                    : ''
                }`}
              >
                Đại sảnh 3D
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tourPhase !== 'idle') exitGuidedTour();
                  setLobbyTvKeepAlive(true);
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('paintings')
                  ) {
                    return;
                  }
                  setSelectedExhibit(null);
                  setCurrentRoom('paintings');
                  setCorridorZ(-0.6);
                  void recordVisitEvent('paintings');
                }}
                className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 max-w-[180px] truncate ${
                  currentRoom === 'paintings' && !selectedExhibit ? 'text-amber-300 underline' : ''
                }`}
                style={{
                  color:
                    currentRoom !== 'paintings' && settings.textStyles?.leftHallTitle?.color
                      ? settings.textStyles.leftHallTitle.color
                      : undefined,
                }}
              >
                {settings.leftHallTitle}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tourPhase !== 'idle') exitGuidedTour();
                  setLobbyTvKeepAlive(true);
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('exhibits')
                  ) {
                    return;
                  }
                  setSelectedExhibit(null);
                  setCurrentRoom('exhibits');
                  setCorridorZ(-0.6);
                  void recordVisitEvent('exhibits');
                }}
                className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 max-w-[210px] truncate ${
                  currentRoom === 'exhibits' || (selectedExhibit && selectedExhibitOrigin === 'exhibits')
                    ? 'text-amber-300 underline'
                    : ''
                }`}
                style={{
                  color:
                    currentRoom !== 'exhibits' &&
                    !(selectedExhibit && selectedExhibitOrigin === 'exhibits') &&
                    settings.textStyles?.rightHallTitle?.color
                      ? settings.textStyles.rightHallTitle.color
                      : undefined,
                }}
              >
                {settings.rightHallTitle}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tourPhase !== 'idle') exitGuidedTour();
                  setLobbyTvKeepAlive(true);
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('guestbook')
                  ) {
                    return;
                  }
                  setSelectedExhibit(null);
                  setCurrentRoom('guestbook');
                  setCorridorZ(-0.6);
                  void recordVisitEvent('guestbook');
                }}
                className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 max-w-[210px] truncate ${
                  currentRoom === 'guestbook' && !selectedExhibit ? 'text-amber-300 underline' : ''
                }`}
                style={{
                  color:
                    currentRoom !== 'guestbook' && settings.textStyles?.guestbookHallTitle?.color
                      ? settings.textStyles.guestbookHallTitle.color
                      : undefined,
                }}
              >
                {settings.guestbookHallTitle || 'Phòng ảnh khách tham quan'}
              </button>
            </nav>
          ) : (
            <div className="hidden lg:flex items-center gap-2 text-xs font-medium text-amber-300/90">
              <Lock className="h-3.5 w-3.5" />
              <span>Bảo tàng đang tạm đóng để bảo trì &amp; cập nhật hiện vật</span>
            </div>
          )}

          {/* Zone 3: Guided Tour + Audio toggle + Primary Admin CTA */}
          <div className="flex items-center gap-2 shrink-0">
            {!isMaintenanceLocked && (
              <button
                type="button"
                onClick={() => {
                  if (tourPhase === 'active') {
                    exitGuidedTour();
                  } else {
                    void handleStartGuidedTour();
                  }
                }}
                title="Tham quan Bảo tàng Tự động (Tải trước 3D mượt mà)"
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tourPhase === 'active'
                    ? 'border-amber-400 bg-amber-900/60 text-amber-100'
                    : 'border-amber-500/40 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60'
                }`}
              >
                <Compass className="h-3.5 w-3.5 text-amber-300" />
                <span>{tourPhase === 'active' ? 'Đang Tour' : 'Guided Tour'}</span>
              </button>
            )}

            {!isMaintenanceLocked && (
              <button
                type="button"
                data-music-toggle="true"
                onClick={handleToggleMusic}
                aria-label={isMusicPlaying ? 'Tắt nhạc nền' : 'Bật nhạc nền'}
                title={isMusicPlaying ? `Đang phát: ${settings.bgMusicTitle}` : 'Bật nhạc nền bảo tàng'}
                className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-black/40 px-2.5 py-2 text-xs text-amber-100 hover:bg-black/70 whitespace-nowrap shrink-0"
              >
                {isMusicPlaying ? (
                  <Volume2 className="h-3.5 w-3.5 text-amber-300" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                )}
                <span className="hidden sm:inline">{isMusicPlaying ? 'Nhạc bật' : 'Nhạc tắt'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setAdminEverOpened(true);
                setAdminOpen(true);
              }}
              title={
                pendingGuestbookCount > 0
                  ? `Có ${pendingGuestbookCount} ảnh lưu niệm mới chờ duyệt`
                  : 'Mở trang Quản trị'
              }
              className="relative museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 transition-transform active:scale-[0.98] whitespace-nowrap shrink-0"
            >
              <span>Quản trị</span>
              {pendingGuestbookCount > 0 && (
                <span
                  aria-label={`${pendingGuestbookCount} ảnh chờ duyệt`}
                  className="absolute -right-2 -top-2 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-[#12100E] bg-red-600 px-1 font-tabular text-[10px] font-bold leading-none text-white shadow-lg"
                >
                  {pendingGuestbookCount > 99 ? '99+' : pendingGuestbookCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {isMaintenanceLocked ? (
        <main className="relative flex flex-1 items-center justify-center overflow-y-auto bg-[radial-gradient(circle_at_top,_#261c14_0%,_#12100E_68%,_#090807_100%)] p-4">
          <div className="w-full max-w-lg rounded-2xl border border-amber-500/35 bg-[#171310]/95 p-7 sm:p-9 text-center shadow-[0_30px_80px_rgba(0,0,0,0.85)]">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-amber-500/35 bg-amber-950/50 text-amber-300">
              <Lock className="h-6 w-6" />
            </div>
            <p className="mt-4 font-tabular text-[11px] uppercase tracking-[0.22em] text-amber-400">
              Thông báo từ Ban Quản lý Bảo tàng
            </p>
            <h1 className="font-editorial mt-2 text-2xl sm:text-3xl font-semibold leading-snug text-amber-50">
              {settings.maintenanceMessage ||
                'Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì'}
            </h1>
            <p className="mt-2.5 text-xs leading-relaxed text-stone-400">
              Nếu bạn là thành viên Ban quản lý hoặc khách mời kỹ thuật, vui lòng nhập mật khẩu bảo trì bên dưới để đăng nhập vào tham quan trang.
            </p>

            <form onSubmit={handleMaintenanceSubmit} className="mt-6 space-y-3 text-left">
              <div>
                <label className="block text-xs font-medium text-stone-300">
                  Mật khẩu bảo trì
                </label>
                <input
                  type="password"
                  required
                  value={maintenancePasscodeInput}
                  onChange={(e) => setMaintenancePasscodeInput(e.target.value)}
                  placeholder="Nhập mật khẩu bảo trì để đăng nhập vào trang"
                  className="mt-1.5 w-full rounded-xl border border-stone-700 bg-black/55 px-4 py-3 text-sm text-white outline-none focus:border-amber-500"
                />
              </div>

              {maintenanceAuthError && (
                <p className="rounded-lg border border-red-500/40 bg-red-950/60 px-3.5 py-2 text-xs text-red-200">
                  {maintenanceAuthError}
                </p>
              )}

              <button
                type="submit"
                disabled={maintenanceAuthBusy}
                className="museum-gold-sheen w-full rounded-xl px-4 py-3 text-sm font-semibold text-stone-950 transition-opacity disabled:opacity-60"
              >
                {maintenanceAuthBusy ? 'Đang kiểm tra mật khẩu…' : 'Đăng nhập vào trang'}
              </button>
            </form>

            {firebaseUser?.email?.toLowerCase() === 'nguyenminhquanhtv@gmail.com' &&
              firebaseUser.emailVerified && (
                <button
                  type="button"
                  onClick={() => {
                    saveStoredMaintenanceGrant(
                      'owner-verified-preview',
                      getMaintenancePasscodeSig(settings)
                    );
                    setMaintenanceToken('owner-verified-preview');
                  }}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-950/35 px-4 py-2.5 text-xs font-medium text-amber-200 hover:bg-amber-900/40"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Vào tham quan trực tiếp (Tài khoản Chủ sở hữu)</span>
                </button>
              )}
          </div>
        </main>
      ) : (
        <>
          {/* Seasonal Effects Overlay (Noel snowfall / Tet hoa mai or hoa dao) */}
          <SeasonalParticles
            theme={settings.seasonalTheme}
            flowerType={settings.tetFlowerType || 'mai'}
            pauseOnMobile={Boolean(selectedExhibit) || tourTransitioning}
          />
          {settings.seasonalTheme === 'noel' && (
            <div className="relative z-20 shrink-0">
              <SeasonalBanner settings={settings} isIvory={false} />
            </div>
          )}

          {/* Full-Viewport 3D Museum Hall (Unmounted while 360° viewer is open or during initial intro seconds to stay lag-free) */}
          <main className="relative flex-1 overflow-hidden bg-[#12100E]">
            <TetSideCouplets settings={settings} hidden={Boolean(selectedExhibit)} />
            {!selectedExhibit && hallMounted && (
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center bg-[#130f0c] text-sm text-amber-200">
                    Đang mở Đại sảnh Bảo tàng 3D…
                  </div>
                }
              >
                <MuseumHall3D
                  settings={effectiveSettings}
                  exhibits={exhibits}
                  guestbookEntries={approvedGuestbookEntries}
                  visitOverview={visitOverview}
                  room={currentRoom}
                  initialCorridorZ={corridorZ}
                  onRoomChange={(nextRoom, nextZ) => {
                    setCurrentRoom(nextRoom);
                    if (typeof nextZ === 'number') setCorridorZ(nextZ);
                    if (
                      nextRoom === 'paintings' ||
                      nextRoom === 'exhibits' ||
                      nextRoom === 'guestbook'
                    ) {
                      void recordVisitEvent(nextRoom);
                    }
                  }}
                  onSelectExhibit={(exhibit, savedZ) => {
                    const origin: 'lobby' | 'exhibits' =
                      currentRoom === 'lobby' ? 'lobby' : 'exhibits';
                    setLobbyTvKeepAlive(true);
                    setSelectedExhibitOrigin(origin);
                    if (origin !== 'lobby') {
                      setCorridorZ(savedZ);
                    }
                    setSelectedExhibit(exhibit);
                    void recordVisitEvent('viewer360');
                  }}
                  onCreateGuestbookEntry={async (input) => {
                    await createGuestbookEntry(input);
                  }}
                  onLobbyTvPlaybackChange={handleLobbyTvPlaybackChange}
                  onStartGuidedTour={() => void handleStartGuidedTour()}
                  isGuidedTourActive={tourPhase === 'active'}
                  deferLobbyTv={introPhase !== 'done'}
                  hallActionsRef={hallActionsRef}
                />
              </Suspense>
            )}
          </main>

          {/* 360° Interactive Exhibit Viewer (opened from Lobby Vitrine or Equipment Hall) */}
          {selectedExhibit && (
            <Suspense
              fallback={
                <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0d0b09]/95 text-amber-200 text-sm">
                  Đang mở không gian xoay thiết bị 3D 360°…
                </div>
              }
            >
              <MuseumViewer3D
                exhibit={selectedExhibit}
                defaultPaintings={settings.defaultPaintings}
                lightingSettings={effectiveSettings}
                origin={selectedExhibitOrigin}
                isMusicPlaying={isMusicPlaying}
                onToggleMusic={handleToggleMusic}
                isGuidedTourActive={tourPhase === 'active'}
                onClose={() => {
                  if (tourPhase === 'active') {
                    exitGuidedTour();
                  }
                  const origin = selectedExhibitOrigin;
                  setSelectedExhibit(null);
                  if (origin === 'lobby') {
                    setCurrentRoom('lobby');
                    setCorridorZ(1.8);
                  }
                }}
              />
            </Suspense>
          )}

          {/* Guided Tour Preloader & Ready Notification */}
          {(tourPhase === 'preloading' || tourPhase === 'ready_notice') && (
            <TourPreloadModal
              phase={tourPhase}
              progress={tourPreloadProgress}
              onCancel={exitGuidedTour}
              onStartNow={() => {
                if (tourReadyTimerRef.current !== null) {
                  window.clearTimeout(tourReadyTimerRef.current);
                  tourReadyTimerRef.current = null;
                }
                setTourStepIndex(0);
                setTourPaused(false);
                setTourPhase('active');
              }}
            />
          )}

          {/* Guided Tour Floating Controls */}
          {tourPhase === 'active' && tourSteps[tourStepIndex] && (
            <TourHudBar
              step={tourSteps[tourStepIndex]}
              stepIndex={tourStepIndex}
              totalSteps={tourSteps.length}
              isPaused={tourPaused}
              isTransitioning={tourTransitioning}
              inViewer={Boolean(selectedExhibit)}
              onPrev={() => setTourStepIndex((idx) => Math.max(0, idx - 1))}
              onNext={() => {
                if (tourStepIndex >= tourSteps.length - 1) {
                  exitGuidedTour();
                } else {
                  setTourStepIndex((idx) => idx + 1);
                }
              }}
              onTogglePause={() => setTourPaused((p) => !p)}
              onExit={exitGuidedTour}
              onOpenPhotobooth={() => {
                exitGuidedTour();
                hallActionsRef.current?.openPhotobooth();
              }}
            />
          )}
        </>
      )}

      {/* Password-Protected Admin Portal */}
      {adminEverOpened && (
        <Suspense
          fallback={
            adminOpen ? (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 text-amber-200 text-sm">
                Đang mở cổng quản trị…
              </div>
            ) : null
          }
        >
          <AdminPortal
            open={adminOpen}
            onClose={() => setAdminOpen(false)}
            settings={settings}
            settingsInCloud={settingsInCloud}
            exhibits={exhibits}
            exhibitsInCloud={exhibitsInCloud}
            guestbookEntries={guestbookEntries}
            firebaseUser={firebaseUser}
            driveToken={driveToken}
            onDriveSessionUpdated={(u, t) => {
              setFirebaseUser(u);
              setDriveToken(t);
            }}
            onLiveLightingPreview={setLightingPreview}
          />
        </Suspense>
      )}
      {/* Fullscreen Intro Video Opening & Smooth Dissolve Into 3D Museum Lobby */}
      {!isMaintenanceLocked &&
        settings.introVideoEnabled !== false &&
        introPhase !== 'done' && (
          <IntroVideoOverlay
            phase={introPhase}
            onPrewarmHall={() => setHallMounted(true)}
            onStartDissolve={() => {
              writeSessionIntroSeen();
              setHallMounted(true);
              setIntroPhase('dissolving');
            }}
            onDissolveComplete={() => {
              writeSessionIntroSeen();
              setIntroPhase('done');
            }}
          />
        )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MuseumApp />
    </ErrorBoundary>
  );
}
