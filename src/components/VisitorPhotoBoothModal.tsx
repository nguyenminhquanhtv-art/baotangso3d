import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  SwitchCamera,
  X,
} from 'lucide-react';

interface VisitorPhotoBoothModalProps {
  open: boolean;
  lobbyBackdropUrl?: string;
  onClose: () => void;
  onSubmitEntry: (input: {
    visitorName: string;
    message: string;
    photoDataUrl: string;
  }) => Promise<void>;
}

const MAX_PHOTO_DATA_URL_LENGTH = 215000;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createFallbackMuseumLobbyCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 960;
  c.height = 720;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  // Warm classical museum rotunda gradient
  const bg = ctx.createRadialGradient(480, 220, 40, 480, 360, 620);
  bg.addColorStop(0, '#5a3a22');
  bg.addColorStop(0.5, '#2b1b11');
  bg.addColorStop(1, '#120b07');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 960, 720);

  // Subtle architectural arches & golden moldings
  ctx.strokeStyle = 'rgba(212, 168, 86, 0.35)';
  ctx.lineWidth = 6;
  for (const cx of [180, 480, 780]) {
    ctx.beginPath();
    ctx.arc(cx, 320, cx === 480 ? 185 : 135, Math.PI, 0);
    ctx.stroke();
  }

  // Grand crimson carpet perspective floor
  const floorGrad = ctx.createLinearGradient(0, 430, 0, 720);
  floorGrad.addColorStop(0, '#5c1414');
  floorGrad.addColorStop(1, '#310909');
  ctx.fillStyle = floorGrad;
  ctx.beginPath();
  ctx.moveTo(310, 430);
  ctx.lineTo(650, 430);
  ctx.lineTo(940, 720);
  ctx.lineTo(20, 720);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(227, 185, 102, 0.65)';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Warm chandelier pools & golden plaque
  for (const cx of [250, 480, 710]) {
    const glow = ctx.createRadialGradient(cx, 95, 6, cx, 95, 110);
    glow.addColorStop(0, 'rgba(255, 240, 195, 0.75)');
    glow.addColorStop(1, 'rgba(255, 210, 130, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, 95, 110, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(235, 192, 106, 0.92)';
  ctx.font = 'bold 28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('BẢO TÀNG SỐ HTV', 480, 210);
  ctx.fillStyle = 'rgba(255, 240, 206, 0.72)';
  ctx.font = '14px sans-serif';
  ctx.fillText('ĐÀI PHÁT THANH & TRUYỀN HÌNH TP. HỒ CHÍ MINH', 480, 238);

  return c;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  targetW: number,
  targetH: number
) {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  if (!srcW || !srcH) return;
  const scale = Math.max(targetW / srcW, targetH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (targetW - drawW) / 2;
  const dy = (targetH - drawH) / 2;
  ctx.drawImage(source, dx, dy, drawW, drawH);
}

function compressCanvasToJpegDataUrl(sourceCanvas: HTMLCanvasElement): string {
  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 720, quality: 0.78 },
    { maxDim: 640, quality: 0.72 },
    { maxDim: 560, quality: 0.65 },
    { maxDim: 480, quality: 0.56 },
  ];

  const out = document.createElement('canvas');
  const ctx = out.getContext('2d');
  if (!ctx) return '';

  const naturalW = sourceCanvas.width;
  const naturalH = sourceCanvas.height;

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const w = Math.max(160, Math.round(naturalW * scale));
    const h = Math.max(120, Math.round(naturalH * scale));
    out.width = w;
    out.height = h;
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
    const dataUrl = out.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= MAX_PHOTO_DATA_URL_LENGTH) {
      return dataUrl;
    }
  }

  return out.toDataURL('image/jpeg', 0.45);
}

function compressRawSourceToJpegDataUrl(
  source: HTMLVideoElement | HTMLImageElement,
  naturalW: number,
  naturalH: number,
  mirror: boolean
): string {
  const c = document.createElement('canvas');
  const scale = Math.min(1, 720 / Math.max(naturalW, naturalH));
  const w = Math.max(160, Math.round(naturalW * scale));
  const h = Math.max(120, Math.round(naturalH * scale));
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.save();
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();
  return compressCanvasToJpegDataUrl(c);
}

export const VisitorPhotoBoothModal: React.FC<VisitorPhotoBoothModalProps> = ({
  open,
  lobbyBackdropUrl,
  onClose,
  onSubmitEntry,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const segmenterRef = useRef<ImageSegmenter | null>(null);
  const segmenterLoadingRef = useRef<Promise<ImageSegmenter | null> | null>(null);
  const lastSegTimestampRef = useRef<number>(100);
  const backdropSourceRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);

  // Reusable offscreen canvases for zero-GC live compositing
  const videoScratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const personCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskImageDataRef = useRef<ImageData | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flashActive, setFlashActive] = useState(false);

  const [virtualBgEnabled, setVirtualBgEnabled] = useState(true);
  const [segmenterState, setSegmenterState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>(
    'idle'
  );
  const [processingUpload, setProcessingUpload] = useState(false);

  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [visitorName, setVisitorName] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Prepare Grand Museum Lobby backdrop source
  useEffect(() => {
    const fallback = createFallbackMuseumLobbyCanvas();
    backdropSourceRef.current = fallback;

    if (!lobbyBackdropUrl || !lobbyBackdropUrl.trim()) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled && img.naturalWidth > 0) {
        backdropSourceRef.current = img;
      }
    };
    img.src = lobbyBackdropUrl;
    return () => {
      cancelled = true;
    };
  }, [lobbyBackdropUrl]);

  const ensureSegmenter = useCallback(async (): Promise<ImageSegmenter | null> => {
    if (segmenterRef.current) return segmenterRef.current;
    if (segmenterLoadingRef.current) return segmenterLoadingRef.current;

    setSegmenterState('loading');
    segmenterLoadingRef.current = (async () => {
      try {
        const { FilesetResolver, ImageSegmenter: MPImageSegmenter } = await import(
          '@mediapipe/tasks-vision'
        );
        const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        const seg = await MPImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: '/mediapipe/selfie_segmenter.tflite',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
        segmenterRef.current = seg;
        setSegmenterState('ready');
        return seg;
      } catch (err) {
        console.warn('Selfie segmentation unavailable, using standard camera mode:', err);
        setSegmenterState('unavailable');
        return null;
      } finally {
        segmenterLoadingRef.current = null;
      }
    })();

    return segmenterLoadingRef.current;
  }, []);

  useEffect(() => {
    if (open && virtualBgEnabled && !segmenterRef.current) {
      void ensureSegmenter();
    }
  }, [open, virtualBgEnabled, ensureSegmenter]);

  useEffect(() => {
    return () => {
      if (segmenterRef.current) {
        try {
          segmenterRef.current.close();
        } catch {
          // ignore
        }
        segmenterRef.current = null;
      }
    };
  }, []);

  const compositeForegroundOntoLobby = useCallback(
    (
      source: HTMLVideoElement | HTMLImageElement,
      srcW: number,
      srcH: number,
      outCanvas: HTMLCanvasElement,
      outW: number,
      outH: number,
      mirror: boolean,
      segmenter: ImageSegmenter | null
    ): boolean => {
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) return false;

      // 1. Prepare upright/mirrored foreground frame matched to target aspect ratio (cover crop)
      if (!videoScratchCanvasRef.current) {
        videoScratchCanvasRef.current = document.createElement('canvas');
      }
      const scratch = videoScratchCanvasRef.current;
      scratch.width = outW;
      scratch.height = outH;
      const scratchCtx = scratch.getContext('2d');
      if (!scratchCtx) return false;

      const srcScale = Math.max(outW / srcW, outH / srcH);
      const drawW = srcW * srcScale;
      const drawH = srcH * srcScale;
      const dx = (outW - drawW) / 2;
      const dy = (outH - drawH) / 2;

      scratchCtx.clearRect(0, 0, outW, outH);
      scratchCtx.save();
      if (mirror) {
        scratchCtx.translate(outW, 0);
        scratchCtx.scale(-1, 1);
      }
      scratchCtx.drawImage(source, dx, dy, drawW, drawH);
      scratchCtx.restore();

      if (!segmenter) {
        outCtx.drawImage(scratch, 0, 0, outW, outH);
        return false;
      }

      // 2. Run MediaPipe segmentation with monotonically increasing timestamp
      const nowMs = Math.max(lastSegTimestampRef.current + 1, Math.round(performance.now()));
      lastSegTimestampRef.current = nowMs;

      let segmentedOk = false;
      segmenter.segmentForVideo(scratch, nowMs, (result) => {
        const masks = result.confidenceMasks;
        if (!masks || masks.length === 0) return;

        const labels = segmenter.getLabels();
        let personIdx = 0;
        if (masks.length > 1) {
          const found = labels.findIndex(
            (l) => l.toLowerCase().includes('person') || l.toLowerCase().includes('selfie')
          );
          personIdx = found >= 0 ? found : 1;
        }
        const mask = masks[personIdx] || masks[0];
        if (!mask || !mask.width || !mask.height) return;

        const mw = mask.width;
        const mh = mask.height;
        const floats = mask.getAsFloat32Array();

        if (!maskCanvasRef.current) {
          maskCanvasRef.current = document.createElement('canvas');
        }
        const maskCanvas = maskCanvasRef.current;
        if (maskCanvas.width !== mw || maskCanvas.height !== mh) {
          maskCanvas.width = mw;
          maskCanvas.height = mh;
          maskImageDataRef.current = null;
        }
        const maskCtx = maskCanvas.getContext('2d');
        if (!maskCtx) return;

        if (!maskImageDataRef.current) {
          maskImageDataRef.current = maskCtx.createImageData(mw, mh);
        }
        const imgData = maskImageDataRef.current;
        const pixels = imgData.data;
        const total = mw * mh;

        for (let i = 0; i < total; i++) {
          const conf = floats[i] ?? 0;
          const alpha = Math.round(smoothstep(0.32, 0.72, conf) * 255);
          const p = i * 4;
          pixels[p] = 255;
          pixels[p + 1] = 255;
          pixels[p + 2] = 255;
          pixels[p + 3] = alpha;
        }
        maskCtx.putImageData(imgData, 0, 0);

        // 3. Cut out visitor cleanly onto personCanvas with soft feathered edge
        if (!personCanvasRef.current) {
          personCanvasRef.current = document.createElement('canvas');
        }
        const personCanvas = personCanvasRef.current;
        personCanvas.width = outW;
        personCanvas.height = outH;
        const personCtx = personCanvas.getContext('2d');
        if (!personCtx) return;

        personCtx.clearRect(0, 0, outW, outH);
        personCtx.globalCompositeOperation = 'source-over';
        personCtx.filter = 'none';
        personCtx.drawImage(scratch, 0, 0, outW, outH);

        personCtx.globalCompositeOperation = 'destination-in';
        personCtx.filter = 'blur(2px)';
        personCtx.drawImage(maskCanvas, 0, 0, outW, outH);
        personCtx.filter = 'none';
        personCtx.globalCompositeOperation = 'source-over';

        // 4. Draw Grand Museum Lobby background + soft natural depth feel
        const backdrop = backdropSourceRef.current || createFallbackMuseumLobbyCanvas();
        drawCoverImage(outCtx, backdrop, outW, outH);

        // Subtle warm museum vignette behind the visitor so foreground stands out
        const vig = outCtx.createRadialGradient(
          outW * 0.5,
          outH * 0.42,
          outW * 0.18,
          outW * 0.5,
          outH * 0.5,
          outW * 0.78
        );
        vig.addColorStop(0, 'rgba(20, 12, 6, 0.04)');
        vig.addColorStop(1, 'rgba(12, 8, 5, 0.36)');
        outCtx.fillStyle = vig;
        outCtx.fillRect(0, 0, outW, outH);

        // Composite segmented visitor anchored gently at the bottom center of the Lobby
        const personScale = 0.94;
        const pw = outW * personScale;
        const ph = outH * personScale;
        const px = (outW - pw) / 2;
        const py = outH - ph;
        outCtx.drawImage(personCanvas, px, py, pw, ph);

        // Subtle warm golden museum floor-bounce highlight at the bottom frame edge
        const warmRim = outCtx.createLinearGradient(0, outH * 0.84, 0, outH);
        warmRim.addColorStop(0, 'rgba(200, 157, 84, 0)');
        warmRim.addColorStop(1, 'rgba(40, 22, 10, 0.24)');
        outCtx.fillStyle = warmRim;
        outCtx.fillRect(0, outH * 0.84, outW, outH * 0.16);

        segmentedOk = true;
      });

      return segmentedOk;
    },
    []
  );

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

  // Live preview compositing loop onto previewCanvas when Virtual Lobby BG is active
  useEffect(() => {
    if (
      !open ||
      capturedPhoto ||
      !cameraReady ||
      !virtualBgEnabled ||
      segmenterState !== 'ready'
    ) {
      return;
    }

    let rafId = 0;
    let cancelled = false;
    let lastDraw = 0;

    const tick = (now: number) => {
      if (cancelled) return;
      rafId = requestAnimationFrame(tick);
      if (now - lastDraw < 34) return; // ~29fps smooth preview
      lastDraw = now;

      const vid = videoRef.current;
      const canvas = previewCanvasRef.current;
      const seg = segmenterRef.current;
      if (!vid || !canvas || !seg || vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) {
        return;
      }

      compositeForegroundOntoLobby(
        vid,
        vid.videoWidth,
        vid.videoHeight,
        canvas,
        640,
        480,
        facingMode === 'user',
        seg
      );
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [
    open,
    capturedPhoto,
    cameraReady,
    virtualBgEnabled,
    segmenterState,
    facingMode,
    compositeForegroundOntoLobby,
  ]);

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

    let dataUrl = '';
    if (virtualBgEnabled && segmenterRef.current) {
      const snapCanvas = document.createElement('canvas');
      const ok = compositeForegroundOntoLobby(
        video,
        video.videoWidth,
        video.videoHeight,
        snapCanvas,
        720,
        540,
        facingMode === 'user',
        segmenterRef.current
      );
      if (ok) {
        dataUrl = compressCanvasToJpegDataUrl(snapCanvas);
      }
    }

    if (!dataUrl) {
      dataUrl = compressRawSourceToJpegDataUrl(
        video,
        video.videoWidth,
        video.videoHeight,
        facingMode === 'user'
      );
    }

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
    img.onload = async () => {
      const natW = img.naturalWidth || 720;
      const natH = img.naturalHeight || 540;
      let dataUrl = '';

      if (virtualBgEnabled) {
        setProcessingUpload(true);
        try {
          const seg = await ensureSegmenter();
          if (seg) {
            const snapCanvas = document.createElement('canvas');
            const ok = compositeForegroundOntoLobby(
              img,
              natW,
              natH,
              snapCanvas,
              720,
              540,
              false,
              seg
            );
            if (ok) {
              dataUrl = compressCanvasToJpegDataUrl(snapCanvas);
            }
          }
        } finally {
          setProcessingUpload(false);
        }
      }

      if (!dataUrl) {
        dataUrl = compressRawSourceToJpegDataUrl(img, natW, natH, false);
      }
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

  const showCompositedCanvas =
    !capturedPhoto && cameraReady && virtualBgEnabled && segmenterState === 'ready';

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

        {/* Left: Live Camera / Composited Grand Lobby Preview */}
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
                  } ${
                    cameraReady && !showCompositedCanvas
                      ? 'opacity-100'
                      : 'pointer-events-none opacity-0'
                  }`}
                />
                {showCompositedCanvas && (
                  <canvas
                    ref={previewCanvasRef}
                    width={640}
                    height={480}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}

                {virtualBgEnabled && cameraReady && segmenterState === 'loading' && (
                  <div className="absolute left-3 top-3 flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-black/75 px-2.5 py-1 text-[11px] text-amber-200">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Đang ghép cảnh Đại sảnh Bảo tàng…</span>
                  </div>
                )}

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
                {processingUpload && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-xs text-amber-200">
                    <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                    <span>Đang ghép bạn vào nền Đại sảnh Bảo tàng…</span>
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

          <div className="mt-3 space-y-2.5">
            {!capturedPhoto && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-[#19130e] px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-amber-100">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>Ghép nền đứng trong Đại sảnh Bảo tàng HTV</span>
                </div>
                <button
                  type="button"
                  onClick={() => setVirtualBgEnabled((prev) => !prev)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    virtualBgEnabled
                      ? 'museum-gold-sheen text-stone-950'
                      : 'border border-stone-700 bg-stone-900 text-stone-300 hover:bg-stone-800'
                  }`}
                >
                  {virtualBgEnabled ? 'Đang bật ghép sảnh' : 'Đang tắt (Nền thật)'}
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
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
                Hệ thống tự động ghép hình ảnh của bạn vào không gian Đại sảnh Bảo tàng HTV và treo trang trọng lên bức tường kỷ niệm 3D.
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
