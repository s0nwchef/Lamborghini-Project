import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { CarConfiguration, RimOption, TireOption } from '../../configurator/types';
import { getGlbModelProfile, type CockpitView } from '../../configurator/3d/glbModelProfiles';
import {
  createInteriorMaterialSet,
  disposeInteriorMaterialSet,
  interiorMaterialFor,
  type InteriorMaterialSet,
} from '../../configurator/3d/interiorMaterials';
import {
  TYRE_BORE_RATIO,
  TYRE_NODE_NAME,
  TYRE_PACK_URL,
  buildWheelTemplate,
  createWheelInstance,
  detectWheels,
  disposeObject,
  fitTyreToBore,
  stripTyreLettering,
  tintWheelTemplate,
  type DetectedWheel,
  type WheelTemplate,
} from '../../configurator/3d/wheelSwap';
import type { GarageCarSpec } from '../types';

export interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  isFront: boolean;
  steerScale: number;
}

/**
 * Dedicated forward-seated driving cockpit coordinates (driver's eyes seated cleanly IN FRONT OF
 * the carbon seat headrest, centered behind the steering wheel looking out the windshield,
 * verified against normalized GLB bounds to clear `camera.near = 0.14` with zero roof/visor clip).
 * Kept separate from Configurator's `glbModelProfiles.cockpit`, which sits farther back for
 * interior trim inspection.
 */
const DRIVING_COCKPIT_BY_FILE: Record<string, CockpitView> = {
  'lamborghini_revuelto-v1.glb': {
    eye: [0.344, 0.89, 0.07],
    lookAt: [0.344, 0.84, 18.0],
  },
  'lamborghini_sc18_draco.glb': {
    eye: [0.355, 0.87, 0.08],
    lookAt: [0.355, 0.82, 18.0],
  },
  '2019_lamborghini_huracan-v3.glb': {
    eye: [0.34, 0.94, 0.2],
    lookAt: [0.34, 0.89, 18.0],
  },
  '2023_lamborghini_urus_performante-v2.glb': {
    eye: [0.39, 1.24, 0.28],
    lookAt: [0.39, 1.18, 18.0],
  },
};

function resolveDrivingCockpit(url: string, fallback?: CockpitView): CockpitView {
  const fileName = url.split(/[?#]/)[0].split('/').pop()?.toLowerCase() ?? '';
  if (DRIVING_COCKPIT_BY_FILE[fileName]) {
    return DRIVING_COCKPIT_BY_FILE[fileName];
  }
  if (fallback) {
    // Shift studio inspection eye forward past any seat headrest while preserving roof clearance
    return {
      eye: [fallback.eye[0] + 0.1, fallback.eye[1] + 0.02, Math.max(0.14, fallback.eye[2] + 0.36)],
      lookAt: [fallback.eye[0] + 0.08, fallback.eye[1] - 0.02, 18.0],
    };
  }
  return {
    eye: [0.34, 0.9, 0.14],
    lookAt: [0.34, 0.84, 18.0],
  };
}

export interface LoadedDrivableCar {
  /** Top-level wrapper positioned at ground (0,0,0), nose pointing +Z, length 4.7m */
  chassisGroup: THREE.Group;
  wheels: WheelRig[];
  cockpit: CockpitView;
  setBrakeLights: (braking: boolean) => void;
  setHeadlightsIntensity: (intensity: number) => void;
  setExtraYaw: (yawRad: number) => void;
  setCockpitMode: (inCockpit: boolean) => void;
  setSteeringWheelAngle: (steerVisualRad: number) => void;
  dispose: () => void;
}

const STEERING_WHEEL_AXIS_Z = new THREE.Vector3(0, 0, 1);

const STEERING_WHEEL_KEY_RE = /steering_wheel|steeringwheel|volant/i;
const INTERIOR_NAME_RE =
  /interior|cabin|cockpit|dash|gauge|cluster|speedo|tach|schermo|screen|alcantara|pelle|leather|cuciture|stitch|seatbelt|seat_belt|headliner|microsoftteams|pattern[12]|logolambo/i;
const INTERIOR_DECAL_RE =
  /badge|logo|emblem|decal|schermo|screen|gauge|dial|cluster|speedo|tach|microsoftteams|pattern[12]/i;
const INTERIOR_GLOSS_TRIM_RE = /blackglossy/i;
const INTERIOR_CARBON_TRIM_RE = /carbon/i;
const GLASS_NAME_RE = /glass|windshield|window|vitre|glace|cristal|vetro/i;
const INNER_GLASS_NAME_RE = /windowinside|window_inside|innerglass|inner_glass/i;
const EMISSIVE_LIGHT_LENS_RE = /lightemissive|color__000000ff/i;
const GLASS_LIVERY_RE = /glasslivery/i;

/** Known 1mm-offset duplicate glass panes that cause double-layer glass z-fighting. */
const REVUELTO_DUPLICATE_GLASS_RE = /^Object_(2205|2220|2238|2247)$/;
const SC18_INNER_GLASS_RE = /^Object_(43|44|68|92)$/;

function getAncestorPathKey(obj: THREE.Object3D): string {
  const parts: string[] = [];
  let cur: THREE.Object3D | null = obj;
  let depth = 0;
  while (cur && depth < 6) {
    if (cur.name) parts.push(cur.name.toLowerCase());
    cur = cur.parent;
    depth++;
  }
  return parts.join(' ');
}

function boostMaterialAnisotropy(mat: THREE.Material, level = 8): void {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const textures = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.emissiveMap];
  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    if (tex && tex.anisotropy < level) {
      tex.anisotropy = level;
    }
  }
}

/**
 * Checks if a normalized mesh bounding box sits inside the car's cabin envelope
 * (normalized car is 4.7m long along Z, ~2.1m wide along X, bottom at y = 0).
 */
function isInsideCabinBounds(box: THREE.Box3): boolean {
  if (box.isEmpty()) return false;
  const spanZ = box.max.z - box.min.z;
  return (
    spanZ <= 1.95 &&
    box.min.x >= -0.88 &&
    box.max.x <= 0.88 &&
    box.min.z >= -0.68 &&
    box.max.z <= 1.25 &&
    box.min.y >= 0.2 &&
    box.max.y <= 1.48
  );
}

/** Checks if a glass mesh belongs to the cabin windshield/side-windows rather than headlights. */
function isCabinGlassBounds(box: THREE.Box3): boolean {
  if (box.isEmpty()) return false;
  return box.max.y > 0.65 && box.min.z < 1.45 && box.max.z > -0.85;
}

function applyPolygonOffset(mat: THREE.Material, factor: number, units: number): void {
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = factor;
  mat.polygonOffsetUnits = units;
}

function sanitizeClearGlassMaterial(
  source: THREE.MeshStandardMaterial,
  cache: Map<string, THREE.MeshStandardMaterial>,
  disposables: Array<{ dispose: () => void }>
): THREE.MeshStandardMaterial {
  const existing = cache.get(source.uuid);
  if (existing) return existing;

  const clearGlass = source.clone();
  if (clearGlass instanceof THREE.MeshPhysicalMaterial) {
    // Disable expensive/flickering Three.js transmission render target pass
    clearGlass.transmission = 0;
    clearGlass.thickness = 0;
    clearGlass.ior = 1.0;
  }
  clearGlass.transparent = true;
  clearGlass.opacity = 0.15;
  clearGlass.depthWrite = false;
  clearGlass.roughness = 0.08;
  clearGlass.metalness = 0.18;
  clearGlass.envMapIntensity = 0.85;
  clearGlass.side = THREE.FrontSide;
  clearGlass.needsUpdate = true;

  cache.set(source.uuid, clearGlass);
  disposables.push(clearGlass);
  return clearGlass;
}

function sanitizeEmissiveLensMaterial(
  source: THREE.MeshStandardMaterial,
  cache: Map<string, THREE.MeshStandardMaterial>,
  disposables: Array<{ dispose: () => void }>
): THREE.MeshStandardMaterial {
  const existing = cache.get(source.uuid);
  if (existing) return existing;

  const cleanLens = source.clone();
  if (cleanLens instanceof THREE.MeshPhysicalMaterial) {
    cleanLens.transmission = 0;
    cleanLens.thickness = 0;
    cleanLens.ior = 1.0;
  }
  cleanLens.depthWrite = false;
  applyPolygonOffset(cleanLens, -1, -1);
  cleanLens.needsUpdate = true;

  cache.set(source.uuid, cleanLens);
  disposables.push(cleanLens);
  return cleanLens;
}

function cloneMaterialWithOffset(
  source: THREE.Material,
  cacheKey: string,
  factor: number,
  units: number,
  capEmissive: boolean,
  cache: Map<string, THREE.Material>,
  disposables: Array<{ dispose: () => void }>
): THREE.Material {
  const existing = cache.get(cacheKey);
  if (existing) return existing;

  const cloned = source.clone();
  applyPolygonOffset(cloned, factor, units);
  if (cloned instanceof THREE.MeshPhysicalMaterial && cloned.transmission > 0) {
    cloned.transmission = 0;
    cloned.thickness = 0;
    cloned.ior = 1.0;
  }
  if (capEmissive && cloned instanceof THREE.MeshStandardMaterial && cloned.emissiveIntensity > 0.9) {
    // Keep cockpit digital cluster crisp and legible below selective bloom threshold (1.08)
    cloned.emissiveIntensity = 0.9;
  }
  boostMaterialAnisotropy(cloned, 8);
  cloned.needsUpdate = true;

  cache.set(cacheKey, cloned);
  disposables.push(cloned);
  return cloned;
}

function collectObjectMaterials(root: THREE.Object3D, disposables: Array<{ dispose: () => void }>): void {
  const seen = new Set<THREE.Material>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach((m) => {
      if (m && !seen.has(m)) {
        seen.add(m);
        disposables.push(m);
      }
    });
  });
}

function collectObjectGeometries(root: THREE.Object3D, disposables: Array<{ dispose: () => void }>): void {
  const seen = new Set<THREE.BufferGeometry>();
  root.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry && !seen.has(child.geometry)) {
      seen.add(child.geometry);
      disposables.push(child.geometry);
    }
  });
}

let cachedWheelPack: THREE.Group | null = null;
let wheelPackPromise: Promise<THREE.Group | null> | null = null;
let cachedTyrePack: THREE.Group | null = null;
let tyrePackPromise: Promise<THREE.Group | null> | null = null;

function createDracoGltfLoader() {
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('/draco/');
  loader.setDRACOLoader(draco);
  return { loader, draco };
}

function loadPack(url: string, isTyre: boolean): Promise<THREE.Group | null> {
  if (isTyre && cachedTyrePack) return Promise.resolve(cachedTyrePack);
  if (!isTyre && cachedWheelPack) return Promise.resolve(cachedWheelPack);
  if (isTyre && tyrePackPromise) return tyrePackPromise;
  if (!isTyre && wheelPackPromise) return wheelPackPromise;

  const promise = new Promise<THREE.Group | null>((resolve) => {
    const { loader, draco } = createDracoGltfLoader();
    loader.load(
      url,
      (gltf) => {
        draco.dispose();
        if (isTyre) cachedTyrePack = gltf.scene;
        else cachedWheelPack = gltf.scene;
        resolve(gltf.scene);
      },
      undefined,
      () => {
        draco.dispose();
        resolve(null);
      }
    );
  });

  if (isTyre) tyrePackPromise = promise;
  else wheelPackPromise = promise;
  return promise;
}

function resolveWheelNodeName(rim: RimOption): string {
  const normalize = (value: string) => value.toLowerCase().replace(/[_\s/]+/g, '-');
  const key = `${normalize(rim.name || '')} ${normalize(rim.id || '')}`;

  if (key.includes('mul-spoke')) return '<Wheel.006_2';
  if (key.includes('multi')) return 'wheels3_1';
  if (key.includes('three')) return '<Wheel.002_3';
  if (key.includes('bronze')) return 'wheels3_1';
  if (key.includes('forged') || key.includes('altanero')) return '<Wheel.001_4';
  if (key.includes('veneno') || key.includes('diamond')) return 'Plane.031_0';
  return 'wheels3_1';
}

function resolveTyreVariant(tire: TireOption): { nodeName: string; plainSidewall: boolean } {
  const key = `${tire.name} ${tire.id}`.toLowerCase();
  if (key.includes('trofeo')) return { nodeName: 'Cylinder_1', plainSidewall: false };
  if (key.includes('corsa')) return { nodeName: '<Wheel_0', plainSidewall: false };
  if (key.includes('p zero') || key.includes('pzero')) return { nodeName: 'Circle.004_3', plainSidewall: false };
  if (key.includes('michelin') || key.includes('cup')) return { nodeName: 'pneu ar-gauche 3_2', plainSidewall: false };
  if (key.includes('bridgestone') || key.includes('potenza')) return { nodeName: 'pneu ar-gauche 3_2', plainSidewall: true };
  return { nodeName: 'Circle.004_3', plainSidewall: false };
}

function createContactShadow(): { mesh: THREE.Mesh; texture: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 28, 128, 128, 122);
  grad.addColorStop(0, 'rgba(0,0,0,0.88)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.48)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(canvas);
  const geo = new THREE.PlaneGeometry(2.75, 5.25);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.035;
  return { mesh, texture };
}

/**
 * Loads a Lamborghini (or custom user-uploaded) GLB, applies the active Configurator paint/rims/
 * calipers/interior, and rigs all 4 wheels onto steer + spin pivots for real driving animation.
 */
export async function loadDrivableCar(
  carSpec: GarageCarSpec,
  config: CarConfiguration,
  onProgress?: (label: string) => void
): Promise<LoadedDrivableCar> {
  onProgress?.(`Đang tải ${carSpec.name}...`);

  const rawScene = await new Promise<THREE.Group>((resolve, reject) => {
    const fileLoader = new THREE.FileLoader();
    fileLoader.setResponseType('arraybuffer');
    fileLoader.load(
      carSpec.modelUrl,
      (data) => {
        onProgress?.('Đang lắp ráp khung gầm & bánh xe...');
        const { loader, draco } = createDracoGltfLoader();
        loader.parse(
          data as ArrayBuffer,
          THREE.LoaderUtils.extractUrlBase(carSpec.modelUrl),
          (gltf) => {
            draco.dispose();
            resolve(gltf.scene);
          },
          (err) => {
            draco.dispose();
            reject(err);
          }
        );
      },
      (xhr) => {
        if (xhr.total > 0) {
          const pct = Math.round((xhr.loaded / xhr.total) * 100);
          onProgress?.(`Đang tải model 3D ${pct}%`);
        }
      },
      reject
    );
  });

  const chassisGroup = new THREE.Group();
  chassisGroup.name = `DrivableCar_${carSpec.id}`;

  const orientationGroup = new THREE.Group();
  chassisGroup.add(orientationGroup);

  const profile = getGlbModelProfile(carSpec.modelUrl);
  const isCustom = Boolean(carSpec.isCustom);

  // Align nose toward +Z
  if (isCustom) {
    // Auto-orient custom GLB if longest horizontal span runs along X instead of Z
    const probeBox = new THREE.Box3().setFromObject(rawScene);
    const probeSize = probeBox.getSize(new THREE.Vector3());
    rawScene.rotation.y = probeSize.x > probeSize.z * 1.15 ? Math.PI / 2 : 0;
  } else {
    rawScene.rotation.y = profile.rotationY;
  }

  // Normalize length to 4.7m and place bottom flush at y = 0
  const initialBox = new THREE.Box3().setFromObject(rawScene);
  const initialSize = initialBox.getSize(new THREE.Vector3());
  const maxDim = Math.max(initialSize.x, initialSize.y, initialSize.z) || 1;
  const scale = 4.7 / maxDim;
  rawScene.scale.setScalar(scale);

  const scaledBox = new THREE.Box3().setFromObject(rawScene);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  rawScene.position.set(
    -scaledCenter.x,
    -scaledBox.min.y + 0.01,
    -scaledCenter.z
  );

  // Attach rawScene and compute normalized world matrices BEFORE interior/glass/bounding-box audit
  orientationGroup.add(rawScene);
  orientationGroup.updateMatrixWorld(true);

  const modelFileName = carSpec.modelUrl.split(/[?#]/)[0].split('/').pop()?.toLowerCase() ?? '';
  const isRevueltoModel = modelFileName === 'lamborghini_revuelto-v1.glb';
  const isSc18Model = modelFileName === 'lamborghini_sc18_draco.glb';

  // Apply Configurator paint, calipers, interior trim, and cockpit/glass flicker hardening
  let interiorSet: InteriorMaterialSet | null = null;
  const rimMeshes: THREE.Mesh[] = [];
  const cockpitHiddenGlassMeshes: THREE.Mesh[] = [];
  const customDisposables: Array<{ dispose: () => void }> = [];
  const clearGlassCache = new Map<string, THREE.MeshStandardMaterial>();
  const emissiveLensCache = new Map<string, THREE.MeshStandardMaterial>();
  const offsetMatCache = new Map<string, THREE.Material>();
  const meshBox = new THREE.Box3();

  if (!isCustom) {
    const bodyPaint = new THREE.MeshPhysicalMaterial({
      name: 'DriveBodyPaint',
      color: new THREE.Color(config.exteriorColor.hex),
      metalness: config.exteriorColor.metalness,
      roughness: config.exteriorColor.roughness,
      clearcoat: config.exteriorColor.clearcoat,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.25,
      // Revuelto's Collada export has inverted winding on upper roof/headliner shells; keep DoubleSide so interior ceiling never leaks sky
      side: isRevueltoModel ? THREE.DoubleSide : THREE.FrontSide,
    });
    const caliperPaint = new THREE.MeshStandardMaterial({
      name: 'DriveCaliperPaint',
      color: new THREE.Color(config.caliper.hex),
      metalness: 0.35,
      roughness: 0.3,
      envMapIntensity: 1.0,
    });
    interiorSet = createInteriorMaterialSet({
      primary: config.interiorTrim.primaryLeatherHex,
      secondary: config.interiorTrim.secondaryLeatherHex,
      stitching: config.interiorTrim.stitchingHex,
    });
    if (isRevueltoModel) {
      // Preserve double-sided winding of Revuelto's Alcantara headliner, sun visor & A-pillars (Object_214/466/556)
      interiorSet.primary.side = THREE.DoubleSide;
      interiorSet.secondary.side = THREE.DoubleSide;
      interiorSet.stitching.side = THREE.DoubleSide;
    }
    // Tiered polygonOffset prevents coplanar stitching/secondary-leather z-fighting in cabin CAD shells
    applyPolygonOffset(interiorSet.secondary, -0.5, -0.5);
    applyPolygonOffset(interiorSet.stitching, -1.5, -1.5);
    customDisposables.push(bodyPaint, caliperPaint);

    rawScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.material) return;

      const isSkinned = child instanceof THREE.SkinnedMesh;
      if (isSkinned) {
        // Prevent bind-pose bounding-sphere frustum-cull popping when camera is inside cabin (SC18)
        child.frustumCulled = false;
      }

      const ancestorKey = getAncestorPathKey(child);
      meshBox.setFromObject(child);

      const isArray = Array.isArray(child.material);
      const mats: THREE.Material[] = isArray ? [...child.material] : [child.material];
      let replaced = false;
      let isRim = false;
      let hasBodyMat = false;
      let hasCaliperMat = false;
      let hasInteriorRole = false;
      let hasGlassMat = false;
      let hasEmissiveLensMat = false;
      let hasGlassLiveryMat = false;

      // Pass 1: identify roles & apply paint/caliper/interior/glass sanitization
      mats.forEach((m, idx) => {
        const fullKey = `${ancestorKey} ${m.name.toLowerCase()}`;
        if (profile.isRim(child, m)) isRim = true;
        if (profile.isBody(child, m)) {
          hasBodyMat = true;
          mats[idx] = bodyPaint;
          replaced = true;
          return;
        }
        if (profile.isCaliper(child, m)) {
          hasCaliperMat = true;
          mats[idx] = caliperPaint;
          replaced = true;
          return;
        }

        const role = profile.interiorRole(child, m);
        if (role && interiorSet) {
          hasInteriorRole = true;
          const interiorMat = interiorMaterialFor(interiorSet, role, m, profile.atlasKeepRects);
          boostMaterialAnisotropy(interiorMat, 8);
          mats[idx] = interiorMat;
          replaced = true;
          return;
        }

        const isPhysicalTransmissive =
          m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0;

        if (EMISSIVE_LIGHT_LENS_RE.test(fullKey) && m instanceof THREE.MeshStandardMaterial) {
          hasEmissiveLensMat = true;
          mats[idx] = sanitizeEmissiveLensMaterial(m, emissiveLensCache, customDisposables);
          replaced = true;
          return;
        }

        if (GLASS_LIVERY_RE.test(fullKey)) {
          hasGlassLiveryMat = true;
          const liveryMat = cloneMaterialWithOffset(
            m,
            `livery:${m.uuid}`,
            -1,
            -1,
            false,
            offsetMatCache,
            customDisposables
          );
          liveryMat.side = THREE.FrontSide;
          mats[idx] = liveryMat;
          replaced = true;
          return;
        }

        if (
          (GLASS_NAME_RE.test(fullKey) || isPhysicalTransmissive) &&
          m instanceof THREE.MeshStandardMaterial
        ) {
          hasGlassMat = true;
          mats[idx] = sanitizeClearGlassMaterial(m, clearGlassCache, customDisposables);
          replaced = true;
        }
      });

      const isSteeringWheelMesh = STEERING_WHEEL_KEY_RE.test(ancestorKey);
      const hasInteriorName =
        INTERIOR_NAME_RE.test(ancestorKey) ||
        mats.some((m) => INTERIOR_NAME_RE.test(m.name));
      const isBadgeOrDecalMesh =
        INTERIOR_DECAL_RE.test(ancestorKey) ||
        mats.some((m) => INTERIOR_DECAL_RE.test(m.name));
      const isInteriorCarbonMat =
        /carbon1m/i.test(ancestorKey) || mats.some((m) => /carbon1m/i.test(m.name));
      const isCabinLocalized =
        !hasBodyMat &&
        !isRim &&
        !hasCaliperMat &&
        !hasGlassMat &&
        !hasEmissiveLensMat &&
        isInsideCabinBounds(meshBox);
      const isInteriorMesh =
        hasInteriorRole ||
        isSteeringWheelMesh ||
        hasInteriorName ||
        isInteriorCarbonMat ||
        isCabinLocalized;

      // Pass 2: coplanar z-fighting offsets & anisotropy for interior trims/badges/gauges/screens
      if (isInteriorMesh || isBadgeOrDecalMesh) {
        mats.forEach((m, idx) => {
          if (m === bodyPaint || m === caliperPaint) return;
          if (
            interiorSet &&
            (m === interiorSet.primary ||
              m === interiorSet.secondary ||
              m === interiorSet.stitching)
          ) {
            return;
          }
          const fullKey = `${ancestorKey} ${m.name.toLowerCase()}`;
          if (INTERIOR_DECAL_RE.test(fullKey)) {
            mats[idx] = cloneMaterialWithOffset(
              m,
              `decal:${m.uuid}`,
              -1.75,
              -1.75,
              true,
              offsetMatCache,
              customDisposables
            );
            replaced = true;
            return;
          }
          if (isInteriorMesh && INTERIOR_GLOSS_TRIM_RE.test(fullKey)) {
            mats[idx] = cloneMaterialWithOffset(
              m,
              `gloss:${m.uuid}`,
              -1.25,
              -1.25,
              false,
              offsetMatCache,
              customDisposables
            );
            replaced = true;
            return;
          }
          if (isInteriorMesh && INTERIOR_CARBON_TRIM_RE.test(fullKey)) {
            mats[idx] = cloneMaterialWithOffset(
              m,
              `carbon:${m.uuid}`,
              -0.75,
              -0.75,
              false,
              offsetMatCache,
              customDisposables
            );
            replaced = true;
            return;
          }
          if (isInteriorMesh) {
            boostMaterialAnisotropy(m, 8);
          }
        });
      }

      if (replaced) child.material = isArray ? mats : mats[0];

      // Shadow hygiene: disable shadows on ALL interior cabin, steering wheel, badge & glass meshes
      // so moving 2048px world sun shadows never crawl/flicker across the cockpit
      const disableShadows =
        isInteriorMesh ||
        isBadgeOrDecalMesh ||
        hasGlassMat ||
        hasEmissiveLensMat ||
        hasGlassLiveryMat;
      child.castShadow = !disableShadows;
      child.receiveShadow = !disableShadows;

      if (isInteriorMesh || isSteeringWheelMesh) {
        child.frustumCulled = false;
      }

      if (hasGlassMat || hasGlassLiveryMat) {
        child.renderOrder = 2;
        // Permanently hide known 1-3mm coplanar duplicate panes
        if (
          (isRevueltoModel && REVUELTO_DUPLICATE_GLASS_RE.test(child.name)) ||
          (isSc18Model && child.name === 'Object_44')
        ) {
          child.visible = false;
        } else {
          const isInnerPane =
            INNER_GLASS_NAME_RE.test(ancestorKey) ||
            mats.some((m) => INNER_GLASS_NAME_RE.test(m.name)) ||
            (isSc18Model && SC18_INNER_GLASS_RE.test(child.name)) ||
            (isRevueltoModel && hasGlassMat && isCabinGlassBounds(meshBox));
          if (isInnerPane) {
            cockpitHiddenGlassMeshes.push(child);
          }
        }
      }

      if (isRim) rimMeshes.push(child);
    });
  } else {
    // Custom GLB: preserve original materials & textures while hardening cockpit shadows & glass
    rawScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.material) return;
      if (child instanceof THREE.SkinnedMesh) {
        child.frustumCulled = false;
      }

      const ancestorKey = getAncestorPathKey(child);
      meshBox.setFromObject(child);

      const isArray = Array.isArray(child.material);
      const mats: THREE.Material[] = isArray ? [...child.material] : [child.material];
      let replaced = false;
      let hasGlassMat = false;
      let looksLikeWheel = false;

      mats.forEach((m, idx) => {
        const fullKey = `${ancestorKey} ${m.name.toLowerCase()}`;
        if (/wheel|rim|jante|tire|tyre|pneu/i.test(fullKey)) looksLikeWheel = true;

        const isPhysicalTransmissive =
          m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0;
        if (
          (GLASS_NAME_RE.test(fullKey) || isPhysicalTransmissive) &&
          m instanceof THREE.MeshStandardMaterial
        ) {
          hasGlassMat = true;
          mats[idx] = sanitizeClearGlassMaterial(m, clearGlassCache, customDisposables);
          replaced = true;
        }
      });

      const isInteriorMesh =
        STEERING_WHEEL_KEY_RE.test(ancestorKey) ||
        INTERIOR_NAME_RE.test(ancestorKey) ||
        mats.some((m) => INTERIOR_NAME_RE.test(m.name)) ||
        (!looksLikeWheel && !hasGlassMat && isInsideCabinBounds(meshBox));

      if (isInteriorMesh) {
        mats.forEach((m, idx) => {
          const fullKey = `${ancestorKey} ${m.name.toLowerCase()}`;
          if (INTERIOR_DECAL_RE.test(fullKey)) {
            mats[idx] = cloneMaterialWithOffset(
              m,
              `custom-decal:${m.uuid}`,
              -1,
              -1,
              true,
              offsetMatCache,
              customDisposables
            );
            replaced = true;
          } else {
            boostMaterialAnisotropy(m, 8);
          }
        });
      }

      if (replaced) child.material = isArray ? mats : mats[0];

      const disableShadows = isInteriorMesh || hasGlassMat;
      child.castShadow = !disableShadows;
      child.receiveShadow = !disableShadows;
      if (isInteriorMesh) child.frustumCulled = false;

      if (hasGlassMat) {
        child.renderOrder = 2;
        if (INNER_GLASS_NAME_RE.test(ancestorKey) || isCabinGlassBounds(meshBox)) {
          cockpitHiddenGlassMeshes.push(child);
        }
      }

      if (looksLikeWheel) rimMeshes.push(child);
    });
  }

  // Optional steering wheel animation ONLY when an exact factory steering bone pivot exists (SC18)
  const steeringBoneNode = isSc18Model
    ? rawScene.getObjectByName('Animate_SteeringWheel_13')
    : undefined;
  const steeringBone = steeringBoneNode instanceof THREE.Bone ? steeringBoneNode : null;
  const baseSteerBoneQuat = steeringBone ? steeringBone.quaternion.clone() : null;
  const tmpSteerBoneDelta = new THREE.Quaternion();

  const detectedWheels: DetectedWheel[] = detectWheels(rimMeshes);
  const wheelRigs: WheelRig[] = [];

  // Swap & rig spinning/steering wheels for built-in Lamborghini models
  if (!isCustom && detectedWheels.length > 0) {
    const wheelPack = await loadPack('/models/free__wheel_pack_lamborghini_sdc-v9.glb', false);
    if (wheelPack) {
      const rimTemplate = buildWheelTemplate(wheelPack, resolveWheelNodeName(config.rim));
      let tyreTemplate: WheelTemplate | null = null;
      let tyreTemplateOwnsGeometries = false;

      if (profile.rimIncludesTyre) {
        if (config.tire) {
          const tyrePack = await loadPack(TYRE_PACK_URL, true);
          if (tyrePack) {
            const { nodeName, plainSidewall } = resolveTyreVariant(config.tire);
            const rawTyre = buildWheelTemplate(tyrePack, nodeName);
            if (rawTyre) {
              tyreTemplate = fitTyreToBore(rawTyre, TYRE_BORE_RATIO);
              tyreTemplateOwnsGeometries = true;
              if (plainSidewall) stripTyreLettering(tyreTemplate);
            }
          }
        }
        if (!tyreTemplate) {
          tyreTemplate = buildWheelTemplate(wheelPack, TYRE_NODE_NAME);
        }
      }

      if (rimTemplate && (!profile.rimIncludesTyre || tyreTemplate)) {
        // Track cloned template materials (and fitTyreToBore cloned geometries) for clean GPU disposal
        collectObjectMaterials(rimTemplate.object, customDisposables);
        if (tyreTemplate) {
          collectObjectMaterials(tyreTemplate.object, customDisposables);
          if (tyreTemplateOwnsGeometries) {
            collectObjectGeometries(tyreTemplate.object, customDisposables);
          }
        }

        tintWheelTemplate(rimTemplate, config.rim.hex, config.rim.finish);
        rimMeshes.forEach((m) => (m.visible = false));

        detectedWheels.forEach((wheel) => {
          const steerPivot = new THREE.Group();
          steerPivot.position.copy(wheel.center);

          const spinPivot = new THREE.Group();
          steerPivot.add(spinPivot);

          if (tyreTemplate) {
            const tyreInst = createWheelInstance(tyreTemplate, wheel, wheel.diameter);
            tyreInst.position.set(0, 0, 0);
            spinPivot.add(tyreInst);

            const rimInst = createWheelInstance(
              rimTemplate,
              wheel,
              wheel.diameter * TYRE_BORE_RATIO * 1.02
            );
            rimInst.position.set(0, 0, 0);
            spinPivot.add(rimInst);
          } else {
            const rimInst = createWheelInstance(rimTemplate, wheel, wheel.diameter);
            rimInst.position.set(0, 0, 0);
            spinPivot.add(rimInst);
          }

          orientationGroup.add(steerPivot);
          wheelRigs.push({
            steerPivot,
            spinPivot,
            isFront: wheel.center.z > 0,
            steerScale: profile.rimIncludesTyre ? 1.0 : 0.18,
          });
        });
      } else {
        // Clean up unused template materials if wheel swap could not complete
        if (rimTemplate) collectObjectMaterials(rimTemplate.object, customDisposables);
        if (tyreTemplate) {
          collectObjectMaterials(tyreTemplate.object, customDisposables);
          if (tyreTemplateOwnsGeometries) {
            collectObjectGeometries(tyreTemplate.object, customDisposables);
          }
        }
      }
    }
  }

  // Contact shadow under the car
  const contactShadow = createContactShadow();
  orientationGroup.add(contactShadow.mesh);
  customDisposables.push(
    contactShadow.mesh.geometry,
    contactShadow.mesh.material as THREE.Material,
    contactShadow.texture
  );

  // Soft radial taillight brake flare sprites (hidden at idle so real GLB taillights shine cleanly!)
  const flareCanvas = document.createElement('canvas');
  flareCanvas.width = 128;
  flareCanvas.height = 128;
  const fctx = flareCanvas.getContext('2d')!;
  const fgrad = fctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  fgrad.addColorStop(0, 'rgba(255, 65, 45, 0.95)');
  fgrad.addColorStop(0.38, 'rgba(255, 24, 18, 0.55)');
  fgrad.addColorStop(1, 'rgba(255, 10, 10, 0)');
  fctx.fillStyle = fgrad;
  fctx.fillRect(0, 0, 128, 128);
  const brakeFlareTex = new THREE.CanvasTexture(flareCanvas);
  brakeFlareTex.colorSpace = THREE.SRGBColorSpace;

  const brakeMat = new THREE.SpriteMaterial({
    map: brakeFlareTex,
    color: new THREE.Color('#ff2a1f'),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const leftBrake = new THREE.Sprite(brakeMat);
  leftBrake.position.set(0.68, 0.72, -2.35);
  leftBrake.scale.set(0.9, 0.45, 1);
  const rightBrake = new THREE.Sprite(brakeMat);
  rightBrake.position.set(-0.68, 0.72, -2.35);
  rightBrake.scale.set(0.9, 0.45, 1);
  orientationGroup.add(leftBrake, rightBrake);

  const brakePointLight = new THREE.PointLight('#ff2211', 0.0, 8);
  brakePointLight.position.set(0, 0.75, -2.65);
  orientationGroup.add(brakePointLight);

  // Forward warm-white headlight road illumination (prominent at sunset & dusk)
  const headlight = new THREE.SpotLight('#fff1d6', 2.4, 58, Math.PI * 0.24, 0.55, 1.4);
  headlight.position.set(0, 0.72, 2.25);
  headlight.target.position.set(0, 0.1, 22);
  orientationGroup.add(headlight, headlight.target);
  customDisposables.push(brakeFlareTex, brakeMat);

  orientationGroup.rotation.y = carSpec.extraYawRad ?? 0;

  const cockpit: CockpitView = resolveDrivingCockpit(carSpec.modelUrl, profile.cockpit);

  return {
    chassisGroup,
    wheels: wheelRigs,
    cockpit,
    setBrakeLights: (braking: boolean) => {
      brakeMat.opacity = braking ? 0.9 : 0.0;
      brakePointLight.intensity = braking ? 3.5 : 0.0;
    },
    setHeadlightsIntensity: (intensity: number) => {
      headlight.intensity = intensity;
    },
    setExtraYaw: (yawRad: number) => {
      orientationGroup.rotation.y = yawRad;
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (let i = 0; i < cockpitHiddenGlassMeshes.length; i++) {
        cockpitHiddenGlassMeshes[i].visible = !inCockpit;
      }
    },
    setSteeringWheelAngle: (steerVisualRad: number) => {
      if (!steeringBone || !baseSteerBoneQuat) return;
      // Rotate smoothly in-plane around verified factory steering shaft (+Z points forward into dash)
      tmpSteerBoneDelta.setFromAxisAngle(STEERING_WHEEL_AXIS_Z, -steerVisualRad * 2.5);
      steeringBone.quaternion.copy(baseSteerBoneQuat).multiply(tmpSteerBoneDelta);
    },
    dispose: () => {
      chassisGroup.removeFromParent();
      disposeObject(rawScene);
      if (interiorSet) disposeInteriorMaterialSet(interiorSet);
      customDisposables.forEach((d) => d.dispose());
    },
  };
}
