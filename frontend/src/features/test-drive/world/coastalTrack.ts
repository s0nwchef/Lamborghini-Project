import * as THREE from 'three';

export type CoastalBiome =
  | 'beach_straight'
  | 'amalfi_cliffs'
  | 'ocean_bridge'
  | 'coastal_forest';

export interface TrackSample {
  t: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  elevation: number;
  curvature: number;
  biome: CoastalBiome;
}

export interface NearestRoadResult {
  t: number;
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  /** Signed distance from road centerline along `right` (+ = inland/right, - = ocean/left) */
  lateralOffset: number;
  distanceSq: number;
  surface: 'asphalt' | 'shoulder' | 'sand';
  biome: CoastalBiome;
}

export interface MinimapData {
  roadPoints: Array<{ x: number; z: number }>;
  coastPoints: Array<{ x: number; z: number }>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Forza Horizon-inspired ~10.5 km Multi-Biome Coastal Paradise Super-Highway Loop.
 *
 * Right-handed Three.js XZ layout (Y = elevation):
 * - Driving forward (+Z along `beach_straight` at x ≈ +920), screen RIGHT is
 *   `tangent × UP = (-1, 0, 0)` (pointing INLAND toward the central mountain massif),
 *   and screen LEFT is `-right = (+1, 0, 0)` (pointing OUTWARD to the OPEN OCEAN).
 * - Thus at EVERY point around the closed 10.5 km loop:
 *   • `-right` (left side of car) = OPEN OCEAN / BAY (beaches, coves, open bay vistas).
 *   • `+right` (right side of car) = INLAND CLIFFS, VILLAS, CENTRAL 220m MOUNTAINS
 *     (and a turquoise bay inlet behind `ocean_bridge` for open water on BOTH sides).
 *
 * Biomes along normalized progress `t ∈ [0, 1)`:
 * - `beach_straight` (`t ∈ [0.00, 0.23)`, ~2.42 km): wide sunset beachfront straightaway (`y = 2.8..4.3m`)
 * - `amalfi_cliffs`  (`t ∈ [0.23, 0.51)`, ~2.94 km): soaring cliffside highway climbing `4.3m -> 34.2m`
 * - `ocean_bridge`   (`t ∈ [0.51, 0.72)`, ~2.20 km): dramatic bay viaduct arching `15.6m..22.2m`
 * - `coastal_forest` (`t ∈ [0.72, 1.00)`, ~2.94 km): fast pine/sakura mountain descent `26.3m -> 3.0m`
 */
export const ROAD_WIDTH = 18;
export const HALF_ROAD_WIDTH = ROAD_WIDTH / 2;
export const SHOULDER_WIDTH = 4.5;
export const GUARDRAIL_OFFSET = HALF_ROAD_WIDTH + 2.4;

const BIOME_BEACH_END = 0.23;
const BIOME_CLIFFS_END = 0.51;
const BIOME_BRIDGE_END = 0.72;

const CONTROL_POINTS: Array<[number, number, number]> = [
  // 1. beach_straight (~2.42 km) — sweeping sunset oceanfront straightaway heading +Z along x ≈ +920
  [905, 2.95, -1140],
  [922, 2.9, -740],
  [928, 2.95, -320],
  [920, 3.05, 100],
  [910, 3.35, 520],
  [918, 3.8, 940],
  [875, 4.5, 1300],

  // 2. amalfi_cliffs (~2.94 km) — soaring sculpted Mediterranean cliffside bends climbing 6m -> 34m
  [735, 8.8, 1680],
  [445, 16.5, 1945],
  [120, 24.5, 2125],
  [-245, 31.0, 2005],
  [-585, 34.2, 1985],
  [-920, 31.5, 1730],
  [-1090, 22.8, 1355],

  // 3. ocean_bridge (~2.20 km) — dramatic elevated bay causeway/viaduct arching 15.6m..22.2m
  [-1195, 19.0, 975],
  [-1305, 21.4, 480],
  [-1345, 22.2, -30],
  [-1295, 20.2, -540],
  [-1155, 15.6, -985],

  // 4. coastal_forest (~2.94 km) — fast sweeping pine/sakura mountain descent 26m -> 3m into beach straight
  [-925, 21.8, -1370],
  [-570, 26.2, -1725],
  [-165, 24.8, -1835],
  [245, 18.2, -1935],
  [615, 10.6, -1740],
  [845, 4.6, -1450],
];

const UP = new THREE.Vector3(0, 1, 0);

/** Maps normalized closed-loop progress `t ∈ [0, 1)` to its coastal biome zone. */
export function getBiomeForProgress(t: number): CoastalBiome {
  const wrapped = ((t % 1) + 1) % 1;
  if (wrapped < BIOME_BEACH_END) return 'beach_straight';
  if (wrapped < BIOME_CLIFFS_END) return 'amalfi_cliffs';
  if (wrapped < BIOME_BRIDGE_END) return 'ocean_bridge';
  return 'coastal_forest';
}

export class CoastalTrack {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly totalLength: number;
  public readonly samples: TrackSample[];
  private readonly sampleCount = 1400;

  constructor() {
    const pts = CONTROL_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    this.totalLength = this.curve.getLength();
    this.samples = this.buildSamples(this.sampleCount);
  }

  private buildSamples(count: number): TrackSample[] {
    const list: TrackSample[] = [];
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const position = this.curve.getPointAt(t);
      const tangent = this.curve.getTangentAt(t).normalize();
      // Horizontal right vector pointing toward the inland side of the loop
      const flatTan = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
      const right = new THREE.Vector3().crossVectors(flatTan, UP).normalize();
      list.push({
        t,
        position,
        tangent,
        right,
        elevation: position.y,
        curvature: 0,
        biome: getBiomeForProgress(t),
      });
    }

    // Precompute signed horizontal curvature for Forza curve chevrons & banking cues
    for (let i = 0; i < count; i++) {
      const prev = list[(i - 2 + count) % count];
      const next = list[(i + 2) % count];
      const crossY = prev.tangent.x * next.tangent.z - prev.tangent.z * next.tangent.x;
      list[i].curvature = crossY;
    }

    return list;
  }

  /** Starting pose near the start of `beach_straight`, facing +Z into the golden sunset bay. */
  public getStartPose(): { position: THREE.Vector3; headingRad: number } {
    const s = this.samples[42]; // x ≈ +920, y ≈ 2.9, z ≈ -825, facing +Z down the 2.4km straightaway
    const headingRad = Math.atan2(s.tangent.x, s.tangent.z);
    return {
      position: s.position.clone(),
      headingRad,
    };
  }

  public sampleAt(t: number): TrackSample {
    const wrapped = ((t % 1) + 1) % 1;
    const idx = Math.floor(wrapped * this.samples.length) % this.samples.length;
    return this.samples[idx];
  }

  /**
   * Fast nearest-point query using coarse step-8 scan + fine ±10 refinement
   * plus two-sided segment projection for C0-continuous elevation & lateral offsets.
   */
  public getNearestRoadInfo(x: number, z: number): NearestRoadResult {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    const n = this.samples.length;

    // Coarse pass every 8 samples (175 checks across 1400 samples)
    for (let i = 0; i < n; i += 8) {
      const p = this.samples[i].position;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    // Fine pass ±10 around best coarse index
    const coarseCenter = bestIdx;
    for (let offset = -10; offset <= 10; offset++) {
      const idx = (coarseCenter + offset + n) % n;
      const p = this.samples[idx].position;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = idx;
      }
    }

    // Evaluate both adjacent segments [bestIdx - 1, bestIdx] and [bestIdx, bestIdx + 1]
    const prevIdx = (bestIdx - 1 + n) % n;
    const nextIdx = (bestIdx + 1) % n;

    const pPrev = this.samples[prevIdx].position;
    const pCurr = this.samples[bestIdx].position;
    const pNext = this.samples[nextIdx].position;

    const segAX = pCurr.x - pPrev.x;
    const segAZ = pCurr.z - pPrev.z;
    const lenASq = segAX * segAX + segAZ * segAZ || 1;
    const projA = THREE.MathUtils.clamp(
      ((x - pPrev.x) * segAX + (z - pPrev.z) * segAZ) / lenASq,
      0,
      1
    );
    const ax = pPrev.x + segAX * projA;
    const az = pPrev.z + segAZ * projA;
    const distASq = (x - ax) * (x - ax) + (z - az) * (z - az);

    const segBX = pNext.x - pCurr.x;
    const segBZ = pNext.z - pCurr.z;
    const lenBSq = segBX * segBX + segBZ * segBZ || 1;
    const projB = THREE.MathUtils.clamp(
      ((x - pCurr.x) * segBX + (z - pCurr.z) * segBZ) / lenBSq,
      0,
      1
    );
    const bx = pCurr.x + segBX * projB;
    const bz = pCurr.z + segBZ * projB;
    const distBSq = (x - bx) * (x - bx) + (z - bz) * (z - bz);

    const usePrevSeg = distASq < distBSq;
    const segStartIdx = usePrevSeg ? prevIdx : bestIdx;
    const segEndIdx = usePrevSeg ? bestIdx : nextIdx;
    const proj = usePrevSeg ? projA : projB;

    const s0 = this.samples[segStartIdx];
    const s1 = this.samples[segEndIdx];

    const point = s0.position.clone().lerp(s1.position, proj);
    const tangent = s0.tangent.clone().lerp(s1.tangent, proj).normalize();
    const flatTan = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
    const right = new THREE.Vector3().crossVectors(flatTan, UP).normalize();

    const dx = x - point.x;
    const dz = z - point.z;
    const lateralOffset = dx * right.x + dz * right.z;
    const absLat = Math.abs(lateralOffset);

    let surface: NearestRoadResult['surface'] = 'asphalt';
    if (absLat > HALF_ROAD_WIDTH + SHOULDER_WIDTH) {
      surface = 'sand';
    } else if (absLat > HALF_ROAD_WIDTH) {
      surface = 'shoulder';
    }

    const t = ((segStartIdx + proj) / n) % 1;

    return {
      t,
      point,
      tangent,
      right,
      lateralOffset,
      distanceSq: dx * dx + dz * dz,
      surface,
      biome: getBiomeForProgress(t),
    };
  }

  /** Precomputed 2D outline for the circular Forza minimap across the ~10.5 km loop. */
  public getMinimapData(): MinimapData {
    const roadPoints: Array<{ x: number; z: number }> = [];
    const coastPoints: Array<{ x: number; z: number }> = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < this.samples.length; i += 5) {
      const s = this.samples[i];
      roadPoints.push({ x: s.position.x, z: s.position.z });

      // Shoreline runs outside the highway (`-right`), except along `ocean_bridge` where
      // the coastline curves smoothly inland so the minimap depicts the bridge over the bay!
      let shoreOffset = -56;
      if (s.biome === 'ocean_bridge') {
        const bridgeSpanT =
          (s.t - BIOME_CLIFFS_END) / Math.max(BIOME_BRIDGE_END - BIOME_CLIFFS_END, 0.001);
        const inletCurve = Math.sin(THREE.MathUtils.clamp(bridgeSpanT, 0, 1) * Math.PI);
        shoreOffset = THREE.MathUtils.lerp(-42, 185, inletCurve);
      } else if (s.biome === 'amalfi_cliffs') {
        shoreOffset = -44;
      }

      const cx = s.position.x + s.right.x * shoreOffset;
      const cz = s.position.z + s.right.z * shoreOffset;
      coastPoints.push({ x: cx, z: cz });

      minX = Math.min(minX, s.position.x, cx);
      maxX = Math.max(maxX, s.position.x, cx);
      minZ = Math.min(minZ, s.position.z, cz);
      maxZ = Math.max(maxZ, s.position.z, cz);
    }

    return { roadPoints, coastPoints, minX, maxX, minZ, maxZ };
  }
}
