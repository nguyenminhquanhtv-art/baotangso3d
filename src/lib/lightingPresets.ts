import {
  ExhibitLightingPreset,
  LightingWarmth,
  MuseumSettings,
  VitrineLightingPreset,
} from '../types/museum';

export interface LightingPresetConfig {
  id: ExhibitLightingPreset;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  recommended: {
    exposure: number;
    keyIntensity: number;
    ambientIntensity: number;
    warmth: LightingWarmth;
  };
  envFactor: number;
  hemiFactor: number;
  keyFactor: number;
  spotIntensity: number;
  spotAngle: number;
  spotPenumbra: number;
  rimIntensity: number;
  rimTint: 'warm' | 'cool' | 'amber';
  keyPosition: [number, number, number];
  spotPosition: [number, number, number];
  miniSpotIntensity: number;
  bgHex: number;
}

export const LIGHTING_PRESETS: Record<ExhibitLightingPreset, LightingPresetConfig> = {
  'antique-spot': {
    id: 'antique-spot',
    label: 'Đèn rọi Cổ vật Tập trung',
    shortLabel: 'Đèn rọi Cổ vật',
    badge: 'Khuyên dùng cho đồ cũ',
    description:
      'Chùm đèn rọi hẹp từ trên cao kết hợp ánh sáng môi trường thấp để giảm lóa nhựa, giữ nguyên chất kim loại xỉn, sơn cũ và gỗ lâu năm.',
    recommended: {
      exposure: 0.78,
      keyIntensity: 0.95,
      ambientIntensity: 0.24,
      warmth: 'warm-tungsten',
    },
    envFactor: 0.85,
    hemiFactor: 1.25,
    keyFactor: 0.95,
    spotIntensity: 13.5,
    spotAngle: Math.PI / 6.8,
    spotPenumbra: 0.78,
    rimIntensity: 0.36,
    rimTint: 'amber',
    keyPosition: [4.4, 7.2, 4.0],
    spotPosition: [0.1, 6.2, 1.15],
    miniSpotIntensity: 3.4,
    bgHex: 0x0f0c0a,
  },
  'warm-heritage': {
    id: 'warm-heritage',
    label: 'Vàng ấm Bảo tàng Cổ điển',
    shortLabel: 'Vàng ấm Bảo tàng',
    badge: 'Dịu mắt hoài cổ',
    description:
      'Ánh sáng đèn chùm vàng ấm áp tỏa dịu quanh bệ trưng bày, cân bằng giữa vùng sáng và vùng tối để tôn nét cổ điển của hiện vật.',
    recommended: {
      exposure: 0.86,
      keyIntensity: 1.05,
      ambientIntensity: 0.34,
      warmth: 'candle-amber',
    },
    envFactor: 0.9,
    hemiFactor: 1.4,
    keyFactor: 1.0,
    spotIntensity: 12.0,
    spotAngle: Math.PI / 5.2,
    spotPenumbra: 0.86,
    rimIntensity: 0.42,
    rimTint: 'warm',
    keyPosition: [4.2, 7.0, 4.4],
    spotPosition: [0, 6.3, 1.3],
    miniSpotIntensity: 3.8,
    bgHex: 0x120e0b,
  },
  chiaroscuro: {
    id: 'chiaroscuro',
    label: 'Đánh khối Trầm sâu (Chiaroscuro)',
    shortLabel: 'Trầm sâu Tương phản',
    badge: 'Nghệ thuật sân khấu',
    description:
      'Đánh đèn lệch góc tạo khối sáng tối rõ rệt trên nền tối sâu, triệt tiêu phản chiếu phẳng để làm nổi bật đường nét cơ khí cổ.',
    recommended: {
      exposure: 0.72,
      keyIntensity: 1.2,
      ambientIntensity: 0.14,
      warmth: 'candle-amber',
    },
    envFactor: 0.65,
    hemiFactor: 0.95,
    keyFactor: 1.15,
    spotIntensity: 16.0,
    spotAngle: Math.PI / 7.5,
    spotPenumbra: 0.68,
    rimIntensity: 0.54,
    rimTint: 'amber',
    keyPosition: [5.4, 6.2, 2.2],
    spotPosition: [-0.8, 5.9, 1.4],
    miniSpotIntensity: 2.8,
    bgHex: 0x0b0908,
  },
  'soft-museum': {
    id: 'soft-museum',
    label: 'Tản sáng Dịu không lóa',
    shortLabel: 'Tản sáng Dịu',
    badge: 'Hợp lồng kính & sơn mài',
    description:
      'Phủ sáng mềm nhẹ không tạo đốm gắt, hạn chế bóng phản chiếu trên lồng kính trưng bày và bề mặt vỏ máy bóng.',
    recommended: {
      exposure: 0.82,
      keyIntensity: 0.74,
      ambientIntensity: 0.44,
      warmth: 'warm-tungsten',
    },
    envFactor: 0.82,
    hemiFactor: 1.45,
    keyFactor: 0.78,
    spotIntensity: 8.5,
    spotAngle: Math.PI / 4.2,
    spotPenumbra: 0.95,
    rimIntensity: 0.3,
    rimTint: 'warm',
    keyPosition: [3.6, 8.2, 4.8],
    spotPosition: [0, 6.6, 1.5],
    miniSpotIntensity: 2.6,
    bgHex: 0x13100d,
  },
  'studio-restoration': {
    id: 'studio-restoration',
    label: 'Soi chi tiết Trung tính',
    shortLabel: 'Soi chi tiết',
    badge: 'Kiểm tra kỹ thuật',
    description:
      'Ánh sáng trắng trung tính rõ nét giúp quan sát chữ khắc, tem máy, mặt đồng hồ và các chi tiết phục chế bên trong hiện vật.',
    recommended: {
      exposure: 0.96,
      keyIntensity: 1.32,
      ambientIntensity: 0.54,
      warmth: 'neutral-gallery',
    },
    envFactor: 1.05,
    hemiFactor: 1.55,
    keyFactor: 1.15,
    spotIntensity: 14.5,
    spotAngle: Math.PI / 4.8,
    spotPenumbra: 0.75,
    rimIntensity: 0.55,
    rimTint: 'cool',
    keyPosition: [4.5, 7.5, 4.5],
    spotPosition: [0, 6.4, 1.2],
    miniSpotIntensity: 4.5,
    bgHex: 0x151312,
  },
};

export const LIGHTING_PRESET_ORDER: ExhibitLightingPreset[] = [
  'antique-spot',
  'warm-heritage',
  'chiaroscuro',
  'soft-museum',
  'studio-restoration',
];

export const LIGHTING_WARMTH_OPTIONS: Array<{
  id: LightingWarmth;
  label: string;
  kelvin: string;
  swatch: string;
}> = [
  { id: 'candle-amber', label: 'Vàng nến ấm sâu', kelvin: '2700K', swatch: '#F59E0B' },
  { id: 'warm-tungsten', label: 'Vàng đèn rọi bảo tàng', kelvin: '3200K', swatch: '#FDE68A' },
  { id: 'neutral-gallery', label: 'Trắng trung tính', kelvin: '4800K', swatch: '#F5F5F4' },
];

export function getWarmthPalette(warmth: LightingWarmth) {
  if (warmth === 'candle-amber') {
    return {
      keyColor: 0xffcc88,
      spotColor: 0xffc278,
      hemiSky: 0xd9c2a3,
      hemiGround: 0x24160b,
      rimAmber: 0xffaa55,
      rimWarm: 0xffcb80,
      rimCool: 0xcbd5e1,
      lensEmissive: 0xffbf69,
    };
  }
  if (warmth === 'neutral-gallery') {
    return {
      keyColor: 0xfff6ea,
      spotColor: 0xfff1dc,
      hemiSky: 0xe2e8f0,
      hemiGround: 0x332820,
      rimAmber: 0xfde68a,
      rimWarm: 0xfef3c7,
      rimCool: 0x93c5fd,
      lensEmissive: 0xfff0c8,
    };
  }
  return {
    keyColor: 0xffe2b0,
    spotColor: 0xffdbb0,
    hemiSky: 0xd6cfc6,
    hemiGround: 0x2b1d12,
    rimAmber: 0xffc878,
    rimWarm: 0xffe0ad,
    rimCool: 0xbfdbfe,
    lensEmissive: 0xffd78a,
  };
}

export function sanitizeLightingPreset(
  value: unknown,
  fallback: ExhibitLightingPreset = 'antique-spot'
): ExhibitLightingPreset {
  if (
    value === 'antique-spot' ||
    value === 'warm-heritage' ||
    value === 'chiaroscuro' ||
    value === 'soft-museum' ||
    value === 'studio-restoration'
  ) {
    return value;
  }
  return fallback;
}

export function sanitizeLightingWarmth(
  value: unknown,
  fallback: LightingWarmth = 'warm-tungsten'
): LightingWarmth {
  if (value === 'candle-amber' || value === 'warm-tungsten' || value === 'neutral-gallery') {
    return value;
  }
  return fallback;
}

export function clampLightingNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

export interface ComputedViewerLighting {
  exposure: number;
  environmentIntensity: number;
  hemiIntensity: number;
  hemiSky: number;
  hemiGround: number;
  keyIntensity: number;
  keyColor: number;
  keyPosition: [number, number, number];
  spotIntensity: number;
  spotColor: number;
  spotAngle: number;
  spotPenumbra: number;
  spotPosition: [number, number, number];
  rimIntensity: number;
  rimColor: number;
  miniSpotIntensity: number;
  miniSpotColor: number;
  miniSpotLensEmissive: number;
  bgHex: number;
}

export function resolveExhibitBaseLighting(
  settings?: Pick<
    MuseumSettings,
    | 'lightingPreset'
    | 'lightingExposure'
    | 'lightingKeyIntensity'
    | 'lightingAmbientIntensity'
    | 'lightingWarmth'
    | 'exhibitLightingCustomEnabled'
    | 'exhibitLightingPreset'
    | 'exhibitLightingExposure'
    | 'exhibitLightingKeyIntensity'
    | 'exhibitLightingAmbientIntensity'
    | 'exhibitLightingWarmth'
  >
): Pick<
  MuseumSettings,
  | 'lightingPreset'
  | 'lightingExposure'
  | 'lightingKeyIntensity'
  | 'lightingAmbientIntensity'
  | 'lightingWarmth'
> {
  const hallPreset = sanitizeLightingPreset(settings?.lightingPreset, 'antique-spot');
  const hallDefaults = LIGHTING_PRESETS[hallPreset].recommended;
  const hallExposure = clampLightingNumber(
    settings?.lightingExposure,
    0.45,
    1.35,
    hallDefaults.exposure
  );
  const hallKey = clampLightingNumber(
    settings?.lightingKeyIntensity,
    0.2,
    2.2,
    hallDefaults.keyIntensity
  );
  const hallAmbient = clampLightingNumber(
    settings?.lightingAmbientIntensity,
    0.05,
    1.1,
    hallDefaults.ambientIntensity
  );
  const hallWarmth = sanitizeLightingWarmth(settings?.lightingWarmth, hallDefaults.warmth);

  if (!settings?.exhibitLightingCustomEnabled) {
    return {
      lightingPreset: hallPreset,
      lightingExposure: hallExposure,
      lightingKeyIntensity: hallKey,
      lightingAmbientIntensity: hallAmbient,
      lightingWarmth: hallWarmth,
    };
  }

  const exPreset = sanitizeLightingPreset(settings.exhibitLightingPreset, hallPreset);
  const exDefaults = LIGHTING_PRESETS[exPreset].recommended;
  return {
    lightingPreset: exPreset,
    lightingExposure: clampLightingNumber(
      settings.exhibitLightingExposure,
      0.45,
      1.35,
      exDefaults.exposure
    ),
    lightingKeyIntensity: clampLightingNumber(
      settings.exhibitLightingKeyIntensity,
      0.2,
      2.2,
      exDefaults.keyIntensity
    ),
    lightingAmbientIntensity: clampLightingNumber(
      settings.exhibitLightingAmbientIntensity,
      0.05,
      1.1,
      exDefaults.ambientIntensity
    ),
    lightingWarmth: sanitizeLightingWarmth(settings.exhibitLightingWarmth, exDefaults.warmth),
  };
}

export function computeViewerLighting(
  presetId: ExhibitLightingPreset,
  settings?: Pick<
    MuseumSettings,
    'lightingExposure' | 'lightingKeyIntensity' | 'lightingAmbientIntensity' | 'lightingWarmth'
  >,
  usePresetRecommended = false
): ComputedViewerLighting {
  const preset = LIGHTING_PRESETS[presetId] || LIGHTING_PRESETS['antique-spot'];
  const exposure = usePresetRecommended
    ? preset.recommended.exposure
    : clampLightingNumber(settings?.lightingExposure, 0.45, 1.35, preset.recommended.exposure);
  const keySetting = usePresetRecommended
    ? preset.recommended.keyIntensity
    : clampLightingNumber(settings?.lightingKeyIntensity, 0.2, 2.2, preset.recommended.keyIntensity);
  const ambientSetting = usePresetRecommended
    ? preset.recommended.ambientIntensity
    : clampLightingNumber(
        settings?.lightingAmbientIntensity,
        0.05,
        1.1,
        preset.recommended.ambientIntensity
      );
  const warmth = usePresetRecommended
    ? preset.recommended.warmth
    : sanitizeLightingWarmth(settings?.lightingWarmth, preset.recommended.warmth);

  const palette = getWarmthPalette(warmth);
  const rimColor =
    preset.rimTint === 'cool'
      ? palette.rimCool
      : preset.rimTint === 'amber'
      ? palette.rimAmber
      : palette.rimWarm;

  return {
    exposure,
    environmentIntensity: Math.max(0.06, Math.min(1.0, ambientSetting * preset.envFactor)),
    hemiIntensity: Math.max(0.08, Math.min(1.8, ambientSetting * preset.hemiFactor)),
    hemiSky: palette.hemiSky,
    hemiGround: palette.hemiGround,
    keyIntensity: Math.max(0.2, Math.min(2.8, keySetting * preset.keyFactor)),
    keyColor: palette.keyColor,
    keyPosition: preset.keyPosition,
    spotIntensity: Math.max(2.0, Math.min(28, preset.spotIntensity * keySetting)),
    spotColor: palette.spotColor,
    spotAngle: preset.spotAngle,
    spotPenumbra: preset.spotPenumbra,
    spotPosition: preset.spotPosition,
    rimIntensity: Math.max(0.12, Math.min(1.2, preset.rimIntensity * (0.45 + keySetting * 0.55))),
    rimColor,
    miniSpotIntensity: Math.max(1.0, Math.min(12, preset.miniSpotIntensity * keySetting)),
    miniSpotColor: palette.spotColor,
    miniSpotLensEmissive: palette.lensEmissive,
    bgHex: preset.bgHex,
  };
}

export interface VitrineLightingPresetConfig {
  id: VitrineLightingPreset;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  recommended: {
    spotIntensity: number;
    modelReflection: number;
    innerFill: number;
    glassOpacity: number;
    warmth: LightingWarmth;
  };
  beamOpacity: number;
  angleScale: number;
}

export const VITRINE_LIGHTING_PRESETS: Record<VitrineLightingPreset, VitrineLightingPresetConfig> = {
  'vitrine-pinspot': {
    id: 'vitrine-pinspot',
    label: 'Đèn rọi Tủ kính Cổ vật',
    shortLabel: 'Rọi Tủ kính',
    badge: 'Mặc định chân thực',
    description:
      'Chùm rọi hẹp dịu từ trần kính, giảm phản chiếu môi trường để vỏ máy, kim loại và gỗ trong tủ kính trầm thật, không bị sáng giả.',
    recommended: {
      spotIntensity: 0.55,
      modelReflection: 0.18,
      innerFill: 0.14,
      glassOpacity: 0.08,
      warmth: 'warm-tungsten',
    },
    beamOpacity: 0.032,
    angleScale: 0.9,
  },
  'vitrine-dramatic': {
    id: 'vitrine-dramatic',
    label: 'Trầm sâu Tương phản (Sân khấu)',
    shortLabel: 'Trầm sâu Tủ kính',
    badge: 'Sang trọng chiều sâu',
    description:
      'Tắt gần hết ánh sáng phụ bên trong lồng kính, chỉ giữ điểm rọi hẹp tạo khối sáng tối rõ nét trên 3 hiện vật trung tâm.',
    recommended: {
      spotIntensity: 0.68,
      modelReflection: 0.1,
      innerFill: 0.06,
      glassOpacity: 0.07,
      warmth: 'candle-amber',
    },
    beamOpacity: 0.04,
    angleScale: 0.78,
  },
  'vitrine-warm-halo': {
    id: 'vitrine-warm-halo',
    label: 'Đèn Chùm Vàng ấm Hào quang',
    shortLabel: 'Vàng ấm Tủ kính',
    badge: 'Hoài cổ ấm áp',
    description:
      'Ánh sáng vàng nến 2700K êm dịu phủ đều quanh bệ nhung đỏ trong lồng kính, vừa giữ chất cổ điển vừa dễ nhìn chi tiết.',
    recommended: {
      spotIntensity: 0.74,
      modelReflection: 0.24,
      innerFill: 0.24,
      glassOpacity: 0.095,
      warmth: 'candle-amber',
    },
    beamOpacity: 0.038,
    angleScale: 1.04,
  },
  'vitrine-anti-glare': {
    id: 'vitrine-anti-glare',
    label: 'Tản sáng Dịu Chống lóa Kính',
    shortLabel: 'Chống lóa Kính',
    badge: 'Hạn chế bóng lóa',
    description:
      'Làm mềm tia rọi và hạn chế quầng sáng gắt trên vỏ máy bóng hoặc mặt kính trước, phù hợp khi quay phim / chụp ảnh màn hình.',
    recommended: {
      spotIntensity: 0.46,
      modelReflection: 0.15,
      innerFill: 0.2,
      glassOpacity: 0.045,
      warmth: 'warm-tungsten',
    },
    beamOpacity: 0.015,
    angleScale: 1.15,
  },
  'vitrine-inspection': {
    id: 'vitrine-inspection',
    label: 'Soi rõ Chi tiết Kỹ thuật',
    shortLabel: 'Soi chi tiết Kính',
    badge: 'Sáng rõ sắc nét',
    description:
      'Ánh sáng trắng trung tính 4800K giúp nhìn rõ bảng tên đồng, nút vặn, ống kính và cấu trúc máy ngay từ ngoài đại sảnh.',
    recommended: {
      spotIntensity: 1.02,
      modelReflection: 0.34,
      innerFill: 0.34,
      glassOpacity: 0.06,
      warmth: 'neutral-gallery',
    },
    beamOpacity: 0.042,
    angleScale: 1.08,
  },
};

export const VITRINE_LIGHTING_PRESET_ORDER: VitrineLightingPreset[] = [
  'vitrine-pinspot',
  'vitrine-dramatic',
  'vitrine-warm-halo',
  'vitrine-anti-glare',
  'vitrine-inspection',
];

export function sanitizeVitrineLightingPreset(
  value: unknown,
  fallback: VitrineLightingPreset = 'vitrine-pinspot'
): VitrineLightingPreset {
  if (
    value === 'vitrine-pinspot' ||
    value === 'vitrine-dramatic' ||
    value === 'vitrine-warm-halo' ||
    value === 'vitrine-anti-glare' ||
    value === 'vitrine-inspection'
  ) {
    return value;
  }
  return fallback;
}

export interface ComputedVitrineLighting {
  presetId: VitrineLightingPreset;
  spotIntensity: number;
  modelReflection: number;
  innerPointIntensity: number;
  bulbEmissiveIntensity: number;
  riserGlowOpacity: number;
  glassOpacity: number;
  beamOpacity: number;
  angleScale: number;
  spotColor: number;
  innerColor: number;
  bulbColor: number;
}

export function computeVitrineLighting(
  settings?: Pick<
    MuseumSettings,
    | 'vitrineLightingPreset'
    | 'vitrineSpotIntensity'
    | 'vitrineModelReflection'
    | 'vitrineInnerFill'
    | 'vitrineGlassOpacity'
    | 'vitrineWarmth'
  >
): ComputedVitrineLighting {
  const presetId = sanitizeVitrineLightingPreset(settings?.vitrineLightingPreset, 'vitrine-pinspot');
  const preset = VITRINE_LIGHTING_PRESETS[presetId];
  const spotIntensity = clampLightingNumber(
    settings?.vitrineSpotIntensity,
    0.1,
    1.8,
    preset.recommended.spotIntensity
  );
  const modelReflection = clampLightingNumber(
    settings?.vitrineModelReflection,
    0.04,
    0.8,
    preset.recommended.modelReflection
  );
  const innerFill = clampLightingNumber(
    settings?.vitrineInnerFill,
    0,
    0.8,
    preset.recommended.innerFill
  );
  const glassOpacity = clampLightingNumber(
    settings?.vitrineGlassOpacity,
    0.02,
    0.24,
    preset.recommended.glassOpacity
  );
  const warmth = sanitizeLightingWarmth(settings?.vitrineWarmth, preset.recommended.warmth);
  const palette = getWarmthPalette(warmth);

  return {
    presetId,
    spotIntensity,
    modelReflection,
    innerPointIntensity: Math.round(innerFill * 1.15 * 100) / 100,
    bulbEmissiveIntensity: Math.round((0.18 + innerFill * 1.15) * 100) / 100,
    riserGlowOpacity: Math.round(Math.min(0.18, 0.02 + innerFill * 0.22) * 1000) / 1000,
    glassOpacity,
    beamOpacity: Math.round(Math.min(0.085, preset.beamOpacity * (0.45 + spotIntensity * 0.75)) * 1000) / 1000,
    angleScale: preset.angleScale,
    spotColor: palette.spotColor,
    innerColor: palette.keyColor,
    bulbColor: palette.lensEmissive,
  };
}
