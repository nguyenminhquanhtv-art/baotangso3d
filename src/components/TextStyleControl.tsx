import React from 'react';
import { RotateCcw } from 'lucide-react';
import { TextStyleConfig } from '../types/museum';

interface TextStyleControlProps {
  label?: string;
  value?: TextStyleConfig;
  defaultSize: number;
  defaultColor: string;
  minSize?: number;
  maxSize?: number;
  onChange: (next: TextStyleConfig) => void;
}

export const TextStyleControl: React.FC<TextStyleControlProps> = ({
  label,
  value,
  defaultSize,
  defaultColor,
  minSize = 10,
  maxSize = 96,
  onChange,
}) => {
  const currentSize = value?.fontSize ?? defaultSize;
  const currentColor = value?.color ?? defaultColor;
  const isModified =
    (value?.fontSize !== undefined && value.fontSize !== defaultSize) ||
    (value?.color !== undefined && value.color.toLowerCase() !== defaultColor.toLowerCase());

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-stone-800/90 bg-black/35 px-2.5 py-1.5 text-[11px] text-stone-300">
      {label && <span className="text-stone-400 mr-1">{label}:</span>}
      <label className="flex items-center gap-1.5">
        <span className="text-stone-400">Size chữ</span>
        <input
          type="number"
          min={minSize}
          max={maxSize}
          value={currentSize}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (!Number.isFinite(parsed)) return;
            const clamped = Math.max(minSize, Math.min(maxSize, Math.round(parsed)));
            onChange({ fontSize: clamped, color: currentColor });
          }}
          className="w-14 rounded border border-stone-700 bg-black/60 px-1.5 py-0.5 font-tabular text-[11px] text-amber-100 outline-none focus:border-amber-500"
        />
        <span className="text-stone-500">px</span>
      </label>

      <label className="flex items-center gap-1.5">
        <span className="text-stone-400">Màu chữ</span>
        <input
          type="color"
          value={currentColor}
          onChange={(e) =>
            onChange({
              fontSize: currentSize,
              color: e.target.value,
            })
          }
          className="h-5 w-7 cursor-pointer rounded border border-stone-700 bg-transparent p-0"
        />
        <span className="font-tabular text-[10px] text-stone-400 uppercase">{currentColor}</span>
      </label>

      {isModified && (
        <button
          type="button"
          onClick={() =>
            onChange({
              fontSize: defaultSize,
              color: defaultColor,
            })
          }
          title="Khôi phục cỡ chữ và màu mặc định"
          className="ml-auto inline-flex items-center gap-1 rounded border border-stone-700 px-1.5 py-0.5 text-[10px] text-stone-300 hover:bg-stone-800"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          <span>Mặc định</span>
        </button>
      )}
    </div>
  );
};
