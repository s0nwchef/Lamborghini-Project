import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { CarConfiguration } from '../../configurator/types';
import { CoastalTrack, HALF_ROAD_WIDTH, type MinimapData } from '../world/coastalTrack';
import { createCoastalEnvironment, type CoastalEnvironmentController } from '../world/coastalEnvironment';
import { ArcadeCarPhysics, type DriveInput } from '../physics/arcadeCarPhysics';
import { DriveAudioEngine } from '../audio/driveAudioEngine';
import { loadDrivableCar, type LoadedDrivableCar } from '../car/drivableCarLoader';
import type {
  DriveCameraMode,
  DriveTelemetry,
  GarageCarSpec,
  PhotoModeState,
  TimeOfDayPreset,
} from '../types';

export interface TestDriveSceneHandle {
  resetCarToRoad: () => void;
  capturePhotoDataUrl: () => string | null;
  resetPhotoCamera: () => void;
}

interface TestDriveSceneProps {
  config: CarConfiguration;
  activeCar: GarageCarSpec;
  cameraMode: DriveCameraMode;
  timeOfDay: TimeOfDayPreset;
  isMuted: boolean;
  photoMode: PhotoModeState;
  onTelemetry: (telemetry: DriveTelemetry) => void;
  onMinimapReady: (data: MinimapData) => void;
  onDropGlbFile: (file: File) => void;
}

interface SmokeParticle {
  mesh: THREE.Sprite;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

const DEFAULT_COCKPIT_VIEW = {
  eye: [0.34, 0.9, 0.14] as const,
  lookAt: [0.34, 0.84, 18.0] as const,
};

const EXTERIOR_CAMERA_NEAR = 0.25;
const EXTERIOR_CAMERA_FAR = 9500;
const COCKPIT_CAMERA_NEAR = 0.14;
const COCKPIT_CAMERA_FAR = 7500;

const HDRI_URL_BY_PRESET: Record<TimeOfDayPreset, string> = {
  sunset: '/assets/coastal/hdri/sunset.hdr',
  daylight: '/assets/coastal/hdri/daylight.hdr',
  dusk: '/assets/coastal/hdri/dusk.hdr',
};

/** Calibrated IBL intensities: procedural gradient fallback vs real CC0 Poly Haven 1K HDRIs. */
const FALLBACK_ENV_INTENSITY: Record<TimeOfDayPreset, number> = {
  sunset: 1.0,
  daylight: 1.05,
  dusk: 0.85,
};
const HDRI_ENV_INTENSITY: Record<TimeOfDayPreset, number> = {
  sunset: 0.92,
  daylight: 0.85,
  dusk: 0.72,
};

function clampPhotoCameraSafe(camPos: THREE.Vector3, track: CoastalTrack): boolean {
  const nearCam = track.getNearestRoadInfo(camPos.x, camPos.z);
  const maxInland = HALF_ROAD_WIDTH + 2.2;
  let clamped = false;
  if (nearCam.lateralOffset > maxInland) {
    const pullBack = nearCam.lateralOffset - maxInland;
    camPos.x -= nearCam.right.x * pullBack;
    camPos.z -= nearCam.right.z * pullBack;
    clamped = true;
  }
  const minY = nearCam.point.y + 0.9;
  if (camPos.y < minY) {
    camPos.y = minY;
    clamped = true;
  }
  return clamped;
}

function createSmokeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(245, 238, 228, 0.72)');
  grad.addColorStop(0.5, 'rgba(225, 215, 205, 0.34)');
  grad.addColorStop(1, 'rgba(210, 200, 190, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const TestDriveScene = forwardRef<TestDriveSceneHandle, TestDriveSceneProps>(
  (
    {
      config,
      activeCar,
      cameraMode,
      timeOfDay,
      isMuted,
      photoMode,
      onTelemetry,
      onMinimapReady,
      onDropGlbFile,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const [loadingLabel, setLoadingLabel] = useState<string | null>('Đang khởi tạo đường biển...');
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isDraggingGlb, setIsDraggingGlb] = useState(false);

    // Live refs read inside RAF loop without restarting WebGL
    const cameraModeRef = useRef(cameraMode);
    cameraModeRef.current = cameraMode;
    const photoModeRef = useRef(photoMode);
    photoModeRef.current = photoMode;
    const timeOfDayRef = useRef(timeOfDay);
    timeOfDayRef.current = timeOfDay;
    const onTelemetryRef = useRef(onTelemetry);
    onTelemetryRef.current = onTelemetry;
    const activeCarRef = useRef(activeCar);
    activeCarRef.current = activeCar;
    const configRef = useRef(config);
    configRef.current = config;

    // Scene runtime handles
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const composerRef = useRef<EffectComposer | null>(null);
    const bloomPassRef = useRef<UnrealBloomPass | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const orbitRef = useRef<OrbitControls | null>(null);
    const envRef = useRef<CoastalEnvironmentController | null>(null);
    const trackRef = useRef<CoastalTrack | null>(null);
    const pmremRef = useRef<THREE.PMREMGenerator | null>(null);
    const fallbackEnvRtRef = useRef<THREE.WebGLRenderTarget | null>(null);
    const hdrEnvCacheRef = useRef<Partial<Record<TimeOfDayPreset, THREE.WebGLRenderTarget>>>({});
    const hdrLoaderRef = useRef<HDRLoader | null>(null);
    const hdrLoadSeqRef = useRef(0);
    const physicsRef = useRef<ArcadeCarPhysics | null>(null);
    const audioRef = useRef<DriveAudioEngine | null>(null);
    const carRigRootRef = useRef<THREE.Group | null>(null);
    const carBodyTiltRef = useRef<THREE.Group | null>(null);
    const loadedCarRef = useRef<LoadedDrivableCar | null>(null);
    const carLoadSeqRef = useRef(0);

    const inputRef = useRef<DriveInput>({
      throttle: false,
      brake: false,
      left: false,
      right: false,
      handbrake: false,
    });

    const resetPhotoOrbitAroundCar = () => {
      const orbit = orbitRef.current;
      const cam = cameraRef.current;
      const carRig = carRigRootRef.current;
      if (!orbit || !cam || !carRig) return;

      const carPos = carRig.position;
      const heading = carRig.rotation.y;
      const fwd = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
      // `+right` points INLAND; `-right` points toward the OPEN OCEAN bay
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);

      // Iconic low 3/4 sunset ocean-side beachfront angle (never inside the inland cliff)
      const target = carPos.clone().add(new THREE.Vector3(0, 0.72, 0));
      const camPos = carPos
        .clone()
        .addScaledVector(fwd, -4.6)
        .addScaledVector(right, -2.8)
        .add(new THREE.Vector3(0, 1.55, 0));

      const track = trackRef.current;
      if (track) {
        clampPhotoCameraSafe(camPos, track);
      }

      cam.near = EXTERIOR_CAMERA_NEAR;
      cam.far = EXTERIOR_CAMERA_FAR;
      cam.updateProjectionMatrix();
      cam.position.copy(camPos);
      orbit.target.copy(target);
      orbit.update();
    };

    useImperativeHandle(ref, () => ({
      resetCarToRoad: () => {
        physicsRef.current?.resetToRoad();
      },
      capturePhotoDataUrl: () => {
        const renderer = rendererRef.current;
        const composer = composerRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        if (!renderer || !scene || !camera) return null;
        if (composer) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }
        return renderer.domElement.toDataURL('image/png');
      },
      resetPhotoCamera: () => {
        resetPhotoOrbitAroundCar();
      },
    }));

    // Refresh IBL reflections: instant procedural PMREM fallback on frame 0, progressively upgraded
    // to cached real CC0 Poly Haven coastal HDRIs (`/assets/coastal/hdri/{sunset,daylight,dusk}.hdr`).
    const refreshEnvReflections = (preset: TimeOfDayPreset) => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const pmrem = pmremRef.current;
      if (!renderer || !scene || !pmrem) return;

      const seq = ++hdrLoadSeqRef.current;

      // Fast path: reuse cached prefiltered HDRI PMREM target
      const cachedHdrRt = hdrEnvCacheRef.current[preset];
      if (cachedHdrRt) {
        scene.environment = cachedHdrRt.texture;
        scene.environmentIntensity = HDRI_ENV_INTENSITY[preset];
        return;
      }

      // Instant frame-0 procedural sky PMREM fallback so metallic clearcoat never renders black
      const reflectionScene = new THREE.Scene();
      const skyColors: Record<TimeOfDayPreset, [string, string, string]> = {
        sunset: ['#1d3566', '#f29e5a', '#163854'],
        daylight: ['#1a6ec9', '#c4e6fa', '#167a99'],
        dusk: ['#0a1029', '#b8545e', '#0a1c36'],
      };
      const [topHex, horHex, botHex] = skyColors[preset];
      const envGeo = new THREE.SphereGeometry(20, 24, 16);
      const envMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        uniforms: {
          uTop: { value: new THREE.Color(topHex) },
          uHor: { value: new THREE.Color(horHex) },
          uBot: { value: new THREE.Color(botHex) },
        },
        vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uBot; varying vec3 vP;
          void main(){
            float y = vP.y;
            vec3 c = y >= 0.0
              ? mix(uHor, uTop, pow(max(y, 0.0001), 0.6))
              : mix(uHor, uBot, pow(max(-y, 0.0001), 0.5));
            gl_FragColor = vec4(c, 1.0);
          }`,
      });
      const envSphere = new THREE.Mesh(envGeo, envMat);
      reflectionScene.add(envSphere);

      const fallbackRt = pmrem.fromScene(reflectionScene, 0.02);
      fallbackEnvRtRef.current?.dispose();
      fallbackEnvRtRef.current = fallbackRt;
      scene.environment = fallbackRt.texture;
      scene.environmentIntensity = FALLBACK_ENV_INTENSITY[preset];

      envGeo.dispose();
      envMat.dispose();

      // Load real CC0 coastal HDRI asynchronously and prefilter once via PMREMGenerator
      const hdrLoader = hdrLoaderRef.current;
      if (!hdrLoader) return;
      hdrLoader.load(
        HDRI_URL_BY_PRESET[preset],
        (hdrTex) => {
          const activePmrem = pmremRef.current;
          const activeScene = sceneRef.current;
          if (!activePmrem || !activeScene) {
            hdrTex.dispose();
            return;
          }
          const pmremRt = activePmrem.fromEquirectangular(hdrTex);
          hdrTex.dispose();

          hdrEnvCacheRef.current[preset]?.dispose();
          hdrEnvCacheRef.current[preset] = pmremRt;

          if (seq === hdrLoadSeqRef.current) {
            activeScene.environment = pmremRt.texture;
            activeScene.environmentIntensity = HDRI_ENV_INTENSITY[preset];
          }
        },
        undefined,
        () => {
          // Keep procedural PMREM fallback silently if HDRI fails to fetch
        }
      );
    };

    // Main WebGL & loop setup (runs once per mount)
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.02;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
      rendererRef.current = renderer;

      const scene = new THREE.Scene();
      sceneRef.current = scene;

      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      pmremRef.current = pmrem;

      const hdrManager = new THREE.LoadingManager();
      const hdrLoader = new HDRLoader(hdrManager);
      hdrLoaderRef.current = hdrLoader;

      const camera = new THREE.PerspectiveCamera(
        60,
        width / height,
        EXTERIOR_CAMERA_NEAR,
        EXTERIOR_CAMERA_FAR
      );
      cameraRef.current = camera;

      // HDR Selective Bloom Post-Processing Pipeline with 4x MSAA HalfFloat buffer
      const composerTarget = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      const composer = new EffectComposer(renderer, composerTarget);
      composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      composer.setSize(width, height);
      const renderPass = new RenderPass(scene, camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.2,
        0.38,
        1.08
      );
      const outputPass = new OutputPass();
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);
      composerRef.current = composer;
      bloomPassRef.current = bloomPass;

      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = true;
      orbit.dampingFactor = 0.06;
      orbit.minDistance = 2.6;
      orbit.maxDistance = 22;
      orbit.maxPolarAngle = Math.PI * 0.485;
      orbit.enabled = false;
      orbitRef.current = orbit;

      // World & Track
      const track = new CoastalTrack();
      trackRef.current = track;
      onMinimapReady(track.getMinimapData());

      const environment = createCoastalEnvironment(scene, track, timeOfDayRef.current);
      envRef.current = environment;
      refreshEnvReflections(timeOfDayRef.current);

      // Car hierarchy: carRigRoot (world pos + heading + road slope) -> carBodyTilt (pitch + roll) -> loaded car
      const carRigRoot = new THREE.Group();
      carRigRoot.name = 'CarRigRoot';
      const carBodyTilt = new THREE.Group();
      carBodyTilt.name = 'CarBodyTilt';
      carRigRoot.add(carBodyTilt);
      scene.add(carRigRoot);
      carRigRootRef.current = carRigRoot;
      carBodyTiltRef.current = carBodyTilt;

      // Physics & Audio
      const physics = new ArcadeCarPhysics(track, activeCarRef.current);
      physicsRef.current = physics;

      const audio = new DriveAudioEngine();
      audioRef.current = audio;

      // Tire drift smoke pool
      const smokeTex = createSmokeTexture();
      const smokePool: SmokeParticle[] = [];
      for (let i = 0; i < 48; i++) {
        const mat = new THREE.SpriteMaterial({
          map: smokeTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const sprite = new THREE.Sprite(mat);
        sprite.visible = false;
        scene.add(sprite);
        smokePool.push({
          mesh: sprite,
          velocity: new THREE.Vector3(),
          age: 0,
          maxAge: 0.7,
          active: false,
        });
      }
      let smokeCursor = 0;
      let smokeTimer = 0;

      const spawnSmoke = (worldPos: THREE.Vector3, sideSign: number) => {
        const p = smokePool[smokeCursor];
        smokeCursor = (smokeCursor + 1) % smokePool.length;
        p.active = true;
        p.age = 0;
        p.maxAge = 0.55 + Math.random() * 0.35;
        p.mesh.visible = true;
        p.mesh.position.copy(worldPos);
        p.mesh.scale.setScalar(0.55);
        p.velocity.set(
          (Math.random() - 0.5) * 1.4 + sideSign * 0.4,
          1.15 + Math.random() * 0.65,
          (Math.random() - 0.5) * 1.4
        );
      };

      // Initial camera placement behind start pose
      const start = track.getStartPose();
      carRigRoot.position.copy(start.position);
      carRigRoot.rotation.y = start.headingRad;
      const smoothCamPos = start.position
        .clone()
        .add(new THREE.Vector3(-Math.sin(start.headingRad) * 6.4, 2.2, -Math.cos(start.headingRad) * 6.4));
      const smoothCamTarget = start.position
        .clone()
        .add(new THREE.Vector3(Math.sin(start.headingRad) * 8, 1.0, Math.cos(start.headingRad) * 8));
      camera.position.copy(smoothCamPos);
      camera.lookAt(smoothCamTarget);

      // Keyboard controls (WASD + Arrows + Space)
      const unlockAudio = () => {
        audio.unlockAndStart(activeCarRef.current.soundSlug);
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        const code = e.code;
        if (code === 'KeyW' || code === 'ArrowUp') {
          inputRef.current.throttle = true;
          unlockAudio();
        } else if (code === 'KeyS' || code === 'ArrowDown') {
          inputRef.current.brake = true;
          unlockAudio();
        } else if (code === 'KeyA' || code === 'ArrowLeft') {
          inputRef.current.left = true;
        } else if (code === 'KeyD' || code === 'ArrowRight') {
          inputRef.current.right = true;
        } else if (code === 'Space') {
          e.preventDefault();
          inputRef.current.handbrake = true;
          unlockAudio();
        }
      };

      const onKeyUp = (e: KeyboardEvent) => {
        const code = e.code;
        if (code === 'KeyW' || code === 'ArrowUp') inputRef.current.throttle = false;
        else if (code === 'KeyS' || code === 'ArrowDown') inputRef.current.brake = false;
        else if (code === 'KeyA' || code === 'ArrowLeft') inputRef.current.left = false;
        else if (code === 'KeyD' || code === 'ArrowRight') inputRef.current.right = false;
        else if (code === 'Space') inputRef.current.handbrake = false;
      };

      const onWindowBlur = () => {
        inputRef.current = { throttle: false, brake: false, left: false, right: false, handbrake: false };
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onWindowBlur);
      renderer.domElement.addEventListener('pointerdown', unlockAudio);

      // Resize observer + window resize for crisp DPR & aspect handling
      const onResize = () => {
        if (!container) return;
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        if (w <= 0 || h <= 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h);
        composer.setPixelRatio(dpr);
        composer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(container);
      window.addEventListener('resize', onResize);

      // Reusable temp vectors for zero GC pressure in the animation loop
      const tmpFwd = new THREE.Vector3();
      const tmpRight = new THREE.Vector3();
      const tmpDesiredCam = new THREE.Vector3();
      const tmpDesiredLook = new THREE.Vector3();
      const tmpLocalEye = new THREE.Vector3();
      const tmpLocalLook = new THREE.Vector3();
      const tmpRearWheel = new THREE.Vector3();

      let rafId = 0;
      let lastTime = performance.now();
      let elapsed = 0;
      let hudEmitAccum = 0;

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        const isPhoto = photoModeRef.current.active;

        if (!isPhoto) {
          elapsed += dt;
          const out = physics.step(dt, inputRef.current);

          // Update car transform & chassis suspension pitch/roll
          carRigRoot.position.copy(out.position);
          carRigRoot.rotation.set(out.slopePitchRad, out.headingRad, 0, 'YXZ');
          carBodyTilt.rotation.set(out.bodyPitchRad, 0, out.bodyRollRad, 'XYZ');

          // Spin & steer wheels + steering wheel animation + brake lights
          const car = loadedCarRef.current;
          if (car) {
            for (let i = 0; i < car.wheels.length; i++) {
              const w = car.wheels[i];
              w.spinPivot.rotation.x += out.wheelSpinDeltaRad;
              if (w.isFront) {
                w.steerPivot.rotation.y = out.steerVisualRad * w.steerScale;
              }
            }
            car.setSteeringWheelAngle(out.steerVisualRad);
            car.setBrakeLights(out.telemetry.brake > 0 || inputRef.current.handbrake);
          }

          // Refresh full car rig world matrices ONCE BEFORE reading world transforms for smoke/cockpit/hood
          // Eliminates 1-frame transform lag & headrest clipping in Cockpit/Hood cameras
          carRigRoot.updateMatrixWorld(true);

          // Drift smoke behind rear wheels
          if (out.telemetry.isDrifting) {
            smokeTimer += dt;
            if (smokeTimer > 0.032) {
              smokeTimer = 0;
              tmpRearWheel.set(0.88, 0.16, -1.5).applyMatrix4(carRigRoot.matrixWorld);
              spawnSmoke(tmpRearWheel, 1);
              tmpRearWheel.set(-0.88, 0.16, -1.5).applyMatrix4(carRigRoot.matrixWorld);
              spawnSmoke(tmpRearWheel, -1);
            }
          }

          // Update active smoke sprites
          for (let i = 0; i < smokePool.length; i++) {
            const p = smokePool[i];
            if (!p.active) continue;
            p.age += dt;
            if (p.age >= p.maxAge) {
              p.active = false;
              p.mesh.visible = false;
              continue;
            }
            const t = p.age / p.maxAge;
            p.mesh.position.addScaledVector(p.velocity, dt);
            p.mesh.scale.setScalar(0.55 + t * 2.1);
            (p.mesh.material as THREE.SpriteMaterial).opacity = (1 - t) * 0.42;
          }

          // Update environment (physical sky, clouds, planar-reflection ocean, sailboats, gulls, waterfall & shadows)
          environment.update(elapsed, dt, out.position);

          // Update camera rig (4 modes) with precision-safe near/far planes
          const mode = cameraModeRef.current;
          const isCockpit = mode === 'cockpit';
          const desiredNear = isCockpit ? COCKPIT_CAMERA_NEAR : EXTERIOR_CAMERA_NEAR;
          const desiredFar = isCockpit ? COCKPIT_CAMERA_FAR : EXTERIOR_CAMERA_FAR;
          let projectionDirty = false;
          if (Math.abs(camera.near - desiredNear) > 0.002) {
            camera.near = desiredNear;
            projectionDirty = true;
          }
          if (Math.abs(camera.far - desiredFar) > 1) {
            camera.far = desiredFar;
            projectionDirty = true;
          }

          const speedRatio = Math.min(out.telemetry.speedKmh / 350, 1);
          tmpFwd.set(Math.sin(out.headingRad), 0, Math.cos(out.headingRad));
          tmpRight.set(-tmpFwd.z, 0, tmpFwd.x);

          if (mode === 'chase_near' || mode === 'chase_far') {
            const backDist = mode === 'chase_near' ? 5.9 + speedRatio * 1.15 : 8.4 + speedRatio * 1.5;
            const heightUp = mode === 'chase_near' ? 2.02 : 2.95;
            const lookAhead = mode === 'chase_near' ? 11.5 : 15.5;
            // Subtle lateral swing on steering so the sunset coastline opens up dynamically
            const sideSwing = -out.telemetry.steerAngle * 0.65;

            tmpDesiredCam
              .copy(out.position)
              .addScaledVector(tmpFwd, -backDist)
              .addScaledVector(tmpRight, sideSwing);
            tmpDesiredCam.y += heightUp;

            // Cliff-safe camera clamping: never allow Chase Cam to enter the inland cliff face!
            const nearCam = track.getNearestRoadInfo(tmpDesiredCam.x, tmpDesiredCam.z);
            const maxCamInland = HALF_ROAD_WIDTH + 3.0;
            if (nearCam.lateralOffset > maxCamInland) {
              const pullBack = nearCam.lateralOffset - maxCamInland;
              tmpDesiredCam.x -= nearCam.right.x * pullBack;
              tmpDesiredCam.z -= nearCam.right.z * pullBack;
            }
            tmpDesiredCam.y = Math.max(tmpDesiredCam.y, nearCam.point.y + 1.45);

            // High-speed aerodynamic camera micro-tremor above 260 km/h (exterior chase only)
            if (out.telemetry.speedKmh > 260) {
              const shake = ((out.telemetry.speedKmh - 260) / 100) * 0.028;
              tmpDesiredCam.x += (Math.random() - 0.5) * shake;
              tmpDesiredCam.y += (Math.random() - 0.5) * shake;
            }

            tmpDesiredLook
              .copy(out.position)
              .addScaledVector(tmpFwd, lookAhead);
            tmpDesiredLook.y += mode === 'chase_near' ? 1.02 : 1.22;

            const posLerp = 1 - Math.exp(-9.0 * dt);
            const lookLerp = 1 - Math.exp(-12.5 * dt);
            smoothCamPos.lerp(tmpDesiredCam, posLerp);
            smoothCamTarget.lerp(tmpDesiredLook, lookLerp);

            camera.position.copy(smoothCamPos);
            camera.lookAt(smoothCamTarget);

            const targetFov = (mode === 'chase_near' ? 58 : 62) + speedRatio * 18;
            if (Math.abs(camera.fov - targetFov) > 0.05) {
              camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6 * dt));
              projectionDirty = true;
            }
          } else if (isCockpit) {
            // Zero camera shake in cockpit mode; matrixWorld is already current from carRigRoot.updateMatrixWorld(true)
            const ck = car?.cockpit ?? DEFAULT_COCKPIT_VIEW;
            tmpLocalEye.set(ck.eye[0], ck.eye[1], ck.eye[2]).applyMatrix4(carBodyTilt.matrixWorld);
            tmpLocalLook.set(ck.lookAt[0], ck.lookAt[1], ck.lookAt[2]).applyMatrix4(carBodyTilt.matrixWorld);

            camera.position.copy(tmpLocalEye);
            camera.lookAt(tmpLocalLook);
            smoothCamPos.copy(tmpLocalEye);
            smoothCamTarget.copy(tmpLocalLook);

            const targetFov = 68 + speedRatio * 9;
            if (Math.abs(camera.fov - targetFov) > 0.05) {
              camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-8 * dt));
              projectionDirty = true;
            }
          } else {
            // Hood / Bumper camera — clear view over the sculpted hood & sunset ocean highway
            tmpLocalEye.set(0, 1.15, 0.85).applyMatrix4(carBodyTilt.matrixWorld);
            tmpLocalLook.set(0, 0.98, 24).applyMatrix4(carBodyTilt.matrixWorld);

            camera.position.copy(tmpLocalEye);
            camera.lookAt(tmpLocalLook);
            smoothCamPos.copy(tmpLocalEye);
            smoothCamTarget.copy(tmpLocalLook);

            const targetFov = 64 + speedRatio * 18;
            if (Math.abs(camera.fov - targetFov) > 0.05) {
              camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-8 * dt));
              projectionDirty = true;
            }
          }

          if (projectionDirty) {
            camera.updateProjectionMatrix();
          }

          // Engine Audio update
          if (out.gearChanged) audio.triggerShiftPop();
          audio.update(
            out.telemetry.rpm,
            out.telemetry.maxRpm,
            out.telemetry.throttle,
            out.telemetry.isDrifting,
            false
          );

          // Emit HUD telemetry at ~30 Hz
          hudEmitAccum += dt;
          if (hudEmitAccum >= 0.033) {
            hudEmitAccum = 0;
            onTelemetryRef.current(out.telemetry);
          }
        } else {
          // Photo mode: freeze car, allow OrbitControls inspection clamped clear of inland cliffs, keep gentle ocean waves & gulls alive
          elapsed += dt * 0.35;
          environment.update(elapsed, dt * 0.35, carRigRoot.position);
          orbit.update();
          if (clampPhotoCameraSafe(camera.position, track)) {
            camera.lookAt(orbit.target);
          }
          audio.update(1200, 9000, 0, false, true);
          let photoProjDirty = false;
          if (Math.abs(camera.near - EXTERIOR_CAMERA_NEAR) > 0.002) {
            camera.near = EXTERIOR_CAMERA_NEAR;
            photoProjDirty = true;
          }
          if (Math.abs(camera.far - EXTERIOR_CAMERA_FAR) > 1) {
            camera.far = EXTERIOR_CAMERA_FAR;
            photoProjDirty = true;
          }
          if (Math.abs(camera.fov - photoModeRef.current.fov) > 0.05) {
            camera.fov = photoModeRef.current.fov;
            photoProjDirty = true;
          }
          if (photoProjDirty) {
            camera.updateProjectionMatrix();
          }
          renderer.toneMappingExposure = photoModeRef.current.exposure;
        }

        composer.render();
      };

      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        if (typeof hdrManager.abort === 'function') {
          try {
            hdrManager.abort();
          } catch {
            // Ignore if no HDR request is currently in flight
          }
        }
        hdrLoaderRef.current = null;
        resizeObserver.disconnect();
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onWindowBlur);
        window.removeEventListener('resize', onResize);
        renderer.domElement.removeEventListener('pointerdown', unlockAudio);

        audio.dispose();
        loadedCarRef.current?.dispose();
        loadedCarRef.current = null;
        environment.dispose();
        scene.environment = null;
        fallbackEnvRtRef.current?.dispose();
        fallbackEnvRtRef.current = null;
        Object.values(hdrEnvCacheRef.current).forEach((rt) => rt?.dispose());
        hdrEnvCacheRef.current = {};
        pmrem.dispose();
        pmremRef.current = null;
        sceneRef.current = null;
        trackRef.current = null;
        orbit.dispose();
        smokeTex.dispose();
        smokePool.forEach((p) => (p.mesh.material as THREE.SpriteMaterial).dispose());
        bloomPass.dispose();
        composer.dispose();
        composerTarget.dispose();
        renderer.dispose();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Load or swap active car model
    useEffect(() => {
      const bodyParent = carBodyTiltRef.current;
      if (!bodyParent) return;

      const carToLoad = activeCarRef.current;
      const seq = ++carLoadSeqRef.current;
      setLoadError(null);
      setLoadingLabel(`Đang chuẩn bị ${carToLoad.name}...`);

      physicsRef.current?.setCarSpec(carToLoad);
      audioRef.current?.setCarSlug(carToLoad.soundSlug);

      loadDrivableCar(carToLoad, configRef.current, (msg) => {
        if (seq === carLoadSeqRef.current) setLoadingLabel(msg);
      })
        .then((loaded) => {
          if (seq !== carLoadSeqRef.current) {
            loaded.dispose();
            return;
          }
          loadedCarRef.current?.dispose();
          loadedCarRef.current = loaded;
          bodyParent.add(loaded.chassisGroup);

          const headIntensity =
            timeOfDayRef.current === 'dusk' ? 4.8 : timeOfDayRef.current === 'sunset' ? 2.4 : 0.3;
          loaded.setHeadlightsIntensity(headIntensity);
          loaded.setCockpitMode(
            cameraModeRef.current === 'cockpit' && !photoModeRef.current.active
          );
          setLoadingLabel(null);
        })
        .catch((err) => {
          if (seq !== carLoadSeqRef.current) return;
          console.error('Failed to load drivable GLB:', err);
          setLoadError('Không thể nạp file 3D (.glb) này. Hãy kiểm tra lại tệp hoặc chọn xe Lamborghini khác.');
          setLoadingLabel(null);
        });
    }, [activeCar.id, activeCar.modelUrl]);

    // Apply extra yaw rotation to custom GLB without reloading
    useEffect(() => {
      loadedCarRef.current?.setExtraYaw(activeCar.extraYawRad ?? 0);
    }, [activeCar.extraYawRad]);

    // Sync time of day lighting, sky, ocean & reflections
    useEffect(() => {
      envRef.current?.setTimeOfDay(timeOfDay);
      refreshEnvReflections(timeOfDay);
      const headIntensity = timeOfDay === 'dusk' ? 4.8 : timeOfDay === 'sunset' ? 2.4 : 0.3;
      loadedCarRef.current?.setHeadlightsIntensity(headIntensity);
    }, [timeOfDay]);

    // Sync interior windshield glass visibility when switching into/out of Cockpit Cam
    useEffect(() => {
      const inCockpit = cameraMode === 'cockpit' && !photoMode.active;
      loadedCarRef.current?.setCockpitMode(inCockpit);
    }, [cameraMode, photoMode.active]);

    // Sync audio mute
    useEffect(() => {
      audioRef.current?.setMuted(isMuted);
    }, [isMuted]);

    // Toggle Photo Mode OrbitControls
    useEffect(() => {
      const orbit = orbitRef.current;
      const renderer = rendererRef.current;
      if (!orbit || !renderer) return;

      orbit.enabled = photoMode.active;
      if (photoMode.active) {
        inputRef.current = { throttle: false, brake: false, left: false, right: false, handbrake: false };
        resetPhotoOrbitAroundCar();
      } else {
        renderer.toneMappingExposure = 1.02;
      }
    }, [photoMode.active]);

    // Drag & drop custom .glb right onto the driving screen
    const handleDragOver = (e: React.DragEvent) => {
      e.preventDefault();
      if (!isDraggingGlb) setIsDraggingGlb(true);
    };

    const handleDragLeave = () => {
      setIsDraggingGlb(false);
    };

    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      setIsDraggingGlb(false);
      const file = Array.from(e.dataTransfer.files).find((f) => /\.(glb|gltf)$/i.test(f.name));
      if (file) {
        onDropGlbFile(file);
      }
    };

    return (
      <div
        className="relative w-full h-full overflow-hidden bg-lambo-bold-black select-none"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div ref={mountRef} className="w-full h-full" />

        {/* Model Loading Overlay */}
        {loadingLabel && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-xs">
            <div className="flex flex-col items-center gap-3 border border-lambo-primary/50 bg-lambo-bold-black/90 px-7 py-5">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-lambo-primary border-t-transparent" />
              <span className="font-barlow text-sm font-semibold uppercase tracking-[0.14em] text-lambo-secondary">
                {loadingLabel}
              </span>
            </div>
          </div>
        )}

        {/* Model Load Error Banner */}
        {loadError && (
          <div className="absolute left-1/2 top-20 z-30 -translate-x-1/2 border border-red-500/60 bg-black/85 px-5 py-3 text-xs text-red-200 backdrop-blur-md">
            {loadError}
          </div>
        )}

        {/* Drag & Drop GLB Visual Feedback */}
        {isDraggingGlb && (
          <div className="pointer-events-none absolute inset-4 z-40 flex items-center justify-center border-2 border-dashed border-lambo-primary bg-black/65 backdrop-blur-xs">
            <div className="text-center">
              <p className="font-barlow text-2xl font-bold uppercase tracking-[0.12em] text-lambo-primary">
                THẢ FILE .GLB ĐỂ LÁI NGAY TRÊN CAO TỐC BIỂN
              </p>
              <p className="mt-1 text-xs text-neutral-300">
                Tự động căn chỉnh kích thước, mặt đường và giữ nguyên vật liệu gốc
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }
);

TestDriveScene.displayName = 'TestDriveScene';
