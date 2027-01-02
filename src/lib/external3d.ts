import { CustomFieldValue, MuseumExhibit } from '../types/museum';

export const EXTERNAL_3D_FIELD_KEY = '_external_3d_url';
export const EXTERNAL_3D_FIELD_LABEL = 'External 3D Link';
export const TURNTABLE_POS_FIELD_KEY = '_turntable_pos';
export const TURNTABLE_POS_FIELD_LABEL = 'Turntable Offset';
export const VINTAGE_WEAR_FIELD_KEY = '_vintage_wear';
export const VINTAGE_WEAR_FIELD_LABEL = 'Vintage Wear';
export const SCRATCH_LEVEL_FIELD_KEY = '_scratch_level';
export const SCRATCH_LEVEL_FIELD_LABEL = 'Scratch Level';
export const VITRINE_SCALE_FIELD_KEY = '_vitrine_scale';
export const VITRINE_SCALE_FIELD_LABEL = 'Vitrine Scale';
export const AUTO_ROTATE_MODE_FIELD_KEY = '_auto_rotate_mode';
export const AUTO_ROTATE_MODE_FIELD_LABEL = 'Auto Rotate Mode';
export const FRONT_YAW_FIELD_KEY = '_front_yaw_deg';
export const FRONT_YAW_FIELD_LABEL = 'Front Yaw Degrees';

const MAX_CUSTOM_FIELDS = 15;

export function isHiddenInternalCustomField(key: string): boolean {
  return (
    key === EXTERNAL_3D_FIELD_KEY ||
    key === TURNTABLE_POS_FIELD_KEY ||
    key === VINTAGE_WEAR_FIELD_KEY ||
    key === SCRATCH_LEVEL_FIELD_KEY ||
    key === VITRINE_SCALE_FIELD_KEY ||
    key === AUTO_ROTATE_MODE_FIELD_KEY ||
    key === FRONT_YAW_FIELD_KEY
  );
}

function upsertInternalCustomField(
  fields: CustomFieldValue[],
  key: string,
  label: string,
  value: string
): CustomFieldValue[] {
  const list = fields || [];
  const userFields = list.filter((cf) => !isHiddenInternalCustomField(cf.key));
  const otherInternal = list.filter(
    (cf) => isHiddenInternalCustomField(cf.key) && cf.key !== key
  );
  if (!value) {
    return [...userFields, ...otherInternal].slice(0, MAX_CUSTOM_FIELDS);
  }
  const internalSlotCount = otherInternal.length + 1;
  const maxUserFields = Math.max(0, MAX_CUSTOM_FIELDS - internalSlotCount);
  return [
    ...userFields.slice(0, maxUserFields),
    ...otherInternal,
    { key, label, value },
  ];
}

export type External3dInfo =
  | {
      kind: 'sketchfab';
      openUrl: string;
      embedUrl: string;
      label: string;
    }
  | {
      kind: 'tripo';
      openUrl: string;
      label: string;
    }
  | {
      kind: 'external';
      openUrl: string;
      label: string;
    };

export function normalizeExternal3dUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Strip Tripo3D tracking/invite query noise so the URL stays short & clean
    if (parsed.hostname.includes('tripo3d.ai')) {
      return `${parsed.origin}${parsed.pathname}`.slice(0, 300);
    }
    return parsed.toString().slice(0, 300);
  } catch {
    return '';
  }
}

export function classifyExternal3dUrl(raw: string): External3dInfo | null {
  const normalized = normalizeExternal3dUrl(raw);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();

    if (host.includes('sketchfab.com')) {
      const embedMatch = parsed.pathname.match(/\/models\/([a-f0-9]{16,40})\/embed/i);
      const slugMatch = parsed.pathname.match(/\/3d-models\/(?:[^/]*-)?([a-f0-9]{16,40})\/?$/i);
      const directModelMatch = parsed.pathname.match(/\/models\/([a-f0-9]{16,40})\/?$/i);
      const modelId = embedMatch?.[1] || slugMatch?.[1] || directModelMatch?.[1];
      if (modelId) {
        return {
          kind: 'sketchfab',
          openUrl: `https://sketchfab.com/3d-models/${modelId}`,
          embedUrl: `https://sketchfab.com/models/${modelId}/embed?autostart=1&ui_infos=0&ui_watermark=0&ui_watermark_link=0&ui_annotations=0&ui_help=0&ui_settings=0&ui_ar=0&ui_vr=0`,
          label: 'Sketchfab 3D',
        };
      }
    }

    if (host.includes('tripo3d.ai')) {
      return {
        kind: 'tripo',
        openUrl: normalized,
        label: 'Tripo3D Studio',
      };
    }

    return {
      kind: 'external',
      openUrl: normalized,
      label: 'Liên kết 3D',
    };
  } catch {
    return null;
  }
}

export function getExhibitExternal3dUrl(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): string {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === EXTERNAL_3D_FIELD_KEY
  );
  return found?.value ? normalizeExternal3dUrl(found.value) : '';
}

export function setExhibitExternal3dUrl(
  fields: CustomFieldValue[],
  rawUrl: string
): CustomFieldValue[] {
  const cleaned = normalizeExternal3dUrl(rawUrl);
  return upsertInternalCustomField(
    fields,
    EXTERNAL_3D_FIELD_KEY,
    EXTERNAL_3D_FIELD_LABEL,
    cleaned
  );
}

export function clampTurntableOffset(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-0.35, Math.min(0.35, Math.round(n * 100) / 100));
}

export function getExhibitTurntableOffset(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): { x: number; y: number } {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === TURNTABLE_POS_FIELD_KEY
  );
  if (!found?.value) return { x: 0, y: 0 };
  const parts = found.value.split(',');
  return {
    x: clampTurntableOffset(parts[0]),
    y: clampTurntableOffset(parts[1]),
  };
}

export function setExhibitTurntableOffset(
  fields: CustomFieldValue[],
  rawX: number,
  rawY: number
): CustomFieldValue[] {
  const x = clampTurntableOffset(rawX);
  const y = clampTurntableOffset(rawY);
  const encoded = x === 0 && y === 0 ? '' : `${x},${y}`;
  return upsertInternalCustomField(
    fields,
    TURNTABLE_POS_FIELD_KEY,
    TURNTABLE_POS_FIELD_LABEL,
    encoded
  );
}

export function clampVintageWear(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function getExhibitVintageWear(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): number {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === VINTAGE_WEAR_FIELD_KEY
  );
  if (!found?.value) return 0;
  return clampVintageWear(found.value);
}

export function setExhibitVintageWear(
  fields: CustomFieldValue[],
  rawPercent: number
): CustomFieldValue[] {
  const pct = clampVintageWear(rawPercent);
  return upsertInternalCustomField(
    fields,
    VINTAGE_WEAR_FIELD_KEY,
    VINTAGE_WEAR_FIELD_LABEL,
    pct > 0 ? String(pct) : ''
  );
}

export function clampScratchLevel(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function getExhibitScratchLevel(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): number {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === SCRATCH_LEVEL_FIELD_KEY
  );
  if (!found?.value) return 0;
  return clampScratchLevel(found.value);
}

export function setExhibitScratchLevel(
  fields: CustomFieldValue[],
  rawPercent: number
): CustomFieldValue[] {
  const pct = clampScratchLevel(rawPercent);
  return upsertInternalCustomField(
    fields,
    SCRATCH_LEVEL_FIELD_KEY,
    SCRATCH_LEVEL_FIELD_LABEL,
    pct > 0 ? String(pct) : ''
  );
}

export function clampVitrineScale(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.3, Math.min(2.5, Math.round(n * 100) / 100));
}

export function getExhibitVitrineScale(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): number | null {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === VITRINE_SCALE_FIELD_KEY
  );
  if (!found?.value) return null;
  const n = Number(found.value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return clampVitrineScale(n);
}

export function setExhibitVitrineScale(
  fields: CustomFieldValue[],
  rawScale: number | null
): CustomFieldValue[] {
  if (rawScale === null || !Number.isFinite(rawScale)) {
    return upsertInternalCustomField(
      fields,
      VITRINE_SCALE_FIELD_KEY,
      VITRINE_SCALE_FIELD_LABEL,
      ''
    );
  }
  const scale = clampVitrineScale(rawScale);
  return upsertInternalCustomField(
    fields,
    VITRINE_SCALE_FIELD_KEY,
    VITRINE_SCALE_FIELD_LABEL,
    String(scale)
  );
}

export type ExhibitAutoRotateMode = 'inherit' | 'auto' | 'static';

export function getExhibitAutoRotateMode(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): ExhibitAutoRotateMode {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === AUTO_ROTATE_MODE_FIELD_KEY
  );
  if (found?.value === 'auto') return 'auto';
  if (found?.value === 'static') return 'static';
  return 'inherit';
}

export function setExhibitAutoRotateMode(
  fields: CustomFieldValue[],
  mode: ExhibitAutoRotateMode
): CustomFieldValue[] {
  return upsertInternalCustomField(
    fields,
    AUTO_ROTATE_MODE_FIELD_KEY,
    AUTO_ROTATE_MODE_FIELD_LABEL,
    mode === 'inherit' ? '' : mode
  );
}

export function resolveExhibitAutoRotate(
  exhibit: Pick<MuseumExhibit, 'customFields'>,
  globalDefaultAutoRotate = true
): boolean {
  const mode = getExhibitAutoRotateMode(exhibit);
  if (mode === 'auto') return true;
  if (mode === 'static') return false;
  return Boolean(globalDefaultAutoRotate);
}

export function clampFrontYawDeg(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-180, Math.min(180, Math.round(n)));
}

export function getExhibitFrontYawDeg(
  exhibit: Pick<MuseumExhibit, 'customFields'>
): number {
  const found = (exhibit.customFields || []).find(
    (cf) => cf.key === FRONT_YAW_FIELD_KEY
  );
  if (!found?.value) return 0;
  return clampFrontYawDeg(found.value);
}

export function setExhibitFrontYawDeg(
  fields: CustomFieldValue[],
  rawDeg: number
): CustomFieldValue[] {
  const deg = clampFrontYawDeg(rawDeg);
  return upsertInternalCustomField(
    fields,
    FRONT_YAW_FIELD_KEY,
    FRONT_YAW_FIELD_LABEL,
    deg === 0 ? '' : String(deg)
  );
}
