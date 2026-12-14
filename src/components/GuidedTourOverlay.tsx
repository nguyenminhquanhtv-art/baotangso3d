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
          {isReady ? 'Chuẩn bị hoàn tất' : 'Guided Tour'}
        </p>

        <h2 className="font-editorial mt-2 text-xl sm:text-2xl font-semibold leading-snug text-amber-50">
          {isReady
            ? 'Bảo tàng đã chuẩn bị xong!'
            : 'Vui lòng đợi tí để bảo tàng chuẩn bị cho Tour tham quan tự động của bạn'}
        </h2>

        <div className="mt-5 space-y-2">
          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
            <div
              className={`h-full transition-all duration-300 ${
                isReady ? 'bg-emerald-400' : 'museum-gold-sheen'
              }`}
              style={{ width: `${isReady ? 100 : progress.percent}%` }}
            />
          </div>
          <p className="font-tabular text-right text-[11px] font-medium text-amber-300/90">
            {isReady ? '100%' : `${progress.percent}%`}
          </p>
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
  onPrev,
  onNext,
  onTogglePause,
  onExit,
  onOpenPhotobooth,
}) => {
  const isFinalStep = stepIndex >= totalSteps - 1;
  const pct = totalSteps > 0 ? Math.round(((stepIndex + 1) / totalSteps) * 100) : 100;

  return (
    <div className="pointer-events-none fixed bottom-3 left-3 z-[60] w-[calc(100vw-1.5rem)] max-w-[268px] sm:bottom-4 sm:left-4 sm:max-w-[290px]">
      <div className="pointer-events-auto overflow-hidden rounded-xl border border-amber-500/40 bg-[#14100d]/92 shadow-[0_12px_36px_rgba(0,0,0,0.78)] backdrop-blur-md">
        <div className="h-0.5 w-full bg-stone-800">
          <div
            className="museum-gold-sheen h-full transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="px-2.5 py-2">
          <div className="flex items-center justify-between gap-1.5 text-[10px] font-tabular uppercase tracking-wider">
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Compass className="h-3 w-3 shrink-0" />
              <span>
                Tour {stepIndex + 1}/{totalSteps}
              </span>
            </span>
            <span className="truncate text-stone-400">
              {isTransitioning ? 'Đang tới…' : step.roomLabel}
            </span>
          </div>

          <div className="mt-0.5 flex items-center gap-1.5">
            <h3 className="font-editorial min-w-0 flex-1 truncate text-sm font-semibold text-amber-50">
              {step.title}
            </h3>
            {step.kind === 'exhibit-viewer' && step.hasAudioGuide && (
              <span title="Đang thuyết minh MP3" className="shrink-0 text-sky-300">
                <AudioLines className="h-3.5 w-3.5" />
              </span>
            )}
          </div>

          {step.kind === 'guestbook-photobooth' && onOpenPhotobooth && (
            <button
              type="button"
              onClick={onOpenPhotobooth}
              className="museum-gold-sheen mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-stone-950"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Chụp ảnh lưu niệm</span>
            </button>
          )}

          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              onClick={onPrev}
              disabled={stepIndex <= 0}
              title="Điểm trước"
              aria-label="Điểm trước"
              className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-amber-500/35 bg-amber-950/55 px-2 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-900/60 whitespace-nowrap"
            >
              {isPaused ? (
                <>
                  <Play className="h-3 w-3 text-amber-300" />
                  <span>Tiếp tục</span>
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3 text-amber-300" />
                  <span>Dừng</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              title={isFinalStep ? 'Kết thúc tham quan' : 'Điểm tiếp theo'}
              className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-[11px] font-medium text-stone-100 hover:bg-stone-800 whitespace-nowrap"
            >
              <span>{isFinalStep ? 'Xong' : 'Tiếp'}</span>
              <SkipForward className="h-3 w-3" />
            </button>

            <button
              type="button"
              onClick={onExit}
              title="Thoát Guided Tour"
              aria-label="Thoát Guided Tour"
              className="flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-950/45 px-2 py-1.5 text-[11px] font-medium text-red-200 hover:bg-red-900/60 whitespace-nowrap"
            >
              <X className="h-3 w-3" />
              <span>Thoát</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
