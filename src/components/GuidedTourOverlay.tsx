import React from 'react';
import {
  AudioLines,
  Camera,
  CheckCircle2,
  Compass,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import type { TourPreloadProgress } from '../lib/glbLoader';
import type { HallRoom } from './MuseumHall3D';

export type GuidedTourPhase = 'idle' | 'preloading' | 'ready_notice' | 'active';

export interface GuidedTourStep {
  id: string;
  room: HallRoom;
  kind:
    | 'lobby-overview'
    | 'lobby-vitrine'
    | 'lobby-tv'
    | 'lobby-painting'
    | 'wing-painting'
    | 'exhibit-corridor'
    | 'exhibit-viewer'
    | 'guestbook-photo'
    | 'guestbook-photobooth';
  title: string;
  subtitle: string;
  roomLabel: string;
  isFinalRoom?: boolean;
  itemIndex?: number;
  exhibitId?: string;
  hasAudioGuide?: boolean;
  durationMs: number;
}

interface TourPreloadModalProps {
  phase: 'preloading' | 'ready_notice';
  progress: TourPreloadProgress;
  onCancel: () => void;
  onStartNow: () => void;
}

export const TourPreloadModal: React.FC<TourPreloadModalProps> = ({
  phase,
  progress,
  onCancel,
  onStartNow,
}) => {
  const isReady = phase === 'ready_notice';

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#171310]/95 p-6 sm:p-7 text-center shadow-[0_28px_80px_rgba(0,0,0,0.85)]">
        <div
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full border ${
            isReady
              ? 'border-emerald-400/50 bg-emerald-950/60 text-emerald-300'
              : 'border-amber-500/40 bg-amber-950/60 text-amber-300'
          }`}
        >
          {isReady ? (
            <CheckCircle2 className="h-7 w-7" />
          ) : (
            <Loader2 className="h-7 w-7 animate-spin" />
          )}
        </div>

        <p className="mt-4 font-tabular text-[11px] uppercase tracking-[0.2em] text-amber-400">
          {isReady ? 'Chuẩn bị hoàn tất' : 'Guided Tour · Bảo tàng Số HTV'}
        </p>

        <h2 className="font-editorial mt-1.5 text-2xl font-semibold text-amber-50">
          {isReady
            ? 'Bảo tàng đã chuẩn bị xong!'
            : 'Xin vui lòng đợi tí để Bảo tàng chuẩn bị'}
        </h2>

        <p className="mt-2 text-xs leading-relaxed text-stone-300">
          {isReady
            ? 'Toàn bộ mô hình 3D, tranh tư liệu và âm thanh thuyết minh đã được tải sẵn về máy. Bắt đầu hành trình tham quan ngay bây giờ!'
            : 'Hệ thống đang tải sẵn toàn bộ mô hình 3D (.GLB), tranh tư liệu và thuyết minh (.MP3) về máy của bạn để tham quan mượt mà, không bị giật lag.'}
        </p>

        <div className="mt-5 space-y-2 text-left">
          <div className="flex items-center justify-between text-xs">
            <span className="truncate pr-2 text-amber-200/90">
              {isReady ? 'Tất cả tư liệu đã sẵn sàng' : progress.currentLabel}
            </span>
            <span className="font-tabular shrink-0 font-semibold text-amber-300">
              {isReady ? '100%' : `${progress.percent}%`}
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-stone-800">
            <div
              className={`h-full transition-all duration-300 ${
                isReady ? 'bg-emerald-400' : 'museum-gold-sheen'
              }`}
              style={{ width: `${isReady ? 100 : progress.percent}%` }}
            />
          </div>

          <div className="flex items-center justify-between font-tabular text-[11px] text-stone-400">
            <span>
              Đã tải: {isReady ? progress.totalCount : progress.completedCount}/{progress.totalCount} tệp
            </span>
            <span>{isReady ? 'Đang mở chuyến tham quan…' : 'Đang lưu bộ nhớ đệm'}</span>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2.5">
          {isReady ? (
            <button
              type="button"
              onClick={onStartNow}
              className="museum-gold-sheen flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold text-stone-950 shadow-lg"
            >
              <Sparkles className="h-4 w-4" />
              <span>Bắt đầu tham quan ngay</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-stone-700 bg-stone-900/90 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 hover:text-white"
            >
              Hủy tham quan tự động
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface TourHudBarProps {
  step: GuidedTourStep;
  stepIndex: number;
  totalSteps: number;
  isPaused: boolean;
  isTransitioning: boolean;
  inViewer: boolean;
  onPrev: () => void;
  onNext: () => void;
  onTogglePause: () => void;
  onExit: () => void;
  onOpenPhotobooth?: () => void;
}

export const TourHudBar: React.FC<TourHudBarProps> = ({
  step,
  stepIndex,
  totalSteps,
  isPaused,
  isTransitioning,
  inViewer,
  onPrev,
  onNext,
  onTogglePause,
  onExit,
  onOpenPhotobooth,
}) => {
  const isFinalStep = stepIndex >= totalSteps - 1;
  const pct = totalSteps > 0 ? Math.round(((stepIndex + 1) / totalSteps) * 100) : 100;

  return (
    <div
      className={`pointer-events-none fixed left-1/2 z-[60] w-[95vw] max-w-2xl -translate-x-1/2 ${
        inViewer ? 'top-[82px]' : 'top-[68px] sm:top-[76px]'
      }`}
    >
      <div className="pointer-events-auto overflow-hidden rounded-2xl border border-amber-500/40 bg-[#14100d]/94 shadow-[0_18px_50px_rgba(0,0,0,0.8)] backdrop-blur-md">
        <div className="h-1 w-full bg-stone-800">
          <div
            className="museum-gold-sheen h-full transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-tabular uppercase tracking-wider">
              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-950/60 px-2 py-0.5 text-amber-200">
                <Compass className="h-3 w-3" />
                <span>
                  Guided Tour · {stepIndex + 1}/{totalSteps}
                </span>
              </span>
              <span className="text-amber-400/90">{step.roomLabel}</span>
              {step.isFinalRoom && (
                <span className="rounded border border-emerald-400/40 bg-emerald-950/60 px-1.5 py-0.5 text-emerald-200">
                  Phòng cuối cùng
                </span>
              )}
              {step.kind === 'exhibit-viewer' && step.hasAudioGuide && (
                <span className="inline-flex items-center gap-1 rounded border border-sky-400/40 bg-sky-950/60 px-1.5 py-0.5 text-sky-200">
                  <AudioLines className="h-3 w-3" />
                  <span>Có thuyết minh MP3</span>
                </span>
              )}
              {isTransitioning && (
                <span className="text-stone-400">Đang di chuyển…</span>
              )}
            </div>

            <h3 className="font-editorial mt-1 truncate text-base sm:text-lg font-semibold text-amber-50">
              {step.title}
            </h3>
            <p className="line-clamp-1 text-xs text-stone-300">{step.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {step.kind === 'guestbook-photobooth' && onOpenPhotobooth && (
              <button
                type="button"
                onClick={onOpenPhotobooth}
                className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-950"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Chụp ảnh lưu niệm</span>
              </button>
            )}

            <button
              type="button"
              onClick={onPrev}
              disabled={stepIndex <= 0}
              title="Điểm trước"
              className="rounded-lg border border-stone-700 bg-stone-900 p-2 text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-950/55 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-900/60"
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-amber-300" />
                  <span>Tiếp tục</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-300" />
                  <span>Tạm dừng</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              title={isFinalStep ? 'Kết thúc tham quan' : 'Điểm tiếp theo'}
              className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-100 hover:bg-stone-800"
            >
              <span>{isFinalStep ? 'Hoàn tất' : 'Tiếp'}</span>
              <SkipForward className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onExit}
              title="Thoát Guided Tour"
              aria-label="Thoát Guided Tour"
              className="rounded-lg border border-red-500/35 bg-red-950/45 p-2 text-red-200 hover:bg-red-900/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
