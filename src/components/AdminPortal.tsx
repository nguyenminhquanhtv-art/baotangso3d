import React, { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  BarChart3,
  Camera,
  Database,
  ExternalLink,
  Frame,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Maximize2,
  MessageSquareHeart,
  Palette,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Tv,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_LED_MARQUEE_FONT_FAMILY,
  DEFAULT_LED_MARQUEE_FONT_SIZE,
  DEFAULT_LOBBY_HISTORY_PAINTINGS,
  DEFAULT_PAINTINGS,
  LED_MARQUEE_FONT_OPTIONS,
  MAX_LED_MARQUEE_FONT_SIZE,
  MIN_LED_MARQUEE_FONT_SIZE,
  clampLedMarqueeFontSize,
  resolveLedMarqueeFontSpec,
  sanitizeLedMarqueeFontFamily,
} from '../data/defaultMuseumData';
import {
  EXTERNAL_3D_FIELD_KEY,
  ExhibitAutoRotateMode,
  classifyExternal3dUrl,
  getExhibitAutoRotateMode,
  getExhibitExternal3dUrl,
  getExhibitFrontYawDeg,
  getExhibitScratchLevel,
  getExhibitTurntableOffset,
  getExhibitVintageWear,
  getExhibitVitrineScale,
  isHiddenInternalCustomField,
  setExhibitAutoRotateMode,
  setExhibitExternal3dUrl,
  setExhibitFrontYawDeg,
  setExhibitScratchLevel,
  setExhibitTurntableOffset,
  setExhibitVintageWear,
  setExhibitVitrineScale,
} from '../lib/external3d';
import {
  LIGHTING_PRESETS,
  LIGHTING_PRESET_ORDER,
  LIGHTING_WARMTH_OPTIONS,
  VITRINE_LIGHTING_PRESETS,
  VITRINE_LIGHTING_PRESET_ORDER,
  resolveExhibitBaseLighting,
} from '../lib/lightingPresets';
import {
  DriveApiDisabledError,
  deleteDriveFile,
  ensureMuseumFolder,
  extractDriveFileId,
  formatBytes,
  getDriveStorageQuota,
  listDriveMuseumFiles,
  resolveDriveMediaUrl,
  uploadFileToDrive,
} from '../lib/driveService';
import { googleLogout, googleSignInForDrive } from '../lib/firebase';
import {
  applySharedAutoRotateToAllExhibits,
  applySharedLightingToAllExhibits,
  deleteExhibitDoc,
  deleteGuestbookEntry,
  getVietnamDateKey,
  resetAllVisitStats,
  saveExhibit,
  saveExhibitLightingSettings,
  saveLightingSettings,
  saveMuseumSettings,
  seedDefaultCollectionToCloud,
  subscribeVisitStats,
} from '../lib/museumStore';
import {
  CustomFieldDef,
  DriveAssetFile,
  DriveQuotaInfo,
  ExhibitLightingPreset,
  GalleryPainting,
  MuseumExhibit,
  MuseumSettings,
  MuseumVisitStats,
  TextStyleConfig,
  VisitorGuestbookEntry,
} from '../types/museum';
import { ConfirmModal } from './ConfirmModal';
import { TextStyleControl } from './TextStyleControl';

interface AdminPortalProps {
  open: boolean;
  onClose: () => void;
  settings: MuseumSettings;
  settingsInCloud: boolean;
  exhibits: MuseumExhibit[];
  exhibitsInCloud: boolean;
  guestbookEntries?: VisitorGuestbookEntry[];
  firebaseUser: User | null;
  driveToken: string | null;
  onDriveSessionUpdated: (user: User | null, token: string | null) => void;
  onLiveLightingPreview?: (patch: Partial<MuseumSettings> | null) => void;
}

type AdminTab =
  | 'exhibits'
  | 'paintings'
  | 'guestbook'
  | 'lighting'
  | 'vitrine-lighting'
  | 'analytics'
  | 'drive'
  | 'branding'
  | 'fields'
  | 'security';

const EMPTY_EXHIBIT = (
  customFieldDefs: CustomFieldDef[],
  orderIndex: number,
  ownerUid: string
): MuseumExhibit => ({
  id: `htv-${Date.now().toString(36)}`,
  title: '',
  accessionCode: `HTV-${new Date().getFullYear()}-${String(orderIndex).padStart(2, '0')}`,
  category: 'Truyền hình',
  era: 'Thập niên 1970',
  manufacturer: '',
  description: '',
  thumbnailUrl: '/src/assets/images/exhibit_broadcast_camera_1795693871804.jpg',
  thumbnailDriveId: '',
  glbUrl: '',
  glbDriveId: '',
  glbFileName: '',
  glbFileSize: 0,
  proceduralModelKey: 'camera',
  paintings: DEFAULT_PAINTINGS.slice(0, 4),
  customFields: customFieldDefs.map((d) => ({
    key: d.key,
    label: d.label,
    value: '',
    fontSize: d.fontSize,
    color: d.color,
  })),
  textStyles: {},
  featured: false,
  lobbyVitrineSlot: 0,
  hasGlassCase: false,
  hasSpotlights: false,
  hasVelvetStanchions: false,
  lightingPreset: 'inherit',
  autoRotateOnOpen: true,
  turntableVideoUrl: '',
  turntableDriveId: '',
  turntableFileName: '',
  turntableFileSize: 0,
  turntableChromaRemove: false,
  turntableCropMargin: 0,
  modelScale: 1,
  orderIndex,
  visibility: 'public',
  ownerUid,
});

export const AdminPortal: React.FC<AdminPortalProps> = ({
  open,
  onClose,
  settings,
  settingsInCloud,
  exhibits,
  exhibitsInCloud,
  guestbookEntries = [],
  firebaseUser,
  driveToken,
  onDriveSessionUpdated,
  onLiveLightingPreview,
}) => {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(true);
  const [requiresClaim, setRequiresClaim] = useState(false);
  const [usingEnvPasscode, setUsingEnvPasscode] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('exhibits');
  const [paintingsSubTab, setPaintingsSubTab] = useState<'wing' | 'lobby'>('wing');
  const [selectedGuestbookEntry, setSelectedGuestbookEntry] =
    useState<VisitorGuestbookEntry | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Google Drive state
  const [quota, setQuota] = useState<DriveQuotaInfo | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveAssetFile[]>([]);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveActivationUrl, setDriveActivationUrl] = useState<string | null>(null);

  // Exhibit form state
  const [editingExhibit, setEditingExhibit] = useState<MuseumExhibit | null>(null);
  const [isNewExhibit, setIsNewExhibit] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [savingExhibit, setSavingExhibit] = useState(false);

  // Branding & Settings draft
  const [draftSettings, setDraftSettings] = useState<MuseumSettings>(settings);
  const draftSettingsRef = useRef<MuseumSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [lightingAutoSaveState, setLightingAutoSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'preview-only' | 'error'
  >('idle');
  const [lightingAutoSaveError, setLightingAutoSaveError] = useState<string | null>(null);
  const lightingAutoSaveTimerRef = useRef<number | null>(null);
  const lightingEditSeqRef = useRef(0);
  const lightingDirtyRef = useRef(false);
  const exhibitLightingAutoSaveTimerRef = useRef<number | null>(null);
  const exhibitLightingDirtyRef = useRef(false);
  const [applyingAllExhibitLight, setApplyingAllExhibitLight] = useState(false);
  const [applyAllExhibitLightMsg, setApplyAllExhibitLightMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [applyingAllAutoRotate, setApplyingAllAutoRotate] = useState(false);
  const [applyAllAutoRotateMsg, setApplyAllAutoRotateMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldStyle, setNewFieldStyle] = useState<TextStyleConfig>({
    fontSize: 12,
    color: '#FEF3C7',
  });

  // Change password state
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  // Visitor analytics state
  const [visitOverview, setVisitOverview] = useState<MuseumVisitStats | null>(null);
  const [dailyVisitStats, setDailyVisitStats] = useState<MuseumVisitStats[]>([]);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [resettingStats, setResettingStats] = useState(false);

  // Confirmation modal state
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    danger: boolean;
    confirmLabel?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const extractLightingPatch = useCallback(
    (source: MuseumSettings): Partial<MuseumSettings> => ({
      lightingPreset: source.lightingPreset,
      lightingExposure: source.lightingExposure,
      lightingKeyIntensity: source.lightingKeyIntensity,
      lightingAmbientIntensity: source.lightingAmbientIntensity,
      lightingWarmth: source.lightingWarmth,
      exhibitLightingCustomEnabled: source.exhibitLightingCustomEnabled,
      exhibitLightingPreset: source.exhibitLightingPreset,
      exhibitLightingExposure: source.exhibitLightingExposure,
      exhibitLightingKeyIntensity: source.exhibitLightingKeyIntensity,
      exhibitLightingAmbientIntensity: source.exhibitLightingAmbientIntensity,
      exhibitLightingWarmth: source.exhibitLightingWarmth,
      exhibitDefaultAutoRotate: source.exhibitDefaultAutoRotate,
      vitrineLightingPreset: source.vitrineLightingPreset,
      vitrineSpotIntensity: source.vitrineSpotIntensity,
      vitrineModelReflection: source.vitrineModelReflection,
      vitrineInnerFill: source.vitrineInnerFill,
      vitrineGlassOpacity: source.vitrineGlassOpacity,
      vitrineWarmth: source.vitrineWarmth,
    }),
    []
  );

  useEffect(() => {
    setDraftSettings((prev) => {
      const next =
        lightingDirtyRef.current || exhibitLightingDirtyRef.current
          ? { ...settings, ...extractLightingPatch(prev) }
          : settings;
      draftSettingsRef.current = next;
      return next;
    });
  }, [settings, extractLightingPatch]);

  useEffect(() => {
    draftSettingsRef.current = draftSettings;
  }, [draftSettings]);

  useEffect(() => {
    return () => {
      if (lightingAutoSaveTimerRef.current !== null) {
        window.clearTimeout(lightingAutoSaveTimerRef.current);
      }
      if (exhibitLightingAutoSaveTimerRef.current !== null) {
        window.clearTimeout(exhibitLightingAutoSaveTimerRef.current);
      }
    };
  }, []);

  const applyAndAutoSaveLighting = useCallback(
    (patch: Partial<MuseumSettings>, immediate = false) => {
      const nextSettings: MuseumSettings = {
        ...draftSettingsRef.current,
        ...patch,
      };
      draftSettingsRef.current = nextSettings;
      lightingDirtyRef.current = true;
      const seq = ++lightingEditSeqRef.current;

      setDraftSettings(nextSettings);
      onLiveLightingPreview?.(extractLightingPatch(nextSettings));

      if (lightingAutoSaveTimerRef.current !== null) {
        window.clearTimeout(lightingAutoSaveTimerRef.current);
        lightingAutoSaveTimerRef.current = null;
      }

      if (!firebaseUser) {
        setLightingAutoSaveState('preview-only');
        setLightingAutoSaveError(
          'Đang xem trước trực tiếp 3D (đăng nhập Google ở thanh trên để tự lưu cấu hình lên đám mây).'
        );
        return;
      }

      setLightingAutoSaveState('saving');
      setLightingAutoSaveError(null);

      lightingAutoSaveTimerRef.current = window.setTimeout(async () => {
        lightingAutoSaveTimerRef.current = null;
        try {
          await saveLightingSettings(nextSettings, firebaseUser.uid);
          if (lightingEditSeqRef.current === seq) {
            lightingDirtyRef.current = false;
            onLiveLightingPreview?.(null);
            setLightingAutoSaveState('saved');
            setLightingAutoSaveError(null);
          }
        } catch (err) {
          if (lightingEditSeqRef.current === seq) {
            lightingDirtyRef.current = false;
            setLightingAutoSaveState('error');
            setLightingAutoSaveError(
              err instanceof Error ? err.message : 'Không thể tự lưu cấu hình ánh sáng.'
            );
          }
        }
      }, immediate ? 120 : 380);
    },
    [extractLightingPatch, firebaseUser, onLiveLightingPreview]
  );

  const applyAndAutoSaveExhibitLighting = useCallback(
    (patch: Partial<MuseumSettings>, immediate = false) => {
      const nextSettings: MuseumSettings = {
        ...draftSettingsRef.current,
        ...patch,
      };
      draftSettingsRef.current = nextSettings;
      exhibitLightingDirtyRef.current = true;
      const seq = ++lightingEditSeqRef.current;

      setDraftSettings(nextSettings);
      onLiveLightingPreview?.(extractLightingPatch(nextSettings));

      if (exhibitLightingAutoSaveTimerRef.current !== null) {
        window.clearTimeout(exhibitLightingAutoSaveTimerRef.current);
        exhibitLightingAutoSaveTimerRef.current = null;
      }

      if (!firebaseUser) {
        setLightingAutoSaveState('preview-only');
        setLightingAutoSaveError(
          'Đang xem trước trực tiếp 3D (đăng nhập Google ở thanh trên để tự lưu cấu hình lên đám mây).'
        );
        return;
      }

      setLightingAutoSaveState('saving');
      setLightingAutoSaveError(null);

      exhibitLightingAutoSaveTimerRef.current = window.setTimeout(async () => {
        exhibitLightingAutoSaveTimerRef.current = null;
        try {
          if (settingsInCloud) {
            await saveExhibitLightingSettings(nextSettings, firebaseUser.uid);
          } else {
            await saveMuseumSettings(nextSettings, firebaseUser.uid);
          }
          if (lightingEditSeqRef.current === seq) {
            exhibitLightingDirtyRef.current = false;
            if (!lightingDirtyRef.current) {
              onLiveLightingPreview?.(null);
            }
            setLightingAutoSaveState('saved');
            setLightingAutoSaveError(null);
          }
        } catch (err) {
          if (lightingEditSeqRef.current === seq) {
            exhibitLightingDirtyRef.current = false;
            setLightingAutoSaveState('error');
            setLightingAutoSaveError(
              err instanceof Error
                ? err.message
                : 'Không thể tự lưu cấu hình đèn chung cho các thiết bị.'
            );
          }
        }
      }, immediate ? 120 : 380);
    },
    [extractLightingPatch, firebaseUser, onLiveLightingPreview, settingsInCloud]
  );

  const handleApplySharedLightingToAllExhibits = useCallback(async () => {
    const overridden = exhibits.filter(
      (ex) => ex.lightingPreset && ex.lightingPreset !== 'inherit'
    );
    if (!firebaseUser) {
      setApplyAllExhibitLightMsg({
        type: 'err',
        text: 'Hãy đăng nhập Google ở thanh trên trước khi áp dụng đồng loạt lên Đám mây.',
      });
      return;
    }
    if (overridden.length === 0) {
      setApplyAllExhibitLightMsg({
        type: 'ok',
        text: `Tất cả ${exhibits.length} thiết bị đều đã dùng chung cấu hình đèn này rồi.`,
      });
      return;
    }

    setApplyingAllExhibitLight(true);
    setApplyAllExhibitLightMsg(null);
    try {
      const result = await applySharedLightingToAllExhibits(overridden.map((ex) => ex.id));
      if (result.failed > 0) {
        setApplyAllExhibitLightMsg({
          type: 'err',
          text: `Đã đồng bộ ${result.updated} thiết bị, còn ${result.failed} thiết bị chưa cập nhật được.`,
        });
      } else {
        setApplyAllExhibitLightMsg({
          type: 'ok',
          text: `Đã chuyển ${result.updated} thiết bị về dùng chung đèn thiết bị (tổng ${exhibits.length}/${exhibits.length} đồng bộ).`,
        });
      }
    } catch (err) {
      setApplyAllExhibitLightMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể đồng bộ cấu hình đèn cho toàn bộ thiết bị.',
      });
    } finally {
      setApplyingAllExhibitLight(false);
    }
  }, [exhibits, firebaseUser]);

  const handleApplySharedAutoRotateToAllExhibits = useCallback(async () => {
    const defaultRotate = draftSettingsRef.current.exhibitDefaultAutoRotate !== false;
    const overridden = exhibits.filter((ex) => getExhibitAutoRotateMode(ex) !== 'inherit');
    const outOfSync = exhibits.filter(
      (ex) =>
        getExhibitAutoRotateMode(ex) !== 'inherit' ||
        (ex.autoRotateOnOpen !== false) !== defaultRotate
    );
    if (!firebaseUser) {
      setApplyAllAutoRotateMsg({
        type: 'err',
        text: 'Hãy đăng nhập Google ở thanh trên trước khi áp dụng đồng loạt lên Đám mây.',
      });
      return;
    }
    if (outOfSync.length === 0) {
      setApplyAllAutoRotateMsg({
        type: 'ok',
        text: `Tất cả ${exhibits.length} thiết bị đều đã theo chế độ xoay chung (${
          defaultRotate ? 'Tự động xoay 360°' : 'Không tự xoay'
        }).`,
      });
      return;
    }

    setApplyingAllAutoRotate(true);
    setApplyAllAutoRotateMsg(null);
    try {
      const result = await applySharedAutoRotateToAllExhibits(outOfSync, defaultRotate);
      if (result.failed > 0) {
        setApplyAllAutoRotateMsg({
          type: 'err',
          text: `Đã đồng bộ ${result.updated} thiết bị, còn ${result.failed} thiết bị chưa cập nhật được.`,
        });
      } else {
        setApplyAllAutoRotateMsg({
          type: 'ok',
          text:
            overridden.length > 0
              ? `Đã chuyển ${overridden.length} thiết bị chỉnh riêng về dùng chung chế độ ${
                  defaultRotate ? 'Tự động xoay 360°' : 'Không tự xoay'
                } (${exhibits.length}/${exhibits.length} đồng bộ).`
              : `Đã đồng bộ chế độ ${
                  defaultRotate ? 'Tự động xoay 360°' : 'Không tự xoay'
                } cho ${exhibits.length}/${exhibits.length} thiết bị.`,
        });
      }
    } catch (err) {
      setApplyAllAutoRotateMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể đồng bộ chế độ xoay cho toàn bộ thiết bị.',
      });
    } finally {
      setApplyingAllAutoRotate(false);
    }
  }, [exhibits, firebaseUser]);

  const renderLightingAutoSaveBadge = () => {
    if (lightingAutoSaveState === 'saving') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-950/50 px-3 py-2 text-xs font-medium text-amber-200">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          <span>Đang áp dụng &amp; tự lưu...</span>
        </span>
      );
    }
    if (lightingAutoSaveState === 'saved') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-200">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Đã áp dụng tức thì &amp; tự lưu</span>
        </span>
      );
    }
    if (lightingAutoSaveState === 'error') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-950/50 px-3 py-2 text-xs font-medium text-red-200">
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>Lỗi tự lưu</span>
        </span>
      );
    }
    if (lightingAutoSaveState === 'preview-only') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-200">
          <Sun className="h-3.5 w-3.5" />
          <span>Đang xem trước 3D (chưa đăng nhập Google)</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-3 py-2 text-xs font-medium text-emerald-200/90">
        <Sparkles className="h-3.5 w-3.5" />
        <span>Chỉnh là có tác dụng liền &amp; tự lưu</span>
      </span>
    );
  };

  const checkAdminStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/status', {
        headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : {},
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        setBackendAvailable(true);
        setRequiresClaim(Boolean(data.requiresClaim));
        setUsingEnvPasscode(Boolean(data.usingEnvPasscode));
        if (!data.authenticated && adminToken) {
          setAdminToken(null);
        }
      } else {
        setBackendAvailable(false);
      }
    } catch {
      setBackendAvailable(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (open) {
      void checkAdminStatus();
    }
  }, [open, checkAdminStatus]);

  const refreshDriveStatus = useCallback(
    async (token: string, folderIdHint?: string) => {
      setDriveBusy(true);
      setDriveActivationUrl(null);
      try {
        const q = await getDriveStorageQuota(token);
        setQuota(q);
        const folderId = await ensureMuseumFolder(token, folderIdHint || draftSettings.driveFolderId);
        if (folderId !== draftSettings.driveFolderId) {
          setDraftSettings((prev) => ({ ...prev, driveFolderId: folderId }));
        }
        const files = await listDriveMuseumFiles(token, folderId);
        setDriveFiles(files);
      } catch (err) {
        if (err instanceof DriveApiDisabledError) {
          setDriveActivationUrl(err.activationUrl);
        } else {
          setStatusMessage({
            type: 'err',
            text: err instanceof Error ? err.message : 'Không thể kết nối Google Drive.',
          });
        }
      } finally {
        setDriveBusy(false);
      }
    },
    [draftSettings.driveFolderId]
  );

  useEffect(() => {
    if (open && adminToken && driveToken) {
      void refreshDriveStatus(driveToken);
    }
  }, [open, adminToken, driveToken, refreshDriveStatus]);

  useEffect(() => {
    if (!open || !adminToken || !firebaseUser) {
      return;
    }
    setStatsError(null);
    const unsubscribe = subscribeVisitStats(
      (overview, daily) => {
        setVisitOverview(overview);
        setDailyVisitStats(daily);
        setStatsError(null);
      },
      (err) => {
        setStatsError(
          err.message ||
            'Không thể tải dữ liệu thống kê. Vui lòng đăng nhập đúng tài khoản Google chủ sở hữu.'
        );
      }
    );
    return () => {
      unsubscribe();
    };
  }, [open, adminToken, firebaseUser]);

  if (!open) return null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (requiresClaim && passcodeInput !== confirmPasscodeInput) {
      setAuthError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setAuthLoading(true);
    try {
      const endpoint = requiresClaim ? '/api/admin/claim' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Xác thực thất bại.');
        return;
      }
      setAdminToken(data.token);
      setRequiresClaim(false);
      setPasscodeInput('');
      setConfirmPasscodeInput('');
    } catch {
      setAuthError('Không thể kết nối máy chủ xác thực.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleOwnerUnlock = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const { user, accessToken } = await googleSignInForDrive();
      onDriveSessionUpdated(user, accessToken);

      if (backendAvailable) {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/admin/login-google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json();
          if (!res.ok) {
            setAuthError(data.error || 'Tài khoản Google không có quyền quản trị.');
            return;
          }
          setAdminToken(data.token);
          setStatusMessage({
            type: 'ok',
            text: `Đã mở khóa Quản trị & kết nối Google Drive bằng tài khoản ${user.email}.`,
          });
          return;
        }
      }

      // Static hosting mode (Firebase Hosting / Vercel): verify verified owner email directly
      if (
        user.email?.toLowerCase() === 'nguyenminhquanhtv@gmail.com' &&
        user.emailVerified
      ) {
        setBackendAvailable(false);
        setAdminToken('static-owner-session');
        setStatusMessage({
          type: 'ok',
          text: `Đã mở khóa Quản trị & kết nối Google Drive bằng tài khoản ${user.email}.`,
        });
      } else {
        setAuthError(
          'Tài khoản Google này không có quyền quản trị (chỉ chấp nhận nguyenminhquanhtv@gmail.com).'
        );
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Đăng nhập Google thất bại.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleConnect = async () => {
    setStatusMessage(null);
    try {
      const { user, accessToken } = await googleSignInForDrive();
      onDriveSessionUpdated(user, accessToken);
      setStatusMessage({ type: 'ok', text: `Đã kết nối Google Drive: ${user.email || 'Thành công'}` });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Đăng nhập Google thất bại.',
      });
    }
  };

  const handleGoogleDisconnect = async () => {
    await googleLogout();
    onDriveSessionUpdated(null, null);
    setQuota(null);
    setDriveFiles([]);
  };

  const ensureDriveReady = async (): Promise<{ token: string; folderId: string } | null> => {
    if (!driveToken || !firebaseUser) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng bấm "Sign in with Google" để cấp quyền lưu trữ Google Drive và Firestore.',
      });
      return null;
    }
    const folderId = await ensureMuseumFolder(driveToken, draftSettings.driveFolderId);
    return { token: driveToken, folderId };
  };

  const handleSeedCloud = async () => {
    if (!firebaseUser) {
      setStatusMessage({ type: 'err', text: 'Vui lòng đăng nhập Google trước khi đồng bộ lên đám mây.' });
      return;
    }
    setSavingExhibit(true);
    try {
      await seedDefaultCollectionToCloud(firebaseUser.uid);
      setStatusMessage({ type: 'ok', text: 'Đã khởi tạo dữ liệu mẫu Bảo tàng HTV lên Firestore thành công!' });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể lưu dữ liệu mẫu.',
      });
    } finally {
      setSavingExhibit(false);
    }
  };

  const handleUploadGlbToDrive = async (file: File) => {
    if (!editingExhibit) return;
    if (!file.name.toLowerCase().endsWith('.glb')) {
      setStatusMessage({ type: 'err', text: 'Vui lòng chọn tệp mô hình 3D định dạng .glb (đã nén Draco/Meshopt).' });
      return;
    }
    if (quota && !quota.isUnlimited && file.size > quota.remaining) {
      setStatusMessage({
        type: 'err',
        text: `Tệp ${file.name} (${formatBytes(file.size)}) vượt quá dung lượng còn trống trên Google Drive (${formatBytes(quota.remaining)}).`,
      });
      return;
    }
    const ready = await ensureDriveReady();
    if (!ready) return;

    setUploadPercent(1);
    setStatusMessage(null);
    try {
      const uploaded = await uploadFileToDrive(ready.token, file, ready.folderId, 'glb', (p) =>
        setUploadPercent(p)
      );
      setEditingExhibit((prev) =>
        prev
          ? {
              ...prev,
              glbUrl: uploaded.proxyUrl,
              glbDriveId: uploaded.fileId,
              glbFileName: uploaded.name,
              glbFileSize: uploaded.size,
              proceduralModelKey: 'none',
            }
          : null
      );
      setStatusMessage({
        type: 'ok',
        text: `Đã tải ${uploaded.name} (${formatBytes(uploaded.size)}) lên Google Drive và bật chia sẻ công khai.`,
      });
      await refreshDriveStatus(ready.token, ready.folderId);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải lên tệp .glb thất bại.',
      });
    } finally {
      setUploadPercent(null);
    }
  };

  const handleUploadTurntableVideoToDrive = async (file: File) => {
    if (!editingExhibit) return;
    const isVideo =
      file.name.toLowerCase().endsWith('.mp4') ||
      file.name.toLowerCase().endsWith('.webm') ||
      file.type.startsWith('video/');
    if (!isVideo) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng chọn tệp video định dạng .mp4 hoặc .webm.',
      });
      return;
    }
    if (quota && !quota.isUnlimited && file.size > quota.remaining) {
      setStatusMessage({
        type: 'err',
        text: `Tệp ${file.name} (${formatBytes(file.size)}) vượt quá dung lượng trống trên Google Drive (${formatBytes(quota.remaining)}).`,
      });
      return;
    }
    const ready = await ensureDriveReady();
    if (!ready) return;

    setUploadPercent(1);
    setStatusMessage(null);
    try {
      const uploaded = await uploadFileToDrive(ready.token, file, ready.folderId, 'video', (p) =>
        setUploadPercent(p)
      );
      setEditingExhibit((prev) =>
        prev
          ? {
              ...prev,
              turntableVideoUrl: uploaded.proxyUrl,
              turntableDriveId: uploaded.fileId,
              turntableFileName: uploaded.name,
              turntableFileSize: uploaded.size,
              proceduralModelKey: 'none',
            }
          : null
      );
      setStatusMessage({
        type: 'ok',
        text: `Đã tải video thiết bị ${uploaded.name} (${formatBytes(uploaded.size)}) lên Google Drive!`,
      });
      await refreshDriveStatus(ready.token, ready.folderId);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải video thiết bị thất bại.',
      });
    } finally {
      setUploadPercent(null);
    }
  };

  const handleUploadImageToDrive = async (
    file: File,
    onDone: (url: string, fileId: string) => void
  ) => {
    const ready = await ensureDriveReady();
    if (!ready) return;
    setUploadPercent(1);
    try {
      const uploaded = await uploadFileToDrive(ready.token, file, ready.folderId, 'image', (p) =>
        setUploadPercent(p)
      );
      onDone(uploaded.proxyUrl, uploaded.fileId);
      setStatusMessage({ type: 'ok', text: `Đã tải ảnh ${uploaded.name} lên Google Drive.` });
      await refreshDriveStatus(ready.token, ready.folderId);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải ảnh thất bại.',
      });
    } finally {
      setUploadPercent(null);
    }
  };

  const handleUploadMusicToDrive = async (file: File) => {
    const ready = await ensureDriveReady();
    if (!ready) return;
    setUploadPercent(1);
    try {
      const uploaded = await uploadFileToDrive(ready.token, file, ready.folderId, 'audio', (p) =>
        setUploadPercent(p)
      );
      setDraftSettings((prev) => ({
        ...prev,
        bgMusicUrl: uploaded.proxyUrl,
        bgMusicDriveId: uploaded.fileId,
        bgMusicTitle: prev.bgMusicTitle || file.name.replace(/\.[^.]+$/, ''),
      }));
      setStatusMessage({ type: 'ok', text: `Đã tải nhạc nền ${uploaded.name} lên Google Drive.` });
      await refreshDriveStatus(ready.token, ready.folderId);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải nhạc nền thất bại.',
      });
    } finally {
      setUploadPercent(null);
    }
  };

  const handleUploadLobbyTvVideoToDrive = async (file: File) => {
    const isMp4 =
      file.name.toLowerCase().endsWith('.mp4') ||
      file.type === 'video/mp4' ||
      file.type.startsWith('video/');
    if (!isMp4) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng chọn tệp video định dạng .mp4 để phát mượt trên Tivi Đại sảnh.',
      });
      return;
    }
    if (quota && !quota.isUnlimited && file.size > quota.remaining) {
      setStatusMessage({
        type: 'err',
        text: `Tệp ${file.name} (${formatBytes(file.size)}) vượt quá dung lượng trống trên Google Drive (${formatBytes(quota.remaining)}).`,
      });
      return;
    }
    const ready = await ensureDriveReady();
    if (!ready) return;
    setUploadPercent(1);
    setStatusMessage(null);
    try {
      const uploaded = await uploadFileToDrive(ready.token, file, ready.folderId, 'video', (p) =>
        setUploadPercent(p)
      );
      setDraftSettings((prev) => ({
        ...prev,
        lobbyTvVideoUrl: uploaded.proxyUrl,
        lobbyTvVideoDriveId: uploaded.fileId,
        lobbyTvVideoTitle:
          prev.lobbyTvVideoTitle && prev.lobbyTvVideoTitle !== 'Phim Giới thiệu Bảo tàng Số HTV'
            ? prev.lobbyTvVideoTitle
            : file.name.replace(/\.[^.]+$/, ''),
      }));
      setStatusMessage({
        type: 'ok',
        text: `Đã tải video ${uploaded.name} (${formatBytes(uploaded.size)}) lên Google Drive cho Tivi Đại sảnh 16:9.`,
      });
      await refreshDriveStatus(ready.token, ready.folderId);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tải video MP4 thất bại.',
      });
    } finally {
      setUploadPercent(null);
    }
  };

  const handleSaveExhibit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExhibit || !firebaseUser) {
      setStatusMessage({ type: 'err', text: 'Vui lòng kết nối Google trước khi lưu thiết bị.' });
      return;
    }
    if (!editingExhibit.title.trim()) {
      setStatusMessage({ type: 'err', text: 'Vui lòng nhập tên thiết bị.' });
      return;
    }

    // Normalize Drive ID link if admin pasted a raw Google Drive URL
    let finalGlbUrl = editingExhibit.glbUrl.trim();
    let finalGlbId = editingExhibit.glbDriveId.trim();
    if (finalGlbUrl.includes('drive.google.com')) {
      const extracted = extractDriveFileId(finalGlbUrl);
      if (extracted) {
        finalGlbId = extracted;
        finalGlbUrl = `/api/drive-media/${extracted}?kind=glb`;
      }
    }

    let finalTurntableUrl = (editingExhibit.turntableVideoUrl || '').trim();
    let finalTurntableId = (editingExhibit.turntableDriveId || '').trim();
    if (finalTurntableUrl.includes('drive.google.com')) {
      const extracted = extractDriveFileId(finalTurntableUrl);
      if (extracted) {
        finalTurntableId = extracted;
        finalTurntableUrl = `/api/drive-media/${extracted}?kind=video`;
      }
    }

    setSavingExhibit(true);
    setStatusMessage(null);
    try {
      if (!settingsInCloud) {
        await saveMuseumSettings(draftSettings, firebaseUser.uid);
      }
      const nextSlot =
        editingExhibit.lobbyVitrineSlot === 1 ||
        editingExhibit.lobbyVitrineSlot === 2 ||
        editingExhibit.lobbyVitrineSlot === 3
          ? editingExhibit.lobbyVitrineSlot
          : 0;
      if (nextSlot > 0) {
        const conflicting = exhibits.filter(
          (ex) => ex.id !== editingExhibit.id && ex.lobbyVitrineSlot === nextSlot
        );
        for (const prevEx of conflicting) {
          await saveExhibit({ ...prevEx, lobbyVitrineSlot: 0 }, firebaseUser.uid, false);
        }
      }
      const cleanedCustomFields = setExhibitExternal3dUrl(
        editingExhibit.customFields,
        getExhibitExternal3dUrl(editingExhibit)
      );
      await saveExhibit(
        {
          ...editingExhibit,
          customFields: cleanedCustomFields,
          lobbyVitrineSlot: nextSlot,
          glbUrl: finalGlbUrl,
          glbDriveId: finalGlbId,
          turntableVideoUrl: finalTurntableUrl,
          turntableDriveId: finalTurntableId,
        },
        firebaseUser.uid,
        isNewExhibit
      );
      setEditingExhibit(null);
      setStatusMessage({ type: 'ok', text: 'Đã lưu hiện vật vào Bảo tàng trực tuyến thành công!' });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lưu thiết bị thất bại.',
      });
    } finally {
      setSavingExhibit(false);
    }
  };

  const [updatingVitrineId, setUpdatingVitrineId] = useState<string | null>(null);
  const handleQuickAssignVitrineSlot = async (
    item: MuseumExhibit,
    nextSlot: 0 | 1 | 2 | 3
  ) => {
    if (!firebaseUser) {
      setStatusMessage({ type: 'err', text: 'Vui lòng đăng nhập Google để lưu vị trí lồng kính.' });
      return;
    }
    setUpdatingVitrineId(item.id);
    setStatusMessage(null);
    try {
      if (nextSlot > 0) {
        const conflicting = exhibits.filter(
          (ex) => ex.id !== item.id && ex.lobbyVitrineSlot === nextSlot
        );
        for (const prevEx of conflicting) {
          await saveExhibit({ ...prevEx, lobbyVitrineSlot: 0 }, firebaseUser.uid, false);
        }
      }
      await saveExhibit({ ...item, lobbyVitrineSlot: nextSlot }, firebaseUser.uid, false);
      const slotLabel =
        nextSlot === 1
          ? 'Vị trí 1 (Bên trái lồng kính)'
          : nextSlot === 2
          ? 'Vị trí 2 (Trung tâm lồng kính)'
          : nextSlot === 3
          ? 'Vị trí 3 (Bên phải lồng kính)'
          : 'Không đặt trong lồng kính';
      setStatusMessage({
        type: 'ok',
        text:
          nextSlot > 0
            ? `Đã đưa "${item.title}" vào Lồng kính Đại sảnh · ${slotLabel}!`
            : `Đã gỡ "${item.title}" khỏi Lồng kính Đại sảnh.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể cập nhật vị trí lồng kính.',
      });
    } finally {
      setUpdatingVitrineId(null);
    }
  };

  const requestDeleteExhibit = (exhibit: MuseumExhibit) => {
    setConfirmState({
      open: true,
      title: 'Xóa thiết bị khỏi Bảo tàng',
      message: `Bạn có chắc chắn muốn xóa thiết bị "${exhibit.title}" (${exhibit.accessionCode})? ${
        exhibit.glbDriveId ? 'Mô hình 3D liên kết trên Google Drive cũng có thể được dọn dẹp nếu có quyền.' : ''
      }`,
      danger: true,
      onConfirm: async () => {
        if (!firebaseUser) return;
        await deleteExhibitDoc(exhibit.id);
        if (driveToken && exhibit.glbDriveId) {
          try {
            await deleteDriveFile(driveToken, exhibit.glbDriveId);
            await refreshDriveStatus(driveToken);
          } catch {
            // Firestore doc already deleted
          }
        }
        setStatusMessage({ type: 'ok', text: `Đã xóa thiết bị "${exhibit.title}".` });
      },
    });
  };

  const requestDeleteDriveFile = (file: DriveAssetFile) => {
    setConfirmState({
      open: true,
      title: 'Xóa tệp trên Google Drive',
      message: `Xóa vĩnh viễn tệp "${file.name}" (${formatBytes(file.size)}) khỏi thư mục HTV_Museum_Assets trên Google Drive?`,
      danger: true,
      onConfirm: async () => {
        if (!driveToken) return;
        await deleteDriveFile(driveToken, file.id);
        await refreshDriveStatus(driveToken);
        setStatusMessage({ type: 'ok', text: `Đã xóa tệp "${file.name}" trên Google Drive.` });
      },
    });
  };

  const handleSaveSettings = async () => {
    if (!firebaseUser) {
      setStatusMessage({ type: 'err', text: 'Vui lòng đăng nhập Google để lưu cấu hình.' });
      return;
    }
    setSavingSettings(true);
    setStatusMessage(null);
    try {
      let nextTvUrl = (draftSettings.lobbyTvVideoUrl || '').trim();
      let nextTvDriveId = (draftSettings.lobbyTvVideoDriveId || '').trim();
      if (nextTvUrl.includes('drive.google.com')) {
        const extractedTvId = extractDriveFileId(nextTvUrl);
        if (extractedTvId) {
          nextTvDriveId = extractedTvId;
          nextTvUrl = `/api/drive-media/${extractedTvId}?kind=video`;
        }
      }
      const nextSettings: MuseumSettings = {
        ...draftSettings,
        lobbyTvVideoUrl: nextTvUrl,
        lobbyTvVideoDriveId: nextTvDriveId,
      };
      await saveMuseumSettings(nextSettings, firebaseUser.uid);
      setStatusMessage({
        type: 'ok',
        text: 'Đã cập nhật giao diện, logo, tivi đại sảnh, nhạc nền và trường dữ liệu lên toàn hệ thống!',
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể lưu cấu hình.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSetMaintenanceMode = async (enabled: boolean, customMessage?: string) => {
    const nextMessage =
      typeof customMessage === 'string'
        ? customMessage
        : draftSettings.maintenanceMessage ||
          'Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì';
    const nextSettings: MuseumSettings = {
      ...draftSettings,
      maintenanceMode: enabled,
      maintenanceMessage: nextMessage,
    };
    setDraftSettings(nextSettings);

    if (!firebaseUser) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng bấm "Sign in with Google" để lưu chế độ Bảo trì lên đám mây.',
      });
      return;
    }

    setSavingSettings(true);
    setStatusMessage(null);
    try {
      await saveMuseumSettings(nextSettings, firebaseUser.uid);
      setStatusMessage({
        type: 'ok',
        text: enabled
          ? 'Đã BẬT chế độ Bảo trì: Khách truy cập sẽ thấy thông báo bảo trì và cần nhập mật khẩu bảo trì để vào trang.'
          : 'Đã MỞ CỬA Bảo tàng: Mọi người có thể vào tham quan bình thường không cần bảo trì.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Không thể cập nhật chế độ bảo trì.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const updateSettingTextStyle = (key: string, next: TextStyleConfig) => {
    setDraftSettings((prev) => ({
      ...prev,
      textStyles: {
        ...(prev.textStyles || {}),
        [key]: next,
      },
    }));
  };

  const updateExhibitTextStyle = (key: string, next: TextStyleConfig) => {
    setEditingExhibit((prev) =>
      prev
        ? {
            ...prev,
            textStyles: {
              ...(prev.textStyles || {}),
              [key]: next,
            },
          }
        : null
    );
  };

  const handleAddCustomFieldDef = () => {
    const label = newFieldLabel.trim();
    if (!label) return;
    if (draftSettings.customFieldDefs.length >= 15) {
      setStatusMessage({ type: 'err', text: 'Tối đa 15 trường dữ liệu tùy chỉnh.' });
      return;
    }
    const key =
      label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || `field_${Date.now()}`;

    if (draftSettings.customFieldDefs.some((d) => d.key === key)) {
      setStatusMessage({ type: 'err', text: 'Trường dữ liệu này đã tồn tại.' });
      return;
    }
    setDraftSettings((prev) => ({
      ...prev,
      customFieldDefs: [
        ...prev.customFieldDefs,
        {
          key,
          label,
          fontSize: newFieldStyle.fontSize,
          color: newFieldStyle.color,
        },
      ],
    }));
    setNewFieldLabel('');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setStatusMessage(null);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ currentPasscode: currentPwd, newPasscode: newPwd }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({ type: 'err', text: data.error || 'Đổi mật khẩu thất bại.' });
        return;
      }
      setCurrentPwd('');
      setNewPwd('');
      setStatusMessage({ type: 'ok', text: 'Đã cập nhật mật khẩu quản trị thành công.' });
    } catch {
      setStatusMessage({ type: 'err', text: 'Lỗi kết nối máy chủ.' });
    }
  };

  const handleRequestResetVisitStats = () => {
    if (!firebaseUser) {
      setStatusMessage({
        type: 'err',
        text: 'Vui lòng đăng nhập tài khoản Google chủ sở hữu để reset lượt tham quan.',
      });
      return;
    }
    setConfirmState({
      open: true,
      title: 'Reset toàn bộ số lượng tham quan?',
      message:
        'Toàn bộ bộ đếm trên Bảng LED Đại sảnh (Tổng lượt vào, Phòng Tranh, Phòng Thiết bị, Phòng Ảnh, Xem 3D 360°) và thống kê từng ngày sẽ được đưa về 0. Bạn có chắc muốn tiếp tục?',
      danger: true,
      confirmLabel: 'Xác nhận reset',
      onConfirm: async () => {
        setResettingStats(true);
        try {
          await resetAllVisitStats();
          setStatusMessage({
            type: 'ok',
            text: 'Đã reset toàn bộ số lượng tham quan trên Đại sảnh & Quản trị về 0.',
          });
        } finally {
          setResettingStats(false);
        }
      },
    });
  };

  const handleExecuteConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Thao tác thất bại.',
      });
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const quotaPct =
    quota && !quota.isUnlimited && quota.limit > 0
      ? Math.min(100, Math.round((quota.usage / quota.limit) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Trang Quản trị Bảo tàng HTV"
    >
      <div className="museum-gloss-surface flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-amber-500/30 text-stone-100">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 border-b border-amber-500/20 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-950/50 text-amber-300">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-semibold text-amber-100">
                Quản trị Bảo tàng Thiết bị Cổ HTV
              </h2>
              <p className="text-xs text-stone-400">
                Quản lý mô hình .glb trên Google Drive · Thiết bị · Giao diện & Nhạc nền
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-stone-400 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Đóng quản trị"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Password Lock Screen */}
        {!adminToken ? (
          <div className="flex flex-1 items-center justify-center p-6 sm:p-10">
            <form
              onSubmit={handlePasswordSubmit}
              className="w-full max-w-md rounded-xl border border-amber-500/25 bg-[#1a1512] p-7 shadow-2xl"
            >
              <div className="flex items-center gap-2.5 text-amber-300">
                <KeyRound className="h-5 w-5" />
                <span className="text-xs font-semibold uppercase tracking-widest">
                  {requiresClaim ? 'Thiết lập lần đầu' : 'Xác thực Quản trị viên'}
                </span>
              </div>

              <h3 className="font-editorial mt-2 text-3xl font-semibold text-amber-50">
                {requiresClaim ? 'Tạo mật khẩu quản trị' : 'Mở khóa trang Quản trị'}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-stone-400">
                {!backendAvailable
                  ? 'Trang web đang chạy ở chế độ Web Tĩnh miễn phí (Firebase Hosting / Vercel). Bấm nút bên dưới để mở khóa Quản trị & kết nối Google Drive bằng tài khoản Google chủ sở hữu.'
                  : requiresClaim
                  ? 'Hệ thống chưa có mật khẩu mặc định. Hãy tự nhập mật khẩu bạn muốn đặt (tối thiểu 6 ký tự), hoặc bấm mở khóa trực tiếp bằng tài khoản Google chủ sở hữu bên dưới.'
                  : 'Nhập mật khẩu quản trị bạn đã đặt (hoặc biến ADMIN_PASSCODE trong Secrets), hoặc mở khóa nhanh bằng tài khoản Google chủ sở hữu.'}
              </p>

              <div className="mt-5 space-y-4">
                {backendAvailable && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Mật khẩu quản trị</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={passcodeInput}
                        onChange={(e) => setPasscodeInput(e.target.value)}
                        placeholder="Nhập mật khẩu (tối thiểu 6 ký tự)"
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-500"
                      />
                    </div>

                    {requiresClaim && (
                      <div>
                        <label className="block text-xs font-medium text-stone-300">Xác nhận mật khẩu</label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={confirmPasscodeInput}
                          onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                          placeholder="Nhập lại mật khẩu"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-500"
                        />
                      </div>
                    )}
                  </>
                )}

                {authError && (
                  <p className="rounded-lg border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-200">
                    {authError}
                  </p>
                )}

                {backendAvailable && (
                  <>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="museum-gold-sheen w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-stone-950 transition-opacity disabled:opacity-60"
                    >
                      {authLoading
                        ? 'Đang xác thực...'
                        : requiresClaim
                        ? 'Thiết lập mật khẩu & Mở khóa'
                        : 'Mở khóa bằng mật khẩu'}
                    </button>

                    <div className="relative flex items-center py-1">
                      <div className="flex-grow border-t border-stone-800" />
                      <span className="mx-3 shrink text-[11px] text-stone-500">hoặc</span>
                      <div className="flex-grow border-t border-stone-800" />
                    </div>
                  </>
                )}

                <button
                  type="button"
                  onClick={handleGoogleOwnerUnlock}
                  disabled={authLoading}
                  className="gsi-material-button w-full"
                >
                  <div className="gsi-material-button-state"></div>
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        ></path>
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        ></path>
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        ></path>
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        ></path>
                        <path fill="none" d="M0 0h48v48H0z"></path>
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      Mở khóa bằng Google Chủ sở hữu
                    </span>
                  </div>
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Google Drive & Cloud Connection Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 bg-[#181411] px-6 py-3">
              <div className="flex flex-wrap items-center gap-3">
                {firebaseUser && driveToken ? (
                  <>
                    <span className="text-xs text-stone-300">
                      Tài khoản Google Drive:{' '}
                      <strong className="text-amber-200">{firebaseUser.email}</strong>
                    </span>
                    {quota && !quota.isUnlimited && (
                      <span className="font-tabular text-xs text-stone-400">
                        · Còn trống <strong className="text-emerald-300">{formatBytes(quota.remaining)}</strong> /{' '}
                        {formatBytes(quota.limit)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleGoogleDisconnect}
                      className="flex items-center gap-1 rounded-md border border-stone-700 px-2.5 py-1 text-xs text-stone-300 hover:bg-stone-800"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Đăng xuất Google</span>
                    </button>
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleGoogleConnect}
                      className="gsi-material-button"
                    >
                      <div className="gsi-material-button-state"></div>
                      <div className="gsi-material-button-content-wrapper">
                        <div className="gsi-material-button-icon">
                          <svg
                            version="1.1"
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 48 48"
                            style={{ display: 'block' }}
                          >
                            <path
                              fill="#EA4335"
                              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                            ></path>
                            <path
                              fill="#4285F4"
                              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                            ></path>
                            <path
                              fill="#FBBC05"
                              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                            ></path>
                            <path
                              fill="#34A853"
                              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                            ></path>
                            <path fill="none" d="M0 0h48v48H0z"></path>
                          </svg>
                        </div>
                        <span className="gsi-material-button-contents">Sign in with Google</span>
                      </div>
                    </button>
                    <span className="text-xs text-stone-400">
                      Kết nối Google Drive để tải lên mô hình .glb, kiểm tra dung lượng & lưu lên đám mây
                    </span>
                  </div>
                )}
              </div>

              {firebaseUser && (!settingsInCloud || !exhibitsInCloud) && (
                <button
                  type="button"
                  onClick={handleSeedCloud}
                  disabled={savingExhibit}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/70"
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>Đồng bộ bộ mẫu lên Đám mây</span>
                </button>
              )}
            </div>

            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-stone-800 bg-[#14110e] px-6 pt-2">
              {(
                [
                  { id: 'exhibits', label: 'Thiết bị & Mô hình 3D', icon: Layers },
                  { id: 'paintings', label: 'Tranh Triển lãm & Đại sảnh', icon: Frame },
                  {
                    id: 'guestbook',
                    label: `Ảnh khách tham quan (${guestbookEntries.length})`,
                    icon: Camera,
                  },
                  { id: 'lighting', label: 'Đánh đèn & Ánh sáng 3D', icon: Sun },
                  { id: 'vitrine-lighting', label: 'Ánh sáng Tủ kính Đại sảnh', icon: Sparkles },
                  { id: 'analytics', label: 'Lượt truy cập', icon: BarChart3 },
                  { id: 'drive', label: 'Dung lượng Google Drive', icon: HardDrive },
                  { id: 'branding', label: 'Giao diện, Sảnh 3D & Nhạc nền', icon: Palette },
                  { id: 'fields', label: 'Thêm trường dữ liệu', icon: Plus },
                  { id: 'security', label: 'Mật khẩu & Truy cập Di động', icon: Smartphone },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'border-amber-400 text-amber-200'
                        : 'border-transparent text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Google Drive API Activation Banner */}
            {driveActivationUrl && (
              <div className="mx-6 mt-4 rounded-xl border border-amber-500/40 bg-amber-950/50 p-4 text-xs text-amber-100">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-semibold text-amber-200">
                      Cần bật Google Drive API cho dự án Google Cloud (chỉ làm 1 lần)
                    </p>
                    <p className="text-stone-300">
                      Bấm nút bên phải để mở trang Google Cloud Console và nhấn <strong>Enable (Bật)</strong> cho Google Drive API, sau đó đợi khoảng 30 giây rồi bấm <strong>Kiểm tra lại</strong>.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={driveActivationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="museum-gold-sheen rounded-lg px-3.5 py-2 text-xs font-semibold text-stone-950 whitespace-nowrap"
                    >
                      Bật Google Drive API
                    </a>
                    {driveToken && (
                      <button
                        type="button"
                        onClick={() => void refreshDriveStatus(driveToken)}
                        disabled={driveBusy}
                        className="rounded-lg border border-amber-500/40 bg-black/40 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-black/60 whitespace-nowrap"
                      >
                        {driveBusy ? 'Đang kiểm tra...' : 'Kiểm tra lại'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Status Banner */}
            {statusMessage && (
              <div
                className={`mx-6 mt-4 flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
                  statusMessage.type === 'ok'
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
                    : 'border-red-500/40 bg-red-950/60 text-red-200'
                }`}
              >
                <span>{statusMessage.text}</span>
                <button
                  type="button"
                  onClick={() => setStatusMessage(null)}
                  className="ml-4 text-current opacity-70 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Main Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-6">
              {/* TAB 1: EXHIBITS */}
              {activeTab === 'exhibits' && !editingExhibit && (
                <div className="space-y-5">
                  {/* Quick 2-Option Maintenance Mode Toggle while adding exhibits */}
                  <div className="rounded-xl border border-amber-500/30 bg-[#1a1511] p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="flex items-center gap-2 text-sm font-semibold text-amber-100">
                          <ShieldAlert className="h-4 w-4 text-amber-400" />
                          <span>Trạng thái mở cửa Bảo tàng (trong lúc thêm thiết bị)</span>
                        </h4>
                        <p className="mt-0.5 text-xs text-stone-400">
                          Chọn 1 trong 2 tùy chọn để tạm khóa trang bảo trì hoặc cho mọi người vào tham quan tự do.
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                          draftSettings.maintenanceMode
                            ? 'border border-amber-500/40 bg-amber-950/70 text-amber-200'
                            : 'border border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                        }`}
                      >
                        {draftSettings.maintenanceMode ? 'Đang bật Bảo trì' : 'Đang mở cửa tự do'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleSetMaintenanceMode(true)}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all disabled:opacity-60 ${
                          draftSettings.maintenanceMode
                            ? 'border-amber-400 bg-amber-950/50 shadow-lg'
                            : 'border-stone-800 bg-black/35 hover:border-amber-500/40'
                        }`}
                      >
                        <Lock
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            draftSettings.maintenanceMode ? 'text-amber-300' : 'text-stone-400'
                          }`}
                        />
                        <div>
                          <p className="text-xs font-semibold text-amber-100">
                            1. Bật chế độ Bảo trì (Khóa tạm thời)
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-stone-400">
                            Hiện bảng &ldquo;Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì&rdquo; và yêu cầu mật khẩu bảo trì để vào trang.
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleSetMaintenanceMode(false)}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all disabled:opacity-60 ${
                          !draftSettings.maintenanceMode
                            ? 'border-emerald-400 bg-emerald-950/40 shadow-lg'
                            : 'border-stone-800 bg-black/35 hover:border-emerald-500/40'
                        }`}
                      >
                        <Unlock
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            !draftSettings.maintenanceMode ? 'text-emerald-300' : 'text-stone-400'
                          }`}
                        />
                        <div>
                          <p className="text-xs font-semibold text-emerald-100">
                            2. Cho mọi người vào tham quan bình thường
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-stone-400">
                            Tắt thông báo bảo trì để tất cả khách truy cập vào tham quan bảo tàng trực tiếp.
                          </p>
                        </div>
                      </button>
                    </div>

                    {draftSettings.maintenanceMode && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          maxLength={300}
                          value={draftSettings.maintenanceMessage || ''}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              maintenanceMessage: e.target.value,
                            })
                          }
                          placeholder="Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì"
                          className="min-w-[240px] flex-1 rounded-lg border border-stone-700 bg-black/50 px-3 py-1.5 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          disabled={savingSettings}
                          onClick={() =>
                            void handleSetMaintenanceMode(true, draftSettings.maintenanceMessage)
                          }
                          className="rounded-lg border border-amber-500/40 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/70 whitespace-nowrap"
                        >
                          Lưu nội dung thông báo
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                        Danh sách thiết bị trưng bày ({exhibits.length})
                      </h3>
                      <p className="text-xs text-stone-400">
                        Thêm thiết bị mới, tải lên file .glb nén và tùy chỉnh tranh treo xung quanh trong không gian 3D.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsNewExhibit(true);
                        setEditingExhibit(
                          EMPTY_EXHIBIT(
                            draftSettings.customFieldDefs,
                            exhibits.length + 1,
                            firebaseUser?.uid || 'admin'
                          )
                        );
                      }}
                      className="museum-gold-sheen flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold text-stone-950 whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Thêm thiết bị mới</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {exhibits.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col overflow-hidden rounded-xl border border-stone-800 bg-[#1a1613]"
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-stone-900">
                          <img
                            src={resolveDriveMediaUrl(item.thumbnailUrl)}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                          {(item.lobbyVitrineSlot === 1 ||
                            item.lobbyVitrineSlot === 2 ||
                            item.lobbyVitrineSlot === 3) && (
                            <span className="absolute left-2.5 top-2.5 rounded-md border border-amber-400/50 bg-stone-950/90 px-2 py-0.5 text-[10px] font-semibold text-amber-200 shadow">
                              Lồng kính Đại sảnh · Vị trí {item.lobbyVitrineSlot}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col p-4">
                          <p className="font-tabular text-[11px] text-amber-400">
                            {item.accessionCode} · {item.category}
                          </p>
                          <h4 className="font-editorial mt-1 text-xl font-semibold text-stone-100">
                            {item.title}
                          </h4>
                          <p className="mt-1 line-clamp-2 text-xs text-stone-400">{item.description}</p>
                          <p className="mt-2 font-tabular text-[11px] text-stone-500">
                            {item.glbFileName
                              ? `GLB: ${item.glbFileName} (${formatBytes(item.glbFileSize)})`
                              : item.glbUrl
                              ? 'GLB: Liên kết ngoài'
                              : item.turntableVideoUrl
                              ? `Video xoay 360°: ${item.turntableFileName || 'Giả lập 3D MP4'}`
                              : `Mô hình 3D mẫu (${item.proceduralModelKey})`}
                          </p>

                          <div className="mt-3 rounded-lg border border-stone-800/90 bg-black/35 p-2">
                            <label className="block text-[10px] font-medium text-amber-200/90">
                              Đặt vào Lồng kính Đại sảnh
                            </label>
                            <select
                              value={String(item.lobbyVitrineSlot || 0)}
                              disabled={updatingVitrineId === item.id}
                              onChange={(e) => {
                                const nextSlot = Number(e.target.value) as 0 | 1 | 2 | 3;
                                void handleQuickAssignVitrineSlot(item, nextSlot);
                              }}
                              className="mt-1 w-full rounded border border-stone-700 bg-black/60 px-2 py-1 text-[11px] text-stone-100 outline-none focus:border-amber-500 disabled:opacity-60"
                            >
                              <option value="0">Không đặt trong lồng kính</option>
                              <option value="1">Vị trí 1 (Bên trái lồng kính)</option>
                              <option value="2">Vị trí 2 (Trung tâm lồng kính)</option>
                              <option value="3">Vị trí 3 (Bên phải lồng kính)</option>
                            </select>
                          </div>

                          <div className="mt-3 flex items-center gap-2 pt-2 border-t border-stone-800">
                            <button
                              type="button"
                              onClick={() => {
                                setIsNewExhibit(false);
                                // Merge any newly added global custom fields while preserving text styles
                                const existingMap = new Map(item.customFields.map((c) => [c.key, c]));
                                const mergedFields = draftSettings.customFieldDefs.map((def) => {
                                  const prevField = existingMap.get(def.key);
                                  return {
                                    key: def.key,
                                    label: def.label,
                                    value: prevField?.value || '',
                                    fontSize: prevField?.fontSize ?? def.fontSize,
                                    color: prevField?.color ?? def.color,
                                  };
                                });
                                const extUrl = getExhibitExternal3dUrl(item);
                                const ttOffset = getExhibitTurntableOffset(item);
                                const wearPct = getExhibitVintageWear(item);
                                const scratchPct = getExhibitScratchLevel(item);
                                const vitrineScale = getExhibitVitrineScale(item);
                                let nextFields = extUrl
                                  ? setExhibitExternal3dUrl(mergedFields, extUrl)
                                  : mergedFields;
                                if (ttOffset.x !== 0 || ttOffset.y !== 0) {
                                  nextFields = setExhibitTurntableOffset(
                                    nextFields,
                                    ttOffset.x,
                                    ttOffset.y
                                  );
                                }
                                if (wearPct > 0) {
                                  nextFields = setExhibitVintageWear(nextFields, wearPct);
                                }
                                if (scratchPct > 0) {
                                  nextFields = setExhibitScratchLevel(nextFields, scratchPct);
                                }
                                if (vitrineScale !== null) {
                                  nextFields = setExhibitVitrineScale(nextFields, vitrineScale);
                                }
                                setEditingExhibit({ ...item, customFields: nextFields });
                              }}
                              className="flex-1 rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60"
                            >
                              Chỉnh sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDeleteExhibit(item)}
                              className="rounded-lg border border-red-500/30 bg-red-950/40 p-1.5 text-red-300 hover:bg-red-900/60"
                              aria-label={`Xóa ${item.title}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* EXHIBIT EDITOR FORM */}
              {activeTab === 'exhibits' && editingExhibit && (
                <form onSubmit={handleSaveExhibit} className="space-y-6">
                  <div className="flex items-center justify-between border-b border-stone-800 pb-3">
                    <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                      {isNewExhibit ? 'Thêm thiết bị mới vào Bảo tàng' : `Chỉnh sửa: ${editingExhibit.title}`}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingExhibit(null)}
                      className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
                    >
                      Quay lại danh sách
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Tên thiết bị *</label>
                      <input
                        type="text"
                        required
                        maxLength={140}
                        value={editingExhibit.title}
                        onChange={(e) => setEditingExhibit({ ...editingExhibit, title: e.target.value })}
                        placeholder="Ví dụ: Máy quay Truyền hình Sony BVP-300"
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={editingExhibit.textStyles?.title}
                        defaultSize={30}
                        defaultColor="#FAEBC2"
                        minSize={14}
                        maxSize={48}
                        onChange={(next) => updateExhibitTextStyle('title', next)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Mã hiện vật *</label>
                      <input
                        type="text"
                        required
                        maxLength={48}
                        value={editingExhibit.accessionCode}
                        onChange={(e) =>
                          setEditingExhibit({ ...editingExhibit, accessionCode: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 font-tabular text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={editingExhibit.textStyles?.accessionCode}
                        defaultSize={22}
                        defaultColor="#3C290C"
                        minSize={10}
                        maxSize={36}
                        onChange={(next) => updateExhibitTextStyle('accessionCode', next)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Danh mục</label>
                      <select
                        value={editingExhibit.category}
                        onChange={(e) => setEditingExhibit({ ...editingExhibit, category: e.target.value })}
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      >
                        <option value="Truyền hình">Truyền hình</option>
                        <option value="Phát thanh">Phát thanh</option>
                        <option value="Ghi âm & Băng từ">Ghi âm & Băng từ</option>
                        <option value="Truyền dẫn">Truyền dẫn</option>
                        <option value="Khác">Khác</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Niên đại / Thời kỳ</label>
                      <input
                        type="text"
                        maxLength={64}
                        value={editingExhibit.era}
                        onChange={(e) => setEditingExhibit({ ...editingExhibit, era: e.target.value })}
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        label="Cỡ & màu thông số"
                        value={editingExhibit.textStyles?.meta}
                        defaultSize={19}
                        defaultColor="#E0B35A"
                        minSize={10}
                        maxSize={32}
                        onChange={(next) => updateExhibitTextStyle('meta', next)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Hãng chế tạo</label>
                      <input
                        type="text"
                        maxLength={120}
                        value={editingExhibit.manufacturer}
                        onChange={(e) =>
                          setEditingExhibit({ ...editingExhibit, manufacturer: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        label="Cỡ & màu hãng"
                        value={editingExhibit.textStyles?.meta}
                        defaultSize={19}
                        defaultColor="#E0B35A"
                        minSize={10}
                        maxSize={32}
                        onChange={(next) => updateExhibitTextStyle('meta', next)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Thứ tự hiển thị</label>
                      <input
                        type="number"
                        value={editingExhibit.orderIndex}
                        onChange={(e) =>
                          setEditingExhibit({ ...editingExhibit, orderIndex: Number(e.target.value) || 0 })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 font-tabular text-sm text-white outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-300">Mô tả lịch sử & thông số</label>
                    <textarea
                      rows={3}
                      maxLength={4000}
                      value={editingExhibit.description}
                      onChange={(e) => setEditingExhibit({ ...editingExhibit, description: e.target.value })}
                      className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                    />
                    <TextStyleControl
                      value={editingExhibit.textStyles?.description}
                      defaultSize={14}
                      defaultColor="#E7E5E4"
                      minSize={11}
                      maxSize={28}
                      onChange={(next) => updateExhibitTextStyle('description', next)}
                    />
                  </div>

                  {/* GLB 3D Model Upload to Google Drive */}
                  <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-amber-200">
                          Mô hình 3D (.GLB đã nén Draco / Meshopt) trên Google Drive
                        </h4>
                        <p className="text-xs text-stone-400">
                          Tệp tải lên sẽ được lưu vào thư mục HTV_Museum_Assets trên Google Drive và bật quyền xem công khai để điện thoại khách tham quan mở được ngay cả khi bạn tắt máy tính.
                        </p>
                      </div>
                      <label className="museum-gold-sheen flex cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 whitespace-nowrap">
                        <Upload className="h-4 w-4" />
                        <span>Tải file .GLB lên Google Drive</span>
                        <input
                          type="file"
                          accept=".glb,model/gltf-binary"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleUploadGlbToDrive(f);
                          }}
                        />
                      </label>
                    </div>

                    {uploadPercent !== null && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs text-amber-200">
                          <span>Đang tải tệp lên Google Drive...</span>
                          <span className="font-tabular">{uploadPercent}%</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
                          <div
                            className="museum-gold-sheen h-full transition-all"
                            style={{ width: `${uploadPercent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="block text-xs text-stone-400">
                          Đường dẫn / Link Google Drive (.glb)
                        </label>
                        <input
                          type="text"
                          value={editingExhibit.glbUrl}
                          onChange={(e) => setEditingExhibit({ ...editingExhibit, glbUrl: e.target.value })}
                          placeholder="Tự động điền sau khi tải lên hoặc dán link Google Drive"
                          className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 font-tabular text-xs text-white outline-none focus:border-amber-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-stone-400">
                          Mô hình 3D dự phòng (nếu chưa tải .glb)
                        </label>
                        <select
                          value={editingExhibit.proceduralModelKey}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              proceduralModelKey: e.target.value as MuseumExhibit['proceduralModelKey'],
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                        >
                          <option value="camera">Máy quay Studio Cổ điển</option>
                          <option value="microphone">Micro Ribbon Phát thanh</option>
                          <option value="recorder">Đầu Ghi Băng Từ</option>
                          <option value="none">Chỉ dùng file .GLB / Video tải lên</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* 360° Turntable MP4 Video (only when no .GLB file is provided) */}
                  {!editingExhibit.glbUrl.trim() ? (
                    <div className="rounded-xl border border-emerald-500/25 bg-black/30 p-5 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-emerald-200">
                            Video xoay 360° giả lập 3D (.MP4 — dùng khi không có file .GLB)
                          </h4>
                          <p className="mt-0.5 text-xs text-stone-400">
                            Quay 1 vòng xoay 360° (khoảng 6–12 giây) rồi tải file .MP4 lên đây. Khi không có .GLB, khách tham quan vẫn kéo chuột trái/phải để xoay mượt 360° như 3D thật.
                          </p>
                        </div>
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/60 px-4 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-900/70 whitespace-nowrap">
                          <Upload className="h-4 w-4" />
                          <span>Tải Video 360° (.MP4)</span>
                          <input
                            type="file"
                            accept="video/mp4,video/webm,video/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void handleUploadTurntableVideoToDrive(f);
                            }}
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="block text-xs text-stone-400">
                              Đường dẫn Video xoay 360° (.mp4)
                            </label>
                            {editingExhibit.turntableVideoUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    turntableVideoUrl: '',
                                    turntableDriveId: '',
                                    turntableFileName: '',
                                    turntableFileSize: 0,
                                  })
                                }
                                className="text-[11px] text-red-300 hover:text-red-200"
                              >
                                Xóa video 360°
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            maxLength={1000}
                            value={editingExhibit.turntableVideoUrl || ''}
                            onChange={(e) =>
                              setEditingExhibit({
                                ...editingExhibit,
                                turntableVideoUrl: e.target.value,
                              })
                            }
                            placeholder="Tải file .mp4 bằng nút bên trên hoặc dán link Google Drive"
                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 font-tabular text-xs text-white outline-none focus:border-emerald-500"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-stone-400">
                            Cắt viền xung quanh (loại bỏ thanh công cụ nếu lỡ dính vào video)
                          </label>
                          <select
                            value={String(editingExhibit.turntableCropMargin || 0)}
                            onChange={(e) =>
                              setEditingExhibit({
                                ...editingExhibit,
                                turntableCropMargin: parseFloat(e.target.value) || 0,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                          >
                            <option value="0">Không cắt viền (0% — video đã crop sẵn gọn)</option>
                            <option value="0.08">Cắt nhẹ 4 cạnh (8%)</option>
                            <option value="0.14">Cắt vừa bỏ thanh nút (14%)</option>
                            <option value="0.2">Cắt sâu vào giữa vật thể (20%)</option>
                          </select>
                        </div>
                      </div>

                      <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-stone-800 bg-black/40 p-3 text-xs text-stone-200 hover:border-emerald-500/40">
                        <input
                          type="checkbox"
                          checked={Boolean(editingExhibit.turntableChromaRemove)}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              turntableChromaRemove: e.target.checked,
                            })
                          }
                          className="h-4 w-4 accent-emerald-500"
                        />
                        <span>
                          <strong className="text-emerald-200">
                            Tự động tách nền đồng màu (hòa vật thể vào nền tối bảo tàng)
                          </strong>
                          <span className="block text-[11px] text-stone-400">
                            Bật tùy chọn này nếu bạn quay trên nền trơn (xám tối hoặc đen) để làm nổi bật hiện vật không bị viền khung video.
                          </span>
                        </span>
                      </label>

                      {/* MP4 Scale & Position Controls on Rotating Pedestal */}
                      {(() => {
                        const curScale = Math.min(
                          2.5,
                          Math.max(0.3, Number(editingExhibit.modelScale) || 1)
                        );
                        const curOffset = getExhibitTurntableOffset(editingExhibit);
                        const isPosModified =
                          curScale !== 1 || curOffset.x !== 0 || curOffset.y !== 0;
                        return (
                          <div className="rounded-lg border border-emerald-500/25 bg-black/45 p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <h5 className="text-xs font-semibold text-emerald-200">
                                  Kích thước &amp; Vị trí thiết bị trên bục xoay (.MP4)
                                </h5>
                                <p className="text-[11px] text-stone-400">
                                  Nếu thiết bị bị nổi cao hơn bục xoay, tăng thanh <strong className="text-stone-200">Lên / Xuống (+)</strong> để hạ thiết bị sát xuống vòng tròn sáng.
                                </p>
                              </div>
                              {isPosModified && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      modelScale: 1,
                                      customFields: setExhibitTurntableOffset(
                                        editingExhibit.customFields,
                                        0,
                                        0
                                      ),
                                    })
                                  }
                                  className="rounded border border-stone-700 px-2 py-0.5 text-[10px] text-stone-300 hover:bg-stone-800 whitespace-nowrap"
                                >
                                  Đặt lại mặc định
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-stone-300">Kích thước (Size)</span>
                                  <span className="font-tabular text-emerald-300">
                                    {Math.round(curScale * 100)}%
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={0.3}
                                  max={2.5}
                                  step={0.05}
                                  value={curScale}
                                  onChange={(e) =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      modelScale: Math.min(
                                        2.5,
                                        Math.max(0.3, Math.round(Number(e.target.value) * 100) / 100)
                                      ),
                                    })
                                  }
                                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-emerald-400"
                                />
                              </div>

                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-stone-300">Lên / Xuống (Y)</span>
                                  <span className="font-tabular text-emerald-300">
                                    {curOffset.y > 0 ? `+${Math.round(curOffset.y * 100)}% ↓` : curOffset.y < 0 ? `${Math.round(curOffset.y * 100)}% ↑` : '0%'}
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={-0.35}
                                  max={0.35}
                                  step={0.01}
                                  value={curOffset.y}
                                  onChange={(e) =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitTurntableOffset(
                                        editingExhibit.customFields,
                                        curOffset.x,
                                        Number(e.target.value)
                                      ),
                                    })
                                  }
                                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-emerald-400"
                                />
                              </div>

                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-stone-300">Trái / Phải (X)</span>
                                  <span className="font-tabular text-emerald-300">
                                    {curOffset.x > 0 ? `+${Math.round(curOffset.x * 100)}% →` : curOffset.x < 0 ? `${Math.round(curOffset.x * 100)}% ←` : '0%'}
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={-0.35}
                                  max={0.35}
                                  step={0.01}
                                  value={curOffset.x}
                                  onChange={(e) =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitTurntableOffset(
                                        editingExhibit.customFields,
                                        Number(e.target.value),
                                        curOffset.y
                                      ),
                                    })
                                  }
                                  className="mt-1.5 h-1.5 w-full cursor-pointer accent-emerald-400"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Optional External 3D Link (Tripo3D / Sketchfab) */}
                      <div className="mt-2 rounded-lg border border-amber-500/25 bg-black/45 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ExternalLink className="h-4 w-4 text-amber-300" />
                            <h5 className="text-xs font-semibold text-amber-200">
                              Link mô hình 3D ngoài (Tripo3D / Sketchfab)
                            </h5>
                          </div>
                          {getExhibitExternal3dUrl(editingExhibit) && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingExhibit({
                                  ...editingExhibit,
                                  customFields: setExhibitExternal3dUrl(
                                    editingExhibit.customFields,
                                    ''
                                  ),
                                })
                              }
                              className="text-[11px] text-red-300 hover:text-red-200"
                            >
                              Xóa link 3D
                            </button>
                          )}
                        </div>
                        <input
                          type="url"
                          maxLength={300}
                          value={
                            editingExhibit.customFields.find(
                              (cf) => cf.key === EXTERNAL_3D_FIELD_KEY
                            )?.value || ''
                          }
                          onChange={(e) => {
                            const raw = e.target.value;
                            const without = editingExhibit.customFields.filter(
                              (cf) => cf.key !== EXTERNAL_3D_FIELD_KEY
                            );
                            const next = raw.trim()
                              ? [
                                  ...without.slice(0, 14),
                                  {
                                    key: EXTERNAL_3D_FIELD_KEY,
                                    label: 'External 3D Link',
                                    value: raw,
                                  },
                                ]
                              : without;
                            setEditingExhibit({
                              ...editingExhibit,
                              customFields: next,
                            });
                          }}
                          placeholder="Dán link https://studio.tripo3d.ai/3d-model/... hoặc https://sketchfab.com/3d-models/..."
                          className="w-full rounded-lg border border-stone-700 bg-black/60 px-3 py-2 font-tabular text-xs text-white outline-none focus:border-amber-500"
                        />
                        {(() => {
                          const rawExt =
                            editingExhibit.customFields.find(
                              (cf) => cf.key === EXTERNAL_3D_FIELD_KEY
                            )?.value || '';
                          const extInfo = classifyExternal3dUrl(rawExt);
                          if (extInfo?.kind === 'sketchfab') {
                            return (
                              <p className="text-[11px] text-emerald-300">
                                Đã nhận diện link Sketchfab — hệ thống sẽ nhúng trực tiếp trình xem 3D sạch gọn (ẩn thông tin thừa) ngay trong phòng trưng bày.
                              </p>
                            );
                          }
                          if (extInfo?.kind === 'tripo') {
                            return (
                              <p className="text-[11px] leading-relaxed text-amber-200/90">
                                Lưu ý kỹ thuật: Máy chủ Tripo3D chặn nhúng iframe (bảo mật SAMEORIGIN &amp; Cloudflare) nên không thể cắt/nhúng trực tiếp trang Tripo3D vào khung web. Bảo tàng sẽ hiển thị nút mở xem 3D gốc trên Tripo3D cho khách; nếu muốn xoay 3D sạch không dính chữ Tripo3D ngay trong bảo tàng, bạn hãy quay màn hình 1 vòng (6–10 giây) rồi tải file .MP4 lên ô Video 360° phía trên và bật cắt viền 14–20%.
                              </p>
                            );
                          }
                          return (
                            <p className="text-[11px] text-stone-400">
                              Hỗ trợ nhúng trực tiếp link <strong className="text-stone-200">Sketchfab</strong>; với <strong className="text-stone-200">Tripo3D</strong> (do Tripo chặn iframe), khách sẽ thấy nút mở mô hình gốc ở tab mới hoặc bạn quay nhanh clip .MP4 8 giây tải lên mục trên để cắt viền sạch.
                            </p>
                          );
                        })()}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-black/25 px-4 py-3 text-xs text-stone-400">
                      <span>
                        Thiết bị đang sử dụng mô hình <strong className="text-amber-200">.GLB</strong> (xoay 3D &amp; phòng trưng bày bình thường). Xóa đường dẫn .GLB ở trên nếu muốn dùng Video MP4 xoay 360°.
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingExhibit({
                            ...editingExhibit,
                            glbUrl: '',
                            glbDriveId: '',
                            glbFileName: '',
                            glbFileSize: 0,
                          })
                        }
                        className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1 text-[11px] font-medium text-stone-200 hover:bg-stone-800 whitespace-nowrap"
                      >
                        Xóa .GLB để dùng Video 360°
                      </button>
                    </div>
                  )}

                  {/* Equipment Scale Control (.GLB & .MP4) */}
                  <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <Maximize2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <div>
                          <h4 className="text-sm font-semibold text-amber-200">
                            Tỷ lệ kích thước hiển thị thiết bị (.GLB / .MP4)
                          </h4>
                          <p className="mt-0.5 text-xs text-stone-400">
                            Thu nhỏ hoặc phóng to thiết bị khi hiển thị trong phòng xoay 360° (cả mô hình 3D .GLB và video xoay .MP4) cũng như trong lồng kính Đại sảnh.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg border border-amber-500/35 bg-amber-950/50 px-2.5 py-1 font-tabular text-xs font-semibold text-amber-200">
                          {Math.round((editingExhibit.modelScale ?? 1) * 100)}% ({(editingExhibit.modelScale ?? 1).toFixed(2)}x)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingExhibit({
                              ...editingExhibit,
                              modelScale: 1,
                            })
                          }
                          className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:bg-stone-800"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Mặc định 100%</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_130px] md:items-center">
                      <div className="space-y-1.5">
                        <input
                          type="range"
                          min={0.3}
                          max={2.5}
                          step={0.05}
                          value={editingExhibit.modelScale ?? 1}
                          onChange={(e) => {
                            const next = Math.min(2.5, Math.max(0.3, parseFloat(e.target.value) || 1));
                            setEditingExhibit({
                              ...editingExhibit,
                              modelScale: Math.round(next * 100) / 100,
                            });
                          }}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                        <div className="flex justify-between font-tabular text-[11px] text-stone-500">
                          <span>30% (Nhỏ gọn)</span>
                          <span>100% (Chuẩn)</span>
                          <span>250% (Phóng đại)</span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-stone-400">
                          Hệ số tỷ lệ (0.3 – 2.5)
                        </label>
                        <input
                          type="number"
                          min={0.3}
                          max={2.5}
                          step={0.05}
                          value={editingExhibit.modelScale ?? 1}
                          onChange={(e) => {
                            const parsed = parseFloat(e.target.value);
                            if (!Number.isFinite(parsed)) return;
                            const clamped = Math.min(2.5, Math.max(0.3, Math.round(parsed * 100) / 100));
                            setEditingExhibit({
                              ...editingExhibit,
                              modelScale: clamped,
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-1.5 font-tabular text-xs text-white outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-stone-400">Chọn nhanh:</span>
                      {[0.6, 0.8, 1, 1.25, 1.5, 2].map((preset) => {
                        const active = Math.abs((editingExhibit.modelScale ?? 1) - preset) < 0.01;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setEditingExhibit({
                                ...editingExhibit,
                                modelScale: preset,
                              })
                            }
                            className={`rounded-lg border px-2.5 py-1 font-tabular text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                : 'border-stone-700 bg-stone-900/70 text-stone-300 hover:border-amber-500/40'
                            }`}
                          >
                            {Math.round(preset * 100)}%
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Vintage Wear & Independent Surface Scratches Controls */}
                  {(() => {
                    const curWear = getExhibitVintageWear(editingExhibit);
                    const curScratch = getExhibitScratchLevel(editingExhibit);
                    return (
                      <div className="space-y-4">
                        {/* Độ cũ thiết bị */}
                        <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h4 className="text-sm font-semibold text-amber-200">
                                Độ cũ thiết bị (màu patina &amp; độ lì)
                              </h4>
                              <p className="mt-0.5 text-xs text-stone-400">
                                Chỉnh sắc độ ngả ấm, oxy hóa nhẹ và độ lì bề mặt để thiết bị trông cũ theo thời gian (áp dụng cho 3D .GLB, video .MP4 và lồng kính Đại sảnh).
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg border border-amber-500/35 bg-amber-950/50 px-2.5 py-1 font-tabular text-xs font-semibold text-amber-200">
                                {curWear === 0 ? 'Mới (0%)' : `${curWear}%`}
                              </span>
                              {curWear > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitVintageWear(
                                        editingExhibit.customFields,
                                        0
                                      ),
                                    })
                                  }
                                  className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:bg-stone-800"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  <span>Đặt lại 0%</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_130px] md:items-center">
                            <div className="space-y-1.5">
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={5}
                                value={curWear}
                                onChange={(e) =>
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    customFields: setExhibitVintageWear(
                                      editingExhibit.customFields,
                                      parseInt(e.target.value, 10) || 0
                                    ),
                                  })
                                }
                                className="w-full accent-amber-400 cursor-pointer"
                              />
                              <div className="flex justify-between font-tabular text-[11px] text-stone-500">
                                <span>0% (Mới nguyên bản)</span>
                                <span>50% (Cũ vừa)</span>
                                <span>100% (Rất cổ kính)</span>
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] text-stone-400">
                                Mức độ (0 – 100%)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={5}
                                value={curWear}
                                onChange={(e) => {
                                  const parsed = parseInt(e.target.value, 10);
                                  if (!Number.isFinite(parsed)) return;
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    customFields: setExhibitVintageWear(
                                      editingExhibit.customFields,
                                      parsed
                                    ),
                                  });
                                }}
                                className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-1.5 font-tabular text-xs text-white outline-none focus:border-amber-500"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-stone-400">Chọn nhanh:</span>
                            {[
                              { label: 'Mới (0%)', value: 0 },
                              { label: 'Nhẹ (25%)', value: 25 },
                              { label: 'Vừa (50%)', value: 50 },
                              { label: 'Cổ kính (75%)', value: 75 },
                              { label: 'Rất cũ (100%)', value: 100 },
                            ].map((preset) => {
                              const active = curWear === preset.value;
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  onClick={() =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitVintageWear(
                                        editingExhibit.customFields,
                                        preset.value
                                      ),
                                    })
                                  }
                                  className={`rounded-lg border px-2.5 py-1 font-tabular text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                      : 'border-stone-700 bg-stone-900/70 text-stone-300 hover:border-amber-500/40'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Độ trầy xước thiết bị (độc lập) */}
                        <div className="rounded-xl border border-amber-500/35 bg-black/30 p-5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h4 className="text-sm font-semibold text-amber-200">
                                Độ trầy xước thiết bị (vết xước &amp; va quẹt)
                              </h4>
                              <p className="mt-0.5 text-xs text-stone-400">
                                Thêm các vết xước kim loại mảnh, vết sờn và va quẹt rõ nét lên bề mặt thiết bị — chỉnh độc lập với độ cũ (áp dụng cho 3D .GLB, video .MP4 và lồng kính Đại sảnh).
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg border border-amber-500/35 bg-amber-950/50 px-2.5 py-1 font-tabular text-xs font-semibold text-amber-200">
                                {curScratch === 0 ? 'Không xước (0%)' : `${curScratch}%`}
                              </span>
                              {curScratch > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitScratchLevel(
                                        editingExhibit.customFields,
                                        0
                                      ),
                                    })
                                  }
                                  className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:bg-stone-800"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  <span>Đặt lại 0%</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_130px] md:items-center">
                            <div className="space-y-1.5">
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={5}
                                value={curScratch}
                                onChange={(e) =>
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    customFields: setExhibitScratchLevel(
                                      editingExhibit.customFields,
                                      parseInt(e.target.value, 10) || 0
                                    ),
                                  })
                                }
                                className="w-full accent-amber-400 cursor-pointer"
                              />
                              <div className="flex justify-between font-tabular text-[11px] text-stone-500">
                                <span>0% (Không xước)</span>
                                <span>50% (Xước rõ vừa)</span>
                                <span>100% (Trầy xước nhiều)</span>
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] text-stone-400">
                                Mức độ (0 – 100%)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={5}
                                value={curScratch}
                                onChange={(e) => {
                                  const parsed = parseInt(e.target.value, 10);
                                  if (!Number.isFinite(parsed)) return;
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    customFields: setExhibitScratchLevel(
                                      editingExhibit.customFields,
                                      parsed
                                    ),
                                  });
                                }}
                                className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-1.5 font-tabular text-xs text-white outline-none focus:border-amber-500"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-stone-400">Chọn nhanh:</span>
                            {[
                              { label: 'Không xước (0%)', value: 0 },
                              { label: 'Xước nhẹ (25%)', value: 25 },
                              { label: 'Xước vừa (50%)', value: 50 },
                              { label: 'Xước nhiều (75%)', value: 75 },
                              { label: 'Rất xước (100%)', value: 100 },
                            ].map((preset) => {
                              const active = curScratch === preset.value;
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  onClick={() =>
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitScratchLevel(
                                        editingExhibit.customFields,
                                        preset.value
                                      ),
                                    })
                                  }
                                  className={`rounded-lg border px-2.5 py-1 font-tabular text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                      : 'border-stone-700 bg-stone-900/70 text-stone-300 hover:border-amber-500/40'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Initial Front-Facing Yaw Angle Control */}
                  {(() => {
                    const curYaw = getExhibitFrontYawDeg(editingExhibit);
                    return (
                      <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-semibold text-amber-200">
                              Chỉnh góc xoay trực diện khi khách bấm vào
                            </h4>
                            <p className="mt-0.5 text-xs text-stone-400">
                              Nếu thiết bị bị quay lưng hoặc lệch góc lúc mới mở, kéo thanh này để xoay mặt trước quay thẳng về phía người xem (áp dụng cho cả 3D .GLB và video 360°).
                            </p>
                          </div>
                          <span className="rounded border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 font-tabular text-xs font-semibold text-amber-200">
                            {curYaw > 0 ? `+${curYaw}°` : `${curYaw}°`}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end">
                          <div className="md:col-span-2">
                            <input
                              type="range"
                              min={-180}
                              max={180}
                              step={5}
                              value={curYaw}
                              onChange={(e) =>
                                setEditingExhibit({
                                  ...editingExhibit,
                                  customFields: setExhibitFrontYawDeg(
                                    editingExhibit.customFields,
                                    parseInt(e.target.value, 10)
                                  ),
                                })
                              }
                              className="w-full accent-amber-400"
                            />
                            <div className="mt-1 flex justify-between font-tabular text-[10px] text-stone-500">
                              <span>-180° (quay lưng)</span>
                              <span>-90°</span>
                              <span>0° (gốc)</span>
                              <span>+90°</span>
                              <span>+180°</span>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] text-stone-400">
                              Góc xoay (-180° đến +180°)
                            </label>
                            <input
                              type="number"
                              min={-180}
                              max={180}
                              step={5}
                              value={curYaw}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                if (!Number.isFinite(parsed)) return;
                                setEditingExhibit({
                                  ...editingExhibit,
                                  customFields: setExhibitFrontYawDeg(
                                    editingExhibit.customFields,
                                    parsed
                                  ),
                                });
                              }}
                              className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-1.5 font-tabular text-xs text-white outline-none focus:border-amber-500"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] text-stone-400">Chọn nhanh:</span>
                          {[
                            { label: 'Quay lưng (-180°)', value: -180 },
                            { label: 'Trái 90° (-90°)', value: -90 },
                            { label: 'Gốc (0°)', value: 0 },
                            { label: 'Phải 90° (+90°)', value: 90 },
                            { label: 'Quay sau (+180°)', value: 180 },
                          ].map((preset) => {
                            const active = curYaw === preset.value;
                            return (
                              <button
                                key={preset.value}
                                type="button"
                                onClick={() =>
                                  setEditingExhibit({
                                    ...editingExhibit,
                                    customFields: setExhibitFrontYawDeg(
                                      editingExhibit.customFields,
                                      preset.value
                                    ),
                                  })
                                }
                                className={`rounded-lg border px-2.5 py-1 font-tabular text-[11px] font-medium transition-colors ${
                                  active
                                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                    : 'border-stone-700 bg-stone-900/70 text-stone-300 hover:border-amber-500/40'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* 3D Vitrine, Spotlights & Velvet Stanchions */}
                  <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-amber-200">
                        Trang trí &amp; Khung trưng bày 3D trong phòng 360°
                      </h4>
                      <p className="mt-0.5 text-xs text-stone-400">
                        Chọn các phụ kiện trưng bày trang trọng xung quanh thiết bị khi khách mở xem 3D.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-stone-800 bg-black/40 p-3 text-xs text-stone-200 transition-colors hover:border-amber-500/40">
                        <input
                          type="checkbox"
                          checked={Boolean(editingExhibit.hasGlassCase)}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              hasGlassCase: e.target.checked,
                            })
                          }
                          className="mt-0.5 h-4 w-4 accent-amber-500"
                        />
                        <span>
                          <strong className="block text-amber-100">Lồng kính bảo quản</strong>
                          <span className="mt-0.5 block text-[11px] text-stone-400">
                            Đặt thiết bị bên trong tủ kính khung đồng trang trọng.
                          </span>
                        </span>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-stone-800 bg-black/40 p-3 text-xs text-stone-200 transition-colors hover:border-amber-500/40">
                        <input
                          type="checkbox"
                          checked={Boolean(editingExhibit.hasSpotlights)}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              hasSpotlights: e.target.checked,
                            })
                          }
                          className="mt-0.5 h-4 w-4 accent-amber-500"
                        />
                        <span>
                          <strong className="block text-amber-100">4 trụ đèn Spotlight</strong>
                          <span className="mt-0.5 block text-[11px] text-stone-400">
                            4 trụ đèn nhỏ bố trí 4 góc chiếu sáng trực tiếp vào hiện vật.
                          </span>
                        </span>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-stone-800 bg-black/40 p-3 text-xs text-stone-200 transition-colors hover:border-amber-500/40">
                        <input
                          type="checkbox"
                          checked={Boolean(editingExhibit.hasVelvetStanchions)}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              hasVelvetStanchions: e.target.checked,
                            })
                          }
                          className="mt-0.5 h-4 w-4 accent-amber-500"
                        />
                        <span>
                          <strong className="block text-amber-100">4 trụ vàng dây nhung đỏ</strong>
                          <span className="mt-0.5 block text-[11px] text-stone-400">
                            4 cột đồng vàng kèm dây nhung đỏ rủ quanh thiết bị &amp; lồng kính.
                          </span>
                        </span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-4 border-t border-stone-800/80 pt-3 md:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Cách đánh đèn riêng cho thiết bị này (tùy chọn)
                        </label>
                        <select
                          value={editingExhibit.lightingPreset || 'inherit'}
                          onChange={(e) =>
                            setEditingExhibit({
                              ...editingExhibit,
                              lightingPreset: e.target.value as ExhibitLightingPreset | 'inherit',
                            })
                          }
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                        >
                          <option value="inherit">
                            Theo đèn chung áp dụng cho tất cả thiết bị (Đang chọn:{' '}
                            {LIGHTING_PRESETS[resolveExhibitBaseLighting(draftSettings).lightingPreset]
                              ?.shortLabel || 'Đèn rọi Cổ vật'}
                            {draftSettings.exhibitLightingCustomEnabled ? ' · Tách riêng' : ''})
                          </option>
                          {LIGHTING_PRESET_ORDER.map((presetId) => (
                            <option key={presetId} value={presetId}>
                              {LIGHTING_PRESETS[presetId].label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Chế độ xoay khi bấm vào xem thiết bị
                        </label>
                        <select
                          value={getExhibitAutoRotateMode(editingExhibit)}
                          onChange={(e) => {
                            const mode = e.target.value as ExhibitAutoRotateMode;
                            const nextAutoRotate =
                              mode === 'auto'
                                ? true
                                : mode === 'static'
                                ? false
                                : draftSettings.exhibitDefaultAutoRotate !== false;
                            setEditingExhibit({
                              ...editingExhibit,
                              autoRotateOnOpen: nextAutoRotate,
                              customFields: setExhibitAutoRotateMode(
                                editingExhibit.customFields || [],
                                mode
                              ),
                            });
                          }}
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                        >
                          <option value="inherit">
                            Theo cài đặt chung tất cả thiết bị (Đang chọn:{' '}
                            {draftSettings.exhibitDefaultAutoRotate !== false
                              ? 'Tự động xoay 360°'
                              : 'Không tự xoay'}
                            )
                          </option>
                          <option value="auto">Riêng thiết bị này: Tự động xoay 360°</option>
                          <option value="static">
                            Riêng thiết bị này: Không tự xoay (chỉ xoay khi khách tự kéo chuột)
                          </option>
                        </select>
                      </div>
                    </div>

                    <div className="border-t border-stone-800/80 pt-3">
                      <label className="block text-xs font-medium text-amber-200">
                        Cho thiết bị này vào Lồng kính Đại sảnh
                      </label>
                      <p className="mt-0.5 text-[11px] text-stone-400">
                        Chọn vị trí (Trái · Giữa · Phải) để trưng bày thiết bị này trực tiếp trong lồng kính trung tâm ngoài Đại sảnh.
                      </p>
                      <select
                        value={String(editingExhibit.lobbyVitrineSlot || 0)}
                        onChange={(e) =>
                          setEditingExhibit({
                            ...editingExhibit,
                            lobbyVitrineSlot: Number(e.target.value) as 0 | 1 | 2 | 3,
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-amber-500/30 bg-black/60 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                      >
                        <option value="0">Không đặt trong Lồng kính Đại sảnh</option>
                        {[
                          { slot: 1, label: 'Vị trí 1 (Bên trái lồng kính)' },
                          { slot: 2, label: 'Vị trí 2 (Trung tâm lồng kính)' },
                          { slot: 3, label: 'Vị trí 3 (Bên phải lồng kính)' },
                        ].map(({ slot, label }) => {
                          const occupant = exhibits.find(
                            (ex) => ex.id !== editingExhibit.id && ex.lobbyVitrineSlot === slot
                          );
                          return (
                            <option key={slot} value={String(slot)}>
                              {label}
                              {occupant ? ` — đang đặt: ${occupant.title}` : ' — đang trống'}
                            </option>
                          );
                        })}
                      </select>

                      {(editingExhibit.lobbyVitrineSlot === 1 ||
                        editingExhibit.lobbyVitrineSlot === 2 ||
                        editingExhibit.lobbyVitrineSlot === 3) &&
                        (() => {
                          const overrideScale = getExhibitVitrineScale(editingExhibit);
                          const fallbackScale = Math.min(
                            2.5,
                            Math.max(0.3, Number(editingExhibit.modelScale) || 1)
                          );
                          const curVitrineScale =
                            overrideScale !== null ? overrideScale : fallbackScale;
                          return (
                            <div className="mt-3 rounded-lg border border-amber-500/30 bg-black/45 p-3.5 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-xs font-semibold text-amber-200">
                                    Tỷ lệ kích thước riêng trong Lồng kính Đại sảnh
                                  </p>
                                  <p className="text-[11px] text-stone-400">
                                    Chỉnh lớn/nhỏ riêng khi trưng bày trong lồng kính (không làm ảnh hưởng kích thước trong phòng xoay 360°).
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded border border-amber-500/35 bg-amber-950/50 px-2 py-0.5 font-tabular text-[11px] font-semibold text-amber-200">
                                    {Math.round(curVitrineScale * 100)}% ({curVitrineScale.toFixed(2)}x)
                                    {overrideScale === null ? ' · Theo chung' : ''}
                                  </span>
                                  {overrideScale !== null && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingExhibit({
                                          ...editingExhibit,
                                          customFields: setExhibitVitrineScale(
                                            editingExhibit.customFields,
                                            null
                                          ),
                                        })
                                      }
                                      className="rounded border border-stone-700 bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-stone-300 hover:bg-stone-800 whitespace-nowrap"
                                    >
                                      Theo tỷ lệ chung
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_110px] sm:items-center">
                                <input
                                  type="range"
                                  min={0.3}
                                  max={2.5}
                                  step={0.05}
                                  value={curVitrineScale}
                                  onChange={(e) => {
                                    const next = parseFloat(e.target.value);
                                    if (!Number.isFinite(next)) return;
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitVitrineScale(
                                        editingExhibit.customFields,
                                        next
                                      ),
                                    });
                                  }}
                                  className="w-full accent-amber-400 cursor-pointer"
                                />
                                <input
                                  type="number"
                                  min={0.3}
                                  max={2.5}
                                  step={0.05}
                                  value={curVitrineScale}
                                  onChange={(e) => {
                                    const next = parseFloat(e.target.value);
                                    if (!Number.isFinite(next)) return;
                                    setEditingExhibit({
                                      ...editingExhibit,
                                      customFields: setExhibitVitrineScale(
                                        editingExhibit.customFields,
                                        next
                                      ),
                                    });
                                  }}
                                  className="w-full rounded-lg border border-stone-700 bg-black/55 px-2.5 py-1 font-tabular text-xs text-white outline-none focus:border-amber-500"
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] text-stone-400">Chọn nhanh:</span>
                                {[0.6, 0.8, 1, 1.25, 1.5, 2].map((preset) => {
                                  const active =
                                    overrideScale !== null &&
                                    Math.abs(curVitrineScale - preset) < 0.01;
                                  return (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() =>
                                        setEditingExhibit({
                                          ...editingExhibit,
                                          customFields: setExhibitVitrineScale(
                                            editingExhibit.customFields,
                                            preset
                                          ),
                                        })
                                      }
                                      className={`rounded border px-2 py-0.5 font-tabular text-[11px] font-medium transition-colors ${
                                        active
                                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                          : 'border-stone-700 bg-stone-900/70 text-stone-300 hover:border-amber-500/40'
                                      }`}
                                    >
                                      {Math.round(preset * 100)}%
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                    </div>
                  </div>

                  {/* Thumbnail Upload */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-stone-200">Ảnh Thumbnail trang chủ</h4>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800">
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Tải ảnh lên Google Drive</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              void handleUploadImageToDrive(f, (url, fileId) =>
                                setEditingExhibit((prev) =>
                                  prev ? { ...prev, thumbnailUrl: url, thumbnailDriveId: fileId } : null
                                )
                              );
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      value={editingExhibit.thumbnailUrl}
                      onChange={(e) =>
                        setEditingExhibit({ ...editingExhibit, thumbnailUrl: e.target.value })
                      }
                      placeholder="URL ảnh thumbnail"
                      className="w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                    />
                  </div>

                  {/* Custom Fields ("Thêm trường") */}
                  {editingExhibit.customFields.some((cf) => !isHiddenInternalCustomField(cf.key)) && (
                    <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-3">
                      <h4 className="text-sm font-semibold text-stone-200">Các trường thông tin bổ sung</h4>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {editingExhibit.customFields.map((cf, idx) =>
                          isHiddenInternalCustomField(cf.key) ? null : (
                            <div key={cf.key}>
                              <label className="block text-xs text-stone-400">{cf.label}</label>
                              <input
                                type="text"
                                maxLength={300}
                                value={cf.value}
                                onChange={(e) => {
                                  const next = [...editingExhibit.customFields];
                                  next[idx] = { ...cf, value: e.target.value };
                                  setEditingExhibit({ ...editingExhibit, customFields: next });
                                }}
                                className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                              />
                              <TextStyleControl
                                value={{ fontSize: cf.fontSize, color: cf.color }}
                                defaultSize={12}
                                defaultColor="#FEF3C7"
                                minSize={10}
                                maxSize={26}
                                onChange={(nextStyle) => {
                                  const next = [...editingExhibit.customFields];
                                  next[idx] = {
                                    ...cf,
                                    fontSize: nextStyle.fontSize,
                                    color: nextStyle.color,
                                  };
                                  setEditingExhibit({ ...editingExhibit, customFields: next });
                                }}
                              />
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Surrounding 3D Gallery Paintings */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-semibold text-stone-200">
                        Tranh treo xung quanh vật thể trong phòng 3D ({editingExhibit.paintings.length}/8)
                      </h4>
                      {editingExhibit.paintings.length < 8 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingExhibit({
                              ...editingExhibit,
                              paintings: [
                                ...editingExhibit.paintings,
                                {
                                  title: 'Tư liệu tranh mới',
                                  caption: '',
                                  imageUrl: DEFAULT_PAINTINGS[0].imageUrl,
                                  driveFileId: '',
                                },
                              ],
                            })
                          }
                          className="flex items-center gap-1 rounded-lg border border-amber-500/30 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-950/50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Thêm tranh</span>
                        </button>
                      )}
                    </div>
                    <div className="space-y-3">
                      {editingExhibit.paintings.map((p: GalleryPainting, idx: number) => (
                        <div
                          key={idx}
                          className="space-y-2 rounded-lg border border-stone-800 bg-black/40 p-3"
                        >
                          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                            <div>
                              <input
                                type="text"
                                value={p.title}
                                onChange={(e) => {
                                  const next = [...editingExhibit.paintings];
                                  next[idx] = { ...p, title: e.target.value };
                                  setEditingExhibit({ ...editingExhibit, paintings: next });
                                }}
                                placeholder="Tiêu đề bức tranh"
                                className="w-full rounded border border-stone-700 bg-black/50 px-2.5 py-1.5 text-xs text-white"
                              />
                              <TextStyleControl
                                label="Tiêu đề tranh"
                                value={{ fontSize: p.titleFontSize, color: p.titleColor }}
                                defaultSize={20}
                                defaultColor="#FEF3C7"
                                minSize={12}
                                maxSize={36}
                                onChange={(nextStyle) => {
                                  const next = [...editingExhibit.paintings];
                                  next[idx] = {
                                    ...p,
                                    titleFontSize: nextStyle.fontSize,
                                    titleColor: nextStyle.color,
                                  };
                                  setEditingExhibit({ ...editingExhibit, paintings: next });
                                }}
                              />
                            </div>
                            <div>
                              <input
                                type="text"
                                value={p.imageUrl}
                                onChange={(e) => {
                                  const next = [...editingExhibit.paintings];
                                  next[idx] = { ...p, imageUrl: e.target.value };
                                  setEditingExhibit({ ...editingExhibit, paintings: next });
                                }}
                                placeholder="Đường dẫn ảnh tranh"
                                className="w-full rounded border border-stone-700 bg-black/50 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div className="flex items-start gap-2">
                              <label className="flex-1 cursor-pointer rounded border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-center text-xs text-stone-200 hover:bg-stone-800">
                                <span>Tải ảnh lên Drive</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) {
                                      void handleUploadImageToDrive(f, (url, fileId) =>
                                        setEditingExhibit((prev) => {
                                          if (!prev) return null;
                                          const next = [...prev.paintings];
                                          next[idx] = { ...next[idx], imageUrl: url, driveFileId: fileId };
                                          return { ...prev, paintings: next };
                                        })
                                      );
                                    }
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = editingExhibit.paintings.filter((_, i) => i !== idx);
                                  setEditingExhibit({ ...editingExhibit, paintings: next });
                                }}
                                className="rounded border border-red-500/30 p-1.5 text-red-300 hover:bg-red-950/60"
                                aria-label="Xóa tranh"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <div>
                            <input
                              type="text"
                              maxLength={600}
                              value={p.caption}
                              onChange={(e) => {
                                const next = [...editingExhibit.paintings];
                                next[idx] = { ...p, caption: e.target.value };
                                setEditingExhibit({ ...editingExhibit, paintings: next });
                              }}
                              placeholder="Chú thích bức tranh (hiển thị khi bấm vào tranh)"
                              className="w-full rounded border border-stone-700 bg-black/50 px-2.5 py-1.5 text-xs text-white"
                            />
                            <TextStyleControl
                              label="Chú thích tranh"
                              value={{ fontSize: p.captionFontSize, color: p.captionColor }}
                              defaultSize={12}
                              defaultColor="#D6D3D1"
                              minSize={10}
                              maxSize={26}
                              onChange={(nextStyle) => {
                                const next = [...editingExhibit.paintings];
                                next[idx] = {
                                  ...p,
                                  captionFontSize: nextStyle.fontSize,
                                  captionColor: nextStyle.color,
                                };
                                setEditingExhibit({ ...editingExhibit, paintings: next });
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setEditingExhibit(null)}
                      className="rounded-lg border border-stone-700 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={savingExhibit}
                      className="museum-gold-sheen flex items-center gap-2 rounded-lg px-5 py-2 text-xs font-semibold text-stone-950 disabled:opacity-60"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingExhibit ? 'Đang lưu...' : 'Lưu thiết bị lên Đám mây'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* TAB: ART GALLERY PAINTINGS & LOBBY HISTORY PAINTINGS */}
              {activeTab === 'paintings' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center gap-2 border-b border-stone-800 pb-4">
                    <button
                      type="button"
                      onClick={() => setPaintingsSubTab('wing')}
                      className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                        paintingsSubTab === 'wing'
                          ? 'museum-gold-sheen text-stone-950'
                          : 'border border-stone-700 bg-stone-900 text-stone-300 hover:bg-stone-800'
                      }`}
                    >
                      Phòng Triển lãm Tranh (Cánh Trái) · {(draftSettings.artGalleryPaintings || []).length}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaintingsSubTab('lobby')}
                      className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                        paintingsSubTab === 'lobby'
                          ? 'museum-gold-sheen text-stone-950'
                          : 'border border-stone-700 bg-stone-900 text-stone-300 hover:bg-stone-800'
                      }`}
                    >
                      Tranh Tường Đại sảnh (Lịch sử Truyền hình) · {(draftSettings.lobbyHistoryPaintings || []).length}/16
                    </button>
                  </div>

                  {paintingsSubTab === 'wing' ? (
                    <div className="space-y-6">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                            Quản lý Tranh &amp; Thông tin ({draftSettings.leftHallTitle})
                          </h3>
                          <p className="text-xs text-stone-400">
                            Các bức tranh tại đây sẽ được treo trên 2 bên tường dọc hành lang thảm đỏ của phòng bên trái trong Đại sảnh 3D.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if ((draftSettings.artGalleryPaintings || []).length >= 50) return;
                              setDraftSettings((prev) => ({
                                ...prev,
                                artGalleryPaintings: [
                                  ...(prev.artGalleryPaintings || []),
                                  {
                                    title: `Tác phẩm mới ${(prev.artGalleryPaintings || []).length + 1}`,
                                    artist: 'Tư liệu HTV',
                                    year: String(new Date().getFullYear()),
                                    caption: '',
                                    imageUrl: '/src/assets/images/painting_studio_saigon_1795693869775.jpg',
                                    driveFileId: '',
                                  },
                                ],
                              }));
                            }}
                            className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-stone-900 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-stone-800"
                          >
                            <Plus className="h-4 w-4" />
                            <span>Thêm bức tranh mới</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveSettings}
                            disabled={savingSettings}
                            className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 disabled:opacity-60"
                          >
                            <Save className="h-4 w-4" />
                            <span>{savingSettings ? 'Đang lưu...' : 'Lưu Phòng Tranh lên Đám mây'}</span>
                          </button>
                        </div>
                      </div>

                      {(draftSettings.artGalleryPaintings || []).length === 0 ? (
                        <div className="rounded-xl border border-stone-800 bg-black/25 p-8 text-center text-xs text-stone-400">
                          Chưa có bức tranh nào trong Phòng Triển lãm Tranh. Nhấn <strong>Thêm bức tranh mới</strong> để bắt đầu.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {(draftSettings.artGalleryPaintings || []).map((painting, idx) => (
                            <div
                              key={`art-painting-${idx}`}
                              className="rounded-xl border border-stone-800 bg-[#1a1613] p-4 space-y-4"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
                                <span className="font-tabular text-xs font-semibold text-amber-300">
                                  Bức tranh #{idx + 1} · Treo tường {idx % 2 === 0 ? 'Trái' : 'Phải'}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => {
                                      setDraftSettings((prev) => {
                                        const list = [...(prev.artGalleryPaintings || [])];
                                        const tmp = list[idx - 1];
                                        list[idx - 1] = list[idx];
                                        list[idx] = tmp;
                                        return { ...prev, artGalleryPaintings: list };
                                      });
                                    }}
                                    aria-label="Đưa lên"
                                    className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === (draftSettings.artGalleryPaintings || []).length - 1}
                                    onClick={() => {
                                      setDraftSettings((prev) => {
                                        const list = [...(prev.artGalleryPaintings || [])];
                                        const tmp = list[idx + 1];
                                        list[idx + 1] = list[idx];
                                        list[idx] = tmp;
                                        return { ...prev, artGalleryPaintings: list };
                                      });
                                    }}
                                    aria-label="Đưa xuống"
                                    className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDraftSettings((prev) => ({
                                        ...prev,
                                        artGalleryPaintings: (prev.artGalleryPaintings || []).filter(
                                          (_, i) => i !== idx
                                        ),
                                      }));
                                    }}
                                    className="flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-xs text-red-300 hover:bg-red-950/60"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Xóa</span>
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                                <div className="md:col-span-4 space-y-2">
                                  <div className="aspect-[4/3] w-full overflow-hidden rounded-lg border border-stone-800 bg-black/50">
                                    {painting.imageUrl ? (
                                      <img
                                        src={resolveDriveMediaUrl(painting.imageUrl, 'image')}
                                        alt={painting.title}
                                        referrerPolicy="no-referrer"
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-full items-center justify-center text-xs text-stone-500">
                                        Chưa có ảnh
                                      </div>
                                    )}
                                  </div>
                                  <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-stone-800">
                                    <Upload className="h-3.5 w-3.5" />
                                    <span>Tải ảnh tranh lên Google Drive</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        e.target.value = '';
                                        if (f) {
                                          void handleUploadImageToDrive(f, (url, fileId) =>
                                            setDraftSettings((prev) => {
                                              const next = [...(prev.artGalleryPaintings || [])];
                                              if (next[idx]) {
                                                next[idx] = {
                                                  ...next[idx],
                                                  imageUrl: url,
                                                  driveFileId: fileId,
                                                };
                                              }
                                              return { ...prev, artGalleryPaintings: next };
                                            })
                                          );
                                        }
                                      }}
                                    />
                                  </label>
                                </div>

                                <div className="md:col-span-8 space-y-3">
                                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <div>
                                      <label className="block text-xs text-stone-400">Tên bức tranh / Tác phẩm *</label>
                                      <input
                                        type="text"
                                        maxLength={140}
                                        value={painting.title}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.artGalleryPaintings || [])];
                                            if (next[idx]) next[idx] = { ...next[idx], title: val };
                                            return { ...prev, artGalleryPaintings: next };
                                          });
                                        }}
                                        className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                      />
                                      <TextStyleControl
                                        value={{ fontSize: painting.titleFontSize, color: painting.titleColor }}
                                        defaultSize={30}
                                        defaultColor="#FAEBC2"
                                        minSize={14}
                                        maxSize={48}
                                        onChange={(nextStyle) => {
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.artGalleryPaintings || [])];
                                            if (next[idx]) {
                                              next[idx] = {
                                                ...next[idx],
                                                titleFontSize: nextStyle.fontSize,
                                                titleColor: nextStyle.color,
                                              };
                                            }
                                            return { ...prev, artGalleryPaintings: next };
                                          });
                                        }}
                                      />
                                    </div>
                                    <div>
                                      <div className="grid grid-cols-2 gap-2">
                                        <div>
                                          <label className="block text-xs text-stone-400">Tác giả / Nguồn</label>
                                          <input
                                            type="text"
                                            maxLength={120}
                                            value={painting.artist || ''}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setDraftSettings((prev) => {
                                                const next = [...(prev.artGalleryPaintings || [])];
                                                if (next[idx]) next[idx] = { ...next[idx], artist: val };
                                                return { ...prev, artGalleryPaintings: next };
                                              });
                                            }}
                                            placeholder="Ví dụ: Tư liệu HTV"
                                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-xs text-stone-400">Năm sáng tác</label>
                                          <input
                                            type="text"
                                            maxLength={40}
                                            value={painting.year || ''}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setDraftSettings((prev) => {
                                                const next = [...(prev.artGalleryPaintings || [])];
                                                if (next[idx]) next[idx] = { ...next[idx], year: val };
                                                return { ...prev, artGalleryPaintings: next };
                                              });
                                            }}
                                            placeholder="1975"
                                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                          />
                                        </div>
                                      </div>
                                      <TextStyleControl
                                        label="Tác giả & Năm"
                                        value={{ fontSize: painting.metaFontSize, color: painting.metaColor }}
                                        defaultSize={19}
                                        defaultColor="#E0B35A"
                                        minSize={10}
                                        maxSize={30}
                                        onChange={(nextStyle) => {
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.artGalleryPaintings || [])];
                                            if (next[idx]) {
                                              next[idx] = {
                                                ...next[idx],
                                                metaFontSize: nextStyle.fontSize,
                                                metaColor: nextStyle.color,
                                              };
                                            }
                                            return { ...prev, artGalleryPaintings: next };
                                          });
                                        }}
                                      />
                                    </div>
                                  </div>

                                  <div>
                                    <label className="block text-xs text-stone-400">Đường dẫn ảnh (URL hoặc Google Drive)</label>
                                    <input
                                      type="text"
                                      maxLength={1000}
                                      value={painting.imageUrl}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.artGalleryPaintings || [])];
                                          if (next[idx]) next[idx] = { ...next[idx], imageUrl: val };
                                          return { ...prev, artGalleryPaintings: next };
                                        });
                                      }}
                                      className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                    />
                                  </div>

                                  <div>
                                    <label className="block text-xs text-stone-400">Thông tin &amp; Chú thích bức ảnh</label>
                                    <textarea
                                      rows={2}
                                      maxLength={1000}
                                      value={painting.caption}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.artGalleryPaintings || [])];
                                          if (next[idx]) next[idx] = { ...next[idx], caption: val };
                                          return { ...prev, artGalleryPaintings: next };
                                        });
                                      }}
                                      placeholder="Mô tả nội dung, bối cảnh lịch sử của bức tranh..."
                                      className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                    />
                                    <TextStyleControl
                                      value={{ fontSize: painting.captionFontSize, color: painting.captionColor }}
                                      defaultSize={14}
                                      defaultColor="#E7E5E4"
                                      minSize={10}
                                      maxSize={28}
                                      onChange={(nextStyle) => {
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.artGalleryPaintings || [])];
                                          if (next[idx]) {
                                            next[idx] = {
                                              ...next[idx],
                                              captionFontSize: nextStyle.fontSize,
                                              captionColor: nextStyle.color,
                                            };
                                          }
                                          return { ...prev, artGalleryPaintings: next };
                                        });
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-6">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                            Tranh Tường Đại sảnh · Lịch sử Truyền hình
                          </h3>
                          <p className="text-xs text-stone-400">
                            Các bức tranh tại đây sẽ được treo ngay dưới hệ thống đèn chiếu tường xung quanh Đại sảnh 3D (tối đa 16 bức, khách bấm vào xem chi tiết).
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDraftSettings((prev) => ({
                                ...prev,
                                lobbyHistoryPaintings: DEFAULT_LOBBY_HISTORY_PAINTINGS.map((p) => ({
                                  ...p,
                                })),
                              }));
                              setStatusMessage({
                                type: 'ok',
                                text: 'Đã khôi phục bộ tranh Lịch sử Truyền hình mặc định. Nhấn Lưu lên Đám mây để áp dụng.',
                              });
                            }}
                            className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>Khôi phục bộ mẫu</span>
                          </button>
                          <button
                            type="button"
                            disabled={(draftSettings.lobbyHistoryPaintings || []).length >= 16}
                            onClick={() => {
                              if ((draftSettings.lobbyHistoryPaintings || []).length >= 16) return;
                              setDraftSettings((prev) => ({
                                ...prev,
                                lobbyHistoryPaintings: [
                                  ...(prev.lobbyHistoryPaintings || []),
                                  {
                                    title: `Cột mốc Lịch sử Truyền hình ${(prev.lobbyHistoryPaintings || []).length + 1}`,
                                    artist: 'Tư liệu Lịch sử HTV',
                                    year: String(new Date().getFullYear()),
                                    caption: '',
                                    imageUrl: '/src/assets/images/painting_studio_saigon_1795693869775.jpg',
                                    driveFileId: '',
                                  },
                                ],
                              }));
                            }}
                            className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-stone-900 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-stone-800 disabled:opacity-40"
                          >
                            <Plus className="h-4 w-4" />
                            <span>Thêm tranh lịch sử</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveSettings}
                            disabled={savingSettings}
                            className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 disabled:opacity-60"
                          >
                            <Save className="h-4 w-4" />
                            <span>{savingSettings ? 'Đang lưu...' : 'Lưu Tranh Đại sảnh lên Đám mây'}</span>
                          </button>
                        </div>
                      </div>

                      {(draftSettings.lobbyHistoryPaintings || []).length === 0 ? (
                        <div className="rounded-xl border border-stone-800 bg-black/25 p-8 text-center text-xs text-stone-400">
                          Chưa có tranh tường nào được cấu hình cho Đại sảnh. Nhấn <strong>Khôi phục bộ mẫu</strong> hoặc <strong>Thêm tranh lịch sử</strong> để bắt đầu.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {(draftSettings.lobbyHistoryPaintings || []).map((painting, idx) => (
                            <div
                              key={`lobby-history-painting-${idx}`}
                              className="rounded-xl border border-stone-800 bg-[#1a1613] p-4 space-y-4"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
                                <span className="font-tabular text-xs font-semibold text-amber-300">
                                  Tranh Tường Đại sảnh #{idx + 1} · Mảng tường có đèn chiếu
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => {
                                      setDraftSettings((prev) => {
                                        const list = [...(prev.lobbyHistoryPaintings || [])];
                                        const tmp = list[idx - 1];
                                        list[idx - 1] = list[idx];
                                        list[idx] = tmp;
                                        return { ...prev, lobbyHistoryPaintings: list };
                                      });
                                    }}
                                    aria-label="Đưa lên"
                                    className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === (draftSettings.lobbyHistoryPaintings || []).length - 1}
                                    onClick={() => {
                                      setDraftSettings((prev) => {
                                        const list = [...(prev.lobbyHistoryPaintings || [])];
                                        const tmp = list[idx + 1];
                                        list[idx + 1] = list[idx];
                                        list[idx] = tmp;
                                        return { ...prev, lobbyHistoryPaintings: list };
                                      });
                                    }}
                                    aria-label="Đưa xuống"
                                    className="rounded border border-stone-700 p-1.5 text-stone-300 hover:bg-stone-800 disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDraftSettings((prev) => ({
                                        ...prev,
                                        lobbyHistoryPaintings: (prev.lobbyHistoryPaintings || []).filter(
                                          (_, i) => i !== idx
                                        ),
                                      }));
                                    }}
                                    className="flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-xs text-red-300 hover:bg-red-950/60"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Xóa</span>
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                                <div className="md:col-span-4 space-y-2">
                                  <div className="aspect-[4/3] w-full overflow-hidden rounded-lg border border-stone-800 bg-black/50">
                                    {painting.imageUrl ? (
                                      <img
                                        src={resolveDriveMediaUrl(painting.imageUrl, 'image')}
                                        alt={painting.title}
                                        referrerPolicy="no-referrer"
                                        className="h-full w-full object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-full items-center justify-center text-xs text-stone-500">
                                        Chưa có ảnh
                                      </div>
                                    )}
                                  </div>
                                  <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-stone-800">
                                    <Upload className="h-3.5 w-3.5" />
                                    <span>Tải ảnh tranh lên Google Drive</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        e.target.value = '';
                                        if (f) {
                                          void handleUploadImageToDrive(f, (url, fileId) =>
                                            setDraftSettings((prev) => {
                                              const next = [...(prev.lobbyHistoryPaintings || [])];
                                              if (next[idx]) {
                                                next[idx] = {
                                                  ...next[idx],
                                                  imageUrl: url,
                                                  driveFileId: fileId,
                                                };
                                              }
                                              return { ...prev, lobbyHistoryPaintings: next };
                                            })
                                          );
                                        }
                                      }}
                                    />
                                  </label>
                                </div>

                                <div className="md:col-span-8 space-y-3">
                                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                    <div>
                                      <label className="block text-xs text-stone-400">Tên bức tranh / Cột mốc lịch sử *</label>
                                      <input
                                        type="text"
                                        maxLength={140}
                                        value={painting.title}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.lobbyHistoryPaintings || [])];
                                            if (next[idx]) next[idx] = { ...next[idx], title: val };
                                            return { ...prev, lobbyHistoryPaintings: next };
                                          });
                                        }}
                                        className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                      />
                                      <TextStyleControl
                                        value={{ fontSize: painting.titleFontSize, color: painting.titleColor }}
                                        defaultSize={30}
                                        defaultColor="#FAEBC2"
                                        minSize={14}
                                        maxSize={48}
                                        onChange={(nextStyle) => {
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.lobbyHistoryPaintings || [])];
                                            if (next[idx]) {
                                              next[idx] = {
                                                ...next[idx],
                                                titleFontSize: nextStyle.fontSize,
                                                titleColor: nextStyle.color,
                                              };
                                            }
                                            return { ...prev, lobbyHistoryPaintings: next };
                                          });
                                        }}
                                      />
                                    </div>
                                    <div>
                                      <div className="grid grid-cols-2 gap-2">
                                        <div>
                                          <label className="block text-xs text-stone-400">Nguồn / Tác giả</label>
                                          <input
                                            type="text"
                                            maxLength={120}
                                            value={painting.artist || ''}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setDraftSettings((prev) => {
                                                const next = [...(prev.lobbyHistoryPaintings || [])];
                                                if (next[idx]) next[idx] = { ...next[idx], artist: val };
                                                return { ...prev, lobbyHistoryPaintings: next };
                                              });
                                            }}
                                            placeholder="Tư liệu Lịch sử HTV"
                                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-xs text-stone-400">Năm / Giai đoạn</label>
                                          <input
                                            type="text"
                                            maxLength={40}
                                            value={painting.year || ''}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setDraftSettings((prev) => {
                                                const next = [...(prev.lobbyHistoryPaintings || [])];
                                                if (next[idx]) next[idx] = { ...next[idx], year: val };
                                                return { ...prev, lobbyHistoryPaintings: next };
                                              });
                                            }}
                                            placeholder="1975"
                                            className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                          />
                                        </div>
                                      </div>
                                      <TextStyleControl
                                        label="Tác giả & Năm"
                                        value={{ fontSize: painting.metaFontSize, color: painting.metaColor }}
                                        defaultSize={19}
                                        defaultColor="#E0B35A"
                                        minSize={10}
                                        maxSize={30}
                                        onChange={(nextStyle) => {
                                          setDraftSettings((prev) => {
                                            const next = [...(prev.lobbyHistoryPaintings || [])];
                                            if (next[idx]) {
                                              next[idx] = {
                                                ...next[idx],
                                                metaFontSize: nextStyle.fontSize,
                                                metaColor: nextStyle.color,
                                              };
                                            }
                                            return { ...prev, lobbyHistoryPaintings: next };
                                          });
                                        }}
                                      />
                                    </div>
                                  </div>

                                  <div>
                                    <label className="block text-xs text-stone-400">Đường dẫn ảnh (URL hoặc Google Drive)</label>
                                    <input
                                      type="text"
                                      maxLength={1000}
                                      value={painting.imageUrl}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.lobbyHistoryPaintings || [])];
                                          if (next[idx]) next[idx] = { ...next[idx], imageUrl: val };
                                          return { ...prev, lobbyHistoryPaintings: next };
                                        });
                                      }}
                                      className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                    />
                                  </div>

                                  <div>
                                    <label className="block text-xs text-stone-400">Thông tin &amp; Chú thích lịch sử</label>
                                    <textarea
                                      rows={2}
                                      maxLength={1000}
                                      value={painting.caption}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.lobbyHistoryPaintings || [])];
                                          if (next[idx]) next[idx] = { ...next[idx], caption: val };
                                          return { ...prev, lobbyHistoryPaintings: next };
                                        });
                                      }}
                                      placeholder="Mô tả dấu mốc phát triển của truyền hình Việt Nam & HTV..."
                                      className="mt-1 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                                    />
                                    <TextStyleControl
                                      value={{ fontSize: painting.captionFontSize, color: painting.captionColor }}
                                      defaultSize={14}
                                      defaultColor="#E7E5E4"
                                      minSize={10}
                                      maxSize={28}
                                      onChange={(nextStyle) => {
                                        setDraftSettings((prev) => {
                                          const next = [...(prev.lobbyHistoryPaintings || [])];
                                          if (next[idx]) {
                                            next[idx] = {
                                              ...next[idx],
                                              captionFontSize: nextStyle.fontSize,
                                              captionColor: nextStyle.color,
                                            };
                                          }
                                          return { ...prev, lobbyHistoryPaintings: next };
                                        });
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB: VISITOR GUESTBOOK PHOTOS & MESSAGES */}
              {activeTab === 'guestbook' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                      Ảnh Khách tham quan ({guestbookEntries.length})
                    </h3>
                    <p className="text-xs text-stone-400">
                      Ảnh khách chụp tại{' '}
                      <strong className="text-amber-200">
                        {draftSettings.guestbookHallTitle || 'Phòng ảnh khách tham quan'}
                      </strong>{' '}
                      sẽ hiển thị ngay trên tường 3D của bảo tàng. Bạn có thể xem và xóa bất kỳ ảnh nào không phù hợp tại đây.
                    </p>
                  </div>

                  {!firebaseUser && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-950/35 p-4 text-xs text-amber-200">
                      Vui lòng đăng nhập tài khoản Google chủ sở hữu (&ldquo;Sign in with Google&rdquo; ở thanh trên) để xóa ảnh khách tham quan khi cần.
                    </div>
                  )}

                  {guestbookEntries.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-stone-800 bg-black/25 p-10 text-center text-xs text-stone-400">
                      <MessageSquareHeart className="h-8 w-8 text-amber-400/70" />
                      <p>Chưa có ảnh lưu niệm nào từ khách tham quan.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {guestbookEntries.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-[#1a1613]"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedGuestbookEntry(entry)}
                            className="aspect-[4/3] w-full overflow-hidden bg-black/60 text-left transition hover:opacity-90"
                            title="Bấm để xem ảnh phóng to"
                          >
                            <img
                              src={entry.photoDataUrl}
                              alt={entry.visitorName}
                              className="h-full w-full object-cover"
                            />
                          </button>
                          <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="truncate font-editorial text-base font-semibold text-amber-100">
                                  {entry.visitorName}
                                </h4>
                                <span className="shrink-0 font-tabular text-[11px] text-stone-400">
                                  {new Date(entry.createdAtMs).toLocaleString('vi-VN', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-stone-300">
                                {entry.message}
                              </p>
                            </div>
                            <div className="flex items-center justify-end gap-1.5 border-t border-stone-800 pt-2.5">
                              <button
                                type="button"
                                onClick={() => setSelectedGuestbookEntry(entry)}
                                className="rounded border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200 hover:bg-stone-800"
                              >
                                Xem
                              </button>
                              <button
                                type="button"
                                disabled={!firebaseUser}
                                onClick={() =>
                                  setConfirmState({
                                    open: true,
                                    title: 'Xóa ảnh lưu niệm của khách?',
                                    message: `Bạn có chắc muốn xóa vĩnh viễn ảnh và lời nhắn của "${entry.visitorName}"?`,
                                    danger: true,
                                    onConfirm: async () => {
                                      await deleteGuestbookEntry(entry.id);
                                      if (selectedGuestbookEntry?.id === entry.id) {
                                        setSelectedGuestbookEntry(null);
                                      }
                                      setStatusMessage({
                                        type: 'ok',
                                        text: `Đã xóa ảnh lưu niệm của ${entry.visitorName}.`,
                                      });
                                    },
                                  })
                                }
                                className="flex items-center gap-1 rounded border border-red-500/35 px-2.5 py-1 text-xs text-red-300 hover:bg-red-950/60 disabled:opacity-40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedGuestbookEntry && (
                    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4">
                      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-[#17120e] shadow-2xl">
                        <button
                          type="button"
                          onClick={() => setSelectedGuestbookEntry(null)}
                          aria-label="Đóng xem ảnh"
                          className="absolute right-3 top-3 z-10 rounded-full border border-stone-700 bg-black/75 p-2 text-stone-200 hover:text-white"
                        >
                          <X className="h-4 w-4" />
                        </button>
                        <div className="flex max-h-[60vh] items-center justify-center bg-black p-3">
                          <img
                            src={selectedGuestbookEntry.photoDataUrl}
                            alt={selectedGuestbookEntry.visitorName}
                            className="max-h-[55vh] w-auto rounded-lg object-contain"
                          />
                        </div>
                        <div className="space-y-3 p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-editorial text-xl font-semibold text-amber-100">
                              {selectedGuestbookEntry.visitorName}
                            </h4>
                            <span className="font-tabular text-xs text-amber-300/80">
                              {new Date(selectedGuestbookEntry.createdAtMs).toLocaleString('vi-VN')}
                            </span>
                          </div>
                          <p className="whitespace-pre-line text-sm leading-relaxed text-stone-200">
                            {selectedGuestbookEntry.message}
                          </p>
                          <div className="flex items-center justify-end gap-2 border-t border-stone-800 pt-3">
                            <button
                              type="button"
                              disabled={!firebaseUser}
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  title: 'Xóa ảnh lưu niệm của khách?',
                                  message: `Bạn có chắc muốn xóa vĩnh viễn ảnh và lời nhắn của "${selectedGuestbookEntry.visitorName}"?`,
                                  danger: true,
                                  onConfirm: async () => {
                                    const deletingId = selectedGuestbookEntry.id;
                                    const deletingName = selectedGuestbookEntry.visitorName;
                                    await deleteGuestbookEntry(deletingId);
                                    setSelectedGuestbookEntry(null);
                                    setStatusMessage({
                                      type: 'ok',
                                      text: `Đã xóa ảnh lưu niệm của ${deletingName}.`,
                                    });
                                  },
                                })
                              }
                              className="flex items-center gap-1.5 rounded-lg border border-red-500/45 bg-red-950/60 px-3.5 py-2 text-xs font-semibold text-red-200 hover:bg-red-900/75 disabled:opacity-40"
                            >
                              <Trash2 className="h-4 w-4" />
                              <span>Xóa ảnh này</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB: 3D LIGHTING RIG / CÁCH ĐÁNH ĐÈN */}
              {activeTab === 'lighting' && (
                <div className="space-y-8">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                        Đánh đèn &amp; Ánh sáng Tổng thể Bảo tàng
                      </h3>
                      <p className="text-xs text-stone-400">
                        Mọi thay đổi được áp dụng trực tiếp vào không gian 3D ngay lập tức và tự động lưu lên Đám mây.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('vitrine-lighting')}
                        className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-950/70"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Chỉnh ánh sáng Tủ kính Đại sảnh</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const rec = LIGHTING_PRESETS['antique-spot'].recommended;
                          applyAndAutoSaveLighting(
                            {
                              lightingPreset: 'antique-spot',
                              lightingExposure: rec.exposure,
                              lightingKeyIntensity: rec.keyIntensity,
                              lightingAmbientIntensity: rec.ambientIntensity,
                              lightingWarmth: rec.warmth,
                            },
                            true
                          );
                        }}
                        className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                      >
                        Khôi phục chuẩn đồ cổ
                      </button>
                      {renderLightingAutoSaveBadge()}
                    </div>
                  </div>

                  {lightingAutoSaveError && (
                    <div
                      className={`rounded-xl border px-4 py-3 text-xs ${
                        lightingAutoSaveState === 'error'
                          ? 'border-red-500/40 bg-red-950/40 text-red-200'
                          : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                      }`}
                    >
                      {lightingAutoSaveError}
                    </div>
                  )}

                  {/* SECTION A: MUSEUM HALL LIGHTING */}
                  <div className="space-y-5 rounded-2xl border border-stone-800/90 bg-black/20 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 pb-3">
                      <div>
                        <h4 className="font-editorial text-lg font-semibold text-amber-100">
                          Phần 1 · Ánh sáng Đại sảnh &amp; Không gian (Đại sảnh, Phòng Tranh, Hành lang)
                        </h4>
                        <p className="text-xs text-stone-400">
                          Chọn kiểu đánh đèn không gian chung và điều chỉnh phơi sáng, đèn rọi chính, ánh sáng môi trường.
                        </p>
                      </div>
                      <span
                        className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                          draftSettings.exhibitLightingCustomEnabled
                            ? 'bg-stone-800 text-stone-300'
                            : 'bg-amber-500/20 text-amber-200'
                        }`}
                      >
                        {draftSettings.exhibitLightingCustomEnabled
                          ? 'Chỉ chỉnh Đại sảnh & Không gian (Thiết bị dùng Phần 2)'
                          : 'Đang dùng chung cho cả Thiết bị 3D'}
                      </span>
                    </div>

                    {/* 5 Museum Lighting Style Cards */}
                    <div className="space-y-2.5">
                      <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                        1. Kiểu đánh đèn Bảo tàng hay dùng
                      </h5>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                        {LIGHTING_PRESET_ORDER.map((presetId) => {
                          const preset = LIGHTING_PRESETS[presetId];
                          const selected = draftSettings.lightingPreset === presetId;
                          return (
                            <button
                              key={presetId}
                              type="button"
                              onClick={() =>
                                applyAndAutoSaveLighting(
                                  {
                                    lightingPreset: presetId,
                                    lightingExposure: preset.recommended.exposure,
                                    lightingKeyIntensity: preset.recommended.keyIntensity,
                                    lightingAmbientIntensity: preset.recommended.ambientIntensity,
                                    lightingWarmth: preset.recommended.warmth,
                                  },
                                  true
                                )
                              }
                              className={`flex flex-col rounded-xl border p-4 text-left transition-all ${
                                selected
                                  ? 'border-amber-400 bg-amber-950/35 shadow-lg'
                                  : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-editorial text-lg font-semibold text-amber-100">
                                  {preset.label}
                                </span>
                                <span
                                  className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    selected
                                      ? 'bg-amber-400 text-stone-950'
                                      : 'bg-stone-800 text-amber-300/90'
                                  }`}
                                >
                                  {selected ? 'Đang chọn' : preset.badge}
                                </span>
                              </div>
                              <p className="mt-2 text-xs leading-relaxed text-stone-300">
                                {preset.description}
                              </p>
                              <div className="mt-3 flex flex-wrap gap-3 border-t border-stone-800/80 pt-2.5 font-tabular text-[11px] text-stone-400">
                                <span>Phơi sáng: {preset.recommended.exposure.toFixed(2)}</span>
                                <span>Rọi: {preset.recommended.keyIntensity.toFixed(2)}</span>
                                <span>Nền: {preset.recommended.ambientIntensity.toFixed(2)}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Museum Fine-tuning Sliders & Color Temperature */}
                    <div className="grid grid-cols-1 gap-5 rounded-xl border border-stone-800 bg-black/30 p-5 md:grid-cols-2">
                      <div className="space-y-4">
                        <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                          2. Tinh chỉnh cường độ nguồn sáng Bảo tàng
                        </h5>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Độ phơi sáng tổng thể (Exposure)
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {draftSettings.lightingExposure.toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.45}
                            max={1.35}
                            step={0.02}
                            value={draftSettings.lightingExposure}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                lightingExposure: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Mức 0.65 – 0.84 giúp không gian và hiện vật trầm thật, tránh bị cháy sáng.
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Cường độ đèn rọi chính (Spot &amp; Key)
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {draftSettings.lightingKeyIntensity.toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.2}
                            max={2.2}
                            step={0.05}
                            value={draftSettings.lightingKeyIntensity}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                lightingKeyIntensity: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Điều chỉnh độ mạnh của chùm đèn rọi từ trên cao và đèn hướng chính vào hiện vật.
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Ánh sáng môi trường &amp; Phản chiếu (Chống bóng giả)
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {draftSettings.lightingAmbientIntensity.toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.05}
                            max={1.1}
                            step={0.02}
                            value={draftSettings.lightingAmbientIntensity}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                lightingAmbientIntensity: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Giữ ở mức thấp (0.12 – 0.26) giúp khe rãnh sâu và bề mặt cổ không bị phủ lớp bóng trắng giả.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                          3. Nhiệt màu đèn Bảo tàng
                        </h5>
                        <div className="space-y-2.5">
                          {LIGHTING_WARMTH_OPTIONS.map((opt) => {
                            const active = draftSettings.lightingWarmth === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  applyAndAutoSaveLighting({ lightingWarmth: opt.id }, true)
                                }
                                className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${
                                  active
                                    ? 'border-amber-400 bg-amber-950/35'
                                    : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                                }`}
                              >
                                <div className="flex items-center gap-3">
                                  <span
                                    className="h-5 w-5 shrink-0 rounded-full border border-white/25"
                                    style={{ backgroundColor: opt.swatch }}
                                  />
                                  <div>
                                    <p className="text-xs font-semibold text-stone-100">{opt.label}</p>
                                    <p className="font-tabular text-[11px] text-stone-400">
                                      Nhiệt màu {opt.kelvin}
                                    </p>
                                  </div>
                                </div>
                                {active && (
                                  <span className="rounded bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-stone-950">
                                    Đang bật
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SECTION B: SHARED GLOBAL LIGHTING FOR ALL EXHIBITS */}
                  {(() => {
                    const sharedExhibitLight = resolveExhibitBaseLighting(draftSettings);
                    const isCustomExhibitLight = Boolean(draftSettings.exhibitLightingCustomEnabled);
                    const overriddenExhibits = exhibits.filter(
                      (ex) => ex.lightingPreset && ex.lightingPreset !== 'inherit'
                    );
                    const syncedCount = exhibits.length - overriddenExhibits.length;

                    const updateSharedExhibitPatch = (
                      patch: {
                        preset?: ExhibitLightingPreset;
                        exposure?: number;
                        keyIntensity?: number;
                        ambientIntensity?: number;
                        warmth?: MuseumSettings['lightingWarmth'];
                      },
                      immediate = false
                    ) => {
                      applyAndAutoSaveExhibitLighting(
                        {
                          exhibitLightingCustomEnabled: true,
                          exhibitLightingPreset:
                            patch.preset ?? sharedExhibitLight.lightingPreset,
                          exhibitLightingExposure:
                            patch.exposure ?? sharedExhibitLight.lightingExposure,
                          exhibitLightingKeyIntensity:
                            patch.keyIntensity ?? sharedExhibitLight.lightingKeyIntensity,
                          exhibitLightingAmbientIntensity:
                            patch.ambientIntensity ?? sharedExhibitLight.lightingAmbientIntensity,
                          exhibitLightingWarmth:
                            patch.warmth ?? sharedExhibitLight.lightingWarmth,
                        },
                        immediate
                      );
                    };

                    return (
                      <div className="space-y-5 rounded-2xl border border-amber-500/35 bg-amber-950/10 p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-500/25 pb-4">
                          <div>
                            <h4 className="font-editorial text-lg font-semibold text-amber-100">
                              Phần 2 · Ánh sáng &amp; Tự xoay áp dụng chung cho TẤT CẢ Thiết bị (3D / 360°)
                            </h4>
                            <p className="mt-1 text-xs text-stone-300">
                              Chỉnh một lần ở đây để đồng bộ đèn và chế độ tự xoay cho toàn bộ thiết bị khi khách bấm vào xem; muốn thiết bị nào khác thì vào chỉnh riêng thiết bị đó.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const rec = LIGHTING_PRESETS['antique-spot'].recommended;
                                updateSharedExhibitPatch(
                                  {
                                    preset: 'antique-spot',
                                    exposure: rec.exposure,
                                    keyIntensity: rec.keyIntensity,
                                    ambientIntensity: rec.ambientIntensity,
                                    warmth: rec.warmth,
                                  },
                                  true
                                );
                              }}
                              className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800"
                            >
                              Khôi phục chuẩn đồ cổ
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleApplySharedLightingToAllExhibits()}
                              disabled={applyingAllExhibitLight}
                              className="flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/20 px-3.5 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${applyingAllExhibitLight ? 'animate-spin' : ''}`}
                              />
                              <span>
                                {overriddenExhibits.length > 0
                                  ? `Áp dụng chung cho tất cả (${overriddenExhibits.length} thiết bị đang chỉnh riêng)`
                                  : `Đã đồng bộ tất cả (${syncedCount}/${exhibits.length} thiết bị)`}
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Global Auto-Rotate Control for All Exhibits */}
                        {(() => {
                          const globalAutoRotate = draftSettings.exhibitDefaultAutoRotate !== false;
                          const rotateOverrides = exhibits.filter(
                            (ex) => getExhibitAutoRotateMode(ex) !== 'inherit'
                          );
                          const rotateSyncedCount = exhibits.length - rotateOverrides.length;
                          return (
                            <div className="space-y-3 rounded-xl border border-amber-500/30 bg-black/35 p-4">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                  <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                                    Chế độ tự xoay chung khi bấm vào xem thiết bị
                                  </h5>
                                  <p className="mt-1 text-[11px] text-stone-400">
                                    Áp dụng mặc định cho mọi thiết bị 3D (.GLB) và video xoay 360°. Muốn riêng thiết bị nào xoay khác thì mở thiết bị đó lên chỉnh riêng.
                                  </p>
                                </div>
                                <span className="rounded border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1 font-tabular text-[11px] font-medium text-emerald-200">
                                  {rotateSyncedCount}/{exhibits.length} thiết bị đang theo mặc định chung
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyAndAutoSaveExhibitLighting(
                                      { exhibitDefaultAutoRotate: true },
                                      true
                                    )
                                  }
                                  className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                                    globalAutoRotate
                                      ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                      : 'border-stone-700 bg-stone-900/80 text-stone-300 hover:border-amber-500/40'
                                  }`}
                                >
                                  Tự động xoay 360°
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyAndAutoSaveExhibitLighting(
                                      { exhibitDefaultAutoRotate: false },
                                      true
                                    )
                                  }
                                  className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                                    !globalAutoRotate
                                      ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                      : 'border-stone-700 bg-stone-900/80 text-stone-300 hover:border-amber-500/40'
                                  }`}
                                >
                                  Không tự xoay (chỉ xoay khi kéo chuột)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleApplySharedAutoRotateToAllExhibits()}
                                  disabled={applyingAllAutoRotate}
                                  className="ml-auto flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 disabled:opacity-60"
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${
                                      applyingAllAutoRotate ? 'animate-spin' : ''
                                    }`}
                                  />
                                  <span>
                                    {rotateOverrides.length > 0
                                      ? `Áp dụng xoay chung cho tất cả (${rotateOverrides.length} đang chỉnh riêng)`
                                      : `Đồng bộ xoay (${rotateSyncedCount}/${exhibits.length})`}
                                  </span>
                                </button>
                              </div>
                              {rotateOverrides.length > 0 && (
                                <p className="text-[11px] text-amber-100/90">
                                  Có <strong className="font-tabular">{rotateOverrides.length}</strong>{' '}
                                  thiết bị đang chỉnh xoay riêng:{' '}
                                  <span className="text-stone-300">
                                    {rotateOverrides
                                      .map(
                                        (ex) =>
                                          `${ex.title} (${
                                            getExhibitAutoRotateMode(ex) === 'auto'
                                              ? 'Tự xoay'
                                              : 'Đứng yên'
                                          })`
                                      )
                                      .join(', ')}
                                  </span>
                                  .
                                </p>
                              )}
                              {applyAllAutoRotateMsg && (
                                <div
                                  className={`rounded-lg border px-3 py-2 text-xs ${
                                    applyAllAutoRotateMsg.type === 'ok'
                                      ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                                      : 'border-red-500/40 bg-red-950/40 text-red-200'
                                  }`}
                                >
                                  {applyAllAutoRotateMsg.text}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Mode Toggle */}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              applyAndAutoSaveExhibitLighting(
                                { exhibitLightingCustomEnabled: false },
                                true
                              )
                            }
                            className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                              !isCustomExhibitLight
                                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                : 'border-stone-700 bg-stone-900/80 text-stone-300 hover:border-amber-500/40'
                            }`}
                          >
                            Dùng chung theo đèn Đại sảnh (Phần 1)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              applyAndAutoSaveExhibitLighting(
                                {
                                  exhibitLightingCustomEnabled: true,
                                  exhibitLightingPreset: sharedExhibitLight.lightingPreset,
                                  exhibitLightingExposure: sharedExhibitLight.lightingExposure,
                                  exhibitLightingKeyIntensity:
                                    sharedExhibitLight.lightingKeyIntensity,
                                  exhibitLightingAmbientIntensity:
                                    sharedExhibitLight.lightingAmbientIntensity,
                                  exhibitLightingWarmth: sharedExhibitLight.lightingWarmth,
                                },
                                true
                              )
                            }
                            className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                              isCustomExhibitLight
                                ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                                : 'border-stone-700 bg-stone-900/80 text-stone-300 hover:border-amber-500/40'
                            }`}
                          >
                            Tách riêng đèn chung cho tất cả Thiết bị
                          </button>
                          <span className="ml-auto rounded border border-emerald-500/30 bg-emerald-950/30 px-2.5 py-1 font-tabular text-[11px] font-medium text-emerald-200">
                            {syncedCount}/{exhibits.length} thiết bị đang theo đèn chung
                          </span>
                        </div>

                        {overriddenExhibits.length > 0 && (
                          <div className="rounded-xl border border-amber-500/30 bg-black/30 px-4 py-3 text-xs text-amber-100/90">
                            Có <strong className="font-tabular">{overriddenExhibits.length}</strong>{' '}
                            thiết bị đang đặt đèn riêng:{' '}
                            <span className="text-stone-300">
                              {overriddenExhibits.map((ex) => ex.title).join(', ')}
                            </span>
                            . Bấm nút <strong>Áp dụng chung cho tất cả</strong> ở trên để ghi đè về cùng một chuẩn.
                          </div>
                        )}

                        {applyAllExhibitLightMsg && (
                          <div
                            className={`rounded-xl border px-4 py-2.5 text-xs ${
                              applyAllExhibitLightMsg.type === 'ok'
                                ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                                : 'border-red-500/40 bg-red-950/40 text-red-200'
                            }`}
                          >
                            {applyAllExhibitLightMsg.text}
                          </div>
                        )}

                        {/* Shared Exhibit Preset Cards */}
                        <div className="space-y-2.5">
                          <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                            1. Kiểu đánh đèn chung cho tất cả thiết bị
                          </h5>
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                            {LIGHTING_PRESET_ORDER.map((presetId) => {
                              const preset = LIGHTING_PRESETS[presetId];
                              const selected = sharedExhibitLight.lightingPreset === presetId;
                              return (
                                <button
                                  key={`ex-${presetId}`}
                                  type="button"
                                  onClick={() =>
                                    updateSharedExhibitPatch(
                                      {
                                        preset: presetId,
                                        exposure: preset.recommended.exposure,
                                        keyIntensity: preset.recommended.keyIntensity,
                                        ambientIntensity: preset.recommended.ambientIntensity,
                                        warmth: preset.recommended.warmth,
                                      },
                                      true
                                    )
                                  }
                                  className={`flex flex-col rounded-xl border p-4 text-left transition-all ${
                                    selected
                                      ? 'border-amber-400 bg-amber-950/40 shadow-lg'
                                      : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="font-editorial text-base font-semibold text-amber-100">
                                      {preset.label}
                                    </span>
                                    <span
                                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                                        selected
                                          ? 'bg-amber-400 text-stone-950'
                                          : 'bg-stone-800 text-amber-300/90'
                                      }`}
                                    >
                                      {selected ? 'Đang chọn' : preset.badge}
                                    </span>
                                  </div>
                                  <p className="mt-2 text-xs leading-relaxed text-stone-300">
                                    {preset.description}
                                  </p>
                                  <div className="mt-3 flex flex-wrap gap-3 border-t border-stone-800/80 pt-2.5 font-tabular text-[11px] text-stone-400">
                                    <span>Phơi sáng: {preset.recommended.exposure.toFixed(2)}</span>
                                    <span>Rọi: {preset.recommended.keyIntensity.toFixed(2)}</span>
                                    <span>Nền: {preset.recommended.ambientIntensity.toFixed(2)}</span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Shared Exhibit Fine-tuning Sliders & Warmth */}
                        <div className="grid grid-cols-1 gap-5 rounded-xl border border-stone-800 bg-black/30 p-5 md:grid-cols-2">
                          <div className="space-y-4">
                            <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                              2. Tinh chỉnh cường độ đèn chung thiết bị
                            </h5>

                            <div>
                              <div className="flex items-center justify-between text-xs">
                                <label className="font-medium text-stone-200">
                                  Độ phơi sáng thiết bị (Exposure)
                                </label>
                                <span className="font-tabular font-semibold text-amber-300">
                                  {sharedExhibitLight.lightingExposure.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0.45}
                                max={1.35}
                                step={0.02}
                                value={sharedExhibitLight.lightingExposure}
                                onChange={(e) =>
                                  updateSharedExhibitPatch({
                                    exposure: parseFloat(e.target.value),
                                  })
                                }
                                className="mt-2 w-full accent-amber-400"
                              />
                              <p className="mt-1 text-[11px] text-stone-400">
                                Áp dụng cho toàn bộ thiết bị 3D (.GLB) và video xoay 360° khi mở xem.
                              </p>
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-xs">
                                <label className="font-medium text-stone-200">
                                  Cường độ đèn rọi chính vào thiết bị
                                </label>
                                <span className="font-tabular font-semibold text-amber-300">
                                  {sharedExhibitLight.lightingKeyIntensity.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0.2}
                                max={2.2}
                                step={0.05}
                                value={sharedExhibitLight.lightingKeyIntensity}
                                onChange={(e) =>
                                  updateSharedExhibitPatch({
                                    keyIntensity: parseFloat(e.target.value),
                                  })
                                }
                                className="mt-2 w-full accent-amber-400"
                              />
                              <p className="mt-1 text-[11px] text-stone-400">
                                Tăng giảm độ nổi khối của đèn rọi trực tiếp trên thân máy và mặt kính.
                              </p>
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-xs">
                                <label className="font-medium text-stone-200">
                                  Ánh sáng môi trường quanh thiết bị
                                </label>
                                <span className="font-tabular font-semibold text-amber-300">
                                  {sharedExhibitLight.lightingAmbientIntensity.toFixed(2)}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0.05}
                                max={1.1}
                                step={0.02}
                                value={sharedExhibitLight.lightingAmbientIntensity}
                                onChange={(e) =>
                                  updateSharedExhibitPatch({
                                    ambientIntensity: parseFloat(e.target.value),
                                  })
                                }
                                className="mt-2 w-full accent-amber-400"
                              />
                              <p className="mt-1 text-[11px] text-stone-400">
                                Giữ mức vừa phải để vẫn nhìn rõ chi tiết tối mà không làm bạc màu sơn cổ.
                              </p>
                            </div>
                          </div>

                          <div className="space-y-4">
                            <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                              3. Nhiệt màu đèn chung thiết bị
                            </h5>
                            <div className="space-y-2.5">
                              {LIGHTING_WARMTH_OPTIONS.map((opt) => {
                                const active = sharedExhibitLight.lightingWarmth === opt.id;
                                return (
                                  <button
                                    key={`ex-warmth-${opt.id}`}
                                    type="button"
                                    onClick={() =>
                                      updateSharedExhibitPatch({ warmth: opt.id }, true)
                                    }
                                    className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${
                                      active
                                        ? 'border-amber-400 bg-amber-950/35'
                                        : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3">
                                      <span
                                        className="h-5 w-5 shrink-0 rounded-full border border-white/25"
                                        style={{ backgroundColor: opt.swatch }}
                                      />
                                      <div>
                                        <p className="text-xs font-semibold text-stone-100">
                                          {opt.label}
                                        </p>
                                        <p className="font-tabular text-[11px] text-stone-400">
                                          Nhiệt màu {opt.kelvin}
                                        </p>
                                      </div>
                                    </div>
                                    {active && (
                                      <span className="rounded bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-stone-950">
                                        Đang bật
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-3 text-xs leading-relaxed text-stone-300">
                              Khi chỉnh riêng ở Phần 2 này, độ sáng Đại sảnh &amp; Hành lang ở Phần 1 vẫn giữ nguyên — chỉ ánh sáng khi mở xem các thiết bị thay đổi đồng loạt.
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* TAB: LOBBY GLASS VITRINE LIGHTING */}
              {activeTab === 'vitrine-lighting' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                        Quản trị Ánh sáng Tủ kính ngoài Đại sảnh
                      </h3>
                      <p className="text-xs text-stone-400">
                        Chỉnh hiệu quả trực tiếp ngay trên tủ kính trung tâm Đại sảnh và tự động lưu lên Đám mây.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('lighting')}
                        className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-950/70"
                      >
                        <Sun className="h-3.5 w-3.5" />
                        <span>Đánh đèn Bảo tàng</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const vRec = VITRINE_LIGHTING_PRESETS['vitrine-pinspot'].recommended;
                          applyAndAutoSaveLighting(
                            {
                              vitrineLightingPreset: 'vitrine-pinspot',
                              vitrineSpotIntensity: vRec.spotIntensity,
                              vitrineModelReflection: vRec.modelReflection,
                              vitrineInnerFill: vRec.innerFill,
                              vitrineGlassOpacity: vRec.glassOpacity,
                              vitrineWarmth: vRec.warmth,
                            },
                            true
                          );
                        }}
                        className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                      >
                        Đặt lại chuẩn tủ kính chân thực
                      </button>
                      {renderLightingAutoSaveBadge()}
                    </div>
                  </div>

                  {lightingAutoSaveError && (
                    <div
                      className={`rounded-xl border px-4 py-3 text-xs ${
                        lightingAutoSaveState === 'error'
                          ? 'border-red-500/40 bg-red-950/40 text-red-200'
                          : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                      }`}
                    >
                      {lightingAutoSaveError}
                    </div>
                  )}

                  <div className="space-y-5 rounded-2xl border border-amber-500/30 bg-amber-950/10 p-5">
                    <div className="space-y-2.5">
                      <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                        1. Chọn kiểu đèn Tủ kính hay dùng
                      </h5>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                        {VITRINE_LIGHTING_PRESET_ORDER.map((presetId) => {
                          const preset = VITRINE_LIGHTING_PRESETS[presetId];
                          const currentPreset = draftSettings.vitrineLightingPreset || 'vitrine-pinspot';
                          const selected = currentPreset === presetId;
                          return (
                            <button
                              key={presetId}
                              type="button"
                              onClick={() =>
                                applyAndAutoSaveLighting(
                                  {
                                    vitrineLightingPreset: presetId,
                                    vitrineSpotIntensity: preset.recommended.spotIntensity,
                                    vitrineModelReflection: preset.recommended.modelReflection,
                                    vitrineInnerFill: preset.recommended.innerFill,
                                    vitrineGlassOpacity: preset.recommended.glassOpacity,
                                    vitrineWarmth: preset.recommended.warmth,
                                  },
                                  true
                                )
                              }
                              className={`flex flex-col rounded-xl border p-4 text-left transition-all ${
                                selected
                                  ? 'border-amber-400 bg-amber-950/40 shadow-lg'
                                  : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-editorial text-base font-semibold text-amber-100">
                                  {preset.label}
                                </span>
                                <span
                                  className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    selected
                                      ? 'bg-amber-400 text-stone-950'
                                      : 'bg-stone-800 text-amber-300/90'
                                  }`}
                                >
                                  {selected ? 'Đang chọn' : preset.badge}
                                </span>
                              </div>
                              <p className="mt-2 text-xs leading-relaxed text-stone-300">
                                {preset.description}
                              </p>
                              <div className="mt-3 flex flex-wrap gap-3 border-t border-stone-800/80 pt-2.5 font-tabular text-[11px] text-stone-400">
                                <span>Rọi: {preset.recommended.spotIntensity.toFixed(2)}</span>
                                <span>Phản chiếu: {preset.recommended.modelReflection.toFixed(2)}</span>
                                <span>Trong kính: {preset.recommended.innerFill.toFixed(2)}</span>
                                <span>Kính: {preset.recommended.glassOpacity.toFixed(2)}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-5 rounded-xl border border-stone-800 bg-black/30 p-5 md:grid-cols-2">
                      <div className="space-y-4">
                        <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                          2. Tinh chỉnh đèn &amp; mặt kính Tủ Đại sảnh
                        </h5>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Cường độ 3 đèn rọi tủ kính
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {(draftSettings.vitrineSpotIntensity ?? 0.55).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.1}
                            max={1.8}
                            step={0.05}
                            value={draftSettings.vitrineSpotIntensity ?? 0.55}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                vitrineSpotIntensity: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Mức 0.40 – 0.65 cho ánh sáng tập trung vừa đủ nổi khối, không bị cháy gắt bề mặt máy.
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Độ phản chiếu bề mặt 3D (Chống sáng giả nhựa)
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {(draftSettings.vitrineModelReflection ?? 0.18).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.04}
                            max={0.8}
                            step={0.02}
                            value={draftSettings.vitrineModelReflection ?? 0.18}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                vitrineModelReflection: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Hạ xuống 0.10 – 0.22 giúp vật liệu kim loại tối, sơn mờ và nhựa cổ nhìn thật như hiện vật ngoài đời.
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Đèn thanh trần &amp; Ánh sáng nền bên trong kính
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {(draftSettings.vitrineInnerFill ?? 0.14).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.8}
                            step={0.02}
                            value={draftSettings.vitrineInnerFill ?? 0.14}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                vitrineInnerFill: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Giữ thấp (0.06 – 0.18) để bóng đổ dưới chân thiết bị đậm nét và không làm bạc màu lớp nhung.
                          </p>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <label className="font-medium text-stone-200">
                              Độ mờ &amp; ánh bóng mặt kính ngoài tủ
                            </label>
                            <span className="font-tabular font-semibold text-amber-300">
                              {(draftSettings.vitrineGlassOpacity ?? 0.08).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.02}
                            max={0.24}
                            step={0.01}
                            value={draftSettings.vitrineGlassOpacity ?? 0.08}
                            onChange={(e) =>
                              applyAndAutoSaveLighting({
                                vitrineGlassOpacity: parseFloat(e.target.value),
                              })
                            }
                            className="mt-2 w-full accent-amber-400"
                          />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Kéo xuống 0.03 – 0.06 để kính trong suốt, hạn chế lớp sương sáng che 3 thiết bị bên trong.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <h5 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
                          3. Nhiệt màu đèn Tủ kính Đại sảnh
                        </h5>
                        <div className="space-y-2.5">
                          {LIGHTING_WARMTH_OPTIONS.map((opt) => {
                            const active = (draftSettings.vitrineWarmth || 'warm-tungsten') === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  applyAndAutoSaveLighting({ vitrineWarmth: opt.id }, true)
                                }
                                className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${
                                  active
                                    ? 'border-amber-400 bg-amber-950/35'
                                    : 'border-stone-800 bg-[#1a1613] hover:border-amber-500/40'
                                }`}
                              >
                                <div className="flex items-center gap-3">
                                  <span
                                    className="h-5 w-5 shrink-0 rounded-full border border-white/25"
                                    style={{ backgroundColor: opt.swatch }}
                                  />
                                  <div>
                                    <p className="text-xs font-semibold text-stone-100">{opt.label}</p>
                                    <p className="font-tabular text-[11px] text-stone-400">
                                      Nhiệt màu {opt.kelvin}
                                    </p>
                                  </div>
                                </div>
                                {active && (
                                  <span className="rounded bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-stone-950">
                                    Đang bật
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-3 text-xs leading-relaxed text-stone-300">
                          <strong className="text-amber-200">Gợi ý để tủ kính nhìn thật nhất:</strong> Dùng{' '}
                          <em>Đèn rọi Tủ kính Cổ vật</em> hoặc <em>Trầm sâu Tương phản</em>, giữ Phản chiếu 3D quanh{' '}
                          <span className="font-tabular text-amber-200">0.10 – 0.18</span>, Đèn nền trong kính{' '}
                          <span className="font-tabular text-amber-200">0.08 – 0.16</span> và Mặt kính{' '}
                          <span className="font-tabular text-amber-200">0.05 – 0.08</span>.
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Quick shortcut to shared global exhibit lighting */}
                  {(() => {
                    const sharedExhibitLight = resolveExhibitBaseLighting(draftSettings);
                    const overriddenCount = exhibits.filter(
                      (ex) => ex.lightingPreset && ex.lightingPreset !== 'inherit'
                    ).length;
                    const syncedCount = exhibits.length - overriddenCount;
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/30 bg-black/30 p-5">
                        <div>
                          <h4 className="font-editorial text-lg font-semibold text-amber-100">
                            Đèn áp dụng chung cho TẤT CẢ Thiết bị (3D / 360°)
                          </h4>
                          <p className="mt-1 text-xs text-stone-300">
                            Đang dùng kiểu{' '}
                            <strong className="text-amber-200">
                              {LIGHTING_PRESETS[sharedExhibitLight.lightingPreset]?.label}
                            </strong>{' '}
                            ({draftSettings.exhibitLightingCustomEnabled
                              ? 'tách riêng khỏi đèn Đại sảnh'
                              : 'đang theo đèn Đại sảnh'}
                            ) · <span className="font-tabular">{syncedCount}/{exhibits.length}</span> thiết bị đồng bộ đèn · Xoay mặc định:{' '}
                            <strong className="text-amber-200">
                              {draftSettings.exhibitDefaultAutoRotate !== false
                                ? 'Tự động xoay 360°'
                                : 'Không tự xoay'}
                            </strong>
                            .
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {overriddenCount > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleApplySharedLightingToAllExhibits()}
                              disabled={applyingAllExhibitLight}
                              className="flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${applyingAllExhibitLight ? 'animate-spin' : ''}`}
                              />
                              <span>Áp dụng chung cho tất cả ({overriddenCount})</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveTab('lighting')}
                            className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-950/70"
                          >
                            <Sun className="h-3.5 w-3.5" />
                            <span>Chỉnh đèn chung cho tất cả thiết bị</span>
                          </button>
                        </div>
                        {applyAllExhibitLightMsg && (
                          <div
                            className={`w-full rounded-xl border px-4 py-2.5 text-xs ${
                              applyAllExhibitLightMsg.type === 'ok'
                                ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                                : 'border-red-500/40 bg-red-950/40 text-red-200'
                            }`}
                          >
                            {applyAllExhibitLightMsg.text}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* TAB 2: GOOGLE DRIVE QUOTA */}
              {activeTab === 'drive' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                        Dung lượng Google Drive dùng để lưu trữ .GLB
                      </h3>
                      <p className="text-xs text-stone-400">
                        Mô hình 3D tải lên nằm trực tiếp trên Google Drive nên không tốn dung lượng máy chủ và truy cập được 24/7 khi tắt PC.
                      </p>
                    </div>
                    {driveToken && (
                      <button
                        type="button"
                        onClick={() => void refreshDriveStatus(driveToken)}
                        disabled={driveBusy}
                        className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs text-stone-200 hover:bg-stone-800"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${driveBusy ? 'animate-spin' : ''}`} />
                        <span>Làm mới</span>
                      </button>
                    )}
                  </div>

                  {!driveToken ? (
                    <div className="rounded-xl border border-amber-500/25 bg-black/30 p-8 text-center">
                      <p className="text-sm text-stone-300">
                        Hãy bấm <strong>Sign in with Google</strong> ở thanh phía trên để xem dung lượng còn lại của Google Drive.
                      </p>
                    </div>
                  ) : quota ? (
                    <>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                        <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-5">
                          <p className="text-xs text-stone-400">Dung lượng còn lại để upload .GLB</p>
                          <p className="font-tabular mt-2 text-3xl font-semibold text-emerald-300">
                            {quota.isUnlimited ? 'Không giới hạn' : formatBytes(quota.remaining)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-5">
                          <p className="text-xs text-stone-400">Đã sử dụng trên Google Drive</p>
                          <p className="font-tabular mt-2 text-3xl font-semibold text-amber-200">
                            {formatBytes(quota.usage)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-5">
                          <p className="text-xs text-stone-400">Tổng hạn mức tài khoản</p>
                          <p className="font-tabular mt-2 text-3xl font-semibold text-stone-200">
                            {quota.isUnlimited ? 'Workspace Unlimited' : formatBytes(quota.limit)}
                          </p>
                        </div>
                      </div>

                      {!quota.isUnlimited && (
                        <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                          <div className="flex justify-between text-xs text-stone-300">
                            <span>Mức sử dụng bộ nhớ Google Drive</span>
                            <span className="font-tabular">{quotaPct}%</span>
                          </div>
                          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-stone-800">
                            <div
                              className="museum-gold-sheen h-full transition-all"
                              style={{ width: `${quotaPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <h4 className="mb-3 text-sm font-semibold text-stone-200">
                          Tệp đã lưu trong thư mục HTV_Museum_Assets ({driveFiles.length})
                        </h4>
                        {driveFiles.length === 0 ? (
                          <p className="rounded-xl border border-stone-800 bg-black/25 p-6 text-center text-xs text-stone-400">
                            Chưa có tệp nào được tải lên thư mục HTV_Museum_Assets.
                          </p>
                        ) : (
                          <div className="overflow-x-auto rounded-xl border border-stone-800">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-stone-800 bg-black/40 text-stone-400">
                                <tr>
                                  <th className="px-4 py-3 font-medium">Tên tệp</th>
                                  <th className="px-4 py-3 font-medium">Loại</th>
                                  <th className="px-4 py-3 font-medium">Dung lượng</th>
                                  <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-stone-800/70">
                                {driveFiles.map((f) => (
                                  <tr key={f.id} className="hover:bg-white/[0.02]">
                                    <td className="px-4 py-3 font-medium text-stone-100">{f.name}</td>
                                    <td className="px-4 py-3 text-stone-400">{f.mimeType}</td>
                                    <td className="px-4 py-3 font-tabular text-amber-200">
                                      {formatBytes(f.size)}
                                    </td>
                                    <td className="px-4 py-3 text-right">
                                      <button
                                        type="button"
                                        onClick={() => requestDeleteDriveFile(f)}
                                        className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-red-300 hover:bg-red-950/60"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        <span>Xóa</span>
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </>
                  ) : null}
                </div>
              )}

              {/* TAB 3: BRANDING, 3D LOBBY PLAQUE, COLORS, LOGO & MUSIC */}
              {activeTab === 'branding' && (
                <div className="space-y-6">
                  {/* 3D Grand Lobby Gold Plaque & Hall Door Titles */}
                  <div className="rounded-xl border border-amber-500/30 bg-black/35 p-5 space-y-4">
                    <div>
                      <h4 className="text-sm font-semibold text-amber-200">
                        Bảng mạ vàng Đại sảnh 3D, Tên 3 Phòng &amp; Bảng mời Chụp hình
                      </h4>
                      <p className="mt-0.5 text-xs text-stone-400">
                        Chỉnh dòng chữ khắc trên bảng mạ vàng trung tâm, tên bảng hiệu 3 phòng triển lãm và nội dung bảng mời dựng trước Phòng ảnh khách tham quan.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Dòng chữ chính trên Bảng mạ vàng trung tâm
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={draftSettings.lobbyPlaqueTitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, lobbyPlaqueTitle: e.target.value })
                          }
                          placeholder="BẢO TÀNG SỐ HTV"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm font-semibold text-amber-100 outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.lobbyPlaqueTitle}
                          defaultSize={68}
                          defaultColor="#241202"
                          minSize={24}
                          maxSize={92}
                          onChange={(next) => updateSettingTextStyle('lobbyPlaqueTitle', next)}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Dòng chữ phụ trên Bảng mạ vàng
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={draftSettings.lobbyPlaqueSubtitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, lobbyPlaqueSubtitle: e.target.value })
                          }
                          placeholder="Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.lobbyPlaqueSubtitle}
                          defaultSize={26}
                          defaultColor="#382005"
                          minSize={14}
                          maxSize={44}
                          onChange={(next) => updateSettingTextStyle('lobbyPlaqueSubtitle', next)}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Tên Phòng Cánh Trái (Phòng Triển lãm Tranh)
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={draftSettings.leftHallTitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, leftHallTitle: e.target.value })
                          }
                          placeholder="Phòng Triển lãm Tranh"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.leftHallTitle}
                          defaultSize={36}
                          defaultColor="#FFF4D6"
                          minSize={16}
                          maxSize={54}
                          onChange={(next) => updateSettingTextStyle('leftHallTitle', next)}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Tên Phòng Cánh Phải (Phòng Thiết bị Truyền hình Cổ)
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={draftSettings.rightHallTitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, rightHallTitle: e.target.value })
                          }
                          placeholder="Phòng Triển lãm Thiết bị Truyền hình Cổ"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.rightHallTitle}
                          defaultSize={36}
                          defaultColor="#FFF4D6"
                          minSize={16}
                          maxSize={54}
                          onChange={(next) => updateSettingTextStyle('rightHallTitle', next)}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-xs font-medium text-stone-300">
                          Tên Phòng Thứ 3 (Phòng ảnh khách tham quan &amp; Lưu bút)
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={draftSettings.guestbookHallTitle || ''}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              guestbookHallTitle: e.target.value,
                            })
                          }
                          placeholder="Phòng ảnh khách tham quan"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.guestbookHallTitle}
                          defaultSize={36}
                          defaultColor="#FFF4D6"
                          minSize={16}
                          maxSize={54}
                          onChange={(next) => updateSettingTextStyle('guestbookHallTitle', next)}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-xs font-medium text-stone-300">
                          Nội dung Bảng mời dựng trước Phòng ảnh khách tham quan
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={draftSettings.guestbookInviteText || ''}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              guestbookInviteText: e.target.value,
                            })
                          }
                          placeholder="MỜI BẠN THAM GIA CHỤP HÌNH LƯU NIỆM CÙNG VỚI BẢO TÀNG"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.guestbookInviteText}
                          defaultSize={26}
                          defaultColor="#FFF4D6"
                          minSize={14}
                          maxSize={42}
                          onChange={(next) => updateSettingTextStyle('guestbookInviteText', next)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Tên / Tiêu đề Bảo tàng (thanh đầu trang)</label>
                      <input
                        type="text"
                        maxLength={120}
                        value={draftSettings.siteTitle}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, siteTitle: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={draftSettings.textStyles?.siteTitle}
                        defaultSize={20}
                        defaultColor="#FBF5E9"
                        minSize={12}
                        maxSize={30}
                        onChange={(next) => updateSettingTextStyle('siteTitle', next)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-300">Dòng mô tả đơn vị</label>
                      <input
                        type="text"
                        maxLength={200}
                        value={draftSettings.siteSubtitle}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, siteSubtitle: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={draftSettings.textStyles?.siteSubtitle}
                        defaultSize={13}
                        defaultColor="#D6D3D1"
                        minSize={10}
                        maxSize={24}
                        onChange={(next) => updateSettingTextStyle('siteSubtitle', next)}
                      />
                    </div>
                  </div>

                  {/* Logo */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-stone-200">Logo Bảo tàng / Đài HTV</h4>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Tải Logo lên Google Drive</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              void handleUploadImageToDrive(f, (url, fileId) =>
                                setDraftSettings((prev) => ({
                                  ...prev,
                                  logoUrl: url,
                                  logoDriveId: fileId,
                                }))
                              );
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      value={draftSettings.logoUrl}
                      onChange={(e) => setDraftSettings({ ...draftSettings, logoUrl: e.target.value })}
                      placeholder="URL ảnh Logo (để trống nếu dùng chữ biểu trưng cổ điển)"
                      className="w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                    />
                  </div>

                  {/* Colors & Theme */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-4">
                    <h4 className="text-sm font-semibold text-stone-200">Bảng màu & Phong cách cổ điển</h4>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                      <div>
                        <label className="block text-xs text-stone-400">Màu vàng đồng chủ đạo</label>
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={draftSettings.primaryColor}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, primaryColor: e.target.value })
                            }
                            className="h-9 w-12 cursor-pointer rounded border border-stone-700 bg-transparent"
                          />
                          <span className="font-tabular text-xs text-stone-300">
                            {draftSettings.primaryColor}
                          </span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-400">Màu nhấn gỗ gụ / đỏ son</label>
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={draftSettings.accentColor}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, accentColor: e.target.value })
                            }
                            className="h-9 w-12 cursor-pointer rounded border border-stone-700 bg-transparent"
                          />
                          <span className="font-tabular text-xs text-stone-300">
                            {draftSettings.accentColor}
                          </span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-400">Màu nền trang</label>
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={draftSettings.backgroundColor}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, backgroundColor: e.target.value })
                            }
                            className="h-9 w-12 cursor-pointer rounded border border-stone-700 bg-transparent"
                          />
                          <span className="font-tabular text-xs text-stone-300">
                            {draftSettings.backgroundColor}
                          </span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-400">Chế độ trưng bày</label>
                        <select
                          value={draftSettings.themeMode}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              themeMode: e.target.value as MuseumSettings['themeMode'],
                            })
                          }
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white"
                        >
                          <option value="classical-dark">Cổ điển Tối sang trọng</option>
                          <option value="archival-ivory">Giấy Lưu trữ Cổ điển</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Background Music */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AudioLines className="h-4 w-4 text-amber-300" />
                        <h4 className="text-sm font-semibold text-stone-200">Nhạc nền Bảo tàng</h4>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Tải MP3/WAV lên Google Drive</span>
                        <input
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadMusicToDrive(f);
                          }}
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <input
                          type="text"
                          value={draftSettings.bgMusicTitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, bgMusicTitle: e.target.value })
                          }
                          placeholder="Tên bản nhạc nền"
                          className="w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.bgMusicTitle}
                          defaultSize={12}
                          defaultColor="#F5F5F4"
                          minSize={10}
                          maxSize={24}
                          onChange={(next) => updateSettingTextStyle('bgMusicTitle', next)}
                        />
                      </div>
                      <div>
                        <input
                          type="text"
                          value={draftSettings.bgMusicUrl}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, bgMusicUrl: e.target.value })
                          }
                          placeholder="URL nhạc nền (để trống sẽ phát hòa âm cổ điển tích hợp sẵn)"
                          className="w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 16:9 Grand Lobby TV MP4 Upload & Idle Text */}
                  <div className="rounded-xl border border-amber-500/30 bg-black/30 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Tv className="h-4 w-4 text-amber-300" />
                        <div>
                          <h4 className="text-sm font-semibold text-amber-200">
                            Tivi Đại sảnh 16:9 (Video MP4 &amp; Chữ chào mừng)
                          </h4>
                          <p className="text-xs text-stone-400">
                            Khi khách bấm phát video trên tivi đại sảnh, nhạc nền web tự dừng và tự phát lại khi video kết thúc.
                          </p>
                        </div>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-500/40 bg-stone-900 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-stone-800">
                        <Upload className="h-3.5 w-3.5 text-amber-300" />
                        <span>Tải file MP4 lên Google Drive</span>
                        <input
                          type="file"
                          accept="video/mp4,video/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleUploadLobbyTvVideoToDrive(f);
                          }}
                        />
                      </label>
                    </div>

                    {uploadPercent !== null && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-amber-200">
                          <span>Đang tải tệp lên Google Drive...</span>
                          <span className="font-tabular">{uploadPercent}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                          <div
                            className="h-full bg-amber-400 transition-all"
                            style={{ width: `${uploadPercent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Tiêu đề chương trình / Video trên Tivi
                        </label>
                        <input
                          type="text"
                          maxLength={160}
                          value={draftSettings.lobbyTvVideoTitle}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              lobbyTvVideoTitle: e.target.value,
                            })
                          }
                          placeholder="Phim Giới thiệu Bảo tàng Số HTV"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.lobbyTvVideoTitle}
                          defaultSize={22}
                          defaultColor="#F8DF9B"
                          minSize={12}
                          maxSize={34}
                          onChange={(next) => updateSettingTextStyle('lobbyTvVideoTitle', next)}
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-stone-300">
                            Đường dẫn tệp MP4 (Google Drive / URL trực tiếp)
                          </label>
                          {draftSettings.lobbyTvVideoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSettings({
                                  ...draftSettings,
                                  lobbyTvVideoUrl: '',
                                  lobbyTvVideoDriveId: '',
                                })
                              }
                              className="text-[11px] text-red-300 hover:text-red-200"
                            >
                              Xóa video
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          maxLength={1000}
                          value={draftSettings.lobbyTvVideoUrl}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              lobbyTvVideoUrl: e.target.value,
                              lobbyTvVideoDriveId:
                                extractDriveFileId(e.target.value) || draftSettings.lobbyTvVideoDriveId,
                            })
                          }
                          placeholder="Tải file .mp4 bằng nút bên trên hoặc dán link Google Drive"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-700/70 bg-black/40 px-3.5 py-2.5">
                      <div>
                        <p className="text-xs font-medium text-amber-100">
                          Hiển thị nguyên mô hình Tivi 3D ở Đại sảnh
                        </p>
                        <p className="text-[11px] text-stone-400">
                          Tắt để ẩn toàn bộ kệ và màn hình tivi trong sảnh. Dù bật hay tắt mô hình, tiếng của clip MP4 trong tivi vẫn tự động phát xuyên suốt bảo tàng.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draftSettings.lobbyTvVisible !== false}
                        onClick={() =>
                          setDraftSettings({
                            ...draftSettings,
                            lobbyTvVisible: draftSettings.lobbyTvVisible === false,
                          })
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                          draftSettings.lobbyTvVisible !== false
                            ? 'border-emerald-400/60 bg-emerald-600'
                            : 'border-stone-600 bg-stone-800'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            draftSettings.lobbyTvVisible !== false ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-300">
                        Dòng chữ hiển thị trên Tivi khi chưa phát / khi đã phát hết file
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={draftSettings.lobbyTvIdleMessage}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            lobbyTvIdleMessage: e.target.value,
                          })
                        }
                        placeholder="Chào mừng bạn đến tham quan bảo tàng số HTV"
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={draftSettings.textStyles?.lobbyTvIdleMessage}
                        defaultSize={46}
                        defaultColor="#FBE9B8"
                        minSize={20}
                        maxSize={72}
                        onChange={(next) => updateSettingTextStyle('lobbyTvIdleMessage', next)}
                      />
                    </div>
                  </div>

                  {/* Upper Wrapping LED Marquee Ticker Banner */}
                  <div className="rounded-xl border border-red-500/35 bg-black/30 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-red-400" />
                        <div>
                          <h4 className="text-sm font-semibold text-red-300">
                            Bảng LED chạy chữ đỏ bao quanh trên Đại sảnh
                          </h4>
                          <p className="text-xs text-stone-400">
                            Dải đèn LED đỏ bản lớn chạy chữ vòng tròn 360° phía trên Đại sảnh bảo tàng. Nội dung cập nhật ngay sau khi bấm Lưu cấu hình.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draftSettings.lobbyLedMarqueeEnabled !== false}
                        onClick={() =>
                          setDraftSettings({
                            ...draftSettings,
                            lobbyLedMarqueeEnabled: draftSettings.lobbyLedMarqueeEnabled === false,
                          })
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                          draftSettings.lobbyLedMarqueeEnabled !== false
                            ? 'border-red-400/70 bg-red-600'
                            : 'border-stone-600 bg-stone-800'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            draftSettings.lobbyLedMarqueeEnabled !== false
                              ? 'translate-x-6'
                              : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-300">
                        Nội dung chữ chạy trên bảng LED Đại sảnh
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={draftSettings.lobbyLedMarqueeText ?? ''}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            lobbyLedMarqueeText: e.target.value,
                          })
                        }
                        placeholder="CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV · ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH"
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-red-400"
                      />
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Font chữ bảng LED
                        </label>
                        <select
                          value={sanitizeLedMarqueeFontFamily(draftSettings.lobbyLedMarqueeFontFamily)}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              lobbyLedMarqueeFontFamily: sanitizeLedMarqueeFontFamily(
                                e.target.value
                              ),
                            })
                          }
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/60 px-3 py-2 text-xs text-white outline-none focus:border-red-400"
                        >
                          {LED_MARQUEE_FONT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-stone-900">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-stone-300">
                            Chiều cao chữ trên bảng LED
                          </label>
                          <span className="font-tabular text-[11px] text-red-300">
                            {clampLedMarqueeFontSize(draftSettings.lobbyLedMarqueeFontSize)} px (~
                            {Math.round(
                              (clampLedMarqueeFontSize(draftSettings.lobbyLedMarqueeFontSize) /
                                320) *
                                100
                            )}
                            % bảng)
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2.5">
                          <input
                            type="range"
                            min={MIN_LED_MARQUEE_FONT_SIZE}
                            max={MAX_LED_MARQUEE_FONT_SIZE}
                            step={2}
                            value={clampLedMarqueeFontSize(draftSettings.lobbyLedMarqueeFontSize)}
                            onChange={(e) =>
                              setDraftSettings({
                                ...draftSettings,
                                lobbyLedMarqueeFontSize: clampLedMarqueeFontSize(e.target.value),
                              })
                            }
                            className="h-1.5 flex-1 cursor-pointer accent-red-500"
                          />
                          <input
                            type="number"
                            min={MIN_LED_MARQUEE_FONT_SIZE}
                            max={MAX_LED_MARQUEE_FONT_SIZE}
                            value={clampLedMarqueeFontSize(draftSettings.lobbyLedMarqueeFontSize)}
                            onChange={(e) =>
                              setDraftSettings({
                                ...draftSettings,
                                lobbyLedMarqueeFontSize: clampLedMarqueeFontSize(e.target.value),
                              })
                            }
                            className="w-16 rounded-lg border border-stone-700 bg-black/60 px-2 py-1 text-center font-tabular text-xs text-white outline-none focus:border-red-400"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Live LED Marquee Typography Preview */}
                    {(() => {
                      const previewFont = resolveLedMarqueeFontSpec(
                        draftSettings.lobbyLedMarqueeFontFamily
                      );
                      const previewSizePx = clampLedMarqueeFontSize(
                        draftSettings.lobbyLedMarqueeFontSize
                      );
                      // Mirror the 320px 3D LED canvas inside a 56px tall preview strip
                      const scaledPreviewFontSize = Math.max(
                        11,
                        Math.round((previewSizePx / 320) * 56)
                      );
                      const previewText = (
                        (draftSettings.lobbyLedMarqueeText ?? '').trim() ||
                        'CHÀO MỪNG QUÝ KHÁCH ĐẾN VỚI BẢO TÀNG SỐ HTV'
                      ).toUpperCase();
                      const isModified =
                        sanitizeLedMarqueeFontFamily(draftSettings.lobbyLedMarqueeFontFamily) !==
                          DEFAULT_LED_MARQUEE_FONT_FAMILY ||
                        previewSizePx !== DEFAULT_LED_MARQUEE_FONT_SIZE;
                      return (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-stone-400">
                            <span>Xem trước tỷ lệ chữ trên dải LED đỏ (cao 1,5 m)</span>
                            {isModified && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftSettings({
                                    ...draftSettings,
                                    lobbyLedMarqueeFontFamily: DEFAULT_LED_MARQUEE_FONT_FAMILY,
                                    lobbyLedMarqueeFontSize: DEFAULT_LED_MARQUEE_FONT_SIZE,
                                  })
                                }
                                className="rounded border border-stone-700 px-2 py-0.5 text-[10px] text-stone-300 hover:bg-stone-800"
                              >
                                Khôi phục mặc định
                              </button>
                            )}
                          </div>
                          <div className="relative flex h-14 items-center overflow-hidden rounded-lg border-y-2 border-red-500 bg-[#140204] px-3 shadow-inner">
                            <span
                              className="whitespace-nowrap tracking-wide text-red-500"
                              style={{
                                fontFamily: previewFont.cssFamily,
                                fontWeight: Number(previewFont.weight),
                                fontSize: `${scaledPreviewFontSize}px`,
                                lineHeight: 1,
                                textShadow: '0 0 10px rgba(255, 34, 34, 0.9)',
                              }}
                            >
                              {previewText}   ✦   {previewText}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Seasonal Holiday Theme: Noel Snow & Tet Hoa Mai */}
                  <div className="rounded-xl border border-amber-500/25 bg-black/30 p-5 space-y-4">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-300" />
                      <div>
                        <h4 className="text-sm font-semibold text-amber-200">
                          Hiệu ứng Lễ hội &amp; Chủ đề Mùa (Noel / Tết)
                        </h4>
                        <p className="text-xs text-stone-400">
                          Bật hiệu ứng tuyết rơi Noel hoặc hoa mai / hoa đào kèm câu liễn câu đối treo dọc 2 bên bảo tàng (không chiếm không gian phía trên).
                        </p>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-300">
                        Chế độ chủ đề mùa đang bật
                      </label>
                      <select
                        value={draftSettings.seasonalTheme}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            seasonalTheme: e.target.value as MuseumSettings['seasonalTheme'],
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                      >
                        <option value="none">Mặc định (Không bật hiệu ứng lễ hội)</option>
                        <option value="noel">Giáng Sinh (Noel) — Hiệu ứng Tuyết rơi</option>
                        <option value="tet">Tết Nguyên Đán — Hoa mai / Hoa đào &amp; Câu đối dọc 2 bên</option>
                      </select>
                    </div>

                    {draftSettings.seasonalTheme === 'noel' && (
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Lời chúc Giáng Sinh (hiển thị trên dải băng Noel)
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={draftSettings.noelGreeting}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, noelGreeting: e.target.value })
                          }
                          placeholder="Giáng Sinh An Lành · Mùa Lễ Hội tại Bảo tàng Thiết bị Cổ HTV"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.noelGreeting}
                          defaultSize={16}
                          defaultColor="#FEF3C7"
                          minSize={11}
                          maxSize={34}
                          onChange={(next) => updateSettingTextStyle('noelGreeting', next)}
                        />
                      </div>
                    )}

                    {draftSettings.seasonalTheme === 'tet' && (
                      <div className="space-y-3 border-t border-stone-800/80 pt-3">
                        <div>
                          <label className="block text-xs font-medium text-stone-300 mb-2">
                            Chọn loại hoa rơi ngày Tết
                          </label>
                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSettings({ ...draftSettings, tetFlowerType: 'mai' })
                              }
                              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                (draftSettings.tetFlowerType || 'mai') === 'mai'
                                  ? 'border-yellow-400 bg-yellow-500/20 text-yellow-200'
                                  : 'border-stone-700 bg-black/40 text-stone-300 hover:border-yellow-500/40'
                              }`}
                            >
                              <span aria-hidden="true" className="text-base leading-none text-yellow-300">
                                ✿
                              </span>
                              <span>Hoa mai vàng</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSettings({ ...draftSettings, tetFlowerType: 'dao' })
                              }
                              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                                draftSettings.tetFlowerType === 'dao'
                                  ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                                  : 'border-stone-700 bg-black/40 text-stone-300 hover:border-pink-500/40'
                              }`}
                            >
                              <span aria-hidden="true" className="text-base leading-none text-pink-300">
                                ✿
                              </span>
                              <span>Hoa đào hồng</span>
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-stone-300">
                            Lời chúc Tết ngắn (nổi nhỏ giữa trên, không đẩy thấp khung 3D)
                          </label>
                          <input
                            type="text"
                            maxLength={200}
                            value={draftSettings.tetGreeting}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, tetGreeting: e.target.value })
                            }
                            placeholder="Chúc Mừng Năm Mới · An Khang Thịnh Vượng"
                            className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                          />
                          <TextStyleControl
                            value={draftSettings.textStyles?.tetGreeting}
                            defaultSize={14}
                            defaultColor="#FEF08A"
                            minSize={11}
                            maxSize={20}
                            onChange={(next) => updateSettingTextStyle('tetGreeting', next)}
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-stone-300">
                              Câu liễn / Câu đối dọc bên trái
                            </label>
                            <input
                              type="text"
                              maxLength={160}
                              value={draftSettings.tetCoupletLeft}
                              onChange={(e) =>
                                setDraftSettings({ ...draftSettings, tetCoupletLeft: e.target.value })
                              }
                              placeholder="Tân niên hạnh phúc bình an tiến"
                              className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                            />
                            <TextStyleControl
                              value={draftSettings.textStyles?.tetCoupletLeft}
                              defaultSize={13}
                              defaultColor="#FDE68A"
                              minSize={10}
                              maxSize={18}
                              onChange={(next) => updateSettingTextStyle('tetCoupletLeft', next)}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-stone-300">
                              Câu liễn / Câu đối dọc bên phải
                            </label>
                            <input
                              type="text"
                              maxLength={160}
                              value={draftSettings.tetCoupletRight}
                              onChange={(e) =>
                                setDraftSettings({ ...draftSettings, tetCoupletRight: e.target.value })
                              }
                              placeholder="Xuân nhật vinh hoa phú quý lai"
                              className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                            />
                            <TextStyleControl
                              value={draftSettings.textStyles?.tetCoupletRight}
                              defaultSize={13}
                              defaultColor="#FDE68A"
                              minSize={10}
                              maxSize={18}
                              onChange={(next) => updateSettingTextStyle('tetCoupletRight', next)}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Homepage Hero, Heritage & Footer Content */}
                  <div className="rounded-xl border border-stone-800 bg-black/25 p-5 space-y-4">
                    <div>
                      <h4 className="text-sm font-semibold text-stone-200">
                        Nội dung Trang chủ &amp; Chân trang (Hero / Lịch sử / Footer)
                      </h4>
                      <p className="mt-0.5 text-xs text-stone-400">
                        Chỉnh sửa trực tiếp chữ đầu trang, đoạn giới thiệu di sản và thông tin cố định dưới chân trang mà không cần sửa code.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Tiêu đề lớn đầu trang (Hero)
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          value={draftSettings.heroTitle}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, heroTitle: e.target.value })
                          }
                          placeholder="Ví dụ: Lưu giữ ký ức phát thanh và truyền hình Sài Gòn"
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.heroTitle}
                          defaultSize={36}
                          defaultColor="#FBF5E9"
                          minSize={16}
                          maxSize={64}
                          onChange={(next) => updateSettingTextStyle('heroTitle', next)}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Mô tả ngắn đầu trang
                        </label>
                        <textarea
                          rows={2}
                          maxLength={600}
                          value={draftSettings.heroDescription}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, heroDescription: e.target.value })
                          }
                          placeholder="Khám phá bộ sưu tập thiết bị..."
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.heroDescription}
                          defaultSize={15}
                          defaultColor="#D6D3D1"
                          minSize={11}
                          maxSize={28}
                          onChange={(next) => updateSettingTextStyle('heroDescription', next)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-stone-300">
                            Ảnh đại sảnh đầu trang (Hero)
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800">
                            <Upload className="h-3.5 w-3.5" />
                            <span>Tải ảnh lên Google Drive</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) {
                                  void handleUploadImageToDrive(f, (url) =>
                                    setDraftSettings((prev) => ({
                                      ...prev,
                                      heroImageUrl: url,
                                    }))
                                  );
                                }
                              }}
                            />
                          </label>
                        </div>
                        <input
                          type="text"
                          maxLength={1000}
                          value={draftSettings.heroImageUrl}
                          onChange={(e) =>
                            setDraftSettings({ ...draftSettings, heroImageUrl: e.target.value })
                          }
                          placeholder="URL ảnh đại sảnh (hoặc dùng ảnh mặc định)"
                          className="w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>

                    <div className="border-t border-stone-800/80 pt-4 space-y-3">
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-stone-300">
                            Nhãn mục giới thiệu (Lịch sử HTV)
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={draftSettings.heritageEyebrow}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, heritageEyebrow: e.target.value })
                            }
                            placeholder="01. Di sản kỹ thuật truyền hình"
                            className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                          />
                          <TextStyleControl
                            value={draftSettings.textStyles?.heritageEyebrow}
                            defaultSize={12}
                            defaultColor="#FCD34D"
                            minSize={10}
                            maxSize={24}
                            onChange={(next) => updateSettingTextStyle('heritageEyebrow', next)}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-300">
                            Tiêu đề mục giới thiệu
                          </label>
                          <input
                            type="text"
                            maxLength={200}
                            value={draftSettings.heritageTitle}
                            onChange={(e) =>
                              setDraftSettings({ ...draftSettings, heritageTitle: e.target.value })
                            }
                            placeholder="Từ những thước phim truyền hình đầu tiên..."
                            className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                          />
                          <TextStyleControl
                            value={draftSettings.textStyles?.heritageTitle}
                            defaultSize={28}
                            defaultColor="#FBF5E9"
                            minSize={14}
                            maxSize={48}
                            onChange={(next) => updateSettingTextStyle('heritageTitle', next)}
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-300">
                          Đoạn văn giới thiệu di sản (mục 01. Di sản kỹ thuật truyền hình)
                        </label>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={draftSettings.heritageDescription}
                          onChange={(e) =>
                            setDraftSettings({
                              ...draftSettings,
                              heritageDescription: e.target.value,
                            })
                          }
                          placeholder="Mỗi máy quay trường quay, micro ruy-băng hay đầu băng từ..."
                          className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-amber-500"
                        />
                        <TextStyleControl
                          value={draftSettings.textStyles?.heritageDescription}
                          defaultSize={15}
                          defaultColor="#D6D3D1"
                          minSize={11}
                          maxSize={28}
                          onChange={(next) => updateSettingTextStyle('heritageDescription', next)}
                        />
                      </div>
                    </div>

                    <div className="border-t border-stone-800/80 pt-4">
                      <label className="block text-xs font-medium text-stone-300">
                        Thông tin cố định dưới chân trang (Footer)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={draftSettings.footerText}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, footerText: e.target.value })
                        }
                        placeholder="Ví dụ: Bảo tàng Thiết bị Cổ HTV · Đài Phát thanh & Truyền hình Thành phố Hồ Chí Minh"
                        className="mt-1.5 w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500"
                      />
                      <TextStyleControl
                        value={draftSettings.textStyles?.footerText}
                        defaultSize={11}
                        defaultColor="#A8A29E"
                        minSize={10}
                        maxSize={24}
                        onChange={(next) => updateSettingTextStyle('footerText', next)}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveSettings}
                      disabled={savingSettings}
                      className="museum-gold-sheen flex items-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold text-stone-950 disabled:opacity-60"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingSettings ? 'Đang lưu...' : 'Lưu cấu hình giao diện'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 4: CUSTOM FIELDS */}
              {activeTab === 'fields' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                      Quản lý trường thông tin mở rộng ("Thêm trường")
                    </h3>
                    <p className="text-xs text-stone-400">
                      Các trường được thêm tại đây sẽ xuất hiện trong biểu mẫu nhập thiết bị và trong bảng hồ sơ 3D của người xem.
                    </p>
                  </div>

                  <div className="space-y-2 rounded-xl border border-stone-800 bg-black/25 p-4">
                    <div className="flex flex-wrap gap-3">
                      <input
                        type="text"
                        maxLength={80}
                        value={newFieldLabel}
                        onChange={(e) => setNewFieldLabel(e.target.value)}
                        placeholder="Nhập tên trường mới (ví dụ: Tần số phát sóng, Trọng lượng, Người hiến tặng...)"
                        className="min-w-[240px] flex-1 rounded-lg border border-stone-700 bg-black/50 px-4 py-2.5 text-sm text-white outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomFieldDef}
                        className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-5 py-2.5 text-xs font-semibold text-stone-950 whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" />
                        <span>Thêm trường</span>
                      </button>
                    </div>
                    <TextStyleControl
                      label="Size & màu mặc định cho trường mới"
                      value={newFieldStyle}
                      defaultSize={12}
                      defaultColor="#FEF3C7"
                      minSize={10}
                      maxSize={26}
                      onChange={setNewFieldStyle}
                    />
                  </div>

                  <div className="divide-y divide-stone-800 rounded-xl border border-stone-800 bg-[#1a1613]">
                    {draftSettings.customFieldDefs.map((def, defIdx) => (
                      <div key={def.key} className="space-y-2 px-4 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <input
                              type="text"
                              maxLength={80}
                              value={def.label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftSettings((prev) => {
                                  const next = [...prev.customFieldDefs];
                                  if (next[defIdx]) next[defIdx] = { ...next[defIdx], label: val };
                                  return { ...prev, customFieldDefs: next };
                                });
                              }}
                              className="w-full max-w-md rounded border border-stone-700/80 bg-black/40 px-2.5 py-1 text-sm font-medium text-stone-100 outline-none focus:border-amber-500"
                            />
                            <p className="mt-1 font-tabular text-[11px] text-stone-500">Mã trường: {def.key}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftSettings((prev) => ({
                                ...prev,
                                customFieldDefs: prev.customFieldDefs.filter((d) => d.key !== def.key),
                              }))
                            }
                            className="rounded-lg border border-red-500/30 p-1.5 text-red-300 hover:bg-red-950/60"
                            aria-label={`Xóa trường ${def.label}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <TextStyleControl
                          label="Cỡ & màu mặc định của trường"
                          value={{ fontSize: def.fontSize, color: def.color }}
                          defaultSize={12}
                          defaultColor="#FEF3C7"
                          minSize={10}
                          maxSize={26}
                          onChange={(nextStyle) =>
                            setDraftSettings((prev) => {
                              const next = [...prev.customFieldDefs];
                              if (next[defIdx]) {
                                next[defIdx] = {
                                  ...next[defIdx],
                                  fontSize: nextStyle.fontSize,
                                  color: nextStyle.color,
                                };
                              }
                              return { ...prev, customFieldDefs: next };
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveSettings}
                      disabled={savingSettings}
                      className="museum-gold-sheen flex items-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold text-stone-950 disabled:opacity-60"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingSettings ? 'Đang lưu...' : 'Lưu danh sách trường lên Đám mây'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 5: SECURITY & MOBILE LINK */}
              {activeTab === 'security' && (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-6 space-y-3">
                    <h4 className="font-editorial text-2xl font-semibold text-amber-100">
                      Liên kết truy cập từ điện thoại (24/7)
                    </h4>
                    <p className="text-xs leading-relaxed text-stone-300">
                      Do danh mục được lưu trên Firebase Firestore và mô hình .glb được lưu trên Google Drive, khách tham quan dùng điện thoại chỉ cần mở đường dẫn dưới đây bất cứ lúc nào, kể cả khi máy tính cá nhân của bạn đã tắt hoàn toàn:
                    </p>
                    <div className="rounded-lg border border-amber-500/30 bg-black/50 p-3 font-tabular text-xs text-amber-200 break-all">
                      {typeof window !== 'undefined' ? window.location.origin : ''}
                    </div>
                  </div>

                  <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-6 space-y-4">
                    <h4 className="font-editorial text-2xl font-semibold text-amber-100">
                      Đổi mật khẩu quản trị
                    </h4>
                    {!backendAvailable ? (
                      <p className="text-xs leading-relaxed text-stone-400">
                        Trang web đang chạy ở chế độ Web Tĩnh (Firebase Hosting / Vercel). Quyền quản trị được bảo vệ trực tiếp qua xác thực tài khoản Google chủ sở hữu (<code className="text-amber-300">nguyenminhquanhtv@gmail.com</code>) và luật bảo mật Firebase Firestore Rules.
                      </p>
                    ) : usingEnvPasscode ? (
                      <p className="text-xs leading-relaxed text-stone-400">
                        Mật khẩu quản trị hiện đang được khóa theo biến môi trường{' '}
                        <code className="text-amber-300">ADMIN_PASSCODE</code>. Hãy cập nhật trong phần Settings → Secrets nếu cần đổi.
                      </p>
                    ) : (
                      <form onSubmit={handleChangePassword} className="space-y-3">
                        <input
                          type="password"
                          required
                          value={currentPwd}
                          onChange={(e) => setCurrentPwd(e.target.value)}
                          placeholder="Mật khẩu hiện tại"
                          className="w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white"
                        />
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={newPwd}
                          onChange={(e) => setNewPwd(e.target.value)}
                          placeholder="Mật khẩu mới (tối thiểu 6 ký tự)"
                          className="w-full rounded-lg border border-stone-700 bg-black/50 px-3.5 py-2 text-xs text-white"
                        />
                        <button
                          type="submit"
                          className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
                        >
                          Cập nhật mật khẩu
                        </button>
                      </form>
                    )}
                  </div>

                  <div className="rounded-xl border border-amber-500/25 bg-[#1a1613] p-6 space-y-4 md:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-editorial text-2xl font-semibold text-amber-100">
                          Chế độ Bảo trì Bảo tàng
                        </h4>
                        <p className="mt-1 text-xs text-stone-400">
                          Bật chế độ bảo trì khi đang cập nhật hiện vật (yêu cầu mật khẩu bảo trì hoặc biến MAINTENANCE_PASSCODE để vào trang), hoặc mở cửa cho mọi người tham quan tự do.
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          draftSettings.maintenanceMode
                            ? 'border border-amber-500/40 bg-amber-950/70 text-amber-200'
                            : 'border border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                        }`}
                      >
                        {draftSettings.maintenanceMode ? 'Đang bật Bảo trì' : 'Đang mở cửa tự do'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleSetMaintenanceMode(true)}
                        className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all disabled:opacity-60 ${
                          draftSettings.maintenanceMode
                            ? 'border-amber-400 bg-amber-950/50'
                            : 'border-stone-800 bg-black/35 hover:border-amber-500/40'
                        }`}
                      >
                        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <div>
                          <p className="text-xs font-semibold text-amber-100">
                            1. Bật Bảo trì (Hiện bảng thông báo &amp; ô mật khẩu)
                          </p>
                          <p className="mt-1 text-[11px] text-stone-400">
                            Hiện: &ldquo;Bảo tàng đang trong thời gian bảo trì, vui lòng quay lại sau thời gian bảo trì&rdquo;
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => void handleSetMaintenanceMode(false)}
                        className={`flex items-start gap-3 rounded-xl border p-4 text-left transition-all disabled:opacity-60 ${
                          !draftSettings.maintenanceMode
                            ? 'border-emerald-400 bg-emerald-950/40'
                            : 'border-stone-800 bg-black/35 hover:border-emerald-500/40'
                        }`}
                      >
                        <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                        <div>
                          <p className="text-xs font-semibold text-emerald-100">
                            2. Mở cửa tham quan không cần bảo trì
                          </p>
                          <p className="mt-1 text-[11px] text-stone-400">
                            Cho phép tất cả khách vào tham quan Đại sảnh 3D và thiết bị bình thường.
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {/* TAB: VISITOR ANALYTICS */}
              {activeTab === 'analytics' && (() => {
                const todayKey = getVietnamDateKey();
                const todayStats = dailyVisitStats.find((d) => d.id === todayKey);
                const maxDailyVisits = Math.max(
                  1,
                  ...dailyVisitStats.map((d) => d.totalVisits)
                );
                const formatDateLabel = (id: string) => {
                  const raw = id.replace(/^day_/, '');
                  const parts = raw.split('-');
                  if (parts.length === 3) {
                    const label = `${parts[2]}/${parts[1]}/${parts[0]}`;
                    return id === todayKey ? `${label} (Hôm nay)` : label;
                  }
                  return id;
                };

                return (
                  <div className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h3 className="font-editorial text-2xl font-semibold text-amber-100">
                          Thống kê lượt truy cập bảo tàng
                        </h3>
                        <p className="text-xs text-stone-400">
                          Số liệu lưu trữ trực tiếp trên Firebase Firestore cho toàn bộ khách vào đường dẫn web (hiển thị đồng bộ với Bảng LED tại Đại sảnh).
                        </p>
                      </div>
                      {firebaseUser && (
                        <button
                          type="button"
                          disabled={resettingStats}
                          onClick={handleRequestResetVisitStats}
                          className="flex items-center gap-1.5 rounded-lg border border-red-500/45 bg-red-950/50 px-3.5 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-900/60 disabled:opacity-60 whitespace-nowrap"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${resettingStats ? 'animate-spin' : ''}`} />
                          <span>Reset số lượng tham quan</span>
                        </button>
                      )}
                    </div>

                    {!firebaseUser ? (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-6 space-y-3">
                        <p className="text-sm font-medium text-amber-200">
                          Cần đăng nhập tài khoản Google chủ sở hữu để xem số liệu thống kê
                        </p>
                        <p className="text-xs text-stone-300">
                          Để bảo mật số liệu truy cập, chỉ tài khoản Google chủ sở hữu (<code className="text-amber-300">nguyenminhquanhtv@gmail.com</code>) mới có quyền đọc báo cáo thống kê từ Firestore. Khách truy cập vẫn được tự động đếm lượt ngay cả khi chưa đăng nhập.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleGoogleConnect()}
                          className="museum-gold-sheen rounded-lg px-4 py-2 text-xs font-semibold text-stone-950"
                        >
                          Đăng nhập Google chủ sở hữu
                        </button>
                      </div>
                    ) : statsError ? (
                      <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-5 text-xs text-red-200 space-y-2">
                        <p className="font-semibold">Không thể đọc thống kê từ Firestore</p>
                        <p>{statsError}</p>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                          <div className="rounded-xl border border-amber-500/30 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Tổng lượt truy cập web
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-amber-300">
                              {(visitOverview?.totalVisits ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                          <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Hôm nay
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-emerald-300">
                              {(todayStats?.totalVisits ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                          <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Vào Phòng Tranh
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-stone-100">
                              {(visitOverview?.paintingsVisits ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                          <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Vào Phòng Thiết bị
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-stone-100">
                              {(visitOverview?.exhibitsVisits ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                          <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Vào Phòng Ảnh
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-stone-100">
                              {(visitOverview?.guestbookVisits ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                          <div className="rounded-xl border border-stone-800 bg-[#1a1613] p-4">
                            <p className="text-[11px] uppercase tracking-wider text-stone-400">
                              Mở xem 3D 360°
                            </p>
                            <p className="font-tabular mt-1.5 text-3xl font-bold text-amber-200">
                              {(visitOverview?.viewer360Opens ?? 0).toLocaleString('vi-VN')}
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-stone-800 bg-[#1a1613] overflow-hidden">
                          <div className="border-b border-stone-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-editorial text-lg font-semibold text-amber-100">
                              Chi tiết theo ngày (14 ngày gần nhất)
                            </h4>
                            <span className="text-[11px] text-stone-400">
                              Mỗi phiên trình duyệt của khách tính 1 lượt (tải lại trang không bị đếm trùng)
                            </span>
                          </div>

                          {dailyVisitStats.length === 0 ? (
                            <div className="p-6 text-center text-xs text-stone-400">
                              Chưa có dữ liệu truy cập theo ngày. Lượt truy cập sẽ hiển thị tự động ngay khi có người mở trang web.
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b border-stone-800 bg-black/30 text-[11px] uppercase tracking-wider text-stone-400">
                                  <tr>
                                    <th className="px-5 py-3">Ngày (Giờ VN)</th>
                                    <th className="px-4 py-3 text-right">Truy cập web</th>
                                    <th className="px-4 py-3 text-right">Phòng Tranh</th>
                                    <th className="px-4 py-3 text-right">Phòng Thiết bị</th>
                                    <th className="px-4 py-3 text-right">Phòng Ảnh</th>
                                    <th className="px-4 py-3 text-right">Xem 3D 360°</th>
                                    <th className="hidden sm:table-cell px-5 py-3 w-40">Mức độ</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-800/70">
                                  {dailyVisitStats.map((day) => {
                                    const pct = Math.max(
                                      4,
                                      Math.round((day.totalVisits / maxDailyVisits) * 100)
                                    );
                                    return (
                                      <tr key={day.id} className="hover:bg-white/[0.02]">
                                        <td className="px-5 py-3 font-medium text-stone-200 whitespace-nowrap">
                                          {formatDateLabel(day.id)}
                                        </td>
                                        <td className="px-4 py-3 text-right font-tabular font-semibold text-amber-300">
                                          {day.totalVisits.toLocaleString('vi-VN')}
                                        </td>
                                        <td className="px-4 py-3 text-right font-tabular text-stone-300">
                                          {day.paintingsVisits.toLocaleString('vi-VN')}
                                        </td>
                                        <td className="px-4 py-3 text-right font-tabular text-stone-300">
                                          {day.exhibitsVisits.toLocaleString('vi-VN')}
                                        </td>
                                        <td className="px-4 py-3 text-right font-tabular text-stone-300">
                                          {(day.guestbookVisits ?? 0).toLocaleString('vi-VN')}
                                        </td>
                                        <td className="px-4 py-3 text-right font-tabular text-amber-200">
                                          {day.viewer360Opens.toLocaleString('vi-VN')}
                                        </td>
                                        <td className="hidden sm:table-cell px-5 py-3">
                                          <div className="h-2 w-full rounded-full bg-stone-800 overflow-hidden">
                                            <div
                                              className="h-full rounded-full bg-amber-400"
                                              style={{ width: `${pct}%` }}
                                            />
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        danger={confirmState?.danger}
        busy={confirmBusy}
        confirmLabel={confirmState?.confirmLabel || 'Xác nhận xóa'}
        onConfirm={handleExecuteConfirm}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
