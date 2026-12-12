import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { Lock, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { HallRoom, MuseumHallActions } from './components/MuseumHall3D';
import { SeasonalBanner, SeasonalParticles } from './components/SeasonalOverlay';
import { DEFAULT_EXHIBITS, DEFAULT_MUSEUM_SETTINGS } from './data/defaultMuseumData';
import { museumAudio } from './lib/ambientAudio';
import { resolveDriveMediaUrl } from './lib/driveService';
import { initAuth } from './lib/firebase';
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

function MuseumApp() {
  const [settings, setSettings] = useState<MuseumSettings>(DEFAULT_MUSEUM_SETTINGS);
  const [settingsInCloud, setSettingsInCloud] = useState(false);

  const [exhibits, setExhibits] = useState<MuseumExhibit[]>(DEFAULT_EXHIBITS);
  const [exhibitsInCloud, setExhibitsInCloud] = useState(false);
  const [guestbookEntries, setGuestbookEntries] = useState<VisitorGuestbookEntry[]>([]);
  const [visitOverview, setVisitOverview] = useState<MuseumVisitStats>({
    id: 'overview',
    totalVisits: 0,
    lobbyVisits: 0,
    paintingsVisits: 0,
    exhibitsVisits: 0,
    guestbookVisits: 0,
    viewer360Opens: 0,
  });

  const [currentRoom, setCurrentRoom] = useState<HallRoom>('lobby');
  const [corridorZ, setCorridorZ] = useState<number>(1.8);
  const [selectedExhibit, setSelectedExhibit] = useState<MuseumExhibit | null>(null);
  const [selectedExhibitOrigin, setSelectedExhibitOrigin] = useState<'lobby' | 'exhibits'>('exhibits');
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminEverOpened, setAdminEverOpened] = useState(false);
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [maintenanceToken, setMaintenanceToken] = useState<string | null>(null);
  const [maintenancePasscodeInput, setMaintenancePasscodeInput] = useState('');
  const [maintenanceAuthBusy, setMaintenanceAuthBusy] = useState(false);
  const [maintenanceAuthError, setMaintenanceAuthError] = useState<string | null>(null);
  const userMutedRef = useRef(false);
  const isTvPlayingRef = useRef(false);
  const enteringSideRoomRef = useRef(false);
  const currentRoomRef = useRef<HallRoom>('lobby');
  currentRoomRef.current = currentRoom;
  const hallActionsRef = useRef<MuseumHallActions | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);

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

  // Stop music & Lobby TV immediately if museum enters maintenance mode
  useEffect(() => {
    if (isMaintenanceLocked) {
      pausePersistedLobbyTv(300);
      if (museumAudio.getPlaying()) {
        museumAudio.stop();
        setIsMusicPlaying(false);
      }
    }
  }, [isMaintenanceLocked]);

  const inSideRoom =
    (currentRoom === 'paintings' ||
      currentRoom === 'exhibits' ||
      currentRoom === 'guestbook') &&
    !isMaintenanceLocked;

  const startRoomBackgroundMusic = () => {
    if (isMaintenanceLocked || userMutedRef.current) return;
    if (museumAudio.getPlaying()) return;
    void museumAudio.play(resolvedMusicUrl).then((started) => {
      if (currentRoomRef.current === 'lobby' && !enteringSideRoomRef.current) {
        if (started) museumAudio.stop();
        return;
      }
      setIsMusicPlaying(started);
    });
  };

  // Lobby plays the 16:9 TV without background music; background music only plays in the side rooms
  useEffect(() => {
    if (isMaintenanceLocked) return;

    if (!inSideRoom) {
      if (!enteringSideRoomRef.current && museumAudio.getPlaying()) {
        museumAudio.stop();
        setIsMusicPlaying(false);
      }
      return;
    }

    if (!settingsLoaded || userMutedRef.current) return;

    let cancelled = false;
    let unlocking = false;
    let cleanupListeners = () => {};

    const tryStart = async () => {
      if (
        cancelled ||
        unlocking ||
        isMaintenanceLocked ||
        userMutedRef.current ||
        museumAudio.getPlaying()
      ) {
        return;
      }
      unlocking = true;
      try {
        const started = await museumAudio.play(resolvedMusicUrl);
        if (currentRoomRef.current === 'lobby' && !enteringSideRoomRef.current) {
          if (started) museumAudio.stop();
          cleanupListeners();
          return;
        }
        if (started || cancelled) {
          cleanupListeners();
        }
      } finally {
        unlocking = false;
      }
    };

    void tryStart().then(() => {
      if (cancelled || userMutedRef.current || museumAudio.getPlaying()) {
        return;
      }
      const onFirstGesture = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-music-toggle="true"]')) {
          return;
        }
        void tryStart();
      };
      window.addEventListener('pointerdown', onFirstGesture, { passive: true });
      window.addEventListener('touchstart', onFirstGesture, { passive: true });
      window.addEventListener('keydown', onFirstGesture, { passive: true });
      cleanupListeners = () => {
        window.removeEventListener('pointerdown', onFirstGesture);
        window.removeEventListener('touchstart', onFirstGesture);
        window.removeEventListener('keydown', onFirstGesture);
      };
    });

    return () => {
      cancelled = true;
      cleanupListeners();
    };
  }, [inSideRoom, settingsLoaded, isMaintenanceLocked, resolvedMusicUrl]);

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
      userMutedRef.current = true;
      museumAudio.stop();
      setIsMusicPlaying(false);
    } else {
      userMutedRef.current = false;
      pausePersistedLobbyTv(700);
      const playing = await museumAudio.play(resolvedMusicUrl);
      setIsMusicPlaying(playing);
    }
  };

  const handleLobbyTvPlaybackChange = (playing: boolean) => {
    isTvPlayingRef.current = playing;
    if (playing && museumAudio.getPlaying()) {
      museumAudio.stop();
      setIsMusicPlaying(false);
    }
  };

  const handleLobbyReturnStart = () => {
    enteringSideRoomRef.current = false;
    if (museumAudio.getPlaying()) {
      museumAudio.fadeOutAndStop(1200);
    }
  };

  const handleNavigateToLobby = () => {
    enteringSideRoomRef.current = false;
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
                  enteringSideRoomRef.current = true;
                  setLobbyTvKeepAlive(false);
                  startRoomBackgroundMusic();
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('paintings')
                  ) {
                    return;
                  }
                  pausePersistedLobbyTv(800);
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
                  enteringSideRoomRef.current = true;
                  setLobbyTvKeepAlive(false);
                  startRoomBackgroundMusic();
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('exhibits')
                  ) {
                    return;
                  }
                  pausePersistedLobbyTv(800);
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
                  enteringSideRoomRef.current = true;
                  setLobbyTvKeepAlive(false);
                  startRoomBackgroundMusic();
                  if (
                    currentRoom === 'lobby' &&
                    !selectedExhibit &&
                    hallActionsRef.current?.enterRoomSlowly('guestbook')
                  ) {
                    return;
                  }
                  pausePersistedLobbyTv(800);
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

          {/* Zone 3: Audio toggle + Primary Admin CTA */}
          <div className="flex items-center gap-2 shrink-0">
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
              className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 transition-transform active:scale-[0.98] whitespace-nowrap shrink-0"
            >
              Quản trị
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
          {/* Seasonal Effects Overlay (Noel snowfall / Tet hoa mai & couplets) */}
          <SeasonalParticles theme={settings.seasonalTheme} />
          {settings.seasonalTheme !== 'none' && (
            <div className="relative z-20 shrink-0">
              <SeasonalBanner settings={settings} isIvory={false} />
            </div>
          )}

          {/* Full-Viewport 3D Museum Hall (Unmounted while 360° viewer is open so iPhone 7 keeps max 1 WebGL context) */}
          <main className="relative flex-1 overflow-hidden">
            {!selectedExhibit && (
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center bg-[#130f0c] text-sm text-amber-200">
                    Đang mở Đại sảnh Bảo tàng 3D…
                  </div>
                }
              >
                <MuseumHall3D
                  settings={settings}
                  exhibits={exhibits}
                  guestbookEntries={guestbookEntries}
                  visitOverview={visitOverview}
                  room={currentRoom}
                  initialCorridorZ={corridorZ}
                  onRoomChange={(nextRoom, nextZ) => {
                    enteringSideRoomRef.current = nextRoom !== 'lobby';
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
                    setLobbyTvKeepAlive(origin === 'lobby');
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
                  onSideRoomEnterStart={() => {
                    enteringSideRoomRef.current = true;
                    startRoomBackgroundMusic();
                  }}
                  onLobbyReturnStart={handleLobbyReturnStart}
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
                lightingSettings={settings}
                origin={selectedExhibitOrigin}
                isMusicPlaying={isMusicPlaying}
                onToggleMusic={handleToggleMusic}
                onClose={() => {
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
          />
        </Suspense>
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
