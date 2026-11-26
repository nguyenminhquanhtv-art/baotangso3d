import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Đã xảy ra lỗi không mong muốn.',
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#12100E] p-6 text-stone-100">
          <div className="museum-gloss-surface max-w-lg rounded-xl border border-amber-500/30 p-8 text-center">
            <h2 className="font-editorial text-3xl font-semibold text-amber-200">
              Không gian Bảo tàng tạm gián đoạn
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-stone-300">
              Hệ thống vừa gặp sự cố khi tải dữ liệu. Bạn có thể tải lại trang để tiếp tục tham quan.
            </p>
            <p className="mt-3 rounded-lg bg-black/40 p-3 font-tabular text-xs text-stone-400 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="museum-gold-sheen mt-6 rounded-lg px-6 py-2.5 text-sm font-semibold text-stone-950"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
