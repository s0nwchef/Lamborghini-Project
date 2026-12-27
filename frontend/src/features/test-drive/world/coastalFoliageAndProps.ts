import * as THREE from 'three';
import {
  CoastalTrack,
  HALF_ROAD_WIDTH,
  SHOULDER_WIDTH,
  type CoastalBiome,
} from './coastalTrack';
import {
  createChevronTexture,
  createStoneMasonryPbr,
  createTimberPbr,
  createVillaFacadeTexture,
  mulberry32,
  type PbrTextureSet,
} from './proceduralTextures';
import type { TimeOfDayPreset } from '../types';

export interface CoastalPropsController {
  root: THREE.Group;
  setTimeOfDay: (preset: TimeOfDayPreset) => void;
  update: (elapsed: number) => void;
  dispose: () => void;
}

type Disposable = { dispose: () => void };

/** Always guards fractional exponents against negative bases so NaN is impossible. */
function safePow(base: number, exp: number): number {
  return Math.pow(Math.max(0, base), exp);
}

/** Merges BufferGeometries cleanly (position, normal, optional uv, optional vertex color). */
function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const hasUv = nonIndexed.every((g) => Boolean(g.getAttribute('uv')));
  const hasColor = nonIndexed.every((g) => Boolean(g.getAttribute('color')));

  let totalVerts = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    totalVerts += nonIndexed[i].getAttribute('position').count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const pos = g.getAttribute('position');
    let norm = g.getAttribute('normal');
    if (!norm) {
      g.computeVertexNormals();
      norm = g.getAttribute('normal');
    }

    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    if (uvs) {
      uvs.set(g.getAttribute('uv').array as Float32Array, offset * 2);
    }
    if (colors) {
      colors.set(g.getAttribute('color').array as Float32Array, offset * 3);
    }
    offset += pos.count;
    if (g !== geos[i]) {
      g.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) {
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  return merged;
}

/** Adds vertex-color ambient occlusion + vertical sun-tip gradient to foliage/bark geometry. */
function tintGeometryVertical(
  geo: THREE.BufferGeometry,
  bottomColor: THREE.Color,
  topColor: THREE.Color,
  yMin: number,
  yMax: number,
  jitter = 0.06
) {
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const span = Math.max(yMax - yMin, 0.01);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = THREE.MathUtils.clamp((y - yMin) / span, 0, 1);
    const noise = Math.sin(x * 3.7 + y * 5.1 + z * 2.9) * jitter;
    c.copy(bottomColor).lerp(topColor, THREE.MathUtils.clamp(t + noise, 0, 1));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Checks that a world XZ coordinate is strictly >= `minClearance` meters from every point on `track`. */
function isClearOfTrack(
  track: CoastalTrack,
  x: number,
  z: number,
  minClearance: number
): boolean {
  const near = track.getNearestRoadInfo(x, z);
  return near.distanceSq >= minClearance * minClearance;
}

const TERRAIN_INLAND_OFFSETS = [0, 1.3, 4.4, 11.5, 21.5, 33.5, 48.0, 65.0, 85.0, 110.0];
const TERRAIN_BEACH_RISE = [0.14, 1.6, 2.3, 6.8, 10.2, 17.5, 25.0, 35.0, 44.0, 52.0];
const TERRAIN_CLIFF_RISE = [0.16, 3.3, 4.2, 13.5, 17.0, 30.5, 40.0, 54.0, 65.5, 75.0];
const TERRAIN_FOREST_RISE = [0.15, 2.6, 3.6, 11.2, 16.0, 27.0, 37.5, 50.0, 62.0, 72.5];

/**
 * Exact piecewise-linear match to `coastalTerrain.ts` 10-ring inland cliff elevation profile
 * so every villa, tree, cypress, sakura & shrub sits flush on the real sculpted cliff surface!
 */
function estimateInlandCliffRise(extraOffset: number, biome: CoastalBiome, sampleT: number): number {
  const clamped = THREE.MathUtils.clamp(extraOffset, 0, 110);
  const table =
    biome === 'beach_straight'
      ? TERRAIN_BEACH_RISE
      : biome === 'coastal_forest'
        ? TERRAIN_FOREST_RISE
        : TERRAIN_CLIFF_RISE;

  let baseRise = table[table.length - 1];
  for (let r = 0; r < TERRAIN_INLAND_OFFSETS.length - 1; r++) {
    const x0 = TERRAIN_INLAND_OFFSETS[r];
    const x1 = TERRAIN_INLAND_OFFSETS[r + 1];
    if (clamped <= x1) {
      const u = (clamped - x0) / Math.max(x1 - x0, 0.001);
      baseRise = THREE.MathUtils.lerp(table[r], table[r + 1], u);
      break;
    }
  }
  const macroRidge = clamped <= 4.4 ? 1.0 : 0.86 + Math.sin(sampleT * Math.PI * 10.0) * 0.14;
  return baseRise * macroRidge;
}

const TERRAIN_OCEAN_OFFSETS = [0, 3.0, 8.5, 17.0, 29.0, 44.0, 62.0, 82.0, 102.0];

/** Exact match to `coastalTerrain.ts` sandy beach slope on `beach_straight` (waterline at extra ~12..14m). */
function estimateBeachSandY(roadY: number, extraOffset: number): number {
  const clamped = THREE.MathUtils.clamp(extraOffset, 0, 102);
  let u = 1;
  for (let r = 0; r < TERRAIN_OCEAN_OFFSETS.length - 1; r++) {
    const x0 = TERRAIN_OCEAN_OFFSETS[r];
    const x1 = TERRAIN_OCEAN_OFFSETS[r + 1];
    if (clamped <= x1) {
      const segU = (clamped - x0) / Math.max(x1 - x0, 0.001);
      u = (r + segU) / (TERRAIN_OCEAN_OFFSETS.length - 1);
      break;
    }
  }
  return THREE.MathUtils.lerp(roadY - 0.06, -5.6, safePow(Math.max(0.001, u), 0.92));
}

// ============================================================================
// 1. VEGETATION GEOMETRIES (Palms, Umbrella Pines, Cypresses, Conifers, Grasses, Bushes)
// ============================================================================

/** High-detail arching coastal palm tree (ringed tapered trunk + 14 drooping sunlit fronds). */
function buildDetailedPalmGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  frondGeo: THREE.BufferGeometry;
} {
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.39, 10.8, 8, 10);
  const pos = trunkGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = Math.max(0, pos.getY(i) + 5.4);
    const t = THREE.MathUtils.clamp(y / 10.8, 0, 1);
    const bendX = safePow(t, 1.75) * 1.55;
    const ring = 1 + Math.sin(y * 9.5) * 0.065;
    pos.setXYZ(i, pos.getX(i) * ring + bendX, y, pos.getZ(i) * ring);
  }
  trunkGeo.computeVertexNormals();
  tintGeometryVertical(
    trunkGeo,
    new THREE.Color('#4a3727'),
    new THREE.Color('#80664a'),
    0,
    10.8,
    0.04
  );

  // 14 curved arching fronds arranged in two lush sunlit whorls
  const frondPositions: number[] = [];
  const frondColors: number[] = [];
  const frondIndices: number[] = [];
  const baseGreen = new THREE.Color('#1d4423');
  const midGreen = new THREE.Color('#356d2d');
  const tipGreen = new THREE.Color('#6f9636');
  const tmpCol = new THREE.Color();

  const frondCount = 14;
  let vOffset = 0;
  for (let f = 0; f < frondCount; f++) {
    const layer = f < 7 ? 0 : 1;
    const angle = (f / 7) * Math.PI * 2 + layer * 0.46;
    const length = layer === 0 ? 4.5 + (f % 2) * 0.45 : 3.3 + (f % 3) * 0.3;
    const droop = layer === 0 ? 0.58 : 0.24;
    const rise = layer === 0 ? 1.18 : 1.78;
    const width = layer === 0 ? 0.98 : 0.78;
    const segs = 6;

    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const px = -sa;
    const pz = ca;

    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const r = u * length;
      const archY = 10.65 + Math.sin(u * Math.PI * 0.7) * rise - u * u * 2.55 * droop;
      const halfW = Math.sin(safePow(u, 0.72) * Math.PI) * width * 0.54;
      const cx = 1.55 + ca * r;
      const cz = sa * r;
      const edgeDrop = halfW * 0.34;

      frondPositions.push(
        cx - px * halfW,
        archY - edgeDrop,
        cz - pz * halfW,
        cx,
        archY + 0.06,
        cz,
        cx + px * halfW,
        archY - edgeDrop,
        cz + pz * halfW
      );

      if (u < 0.5) {
        tmpCol.copy(baseGreen).lerp(midGreen, u * 2);
      } else {
        tmpCol.copy(midGreen).lerp(tipGreen, (u - 0.5) * 2);
      }
      for (let k = 0; k < 3; k++) {
        frondColors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }

      if (s < segs) {
        const row = vOffset + s * 3;
        frondIndices.push(
          row, row + 1, row + 3,
          row + 1, row + 4, row + 3,
          row + 1, row + 2, row + 4,
          row + 2, row + 5, row + 4
        );
      }
    }
    vOffset += (segs + 1) * 3;
  }

  const frondGeo = new THREE.BufferGeometry();
  frondGeo.setAttribute('position', new THREE.Float32BufferAttribute(frondPositions, 3));
  frondGeo.setAttribute('color', new THREE.Float32BufferAttribute(frondColors, 3));
  frondGeo.setIndex(frondIndices);
  frondGeo.computeVertexNormals();

  return { trunkGeo, frondGeo };
}

/** Multi-clustered Mediterranean Umbrella Pine / Blooming Sakura Tree. */
function buildMediterraneanTreeGeometries(
  bottomHex: string,
  topHex: string,
  seed: number,
  umbrellaFlatness = 1.0
): { trunkGeo: THREE.BufferGeometry; canopyGeo: THREE.BufferGeometry } {
  const rng = mulberry32(seed);
  const trunkParts: THREE.BufferGeometry[] = [];

  const mainTrunk = new THREE.CylinderGeometry(0.22, 0.44, 5.8, 7, 4);
  mainTrunk.translate(0, 2.9, 0);
  trunkParts.push(mainTrunk);

  const limb1 = new THREE.CylinderGeometry(0.11, 0.21, 3.0, 6);
  limb1.rotateZ(0.56);
  limb1.translate(-0.92, 5.5, 0.28);
  trunkParts.push(limb1);

  const limb2 = new THREE.CylinderGeometry(0.11, 0.2, 2.8, 6);
  limb2.rotateZ(-0.52);
  limb2.rotateX(0.32);
  limb2.translate(0.84, 5.4, -0.35);
  trunkParts.push(limb2);

  const trunkGeo = mergeGeometriesSimple(trunkParts);
  trunkParts.forEach((g) => g.dispose());
  tintGeometryVertical(trunkGeo, new THREE.Color('#3b2c22'), new THREE.Color('#634d3c'), 0, 6.6, 0.03);

  const puffSpecs: Array<[number, number, number, number, number, number]> = [
    [0, 7.2, 0, 2.85, 1.38 * umbrellaFlatness, 2.75],
    [-1.95, 6.5, 0.78, 2.15, 1.18 * umbrellaFlatness, 2.05],
    [1.88, 6.6, -0.72, 2.2, 1.22 * umbrellaFlatness, 2.1],
    [0.38, 6.4, 1.85, 1.95, 1.12 * umbrellaFlatness, 1.95],
    [-0.55, 6.3, -1.8, 1.98, 1.12 * umbrellaFlatness, 1.9],
    [0.12, 8.05, 0.15, 2.05, 1.05 * umbrellaFlatness, 1.95],
    [-1.2, 7.35, -0.88, 1.65, 0.98 * umbrellaFlatness, 1.65],
  ];

  const canopyParts: THREE.BufferGeometry[] = [];
  for (const [px, py, pz, sx, sy, sz] of puffSpecs) {
    const puff = new THREE.IcosahedronGeometry(1, 2);
    const p = puff.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const bump = 0.84 + Math.sin(vx * 4.2 + seed) * Math.cos(vz * 4.5) * 0.16 + (rng() - 0.5) * 0.04;
      p.setXYZ(i, vx * sx * bump + px, vy * sy * bump + py, vz * sz * bump + pz);
    }
    puff.computeVertexNormals();
    canopyParts.push(puff);
  }

  const canopyGeo = mergeGeometriesSimple(canopyParts);
  canopyParts.forEach((g) => g.dispose());
  tintGeometryVertical(
    canopyGeo,
    new THREE.Color(bottomHex),
    new THREE.Color(topHex),
    5.1,
    9.1,
    0.08
  );

  return { trunkGeo, canopyGeo };
}

/** Slender dark-green Italian Cypress tree (`amalfi_cliffs` signature vertical accent). */
function buildItalianCypressGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
} {
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 2.6, 6);
  trunkGeo.translate(0, 1.3, 0);
  tintGeometryVertical(trunkGeo, new THREE.Color('#3b2c22'), new THREE.Color('#584434'), 0, 2.6, 0.03);

  const foliageGeo = new THREE.CylinderGeometry(0.12, 1.08, 10.6, 9, 10);
  const pos = foliageGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i) + 5.3; // 0 .. 10.6
    const vz = pos.getZ(i);
    const u = THREE.MathUtils.clamp(vy / 10.6, 0, 1);
    const ang = Math.atan2(vz, vx);
    // Flame-shaped Italian cypress silhouette (full near lower-mid, tapering gracefully to fine spire)
    const flame = Math.sin(safePow(u, 0.65) * Math.PI) * 1.15 + (1 - u) * 0.22;
    const tuft = 0.88 + Math.sin(ang * 5 + vy * 2.2) * 0.12;
    const rad = Math.max(0.06, flame * tuft);
    pos.setXYZ(i, vx * rad, vy + 1.6, vz * rad);
  }
  foliageGeo.computeVertexNormals();
  tintGeometryVertical(
    foliageGeo,
    new THREE.Color('#142a18'),
    new THREE.Color('#32582c'),
    1.6,
    12.2,
    0.07
  );

  return { trunkGeo, foliageGeo };
}

/** Multi-tier Alpine / Japanese Coastal Forest Pine Conifer (`coastal_forest` signature tree). */
function buildCoastalConiferGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
} {
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.38, 6.2, 7);
  trunkGeo.translate(0, 3.1, 0);
  tintGeometryVertical(trunkGeo, new THREE.Color('#38281e'), new THREE.Color('#5a4232'), 0, 6.2, 0.03);

  const tiers: Array<[number, number, number]> = [
    [3.8, 3.05, 3.4],
    [6.1, 2.45, 3.1],
    [8.2, 1.85, 2.8],
    [10.1, 1.22, 2.4],
  ];
  const parts: THREE.BufferGeometry[] = [];
  tiers.forEach(([yBase, rad, h], idx) => {
    const cone = new THREE.ConeGeometry(rad, h, 9, 3);
    const p = cone.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const ang = Math.atan2(vz, vx);
      const bough = 0.85 + Math.sin(ang * 5 + idx * 1.7) * 0.16;
      const droop = vy < 0 ? -0.22 * bough : 0;
      p.setXYZ(i, vx * bough, vy + yBase + droop, vz * bough);
    }
    cone.computeVertexNormals();
    parts.push(cone);
  });

  const foliageGeo = mergeGeometriesSimple(parts);
  parts.forEach((g) => g.dispose());
  tintGeometryVertical(
    foliageGeo,
    new THREE.Color('#132c1b'),
    new THREE.Color('#3b6734'),
    2.2,
    11.4,
    0.07
  );

  return { trunkGeo, foliageGeo };
}

/** Dense organic coastal cliffside bush / shrub cluster. */
function buildCoastalBushGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const lobes: Array<[number, number, number, number, number, number]> = [
    [0, 0.72, 0, 1.35, 0.92, 1.25],
    [-0.95, 0.55, 0.45, 0.95, 0.72, 0.9],
    [0.95, 0.58, -0.35, 1.0, 0.76, 0.95],
    [0.15, 0.5, 0.85, 0.85, 0.65, 0.82],
  ];
  for (const [x, y, z, sx, sy, sz] of lobes) {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const n = 0.86 + Math.sin(vx * 5 + vy * 4 + vz * 5) * 0.14;
      p.setXYZ(i, vx * sx * n + x, Math.max(-0.1, vy * sy * n + y), vz * sz * n + z);
    }
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometriesSimple(parts);
  parts.forEach((g) => g.dispose());
  tintGeometryVertical(
    merged,
    new THREE.Color('#1f3b1e'),
    new THREE.Color('#5a7e34'),
    0,
    1.65,
    0.09
  );
  return merged;
}

/** Multi-blade golden coastal dune grass tuft for `beach_straight` sandy shoulders. */
function buildCoastalGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const baseCol = new THREE.Color('#5d6e35');
  const tipCol = new THREE.Color('#d8be75');
  const tmp = new THREE.Color();

  const blades = 11;
  let vOff = 0;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (b % 3) * 0.25;
    const h = 0.95 + (b % 4) * 0.24;
    const lean = 0.42 + (b % 3) * 0.18;
    const w = 0.085;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const px = -sa;
    const pz = ca;
    const r0 = 0.14 + (b % 2) * 0.12;

    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const bw = w * (1 - u * 0.92);
      const dist = r0 + safePow(u, 1.55) * lean;
      const y = u * h - safePow(u, 2.4) * 0.16;
      const cx = ca * dist;
      const cz = sa * dist;

      positions.push(
        cx - px * bw, y, cz - pz * bw,
        cx + px * bw, y, cz + pz * bw
      );
      tmp.copy(baseCol).lerp(tipCol, u);
      colors.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);

      if (s < segs) {
        const row = vOff + s * 2;
        indices.push(row, row + 1, row + 2, row + 1, row + 3, row + 2);
      }
    }
    vOff += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ============================================================================
// 2. STRATIFIED SEA STACKS & NATURAL SEA ARCH MONOLITHS
// ============================================================================

/** High-subdivision eroded stratified Sea Stack monolith (wet dark base -> ochre cliff -> mossy crown). */
function buildErodedSeaStackGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const ang = Math.atan2(vz, vx);

    const ribs = Math.sin(ang * 5 + seed) * 0.14 + Math.cos(ang * 9 - vy * 2.5 + seed) * 0.08;
    const strata = Math.sin(vy * 9.0 + ribs * 4.0) * 0.075;
    const broad = Math.sin(vx * 2.4 + vz * 2.1 + seed) * 0.14;

    const taper = vy > 0 ? 1.0 - safePow(vy, 1.65) * 0.48 : 1.08;
    const rScale = Math.max(0.42, taper + ribs + strata + broad);
    const yVal = vy > 0 ? vy * (1.28 + broad * 0.4) : vy * 0.65;

    pos.setXYZ(i, vx * rScale, yVal, vz * rScale);
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);
  const colors = new Float32Array(pos.count * 3);
  const rockCol = new THREE.Color('#d2b798');
  const darkBaseCol = new THREE.Color('#5a4e45');
  const mossTopCol = new THREE.Color('#4c6b37');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    uvs[i * 2] = (Math.atan2(z, x) / (Math.PI * 2)) * 3.0 + 0.5;
    uvs[i * 2 + 1] = y * 2.0 + 0.5;

    const heightBlend = THREE.MathUtils.clamp((y + 0.45) / 1.4, 0, 1);
    tmp.copy(darkBaseCol).lerp(rockCol, heightBlend);
    if (ny > 0.56 && y > 0.35) {
      const grassAmt = THREE.MathUtils.smoothstep(ny, 0.56, 0.85);
      tmp.lerp(mossTopCol, grassAmt * 0.78);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Monumental Natural Coastal Sea Arch Monolith carved by ocean waves. */
function buildNaturalSeaArchGeometry(seed: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const segs = 22;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs; // 0 left leg base .. 0.5 crown .. 1 right leg base
    const ang = u * Math.PI;
    const x = -Math.cos(ang) * 28;
    const y = Math.sin(ang) * 38 - 8;
    const z = Math.sin(ang * 2.0 + seed) * 2.4;
    pts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, 36, 9.5, 14, false);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    // Thicker weathered buttress bases, sculpted narrower crown + stratified erosion ledges
    const baseThick = vy < 8 ? 1 + THREE.MathUtils.clamp((8 - vy) / 16, 0, 1) * 0.52 : 1.0;
    const strata = Math.sin(vy * 0.42 + vx * 0.08 + seed) * 1.45;
    const crag = Math.cos(vx * 0.16 - vz * 0.24 + seed) * 1.35;
    pos.setXYZ(i, vx + crag * 0.45, vy + strata * 0.32, vz * baseThick + crag);
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const uvs = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const darkWet = new THREE.Color('#4d443c');
  const sandstone = new THREE.Color('#cfb290');
  const mossTop = new THREE.Color('#496a35');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const ny = norm.getY(i);
    uvs.setXY(i, x * 0.055, y * 0.065);

    const hBlend = THREE.MathUtils.clamp((y + 2) / 14, 0, 1);
    tmp.copy(darkWet).lerp(sandstone, hBlend);
    if (ny > 0.58 && y > 18) {
      tmp.lerp(mossTop, THREE.MathUtils.smoothstep(ny, 0.58, 0.88) * 0.82);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// ============================================================================
// 3. BEACHFRONT PROPS (Watchtowers & Resort Beach Umbrellas)
// ============================================================================

/** Builds a detailed timber coastal beach lifeguard watchtower on stilts. */
function createBeachWatchtower(
  timberMat: THREE.Material,
  paintMat: THREE.Material,
  roofMat: THREE.Material,
  glassMat: THREE.Material,
  disposables: Disposable[]
): THREE.Group {
  const tower = new THREE.Group();

  const timberParts: THREE.BufferGeometry[] = [];
  // 4 slanted wooden support stilts + X cross-bracing
  for (const sx of [-1.45, 1.45]) {
    for (const sz of [-1.45, 1.45]) {
      const leg = new THREE.CylinderGeometry(0.11, 0.14, 4.4, 6);
      leg.translate(sx, 1.6, sz);
      timberParts.push(leg);
    }
  }
  // Wooden viewing wrap-around deck + beach access stair ramp
  const deck = new THREE.BoxGeometry(4.4, 0.22, 4.4);
  deck.translate(0, 3.6, 0);
  timberParts.push(deck);

  const ramp = new THREE.BoxGeometry(1.5, 0.18, 5.4);
  ramp.rotateX(-0.62);
  ramp.translate(0, 1.85, 4.1);
  timberParts.push(ramp);

  // Deck railing posts & top rails
  for (const side of [-2.1, 2.1]) {
    const rX = new THREE.BoxGeometry(4.3, 0.1, 0.1);
    rX.translate(0, 4.55, side);
    timberParts.push(rX);
    const rZ = new THREE.BoxGeometry(0.1, 0.1, 4.3);
    rZ.translate(side, 4.55, 0);
    timberParts.push(rZ);
  }
  const mergedTimber = mergeGeometriesSimple(timberParts);
  timberParts.forEach((g) => g.dispose());
  disposables.push(mergedTimber);
  tower.add(new THREE.Mesh(mergedTimber, timberMat));

  // Painted white lookout cabin walls + tinted panoramic ocean lookout windows
  const cabinGeo = new THREE.BoxGeometry(2.7, 2.35, 2.7);
  cabinGeo.translate(0, 4.88, 0);
  const windowBand = new THREE.BoxGeometry(2.78, 0.92, 2.78);
  windowBand.translate(0, 5.25, 0);
  const roofGeo = new THREE.ConeGeometry(2.85, 1.25, 4);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.translate(0, 6.65, 0);
  disposables.push(cabinGeo, windowBand, roofGeo);

  tower.add(
    new THREE.Mesh(cabinGeo, paintMat),
    new THREE.Mesh(windowBand, glassMat),
    new THREE.Mesh(roofGeo, roofMat)
  );
  return tower;
}

// ============================================================================
// 4. CLASSIC 3-SAIL TALL SHIPS & LUXURY MOTOR YACHTS (Wave-Driven!)
// ============================================================================

/** Builds a detailed classic 3-sail Tall Ship Sailboat with billowing canvas sails & V-wake. */
function createTallShipSailboat(disposables: Disposable[]): THREE.Group {
  const ship = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({ color: '#2b1e17', roughness: 0.72, metalness: 0.08 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#e6d8be', roughness: 0.65 });
  const deckMat = new THREE.MeshStandardMaterial({ color: '#8f623d', roughness: 0.78 });
  const sailMat = new THREE.MeshStandardMaterial({
    color: '#f8efe0',
    roughness: 0.84,
    side: THREE.DoubleSide,
  });
  const cabinLightMat = new THREE.MeshStandardMaterial({
    color: '#ffe5b0',
    emissive: new THREE.Color('#ffaa44'),
    emissiveIntensity: 1.8,
  });
  const wakeMat = new THREE.MeshBasicMaterial({
    color: '#e8f7ff',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Sculpted tapered wooden hull with raised sheer line
  const hullGeo = new THREE.BoxGeometry(4.8, 2.7, 19.0, 4, 2, 10);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i);
    const y = hp.getY(i);
    const z = hp.getZ(i);
    const zn = z / 9.5;
    const bowTaper = zn > 0 ? Math.max(0.05, 1 - safePow(zn, 1.55)) : Math.max(0.55, 1 - safePow(-zn, 2.2) * 0.45);
    const keelTaper = y < 0 ? 0.65 : 1.05;
    const sheer = zn * zn * 0.9;
    hp.setXYZ(i, x * bowTaper * keelTaper, y + sheer + 0.92, z);
  }
  hullGeo.computeVertexNormals();
  ship.add(new THREE.Mesh(hullGeo, hullMat));

  // Decorative cream hull gunwale belt
  const beltGeo = new THREE.BoxGeometry(4.65, 0.28, 12.2);
  beltGeo.translate(0, 2.05, -0.8);
  ship.add(new THREE.Mesh(beltGeo, trimMat));

  // Stern captain's cabin with glowing lantern gallery
  const cabinGeo = new THREE.BoxGeometry(3.6, 1.65, 4.8);
  cabinGeo.translate(0, 2.8, -5.5);
  ship.add(new THREE.Mesh(cabinGeo, deckMat));

  const windowStripGeo = new THREE.BoxGeometry(3.75, 0.48, 2.8);
  windowStripGeo.translate(0, 2.95, -5.5);
  ship.add(new THREE.Mesh(windowStripGeo, cabinLightMat));

  // Bowsprit, twin tapered masts & horizontal yardarms
  const sparParts: THREE.BufferGeometry[] = [];
  const bowsprit = new THREE.CylinderGeometry(0.1, 0.19, 8.0, 6);
  bowsprit.rotateX(Math.PI * 0.42);
  bowsprit.translate(0, 3.4, 12.0);
  sparParts.push(bowsprit);

  const mast1 = new THREE.CylinderGeometry(0.13, 0.25, 19.8, 7);
  mast1.translate(0, 11.8, 2.4);
  sparParts.push(mast1);

  const mast2 = new THREE.CylinderGeometry(0.11, 0.21, 16.0, 7);
  mast2.translate(0, 10.0, -4.2);
  sparParts.push(mast2);

  const yard1 = new THREE.CylinderGeometry(0.08, 0.08, 7.6, 6);
  yard1.rotateZ(Math.PI / 2);
  yard1.translate(0, 13.4, 2.4);
  sparParts.push(yard1);

  const mergedSpars = mergeGeometriesSimple(sparParts);
  sparParts.forEach((g) => g.dispose());
  ship.add(new THREE.Mesh(mergedSpars, deckMat));

  // Billowing wind-curved canvas sails (jib + main + mizzen)
  const makeBillowingSail = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    belly: number
  ) => {
    const segs = 6;
    const verts: number[] = [];
    const idx: number[] = [];
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const v2 = new THREE.Vector3(...p2);

    for (let r = 0; r <= segs; r++) {
      const a = r / segs;
      for (let c = 0; c <= segs - r; c++) {
        const b = c / segs;
        const w = 1 - a - b;
        const pt = new THREE.Vector3()
          .addScaledVector(v0, w)
          .addScaledVector(v1, a)
          .addScaledVector(v2, b);
        const curve = Math.sin(a * Math.PI) * Math.sin(b * Math.PI) * 3.2;
        pt.x += belly * curve;
        verts.push(pt.x, pt.y, pt.z);
      }
    }

    let rowStart = 0;
    for (let r = 0; r < segs; r++) {
      const rowLen = segs - r + 1;
      const nextRowStart = rowStart + rowLen;
      for (let c = 0; c < rowLen - 1; c++) {
        idx.push(rowStart + c, rowStart + c + 1, nextRowStart + c);
        if (c < rowLen - 2) {
          idx.push(rowStart + c + 1, nextRowStart + c + 1, nextRowStart + c);
        }
      }
      rowStart = nextRowStart;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    disposables.push(g);
    return new THREE.Mesh(g, sailMat);
  };

  ship.add(makeBillowingSail([0, 3.7, 14.5], [0, 19.8, 2.6], [0, 3.7, 3.0], 1.15));
  ship.add(makeBillowingSail([0, 3.9, 2.2], [0, 20.6, 2.2], [0, 3.9, -3.8], 1.4));
  ship.add(makeBillowingSail([0, 4.1, -4.3], [0, 16.8, -4.3], [0, 4.1, -9.6], 1.0));

  // Sleek translucent V-shaped sea foam wake behind stern
  const wakeGeo = new THREE.BufferGeometry();
  wakeGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -1.9, 0.14, -9.5,
        1.9, 0.14, -9.5,
        -8.5, 0.14, -38.0,
        8.5, 0.14, -38.0,
      ],
      3
    )
  );
  wakeGeo.setIndex([0, 2, 1, 1, 2, 3]);
  ship.add(new THREE.Mesh(wakeGeo, wakeMat));

  disposables.push(
    hullMat,
    trimMat,
    deckMat,
    sailMat,
    cabinLightMat,
    wakeMat,
    hullGeo,
    beltGeo,
    cabinGeo,
    windowStripGeo,
    mergedSpars,
    wakeGeo
  );
  return ship;
}

/** Builds a sleek pearl-white Luxury Motor Yacht with flybridge & translucent V-foam wake. */
function createLuxuryYacht(disposables: Disposable[]): THREE.Group {
  const yacht = new THREE.Group();
  const whiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.26, metalness: 0.16 });
  const teakMat = new THREE.MeshStandardMaterial({ color: '#9c7349', roughness: 0.78 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#102133', roughness: 0.1, metalness: 0.88 });
  const cabinGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffebbc',
    emissive: new THREE.Color('#ffba59'),
    emissiveIntensity: 1.4,
  });
  const wakeMat = new THREE.MeshBasicMaterial({
    color: '#e8f7ff',
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const hullGeo = new THREE.BoxGeometry(3.8, 1.6, 14.4, 2, 1, 6);
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const z = hp.getZ(i);
    const zn = z / 7.2;
    if (zn > 0.14) {
      hp.setX(i, hp.getX(i) * Math.max(0.06, 1 - safePow((zn - 0.14) / 0.86, 1.45)));
    }
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, whiteMat);
  hull.position.y = 0.72;
  yacht.add(hull);

  // Teak swim aft deck
  const teakGeo = new THREE.BoxGeometry(3.4, 0.15, 3.2);
  teakGeo.translate(0, 1.45, -5.4);
  yacht.add(new THREE.Mesh(teakGeo, teakMat));

  // Main salon + upper flybridge deck + swept radar arch
  const cabinGeo = new THREE.BoxGeometry(2.9, 1.35, 6.4);
  cabinGeo.translate(0, 2.05, -0.6);
  const flyGeo = new THREE.BoxGeometry(2.2, 0.65, 3.8);
  flyGeo.translate(0, 3.0, -1.2);
  const archGeo = new THREE.TorusGeometry(1.15, 0.12, 6, 14, Math.PI);
  archGeo.translate(0, 3.25, -1.8);
  const mergedSuper = mergeGeometriesSimple([cabinGeo, flyGeo, archGeo]);
  cabinGeo.dispose();
  flyGeo.dispose();
  archGeo.dispose();
  yacht.add(new THREE.Mesh(mergedSuper, whiteMat));

  const glassGeo = new THREE.BoxGeometry(3.04, 0.56, 5.1);
  glassGeo.translate(0, 2.15, -0.25);
  yacht.add(new THREE.Mesh(glassGeo, glassMat));

  const cockpitGlowGeo = new THREE.BoxGeometry(2.4, 0.32, 1.4);
  cockpitGlowGeo.translate(0, 1.95, -4.1);
  yacht.add(new THREE.Mesh(cockpitGlowGeo, cabinGlowMat));

  // V-shaped white foam wake behind stern
  const wakeGeo = new THREE.BufferGeometry();
  wakeGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -1.5, 0.16, -7.2,
        1.5, 0.16, -7.2,
        -7.4, 0.16, -38.0,
        7.4, 0.16, -38.0,
      ],
      3
    )
  );
  wakeGeo.setIndex([0, 2, 1, 1, 2, 3]);
  yacht.add(new THREE.Mesh(wakeGeo, wakeMat));

  disposables.push(
    whiteMat,
    teakMat,
    glassMat,
    cabinGlowMat,
    wakeMat,
    hullGeo,
    teakGeo,
    mergedSuper,
    glassGeo,
    cockpitGlowGeo,
    wakeGeo
  );
  return yacht;
}

// ============================================================================
// 5. ARTICULATED COASTAL SEAGULL RIG (per `animate-procedural-birds`)
// ============================================================================

interface ArticulatedGull {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  tailPivot: THREE.Group;
  leftInnerWing: THREE.Group;
  leftOuterWing: THREE.Group;
  rightInnerWing: THREE.Group;
  rightOuterWing: THREE.Group;
  center: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  speed: number;
  phase: number;
  flapSpeed: number;
  baseY: number;
}

/** Shared high-craft geometry kit for articulated two-segment coastal herring gulls. */
function buildArticulatedGullKit(disposables: Disposable[]) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  // 1. Sculpted streamlined gull body (pearl-white breast, silver-grey mantle back)
  const bodyGeo = new THREE.SphereGeometry(0.24, 12, 9);
  bodyGeo.scale(0.86, 0.72, 2.25);
  const bp = bodyGeo.attributes.position;
  const bCols = new Float32Array(bp.count * 3);
  const whiteCol = new THREE.Color('#f7f8fb');
  const mantleCol = new THREE.Color('#b6c2cf');
  const tmp = new THREE.Color();
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    const z = bp.getZ(i);
    // Streamlined taper toward tail & chest curve
    const t = THREE.MathUtils.clamp((y + 0.04) / 0.22, 0, 1);
    const isBack = z < 0.22 ? t : t * 0.25;
    tmp.copy(whiteCol).lerp(mantleCol, isBack * 0.78);
    bCols[i * 3] = tmp.r;
    bCols[i * 3 + 1] = tmp.g;
    bCols[i * 3 + 2] = tmp.b;
  }
  bodyGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));

  // 2. Sculpted Head + Eye Sockets + Yellow Beak with Red Gonys Tip Spot
  const headParts: THREE.BufferGeometry[] = [];
  const headSphere = new THREE.SphereGeometry(0.14, 10, 8);
  headSphere.scale(0.88, 0.92, 1.15);
  tintGeometryVertical(headSphere, new THREE.Color('#f2f4f8'), new THREE.Color('#ffffff'), -0.15, 0.15, 0.01);
  headParts.push(headSphere);

  const beakGeo = new THREE.ConeGeometry(0.052, 0.28, 6);
  beakGeo.rotateX(Math.PI / 2);
  beakGeo.translate(0, -0.02, 0.24);
  tintGeometryVertical(beakGeo, new THREE.Color('#e6452e'), new THREE.Color('#f2bf2c'), -0.08, 0.06, 0.01);
  headParts.push(beakGeo);

  for (const side of [-0.095, 0.095]) {
    const eye = new THREE.SphereGeometry(0.026, 6, 5);
    eye.translate(side, 0.03, 0.075);
    tintGeometryVertical(eye, new THREE.Color('#12161c'), new THREE.Color('#1a2029'), -0.03, 0.03, 0);
    headParts.push(eye);
  }
  const headGeo = mergeGeometriesSimple(headParts);
  headParts.forEach((g) => g.dispose());

  // 3. Articulated Fan Tail (spreads gracefully during soaring & turns)
  const tailVerts = new Float32Array([
    0.0, 0.0, 0.0,
    -0.28, 0.01, -0.44,
    -0.12, 0.02, -0.52,
    0.0, 0.025, -0.54,
    0.12, 0.02, -0.52,
    0.28, 0.01, -0.44,
  ]);
  const tailCols = new Float32Array([
    0.96, 0.97, 0.99,
    0.93, 0.94, 0.97,
    0.95, 0.96, 0.98,
    0.95, 0.96, 0.98,
    0.95, 0.96, 0.98,
    0.93, 0.94, 0.97,
  ]);
  const tailGeo = new THREE.BufferGeometry();
  tailGeo.setAttribute('position', new THREE.BufferAttribute(tailVerts, 3));
  tailGeo.setAttribute('color', new THREE.BufferAttribute(tailCols, 3));
  tailGeo.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
  tailGeo.computeVertexNormals();

  // 4. Inner Covert Wing Segment (shoulder x=0 -> wrist x=0.72, cambered gull airfoil!)
  const innerVerts = new Float32Array([
    // Leading edge (shoulder -> mid -> wrist)
    0.0, 0.02, 0.24,
    0.36, 0.06, 0.21,
    0.72, 0.04, 0.14,
    // Cambered spine
    0.0, 0.05, 0.02,
    0.36, 0.09, -0.02,
    0.72, 0.06, -0.08,
    // Trailing covert edge
    0.0, 0.0, -0.26,
    0.36, 0.02, -0.25,
    0.72, 0.01, -0.22,
  ]);
  const innerCols = new Float32Array([
    0.74, 0.79, 0.85,
    0.71, 0.77, 0.84,
    0.68, 0.74, 0.82,
    0.76, 0.81, 0.87,
    0.74, 0.79, 0.85,
    0.70, 0.76, 0.83,
    0.96, 0.97, 0.99,
    0.96, 0.97, 0.99,
    0.95, 0.96, 0.98,
  ]);
  const innerWingGeo = new THREE.BufferGeometry();
  innerWingGeo.setAttribute('position', new THREE.BufferAttribute(innerVerts, 3));
  innerWingGeo.setAttribute('color', new THREE.BufferAttribute(innerCols, 3));
  innerWingGeo.setIndex([
    0, 1, 3, 1, 4, 3,
    1, 2, 4, 2, 5, 4,
    3, 4, 6, 4, 7, 6,
    4, 5, 7, 5, 8, 7,
  ]);
  innerWingGeo.computeVertexNormals();

  // 5. Outer Primary Wing Segment (wrist x=0 -> tapered dark-tipped primary wingtip x=0.92!)
  const outerVerts = new Float32Array([
    // Leading edge sweeping gracefully aft
    0.0, 0.04, 0.14,
    0.48, 0.03, -0.02,
    0.92, 0.01, -0.26,
    // Mid feather tract
    0.0, 0.06, -0.08,
    0.46, 0.03, -0.18,
    0.86, 0.01, -0.34,
    // Trailing primary edge
    0.0, 0.01, -0.22,
    0.42, 0.0, -0.30,
    0.76, 0.0, -0.39,
  ]);
  const outerCols = new Float32Array([
    // Pale grey near wrist -> iconic black herring-gull primary tips!
    0.69, 0.75, 0.82,
    0.34, 0.38, 0.44,
    0.11, 0.13, 0.16,
    0.72, 0.77, 0.84,
    0.26, 0.29, 0.35,
    0.10, 0.12, 0.15,
    0.92, 0.94, 0.97,
    0.22, 0.25, 0.30,
    0.14, 0.16, 0.20,
  ]);
  const outerWingGeo = new THREE.BufferGeometry();
  outerWingGeo.setAttribute('position', new THREE.BufferAttribute(outerVerts, 3));
  outerWingGeo.setAttribute('color', new THREE.BufferAttribute(outerCols, 3));
  outerWingGeo.setIndex([
    0, 1, 3, 1, 4, 3,
    1, 2, 4, 2, 5, 4,
    3, 4, 6, 4, 7, 6,
    4, 5, 7, 5, 8, 7,
  ]);
  outerWingGeo.computeVertexNormals();

  disposables.push(mat, bodyGeo, headGeo, tailGeo, innerWingGeo, outerWingGeo);
  return { mat, bodyGeo, headGeo, tailGeo, innerWingGeo, outerWingGeo };
}

interface AnimatedVessel {
  group: THREE.Group;
  basePos: THREE.Vector3;
  heading: number;
  sinH: number;
  cosH: number;
  driftAmp: number;
  driftRate: number;
  halfLen: number;
  halfBeam: number;
  phase: number;
}

// ============================================================================
// MAIN EXPORT: CREATE BIOME-MATCHED FOLIAGE, PROPS, SHIPS & ARTICULATED BIRDS
// ============================================================================

export function createCoastalFoliageAndProps(
  track: CoastalTrack,
  cliffPbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset,
  getWaveHeightAt?: (x: number, z: number, elapsed: number) => number
): CoastalPropsController {
  const root = new THREE.Group();
  root.name = 'CoastalRichProps';
  const disposables: Disposable[] = [];
  const rng = mulberry32(2027);
  const dummy = new THREE.Object3D();
  const sampleCount = track.samples.length;

  // Shared PBR sets for stone villa plinths & beach watchtower timber
  const stonePbr = createStoneMasonryPbr();
  const timberPbr = createTimberPbr();
  disposables.push(stonePbr, timberPbr);

  // Adaptive step so prop spacing stays consistent whether track has 720 or 1400+ samples
  const stepScale = Math.max(1, Math.round(sampleCount / 720));

  // --------------------------------------------------------------------------
  // 1. HIGH-SUBDIVISION STRATIFIED SEA STACKS & NATURAL SEA ARCH MONOLITHS
  // --------------------------------------------------------------------------
  const rockGeo = buildErodedSeaStackGeometry(314);
  const rockMat = new THREE.MeshStandardMaterial({
    map: cliffPbr.map,
    normalMap: cliffPbr.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.03,
  });

  const rockMats: THREE.Matrix4[] = [];
  for (let i = 0; i < sampleCount; i += 10 * stepScale) {
    const s = track.samples[i];
    // Dramatic offshore sea stacks rising from turquoise water (strictly > 105m from ANY track point!)
    if (rng() < 0.64) {
      const seaDist = 115 + rng() * 290;
      const rx = s.position.x - s.right.x * seaDist;
      const rz = s.position.z - s.right.z * seaDist;
      if (isClearOfTrack(track, rx, rz, 105)) {
        const sx = 15 + rng() * 38;
        const sy = 18 + rng() * 48;
        const sz = 15 + rng() * 36;
        dummy.position.set(rx, sy * 0.22 - 5, rz);
        dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        rockMats.push(dummy.matrix.clone());
      }
    }
    // Rocky shoreline boulders jutting out of the surf below cliffs (skip `ocean_bridge`!)
    if (s.biome !== 'ocean_bridge' && rng() < 0.54) {
      const coveDist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 24 + rng() * 26;
      const bx = s.position.x - s.right.x * coveDist;
      const bz = s.position.z - s.right.z * coveDist;
      if (isClearOfTrack(track, bx, bz, 30)) {
        const sc = 4 + rng() * 9.5;
        dummy.position.set(bx, -0.6 + rng() * 1.4, bz);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(sc * 1.35, sc * 0.82, sc);
        dummy.updateMatrix();
        rockMats.push(dummy.matrix.clone());
      }
    }
  }
  if (rockMats.length > 0) {
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockMats.length);
    rockMats.forEach((m, idx) => rockInst.setMatrixAt(idx, m));
    root.add(rockInst);
  }
  disposables.push(rockGeo, rockMat);

  // Monumental Natural Coastal Sea Arch Monoliths (4 scenic arches rising from the sea!)
  const archGeo = buildNaturalSeaArchGeometry(619);
  disposables.push(archGeo);
  const archSampleFracs = [0.22, 0.44, 0.66, 0.84];
  const archMats: THREE.Matrix4[] = [];
  for (let a = 0; a < archSampleFracs.length; a++) {
    const s = track.samples[Math.floor(sampleCount * archSampleFracs[a]) % sampleCount];
    const dist = 165 + (a % 2) * 75;
    const ax = s.position.x - s.right.x * dist;
    const az = s.position.z - s.right.z * dist;
    if (isClearOfTrack(track, ax, az, 125)) {
      const sc = 1.05 + (a % 2) * 0.28;
      dummy.position.set(ax, 0, az);
      dummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z) + 0.35, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      archMats.push(dummy.matrix.clone());
    }
  }
  if (archMats.length > 0) {
    const archInst = new THREE.InstancedMesh(archGeo, rockMat, archMats.length);
    archMats.forEach((m, idx) => archInst.setMatrixAt(idx, m));
    root.add(archInst);
  }

  // --------------------------------------------------------------------------
  // 2. BIOME-MATCHED GPU-INSTANCED VEGETATION
  // --------------------------------------------------------------------------
  const vertexBarkMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const vertexFoliageMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  disposables.push(vertexBarkMat, vertexFoliageMat);

  const { trunkGeo: palmTrunkGeo, frondGeo: palmFrondGeo } = buildDetailedPalmGeometries();
  const umbrellaPineGeos = buildMediterraneanTreeGeometries('#18361c', '#4e7d34', 101, 0.88);
  const sakuraGeos = buildMediterraneanTreeGeometries('#c8688c', '#ffe0ec', 202, 1.05);
  const bougainvilleaGeos = buildMediterraneanTreeGeometries('#8e1f56', '#e64d92', 303, 0.96);
  const cypressGeos = buildItalianCypressGeometries();
  const coniferGeos = buildCoastalConiferGeometries();
  const bushGeo = buildCoastalBushGeometry();
  const grassGeo = buildCoastalGrassTuftGeometry();
  disposables.push(
    palmTrunkGeo,
    palmFrondGeo,
    umbrellaPineGeos.trunkGeo,
    umbrellaPineGeos.canopyGeo,
    sakuraGeos.trunkGeo,
    sakuraGeos.canopyGeo,
    bougainvilleaGeos.trunkGeo,
    bougainvilleaGeos.canopyGeo,
    cypressGeos.trunkGeo,
    cypressGeos.foliageGeo,
    coniferGeos.trunkGeo,
    coniferGeos.foliageGeo,
    bushGeo,
    grassGeo
  );

  const palmMatrices: THREE.Matrix4[] = [];
  const umbrellaPineMatrices: THREE.Matrix4[] = [];
  const cypressMatrices: THREE.Matrix4[] = [];
  const coniferMatrices: THREE.Matrix4[] = [];
  const sakuraMatrices: THREE.Matrix4[] = [];
  const bougMatrices: THREE.Matrix4[] = [];
  const bushMatrices: THREE.Matrix4[] = [];
  const grassMatrices: THREE.Matrix4[] = [];

  for (let i = 0; i < sampleCount; i += 2 * stepScale) {
    const s = track.samples[i];
    const biome = s.biome;

    // Skip all roadside vegetation on open-water `ocean_bridge` causeway!
    if (biome === 'ocean_bridge') {
      continue;
    }

    // --- BIOME A: `beach_straight` (Arching 14-frond palms + golden coastal dune grasses) ---
    if (biome === 'beach_straight') {
      const inMarinaPierGap = s.t > 0.112 && s.t < 0.132;
      if (i % (4 * stepScale) === 0) {
        // Ocean beachfront palms rooted firmly on dry golden sand (extra = 2.8..9.8m, clear of Marina Pier!)
        if (!inMarinaPierGap && rng() < 0.78) {
          const extra = 2.8 + rng() * 7.0;
          const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
          const groundY = estimateBeachSandY(s.position.y, extra);
          if (groundY > 0.25) {
            dummy.position.set(
              s.position.x - s.right.x * dist,
              groundY - 0.15,
              s.position.z - s.right.z * dist
            );
            dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
            dummy.scale.setScalar(0.88 + rng() * 0.56);
            dummy.updateMatrix();
            palmMatrices.push(dummy.matrix.clone());
          }
        }
        // Inland boulevard palms framing the sunset highway
        if (rng() < 0.65) {
          const extra = 3.5 + rng() * 14;
          const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
          dummy.position.set(
            s.position.x + s.right.x * dist,
            s.position.y + estimateInlandCliffRise(extra, biome, s.t) - 0.25,
            s.position.z + s.right.z * dist
          );
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.setScalar(0.92 + rng() * 0.48);
          dummy.updateMatrix();
          palmMatrices.push(dummy.matrix.clone());
        }
      }
      // Golden roadside coastal dune grasses along dry beach sand & inland shoulder
      if (rng() < 0.85) {
        const seaSide = !inMarinaPierGap && rng() < 0.68 ? -1 : 1;
        const extra = seaSide < 0 ? 1.5 + rng() * 7.2 : 1.8 + rng() * 8.5;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        const gy =
          seaSide < 0
            ? estimateBeachSandY(s.position.y, extra)
            : s.position.y + estimateInlandCliffRise(extra, biome, s.t);
        if (gy > 0.25) {
          dummy.position.set(
            s.position.x + s.right.x * seaSide * dist,
            gy - 0.08,
            s.position.z + s.right.z * seaSide * dist
          );
          dummy.rotation.set(0, rng() * Math.PI * 2, 0);
          dummy.scale.setScalar(0.85 + rng() * 0.85);
          dummy.updateMatrix();
          grassMatrices.push(dummy.matrix.clone());
        }
      }
      // Inland upper foothills Mediterranean pines behind the beach strip
      if (i % (6 * stepScale) === 0 && rng() < 0.72) {
        const extra = 26 + rng() * 52;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        dummy.position.set(
          s.position.x + s.right.x * dist,
          s.position.y + estimateInlandCliffRise(extra, biome, s.t) - 0.65,
          s.position.z + s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.setScalar(1.0 + rng() * 0.9);
        dummy.updateMatrix();
        umbrellaPineMatrices.push(dummy.matrix.clone());
      }
    }

    // --- BIOME B: `amalfi_cliffs` (Umbrella pines, Italian cypresses, cascading shrubs) ---
    if (biome === 'amalfi_cliffs') {
      const inShrinePocket = s.t > 0.362 && s.t < 0.388;
      if (rng() < 0.88) {
        const extra = inShrinePocket ? 48 + rng() * 34 : 12 + rng() * 58;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        const rise = estimateInlandCliffRise(extra, biome, s.t);
        dummy.position.set(
          s.position.x + s.right.x * dist,
          s.position.y + rise - 1.1,
          s.position.z + s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        const pick = rng();
        if (pick < 0.34) {
          dummy.scale.setScalar(0.95 + rng() * 0.55);
          dummy.updateMatrix();
          cypressMatrices.push(dummy.matrix.clone());
        } else if (pick < 0.44) {
          dummy.scale.setScalar(0.85 + rng() * 0.45);
          dummy.updateMatrix();
          bougMatrices.push(dummy.matrix.clone());
        } else {
          dummy.scale.setScalar(1.05 + rng() * 1.05);
          dummy.updateMatrix();
          umbrellaPineMatrices.push(dummy.matrix.clone());
        }
      }
      // Cascading emerald cliffside shrubs hugging balustrade & inland rock shelves
      if (rng() < 0.76) {
        const dist = HALF_ROAD_WIDTH + 4.4 + rng() * 3.8;
        dummy.position.set(
          s.position.x - s.right.x * dist,
          s.position.y - 0.72,
          s.position.z - s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(0.95 + rng() * 0.85, 0.75 + rng() * 0.65, 0.95 + rng() * 0.85);
        dummy.updateMatrix();
        bushMatrices.push(dummy.matrix.clone());
      }
      if (rng() < 0.92) {
        const extra = 4.2 + rng() * 14;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        dummy.position.set(
          s.position.x + s.right.x * dist,
          s.position.y + estimateInlandCliffRise(extra, biome, s.t) - 0.35,
          s.position.z + s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(1.2 + rng() * 1.4, 0.95 + rng() * 0.9, 1.2 + rng() * 1.4);
        dummy.updateMatrix();
        bushMatrices.push(dummy.matrix.clone());
      }
    }

    // --- BIOME C: `coastal_forest` (Lush mixed pine forest + blooming Sakura & Bougainvillea groves!) ---
    if (biome === 'coastal_forest') {
      // Dense inland forest + blooming sakura lining the sweeping mountain descent
      if (rng() < 0.94) {
        const extra = 8 + rng() * 64;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        const rise = estimateInlandCliffRise(extra, biome, s.t);
        dummy.position.set(
          s.position.x + s.right.x * dist,
          s.position.y + rise - 1.15,
          s.position.z + s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        const roll = rng();
        if (roll < 0.34 && extra < 30) {
          dummy.scale.setScalar(0.98 + rng() * 0.62);
          dummy.updateMatrix();
          sakuraMatrices.push(dummy.matrix.clone());
        } else if (roll < 0.44 && extra < 24) {
          dummy.scale.setScalar(0.85 + rng() * 0.48);
          dummy.updateMatrix();
          bougMatrices.push(dummy.matrix.clone());
        } else if (roll < 0.8) {
          dummy.scale.setScalar(1.0 + rng() * 0.85);
          dummy.updateMatrix();
          coniferMatrices.push(dummy.matrix.clone());
        } else {
          dummy.scale.setScalar(1.0 + rng() * 0.9);
          dummy.updateMatrix();
          umbrellaPineMatrices.push(dummy.matrix.clone());
        }
      }
      // Outer ocean-side framing sakura & pines perched safely outside the shoulder
      if (i % (4 * stepScale) === 0 && rng() < 0.52) {
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 5.5 + rng() * 6.5;
        dummy.position.set(
          s.position.x - s.right.x * dist,
          s.position.y - 1.5,
          s.position.z - s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.setScalar(0.88 + rng() * 0.48);
        dummy.updateMatrix();
        if (rng() < 0.58) {
          sakuraMatrices.push(dummy.matrix.clone());
        } else {
          coniferMatrices.push(dummy.matrix.clone());
        }
      }
      // Forest undergrowth shrubs
      if (rng() < 0.72) {
        const extra = 3.5 + rng() * 12;
        const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
        dummy.position.set(
          s.position.x + s.right.x * dist,
          s.position.y + estimateInlandCliffRise(extra, biome, s.t) - 0.35,
          s.position.z + s.right.z * dist
        );
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        dummy.scale.set(1.15 + rng() * 1.2, 0.85 + rng() * 0.75, 1.15 + rng() * 1.2);
        dummy.updateMatrix();
        bushMatrices.push(dummy.matrix.clone());
      }
    }
  }

  const addInstancedPair = (
    geoA: THREE.BufferGeometry,
    matA: THREE.Material,
    geoB: THREE.BufferGeometry,
    matB: THREE.Material,
    mats: THREE.Matrix4[]
  ) => {
    if (mats.length === 0) return;
    const instA = new THREE.InstancedMesh(geoA, matA, mats.length);
    const instB = new THREE.InstancedMesh(geoB, matB, mats.length);
    for (let i = 0; i < mats.length; i++) {
      instA.setMatrixAt(i, mats[i]);
      instB.setMatrixAt(i, mats[i]);
    }
    root.add(instA, instB);
  };

  addInstancedPair(palmTrunkGeo, vertexBarkMat, palmFrondGeo, vertexFoliageMat, palmMatrices);
  addInstancedPair(umbrellaPineGeos.trunkGeo, vertexBarkMat, umbrellaPineGeos.canopyGeo, vertexFoliageMat, umbrellaPineMatrices);
  addInstancedPair(cypressGeos.trunkGeo, vertexBarkMat, cypressGeos.foliageGeo, vertexFoliageMat, cypressMatrices);
  addInstancedPair(coniferGeos.trunkGeo, vertexBarkMat, coniferGeos.foliageGeo, vertexFoliageMat, coniferMatrices);
  addInstancedPair(sakuraGeos.trunkGeo, vertexBarkMat, sakuraGeos.canopyGeo, vertexFoliageMat, sakuraMatrices);
  addInstancedPair(bougainvilleaGeos.trunkGeo, vertexBarkMat, bougainvilleaGeos.canopyGeo, vertexFoliageMat, bougMatrices);

  if (bushMatrices.length > 0) {
    const bushInst = new THREE.InstancedMesh(bushGeo, vertexFoliageMat, bushMatrices.length);
    bushMatrices.forEach((m, idx) => bushInst.setMatrixAt(idx, m));
    root.add(bushInst);
  }
  if (grassMatrices.length > 0) {
    const grassInst = new THREE.InstancedMesh(grassGeo, vertexFoliageMat, grassMatrices.length);
    grassMatrices.forEach((m, idx) => grassInst.setMatrixAt(idx, m));
    root.add(grassInst);
  }

  // --------------------------------------------------------------------------
  // 3. BEACH WATCHTOWERS & COLORFUL RESORT UMBRELLAS (`beach_straight` sand!)
  // --------------------------------------------------------------------------
  const watchTimberMat = new THREE.MeshStandardMaterial({
    map: timberPbr.map,
    normalMap: timberPbr.normalMap,
    roughness: 0.86,
  });
  const watchPaintMat = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.74 });
  const watchRoofMat = new THREE.MeshStandardMaterial({ color: '#2b6b84', roughness: 0.62 });
  const watchGlassMat = new THREE.MeshStandardMaterial({ color: '#1b3447', roughness: 0.14, metalness: 0.82 });
  const umbrellaPoleMat = new THREE.MeshStandardMaterial({ color: '#876340', roughness: 0.8 });
  const umbrellaCanopyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  const umbrellaPoleGeo = new THREE.CylinderGeometry(0.055, 0.065, 2.75, 6);
  umbrellaPoleGeo.translate(0, 1.35, 0);
  const umbrellaCanopyGeo = new THREE.ConeGeometry(1.95, 0.62, 8, 1, true);
  umbrellaCanopyGeo.translate(0, 2.55, 0);
  disposables.push(
    watchTimberMat,
    watchPaintMat,
    watchRoofMat,
    watchGlassMat,
    umbrellaPoleMat,
    umbrellaCanopyMat,
    umbrellaPoleGeo,
    umbrellaCanopyGeo
  );

  const beachIndices: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    if (track.samples[i].biome === 'beach_straight') {
      beachIndices.push(i);
    }
  }

  // 3 Iconic Coastal Lifeguard Watchtowers spaced cleanly down the dry golden sand (avoiding Marina Cove at 0.53!)
  if (beachIndices.length > 10) {
    const towerFracs = [0.24, 0.72, 0.88];
    for (const frac of towerFracs) {
      const s = track.samples[beachIndices[Math.floor(beachIndices.length * frac)]];
      const extra = 7.8; // Dry sandy beach just above the surf line!
      const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
      const wx = s.position.x - s.right.x * dist;
      const wz = s.position.z - s.right.z * dist;
      const sandY = estimateBeachSandY(s.position.y, extra);
      if (sandY > 0.25 && isClearOfTrack(track, wx, wz, 19)) {
        const wt = createBeachWatchtower(
          watchTimberMat,
          watchPaintMat,
          watchRoofMat,
          watchGlassMat,
          disposables
        );
        wt.position.set(wx, sandY - 0.15, wz);
        wt.rotation.y = Math.atan2(-s.right.x, -s.right.z);
        root.add(wt);
      }
    }
  }

  // Resort Beach Umbrellas clustered organically along dry golden sand (strictly above waterline!)
  const umbrellaMats: THREE.Matrix4[] = [];
  const umbrellaColors: THREE.Color[] = [];
  const umbrellaPalette = [
    new THREE.Color('#c8553d'),
    new THREE.Color('#e8b038'),
    new THREE.Color('#27547a'),
    new THREE.Color('#efe5d0'),
    new THREE.Color('#347a74'),
  ];
  for (let idx = 0; idx < beachIndices.length; idx += 7 * stepScale) {
    // Keep clear of the Marina Cove pier entrance around 0.50..0.58 of `beach_straight`
    const beachFrac = idx / Math.max(beachIndices.length, 1);
    if (beachFrac > 0.48 && beachFrac < 0.59) continue;

    const s = track.samples[beachIndices[idx]];
    const clusterCount = 2 + Math.floor(rng() * 3);
    for (let c = 0; c < clusterCount; c++) {
      const extra = 3.2 + rng() * 6.8;
      const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
      const along = (rng() - 0.5) * 14;
      const ux = s.position.x - s.right.x * dist + s.tangent.x * along;
      const uz = s.position.z - s.right.z * dist + s.tangent.z * along;
      const sandY = estimateBeachSandY(s.position.y, extra);
      if (sandY > 0.3 && isClearOfTrack(track, ux, uz, 15.5)) {
        dummy.position.set(ux, sandY - 0.1, uz);
        dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.16);
        dummy.scale.setScalar(0.9 + rng() * 0.28);
        dummy.updateMatrix();
        umbrellaMats.push(dummy.matrix.clone());
        umbrellaColors.push(umbrellaPalette[Math.floor(rng() * umbrellaPalette.length)]);
      }
    }
  }
  if (umbrellaMats.length > 0) {
    const uPoleInst = new THREE.InstancedMesh(umbrellaPoleGeo, umbrellaPoleMat, umbrellaMats.length);
    const uCanopyInst = new THREE.InstancedMesh(umbrellaCanopyGeo, umbrellaCanopyMat, umbrellaMats.length);
    for (let i = 0; i < umbrellaMats.length; i++) {
      uPoleInst.setMatrixAt(i, umbrellaMats[i]);
      uCanopyInst.setMatrixAt(i, umbrellaMats[i]);
      uCanopyInst.setColorAt(i, umbrellaColors[i]);
    }
    uCanopyInst.instanceColor!.needsUpdate = true;
    root.add(uPoleInst, uCanopyInst);
  }

  // --------------------------------------------------------------------------
  // 4. TERRACED STONE-PLINTH AMALFI VILLAS (`amalfi_cliffs` & sunny foothills)
  // --------------------------------------------------------------------------
  const villaTex = createVillaFacadeTexture();
  disposables.push(villaTex);
  const villaWallMat = new THREE.MeshStandardMaterial({
    map: villaTex.map,
    emissive: new THREE.Color('#ffbe6b'),
    emissiveMap: villaTex.emissiveMap,
    emissiveIntensity: initialPreset === 'daylight' ? 0.1 : initialPreset === 'dusk' ? 2.1 : 1.05,
    roughness: 0.82,
  });
  const villaRoofMat = new THREE.MeshStandardMaterial({
    color: '#b84f31',
    roughness: 0.78,
  });
  const villaPlinthMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    color: '#b9a68e',
    roughness: 0.92,
  });

  const villaBodyGeo = new THREE.BoxGeometry(11.8, 7.8, 9.4);
  const villaPlinthGeo = new THREE.BoxGeometry(13.6, 15.0, 11.2);
  const villaRoofGeo = new THREE.ConeGeometry(9.2, 3.0, 4);
  villaRoofGeo.rotateY(Math.PI / 4);

  const villaBodies: THREE.Matrix4[] = [];
  const villaColors: THREE.Color[] = [];
  const villaPlinths: THREE.Matrix4[] = [];
  const villaRoofs: THREE.Matrix4[] = [];
  const villaStuccoPalette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#fae8d0'),
    new THREE.Color('#f4d8c4'),
    new THREE.Color('#f2e4c4'),
  ];

  for (let i = 0; i < sampleCount; i += 14 * stepScale) {
    const s = track.samples[i];
    if (s.biome === 'ocean_bridge') continue;
    // Leave scenic clear zone around the Clifftop Vermilion Shrine & Waterfall overlook (`t ≈ 0.36..0.39`)
    if (s.t > 0.355 && s.t < 0.395) continue;
    const density = s.biome === 'amalfi_cliffs' ? 0.88 : s.biome === 'beach_straight' ? 0.42 : 0.25;
    if (rng() < density) {
      // Snap tightly onto `coastalTerrain.ts` Ring 4 terraced villa shelf (`extra ≈ 20..25m`) or upper shelf (`38..46m`)
      const extra = rng() < 0.72 ? 19.5 + rng() * 5.5 : 37.0 + rng() * 9.0;
      const dist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + extra;
      const cliffRise = estimateInlandCliffRise(extra, s.biome, s.t);
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      const scale = 0.88 + rng() * 0.52;
      const vx = s.position.x + s.right.x * dist;
      const vy = s.position.y + cliffRise + 3.3 * scale;
      const vz = s.position.z + s.right.z * dist;

      dummy.position.set(vx, vy, vz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      villaBodies.push(dummy.matrix.clone());
      villaColors.push(villaStuccoPalette[Math.floor(rng() * villaStuccoPalette.length)]);

      // Deep stone foundation terrace plunging down into the cliff face (ZERO floating!)
      dummy.position.set(vx, vy - 11.2 * scale, vz);
      dummy.updateMatrix();
      villaPlinths.push(dummy.matrix.clone());

      dummy.position.set(vx, vy + 5.25 * scale, vz);
      dummy.updateMatrix();
      villaRoofs.push(dummy.matrix.clone());
    }
  }
  if (villaBodies.length > 0) {
    const villaInst = new THREE.InstancedMesh(villaBodyGeo, villaWallMat, villaBodies.length);
    const plinthInst = new THREE.InstancedMesh(villaPlinthGeo, villaPlinthMat, villaPlinths.length);
    const roofInst = new THREE.InstancedMesh(villaRoofGeo, villaRoofMat, villaRoofs.length);
    for (let i = 0; i < villaBodies.length; i++) {
      villaInst.setMatrixAt(i, villaBodies[i]);
      villaInst.setColorAt(i, villaColors[i]);
      plinthInst.setMatrixAt(i, villaPlinths[i]);
      roofInst.setMatrixAt(i, villaRoofs[i]);
    }
    villaInst.instanceColor!.needsUpdate = true;
    root.add(villaInst, plinthInst, roofInst);
  }
  disposables.push(villaWallMat, villaRoofMat, villaPlinthMat, villaBodyGeo, villaPlinthGeo, villaRoofGeo);

  // --------------------------------------------------------------------------
  // 5. WARM COASTAL STREETLAMPS (Skipping `ocean_bridge`!)
  // --------------------------------------------------------------------------
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.14, 8.4, 7);
  const armGeo = new THREE.BoxGeometry(1.75, 0.12, 0.12);
  const bulbGeo = new THREE.BoxGeometry(0.8, 0.22, 0.38);
  const poleMat = new THREE.MeshStandardMaterial({ color: '#2b3036', metalness: 0.65, roughness: 0.38 });
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: '#ffe6ad',
    emissive: new THREE.Color('#ffba52'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.15 : initialPreset === 'dusk' ? 4.8 : 2.6,
  });

  const poleStep = 14 * stepScale;
  const lampPoleMats: THREE.Matrix4[] = [];
  const lampArmMats: THREE.Matrix4[] = [];
  const lampBulbMats: THREE.Matrix4[] = [];

  for (let i = 0; i < sampleCount; i += poleStep) {
    const s = track.samples[i];
    if (s.biome === 'ocean_bridge') continue;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    const px = s.position.x + s.right.x * (HALF_ROAD_WIDTH + 2.45);
    const pz = s.position.z + s.right.z * (HALF_ROAD_WIDTH + 2.45);

    dummy.position.set(px, s.position.y + 4.2, pz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampPoleMats.push(dummy.matrix.clone());

    dummy.position.set(px - s.right.x * 0.82, s.position.y + 8.35, pz - s.right.z * 0.82);
    dummy.updateMatrix();
    lampArmMats.push(dummy.matrix.clone());

    dummy.position.set(px - s.right.x * 1.45, s.position.y + 8.24, pz - s.right.z * 1.45);
    dummy.updateMatrix();
    lampBulbMats.push(dummy.matrix.clone());
  }

  if (lampPoleMats.length > 0) {
    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampPoleMats.length);
    const armInst = new THREE.InstancedMesh(armGeo, poleMat, lampArmMats.length);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, lampBulbMat, lampBulbMats.length);
    for (let i = 0; i < lampPoleMats.length; i++) {
      poleInst.setMatrixAt(i, lampPoleMats[i]);
      armInst.setMatrixAt(i, lampArmMats[i]);
      bulbInst.setMatrixAt(i, lampBulbMats[i]);
    }
    root.add(poleInst, armInst, bulbInst);
  }
  disposables.push(poleGeo, armGeo, bulbGeo, poleMat, lampBulbMat);

  // --------------------------------------------------------------------------
  // 6. FORZA YELLOW-BLACK CURVE CHEVRON SIGNS ON SHARPER BENDS
  // --------------------------------------------------------------------------
  const chevronTex = createChevronTexture();
  const chevronGeo = new THREE.PlaneGeometry(3.4, 1.5);
  const chevronPostGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.85, 5);
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.42,
    side: THREE.DoubleSide,
  });

  // Scale curvature threshold gently with sample density so ~1400-sample curves trigger crisp chevrons
  const curvatureThreshold = 0.038 / Math.sqrt(stepScale);
  const chevMats: THREE.Matrix4[] = [];
  const chevPostMats: THREE.Matrix4[] = [];

  for (let i = 0; i < sampleCount; i += 6 * stepScale) {
    const s = track.samples[i];
    if (s.biome === 'ocean_bridge') continue;
    if (Math.abs(s.curvature) > curvatureThreshold) {
      const side = s.curvature > 0 ? -1 : 1;
      const dist = HALF_ROAD_WIDTH + 3.5;
      const cx = s.position.x + s.right.x * side * dist;
      const cz = s.position.z + s.right.z * side * dist;
      const yaw = Math.atan2(s.tangent.x, s.tangent.z) + Math.PI;

      dummy.position.set(cx, s.position.y + 1.75, cz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      chevMats.push(dummy.matrix.clone());

      dummy.position.set(cx, s.position.y + 0.9, cz);
      dummy.updateMatrix();
      chevPostMats.push(dummy.matrix.clone());
    }
  }
  if (chevMats.length > 0) {
    const chevInst = new THREE.InstancedMesh(chevronGeo, chevronMat, chevMats.length);
    const chevPosts = new THREE.InstancedMesh(chevronPostGeo, poleMat, chevPostMats.length);
    for (let i = 0; i < chevMats.length; i++) {
      chevInst.setMatrixAt(i, chevMats[i]);
      chevPosts.setMatrixAt(i, chevPostMats[i]);
    }
    root.add(chevInst, chevPosts);
  }
  disposables.push(chevronTex, chevronGeo, chevronPostGeo, chevronMat);

  // --------------------------------------------------------------------------
  // 7. OFFSHORE 3-SAIL TALL SHIPS & LUXURY MOTOR YACHTS (STRICTLY > 130m OFFSHORE!)
  // --------------------------------------------------------------------------
  const vessels: AnimatedVessel[] = [];

  const placeVesselSafely = (
    sampleFrac: number,
    offshoreDist: number,
    headingDelta: number,
    isTallShip: boolean,
    scale: number,
    idx: number
  ) => {
    const s = track.samples[Math.floor(sampleCount * sampleFrac) % sampleCount];
    let dist = Math.max(150, offshoreDist);
    let vx = s.position.x - s.right.x * dist;
    let vz = s.position.z - s.right.z * dist;

    const heading = Math.atan2(s.tangent.x, s.tangent.z) + headingDelta;
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const driftAmp = isTallShip ? 68 : 92;

    // Guarantee base position AND both extreme drift endpoints stay strictly > 125m from ANY track point!
    const isArcClear = (x: number, z: number) =>
      isClearOfTrack(track, x, z, 145) &&
      isClearOfTrack(track, x + sinH * driftAmp, z + cosH * driftAmp, 125) &&
      isClearOfTrack(track, x - sinH * driftAmp, z - cosH * driftAmp, 125);

    let attempts = 0;
    while (!isArcClear(vx, vz) && attempts < 12) {
      dist += 48;
      vx = s.position.x - s.right.x * dist;
      vz = s.position.z - s.right.z * dist;
      attempts++;
    }
    if (!isArcClear(vx, vz)) return;

    const mesh = isTallShip ? createTallShipSailboat(disposables) : createLuxuryYacht(disposables);
    mesh.scale.setScalar(scale);
    mesh.position.set(vx, 0, vz);
    mesh.rotation.y = heading;
    root.add(mesh);

    vessels.push({
      group: mesh,
      basePos: new THREE.Vector3(vx, 0, vz),
      heading,
      sinH,
      cosH,
      driftAmp,
      driftRate: isTallShip ? 0.028 + (idx % 3) * 0.005 : 0.044 + (idx % 3) * 0.008,
      halfLen: (isTallShip ? 9.5 : 7.2) * scale,
      halfBeam: (isTallShip ? 2.4 : 1.9) * scale,
      phase: idx * 1.65,
    });
  };

  // 6 Classic 3-Sail Tall Ships framed across the wider 10.5 km ocean bays
  const tallShipSpecs: Array<[number, number, number, number]> = [
    [0.06, 210, 0.28, 1.38], // Hero sunset tall-ship framed immediately left-front on launch!
    [0.18, 290, -0.32, 1.32],
    [0.34, 255, -0.45, 1.28],
    [0.54, 310, 0.42, 1.35],
    [0.72, 260, 2.75, 1.25],
    [0.88, 240, -0.22, 1.3],
  ];
  tallShipSpecs.forEach(([frac, dist, hDelta, sc], idx) => {
    placeVesselSafely(frac, dist, hDelta, true, sc, idx);
  });

  // 6 Luxury Motor Yachts cruising the open turquoise bays
  const yachtSpecs: Array<[number, number, number, number]> = [
    [0.11, 185, 0.1, 1.05],
    [0.26, 225, -0.18, 1.0],
    [0.42, 210, 0.25, 1.08],
    [0.61, 245, -1.15, 1.0],
    [0.79, 200, 2.95, 1.05],
    [0.94, 195, 0.08, 1.0],
  ];
  yachtSpecs.forEach(([frac, dist, hDelta, sc], idx) => {
    placeVesselSafely(frac, dist, hDelta, false, sc, idx + 10);
  });

  // --------------------------------------------------------------------------
  // 8. ARTICULATED TWO-SEGMENT SEAGULL FLOCKS (per `animate-procedural-birds`)
  // --------------------------------------------------------------------------
  const gullKit = buildArticulatedGullKit(disposables);
  const gulls: ArticulatedGull[] = [];

  // 7 coastal flock anchors aligned with hero landmarks (beach, marina, lighthouse, pagoda, bridge & sakura ridge!)
  const flockFracs: Array<[number, number, number]> = [
    [0.045, 56, 22], // Beach straightaway launch
    [0.121, 76, 24], // Sheltered Marina Pier & Boathouses
    [0.232, 86, 48], // Iconic Coastal Lighthouse Headland
    [0.371, 52, 42], // Clifftop Vermilion Shrine & Waterfall Overlook
    [0.614, 84, 34], // Ocean Bridge Viaduct Bay
    [0.804, 58, 36], // Coastal Forest Sakura Ridge
    [0.935, 64, 24], // Southern sunset headland
  ];

  flockFracs.forEach(([frac, seaOffset, extraY], fIdx) => {
    const s = track.samples[Math.floor(sampleCount * frac) % sampleCount];
    const anchor = new THREE.Vector3(
      s.position.x - s.right.x * seaOffset,
      s.position.y + extraY,
      s.position.z - s.right.z * seaOffset
    );

    for (let k = 0; k < 4; k++) {
      const birdRoot = new THREE.Group();
      const bodyGroup = new THREE.Group();
      const bodyMesh = new THREE.Mesh(gullKit.bodyGeo, gullKit.mat);
      bodyGroup.add(bodyMesh);

      // Articulated Head Group (subtle independent scanning motion)
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 0.07, 0.48);
      headGroup.add(new THREE.Mesh(gullKit.headGeo, gullKit.mat));
      bodyGroup.add(headGroup);

      // Articulated Fan Tail Pivot
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 0.02, -0.42);
      tailPivot.add(new THREE.Mesh(gullKit.tailGeo, gullKit.mat));
      bodyGroup.add(tailPivot);

      // Two-Segment Hinged Right Wing (Inner Covert -> Wrist Joint -> Dark-Tipped Outer Primary)
      const rightInnerWing = new THREE.Group();
      rightInnerWing.position.set(0.14, 0.04, 0.06);
      rightInnerWing.add(new THREE.Mesh(gullKit.innerWingGeo, gullKit.mat));
      const rightOuterWing = new THREE.Group();
      rightOuterWing.position.set(0.72, 0.04, 0.0);
      rightOuterWing.add(new THREE.Mesh(gullKit.outerWingGeo, gullKit.mat));
      rightInnerWing.add(rightOuterWing);
      bodyGroup.add(rightInnerWing);

      // Two-Segment Hinged Left Wing (Mirrored across X so feather camber & tips match cleanly)
      const leftInnerWing = new THREE.Group();
      leftInnerWing.position.set(-0.14, 0.04, 0.06);
      const leftInnerMesh = new THREE.Mesh(gullKit.innerWingGeo, gullKit.mat);
      leftInnerMesh.scale.x = -1;
      leftInnerWing.add(leftInnerMesh);
      const leftOuterWing = new THREE.Group();
      leftOuterWing.position.set(-0.72, 0.04, 0.0);
      const leftOuterMesh = new THREE.Mesh(gullKit.outerWingGeo, gullKit.mat);
      leftOuterMesh.scale.x = -1;
      leftOuterWing.add(leftOuterMesh);
      leftInnerWing.add(leftOuterWing);
      bodyGroup.add(leftInnerWing);

      birdRoot.add(bodyGroup);
      birdRoot.scale.setScalar(1.35 + (k % 3) * 0.24);
      root.add(birdRoot);

      gulls.push({
        root: birdRoot,
        bodyGroup,
        headGroup,
        tailPivot,
        leftInnerWing,
        leftOuterWing,
        rightInnerWing,
        rightOuterWing,
        center: anchor.clone().add(new THREE.Vector3((k - 1.5) * 26, (k % 3) * 4.2, (k - 1.5) * 20)),
        radiusX: 40 + k * 14,
        radiusZ: 34 + ((k + 1) % 3) * 15,
        speed: 0.24 + (k % 3) * 0.055,
        phase: fIdx * 1.55 + k * 1.62,
        flapSpeed: 5.8 + (k % 3) * 0.65,
        baseY: anchor.y + k * 3.0,
      });
    }
  });

  // Fallback harmonic swell sampler if `getWaveHeightAt` is omitted
  const sampleWave = (x: number, z: number, elapsed: number): number => {
    if (getWaveHeightAt) {
      return getWaveHeightAt(x, z, elapsed);
    }
    return (
      Math.sin(x * 0.018 + elapsed * 1.15) * 0.24 +
      Math.cos(z * 0.022 - elapsed * 0.92) * 0.18
    );
  };

  const setTimeOfDay = (preset: TimeOfDayPreset) => {
    lampBulbMat.emissiveIntensity = preset === 'daylight' ? 0.15 : preset === 'dusk' ? 4.8 : 2.6;
    villaWallMat.emissiveIntensity = preset === 'daylight' ? 0.08 : preset === 'dusk' ? 2.2 : 1.05;
  };

  const update = (elapsed: number) => {
    // 1. Dynamic Wave-Driven Ship Heave, Pitch & Roll (ZERO per-frame allocations!)
    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i];
      const travel = Math.sin(elapsed * v.driftRate + v.phase) * v.driftAmp;
      const cx = v.basePos.x + v.sinH * travel;
      const cz = v.basePos.z + v.cosH * travel;

      const bowX = cx + v.sinH * v.halfLen;
      const bowZ = cz + v.cosH * v.halfLen;
      const sternX = cx - v.sinH * v.halfLen;
      const sternZ = cz - v.cosH * v.halfLen;
      const stbdX = cx + v.cosH * v.halfBeam;
      const stbdZ = cz - v.sinH * v.halfBeam;
      const portX = cx - v.cosH * v.halfBeam;
      const portZ = cz + v.sinH * v.halfBeam;

      const hBow = sampleWave(bowX, bowZ, elapsed);
      const hStern = sampleWave(sternX, sternZ, elapsed);
      const hStbd = sampleWave(stbdX, stbdZ, elapsed);
      const hPort = sampleWave(portX, portZ, elapsed);

      const avgY = (hBow + hStern + hStbd + hPort) * 0.25;
      const pitch = THREE.MathUtils.clamp(Math.atan2(hBow - hStern, v.halfLen * 2) * 0.65, -0.09, 0.09);
      const roll = THREE.MathUtils.clamp(Math.atan2(hPort - hStbd, v.halfBeam * 2) * 0.72, -0.11, 0.11);

      v.group.position.set(cx, avgY, cz);
      v.group.rotation.x = -pitch;
      v.group.rotation.z = roll;
    }

    // 2. Articulated Two-Segment Seagull Flight (Asymmetric Glide & Flap Phases, Independent Head/Tail)
    for (let i = 0; i < gulls.length; i++) {
      const g = gulls[i];
      const ang = elapsed * g.speed + g.phase;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      const x = g.center.x + cosA * g.radiusX;
      const z = g.center.z + sinA * g.radiusZ;
      const vx = -sinA * g.radiusX * g.speed;
      const vz = cosA * g.radiusZ * g.speed;
      const climbWave = Math.sin(elapsed * 0.65 + g.phase);
      const y = g.baseY + climbWave * 2.8;

      g.root.position.set(x, y, z);
      g.root.rotation.y = Math.atan2(vx, vz);
      g.root.rotation.z = -0.24 - Math.sin(elapsed * 0.42 + g.phase) * 0.08;

      // Smooth asymmetric glide-vs-flap envelope (long soaring glides interspersed with 4-beat climbs)
      const regimeWave = Math.sin(elapsed * 0.48 + g.phase * 1.7);
      const flapWeight = THREE.MathUtils.smoothstep(regimeWave, 0.12, 0.58);
      const flapPhase = elapsed * g.flapSpeed + g.phase * 2.3;

      // Natural phase lag between shoulder (inner covert) and wrist (outer primary)
      const innerBeat = Math.sin(flapPhase) * 0.44;
      const outerBeat = Math.sin(flapPhase - 0.68) * 0.52;

      // Iconic gull "M" dihedral during soaring glide (inner arches up, outer droops gracefully)
      const glideInner = 0.22;
      const glideOuter = -0.34;
      const innerAngle = THREE.MathUtils.lerp(glideInner, 0.06 + innerBeat, flapWeight);
      const outerAngle = THREE.MathUtils.lerp(glideOuter, -0.14 + outerBeat, flapWeight);

      g.rightInnerWing.rotation.z = innerAngle;
      g.leftInnerWing.rotation.z = -innerAngle;
      g.rightOuterWing.rotation.z = outerAngle;
      g.leftOuterWing.rotation.z = -outerAngle;

      // Slight forward/back wing sweep during gliding vs flapping
      const wristSweep = THREE.MathUtils.lerp(-0.14, 0.06 * Math.cos(flapPhase), flapWeight);
      g.rightOuterWing.rotation.y = wristSweep;
      g.leftOuterWing.rotation.y = -wristSweep;

      // Subtle body heave on downstroke + independent head scanning + tail pitch trim
      g.bodyGroup.position.y = -Math.sin(flapPhase) * 0.09 * flapWeight;
      g.bodyGroup.rotation.x = -Math.cos(elapsed * 0.65 + g.phase) * 0.1;
      g.headGroup.rotation.y = Math.sin(elapsed * 1.15 + g.phase * 2.1) * 0.24;
      g.headGroup.rotation.x = Math.cos(elapsed * 0.85 + g.phase) * 0.1;
      g.tailPivot.rotation.x = THREE.MathUtils.lerp(-0.08, 0.14 * Math.sin(flapPhase), flapWeight);
    }
  };

  const dispose = () => {
    root.removeFromParent();
    for (let i = 0; i < disposables.length; i++) {
      disposables[i].dispose();
    }
  };

  return { root, setTimeOfDay, update, dispose };
}
