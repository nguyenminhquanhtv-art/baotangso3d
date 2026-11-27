// Lightweight ES2022/Web API polyfills for older mobile browsers (e.g. iPhone 7 / iOS 15 Safari)

if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    value: function (obj: object, prop: PropertyKey): boolean {
      if (obj == null) {
        throw new TypeError('Cannot convert undefined or null to object');
      }
      return Object.prototype.hasOwnProperty.call(Object(obj), prop);
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: function <T>(this: T[], index: number): T | undefined {
      const len = this.length >>> 0;
      const relative = Math.trunc(index) || 0;
      const k = relative >= 0 ? relative : len + relative;
      if (k < 0 || k >= len) return undefined;
      return this[k];
    },
    configurable: true,
    writable: true,
  });
}

if (typeof String.prototype.at !== 'function') {
  Object.defineProperty(String.prototype, 'at', {
    value: function (this: string, index: number): string | undefined {
      const len = this.length;
      const relative = Math.trunc(index) || 0;
      const k = relative >= 0 ? relative : len + relative;
      if (k < 0 || k >= len) return undefined;
      return this.charAt(k);
    },
    configurable: true,
    writable: true,
  });
}

if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as unknown as { any?: unknown }).any !== 'function') {
  Object.defineProperty(AbortSignal, 'any', {
    value: function (signals: Iterable<AbortSignal>): AbortSignal {
      const controller = new AbortController();
      const list = Array.from(signals);
      for (const sig of list) {
        if (sig?.aborted) {
          controller.abort((sig as { reason?: unknown }).reason);
          return controller.signal;
        }
      }
      const onAbort = (ev: Event) => {
        const target = ev.target as AbortSignal | null;
        controller.abort((target as { reason?: unknown } | null)?.reason);
        for (const sig of list) {
          sig?.removeEventListener('abort', onAbort);
        }
      };
      for (const sig of list) {
        sig?.addEventListener('abort', onAbort, { once: true });
      }
      return controller.signal;
    },
    configurable: true,
    writable: true,
  });
}

if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', {
    value: function (): string {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
    configurable: true,
    writable: true,
  });
}
