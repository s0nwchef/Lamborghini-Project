import React, { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Camera,
  Car,
  RotateCcw,
  Sun,
  Sunset,
  Moon,
  Volume2,
  VolumeX,
  Aperture,
  Keyboard,
} from 'lucide-react';
import type { CoastalBiome, MinimapData } from '../world/coastalTrack';
import {
  CAMERA_MODE_LABELS,
  TIME_OF_DAY_LABELS,
  type DriveCameraMode,
  type DriveTelemetry,
  type GarageCarSpec,
  type TimeOfDayPreset,
} from '../types';

interface ForzaHudProps {
  telemetry: DriveTelemetry;
  minimapData: MinimapData | null;
  activeCar: GarageCarSpec;
  paintHex: string;
  paintName: string;
  cameraMode: DriveCameraMode;
  timeOfDay: TimeOfDayPreset;
  isMuted: boolean;
  showHints: boolean;
  onExit: () => void;
  onCycleCamera: () => void;
  onCycleTimeOfDay: () => void;
  onOpenGarage: () => void;
  onEnterPhotoMode: () => void;
  onResetCar: () => void;
  onToggleMute: () => void;
  onToggleHints: () => void;
}

const BIOME_BADGE_META: Record<CoastalBiome, { label: string; accent: string }> = {
  beach_straight: { label: 'SUNSET BEACH HIGHWAY', accent: '#ddb321' },
  amalfi_cliffs: { label: 'AMALFI CLIFF DRIVE', accent: '#e59866' },
  ocean_bridge: { label: 'OCEAN BAY BRIDGE', accent: '#38bdf8' },
  coastal_forest: { label: 'COASTAL SAKURA RIDGE', accent: '#f472b6' },
};

/** Circular heading-up Forza Horizon coastal minimap rendered onto a crisp 2x canvas. */
const CircularMinimap: React.FC<{
  data: MinimapData | null;
  carX: number;
  carZ: number;
  headingRad: number;
  biome?: CoastalBiome;
}> = ({ data, carX, carZ, headingRad, biome }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeBiomeMeta = BIOME_BADGE_META[biome ?? 'beach_straight'];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 152;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 4;
    // Calibrated for the ~10.5 km coastal loop (~1 km forward sightline for 350+ km/h sweeping bends)
    const zoom = 0.072;

    // Circular radar mask
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    // Translucent dark-navy ocean backdrop
    ctx.fillStyle = 'rgba(10, 22, 34, 0.76)';
    ctx.fillRect(0, 0, size, size);

    // Subtle distance ring for spatial speed reference
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.52, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Transform world space into heading-up local space (car nose = UP on screen)
    const cosH = Math.cos(headingRad);
    const sinH = Math.sin(headingRad);
    const toScreen = (wx: number, wz: number): [number, number] => {
      const dx = wx - carX;
      const dz = wz - carZ;
      // Forward (+heading) -> -Y (up); Right (-cos, sin) -> +X (right)
      const fwd = dx * sinH + dz * cosH;
      const right = -dx * cosH + dz * sinH;
      return [cx + right * zoom, cy - fwd * zoom];
    };

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Draw inland landmass silhouette inside coastline
    if (data.coastPoints.length > 2) {
      ctx.beginPath();
      data.coastPoints.forEach((pt, idx) => {
        const [sx, sy] = toScreen(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(34, 38, 42, 0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.48)';
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }

    // Draw coastal super-highway loop
    if (data.roadPoints.length > 2) {
      ctx.beginPath();
      data.roadPoints.forEach((pt, idx) => {
        const [sx, sy] = toScreen(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 6.2;
      ctx.stroke();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 3.1;
      ctx.stroke();
    }

    // Player chevron arrow at center pointing up
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6.5, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-6.5, 7);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#040404';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    // Orbiting North ("N") indicator on ring edge
    const northAngle = headingRad; // World +Z is north; relative to heading
    const nx = cx + Math.sin(northAngle) * (radius - 11);
    const ny = cy - Math.cos(northAngle) * (radius - 11);
    ctx.font = '700 10px "Barlow Condensed", sans-serif';
    ctx.fillStyle = '#f7de9f';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    ctx.restore();
  }, [data, carX, carZ, headingRad]);

  return (
    <div className="relative h-[152px] w-[152px] rounded-full border border-white/30 bg-black/25 shadow-[0_8px_30px_rgba(0,0,0,0.45)] backdrop-blur-xs">
      <canvas ref={canvasRef} className="h-[152px] w-[152px] rounded-full" />
      <div
        className="pointer-events-none absolute -top-7 left-1/2 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap border border-white/15 bg-black/65 px-2.5 py-0.5 font-barlow text-[11px] font-semibold uppercase tracking-[0.13em] text-white/95 shadow-[0_4px_14px_rgba(0,0,0,0.4)] backdrop-blur-xs transition-colors duration-300"
        style={{ borderLeftColor: activeBiomeMeta.accent, borderLeftWidth: '2.5px' }}
      >
        <span>{activeBiomeMeta.label}</span>
      </div>
    </div>
  );
};

/** Authentic Forza Horizon translucent sweeping arc tachometer + gear ring + digital KM/H. */
const ForzaTachometer: React.FC<{ telemetry: DriveTelemetry }> = ({ telemetry }) => {
  const size = 200;
  const cx = 100;
  const cy = 104;
  const r = 76;

  // Sweep from 135 deg (bottom-left) clockwise to 395 deg (bottom-right) -> 260 deg span
  const startDeg = 135;
  const totalSpanDeg = 250;
  const rpmRatio = Math.max(0, Math.min(telemetry.rpm / Math.max(telemetry.maxRpm, 1), 1));
  const redlineStartRatio = telemetry.redlineRpm / Math.max(telemetry.maxRpm, 1);

  const polarToCartesian = (deg: number, radius: number) => {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  };

  const describeArc = (fromDeg: number, toDeg: number, radius: number) => {
    const start = polarToCartesian(fromDeg, radius);
    const end = polarToCartesian(toDeg, radius);
    const largeArc = toDeg - fromDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  };

  const endDeg = startDeg + totalSpanDeg;
  const redlineDeg = startDeg + totalSpanDeg * redlineStartRatio;
  const currentDeg = startDeg + totalSpanDeg * Math.max(rpmRatio, 0.01);
  const isNearRedline = rpmRatio >= redlineStartRatio * 0.96;

  const maxTicks = Math.round(telemetry.maxRpm / 1000);
  const speedRounded = Math.round(telemetry.speedKmh);
  const topRounded = Math.round(telemetry.topSpeedKmh);

  return (
    <div className="relative flex items-end select-none">
      {/* Top Speed Pill */}
      <div className="mb-3 mr-3 flex flex-col items-end">
        <span className="font-barlow text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65">
          TOP SPEED
        </span>
        <div className="flex items-baseline gap-1 bg-black/45 px-2.5 py-0.5 backdrop-blur-xs border-r-2 border-lambo-primary">
          <span className="font-barlow text-xl font-bold tabular-nums text-lambo-secondary">
            {topRounded}
          </span>
          <span className="font-barlow text-[10px] font-semibold uppercase text-white/60">KM/H</span>
        </div>
        {telemetry.isDrifting && (
          <span className="mt-1.5 bg-lambo-primary px-2 py-0.5 font-barlow text-[11px] font-bold uppercase tracking-[0.14em] text-lambo-bold-black">
            DRIFT
          </span>
        )}
      </div>

      {/* Arc Gauge + Digital Speed */}
      <div className="relative h-[194px] w-[206px]">
        <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
          {/* Background translucent circular backing */}
          <circle cx={cx} cy={cy} r={86} fill="rgba(4,4,4,0.34)" />

          {/* Base full gauge track */}
          <path
            d={describeArc(startDeg, endDeg, r)}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={7}
            strokeLinecap="butt"
          />

          {/* Forza Pink-Red Redline Zone */}
          <path
            d={describeArc(redlineDeg, endDeg, r)}
            fill="none"
            stroke="#f43f5e"
            strokeWidth={7}
            strokeOpacity={0.9}
          />

          {/* Live Illuminated RPM Fill */}
          <path
            d={describeArc(startDeg, currentDeg, r)}
            fill="none"
            stroke={isNearRedline ? '#ff3366' : '#ffffff'}
            strokeWidth={7}
          />

          {/* Tick marks & numbers 0..maxTicks */}
          {Array.from({ length: maxTicks + 1 }, (_, i) => {
            const deg = startDeg + (i / maxTicks) * totalSpanDeg;
            const inner = polarToCartesian(deg, r - 9);
            const outer = polarToCartesian(deg, r + 2);
            const labelPos = polarToCartesian(deg, r - 18);
            const isRedTick = i / maxTicks >= redlineStartRatio;
            return (
              <g key={i}>
                <line
                  x1={inner.x}
                  y1={inner.y}
                  x2={outer.x}
                  y2={outer.y}
                  stroke={isRedTick ? '#fb7185' : 'rgba(255,255,255,0.72)'}
                  strokeWidth={1.5}
                />
                <text
                  x={labelPos.x}
                  y={labelPos.y}
                  fill={isRedTick ? '#fb7185' : 'rgba(255,255,255,0.75)'}
                  fontSize="9.5"
                  fontFamily="Barlow Condensed, sans-serif"
                  fontWeight="600"
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {i}
                </text>
              </g>
            );
          })}

          {/* Central Gear Ring */}
          <circle
            cx={cx}
            cy={cy - 4}
            r={20}
            fill="rgba(0,0,0,0.55)"
            stroke={isNearRedline ? '#ff3366' : 'rgba(255,255,255,0.5)'}
            strokeWidth={2}
          />
          <text
            x={cx}
            y={cy - 3}
            fill={isNearRedline ? '#ff5577' : '#ffffff'}
            fontSize="24"
            fontFamily="Barlow Condensed, sans-serif"
            fontWeight="700"
            textAnchor="middle"
            dominantBaseline="middle"
          >
            {telemetry.gear}
          </text>
        </svg>

        {/* ABS / TCR Micro Badges */}
        <div className="pointer-events-none absolute left-[28px] top-[90px] flex flex-col gap-0.5 font-barlow text-[10px] font-bold tracking-wider">
          <span className={telemetry.isAbsActive ? 'text-lambo-primary' : 'text-white/35'}>ABS</span>
          <span className={telemetry.isTcrActive ? 'text-lambo-primary' : 'text-white/35'}>TCR</span>
        </div>

        {/* KM/H Unit */}
        <div className="pointer-events-none absolute right-[28px] top-[93px] font-barlow text-[11px] font-semibold tracking-widest text-white/65">
          KM/H
        </div>

        {/* Giant Digital Speed Readout */}
        <div className="pointer-events-none absolute bottom-[12px] left-1/2 -translate-x-1/2 font-barlow text-[46px] font-bold leading-none tabular-nums tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
          {String(speedRounded).padStart(3, '0')}
        </div>
      </div>
    </div>
  );
};

export const ForzaHud: React.FC<ForzaHudProps> = ({
  telemetry,
  minimapData,
  activeCar,
  paintHex,
  paintName,
  cameraMode,
  timeOfDay,
  isMuted,
  showHints,
  onExit,
  onCycleCamera,
  onCycleTimeOfDay,
  onOpenGarage,
  onEnterPhotoMode,
  onResetCar,
  onToggleMute,
  onToggleHints,
}) => {
  const TimeIcon = timeOfDay === 'sunset' ? Sunset : timeOfDay === 'daylight' ? Sun : Moon;
  const speedVignetteOpacity = Math.max(0, Math.min((telemetry.speedKmh - 230) / 140, 0.55));

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-6">
      {/* Subtle aerodynamic speed vignette above 230 km/h */}
      {speedVignetteOpacity > 0.02 && (
        <div
          className="pointer-events-none fixed inset-0 transition-opacity duration-150"
          style={{
            opacity: speedVignetteOpacity,
            background:
              'radial-gradient(circle at center, transparent 58%, rgba(4, 4, 4, 0.82) 100%)',
          }}
        />
      )}

      {/* TOP BAR */}
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        {/* Left: Back to Configurator + Active Vehicle Pill */}
        <div className="pointer-events-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={onExit}
            className="flex h-10 items-center gap-2 border border-white/25 bg-black/60 px-3.5 font-barlow text-xs font-semibold uppercase tracking-[0.1em] text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>QUAY LẠI CẤU HÌNH</span>
          </button>

          <div className="hidden sm:flex h-10 items-center gap-2.5 border border-white/15 bg-black/55 px-3.5 backdrop-blur-md">
            <span
              className="h-3.5 w-3.5 rounded-full border border-white/40"
              style={{ backgroundColor: paintHex }}
              title={paintName}
            />
            <div className="leading-tight">
              <div className="font-barlow text-sm font-bold uppercase tracking-[0.08em] text-white">
                {activeCar.name}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-white/60">
                {activeCar.isCustom ? 'CUSTOM .GLB MODEL' : paintName}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Forza Quick Controls */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenGarage}
            className="flex h-10 items-center gap-2 border border-lambo-primary/70 bg-lambo-primary/90 px-3.5 font-barlow text-xs font-bold uppercase tracking-[0.1em] text-lambo-bold-black transition-colors hover:bg-lambo-hover cursor-pointer"
            title="Đổi xe hoặc thêm file .GLB (Phím G)"
          >
            <Car className="h-4 w-4" />
            <span>GARA / +GLB</span>
            <kbd className="hidden md:inline bg-black/20 px-1.5 py-0.5 text-[10px]">G</kbd>
          </button>

          <button
            type="button"
            onClick={onCycleCamera}
            className="flex h-10 items-center gap-2 border border-white/20 bg-black/60 px-3 font-barlow text-xs font-semibold uppercase tracking-[0.08em] text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
            title="Đổi góc camera (Phím C)"
          >
            <Camera className="h-4 w-4 text-lambo-primary" />
            <span>{CAMERA_MODE_LABELS[cameraMode]}</span>
            <kbd className="hidden md:inline bg-white/10 px-1.5 py-0.5 text-[10px] text-white/75">C</kbd>
          </button>

          <button
            type="button"
            onClick={onCycleTimeOfDay}
            className="flex h-10 items-center gap-2 border border-white/20 bg-black/60 px-3 font-barlow text-xs font-semibold uppercase tracking-[0.08em] text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
            title="Đổi ánh sáng biển (Phím T)"
          >
            <TimeIcon className="h-4 w-4 text-lambo-primary" />
            <span className="hidden sm:inline">{TIME_OF_DAY_LABELS[timeOfDay]}</span>
            <kbd className="hidden md:inline bg-white/10 px-1.5 py-0.5 text-[10px] text-white/75">T</kbd>
          </button>

          <button
            type="button"
            onClick={onEnterPhotoMode}
            className="flex h-10 items-center gap-2 border border-white/20 bg-black/60 px-3 font-barlow text-xs font-semibold uppercase tracking-[0.08em] text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
            title="Chế độ chụp ảnh (Phím P)"
          >
            <Aperture className="h-4 w-4 text-lambo-primary" />
            <span className="hidden sm:inline">CHỤP ẢNH</span>
            <kbd className="hidden md:inline bg-white/10 px-1.5 py-0.5 text-[10px] text-white/75">P</kbd>
          </button>

          <button
            type="button"
            onClick={onResetCar}
            aria-label="Đưa xe về giữa đường"
            title="Đưa xe về giữa đường (Phím R)"
            className="flex h-10 w-10 items-center justify-center border border-white/20 bg-black/60 text-white backdrop-blur-md transition-colors hover:border-lambo-primary hover:text-lambo-secondary cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Bật âm thanh động cơ' : 'Tắt âm thanh động cơ'}
            title="Bật/Tắt tiếng động cơ (Phím M)"
            className="flex h-10 w-10 items-center justify-center border border-white/20 bg-black/60 text-white backdrop-blur-md transition-colors hover:border-lambo-primary cursor-pointer"
          >
            {isMuted ? (
              <VolumeX className="h-4 w-4 text-white/60" />
            ) : (
              <Volume2 className="h-4 w-4 text-lambo-primary" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleHints}
            aria-label="Ẩn/hiện hướng dẫn phím"
            title="Ẩn/hiện phím điều khiển (Phím H)"
            className={`flex h-10 w-10 items-center justify-center border bg-black/60 backdrop-blur-md transition-colors cursor-pointer ${
              showHints
                ? 'border-lambo-primary/70 text-lambo-primary'
                : 'border-white/20 text-white/60 hover:text-white'
            }`}
          >
            <Keyboard className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* BOTTOM HUD ROW: Minimap (Left) | Controls Hint (Center) | Tachometer (Right) */}
      <div className="relative z-10 flex items-end justify-between gap-4">
        <div className="hidden sm:block">
          <CircularMinimap
            data={minimapData}
            carX={telemetry.carX}
            carZ={telemetry.carZ}
            headingRad={telemetry.headingRad}
            biome={telemetry.biome}
          />
        </div>

        {/* Compact Controls Hint */}
        {showHints && (
          <div className="hidden lg:flex items-center gap-4 border border-white/15 bg-black/50 px-4 py-2 text-[11px] text-white/85 backdrop-blur-md">
            <span>
              <kbd className="mr-1 border border-white/25 bg-white/10 px-1.5 py-0.5 font-barlow font-bold">W A S D</kbd>
              Lái xe
            </span>
            <span>
              <kbd className="mr-1 border border-white/25 bg-white/10 px-1.5 py-0.5 font-barlow font-bold">SPACE</kbd>
              Drift / Phanh tay
            </span>
            <span>
              <kbd className="mr-1 border border-white/25 bg-white/10 px-1.5 py-0.5 font-barlow font-bold">C</kbd>
              Camera
            </span>
            <span>
              <kbd className="mr-1 border border-white/25 bg-white/10 px-1.5 py-0.5 font-barlow font-bold">P</kbd>
              Photo Mode
            </span>
            <span>
              <kbd className="mr-1 border border-white/25 bg-white/10 px-1.5 py-0.5 font-barlow font-bold">R</kbd>
              Reset đường
            </span>
          </div>
        )}

        <ForzaTachometer telemetry={telemetry} />
      </div>
    </div>
  );
};
