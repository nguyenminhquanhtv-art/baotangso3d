import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  Send,
  SwitchCamera,
  X,
} from 'lucide-react';

interface VisitorPhotoBoothModalProps {
  open: boolean;
  onClose: () => void;
  onSubmitEntry: (input: {
    visitorName: string;
    message: string;
    photoDataUrl: string;
  }) => Promise<void>;
}

const MAX_PHOTO_DATA_URL_LENGTH = 215000;

function compressSourceToJpegDataUrl(
  source: HTMLVideoElement | HTMLImageElement,
  naturalW: number,
  naturalH: number,
  mirror: boolean
): string {
  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 720, quality: 0.78 },
    { maxDim: 640, quality: 0.72 },
    { maxDim: 560, quality: 0.65 },
    { maxDim: 480, quality: 0.56 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const w = Math.max(160, Math.round(naturalW * scale));
    const h = Math.max(120, Math.round(naturalH * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.save();
    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, 0, 0, w, h);
    ctx.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= MAX_PHOTO_DATA_URL_LENGTH) {
      return dataUrl;
    }
  }

  return canvas.toDataURL('image/jpeg', 0.45);
}

export const VisitorPhotoBoothModal: React.FC<VisitorPhotoBoothModalProps> = ({
  open,
  onClose,
  onSubmitEntry,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flashActive, setFlashActive] = useState(false);

  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [visitorName, setVisitorName] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  };

  useEffect(() => {
    if (!open || capturedPhoto) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Trình duyệt chưa hỗ trợ mở camera trực tiếp. Bạn có thể bấm "Chọn / Chụp ảnh từ thiết bị" bên dưới.'
      );
      return;
    }

    void navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode,
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const vid = videoRef.current;
        if (vid) {
          const markReady = () => {
            if (!cancelled && vid.videoWidth > 0) {
              setCameraReady(true);
            }
          };
          vid.onloadedmetadata = () => {
            void vid.play().catch(() => undefined);
            markReady();
          };
          vid.srcObject = stream;
          void vid.play().catch(() => undefined);
          if (vid.readyState >= 2 && vid.videoWidth > 0) {
            setCameraReady(true);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        setCameraError(
          'Không thể truy cập camera (chưa cấp quyền hoặc thiết bị không có webcam). Bạn vẫn có thể chọn hoặc chụp ảnh từ thiết bị bên dưới.'
        );
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, facingMode, capturedPhoto]);

  useEffect(() => {
    if (!open) {
      setCapturedPhoto('');
      setCountdown(null);
      setSubmitError(null);
    }
  }, [open]);

  if (!open) return null;

  const captureFromVideoNow = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setSubmitError('Camera đang khởi tạo khung hình, vui lòng đợi 1 giây rồi bấm chụp lại.');
      return;
    }
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);
    const dataUrl = compressSourceToJpegDataUrl(
      video,
      video.videoWidth,
      video.videoHeight,
      facingMode === 'user'
    );
    if (dataUrl) {
      setCapturedPhoto(dataUrl);
      setSubmitError(null);
    }
  };

  const startCountdownCapture = () => {
    if (!cameraReady || countdown !== null) return;
    setCountdown(3);
    let current = 3;
    const timer = window.setInterval(() => {
      current -= 1;
      if (current <= 0) {
        window.clearInterval(timer);
        setCountdown(null);
        captureFromVideoNow();
      } else {
        setCountdown(current);
      }
    }, 850);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dataUrl = compressSourceToJpegDataUrl(
        img,
        img.naturalWidth || 720,
        img.naturalHeight || 540,
        false
      );
      URL.revokeObjectURL(objectUrl);
      if (dataUrl) {
        setCapturedPhoto(dataUrl);
        setSubmitError(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setSubmitError('Không thể đọc tệp ảnh này. Vui lòng chọn ảnh khác.');
    };
    img.src = objectUrl;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const cleanName = visitorName.trim();
    const cleanMsg = message.trim();

    if (!capturedPhoto) {
      setSubmitError('Vui lòng chụp hoặc chọn một bức ảnh kỷ niệm trước khi đăng.');
      return;
    }
    if (!cleanName) {
      setSubmitError('Vui lòng nhập tên của bạn.');
      return;
    }
    if (!cleanMsg) {
      setSubmitError('Vui lòng nhập lời nhắn gửi Bảo tàng Số HTV.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitEntry({
        visitorName: cleanName,
        message: cleanMsg,
        photoDataUrl: capturedPhoto,
      });
      setVisitorName('');
      setMessage('');
      setCapturedPhoto('');
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Không thể lưu ảnh và lời nhắn lên tường lưu niệm. Vui lòng thử lại.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-3 sm:p-5">
      <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-amber-500/35 bg-[#17120e] shadow-2xl md:flex-row">
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng khung chụp ảnh"
          className="absolute right-3 top-3 z-20 rounded-full border border-amber-500/35 bg-black/75 p-2 text-amber-100 hover:bg-black"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Left: Live Camera / Photo Preview */}
        <div className="relative flex flex-col justify-between bg-black/70 p-4 md:w-3/5">
          <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border border-amber-500/30 bg-[#0d0a08]">
            {capturedPhoto ? (
              <img
                src={capturedPhoto}
                alt="Ảnh kỷ niệm vừa chụp"
                className="h-full w-full object-cover"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${
                    facingMode === 'user' ? '-scale-x-100' : ''
                  } ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />
                {!cameraReady && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-amber-200/80">
                    <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                    <span>Đang khởi động camera…</span>
                  </div>
                )}
                {cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center">
                    <Camera className="h-8 w-8 text-amber-400/80" />
                    <p className="max-w-xs text-xs leading-relaxed text-stone-300">
                      {cameraError}
                    </p>
                  </div>
                )}
                {countdown !== null && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                    <span className="font-editorial text-7xl font-bold text-amber-300 drop-shadow-lg">
                      {countdown}
                    </span>
                  </div>
                )}
              </>
            )}
            {flashActive && (
              <div className="pointer-events-none absolute inset-0 bg-white/85 transition-opacity" />
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="user"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {!capturedPhoto ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!cameraReady || countdown !== null}
                    onClick={captureFromVideoNow}
                    className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-stone-950 disabled:opacity-45"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Chụp ảnh ngay</span>
                  </button>
                  <button
                    type="button"
                    disabled={!cameraReady || countdown !== null}
                    onClick={startCountdownCapture}
                    className="rounded-lg border border-amber-500/35 bg-stone-900 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-stone-800 disabled:opacity-45"
                  >
                    Đếm ngược 3 giây
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'))
                    }
                    className="flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-2 text-xs text-stone-200 hover:bg-stone-800"
                    title="Đổi camera trước/sau"
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Đổi cam</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-amber-300" />
                  <span>Chọn / Chụp từ máy</span>
                </button>
              </>
            ) : (
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                  <Check className="h-4 w-4" />
                  Đã ghi nhận ảnh kỷ niệm
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs text-stone-200 hover:bg-stone-800"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>Chọn ảnh khác</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCapturedPhoto('')}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-stone-900 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-stone-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Chụp lại</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Visitor Name + Guestbook Message Form */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col justify-between overflow-y-auto p-5 sm:p-6"
        >
          <div className="space-y-4">
            <div>
              <p className="font-tabular text-[11px] uppercase tracking-widest text-amber-400">
                Phòng ảnh khách tham quan · Lưu bút HTV
              </p>
              <h3 className="font-editorial mt-1 text-xl font-semibold text-amber-100 sm:text-2xl">
                Chụp Ảnh &amp; Gửi Lời Nhắn
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-stone-400">
                Ảnh và lời nhắn của bạn sẽ được treo trang trọng trên bức tường kỷ niệm 3D để các lượt khách tiếp theo cùng chiêm ngưỡng.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-200">
                Tên khách tham quan <span className="text-amber-400">*</span>
              </label>
              <input
                type="text"
                maxLength={60}
                required
                value={visitorName}
                onChange={(e) => setVisitorName(e.target.value)}
                placeholder="Ví dụ: Nguyễn Minh Quân"
                className="mt-1.5 w-full rounded-xl border border-stone-700 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-stone-200">
                  Lời nhắn gửi Bảo tàng Số HTV <span className="text-amber-400">*</span>
                </label>
                <span className="font-tabular text-[11px] text-stone-400">
                  {message.length}/400
                </span>
              </div>
              <textarea
                rows={4}
                maxLength={400}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Chia sẻ cảm nghĩ của bạn khi tham quan các hiện vật và lịch sử truyền hình tại đây…"
                className="mt-1.5 w-full resize-none rounded-xl border border-stone-700 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-500"
              />
            </div>

            {submitError && (
              <p className="rounded-lg border border-red-500/40 bg-red-950/60 px-3 py-2 text-xs text-red-200">
                {submitError}
              </p>
            )}
          </div>

          <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-stone-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={submitting || !capturedPhoto}
              className="museum-gold-sheen flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-stone-950 disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>{submitting ? 'Đang treo lên tường…' : 'Đăng ảnh & Lời nhắn'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
