export interface TextStyleConfig {
  fontSize?: number;
  color?: string;
}

export type TextStyleMap = Record<string, TextStyleConfig>;

export interface CustomFieldDef {
  key: string;
  label: string;
  fontSize?: number;
  color?: string;
}

export interface CustomFieldValue {
  key: string;
  label: string;
  value: string;
  fontSize?: number;
  color?: string;
}

export interface GalleryPainting {
  title: string;
  caption: string;
  imageUrl: string;
  driveFileId: string;
  artist?: string;
  year?: string;
  titleFontSize?: number;
  titleColor?: string;
  metaFontSize?: number;
  metaColor?: string;
  captionFontSize?: number;
  captionColor?: string;
}

export type ProceduralModelKey = 'camera' | 'microphone' | 'recorder' | 'none';
export type MuseumThemeMode = 'classical-dark' | 'archival-ivory';
export type SeasonalTheme = 'none' | 'noel' | 'tet';
export type TetFlowerType = 'mai' | 'dao';
export type LedMarqueeFontFamily =
  | 'sans'
  | 'serif'
  | 'mono'
  | 'oswald'
  | 'arial-black'
  | 'times';
export type ExhibitLightingPreset =
  | 'antique-spot'
  | 'warm-heritage'
  | 'chiaroscuro'
  | 'soft-museum'
  | 'studio-restoration';
export type VitrineLightingPreset =
  | 'vitrine-pinspot'
  | 'vitrine-dramatic'
  | 'vitrine-warm-halo'
  | 'vitrine-anti-glare'
  | 'vitrine-inspection';
export type LightingWarmth = 'candle-amber' | 'warm-tungsten' | 'neutral-gallery';

export interface MuseumSettings {
  siteTitle: string;
  siteSubtitle: string;
  logoUrl: string;
  logoDriveId: string;
  lobbyPlaqueTitle: string;
  lobbyPlaqueSubtitle: string;
  leftHallTitle: string;
  rightHallTitle: string;
  guestbookHallTitle?: string;
  guestbookInviteText?: string;
  heroTitle: string;
  heroDescription: string;
  heroImageUrl: string;
  heritageEyebrow: string;
  heritageTitle: string;
  heritageDescription: string;
  footerText: string;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  themeMode: MuseumThemeMode;
  seasonalTheme: SeasonalTheme;
  tetFlowerType?: TetFlowerType;
  noelGreeting: string;
  tetGreeting: string;
  tetCoupletLeft: string;
  tetCoupletRight: string;
  bgMusicUrl: string;
  bgMusicTitle: string;
  bgMusicDriveId: string;
  introVideoEnabled?: boolean;
  introVideoUrl?: string;
  introVideoDriveId?: string;
  introVideoTitle?: string;
  lobbyTvVideoUrl: string;
  lobbyTvVideoDriveId: string;
  lobbyTvVideoTitle: string;
  lobbyTvIdleMessage: string;
  lobbyTvVisible?: boolean;
  lobbyLedMarqueeEnabled?: boolean;
  lobbyLedMarqueeText?: string;
  lobbyLedMarqueeFontFamily?: LedMarqueeFontFamily;
  lobbyLedMarqueeFontSize?: number;
  lightingPreset: ExhibitLightingPreset;
  lightingExposure: number;
  lightingKeyIntensity: number;
  lightingAmbientIntensity: number;
  lightingWarmth: LightingWarmth;
  exhibitLightingCustomEnabled?: boolean;
  exhibitLightingPreset?: ExhibitLightingPreset;
  exhibitLightingExposure?: number;
  exhibitLightingKeyIntensity?: number;
  exhibitLightingAmbientIntensity?: number;
  exhibitLightingWarmth?: LightingWarmth;
  exhibitDefaultAutoRotate?: boolean;
  vitrineLightingPreset?: VitrineLightingPreset;
  vitrineSpotIntensity?: number;
  vitrineModelReflection?: number;
  vitrineInnerFill?: number;
  vitrineGlassOpacity?: number;
  vitrineWarmth?: LightingWarmth;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  maintenancePasscodeSalt?: string;
  maintenancePasscodeHash?: string;
  driveFolderId: string;
  customFieldDefs: CustomFieldDef[];
  defaultPaintings: GalleryPainting[];
  artGalleryPaintings: GalleryPainting[];
  lobbyHistoryPaintings?: GalleryPainting[];
  lobbyVitrineExhibitIds?: string[];
  textStyles?: TextStyleMap;
}

export interface MuseumExhibit {
  id: string;
  title: string;
  accessionCode: string;
  category: string;
  era: string;
  manufacturer: string;
  description: string;
  thumbnailUrl: string;
  thumbnailDriveId: string;
  glbUrl: string;
  glbDriveId: string;
  glbFileName: string;
  glbFileSize: number;
  proceduralModelKey: ProceduralModelKey;
  hasGlassCase: boolean;
  hasSpotlights: boolean;
  hasVelvetStanchions: boolean;
  lightingPreset?: ExhibitLightingPreset | 'inherit';
  autoRotateOnOpen?: boolean;
  turntableVideoUrl?: string;
  turntableDriveId?: string;
  turntableFileName?: string;
  turntableFileSize?: number;
  turntableChromaRemove?: boolean;
  turntableCropMargin?: number;
  modelScale?: number;
  paintings: GalleryPainting[];
  customFields: CustomFieldValue[];
  featured: boolean;
  lobbyVitrineSlot?: 0 | 1 | 2 | 3;
  orderIndex: number;
  visibility: 'public' | 'draft';
  ownerUid: string;
  textStyles?: TextStyleMap;
}

export interface DriveQuotaInfo {
  limit: number;
  usage: number;
  usageInDrive: number;
  remaining: number;
  isUnlimited: boolean;
  userEmail?: string;
  userName?: string;
}

export interface DriveAssetFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  createdTime: string;
  webViewLink?: string;
}

export interface MuseumVisitStats {
  id: string;
  totalVisits: number;
  lobbyVisits: number;
  paintingsVisits: number;
  exhibitsVisits: number;
  guestbookVisits?: number;
  viewer360Opens: number;
}

export interface VisitorGuestbookEntry {
  id: string;
  visitorName: string;
  message: string;
  photoDataUrl: string;
  createdAtMs: number;
}
