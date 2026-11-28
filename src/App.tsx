import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { ArrowUpRight, Box, Compass, Volume2, VolumeX } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SeasonalBanner, SeasonalParticles } from './components/SeasonalOverlay';
import { DEFAULT_EXHIBITS, DEFAULT_MUSEUM_SETTINGS, HERO_MUSEUM_IMAGE } from './data/defaultMuseumData';
import { museumAudio } from './lib/ambientAudio';
import { resolveDriveMediaUrl } from './lib/driveService';
import { initAuth } from './lib/firebase';
import { subscribeMuseumSettings, subscribePublicExhibits } from './lib/museumStore';
import { MuseumExhibit, MuseumSettings } from './types/museum';

const MuseumViewer3D = lazy(() =>
  import('./components/MuseumViewer3D').then((m) => ({ default: m.MuseumViewer3D }))
);
const AdminPortal = lazy(() =>
  import('./components/AdminPortal').then((m) => ({ default: m.AdminPortal }))
);

function MuseumApp() {
  const [settings, setSettings] = useState<MuseumSettings>(DEFAULT_MUSEUM_SETTINGS);
  const [settingsInCloud, setSettingsInCloud] = useState(false);

  const [exhibits, setExhibits] = useState<MuseumExhibit[]>(DEFAULT_EXHIBITS);
  const [exhibitsInCloud, setExhibitsInCloud] = useState(false);

  const [activeCategory, setActiveCategory] = useState<string>('Tất cả');
  const [selectedExhibit, setSelectedExhibit] = useState<MuseumExhibit | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminEverOpened, setAdminEverOpened] = useState(false);
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const userMutedRef = useRef(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);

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

    return () => {
      unsubAuth();
      unsubAudio();
      unsubSettings();
      unsubExhibits();
      museumAudio.stop();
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

  // Auto-play background music on load; if mobile/desktop browser blocks autoplay,
  // start immediately on the visitor's very first tap/click anywhere on the page.
  useEffect(() => {
    if (!settingsLoaded || userMutedRef.current) return;

    let cancelled = false;
    let unlocking = false;
    let cleanupListeners = () => {};

    const tryStart = async () => {
      if (cancelled || unlocking || userMutedRef.current || museumAudio.getPlaying()) return;
      unlocking = true;
      try {
        const started = await museumAudio.play(resolvedMusicUrl);
        if (started || cancelled) {
          cleanupListeners();
        }
      } finally {
        unlocking = false;
      }
    };

    void tryStart().then(() => {
      if (cancelled || userMutedRef.current || museumAudio.getPlaying()) return;
      const onFirstGesture = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-music-toggle="true"]')) return;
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
  }, [settingsLoaded, resolvedMusicUrl]);

  const handleToggleMusic = async () => {
    if (museumAudio.getPlaying()) {
      userMutedRef.current = true;
      museumAudio.stop();
      setIsMusicPlaying(false);
    } else {
      userMutedRef.current = false;
      const playing = await museumAudio.play(resolvedMusicUrl);
      setIsMusicPlaying(playing);
    }
  };

  const categories = useMemo(() => {
    const unique = Array.from(new Set(exhibits.map((e) => e.category).filter(Boolean)));
    return ['Tất cả', ...unique];
  }, [exhibits]);

  const filteredExhibits = useMemo(() => {
    if (activeCategory === 'Tất cả') return exhibits;
    return exhibits.filter((e) => e.category === activeCategory);
  }, [exhibits, activeCategory]);

  const isIvory = settings.themeMode === 'archival-ivory';
  const surfaceClass = isIvory
    ? 'museum-gloss-ivory border-stone-300 text-stone-900'
    : 'museum-gloss-surface border-amber-500/20 text-stone-100';
  const mutedText = isIvory ? 'text-stone-600' : 'text-stone-400';
  const dividerClass = isIvory ? 'border-stone-300/80' : 'border-amber-500/20';

  return (
    <div
      className={`min-h-screen transition-colors duration-300 ${
        isIvory ? 'bg-[#F6F1E7] text-stone-900' : 'text-stone-100'
      }`}
      style={!isIvory ? { backgroundColor: settings.backgroundColor } : undefined}
    >
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header
        className={`sticky top-0 z-30 border-b ${dividerClass} ${
          isIvory ? 'bg-[#F6F1E7]/95' : 'bg-[#12100E]/95'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Single-line brand mark */}
          <a
            href="#top"
            className="flex items-center gap-3 whitespace-nowrap shrink-0"
          >
            {settings.logoUrl && (
              <img
                src={resolveDriveMediaUrl(settings.logoUrl, 'image')}
                alt={settings.siteTitle}
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded object-contain"
              />
            )}
            <span
              className="font-editorial text-xl sm:text-2xl font-bold tracking-tight"
              style={{ color: isIvory ? '#1C1917' : '#FBF5E9' }}
            >
              {settings.siteTitle}
            </span>
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            className={`hidden md:flex items-center gap-6 text-sm font-medium ${
              isIvory ? 'text-stone-700' : 'text-stone-300'
            }`}
          >
            <a
              href="#exhibits"
              className="hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Hiện vật
            </a>
            <a
              href="#heritage"
              className="hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Lịch sử HTV
            </a>
            <a
              href="#viewer-guide"
              className="hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Không gian 3D
            </a>
            <a
              href="#mobile-access"
              className="hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Truy cập Di động
            </a>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex items-center shrink-0">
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

      <SeasonalParticles theme={settings.seasonalTheme} />
      <SeasonalBanner settings={settings} isIvory={isIvory} />

      {/* Hero Section */}
      <main id="top">
        <section className={`border-b ${dividerClass}`}>
          <div className="mx-auto grid max-w-7xl grid-cols-1 items-stretch gap-10 px-6 py-12 lg:grid-cols-12 lg:py-16">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p
                className="font-tabular text-xs uppercase tracking-[0.2em]"
                style={{ color: settings.primaryColor }}
              >
                {settings.siteSubtitle}
              </p>
              <h1
                className="font-editorial mt-3 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl"
                style={{ textWrap: 'balance' }}
              >
                {settings.heroTitle || DEFAULT_MUSEUM_SETTINGS.heroTitle}
              </h1>
              <p className={`mt-5 max-w-xl text-base leading-relaxed ${mutedText}`}>
                {settings.heroDescription || DEFAULT_MUSEUM_SETTINGS.heroDescription}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => {
                    if (exhibits.length > 0) setSelectedExhibit(exhibits[0]);
                  }}
                  className="museum-gold-sheen flex items-center gap-2 rounded-lg px-6 py-3 text-sm font-semibold text-stone-950 transition-transform hover:brightness-105 whitespace-nowrap"
                >
                  <Box className="h-4 w-4" />
                  <span>Mở phòng trưng bày 3D</span>
                </button>

                <button
                  type="button"
                  data-music-toggle="true"
                  onClick={handleToggleMusic}
                  className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    isIvory
                      ? 'border-stone-400 bg-white/70 text-stone-800 hover:bg-white'
                      : 'border-amber-500/30 bg-black/30 text-amber-100 hover:bg-black/50'
                  }`}
                >
                  {isMusicPlaying ? (
                    <Volume2 className="h-4 w-4" style={{ color: settings.primaryColor }} />
                  ) : (
                    <VolumeX className="h-4 w-4" />
                  )}
                  <span>{isMusicPlaying ? `Đang phát: ${settings.bgMusicTitle}` : 'Bật nhạc nền bảo tàng'}</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div
                className={`h-full overflow-hidden rounded-2xl border ${dividerClass} shadow-2xl`}
              >
                <img
                  src={resolveDriveMediaUrl(settings.heroImageUrl || HERO_MUSEUM_IMAGE, 'image')}
                  alt={settings.siteTitle}
                  referrerPolicy="no-referrer"
                  className="h-full min-h-[300px] w-full object-cover lg:h-full"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Operational Utility Ribbon */}
        <section className={`border-b ${dividerClass} py-3.5 text-xs ${mutedText}`}>
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6">
            <div className="flex flex-wrap items-center gap-3">
              <span>Phòng trưng bày trực tuyến 24/7</span>
              <span aria-hidden="true">·</span>
              <span>Vào cửa tự do</span>
              <span aria-hidden="true">·</span>
              <span className="font-tabular">{exhibits.length} hiện vật lưu trữ</span>
            </div>
            <span>Xoay vật thể 360° trực tiếp trên máy tính & điện thoại</span>
          </div>
        </section>

        {/* Exhibits Gallery Grid */}
        <section id="exhibits" className="mx-auto max-w-7xl px-6 py-14">
          <div className="flex flex-wrap items-end justify-between gap-6 border-b pb-6 border-stone-800/40">
            <div>
              <p
                className="font-tabular text-xs uppercase tracking-widest"
                style={{ color: settings.primaryColor }}
              >
                Bộ sưu tập hiện vật
              </p>
              <h2 className="font-editorial mt-1 text-3xl font-semibold sm:text-4xl">
                Thiết bị Phát thanh & Truyền hình Cổ điển
              </h2>
            </div>

            {/* Interactive Category Filter Buttons */}
            <div
              className={`flex flex-wrap items-center gap-1 rounded-lg p-1 ${
                isIvory ? 'bg-stone-200/80' : 'bg-stone-900/90 border border-stone-800'
              }`}
            >
              {categories.map((cat) => {
                const active = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'museum-gold-sheen text-stone-950 font-semibold'
                        : isIvory
                        ? 'text-stone-700 hover:text-stone-950'
                        : 'text-stone-400 hover:text-stone-100'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3-Column Museum Card Grid (Single Elevation, Zero-Pill Metadata) */}
          <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
            {filteredExhibits.map((item) => (
              <article
                key={item.id}
                onClick={() => setSelectedExhibit(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedExhibit(item);
                  }
                }}
                className={`group cursor-pointer overflow-hidden rounded-2xl border transition-transform duration-200 hover:-translate-y-1 ${surfaceClass}`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-stone-900">
                  <img
                    src={resolveDriveMediaUrl(item.thumbnailUrl, 'image')}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs text-amber-100">
                    <span className="font-tabular tracking-wider">{item.accessionCode}</span>
                    <span className="flex items-center gap-1 font-medium text-amber-200">
                      <span>Xem 3D 360°</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>

                <div className="p-6">
                  {/* Zero-pill unboxed metadata with typographic separator */}
                  <div className={`flex flex-wrap items-center gap-2 text-xs ${mutedText}`}>
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.era}</span>
                    {item.manufacturer && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.manufacturer}</span>
                      </>
                    )}
                  </div>

                  <h3 className="font-editorial mt-2 text-2xl font-semibold leading-snug">
                    {item.title}
                  </h3>

                  <p className={`mt-2.5 line-clamp-3 text-sm leading-relaxed ${mutedText}`}>
                    {item.description}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Curatorial Heritage & 3D Gallery Guide */}
        <section id="heritage" className={`border-t ${dividerClass} py-14`}>
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <p
                className="font-tabular text-xs uppercase tracking-widest"
                style={{ color: settings.primaryColor }}
              >
                {settings.heritageEyebrow || DEFAULT_MUSEUM_SETTINGS.heritageEyebrow}
              </p>
              <h2 className="font-editorial mt-2 text-3xl font-semibold sm:text-4xl">
                {settings.heritageTitle || DEFAULT_MUSEUM_SETTINGS.heritageTitle}
              </h2>
              <p className={`mt-4 max-w-2xl text-base leading-relaxed ${mutedText}`}>
                {settings.heritageDescription || DEFAULT_MUSEUM_SETTINGS.heritageDescription}
              </p>
            </div>

            <div id="viewer-guide" className="lg:col-span-5">
              <div className={`rounded-2xl border p-6 ${surfaceClass}`}>
                <div className="flex items-center gap-2.5" style={{ color: settings.primaryColor }}>
                  <Compass className="h-5 w-5" />
                  <h3 className="font-editorial text-2xl font-semibold">Hướng dẫn tham quan 3D</h3>
                </div>
                <dl className={`mt-4 divide-y text-sm ${isIvory ? 'divide-stone-300' : 'divide-stone-800'}`}>
                  <div className="py-2.5">
                    <dt className="font-medium">Xoay vật thể 360°</dt>
                    <dd className={`mt-0.5 text-xs ${mutedText}`}>
                      Nhấn giữ chuột trái hoặc chạm tay vuốt trên điện thoại để xoay quanh bệ trưng bày.
                    </dd>
                  </div>
                  <div className="py-2.5">
                    <dt className="font-medium">Khám phá tranh tư liệu xung quanh</dt>
                    <dd className={`mt-0.5 text-xs ${mutedText}`}>
                      Bấm trực tiếp vào các bức tranh khung mạ vàng treo trên tường phòng triển lãm 3D để xem chú thích lịch sử.
                    </dd>
                  </div>
                  <div id="mobile-access" className="py-2.5">
                    <dt className="font-medium">Truy cập di động ngay cả khi tắt PC</dt>
                    <dd className={`mt-0.5 text-xs ${mutedText}`}>
                      Dữ liệu thiết bị lưu trên đám mây Firebase và mô hình .glb lưu trên Google Drive giúp điện thoại mở xem mọi lúc.
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Clean Institutional Footer */}
      <footer className={`border-t ${dividerClass} py-8`}>
        <div className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 text-xs ${mutedText}`}>
          <span>{settings.footerText || `${settings.siteTitle} · ${settings.siteSubtitle}`}</span>
          <button
            type="button"
            onClick={() => {
              setAdminEverOpened(true);
              setAdminOpen(true);
            }}
            className="hover:underline underline-offset-4"
          >
            Cổng quản trị & Tải mô hình .GLB
          </button>
        </div>
      </footer>

      {/* Interactive 3D Space Modal */}
      {selectedExhibit && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0d0b09]/95 text-amber-200 text-sm">
              Đang mở phòng trưng bày 3D…
            </div>
          }
        >
          <MuseumViewer3D
            exhibit={selectedExhibit}
            defaultPaintings={settings.defaultPaintings}
            isMusicPlaying={isMusicPlaying}
            onToggleMusic={handleToggleMusic}
            onClose={() => setSelectedExhibit(null)}
          />
        </Suspense>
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
