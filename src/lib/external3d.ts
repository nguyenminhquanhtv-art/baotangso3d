import { CustomFieldValue, MuseumExhibit } from '../types/museum';

export const EXTERNAL_3D_FIELD_KEY = '_external_3d_url';
export const EXTERNAL_3D_FIELD_LABEL = 'External 3D Link';
export const TURNTABLE_POS_FIELD_KEY = '_turntable_pos';
export const TURNTABLE_POS_FIELD_LABEL = 'Turntable Offset';

export function isHiddenInternalCustomField(key: string): boolean {
  return key === EXTERNAL_3D_FIELD_KEY || key === TURNTABLE_POS_FIELD_KEY;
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
  const withoutExt = (fields || []).filter((cf) => cf.key !== EXTERNAL_3D_FIELD_KEY);
  if (!cleaned) return withoutExt;
  // Reserve room within Firestore customFields list cap (max 15 items)
  const trimmedFields = withoutExt.slice(0, 14);
  return [
    ...trimmedFields,
    {
      key: EXTERNAL_3D_FIELD_KEY,
      label: EXTERNAL_3D_FIELD_LABEL,
      value: cleaned,
    },
  ];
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
  const withoutPos = (fields || []).filter((cf) => cf.key !== TURNTABLE_POS_FIELD_KEY);
  if (x === 0 && y === 0) return withoutPos;
  const trimmedFields = withoutPos.slice(0, 14);
  return [
    ...trimmedFields,
    {
      key: TURNTABLE_POS_FIELD_KEY,
      label: TURNTABLE_POS_FIELD_LABEL,
      value: `${x},${y}`,
    },
  ];
}
