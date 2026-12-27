import React from 'react';
import { Camera, RotateCcw, X, Sun, Sunset, Moon } from 'lucide-react';
import {
  TIME_OF_DAY_LABELS,
  TIME_OF_DAY_ORDER,
  type PhotoModeState,
  type TimeOfDayPreset,
} from '../types';

interface PhotoModeOverlayProps {
  photoMode: PhotoModeState;
  timeOfDay: TimeOfDayPreset;
  onChangeFov: (fov: number) => void;
  onChangeExposure: (exposure: number) => void;
  onSelectTimeOfDay: (preset: TimeOfDayPreset) => void;
  onResetCamera: () => void;
  onCapture: () => void;
  onExit: () => void;
}

export const PhotoModeOverlay: React.FC<PhotoModeOverlayProps> = ({
  photoMode,
  timeOfDay,
  onChangeFov,
  onChangeExposure,
  onSelectTimeOfDay,
  onResetCamera,
  onCapture,
  onExit,
}) => {
  if (!photoMode.active) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-5">
      {/* Subtle Viewfinder Corner Brackets */}
      <div className="pointer-events-none fixed inset-6">
        <div className="absolute left-0 top-0 h-6 w-6 border-l-2 border-t-2 border-white/45" />
        <div className="absolute right-0 top-0 h-6 w-6 border-r-2 border-t-2 border-white/45" />
        <div className="absolute bottom-0 left-0 h-6 w-6 border-b-2 border-l-2 border-white/45" />
        <div className="absolute bottom-0 right-0 h-6 w-6 border-b-2 border-r-2 border-white/45" />
      </div>

      {/* Top Photo Mode Banner */}
      <div className="pointer-events-auto flex items-center justify-between">
        <div className="border border-white/20 bg-black/60 px-4 py-2 backdrop-blur-md">
          <span className="font-barlow text-sm font-bold uppercase tracking-[0.14em] text-lambo-primary">
            HORIZON PHOTO MODE
          </span>
          <span className="ml-3 text-xs text-white/75">
            Kéo chuột xoay quanh xe • Cuộn chuột để zoom
          </span>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="flex h-10 items-center gap-2 border border-white/25 bg-black/65 px-4 font-barlow text-xs font-semibold uppercase tracking-[0.1em] text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
        >
          <X className="h-4 w-4" />
          <span>THOÁT PHOTO MODE (ESC)</span>
        </button>
      </div>

      {/* Bottom Photography Controls Dock */}
      <div className="pointer-events-auto mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-4 border border-white/15 bg-lambo-bold-black/85 px-5 py-4 backdrop-blur-md">
        {/* FOV Slider */}
        <label className="flex min-w-[160px] flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between font-barlow text-xs font-semibold uppercase tracking-wider text-neutral-300">
            <span>TIÊU CỰ (FOV)</span>
            <span className="tabular-nums text-lambo-secondary">{Math.round(photoMode.fov)}°</span>
          </div>
          <input
            type="range"
            min={28}
            max={88}
            step={1}
            value={photoMode.fov}
            onChange={(e) => onChangeFov(Number(e.target.value))}
            className="accent-lambo-primary cursor-pointer"
          />
        </label>

        {/* Exposure Slider */}
        <label className="flex min-w-[160px] flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between font-barlow text-xs font-semibold uppercase tracking-wider text-neutral-300">
            <span>PHƠI SÁNG</span>
            <span className="tabular-nums text-lambo-secondary">{photoMode.exposure.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.65}
            max={1.65}
            step={0.05}
            value={photoMode.exposure}
            onChange={(e) => onChangeExposure(Number(e.target.value))}
            className="accent-lambo-primary cursor-pointer"
          />
        </label>

        {/* Lighting Preset Switcher */}
        <div className="flex items-center gap-1.5">
          {TIME_OF_DAY_ORDER.map((preset) => {
            const Icon = preset === 'sunset' ? Sunset : preset === 'daylight' ? Sun : Moon;
            const active = timeOfDay === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onSelectTimeOfDay(preset)}
                className={`flex h-9 items-center gap-1.5 border px-2.5 font-barlow text-[11px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                  active
                    ? 'border-lambo-primary bg-lambo-primary/20 text-lambo-secondary'
                    : 'border-white/15 bg-black/40 text-neutral-300 hover:border-white/35'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{TIME_OF_DAY_LABELS[preset]}</span>
              </button>
            );
          })}
        </div>

        {/* Actions: Reset + Capture PNG */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onResetCamera}
            title="Đặt lại góc máy mặc định"
            className="flex h-10 items-center gap-1.5 border border-white/20 px-3 font-barlow text-xs font-semibold uppercase tracking-wider text-white transition-colors hover:border-lambo-primary cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>GÓC MẶC ĐỊNH</span>
          </button>

          <button
            type="button"
            onClick={onCapture}
            className="flex h-10 items-center gap-2 bg-lambo-primary px-5 font-barlow text-xs font-bold uppercase tracking-[0.1em] text-lambo-bold-black transition-colors hover:bg-lambo-hover active:bg-lambo-pressed cursor-pointer"
          >
            <Camera className="h-4 w-4" />
            <span>CHỤP & TẢI PNG</span>
          </button>
        </div>
      </div>
    </div>
  );
};
