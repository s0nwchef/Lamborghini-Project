import * as THREE from 'three';
import {
  CoastalTrack,
  GUARDRAIL_OFFSET,
  HALF_ROAD_WIDTH,
  SHOULDER_WIDTH,
  type CoastalBiome,
} from './coastalTrack';
import {
  createAlpineGrassRockPbr,
  createStoneMasonryPbr,
  type PbrTextureSet,
} from './proceduralTextures';

interface BiomeWeights {
  beach: number;
  cliffs: number;
  bridge: number;
  forest: number;
}

/** Precomputes smooth cosine-windowed biome blend weights for every track sample (no sharp terrain seams). */
function computeSmoothBiomeWeights(track: CoastalTrack, radius = 14): BiomeWeights[] {
  const n = track.samples.length;
  const out: BiomeWeights[] = new Array(n);

  for (let i = 0; i < n; i++) {
    let beach = 0;
    let cliffs = 0;
    let bridge = 0;
    let forest = 0;
    let wSum = 0;

    for (let k = -radius; k <= radius; k++) {
      const idx = (i + k + n) % n;
      const w = 0.5 + 0.5 * Math.cos((k / (radius + 1)) * Math.PI);
      const b: CoastalBiome = track.samples[idx].biome;
      if (b === 'beach_straight') beach += w;
      else if (b === 'amalfi_cliffs') cliffs += w;
      else if (b === 'ocean_bridge') bridge += w;
      else forest += w;
      wSum += w;
    }

    const inv = 1 / wSum;
    out[i] = {
      beach: beach * inv,
      cliffs: cliffs * inv,
      bridge: bridge * inv,
      forest: forest * inv,
    };
  }

  return out;
}

/** Builds a continuous closed-loop ribbon mesh along the track spline. */
function buildClosedRibbonGeometry(
  track: CoastalTrack,
  offsetLeft: number,
  offsetRight: number,
  yLeft: number,
  yRight: number,
  vRepeatPerMeter: number,
  uScale = 1
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let dist = 0;
  for (let i = 0; i <= count; i++) {
    const s = samples[i % count];
    if (i > 0) {
      dist += s.position.distanceTo(samples[(i - 1) % count].position);
    }

    const lx = s.position.x + s.right.x * offsetLeft;
    const ly = s.position.y + yLeft;
    const lz = s.position.z + s.right.z * offsetLeft;

    const rx = s.position.x + s.right.x * offsetRight;
    const ry = s.position.y + yRight;
    const rz = s.position.z + s.right.z * offsetRight;

    positions.push(lx, ly, lz, rx, ry, rz);
    const v = dist * vRepeatPerMeter;
    uvs.push(0, v, uScale, v);

    if (i < count) {
      const row = i * 2;
      indices.push(row, row + 1, row + 2);
      indices.push(row + 1, row + 3, row + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an extruded open-ended cross-section sweep strictly over a contiguous subset of track samples
 * (used for Amalfi ocean balustrades, bridge parapet barriers, and the solid box-girder viaduct soffit).
 */
function buildSweptProfileGeometry(
  track: CoastalTrack,
  sampleIndices: number[],
  profile: Array<[number, number]>,
  vRepeatPerMeter: number,
  uScale = 0.25
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pLen = profile.length;

  const profU: number[] = [0];
  for (let p = 1; p < pLen; p++) {
    const dl = profile[p][0] - profile[p - 1][0];
    const dy = profile[p][1] - profile[p - 1][1];
    profU.push(profU[p - 1] + Math.hypot(dl, dy) * uScale);
  }

  let dist = 0;
  for (let i = 0; i < sampleIndices.length; i++) {
    const s = track.samples[sampleIndices[i]];
    if (i > 0) {
      dist += s.position.distanceTo(track.samples[sampleIndices[i - 1]].position);
    }
    const v = dist * vRepeatPerMeter;

    for (let p = 0; p < pLen; p++) {
      const [lat, yOff] = profile[p];
      positions.push(
        s.position.x + s.right.x * lat,
        s.position.y + yOff,
        s.position.z + s.right.z * lat
      );
      uvs.push(profU[p], v);
    }

    if (i < sampleIndices.length - 1) {
      for (let p = 0; p < pLen - 1; p++) {
        const a = i * pLen + p;
        const b = a + 1;
        const c = (i + 1) * pLen + p;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Collects contiguous index runs for either bridge or non-bridge spans (handling wrap-around seamlessly). */
function collectBiomeRuns(
  track: CoastalTrack,
  predicate: (b: CoastalBiome) => boolean
): number[][] {
  const n = track.samples.length;
  const runs: number[][] = [];
  let current: number[] = [];

  for (let i = 0; i < n; i++) {
    if (predicate(track.samples[i].biome)) {
      current.push(i);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    runs.push(current);
  }

  if (runs.length > 1 && predicate(track.samples[0].biome) && predicate(track.samples[n - 1].biome)) {
    const last = runs.pop()!;
    runs[0] = [...last, ...runs[0]];
  } else if (runs.length === 1 && runs[0].length === n) {
    runs[0].push(0);
  }

  return runs;
}

/**
 * Computes a strictly bridge-interior open-water dip factor `bridgeDip ∈ [0, 1]` for every sample:
 * - Outside `ocean_bridge`: strictly `0` (road curb & rocky headlands remain 100% flush right up to abutments).
 * - First/last ~14 samples (~105m) inside the bridge: smoothly ramps `0 -> 1` and `1 -> 0` underneath
 *   the concrete box-girder viaduct so rocky headlands slope naturally into the sea directly beneath the deck.
 * - Across the entire ~2.0 km central span: strictly `1.0` so EVERY terrain ring stays below `y = -6.8m`
 *   and real planar-reflection ocean flows completely unobstructed underneath & on BOTH sides.
 */
function computeBridgeWaterDip(track: CoastalTrack, rampSamples = 14): Float32Array {
  const n = track.samples.length;
  const dip = new Float32Array(n);
  const runs = collectBiomeRuns(track, (b) => b === 'ocean_bridge');

  for (const run of runs) {
    const len = run.length;
    for (let k = 0; k < len; k++) {
      const distFromEdge = Math.min(k, len - 1 - k);
      const t = THREE.MathUtils.clamp(distFromEdge / Math.max(rampSamples, 1), 0, 1);
      dip[run[k]] = t * t * (3 - 2 * t);
    }
  }
  return dip;
}

/**
 * Rich 10-Ring Sculpted Inland Cliff & Valley Ribbon (`+right` side, climbing up to 75m).
 * Vertex colors are calibrated as bright photographic multipliers for real Poly Haven `cliff_side`
 * so the real scanned limestone/rock detail stays luminous and natural (never double-darkened!).
 */
function buildTenRingInlandCliffGeometry(
  track: CoastalTrack,
  weights: BiomeWeights[],
  bridgeDips: Float32Array
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;

  const ringOffsets = [0, 1.3, 4.4, 11.5, 21.5, 33.5, 48.0, 65.0, 85.0, 110.0];
  const beachRise = [0.14, 1.6, 2.3, 6.8, 10.2, 17.5, 25.0, 35.0, 44.0, 52.0];
  const cliffRise = [0.16, 3.3, 4.2, 13.5, 17.0, 30.5, 40.0, 54.0, 65.5, 75.0];
  const forestRise = [0.15, 2.6, 3.6, 11.2, 16.0, 27.0, 37.5, 50.0, 62.0, 72.5];
  const ringCount = ringOffsets.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Calibrated pastel vertex tint multipliers tailored for real photoscanned `cliff_side/diffuse.jpg`
  const sandstoneCurbCol = new THREE.Color('#f4ead8');
  const rockSunlitCol = new THREE.Color('#faf2e4');
  const rockFractureCol = new THREE.Color('#dfd0bc');
  const villaTerraceCol = new THREE.Color('#d3dab8');
  const alpineEmeraldCol = new THREE.Color('#97bc7c');
  const pineForestCol = new THREE.Color('#80ab6e');
  const underwaterCol = new THREE.Color('#8ea9a6');
  const tmpCol = new THREE.Color();

  let dist = 0;
  for (let i = 0; i <= count; i++) {
    const idx = i % count;
    const s = samples[idx];
    const w = weights[idx];
    const bridgeDip = bridgeDips[idx];
    if (i > 0) dist += s.position.distanceTo(samples[(i - 1) % count].position);

    const baseOffset = HALF_ROAD_WIDTH + SHOULDER_WIDTH;
    const nonBridgeSum = Math.max(w.beach + w.cliffs + w.forest, 0.0001);
    const nbBeach = w.beach / nonBridgeSum;
    const nbCliff = w.cliffs / nonBridgeSum;
    const nbForest = w.forest / nonBridgeSum;

    for (let r = 0; r < ringCount; r++) {
      const extra = ringOffsets[r];
      const lat = baseOffset + extra;
      const wx = s.position.x + s.right.x * lat;
      const wz = s.position.z + s.right.z * lat;
      const u = r / (ringCount - 1);

      const baseLandRise =
        beachRise[r] * nbBeach + cliffRise[r] * nbCliff + forestRise[r] * nbForest;

      const macroRidge = 0.86 + Math.sin(s.t * Math.PI * 10.0) * 0.14;
      const ledgeFracture =
        r <= 2
          ? 0
          : (Math.sin(dist * 0.022 + r * 1.05) * 3.1 +
              Math.abs(Math.cos(dist * 0.058 - r * 1.65)) * 2.2 -
              1.1 +
              Math.sin(dist * 0.125 + r * 2.4) * 0.75) *
            THREE.MathUtils.smoothstep(r, 2, 5);

      const terraceFlatten = r === 4 ? 0.55 : 1.0;
      const landY =
        s.position.y + baseLandRise * (r <= 2 ? 1.0 : macroRidge) + ledgeFracture * terraceFlatten;

      const bayFloorY = THREE.MathUtils.lerp(-6.8, -9.4, Math.pow(Math.max(0.001, u), 0.75));
      const wy = THREE.MathUtils.lerp(landY, bayFloorY, bridgeDip);

      positions.push(wx, wy, wz);
      // Physical-scale UVs (~16m per Poly Haven `cliff_side` 1K tile) for crisp natural limestone strata
      uvs.push((extra + Math.max(0, wy - s.position.y)) * 0.062, dist * 0.052);

      if (bridgeDip > 0.65) {
        tmpCol.copy(underwaterCol);
      } else if (r <= 2) {
        tmpCol.copy(sandstoneCurbCol);
      } else if (r === 3 || r === 5) {
        const strataVar = Math.sin(dist * 0.045 + r * 1.8) * 0.5 + 0.5;
        tmpCol.copy(rockSunlitCol).lerp(rockFractureCol, strataVar * 0.6);
      } else if (r === 4) {
        tmpCol.copy(rockSunlitCol).lerp(villaTerraceCol, 0.5 + nbForest * 0.25);
      } else {
        const grassMix = THREE.MathUtils.smoothstep(u, 0.54, 0.88);
        const targetGrass = nbForest > 0.45 ? pineForestCol : alpineEmeraldCol;
        tmpCol.copy(rockFractureCol).lerp(targetGrass, grassMix);
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }

    if (i < count) {
      for (let r = 0; r < ringCount - 1; r++) {
        const a = i * ringCount + r;
        const b = a + 1;
        const c = (i + 1) * ringCount + r;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-ring Ocean-Side Shoreline, Amalfi Coves & Bridge Open-Water Seabed (`-right` side).
 * Paired with real Poly Haven `coast_sand_01` PBR textures using luminous photographic vertex tinting.
 */
function buildOceanShoreGeometry(
  track: CoastalTrack,
  weights: BiomeWeights[],
  bridgeDips: Float32Array
): THREE.BufferGeometry {
  const samples = track.samples;
  const count = samples.length;
  const ringOffsets = [0, 3.0, 8.5, 17.0, 29.0, 44.0, 62.0, 82.0, 102.0];
  const ringCount = ringOffsets.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Luminous photographic multipliers for real `coast_sand_01/diffuse.jpg`
  const drySandCol = new THREE.Color('#fff6e8');
  const wetSandCol = new THREE.Color('#cbb699');
  const turquoiseShoalCol = new THREE.Color('#8bb8b4');
  const cliffOchreCol = new THREE.Color('#e2c9aa');
  const darkTideRockCol = new THREE.Color('#95897d');
  const tmpCol = new THREE.Color();

  let dist = 0;
  for (let i = 0; i <= count; i++) {
    const idx = i % count;
    const s = samples[idx];
    const w = weights[idx];
    const bridgeDip = bridgeDips[idx];
    if (i > 0) dist += s.position.distanceTo(samples[(i - 1) % count].position);

    const baseOffset = HALF_ROAD_WIDTH + SHOULDER_WIDTH;
    const cliffFactor = THREE.MathUtils.clamp(
      w.cliffs * 0.95 + w.forest * 0.55 + THREE.MathUtils.smoothstep(s.elevation, 5.5, 14.0) * 0.35,
      0,
      1
    );

    for (let r = 0; r < ringCount; r++) {
      const extra = ringOffsets[r];
      const lat = -(baseOffset + extra);
      const wx = s.position.x + s.right.x * lat;
      const wz = s.position.z + s.right.z * lat;
      const u = r / (ringCount - 1);

      const beachY = THREE.MathUtils.lerp(
        s.position.y - 0.06,
        -5.6,
        Math.pow(Math.max(0.001, u), 0.92)
      );
      const coveNoise =
        r > 0 && r < ringCount - 1
          ? (Math.sin(dist * 0.036 + r * 1.4) * 1.2 + Math.cos(dist * 0.085 - r * 1.9) * 0.6) *
            cliffFactor
          : 0;
      const cliffY =
        THREE.MathUtils.lerp(
          s.position.y - 0.08,
          -7.2,
          Math.pow(Math.max(0.001, u), 0.44)
        ) + coveNoise;

      const landShoreY = THREE.MathUtils.lerp(beachY, cliffY, cliffFactor);
      const bridgeSeabedY = THREE.MathUtils.lerp(-6.8, -9.6, Math.pow(Math.max(0.001, u), 0.75));
      const wy = THREE.MathUtils.lerp(landShoreY, bridgeSeabedY, bridgeDip);

      positions.push(wx, wy, wz);
      uvs.push(extra * 0.085, dist * 0.068);

      if (bridgeDip > 0.6) {
        tmpCol.copy(turquoiseShoalCol);
      } else if (cliffFactor > 0.45 && wy > 0.7) {
        const tideWet = THREE.MathUtils.smoothstep(wy, 3.2, 0.7);
        tmpCol
          .copy(cliffOchreCol)
          .lerp(drySandCol, 1 - cliffFactor)
          .lerp(darkTideRockCol, tideWet * 0.42);
      } else if (wy < -0.7) {
        const deepMix = THREE.MathUtils.smoothstep(wy, -0.7, -4.5);
        tmpCol.copy(wetSandCol).lerp(turquoiseShoalCol, deepMix);
      } else {
        const wetMix = THREE.MathUtils.smoothstep(wy, 1.5, -0.35);
        tmpCol.copy(drySandCol).lerp(wetSandCol, wetMix);
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }

    if (i < count) {
      for (let r = 0; r < ringCount - 1; r++) {
        const a = i * ringCount + r;
        const b = a + 1;
        const c = (i + 1) * ringCount + r;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Spline-SAFE Central Multi-Peak Mountain Range strictly INSIDE the 10.5 km loop.
 * Wired with real Poly Haven `aerial_grass_rock` PBR (`map`, `normalMap`, `roughnessMap`, `aoMap`).
 * Enforces `clearance = near.lateralOffset - 75 > 0` (+ 230m turquoise bay-inlet carve behind `ocean_bridge`)
 * guaranteeing ZERO road/camera clipping while rising up to ~224m across 4 alpine summits!
 */
function buildSafeCentralMountainRange(
  track: CoastalTrack,
  weights: BiomeWeights[],
  alpinePbr: PbrTextureSet
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(2460, 4180, 112, 178);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const uvs = geo.attributes.uv;
  const nSamples = track.samples.length;

  const peaks: Array<{ x: number; z: number; rx: number; rz: number; height: number }> = [
    { x: 90, z: 860, rx: 560, rz: 660, height: 182 }, // Mount Aurelia (~224m main summit)
    { x: -340, z: 1180, rx: 520, rz: 520, height: 156 }, // Amalfi High Ridge
    { x: 220, z: -260, rx: 540, rz: 620, height: 162 }, // Emerald Spine Peak
    { x: -160, z: -1020, rx: 580, rz: 540, height: 148 }, // Sakura South Peak
  ];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - 180;
    const z = pos.getZ(i) + 80;
    pos.setX(i, x);
    pos.setZ(i, z);
    // ~45m macro tile scale for Poly Haven aerial drone scan `aerial_grass_rock`
    uvs.setXY(i, x * 0.022, z * 0.022);

    const near = track.getNearestRoadInfo(x, z);
    const wIdx = Math.floor((((near.t % 1) + 1) % 1) * nSamples) % nSamples;
    const bridgeW = weights[wIdx].bridge;

    const extraBayClearance = THREE.MathUtils.smoothstep(bridgeW, 0.05, 0.65) * 230;
    const clearance = near.lateralOffset - (75 + extraBayClearance);

    if (clearance <= 0) {
      pos.setY(i, -14.0);
    } else {
      const ramp = THREE.MathUtils.smoothstep(clearance, 0, 210);

      let peakMass = 0;
      for (const pk of peaks) {
        const dx = (x - pk.x) / pk.rx;
        const dz = (z - pk.z) / pk.rz;
        const d2 = dx * dx + dz * dz;
        if (d2 < 3.6) {
          peakMass = Math.max(peakMass, pk.height * Math.exp(-d2 * 1.18));
        }
      }

      const r1 =
        1 - Math.abs(Math.sin(x * 0.0048 + z * 0.0031) * Math.cos(x * 0.0036 - z * 0.0044));
      const r2 = 1 - Math.abs(Math.sin(x * 0.0125 - z * 0.0092 + 1.1));
      const r3 = Math.sin(x * 0.024 + z * 0.021) * 0.5 + 0.5;
      const ridgeDetail = r1 * 44 + r2 * 22 + r3 * 8;

      const baseRise = near.point.y + 18 + ramp * (52 + peakMass * 0.92 + ridgeDetail * 0.68);
      const edgeBlend = THREE.MathUtils.smoothstep(clearance, 0, 48);
      const wy = THREE.MathUtils.lerp(near.point.y - 8, Math.min(224, baseRise), edgeBlend);
      pos.setY(i, wy);
    }
  }

  geo.computeVertexNormals();

  // Calibrated luminous vertex multipliers for real photoscanned `aerial_grass_rock/diffuse.jpg`
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const valleyPineCol = new THREE.Color('#a8c49a');
  const midEmeraldCol = new THREE.Color('#d2e2be');
  const cliffLimestoneCol = new THREE.Color('#ece0ce');
  const alpineSummitCol = new THREE.Color('#f6f1e8');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = norm.getY(i);

    if (y < 0) {
      tmpCol.copy(valleyPineCol);
    } else {
      const elevMid = THREE.MathUtils.smoothstep(y, 28, 120);
      const elevHigh = THREE.MathUtils.smoothstep(y, 138, 205);
      const steepRock = THREE.MathUtils.smoothstep(ny, 0.86, 0.58);

      tmpCol
        .copy(valleyPineCol)
        .lerp(midEmeraldCol, elevMid * 0.72)
        .lerp(cliffLimestoneCol, steepRock * 0.74)
        .lerp(alpineSummitCol, elevHigh * 0.82);
    }

    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    map: alpinePbr.map,
    normalMap: alpinePbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: alpinePbr.roughnessMap,
    aoMap: alpinePbr.aoMap,
    aoMapIntensity: 0.72,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.01,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'CentralAlpineMountainRange';
  return mesh;
}

/**
 * Builds a sculpted multi-peak ridged distant headland / alpine mountain chain mesh.
 */
function buildSculptedMountainChainGeometry(
  arcLength: number,
  depth: number,
  maxHeight: number,
  seed: number,
  baseColorHex: string,
  ridgeColorHex: string
): THREE.BufferGeometry {
  const segX = 36;
  const segZ = 10;
  const geo = new THREE.PlaneGeometry(arcLength, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(baseColorHex);
  const ridgeCol = new THREE.Color(ridgeColorHex);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const u = x / (arcLength * 0.5);
    const v = z / (depth * 0.5);

    const alongEnv = Math.pow(Math.max(0, 1 - u * u), 1.15);
    const acrossEnv = Math.pow(Math.max(0, 1 - v * v), 1.35);

    const p1 = Math.sin((u * 2.4 + seed) * Math.PI) * 0.5 + 0.5;
    const p2 = 1 - Math.abs(Math.sin((u * 5.2 - seed * 1.7) * Math.PI));
    const crag = Math.sin(u * 19.0 + v * 7.0 + seed * 4.0) * 0.08;
    const heightNorm = THREE.MathUtils.clamp(
      alongEnv * acrossEnv * (0.48 + p1 * 0.34 + p2 * 0.32 + crag),
      0,
      1.15
    );

    const arcBendZ = u * u * depth * 0.36;
    const y = -18 + heightNorm * maxHeight;
    pos.setXYZ(i, x, y, z + arcBendZ);

    const hGrad = THREE.MathUtils.smoothstep(y, 0, maxHeight * 0.85);
    tmpCol.copy(baseCol).lerp(ridgeCol, hGrad);
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-layered distant coastal mountain ranges for true Forza Horizon panoramic depth:
 * - Layer 1 (2450m–3180m): Mid-distance sunlit emerald coastal headlands & outer bay peninsulas
 * - Layer 2 (3500m–4750m): Monumental far hazy blue-violet alpine horizon silhouettes
 */
function createDistantMountainRanges(disposables: Array<{ dispose: () => void }>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'MultiLayerDistantMountains';

  const midMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
  });

  const farMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
  });

  const midChains: Array<[number, number, number, number, number, number, number]> = [
    [-650, 3180, 0.14, 2100, 920, 290, 1.1],
    [2620, 2260, -0.82, 1850, 820, 250, 2.3],
    [-2780, 1420, 1.38, 1950, 860, 315, 3.7],
    [-2640, -1340, 2.08, 1900, 840, 285, 4.9],
    [120, -3150, 3.06, 2200, 900, 275, 6.2],
    [2750, -1620, -2.35, 1750, 780, 240, 7.4],
  ];

  midChains.forEach(([x, z, rotY, len, dep, h, seed]) => {
    const geo = buildSculptedMountainChainGeometry(len, dep, h, seed, '#3d584d', '#6d7c74');
    const mesh = new THREE.Mesh(geo, midMat);
    mesh.position.set(x, 0, z);
    mesh.rotation.y = rotY;
    group.add(mesh);
    disposables.push(geo);
  });

  const farChains: Array<[number, number, number, number, number, number, number]> = [
    [450, 4480, -0.08, 3400, 1300, 560, 11.2],
    [-3150, 3380, 0.72, 3100, 1250, 590, 13.6],
    [-4280, -150, 1.58, 3300, 1280, 540, 15.1],
    [-2850, -3620, 2.42, 3000, 1220, 510, 17.8],
    [1350, -4220, -2.92, 3200, 1250, 490, 19.4],
    [4180, 920, -1.36, 3000, 1200, 460, 21.5],
  ];

  farChains.forEach(([x, z, rotY, len, dep, h, seed]) => {
    const geo = buildSculptedMountainChainGeometry(len, dep, h, seed, '#506782', '#7e93ad');
    const mesh = new THREE.Mesh(geo, farMat);
    mesh.position.set(x, 0, z);
    mesh.rotation.y = rotY;
    group.add(mesh);
    disposables.push(geo);
  });

  disposables.push(midMat, farMat);
  return group;
}

/**
 * Builds the complete ~10.5 km Forza Coastal terrain, highway road, stone curbs,
 * Amalfi ocean balustrades, monumental `ocean_bridge` viaduct + piers, 10-ring inland cliffs,
 * spline-SAFE 224m central alpine mountain range, ocean beaches/coves, and distant mountain horizons.
 * Powered by progressive 1K Poly Haven CC0 photoscanned PBR textures (`asphalt_02`, `cliff_side`,
 * `aerial_grass_rock`, `coast_sand_01`, `byzantine_stone_wall`) with zero black-flash fallback!
 */
export function createCoastalTerrain(
  track: CoastalTrack,
  cliffPbr: PbrTextureSet,
  sandPbr: PbrTextureSet,
  asphaltPbr: PbrTextureSet
): { root: THREE.Group; dispose: () => void } {
  const root = new THREE.Group();
  root.name = 'CoastalMultiBiomeTerrain';
  const disposables: Array<{ dispose: () => void }> = [];

  const weights = computeSmoothBiomeWeights(track, 14);
  const bridgeDips = computeBridgeWaterDip(track, 14);

  // Real Poly Haven `byzantine_stone_wall` & `aerial_grass_rock` PBR sets owned & disposed here
  const stonePbr = createStoneMasonryPbr();
  const alpinePbr = createAlpineGrassRockPbr();
  disposables.push(stonePbr, alpinePbr);

  // -------------------------------------------------------------------------
  // 1. HIGHWAY ASPHALT SURFACE (`asphalt_02` + weathered highway markings)
  // -------------------------------------------------------------------------
  const roadGeo = buildClosedRibbonGeometry(track, -HALF_ROAD_WIDTH, HALF_ROAD_WIDTH, 0, 0, 1 / 28);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltPbr.map,
    normalMap: asphaltPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: asphaltPbr.roughnessMap,
    aoMap: asphaltPbr.aoMap,
    aoMapIntensity: 0.65,
    roughness: 0.96,
    metalness: 0.02,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = 'CoastalHighwayAsphalt';
  roadMesh.receiveShadow = true;
  root.add(roadMesh);
  disposables.push(roadGeo, roadMat);

  // -------------------------------------------------------------------------
  // 2. WEATHERED BYZANTINE/AMALFI STONE SIDEWALKS & CURBS (`byzantine_stone_wall`)
  // -------------------------------------------------------------------------
  const stoneCurbMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: stonePbr.roughnessMap,
    aoMap: stonePbr.aoMap,
    aoMapIntensity: 0.72,
    color: '#efe5d4',
    roughness: 0.95,
    metalness: 0.02,
  });
  const leftCurbGeo = buildClosedRibbonGeometry(
    track,
    -(HALF_ROAD_WIDTH + SHOULDER_WIDTH),
    -HALF_ROAD_WIDTH,
    0.14,
    0.02,
    1 / 6,
    1.15
  );
  const rightCurbGeo = buildClosedRibbonGeometry(
    track,
    HALF_ROAD_WIDTH,
    HALF_ROAD_WIDTH + SHOULDER_WIDTH,
    0.02,
    0.18,
    1 / 6,
    1.15
  );
  const leftCurb = new THREE.Mesh(leftCurbGeo, stoneCurbMat);
  const rightCurb = new THREE.Mesh(rightCurbGeo, stoneCurbMat);
  leftCurb.receiveShadow = true;
  rightCurb.receiveShadow = true;
  root.add(leftCurb, rightCurb);
  disposables.push(leftCurbGeo, rightCurbGeo, stoneCurbMat);

  // -------------------------------------------------------------------------
  // 3. ARCHITECTURAL AMALFI OCEAN BALUSTRADE (`byzantine_stone_wall`, non-bridge runs)
  // -------------------------------------------------------------------------
  const balustradeMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: stonePbr.roughnessMap,
    aoMap: stonePbr.aoMap,
    aoMapIntensity: 0.7,
    color: '#f8efe0',
    roughness: 0.92,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });

  const nonBridgeRuns = collectBiomeRuns(track, (b) => b !== 'ocean_bridge');
  const oceanPlinthProfile: Array<[number, number]> = [
    [-(GUARDRAIL_OFFSET + 0.34), 0.06],
    [-(GUARDRAIL_OFFSET + 0.34), 0.36],
    [-GUARDRAIL_OFFSET, 0.36],
    [-GUARDRAIL_OFFSET, 0.06],
  ];
  const oceanCapProfile: Array<[number, number]> = [
    [-(GUARDRAIL_OFFSET + 0.38), 0.98],
    [-(GUARDRAIL_OFFSET + 0.38), 1.14],
    [-(GUARDRAIL_OFFSET - 0.04), 1.14],
    [-(GUARDRAIL_OFFSET - 0.04), 0.98],
  ];
  const oceanMidRailProfile: Array<[number, number]> = [
    [-(GUARDRAIL_OFFSET + 0.24), 0.64],
    [-(GUARDRAIL_OFFSET + 0.24), 0.74],
    [-(GUARDRAIL_OFFSET + 0.08), 0.74],
    [-(GUARDRAIL_OFFSET + 0.08), 0.64],
  ];

  const nonBridgeSampleIndices: number[] = [];
  for (const run of nonBridgeRuns) {
    if (run.length < 2) continue;
    for (const idx of run) nonBridgeSampleIndices.push(idx);

    const plinthGeo = buildSweptProfileGeometry(track, run, oceanPlinthProfile, 1 / 5, 0.45);
    const capGeo = buildSweptProfileGeometry(track, run, oceanCapProfile, 1 / 5, 0.45);
    const midGeo = buildSweptProfileGeometry(track, run, oceanMidRailProfile, 1 / 5, 0.45);
    const plinthMesh = new THREE.Mesh(plinthGeo, balustradeMat);
    const capMesh = new THREE.Mesh(capGeo, balustradeMat);
    const midMesh = new THREE.Mesh(midGeo, balustradeMat);
    plinthMesh.receiveShadow = true;
    root.add(plinthMesh, capMesh, midMesh);
    disposables.push(plinthGeo, capGeo, midGeo);
  }

  const postGeo = new THREE.BoxGeometry(0.26, 0.96, 0.28);
  const postInst = new THREE.InstancedMesh(postGeo, balustradeMat, nonBridgeSampleIndices.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < nonBridgeSampleIndices.length; i++) {
    const s = track.samples[nonBridgeSampleIndices[i]];
    dummy.position.set(
      s.position.x - s.right.x * (GUARDRAIL_OFFSET + 0.16),
      s.position.y + 0.54,
      s.position.z - s.right.z * (GUARDRAIL_OFFSET + 0.16)
    );
    dummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z), 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    postInst.setMatrixAt(i, dummy.matrix);
  }
  postInst.instanceMatrix.needsUpdate = true;
  root.add(postInst);
  disposables.push(postGeo, balustradeMat);

  // -------------------------------------------------------------------------
  // 4. MONUMENTAL `ocean_bridge` VIADUCT (`byzantine_stone_wall` clad piers & parapets)
  // -------------------------------------------------------------------------
  const bridgeConcreteMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: stonePbr.roughnessMap,
    aoMap: stonePbr.aoMap,
    aoMapIntensity: 0.72,
    color: '#e8e0d4',
    roughness: 0.92,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const bridgeSteelRailMat = new THREE.MeshStandardMaterial({
    color: '#c9cfd6',
    roughness: 0.36,
    metalness: 0.78,
    side: THREE.DoubleSide,
  });
  const wetPierBaseMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: stonePbr.roughnessMap,
    aoMap: stonePbr.aoMap,
    aoMapIntensity: 0.8,
    color: '#9a9e98',
    roughness: 0.78,
    metalness: 0.05,
  });

  const bridgeRuns = collectBiomeRuns(track, (b) => b === 'ocean_bridge');
  const pierMatricesCap: THREE.Matrix4[] = [];
  const pierMatricesCol: THREE.Matrix4[] = [];
  const pierMatricesBase: THREE.Matrix4[] = [];
  const bridgePostMatrices: THREE.Matrix4[] = [];

  for (const run of bridgeRuns) {
    if (run.length < 4) continue;

    const n = track.samples.length;
    const extendedRun = [
      (run[0] - 2 + n) % n,
      (run[0] - 1 + n) % n,
      ...run,
      (run[run.length - 1] + 1) % n,
      (run[run.length - 1] + 2) % n,
    ];

    const deckSoffitProfile: Array<[number, number]> = [
      [-(HALF_ROAD_WIDTH + SHOULDER_WIDTH + 0.35), 0.14],
      [-(HALF_ROAD_WIDTH + SHOULDER_WIDTH + 0.35), -0.68],
      [-(HALF_ROAD_WIDTH + 1.2), -1.15],
      [-(HALF_ROAD_WIDTH - 1.6), -2.55],
      [HALF_ROAD_WIDTH - 1.6, -2.55],
      [HALF_ROAD_WIDTH + 1.2, -1.15],
      [HALF_ROAD_WIDTH + SHOULDER_WIDTH + 0.35, -0.68],
      [HALF_ROAD_WIDTH + SHOULDER_WIDTH + 0.35, 0.18],
    ];
    const soffitGeo = buildSweptProfileGeometry(track, extendedRun, deckSoffitProfile, 1 / 10, 0.24);
    const soffitMesh = new THREE.Mesh(soffitGeo, bridgeConcreteMat);
    soffitMesh.receiveShadow = true;
    root.add(soffitMesh);
    disposables.push(soffitGeo);

    const leftParapetProfile: Array<[number, number]> = [
      [-(GUARDRAIL_OFFSET + 0.55), 0.1],
      [-(GUARDRAIL_OFFSET + 0.55), 0.96],
      [-(GUARDRAIL_OFFSET + 0.08), 0.96],
      [-GUARDRAIL_OFFSET, 0.38],
      [-(GUARDRAIL_OFFSET - 0.15), 0.04],
    ];
    const rightParapetProfile: Array<[number, number]> = [
      [GUARDRAIL_OFFSET - 0.15, 0.04],
      [GUARDRAIL_OFFSET, 0.38],
      [GUARDRAIL_OFFSET + 0.08, 0.96],
      [GUARDRAIL_OFFSET + 0.55, 0.96],
      [GUARDRAIL_OFFSET + 0.55, 0.1],
    ];
    const leftParapetGeo = buildSweptProfileGeometry(track, extendedRun, leftParapetProfile, 1 / 6, 0.45);
    const rightParapetGeo = buildSweptProfileGeometry(track, extendedRun, rightParapetProfile, 1 / 6, 0.45);
    const leftParapet = new THREE.Mesh(leftParapetGeo, bridgeConcreteMat);
    const rightParapet = new THREE.Mesh(rightParapetGeo, bridgeConcreteMat);
    leftParapet.receiveShadow = true;
    rightParapet.receiveShadow = true;
    root.add(leftParapet, rightParapet);
    disposables.push(leftParapetGeo, rightParapetGeo);

    const leftSteelProfile: Array<[number, number]> = [
      [-(GUARDRAIL_OFFSET + 0.38), 1.28],
      [-(GUARDRAIL_OFFSET + 0.38), 1.38],
      [-(GUARDRAIL_OFFSET + 0.24), 1.38],
      [-(GUARDRAIL_OFFSET + 0.24), 1.28],
    ];
    const rightSteelProfile: Array<[number, number]> = [
      [GUARDRAIL_OFFSET + 0.24, 1.28],
      [GUARDRAIL_OFFSET + 0.24, 1.38],
      [GUARDRAIL_OFFSET + 0.38, 1.38],
      [GUARDRAIL_OFFSET + 0.38, 1.28],
    ];
    const leftSteelGeo = buildSweptProfileGeometry(track, extendedRun, leftSteelProfile, 1 / 8, 0.6);
    const rightSteelGeo = buildSweptProfileGeometry(track, extendedRun, rightSteelProfile, 1 / 8, 0.6);
    root.add(
      new THREE.Mesh(leftSteelGeo, bridgeSteelRailMat),
      new THREE.Mesh(rightSteelGeo, bridgeSteelRailMat)
    );
    disposables.push(leftSteelGeo, rightSteelGeo);

    for (let k = 0; k < extendedRun.length; k += 2) {
      const s = track.samples[extendedRun[k]];
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      for (const side of [-1, 1]) {
        const lat = side * (GUARDRAIL_OFFSET + 0.31);
        dummy.position.set(
          s.position.x + s.right.x * lat,
          s.position.y + 1.14,
          s.position.z + s.right.z * lat
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bridgePostMatrices.push(dummy.matrix.clone());
      }
    }

    for (let k = 3; k < run.length - 3; k += 8) {
      const s = track.samples[run[k]];
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      const soffitY = s.position.y - 2.4;

      dummy.position.set(s.position.x, soffitY - 1.15, s.position.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pierMatricesCap.push(dummy.matrix.clone());

      const colBottom = -10.0;
      const colTop = soffitY - 1.8;
      const colHeight = Math.max(4, colTop - colBottom);
      const colCenterY = colBottom + colHeight * 0.5;

      for (const lateral of [-5.8, 5.8]) {
        dummy.position.set(
          s.position.x + s.right.x * lateral,
          colCenterY,
          s.position.z + s.right.z * lateral
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, colHeight, 1);
        dummy.updateMatrix();
        pierMatricesCol.push(dummy.matrix.clone());

        dummy.position.set(
          s.position.x + s.right.x * lateral,
          -0.4,
          s.position.z + s.right.z * lateral
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pierMatricesBase.push(dummy.matrix.clone());
      }
    }

    const abutmentGeo = new THREE.BoxGeometry(31, 32, 16);
    disposables.push(abutmentGeo);
    for (const endIdx of [run[0], run[run.length - 1]]) {
      const s = track.samples[endIdx];
      const abut = new THREE.Mesh(abutmentGeo, bridgeConcreteMat);
      abut.position.set(s.position.x, s.position.y - 17.6, s.position.z);
      abut.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
      abut.receiveShadow = true;
      root.add(abut);
    }
  }

  if (pierMatricesCap.length > 0) {
    const capGeo = new THREE.BoxGeometry(20.5, 2.3, 3.8);
    const colGeo = new THREE.CylinderGeometry(1.45, 1.85, 1.0, 6);
    const baseGeo = new THREE.CylinderGeometry(2.35, 2.85, 4.8, 6);
    const stanchionGeo = new THREE.BoxGeometry(0.12, 0.42, 0.14);

    const capInst = new THREE.InstancedMesh(capGeo, bridgeConcreteMat, pierMatricesCap.length);
    const colInst = new THREE.InstancedMesh(colGeo, bridgeConcreteMat, pierMatricesCol.length);
    const baseInst = new THREE.InstancedMesh(baseGeo, wetPierBaseMat, pierMatricesBase.length);
    const stanchionInst = new THREE.InstancedMesh(
      stanchionGeo,
      bridgeSteelRailMat,
      bridgePostMatrices.length
    );

    pierMatricesCap.forEach((m, i) => capInst.setMatrixAt(i, m));
    pierMatricesCol.forEach((m, i) => colInst.setMatrixAt(i, m));
    pierMatricesBase.forEach((m, i) => baseInst.setMatrixAt(i, m));
    bridgePostMatrices.forEach((m, i) => stanchionInst.setMatrixAt(i, m));

    capInst.instanceMatrix.needsUpdate = true;
    colInst.instanceMatrix.needsUpdate = true;
    baseInst.instanceMatrix.needsUpdate = true;
    stanchionInst.instanceMatrix.needsUpdate = true;

    root.add(capInst, colInst, baseInst, stanchionInst);
    disposables.push(capGeo, colGeo, baseGeo, stanchionGeo);
  }
  disposables.push(bridgeConcreteMat, bridgeSteelRailMat, wetPierBaseMat);

  // -------------------------------------------------------------------------
  // 5. 10-RING SCULPTED INLAND CLIFFS (`cliff_side` PBR)
  // -------------------------------------------------------------------------
  const cliffMat = new THREE.MeshStandardMaterial({
    map: cliffPbr.map,
    normalMap: cliffPbr.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: cliffPbr.roughnessMap,
    aoMap: cliffPbr.aoMap,
    aoMapIntensity: 0.75,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.02,
  });
  const inlandCliffGeo = buildTenRingInlandCliffGeometry(track, weights, bridgeDips);
  const inlandCliffMesh = new THREE.Mesh(inlandCliffGeo, cliffMat);
  inlandCliffMesh.name = 'SculptedTenRingInlandCliffs';
  inlandCliffMesh.receiveShadow = true;
  root.add(inlandCliffMesh);
  disposables.push(inlandCliffGeo, cliffMat);

  // -------------------------------------------------------------------------
  // 6. SPLINE-SAFE CENTRAL 224m MULTI-PEAK ALPINE MOUNTAINS (`aerial_grass_rock` PBR)
  // -------------------------------------------------------------------------
  const centralMountains = buildSafeCentralMountainRange(track, weights, alpinePbr);
  root.add(centralMountains);
  disposables.push(centralMountains.geometry, centralMountains.material as THREE.Material);

  // -------------------------------------------------------------------------
  // 7. OCEAN-SIDE GOLDEN BEACHES & AMALFI COVES (`coast_sand_01` PBR)
  // -------------------------------------------------------------------------
  const shoreMat = new THREE.MeshStandardMaterial({
    map: sandPbr.map,
    normalMap: sandPbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: sandPbr.roughnessMap,
    aoMap: sandPbr.aoMap,
    aoMapIntensity: 0.65,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });
  const shoreGeo = buildOceanShoreGeometry(track, weights, bridgeDips);
  const shoreMesh = new THREE.Mesh(shoreGeo, shoreMat);
  shoreMesh.name = 'OceanShoreAndCoves';
  shoreMesh.receiveShadow = true;
  root.add(shoreMesh);
  disposables.push(shoreGeo, shoreMat);

  // -------------------------------------------------------------------------
  // 8. MULTI-LAYERED DISTANT COASTAL MOUNTAIN RANGES (2450m .. 4750m)
  // -------------------------------------------------------------------------
  const distantMountains = createDistantMountainRanges(disposables);
  root.add(distantMountains);

  return {
    root,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
