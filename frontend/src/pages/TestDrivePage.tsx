import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { createDefaultConfig } from '../features/configurator/utils/configHelpers';
import { stopV12Engine } from '../features/configurator/audio/engineAudio';
import type { CarConfiguration } from '../features/configurator/types';
import { TestDriveScene, type TestDriveSceneHandle } from '../features/test-drive/scene/TestDriveScene';
import { ForzaHud } from '../features/test-drive/components/ForzaHud';
import { GarageDrawer } from '../features/test-drive/components/GarageDrawer';
import { PhotoModeOverlay } from '../features/test-drive/components/PhotoModeOverlay';
import {
  createCustomGarageCar,
  getBuiltInGarageCars,
  resolveInitialGarageCar,
} from '../features/test-drive/garage/garageCatalog';
import {
  CAMERA_MODE_ORDER,
  TIME_OF_DAY_ORDER,
  type DriveCameraMode,
  type DriveTelemetry,
  type GarageCarSpec,
  type PhotoModeState,
  type TestDriveLocationState,
  type TimeOfDayPreset,
} from '../features/test-drive/types';
import type { MinimapData } from '../features/test-drive/world/coastalTrack';
import { useToast } from '../contexts/ToastContext';

const TEST_DRIVE_SESSION_KEY = 'lambo_test_drive_config_v1';

const INITIAL_TELEMETRY: DriveTelemetry = {
  speedKmh: 0,
  rpm: 1350,
  maxRpm: 9500,
  redlineRpm: 8450,
  gear: 'N',
  topSpeedKmh: 0,
  throttle: 0,
  brake: 0,
  steerAngle: 0,
  isDrifting: false,
  isAbsActive: false,
  isTcrActive: false,
  carX: 0,
  carZ: 0,
  headingRad: 0,
  roadProgress: 0,
  offRoad: false,
};

function loadFallbackConfig(maXe: number): CarConfiguration {
  try {
    const raw = window.sessionStorage.getItem(`${TEST_DRIVE_SESSION_KEY}_${maXe}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CarConfiguration>;
      return { ...createDefaultConfig(), ...parsed };
    }
  } catch {
    // ignore storage parse failure
  }
  return createDefaultConfig();
}

export default function TestDrivePage() {
  const { maXe } = useParams<{ maXe: string }>();
  const carId = Number(maXe) || 1;
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const routeState = (location.state as TestDriveLocationState | null) ?? null;

  const activeConfig = useMemo<CarConfiguration>(() => {
    if (routeState?.config) return routeState.config;
    return loadFallbackConfig(carId);
  }, [routeState, carId]);

  // Persist passed config into sessionStorage (without stale blob URLs) so refresh preserves paint/rims
  useEffect(() => {
    if (!routeState?.config) return;
    try {
      const serializable: CarConfiguration = {
        ...routeState.config,
        customModelUrl: routeState.config.customModelUrl?.startsWith('blob:')
          ? null
          : routeState.config.customModelUrl,
      };
      window.sessionStorage.setItem(`${TEST_DRIVE_SESSION_KEY}_${carId}`, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
  }, [routeState, carId]);

  // Stop configurator studio audio when entering coastal test drive
  useEffect(() => {
    stopV12Engine();
  }, []);

  const initialCar = useMemo<GarageCarSpec>(
    () =>
      resolveInitialGarageCar(
        routeState?.modelTitle || activeConfig.model,
        activeConfig.customModelUrl,
        activeConfig.customModelName
      ),
    [routeState?.modelTitle, activeConfig.model, activeConfig.customModelUrl, activeConfig.customModelName]
  );

  const [garageCars, setGarageCars] = useState<GarageCarSpec[]>(() => {
    const builtIn = getBuiltInGarageCars();
    if (initialCar.isCustom) {
      return [initialCar, ...builtIn];
    }
    return builtIn;
  });
  const [activeCar, setActiveCar] = useState<GarageCarSpec>(initialCar);
  const [cameraMode, setCameraMode] = useState<DriveCameraMode>('chase_near');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayPreset>('sunset');
  const [isMuted, setIsMuted] = useState(false);
  const [showHints, setShowHints] = useState(true);
  const [isGarageOpen, setIsGarageOpen] = useState(false);
  const [minimapData, setMinimapData] = useState<MinimapData | null>(null);
  const [telemetry, setTelemetry] = useState<DriveTelemetry>(INITIAL_TELEMETRY);
  const [photoMode, setPhotoMode] = useState<PhotoModeState>({
    active: false,
    fov: 50,
    exposure: 1.12,
  });

  const sceneRef = useRef<TestDriveSceneHandle>(null);
  const createdBlobUrlsRef = useRef<string[]>([]);

  // Clean up any custom uploaded blob URLs on unmount
  useEffect(() => {
    const urls = createdBlobUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) => {
      const idx = CAMERA_MODE_ORDER.indexOf(prev);
      return CAMERA_MODE_ORDER[(idx + 1) % CAMERA_MODE_ORDER.length];
    });
  }, []);

  const handleCycleTimeOfDay = useCallback(() => {
    setTimeOfDay((prev) => {
      const idx = TIME_OF_DAY_ORDER.indexOf(prev);
      return TIME_OF_DAY_ORDER[(idx + 1) % TIME_OF_DAY_ORDER.length];
    });
  }, []);

  const handleUploadGlbFile = useCallback(
    (file: File) => {
      const objectUrl = URL.createObjectURL(file);
      createdBlobUrlsRef.current.push(objectUrl);
      const customSpec = createCustomGarageCar(file.name, objectUrl);
      setGarageCars((prev) => [customSpec, ...prev]);
      setActiveCar(customSpec);
      setIsGarageOpen(false);
      toast.success(`Đã nạp model "${customSpec.name}" lên cao tốc biển!`);
    },
    [toast]
  );

  const handleRotateCustomCar = useCallback((targetId: string) => {
    setGarageCars((prev) =>
      prev.map((c) =>
        c.id === targetId
          ? { ...c, extraYawRad: ((c.extraYawRad ?? 0) + Math.PI / 2) % (Math.PI * 2) }
          : c
      )
    );
    setActiveCar((prev) =>
      prev.id === targetId
        ? { ...prev, extraYawRad: ((prev.extraYawRad ?? 0) + Math.PI / 2) % (Math.PI * 2) }
        : prev
    );
  }, []);

  const handleCapturePhoto = useCallback(() => {
    const dataUrl = sceneRef.current?.capturePhotoDataUrl();
    if (!dataUrl) {
      toast.error('Không thể chụp khung hình lúc này.');
      return;
    }
    const slug = activeCar.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `lamborghini-horizon-${slug}-${Date.now()}.png`;
    a.click();
    toast.success('Đã lưu ảnh chụp Horizon Coastal Drive (.PNG)!');
  }, [activeCar.name, toast]);

  const handleExitToConfigurator = useCallback(() => {
    navigate(`/configurator/${carId}/edit`);
  }, [navigate, carId]);

  // Global shortcut keys: C (camera), P (photo), T (time), R (reset), M (mute), G (garage), H (hints), ESC
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.repeat) return;

      switch (e.code) {
        case 'KeyC':
          if (!photoMode.active) handleCycleCamera();
          break;
        case 'KeyT':
          handleCycleTimeOfDay();
          break;
        case 'KeyP':
          setIsGarageOpen(false);
          setPhotoMode((prev) => ({ ...prev, active: !prev.active }));
          break;
        case 'KeyR':
          if (!photoMode.active) sceneRef.current?.resetCarToRoad();
          break;
        case 'KeyM':
          setIsMuted((prev) => !prev);
          break;
        case 'KeyG':
          if (!photoMode.active) setIsGarageOpen((prev) => !prev);
          break;
        case 'KeyH':
          setShowHints((prev) => !prev);
          break;
        case 'Escape':
          if (photoMode.active) {
            setPhotoMode((prev) => ({ ...prev, active: false }));
          } else if (isGarageOpen) {
            setIsGarageOpen(false);
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCycleCamera, handleCycleTimeOfDay, photoMode.active, isGarageOpen]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-lambo-bold-black">
      <TestDriveScene
        ref={sceneRef}
        config={activeConfig}
        activeCar={activeCar}
        cameraMode={cameraMode}
        timeOfDay={timeOfDay}
        isMuted={isMuted}
        photoMode={photoMode}
        onTelemetry={setTelemetry}
        onMinimapReady={setMinimapData}
        onDropGlbFile={handleUploadGlbFile}
      />

      {!photoMode.active && (
        <ForzaHud
          telemetry={telemetry}
          minimapData={minimapData}
          activeCar={activeCar}
          paintHex={activeConfig.exteriorColor.hex}
          paintName={activeConfig.exteriorColor.name}
          cameraMode={cameraMode}
          timeOfDay={timeOfDay}
          isMuted={isMuted}
          showHints={showHints}
          onExit={handleExitToConfigurator}
          onCycleCamera={handleCycleCamera}
          onCycleTimeOfDay={handleCycleTimeOfDay}
          onOpenGarage={() => setIsGarageOpen(true)}
          onEnterPhotoMode={() => {
            setIsGarageOpen(false);
            setPhotoMode((prev) => ({ ...prev, active: true }));
          }}
          onResetCar={() => sceneRef.current?.resetCarToRoad()}
          onToggleMute={() => setIsMuted((prev) => !prev)}
          onToggleHints={() => setShowHints((prev) => !prev)}
        />
      )}

      <PhotoModeOverlay
        photoMode={photoMode}
        timeOfDay={timeOfDay}
        onChangeFov={(fov) => setPhotoMode((prev) => ({ ...prev, fov }))}
        onChangeExposure={(exposure) => setPhotoMode((prev) => ({ ...prev, exposure }))}
        onSelectTimeOfDay={setTimeOfDay}
        onResetCamera={() => sceneRef.current?.resetPhotoCamera()}
        onCapture={handleCapturePhoto}
        onExit={() => setPhotoMode((prev) => ({ ...prev, active: false }))}
      />

      <GarageDrawer
        isOpen={isGarageOpen}
        cars={garageCars}
        activeCar={activeCar}
        onSelectCar={(car) => {
          setActiveCar(car);
          setIsGarageOpen(false);
        }}
        onUploadGlbFile={handleUploadGlbFile}
        onRotateCustomCar={handleRotateCustomCar}
        onClose={() => setIsGarageOpen(false)}
      />
    </div>
  );
}
