export interface CustomFieldDef {
  key: string;
  label: string;
}

export interface CustomFieldValue {
  key: string;
  label: string;
  value: string;
}

export interface GalleryPainting {
  title: string;
  caption: string;
  imageUrl: string;
  driveFileId: string;
}

export type ProceduralModelKey = 'camera' | 'microphone' | 'recorder' | 'none';
export type MuseumThemeMode = 'classical-dark' | 'archival-ivory';

export interface MuseumSettings {
  siteTitle: string;
  siteSubtitle: string;
  logoUrl: string;
  logoDriveId: string;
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
  bgMusicUrl: string;
  bgMusicTitle: string;
  bgMusicDriveId: string;
  driveFolderId: string;
  customFieldDefs: CustomFieldDef[];
  defaultPaintings: GalleryPainting[];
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
  paintings: GalleryPainting[];
  customFields: CustomFieldValue[];
  featured: boolean;
  orderIndex: number;
  visibility: 'public' | 'draft';
  ownerUid: string;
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
