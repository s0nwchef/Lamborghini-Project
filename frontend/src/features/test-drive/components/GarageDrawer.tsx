import React, { useRef } from 'react';
import { X, UploadCloud, RotateCw, Check, Gauge } from 'lucide-react';
import type { GarageCarSpec } from '../types';

interface GarageDrawerProps {
  isOpen: boolean;
  cars: GarageCarSpec[];
  activeCar: GarageCarSpec;
  onSelectCar: (car: GarageCarSpec) => void;
  onUploadGlbFile: (file: File) => void;
  onRotateCustomCar: (carId: string) => void;
  onClose: () => void;
}

export const GarageDrawer: React.FC<GarageDrawerProps> = ({
  isOpen,
  cars,
  activeCar,
  onSelectCar,
  onUploadGlbFile,
  onRotateCustomCar,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const builtInCars = cars.filter((c) => !c.isCustom);
  const customCars = cars.filter((c) => c.isCustom);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadGlbFile(file);
    }
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Gara chọn xe và nạp model GLB"
    >
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-white/15 bg-lambo-bold-black/95 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-5">
          <div>
            <p className="font-barlow text-xs font-semibold uppercase tracking-[0.16em] text-lambo-primary">
              HORIZON GARAGE
            </p>
            <h2 className="font-barlow text-2xl font-bold uppercase tracking-[0.06em] text-white">
              CHỌN XE & THÊM MODEL 3D
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng gara"
            className="flex h-9 w-9 items-center justify-center border border-white/15 text-neutral-300 transition-colors hover:border-lambo-primary hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Upload Custom .GLB Card */}
          <div className="border border-dashed border-lambo-primary/60 bg-lambo-primary/5 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-lambo-primary/15 text-lambo-primary">
                <UploadCloud className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-barlow text-base font-bold uppercase tracking-[0.08em] text-lambo-secondary">
                  NẠP THÊM MODEL XE (.GLB)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-neutral-300">
                  Chọn file <code className="text-lambo-secondary">.glb</code> từ máy tính (hoặc kéo thả thẳng vào màn hình lái) để đưa vào chạy ngay trên cao tốc biển.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-lambo-primary px-4 py-2 font-barlow text-xs font-bold uppercase tracking-[0.1em] text-lambo-bold-black transition-colors hover:bg-lambo-hover cursor-pointer"
                  >
                    CHỌN FILE .GLB
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".glb,.gltf"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Custom Uploaded Models */}
          {customCars.length > 0 && (
            <div>
              <p className="mb-2.5 font-barlow text-xs font-semibold uppercase tracking-[0.14em] text-neutral-400">
                MODEL CUSTOM ĐÃ NẠP ({customCars.length})
              </p>
              <div className="space-y-2.5">
                {customCars.map((car) => {
                  const isActive = car.id === activeCar.id;
                  return (
                    <div
                      key={car.id}
                      className={`border p-3.5 transition-colors ${
                        isActive
                          ? 'border-lambo-primary bg-lambo-primary/10'
                          : 'border-white/10 bg-lambo-dark-light hover:border-white/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectCar(car)}
                          className="flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-barlow text-lg font-bold uppercase tracking-wide text-white">
                              {car.name}
                            </span>
                            {isActive && <Check className="h-4 w-4 text-lambo-primary" />}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-neutral-400">
                            <Gauge className="h-3.5 w-3.5 text-lambo-primary" />
                            <span>Max {car.topSpeedKmh} km/h</span>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onRotateCustomCar(car.id)}
                          title="Xoay hướng mũi xe +90° nếu model bị ngược chiều"
                          className="flex items-center gap-1.5 border border-white/20 px-2.5 py-1.5 font-barlow text-[11px] font-semibold uppercase tracking-wider text-neutral-200 transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          <span>+90°</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Built-in Lamborghini Fleet */}
          <div>
            <p className="mb-2.5 font-barlow text-xs font-semibold uppercase tracking-[0.14em] text-neutral-400">
              BỘ SƯU TẬP LAMBORGHINI (GIỮ NGUYÊN MÀU & MÂM ĐÃ ĐỘ)
            </p>
            <div className="space-y-2.5">
              {builtInCars.map((car) => {
                const isActive = car.id === activeCar.id;
                return (
                  <button
                    key={car.id}
                    type="button"
                    onClick={() => onSelectCar(car)}
                    className={`flex w-full items-center justify-between border p-3.5 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'border-lambo-primary bg-lambo-primary/10'
                        : 'border-white/10 bg-lambo-dark-light hover:border-white/30'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-barlow text-lg font-bold uppercase tracking-wide text-white">
                          {car.name}
                        </span>
                        {isActive && (
                          <span className="bg-lambo-primary px-1.5 py-0.5 font-barlow text-[10px] font-bold uppercase text-lambo-bold-black">
                            ĐANG LÁI
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-neutral-400">{car.subtitle}</p>
                    </div>
                    <div className="text-right">
                      <span className="font-barlow text-lg font-bold tabular-nums text-lambo-secondary">
                        {car.topSpeedKmh}
                      </span>
                      <span className="block font-barlow text-[10px] uppercase tracking-wider text-neutral-400">
                        KM/H MAX
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
