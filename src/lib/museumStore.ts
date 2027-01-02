import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  DEFAULT_EXHIBITS,
  DEFAULT_MUSEUM_SETTINGS,
  clampLedMarqueeFontSize,
  sanitizeLedMarqueeFontFamily,
} from '../data/defaultMuseumData';
import {
  clampLightingNumber,
  sanitizeLightingPreset,
  sanitizeLightingWarmth,
  sanitizeVitrineLightingPreset,
} from './lightingPresets';
import { setExhibitAutoRotateMode } from './external3d';
import {
  MuseumExhibit,
  MuseumSettings,
  MuseumVisitStats,
  TextStyleConfig,
  TextStyleMap,
  VisitorGuestbookEntry,
} from '../types/museum';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

const SETTINGS_DOC_PATH = 'settings/museum';
const LIGHTING_DOC_PATH = 'settings/lighting';
const EXHIBITS_COLLECTION = 'exhibits';
const GUESTBOOK_COLLECTION = 'guestbook';

type LightingSettingsFields = Pick<
  MuseumSettings,
  | 'lightingPreset'
  | 'lightingExposure'
  | 'lightingKeyIntensity'
  | 'lightingAmbientIntensity'
  | 'lightingWarmth'
  | 'vitrineLightingPreset'
  | 'vitrineSpotIntensity'
  | 'vitrineModelReflection'
  | 'vitrineInnerFill'
  | 'vitrineGlassOpacity'
  | 'vitrineWarmth'
>;

function sanitizeLightingFields(raw: Record<string, unknown>): LightingSettingsFields {
  return {
    lightingPreset: sanitizeLightingPreset(
      raw.lightingPreset,
      DEFAULT_MUSEUM_SETTINGS.lightingPreset
    ),
    lightingExposure: clampLightingNumber(
      raw.lightingExposure,
      0.45,
      1.35,
      DEFAULT_MUSEUM_SETTINGS.lightingExposure
    ),
    lightingKeyIntensity: clampLightingNumber(
      raw.lightingKeyIntensity,
      0.2,
      2.2,
      DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
    ),
    lightingAmbientIntensity: clampLightingNumber(
      raw.lightingAmbientIntensity,
      0.05,
      1.1,
      DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
    ),
    lightingWarmth: sanitizeLightingWarmth(
      raw.lightingWarmth,
      DEFAULT_MUSEUM_SETTINGS.lightingWarmth
    ),
    vitrineLightingPreset: sanitizeVitrineLightingPreset(
      raw.vitrineLightingPreset,
      DEFAULT_MUSEUM_SETTINGS.vitrineLightingPreset || 'vitrine-pinspot'
    ),
    vitrineSpotIntensity: clampLightingNumber(
      raw.vitrineSpotIntensity,
      0.1,
      1.8,
      DEFAULT_MUSEUM_SETTINGS.vitrineSpotIntensity ?? 0.55
    ),
    vitrineModelReflection: clampLightingNumber(
      raw.vitrineModelReflection,
      0.04,
      0.8,
      DEFAULT_MUSEUM_SETTINGS.vitrineModelReflection ?? 0.18
    ),
    vitrineInnerFill: clampLightingNumber(
      raw.vitrineInnerFill,
      0,
      0.8,
      DEFAULT_MUSEUM_SETTINGS.vitrineInnerFill ?? 0.14
    ),
    vitrineGlassOpacity: clampLightingNumber(
      raw.vitrineGlassOpacity,
      0.02,
      0.24,
      DEFAULT_MUSEUM_SETTINGS.vitrineGlassOpacity ?? 0.08
    ),
    vitrineWarmth: sanitizeLightingWarmth(
      raw.vitrineWarmth,
      DEFAULT_MUSEUM_SETTINGS.vitrineWarmth || 'warm-tungsten'
    ),
  };
}

function sanitizeString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback.normalize('NFC');
  return val.normalize('NFC').slice(0, maxLen);
}

function sanitizeFontSize(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  const clamped = Math.round(val);
  if (clamped < 8 || clamped > 140) return undefined;
  return clamped;
}

function sanitizeColorHex(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : undefined;
}

function sanitizeTextStyleMap(raw: unknown, maxEntries = 30): TextStyleMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: TextStyleMap = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= maxEntries) break;
    const key = sanitizeString(k, 64).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!key || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rec = v as Record<string, unknown>;
    const fontSize = sanitizeFontSize(rec.fontSize);
    const color = sanitizeColorHex(rec.color);
    if (fontSize === undefined && color === undefined) continue;
    const entry: TextStyleConfig = {};
    if (fontSize !== undefined) entry.fontSize = fontSize;
    if (color !== undefined) entry.color = color;
    result[key] = entry;
    count++;
  }
  return result;
}

function sanitizeLobbyVitrineIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const slots = raw.slice(0, 3).map((id) => sanitizeString(id, 128, '').trim());
  return slots.some((id) => id.length > 0) ? slots : [];
}

export function subscribeMuseumSettings(
  onData: (settings: MuseumSettings, existsInCloud: boolean) => void
) {
  let latestMuseum: MuseumSettings = DEFAULT_MUSEUM_SETTINGS;
  let latestExists = false;
  let latestLightingOverride: LightingSettingsFields | null = null;

  const emit = () => {
    onData(
      latestLightingOverride ? { ...latestMuseum, ...latestLightingOverride } : latestMuseum,
      latestExists
    );
  };

  const unsubMuseum = onSnapshot(
    doc(db, 'settings', 'museum'),
    (snapshot) => {
      if (!snapshot.exists()) {
        latestMuseum = DEFAULT_MUSEUM_SETTINGS;
        latestExists = false;
        emit();
        return;
      }
      const raw = snapshot.data();
      const rawTextStyles =
        raw.textStyles && typeof raw.textStyles === 'object' && !Array.isArray(raw.textStyles)
          ? (raw.textStyles as Record<string, unknown>)
          : {};
      const rawMaintAuth =
        rawTextStyles._maintAuth &&
        typeof rawTextStyles._maintAuth === 'object' &&
        !Array.isArray(rawTextStyles._maintAuth)
          ? (rawTextStyles._maintAuth as Record<string, unknown>)
          : null;
      const rawVitrineLighting =
        rawTextStyles._vitrineLighting &&
        typeof rawTextStyles._vitrineLighting === 'object' &&
        !Array.isArray(rawTextStyles._vitrineLighting)
          ? (rawTextStyles._vitrineLighting as Record<string, unknown>)
          : null;
      const rawExhibitLighting =
        rawTextStyles._exhibitLighting &&
        typeof rawTextStyles._exhibitLighting === 'object' &&
        !Array.isArray(rawTextStyles._exhibitLighting)
          ? (rawTextStyles._exhibitLighting as Record<string, unknown>)
          : null;
      const rawTetConfig =
        rawTextStyles._tetConfig &&
        typeof rawTextStyles._tetConfig === 'object' &&
        !Array.isArray(rawTextStyles._tetConfig)
          ? (rawTextStyles._tetConfig as Record<string, unknown>)
          : null;
      const rawLobbyDisplay =
        rawTextStyles._lobbyDisplay &&
        typeof rawTextStyles._lobbyDisplay === 'object' &&
        !Array.isArray(rawTextStyles._lobbyDisplay)
          ? (rawTextStyles._lobbyDisplay as Record<string, unknown>)
          : null;
      const rawSalt = String(rawMaintAuth?.salt || raw.maintenancePasscodeSalt || '').trim();
      const rawHash = String(rawMaintAuth?.hash || raw.maintenancePasscodeHash || '').trim();
      latestMuseum = {
        siteTitle: sanitizeString(raw.siteTitle, 120, DEFAULT_MUSEUM_SETTINGS.siteTitle),
        siteSubtitle: sanitizeString(raw.siteSubtitle, 200, DEFAULT_MUSEUM_SETTINGS.siteSubtitle),
        logoUrl: sanitizeString(raw.logoUrl, 1000, ''),
        logoDriveId: sanitizeString(raw.logoDriveId, 128, ''),
        lobbyPlaqueTitle: sanitizeString(
          raw.lobbyPlaqueTitle,
          120,
          DEFAULT_MUSEUM_SETTINGS.lobbyPlaqueTitle
        ),
        lobbyPlaqueSubtitle: sanitizeString(
          raw.lobbyPlaqueSubtitle,
          200,
          DEFAULT_MUSEUM_SETTINGS.lobbyPlaqueSubtitle
        ),
        leftHallTitle: sanitizeString(
          raw.leftHallTitle,
          120,
          DEFAULT_MUSEUM_SETTINGS.leftHallTitle
        ),
        rightHallTitle: sanitizeString(
          raw.rightHallTitle,
          120,
          DEFAULT_MUSEUM_SETTINGS.rightHallTitle
        ),
        guestbookHallTitle: sanitizeString(
          raw.guestbookHallTitle,
          120,
          DEFAULT_MUSEUM_SETTINGS.guestbookHallTitle || 'Phòng ảnh khách tham quan'
        ),
        guestbookInviteText: sanitizeString(
          raw.guestbookInviteText,
          200,
          DEFAULT_MUSEUM_SETTINGS.guestbookInviteText ||
            'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG'
        ),
        heroTitle: sanitizeString(raw.heroTitle, 200, DEFAULT_MUSEUM_SETTINGS.heroTitle),
        heroDescription: sanitizeString(raw.heroDescription, 600, DEFAULT_MUSEUM_SETTINGS.heroDescription),
        heroImageUrl: sanitizeString(raw.heroImageUrl, 1000, DEFAULT_MUSEUM_SETTINGS.heroImageUrl),
        heritageEyebrow: sanitizeString(raw.heritageEyebrow, 120, DEFAULT_MUSEUM_SETTINGS.heritageEyebrow),
        heritageTitle: sanitizeString(raw.heritageTitle, 200, DEFAULT_MUSEUM_SETTINGS.heritageTitle),
        heritageDescription: sanitizeString(raw.heritageDescription, 1000, DEFAULT_MUSEUM_SETTINGS.heritageDescription),
        footerText: sanitizeString(raw.footerText, 300, DEFAULT_MUSEUM_SETTINGS.footerText),
        primaryColor: sanitizeString(raw.primaryColor, 7, DEFAULT_MUSEUM_SETTINGS.primaryColor),
        accentColor: sanitizeString(raw.accentColor, 7, DEFAULT_MUSEUM_SETTINGS.accentColor),
        backgroundColor: sanitizeString(raw.backgroundColor, 7, DEFAULT_MUSEUM_SETTINGS.backgroundColor),
        themeMode: raw.themeMode === 'archival-ivory' ? 'archival-ivory' : 'classical-dark',
        seasonalTheme:
          raw.seasonalTheme === 'noel' || raw.seasonalTheme === 'tet' ? raw.seasonalTheme : 'none',
        tetFlowerType: rawTetConfig?.flower === 'dao' ? 'dao' : 'mai',
        noelGreeting: sanitizeString(raw.noelGreeting, 200, DEFAULT_MUSEUM_SETTINGS.noelGreeting),
        tetGreeting: sanitizeString(raw.tetGreeting, 200, DEFAULT_MUSEUM_SETTINGS.tetGreeting),
        tetCoupletLeft: sanitizeString(raw.tetCoupletLeft, 160, DEFAULT_MUSEUM_SETTINGS.tetCoupletLeft),
        tetCoupletRight: sanitizeString(raw.tetCoupletRight, 160, DEFAULT_MUSEUM_SETTINGS.tetCoupletRight),
        bgMusicUrl: sanitizeString(raw.bgMusicUrl, 1000, ''),
        bgMusicTitle: sanitizeString(raw.bgMusicTitle, 160, DEFAULT_MUSEUM_SETTINGS.bgMusicTitle),
        bgMusicDriveId: sanitizeString(raw.bgMusicDriveId, 128, ''),
        introVideoEnabled:
          raw.introVideoEnabled === undefined ? true : Boolean(raw.introVideoEnabled),
        introVideoUrl: sanitizeString(raw.introVideoUrl, 1000, ''),
        introVideoDriveId: sanitizeString(raw.introVideoDriveId, 128, ''),
        introVideoTitle: sanitizeString(
          raw.introVideoTitle,
          160,
          DEFAULT_MUSEUM_SETTINGS.introVideoTitle || 'Video Mở màn Bảo tàng Số 3D HTV'
        ),
        lobbyTvVideoUrl: sanitizeString(raw.lobbyTvVideoUrl, 1000, ''),
        lobbyTvVideoDriveId: sanitizeString(raw.lobbyTvVideoDriveId, 128, ''),
        lobbyTvVideoTitle: sanitizeString(
          raw.lobbyTvVideoTitle,
          160,
          DEFAULT_MUSEUM_SETTINGS.lobbyTvVideoTitle
        ),
        lobbyTvIdleMessage: sanitizeString(
          raw.lobbyTvIdleMessage,
          300,
          DEFAULT_MUSEUM_SETTINGS.lobbyTvIdleMessage
        ),
        lobbyTvVisible:
          rawLobbyDisplay?.tvVisible === undefined ? true : Boolean(rawLobbyDisplay.tvVisible),
        lobbyLedMarqueeEnabled:
          rawLobbyDisplay?.marqueeEnabled === undefined
            ? true
            : Boolean(rawLobbyDisplay.marqueeEnabled),
        lobbyLedMarqueeText: sanitizeString(
          rawLobbyDisplay?.marqueeText,
          300,
          DEFAULT_MUSEUM_SETTINGS.lobbyLedMarqueeText ||
            'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH'
        ),
        lobbyLedMarqueeFontFamily: sanitizeLedMarqueeFontFamily(
          rawLobbyDisplay?.marqueeFontFamily
        ),
        lobbyLedMarqueeFontSize: clampLedMarqueeFontSize(rawLobbyDisplay?.marqueeFontSize),
        lightingPreset: sanitizeLightingPreset(
          raw.lightingPreset,
          DEFAULT_MUSEUM_SETTINGS.lightingPreset
        ),
        lightingExposure: clampLightingNumber(
          raw.lightingExposure,
          0.45,
          1.35,
          DEFAULT_MUSEUM_SETTINGS.lightingExposure
        ),
        lightingKeyIntensity: clampLightingNumber(
          raw.lightingKeyIntensity,
          0.2,
          2.2,
          DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
        ),
        lightingAmbientIntensity: clampLightingNumber(
          raw.lightingAmbientIntensity,
          0.05,
          1.1,
          DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
        ),
        lightingWarmth: sanitizeLightingWarmth(
          raw.lightingWarmth,
          DEFAULT_MUSEUM_SETTINGS.lightingWarmth
        ),
        exhibitLightingCustomEnabled: Boolean(rawExhibitLighting?.enabled),
        exhibitLightingPreset: sanitizeLightingPreset(
          rawExhibitLighting?.preset,
          sanitizeLightingPreset(raw.lightingPreset, DEFAULT_MUSEUM_SETTINGS.lightingPreset)
        ),
        exhibitLightingExposure: clampLightingNumber(
          rawExhibitLighting?.exposure,
          0.45,
          1.35,
          clampLightingNumber(
            raw.lightingExposure,
            0.45,
            1.35,
            DEFAULT_MUSEUM_SETTINGS.lightingExposure
          )
        ),
        exhibitLightingKeyIntensity: clampLightingNumber(
          rawExhibitLighting?.keyIntensity,
          0.2,
          2.2,
          clampLightingNumber(
            raw.lightingKeyIntensity,
            0.2,
            2.2,
            DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
          )
        ),
        exhibitLightingAmbientIntensity: clampLightingNumber(
          rawExhibitLighting?.ambientIntensity,
          0.05,
          1.1,
          clampLightingNumber(
            raw.lightingAmbientIntensity,
            0.05,
            1.1,
            DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
          )
        ),
        exhibitLightingWarmth: sanitizeLightingWarmth(
          rawExhibitLighting?.warmth,
          sanitizeLightingWarmth(raw.lightingWarmth, DEFAULT_MUSEUM_SETTINGS.lightingWarmth)
        ),
        exhibitDefaultAutoRotate:
          rawExhibitLighting?.autoRotate === undefined
            ? true
            : Boolean(rawExhibitLighting.autoRotate),
        vitrineLightingPreset: sanitizeVitrineLightingPreset(
          rawVitrineLighting?.preset,
          DEFAULT_MUSEUM_SETTINGS.vitrineLightingPreset || 'vitrine-pinspot'
        ),
        vitrineSpotIntensity: clampLightingNumber(
          rawVitrineLighting?.spotIntensity,
          0.1,
          1.8,
          DEFAULT_MUSEUM_SETTINGS.vitrineSpotIntensity ?? 0.55
        ),
        vitrineModelReflection: clampLightingNumber(
          rawVitrineLighting?.modelReflection,
          0.04,
          0.8,
          DEFAULT_MUSEUM_SETTINGS.vitrineModelReflection ?? 0.18
        ),
        vitrineInnerFill: clampLightingNumber(
          rawVitrineLighting?.innerFill,
          0,
          0.8,
          DEFAULT_MUSEUM_SETTINGS.vitrineInnerFill ?? 0.14
        ),
        vitrineGlassOpacity: clampLightingNumber(
          rawVitrineLighting?.glassOpacity,
          0.02,
          0.24,
          DEFAULT_MUSEUM_SETTINGS.vitrineGlassOpacity ?? 0.08
        ),
        vitrineWarmth: sanitizeLightingWarmth(
          rawVitrineLighting?.warmth,
          DEFAULT_MUSEUM_SETTINGS.vitrineWarmth || 'warm-tungsten'
        ),
        maintenanceMode: Boolean(raw.maintenanceMode),
        maintenanceMessage: sanitizeString(
          raw.maintenanceMessage,
          300,
          DEFAULT_MUSEUM_SETTINGS.maintenanceMessage ||
            'Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì'
        ),
        maintenancePasscodeSalt: /^[0-9a-f]{32}$/i.test(rawSalt) ? rawSalt.toLowerCase() : '',
        maintenancePasscodeHash: /^[0-9a-f]{64}$/i.test(rawHash) ? rawHash.toLowerCase() : '',
        driveFolderId: sanitizeString(raw.driveFolderId, 128, ''),
        customFieldDefs: Array.isArray(raw.customFieldDefs)
          ? raw.customFieldDefs.slice(0, 15)
          : DEFAULT_MUSEUM_SETTINGS.customFieldDefs,
        defaultPaintings: Array.isArray(raw.defaultPaintings) && raw.defaultPaintings.length > 0
          ? raw.defaultPaintings.slice(0, 8)
          : DEFAULT_MUSEUM_SETTINGS.defaultPaintings,
        artGalleryPaintings: Array.isArray(raw.artGalleryPaintings)
          ? raw.artGalleryPaintings.slice(0, 50)
          : DEFAULT_MUSEUM_SETTINGS.artGalleryPaintings,
        lobbyHistoryPaintings:
          Array.isArray(raw.lobbyHistoryPaintings) && raw.lobbyHistoryPaintings.length > 0
            ? raw.lobbyHistoryPaintings.slice(0, 16)
            : DEFAULT_MUSEUM_SETTINGS.lobbyHistoryPaintings,
        lobbyVitrineExhibitIds: sanitizeLobbyVitrineIds(raw.lobbyVitrineExhibitIds),
        textStyles: sanitizeTextStyleMap(raw.textStyles, 36),
      };
      latestExists = true;
      emit();
    },
    (error) => {
      console.warn('Museum settings subscription warning:', error.message);
    }
  );

  const unsubLighting = onSnapshot(
    doc(db, 'settings', 'lighting'),
    (snapshot) => {
      if (!snapshot.exists()) {
        latestLightingOverride = null;
        if (latestExists) emit();
        return;
      }
      latestLightingOverride = sanitizeLightingFields(snapshot.data());
      emit();
    },
    (error) => {
      console.warn('Lighting settings subscription warning:', error.message);
    }
  );

  return () => {
    unsubMuseum();
    unsubLighting();
  };
}

export function subscribePublicExhibits(
  onData: (exhibits: MuseumExhibit[], isFromCloud: boolean) => void
) {
  const q = query(
    collection(db, EXHIBITS_COLLECTION),
    where('visibility', '==', 'public'),
    orderBy('orderIndex', 'asc')
  );

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onData(DEFAULT_EXHIBITS, false);
        return;
      }
      const list: MuseumExhibit[] = snapshot.docs.map((d) => mapExhibitDoc(d.id, d.data()));
      onData(list, true);
    },
    (error) => {
      console.warn('Public exhibits subscription warning:', error.message);
    }
  );
}

export function subscribeAdminExhibits(
  onData: (exhibits: MuseumExhibit[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, EXHIBITS_COLLECTION), orderBy('orderIndex', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: MuseumExhibit[] = snapshot.docs.map((d) => mapExhibitDoc(d.id, d.data()));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, EXHIBITS_COLLECTION);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

function mapExhibitDoc(id: string, raw: Record<string, unknown>): MuseumExhibit {
  const modelKey =
    raw.proceduralModelKey === 'camera' ||
    raw.proceduralModelKey === 'microphone' ||
    raw.proceduralModelKey === 'recorder'
      ? raw.proceduralModelKey
      : 'none';

  return {
    id,
    title: sanitizeString(raw.title, 140, 'Thiết bị chưa đặt tên'),
    accessionCode: sanitizeString(raw.accessionCode, 48, 'HTV-000'),
    category: sanitizeString(raw.category, 64, 'Truyền hình'),
    era: sanitizeString(raw.era, 64, 'Thập niên 1970'),
    manufacturer: sanitizeString(raw.manufacturer, 120, ''),
    description: sanitizeString(raw.description, 4000, ''),
    thumbnailUrl: sanitizeString(raw.thumbnailUrl, 1000, ''),
    thumbnailDriveId: sanitizeString(raw.thumbnailDriveId, 128, ''),
    glbUrl: sanitizeString(raw.glbUrl, 1000, ''),
    glbDriveId: sanitizeString(raw.glbDriveId, 128, ''),
    glbFileName: sanitizeString(raw.glbFileName, 255, ''),
    glbFileSize: typeof raw.glbFileSize === 'number' ? raw.glbFileSize : 0,
    proceduralModelKey: modelKey,
    hasGlassCase: Boolean(raw.hasGlassCase),
    hasSpotlights: Boolean(raw.hasSpotlights),
    hasVelvetStanchions: Boolean(raw.hasVelvetStanchions),
    lightingPreset:
      raw.lightingPreset === 'inherit'
        ? 'inherit'
        : raw.lightingPreset
        ? sanitizeLightingPreset(raw.lightingPreset, 'antique-spot')
        : 'inherit',
    autoRotateOnOpen: raw.autoRotateOnOpen === undefined ? true : Boolean(raw.autoRotateOnOpen),
    turntableVideoUrl: sanitizeString(raw.turntableVideoUrl, 1000, ''),
    turntableDriveId: sanitizeString(raw.turntableDriveId, 128, ''),
    turntableFileName: sanitizeString(raw.turntableFileName, 255, ''),
    turntableFileSize: typeof raw.turntableFileSize === 'number' ? raw.turntableFileSize : 0,
    turntableChromaRemove: Boolean(raw.turntableChromaRemove),
    turntableCropMargin:
      typeof raw.turntableCropMargin === 'number' && Number.isFinite(raw.turntableCropMargin)
        ? Math.min(0.25, Math.max(0, Math.round(raw.turntableCropMargin * 100) / 100))
        : 0,
    modelScale:
      typeof raw.modelScale === 'number' && Number.isFinite(raw.modelScale)
        ? Math.min(2.5, Math.max(0.3, Math.round(raw.modelScale * 100) / 100))
        : 1,
    paintings: Array.isArray(raw.paintings) ? raw.paintings.slice(0, 8) : [],
    customFields: Array.isArray(raw.customFields) ? raw.customFields.slice(0, 15) : [],
    featured: Boolean(raw.featured),
    lobbyVitrineSlot:
      raw.lobbyVitrineSlot === 1 || raw.lobbyVitrineSlot === 2 || raw.lobbyVitrineSlot === 3
        ? raw.lobbyVitrineSlot
        : 0,
    orderIndex: typeof raw.orderIndex === 'number' ? raw.orderIndex : 0,
    visibility: raw.visibility === 'draft' ? 'draft' : 'public',
    ownerUid: sanitizeString(raw.ownerUid, 128, ''),
    textStyles: sanitizeTextStyleMap(raw.textStyles, 20),
  };
}

export async function saveMuseumSettings(settings: MuseumSettings, uid: string): Promise<void> {
  const payload = {
    siteTitle: sanitizeString(settings.siteTitle.trim() || 'Bảo tàng Thiết bị Cổ HTV', 120),
    siteSubtitle: sanitizeString(settings.siteSubtitle.trim(), 200, ''),
    logoUrl: sanitizeString(settings.logoUrl.trim(), 1000, ''),
    logoDriveId: sanitizeString(settings.logoDriveId.trim(), 128, ''),
    lobbyPlaqueTitle: sanitizeString(
      settings.lobbyPlaqueTitle.trim(),
      120,
      DEFAULT_MUSEUM_SETTINGS.lobbyPlaqueTitle
    ),
    lobbyPlaqueSubtitle: sanitizeString(
      settings.lobbyPlaqueSubtitle.trim(),
      200,
      DEFAULT_MUSEUM_SETTINGS.lobbyPlaqueSubtitle
    ),
    leftHallTitle: sanitizeString(
      settings.leftHallTitle.trim(),
      120,
      DEFAULT_MUSEUM_SETTINGS.leftHallTitle
    ),
    rightHallTitle: sanitizeString(
      settings.rightHallTitle.trim(),
      120,
      DEFAULT_MUSEUM_SETTINGS.rightHallTitle
    ),
    guestbookHallTitle: sanitizeString(
      (settings.guestbookHallTitle || '').trim(),
      120,
      DEFAULT_MUSEUM_SETTINGS.guestbookHallTitle || 'Phòng ảnh khách tham quan'
    ),
    guestbookInviteText: sanitizeString(
      (settings.guestbookInviteText || '').trim(),
      200,
      DEFAULT_MUSEUM_SETTINGS.guestbookInviteText ||
        'MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG'
    ),
    heroTitle: sanitizeString(settings.heroTitle.trim(), 200, DEFAULT_MUSEUM_SETTINGS.heroTitle),
    heroDescription: sanitizeString(settings.heroDescription.trim(), 600, DEFAULT_MUSEUM_SETTINGS.heroDescription),
    heroImageUrl: sanitizeString(settings.heroImageUrl.trim(), 1000, DEFAULT_MUSEUM_SETTINGS.heroImageUrl),
    heritageEyebrow: sanitizeString(settings.heritageEyebrow.trim(), 120, DEFAULT_MUSEUM_SETTINGS.heritageEyebrow),
    heritageTitle: sanitizeString(settings.heritageTitle.trim(), 200, DEFAULT_MUSEUM_SETTINGS.heritageTitle),
    heritageDescription: sanitizeString(settings.heritageDescription.trim(), 1000, DEFAULT_MUSEUM_SETTINGS.heritageDescription),
    footerText: sanitizeString(settings.footerText.trim(), 300, DEFAULT_MUSEUM_SETTINGS.footerText),
    primaryColor: /^#[0-9a-fA-F]{6}$/.test(settings.primaryColor) ? settings.primaryColor : '#C89D54',
    accentColor: /^#[0-9a-fA-F]{6}$/.test(settings.accentColor) ? settings.accentColor : '#8B261D',
    backgroundColor: /^#[0-9a-fA-F]{6}$/.test(settings.backgroundColor) ? settings.backgroundColor : '#12100E',
    themeMode: settings.themeMode === 'archival-ivory' ? 'archival-ivory' : 'classical-dark',
    seasonalTheme:
      settings.seasonalTheme === 'noel' || settings.seasonalTheme === 'tet'
        ? settings.seasonalTheme
        : 'none',
    noelGreeting: sanitizeString(settings.noelGreeting.trim(), 200, ''),
    tetGreeting: sanitizeString(settings.tetGreeting.trim(), 200, ''),
    tetCoupletLeft: sanitizeString(settings.tetCoupletLeft.trim(), 160, ''),
    tetCoupletRight: sanitizeString(settings.tetCoupletRight.trim(), 160, ''),
    bgMusicUrl: sanitizeString(settings.bgMusicUrl.trim(), 1000, ''),
    bgMusicTitle: sanitizeString(settings.bgMusicTitle.trim(), 160, ''),
    bgMusicDriveId: sanitizeString(settings.bgMusicDriveId.trim(), 128, ''),
    introVideoEnabled: settings.introVideoEnabled !== false,
    introVideoUrl: sanitizeString((settings.introVideoUrl || '').trim(), 1000, ''),
    introVideoDriveId: sanitizeString((settings.introVideoDriveId || '').trim(), 128, ''),
    introVideoTitle: sanitizeString(
      (settings.introVideoTitle || '').trim(),
      160,
      DEFAULT_MUSEUM_SETTINGS.introVideoTitle || 'Video Mở màn Bảo tàng Số 3D HTV'
    ),
    lobbyTvVideoUrl: sanitizeString((settings.lobbyTvVideoUrl || '').trim(), 1000, ''),
    lobbyTvVideoDriveId: sanitizeString((settings.lobbyTvVideoDriveId || '').trim(), 128, ''),
    lobbyTvVideoTitle: sanitizeString(
      (settings.lobbyTvVideoTitle || '').trim(),
      160,
      DEFAULT_MUSEUM_SETTINGS.lobbyTvVideoTitle
    ),
    lobbyTvIdleMessage: sanitizeString(
      (settings.lobbyTvIdleMessage || '').trim(),
      300,
      DEFAULT_MUSEUM_SETTINGS.lobbyTvIdleMessage
    ),
    lightingPreset: sanitizeLightingPreset(
      settings.lightingPreset,
      DEFAULT_MUSEUM_SETTINGS.lightingPreset
    ),
    lightingExposure: clampLightingNumber(
      settings.lightingExposure,
      0.45,
      1.35,
      DEFAULT_MUSEUM_SETTINGS.lightingExposure
    ),
    lightingKeyIntensity: clampLightingNumber(
      settings.lightingKeyIntensity,
      0.2,
      2.2,
      DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
    ),
    lightingAmbientIntensity: clampLightingNumber(
      settings.lightingAmbientIntensity,
      0.05,
      1.1,
      DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
    ),
    lightingWarmth: sanitizeLightingWarmth(
      settings.lightingWarmth,
      DEFAULT_MUSEUM_SETTINGS.lightingWarmth
    ),
    maintenanceMode: Boolean(settings.maintenanceMode),
    maintenanceMessage: sanitizeString(
      (settings.maintenanceMessage || '').trim(),
      300,
      DEFAULT_MUSEUM_SETTINGS.maintenanceMessage ||
        'Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì'
    ),
    driveFolderId: sanitizeString(settings.driveFolderId.trim(), 128, ''),
    customFieldDefs: settings.customFieldDefs.slice(0, 15).map((f) => {
      const fs = sanitizeFontSize(f.fontSize);
      const col = sanitizeColorHex(f.color);
      return {
        key: sanitizeString(f.key, 64),
        label: sanitizeString(f.label, 100),
        ...(fs !== undefined ? { fontSize: fs } : {}),
        ...(col !== undefined ? { color: col } : {}),
      };
    }),
    defaultPaintings: settings.defaultPaintings.slice(0, 8).map((p) => {
      const tfs = sanitizeFontSize(p.titleFontSize);
      const tcol = sanitizeColorHex(p.titleColor);
      return {
        title: sanitizeString(p.title, 140),
        caption: sanitizeString(p.caption, 400),
        imageUrl: sanitizeString(p.imageUrl, 1000),
        driveFileId: sanitizeString(p.driveFileId, 128),
        ...(tfs !== undefined ? { titleFontSize: tfs } : {}),
        ...(tcol !== undefined ? { titleColor: tcol } : {}),
      };
    }),
    artGalleryPaintings: (settings.artGalleryPaintings || []).slice(0, 50).map((p) => {
      const tfs = sanitizeFontSize(p.titleFontSize);
      const tcol = sanitizeColorHex(p.titleColor);
      const mfs = sanitizeFontSize(p.metaFontSize);
      const mcol = sanitizeColorHex(p.metaColor);
      const cfs = sanitizeFontSize(p.captionFontSize);
      const ccol = sanitizeColorHex(p.captionColor);
      return {
        title: sanitizeString(p.title.trim(), 140, 'Tác phẩm trưng bày'),
        caption: sanitizeString(p.caption.trim(), 1000),
        imageUrl: sanitizeString(p.imageUrl.trim(), 1000),
        driveFileId: sanitizeString(p.driveFileId.trim(), 128),
        artist: sanitizeString((p.artist || '').trim(), 120),
        year: sanitizeString((p.year || '').trim(), 40),
        ...(tfs !== undefined ? { titleFontSize: tfs } : {}),
        ...(tcol !== undefined ? { titleColor: tcol } : {}),
        ...(mfs !== undefined ? { metaFontSize: mfs } : {}),
        ...(mcol !== undefined ? { metaColor: mcol } : {}),
        ...(cfs !== undefined ? { captionFontSize: cfs } : {}),
        ...(ccol !== undefined ? { captionColor: ccol } : {}),
      };
    }),
    lobbyHistoryPaintings: (
      settings.lobbyHistoryPaintings ||
      DEFAULT_MUSEUM_SETTINGS.lobbyHistoryPaintings ||
      []
    )
      .slice(0, 16)
      .map((p) => {
        const tfs = sanitizeFontSize(p.titleFontSize);
        const tcol = sanitizeColorHex(p.titleColor);
        const mfs = sanitizeFontSize(p.metaFontSize);
        const mcol = sanitizeColorHex(p.metaColor);
        const cfs = sanitizeFontSize(p.captionFontSize);
        const ccol = sanitizeColorHex(p.captionColor);
        return {
          title: sanitizeString(p.title.trim(), 140, 'Tư liệu Lịch sử Truyền hình'),
          caption: sanitizeString(p.caption.trim(), 1000),
          imageUrl: sanitizeString(p.imageUrl.trim(), 1000),
          driveFileId: sanitizeString(p.driveFileId.trim(), 128),
          artist: sanitizeString((p.artist || '').trim(), 120),
          year: sanitizeString((p.year || '').trim(), 40),
          ...(tfs !== undefined ? { titleFontSize: tfs } : {}),
          ...(tcol !== undefined ? { titleColor: tcol } : {}),
          ...(mfs !== undefined ? { metaFontSize: mfs } : {}),
          ...(mcol !== undefined ? { metaColor: mcol } : {}),
          ...(cfs !== undefined ? { captionFontSize: cfs } : {}),
          ...(ccol !== undefined ? { captionColor: ccol } : {}),
        };
      }),
    lobbyVitrineExhibitIds: sanitizeLobbyVitrineIds(settings.lobbyVitrineExhibitIds),
    textStyles: (() => {
      const nextStyles = sanitizeTextStyleMap(settings.textStyles, 33) as Record<string, unknown>;
      if (
        settings.maintenancePasscodeSalt &&
        settings.maintenancePasscodeHash &&
        /^[0-9a-f]{32}$/i.test(settings.maintenancePasscodeSalt) &&
        /^[0-9a-f]{64}$/i.test(settings.maintenancePasscodeHash)
      ) {
        nextStyles._maintAuth = {
          salt: settings.maintenancePasscodeSalt.toLowerCase(),
          hash: settings.maintenancePasscodeHash.toLowerCase(),
        };
      }
      nextStyles._vitrineLighting = {
        preset: sanitizeVitrineLightingPreset(settings.vitrineLightingPreset, 'vitrine-pinspot'),
        spotIntensity: clampLightingNumber(settings.vitrineSpotIntensity, 0.1, 1.8, 0.55),
        modelReflection: clampLightingNumber(settings.vitrineModelReflection, 0.04, 0.8, 0.18),
        innerFill: clampLightingNumber(settings.vitrineInnerFill, 0, 0.8, 0.14),
        glassOpacity: clampLightingNumber(settings.vitrineGlassOpacity, 0.02, 0.24, 0.08),
        warmth: sanitizeLightingWarmth(settings.vitrineWarmth, 'warm-tungsten'),
      };
      nextStyles._exhibitLighting = {
        enabled: Boolean(settings.exhibitLightingCustomEnabled),
        preset: sanitizeLightingPreset(
          settings.exhibitLightingPreset,
          settings.lightingPreset || DEFAULT_MUSEUM_SETTINGS.lightingPreset
        ),
        exposure: clampLightingNumber(
          settings.exhibitLightingExposure,
          0.45,
          1.35,
          clampLightingNumber(
            settings.lightingExposure,
            0.45,
            1.35,
            DEFAULT_MUSEUM_SETTINGS.lightingExposure
          )
        ),
        keyIntensity: clampLightingNumber(
          settings.exhibitLightingKeyIntensity,
          0.2,
          2.2,
          clampLightingNumber(
            settings.lightingKeyIntensity,
            0.2,
            2.2,
            DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
          )
        ),
        ambientIntensity: clampLightingNumber(
          settings.exhibitLightingAmbientIntensity,
          0.05,
          1.1,
          clampLightingNumber(
            settings.lightingAmbientIntensity,
            0.05,
            1.1,
            DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
          )
        ),
        warmth: sanitizeLightingWarmth(
          settings.exhibitLightingWarmth,
          settings.lightingWarmth || DEFAULT_MUSEUM_SETTINGS.lightingWarmth
        ),
        autoRotate: settings.exhibitDefaultAutoRotate !== false,
      };
      nextStyles._tetConfig = {
        flower: settings.tetFlowerType === 'dao' ? 'dao' : 'mai',
      };
      nextStyles._lobbyDisplay = {
        tvVisible: settings.lobbyTvVisible !== false,
        marqueeEnabled: settings.lobbyLedMarqueeEnabled !== false,
        marqueeText: sanitizeString(
          settings.lobbyLedMarqueeText,
          300,
          DEFAULT_MUSEUM_SETTINGS.lobbyLedMarqueeText ||
            'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH'
        ),
        marqueeFontFamily: sanitizeLedMarqueeFontFamily(settings.lobbyLedMarqueeFontFamily),
        marqueeFontSize: clampLedMarqueeFontSize(settings.lobbyLedMarqueeFontSize),
      };
      return nextStyles;
    })(),
    updatedBy: auth.currentUser?.uid || uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'settings', 'museum'), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SETTINGS_DOC_PATH);
  }
}

export async function saveLightingSettings(
  settings: Partial<MuseumSettings>,
  uid: string
): Promise<void> {
  const sanitized = sanitizeLightingFields(settings as Record<string, unknown>);
  const payload = {
    ...sanitized,
    updatedBy: auth.currentUser?.uid || uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'settings', 'lighting'), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, LIGHTING_DOC_PATH);
  }
}

export async function saveExhibitLightingSettings(
  settings: Partial<MuseumSettings>,
  uid: string
): Promise<void> {
  const fallbackPreset = sanitizeLightingPreset(
    settings.lightingPreset,
    DEFAULT_MUSEUM_SETTINGS.lightingPreset
  );
  const payload = {
    enabled: Boolean(settings.exhibitLightingCustomEnabled),
    preset: sanitizeLightingPreset(settings.exhibitLightingPreset, fallbackPreset),
    exposure: clampLightingNumber(
      settings.exhibitLightingExposure,
      0.45,
      1.35,
      clampLightingNumber(
        settings.lightingExposure,
        0.45,
        1.35,
        DEFAULT_MUSEUM_SETTINGS.lightingExposure
      )
    ),
    keyIntensity: clampLightingNumber(
      settings.exhibitLightingKeyIntensity,
      0.2,
      2.2,
      clampLightingNumber(
        settings.lightingKeyIntensity,
        0.2,
        2.2,
        DEFAULT_MUSEUM_SETTINGS.lightingKeyIntensity
      )
    ),
    ambientIntensity: clampLightingNumber(
      settings.exhibitLightingAmbientIntensity,
      0.05,
      1.1,
      clampLightingNumber(
        settings.lightingAmbientIntensity,
        0.05,
        1.1,
        DEFAULT_MUSEUM_SETTINGS.lightingAmbientIntensity
      )
    ),
    warmth: sanitizeLightingWarmth(
      settings.exhibitLightingWarmth,
      sanitizeLightingWarmth(settings.lightingWarmth, DEFAULT_MUSEUM_SETTINGS.lightingWarmth)
    ),
    autoRotate: settings.exhibitDefaultAutoRotate !== false,
  };

  try {
    await updateDoc(doc(db, 'settings', 'museum'), {
      'textStyles._exhibitLighting': payload,
      updatedBy: auth.currentUser?.uid || uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, SETTINGS_DOC_PATH);
  }
}

export async function applySharedLightingToAllExhibits(
  exhibitIds: string[]
): Promise<{ updated: number; failed: number }> {
  let updated = 0;
  let failed = 0;
  for (const rawId of exhibitIds) {
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
    if (!safeId) continue;
    try {
      await updateDoc(doc(db, EXHIBITS_COLLECTION, safeId), {
        lightingPreset: 'inherit',
        updatedAt: serverTimestamp(),
      });
      updated++;
    } catch {
      failed++;
    }
  }
  return { updated, failed };
}

export async function applySharedAutoRotateToAllExhibits(
  exhibits: MuseumExhibit[],
  defaultAutoRotate: boolean
): Promise<{ updated: number; failed: number }> {
  let updated = 0;
  let failed = 0;
  for (const ex of exhibits) {
    const safeId = ex.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
    if (!safeId) continue;
    const nextFields = setExhibitAutoRotateMode(ex.customFields || [], 'inherit').slice(0, 15).map((cf) => {
      const fs = sanitizeFontSize(cf.fontSize);
      const col = sanitizeColorHex(cf.color);
      return {
        key: sanitizeString(cf.key, 64),
        label: sanitizeString(cf.label, 100),
        value: sanitizeString(cf.value, 300),
        ...(fs !== undefined ? { fontSize: fs } : {}),
        ...(col !== undefined ? { color: col } : {}),
      };
    });
    try {
      await updateDoc(doc(db, EXHIBITS_COLLECTION, safeId), {
        autoRotateOnOpen: Boolean(defaultAutoRotate),
        customFields: nextFields,
        updatedAt: serverTimestamp(),
      });
      updated++;
    } catch {
      failed++;
    }
  }
  return { updated, failed };
}

export async function saveMaintenancePasscodeToCloud(
  salt: string,
  hash: string,
  uid: string
): Promise<void> {
  const cleanSalt = salt.trim().toLowerCase();
  const cleanHash = hash.trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(cleanSalt) || !/^[0-9a-f]{64}$/.test(cleanHash)) {
    throw new Error('Dữ liệu mã hóa mật khẩu bảo trì không hợp lệ.');
  }
  try {
    await updateDoc(doc(db, 'settings', 'museum'), {
      'textStyles._maintAuth': {
        salt: cleanSalt,
        hash: cleanHash,
      },
      updatedBy: auth.currentUser?.uid || uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, SETTINGS_DOC_PATH);
  }
}

export async function saveExhibit(
  exhibit: MuseumExhibit,
  uid: string,
  isNew: boolean
): Promise<void> {
  const safeId = exhibit.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `${EXHIBITS_COLLECTION}/${safeId}`;

  const basePayload = {
    title: sanitizeString(exhibit.title.trim(), 140, 'Thiết bị HTV'),
    accessionCode: sanitizeString(exhibit.accessionCode.trim(), 48, 'HTV-001'),
    category: sanitizeString(exhibit.category.trim(), 64, 'Truyền hình'),
    era: sanitizeString(exhibit.era.trim(), 64, 'Thập niên 1970'),
    manufacturer: sanitizeString(exhibit.manufacturer.trim(), 120, ''),
    description: sanitizeString(exhibit.description.trim(), 4000, ''),
    thumbnailUrl: sanitizeString(exhibit.thumbnailUrl.trim(), 1000, ''),
    thumbnailDriveId: sanitizeString(exhibit.thumbnailDriveId.trim(), 128, ''),
    glbUrl: sanitizeString(exhibit.glbUrl.trim(), 1000, ''),
    glbDriveId: sanitizeString(exhibit.glbDriveId.trim(), 128, ''),
    glbFileName: sanitizeString(exhibit.glbFileName.trim(), 255, ''),
    glbFileSize: Math.max(0, Number(exhibit.glbFileSize) || 0),
    proceduralModelKey: exhibit.proceduralModelKey || 'none',
    hasGlassCase: Boolean(exhibit.hasGlassCase),
    hasSpotlights: Boolean(exhibit.hasSpotlights),
    hasVelvetStanchions: Boolean(exhibit.hasVelvetStanchions),
    lightingPreset:
      exhibit.lightingPreset && exhibit.lightingPreset !== 'inherit'
        ? sanitizeLightingPreset(exhibit.lightingPreset, 'antique-spot')
        : 'inherit',
    autoRotateOnOpen: exhibit.autoRotateOnOpen !== false,
    turntableVideoUrl: sanitizeString((exhibit.turntableVideoUrl || '').trim(), 1000, ''),
    turntableDriveId: sanitizeString((exhibit.turntableDriveId || '').trim(), 128, ''),
    turntableFileName: sanitizeString((exhibit.turntableFileName || '').trim(), 255, ''),
    turntableFileSize: Math.max(0, Number(exhibit.turntableFileSize) || 0),
    turntableChromaRemove: Boolean(exhibit.turntableChromaRemove),
    turntableCropMargin:
      typeof exhibit.turntableCropMargin === 'number' && Number.isFinite(exhibit.turntableCropMargin)
        ? Math.min(0.25, Math.max(0, Math.round(exhibit.turntableCropMargin * 100) / 100))
        : 0,
    modelScale:
      typeof exhibit.modelScale === 'number' && Number.isFinite(exhibit.modelScale)
        ? Math.min(2.5, Math.max(0.3, Math.round(exhibit.modelScale * 100) / 100))
        : 1,
    paintings: exhibit.paintings.slice(0, 8).map((p) => {
      const tfs = sanitizeFontSize(p.titleFontSize);
      const tcol = sanitizeColorHex(p.titleColor);
      return {
        title: sanitizeString(p.title, 140),
        caption: sanitizeString(p.caption, 400),
        imageUrl: sanitizeString(p.imageUrl, 1000),
        driveFileId: sanitizeString(p.driveFileId, 128),
        ...(tfs !== undefined ? { titleFontSize: tfs } : {}),
        ...(tcol !== undefined ? { titleColor: tcol } : {}),
      };
    }),
    customFields: exhibit.customFields.slice(0, 15).map((cf) => {
      const fs = sanitizeFontSize(cf.fontSize);
      const col = sanitizeColorHex(cf.color);
      return {
        key: sanitizeString(cf.key, 64),
        label: sanitizeString(cf.label, 100),
        value: sanitizeString(cf.value, 300),
        ...(fs !== undefined ? { fontSize: fs } : {}),
        ...(col !== undefined ? { color: col } : {}),
      };
    }),
    textStyles: sanitizeTextStyleMap(exhibit.textStyles, 20),
    featured: Boolean(exhibit.featured),
    lobbyVitrineSlot:
      exhibit.lobbyVitrineSlot === 1 ||
      exhibit.lobbyVitrineSlot === 2 ||
      exhibit.lobbyVitrineSlot === 3
        ? exhibit.lobbyVitrineSlot
        : 0,
    orderIndex: Number(exhibit.orderIndex) || 0,
    visibility: exhibit.visibility === 'draft' ? 'draft' : 'public',
    updatedAt: serverTimestamp(),
  };

  let actualOp: OperationType = isNew ? OperationType.CREATE : OperationType.UPDATE;
  try {
    const ref = doc(db, EXHIBITS_COLLECTION, safeId);
    if (isNew) {
      await setDoc(ref, {
        ...basePayload,
        ownerUid: auth.currentUser?.uid || uid,
        createdAt: serverTimestamp(),
      });
    } else {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        actualOp = OperationType.CREATE;
        await setDoc(ref, {
          ...basePayload,
          ownerUid: auth.currentUser?.uid || uid,
          createdAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, basePayload, { merge: true });
      }
    }
  } catch (error) {
    handleFirestoreError(error, actualOp, path);
  }
}

export async function deleteExhibitDoc(exhibitId: string): Promise<void> {
  const path = `${EXHIBITS_COLLECTION}/${exhibitId}`;
  try {
    await deleteDoc(doc(db, EXHIBITS_COLLECTION, exhibitId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedDefaultCollectionToCloud(uid: string): Promise<void> {
  await saveMuseumSettings(DEFAULT_MUSEUM_SETTINGS, uid);
  for (const exhibit of DEFAULT_EXHIBITS) {
    await saveExhibit(exhibit, uid, true);
  }
}

const STATS_COLLECTION = 'stats';

export function getVietnamDateKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(parts)) {
      return `day_${parts}`;
    }
  } catch {
    // Fallback below
  }
  const iso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  return `day_${iso}`;
}

export async function recordVisitEvent(
  eventType: 'visit' | 'paintings' | 'exhibits' | 'guestbook' | 'viewer360'
): Promise<void> {
  const sessionKey = `htv_museum_stat_${eventType}`;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(sessionKey) === '1') return;
      sessionStorage.setItem(sessionKey, '1');
    }
  } catch {
    // Continue even if sessionStorage is restricted in private mode
  }

  const delta = {
    totalVisits: increment(eventType === 'visit' ? 1 : 0),
    lobbyVisits: increment(eventType === 'visit' ? 1 : 0),
    paintingsVisits: increment(eventType === 'paintings' ? 1 : 0),
    exhibitsVisits: increment(eventType === 'exhibits' ? 1 : 0),
    guestbookVisits: increment(eventType === 'guestbook' ? 1 : 0),
    viewer360Opens: increment(eventType === 'viewer360' ? 1 : 0),
    updatedAt: serverTimestamp(),
  };

  const dayKey = getVietnamDateKey();
  try {
    await Promise.all([
      setDoc(doc(db, STATS_COLLECTION, 'overview'), delta, { merge: true }),
      setDoc(doc(db, STATS_COLLECTION, dayKey), delta, { merge: true }),
    ]);
  } catch {
    // Never interrupt visitor experience if analytics write fails offline
  }
}

function mapVisitStatDoc(id: string, raw: Record<string, unknown>): MuseumVisitStats {
  return {
    id,
    totalVisits: typeof raw.totalVisits === 'number' ? raw.totalVisits : 0,
    lobbyVisits: typeof raw.lobbyVisits === 'number' ? raw.lobbyVisits : 0,
    paintingsVisits: typeof raw.paintingsVisits === 'number' ? raw.paintingsVisits : 0,
    exhibitsVisits: typeof raw.exhibitsVisits === 'number' ? raw.exhibitsVisits : 0,
    guestbookVisits: typeof raw.guestbookVisits === 'number' ? raw.guestbookVisits : 0,
    viewer360Opens: typeof raw.viewer360Opens === 'number' ? raw.viewer360Opens : 0,
  };
}

export function subscribePublicVisitOverview(
  onData: (overview: MuseumVisitStats) => void
) {
  const ref = doc(db, STATS_COLLECTION, 'overview');
  return onSnapshot(
    ref,
    (snapshot) => {
      if (!snapshot.exists()) {
        onData({
          id: 'overview',
          totalVisits: 0,
          lobbyVisits: 0,
          paintingsVisits: 0,
          exhibitsVisits: 0,
          guestbookVisits: 0,
          viewer360Opens: 0,
        });
        return;
      }
      onData(mapVisitStatDoc(snapshot.id, snapshot.data()));
    },
    (error) => {
      console.warn('Public overview stats read warning:', error.message);
    }
  );
}

export function subscribeVisitStats(
  onData: (overview: MuseumVisitStats, daily: MuseumVisitStats[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(collection(db, STATS_COLLECTION), orderBy('updatedAt', 'desc'), limit(20));
  return onSnapshot(
    q,
    (snapshot) => {
      let overview: MuseumVisitStats = {
        id: 'overview',
        totalVisits: 0,
        lobbyVisits: 0,
        paintingsVisits: 0,
        exhibitsVisits: 0,
        guestbookVisits: 0,
        viewer360Opens: 0,
      };
      const daily: MuseumVisitStats[] = [];

      for (const docSnap of snapshot.docs) {
        const mapped = mapVisitStatDoc(docSnap.id, docSnap.data());
        if (docSnap.id === 'overview') {
          overview = mapped;
        } else if (docSnap.id.startsWith('day_')) {
          daily.push(mapped);
        }
      }

      daily.sort((a, b) => b.id.localeCompare(a.id));
      onData(overview, daily.slice(0, 14));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, STATS_COLLECTION);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function resetAllVisitStats(): Promise<void> {
  try {
    await setDoc(
      doc(db, STATS_COLLECTION, 'overview'),
      {
        totalVisits: 0,
        lobbyVisits: 0,
        paintingsVisits: 0,
        exhibitsVisits: 0,
        guestbookVisits: 0,
        viewer360Opens: 0,
        updatedAt: serverTimestamp(),
      },
      { merge: false }
    );

    const snap = await getDocs(query(collection(db, STATS_COLLECTION), limit(100)));
    const dailyDeletes = snap.docs
      .filter((d) => d.id.startsWith('day_'))
      .map((d) => deleteDoc(doc(db, STATS_COLLECTION, d.id)));
    if (dailyDeletes.length > 0) {
      await Promise.all(dailyDeletes);
    }

    try {
      if (typeof sessionStorage !== 'undefined') {
        for (const key of [
          'htv_museum_stat_visit',
          'htv_museum_stat_paintings',
          'htv_museum_stat_exhibits',
          'htv_museum_stat_guestbook',
          'htv_museum_stat_viewer360',
        ]) {
          sessionStorage.removeItem(key);
        }
      }
    } catch {
      // ignore storage errors
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, STATS_COLLECTION);
  }
}

function mapGuestbookDoc(id: string, raw: Record<string, unknown>): VisitorGuestbookEntry {
  const ts = raw.createdAt as { toMillis?: () => number } | undefined;
  const createdAtMs =
    ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now();
  return {
    id,
    visitorName: sanitizeString(raw.visitorName, 60, 'Khách tham quan'),
    message: sanitizeString(raw.message, 400, ''),
    photoDataUrl: sanitizeString(raw.photoDataUrl, 240000, ''),
    createdAtMs,
  };
}

const GUESTBOOK_MIN_TIMESTAMP = Timestamp.fromDate(new Date('2020-01-01T00:00:00Z'));

export function subscribeGuestbookEntries(
  onData: (entries: VisitorGuestbookEntry[]) => void,
  onError?: (err: Error) => void
) {
  const q = query(
    collection(db, GUESTBOOK_COLLECTION),
    where('createdAt', '>', GUESTBOOK_MIN_TIMESTAMP),
    orderBy('createdAt', 'desc'),
    limit(36)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: VisitorGuestbookEntry[] = snapshot.docs
        .map((d) => mapGuestbookDoc(d.id, d.data({ serverTimestamps: 'estimate' })))
        .filter((e) => e.photoDataUrl.startsWith('data:image/'));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, GUESTBOOK_COLLECTION);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createGuestbookEntry(input: {
  visitorName: string;
  message: string;
  photoDataUrl: string;
}): Promise<string> {
  const visitorName = sanitizeString(input.visitorName.trim(), 60);
  const message = sanitizeString(input.message.trim(), 400);
  const photoDataUrl = sanitizeString(input.photoDataUrl.trim(), 240000);

  if (!visitorName) {
    throw new Error('Vui lòng nhập tên của bạn.');
  }
  if (!message) {
    throw new Error('Vui lòng nhập lời nhắn gửi bảo tàng.');
  }
  if (!/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(photoDataUrl)) {
    throw new Error('Ảnh chụp chưa đúng định dạng hợp lệ.');
  }
  if (photoDataUrl.length < 100 || photoDataUrl.length > 240000) {
    throw new Error('Dung lượng ảnh vượt quá mức cho phép. Vui lòng chụp lại.');
  }

  const entryId = `gb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `${GUESTBOOK_COLLECTION}/${entryId}`;
  try {
    await setDoc(doc(db, GUESTBOOK_COLLECTION, entryId), {
      visitorName,
      message,
      photoDataUrl,
      createdAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteGuestbookEntry(entryId: string): Promise<void> {
  const safeId = entryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `${GUESTBOOK_COLLECTION}/${safeId}`;
  try {
    await deleteDoc(doc(db, GUESTBOOK_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

