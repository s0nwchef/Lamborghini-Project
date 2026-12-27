import * as THREE from 'three';
import {
  CoastalTrack,
  HALF_ROAD_WIDTH,
  SHOULDER_WIDTH,
  type CoastalBiome,
  type TrackSample,
} from './coastalTrack';
import {
  createSkyscraperFacadeTexture,
  createStoneMasonryPbr,
  createTimberPbr,
  mulberry32,
  type PbrTextureSet,
} from './proceduralTextures';
import type { CoastalPropsController } from './coastalFoliageAndProps';
import type { TimeOfDayPreset } from '../types';

type Disposable = { dispose: () => void };

/** Safe non-negative power helper so fractional exponents never produce NaN. */
function safePow(base: number, exp: number): number {
  return Math.pow(Math.max(0, base), exp);
}

/**
 * Merges an array of BufferGeometries into a single draw-call geometry,
 * preserving position, normal, optional uv, and optional vertex color.
 */
function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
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

/** Collects sample indices matching a biome, with graceful fraction fallback. */
function getBiomeSampleIndices(track: CoastalTrack, biome: CoastalBiome): number[] {
  const indices: number[] = [];
  for (let i = 0; i < track.samples.length; i++) {
    if (track.samples[i].biome === biome) {
      indices.push(i);
    }
  }
  return indices;
}

/** Picks a sample cleanly at `fraction` (0..1) inside a given biome. */
function pickBiomeSample(
  track: CoastalTrack,
  biome: CoastalBiome,
  fraction: number,
  fallbackFraction: number
): TrackSample {
  const indices = getBiomeSampleIndices(track, biome);
  if (indices.length > 0) {
    const pick = Math.min(
      indices.length - 1,
      Math.max(0, Math.floor(indices.length * fraction))
    );
    return track.samples[indices[pick]];
  }
  const idx = Math.floor(track.samples.length * fallbackFraction) % track.samples.length;
  return track.samples[idx];
}

/** Verifies a world XZ coordinate is strictly at least `minClearance` meters from any track point. */
function isTrackClear(
  track: CoastalTrack,
  x: number,
  z: number,
  minClearance: number
): boolean {
  const near = track.getNearestRoadInfo(x, z);
  return near.distanceSq >= minClearance * minClearance;
}

/** Computes track centroid & outer ocean reference vector for placing bay skyline & bridge. */
function computeTrackBounds(track: CoastalTrack): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.samples.length; i++) {
    const p = track.samples[i].position;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
  };
}

/** Weathered whitewashed & crimson-striped masonry texture for the coastal lighthouse. */
function createLighthouseStripeTexture(disposables: Disposable[]): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(4117);

  // Warm sun-bleached coastal whitewash base
  ctx.fillStyle = '#eee6d8';
  ctx.fillRect(0, 0, w, h);

  // Two crisp weathered crimson maritime bands
  const bands: Array<[number, number]> = [
    [0.14, 0.34],
    [0.54, 0.74],
  ];
  for (const [startFrac, endFrac] of bands) {
    const y0 = Math.floor(h * startFrac);
    const bh = Math.floor(h * (endFrac - startFrac));
    ctx.fillStyle = '#a62624';
    ctx.fillRect(0, y0, w, bh);

    // Subtle salt-bleached top/bottom paint edge wear
    const gradTop = ctx.createLinearGradient(0, y0, 0, y0 + 10);
    gradTop.addColorStop(0, 'rgba(235, 224, 206, 0.28)');
    gradTop.addColorStop(1, 'rgba(166, 38, 36, 0)');
    ctx.fillStyle = gradTop;
    ctx.fillRect(0, y0, w, 10);
  }

  // Horizontal coursed masonry mortar joints & vertical stone blocks
  ctx.strokeStyle = 'rgba(56, 46, 38, 0.17)';
  ctx.lineWidth = 1.5;
  const rows = 28;
  const rowH = h / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();

    const cols = 10;
    const colW = w / cols;
    const stagger = (r % 2) * (colW * 0.5);
    for (let c = 0; c < cols; c++) {
      const x = (c * colW + stagger) % w;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
    }
  }

  // Salt-spray vertical weathering & subtle lime patina streaks
  for (let i = 0; i < 160; i++) {
    const sx = rng() * w;
    const sy = rng() * h;
    const len = 18 + rng() * 68;
    const dark = rng() > 0.45;
    ctx.fillStyle = dark ? 'rgba(65, 55, 48, 0.08)' : 'rgba(248, 244, 236, 0.12)';
    ctx.fillRect(sx, sy, 2 + rng() * 3, len);
  }

  // Darker damp salt stain near lower tower base
  const baseGrad = ctx.createLinearGradient(0, h - 75, 0, h);
  baseGrad.addColorStop(0, 'rgba(62, 54, 46, 0)');
  baseGrad.addColorStop(1, 'rgba(62, 54, 46, 0.36)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, h - 75, w, 75);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

/** Japanese dark-slate ribbed kawara roof tile texture with subtle moss/dust weathering. */
function createKawaraRoofTileTexture(disposables: Disposable[]): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(9913);

  ctx.fillStyle = '#2d3238';
  ctx.fillRect(0, 0, size, size);

  // Vertical interlocking clay tile flutes
  const flutes = 16;
  const fw = size / flutes;
  for (let f = 0; f < flutes; f++) {
    const x = f * fw;
    const grad = ctx.createLinearGradient(x, 0, x + fw, 0);
    grad.addColorStop(0, '#1f2328');
    grad.addColorStop(0.28, '#3d444d');
    grad.addColorStop(0.55, '#4c545f');
    grad.addColorStop(0.82, '#2a2f36');
    grad.addColorStop(1, '#1a1e22');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, fw, size);
  }

  // Horizontal overlapping tile courses
  const courses = 10;
  const ch = size / courses;
  for (let c = 0; c < courses; c++) {
    const y = c * ch;
    ctx.fillStyle = 'rgba(12, 14, 18, 0.48)';
    ctx.fillRect(0, y, size, 3);
    ctx.fillStyle = 'rgba(165, 175, 186, 0.14)';
    ctx.fillRect(0, y + 3, size, 2);
  }

  // Subtle mountain patina & warm lichen flecks
  for (let i = 0; i < 420; i++) {
    const x = rng() * size;
    const y = rng() * size;
    ctx.fillStyle =
      rng() > 0.72 ? 'rgba(98, 112, 82, 0.16)' : 'rgba(205, 198, 186, 0.08)';
    ctx.fillRect(x, y, 2 + rng() * 4, 2 + rng() * 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

/** Kasumidera worn vermilion lacquer texture with fine wood grain and weathered edges. */
function createVermilionWoodTexture(disposables: Disposable[]): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(5521);

  ctx.fillStyle = '#b73225';
  ctx.fillRect(0, 0, size, size);

  // Subtle vertical hinoki cedar grain showing under worn vermilion finish
  for (let i = 0; i < 220; i++) {
    const x = rng() * size;
    const width = 1 + rng() * 2.4;
    const isExposedCedar = rng() < 0.12;
    ctx.fillStyle = isExposedCedar
      ? 'rgba(138, 88, 52, 0.34)'
      : rng() > 0.5
        ? 'rgba(155, 34, 24, 0.28)'
        : 'rgba(208, 72, 48, 0.22)';
    ctx.fillRect(x, 0, width, size);
  }

  // Dark weathered base wear
  const baseGrad = ctx.createLinearGradient(0, size - 48, 0, size);
  baseGrad.addColorStop(0, 'rgba(54, 34, 24, 0)');
  baseGrad.addColorStop(1, 'rgba(54, 34, 24, 0.34)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, size - 48, size, 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

/** Warm backlit Japanese shoji paper lattice texture (albedo + emissive). */
function createShojiScreenTexture(disposables: Disposable[]): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const emissive = document.createElement('canvas');
  emissive.width = size;
  emissive.height = size;
  const ectx = emissive.getContext('2d')!;

  // Warm handmade mulberry paper tone
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, '#f3e5c8');
  bg.addColorStop(1, '#dfc497');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const ebg = ectx.createRadialGradient(size * 0.5, size * 0.58, 12, size * 0.5, size * 0.5, size * 0.65);
  ebg.addColorStop(0, '#ffdf9e');
  ebg.addColorStop(1, '#c97b2c');
  ectx.fillStyle = ebg;
  ectx.fillRect(0, 0, size, size);

  // Dark timber kumiko lattice muntins
  const drawGrid = (target: CanvasRenderingContext2D, color: string) => {
    target.fillStyle = color;
    const cols = 6;
    const rows = 8;
    for (let c = 0; c <= cols; c++) {
      const x = Math.round((c / cols) * (size - 8));
      target.fillRect(x, 0, c === 0 || c === cols ? 10 : 5, size);
    }
    for (let r = 0; r <= rows; r++) {
      const y = Math.round((r / rows) * (size - 8));
      target.fillRect(0, y, size, r === 0 || r === rows ? 10 : 5);
    }
  };
  drawGrid(ctx, '#382519');
  drawGrid(ectx, '#000000');

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const emissiveMap = new THREE.CanvasTexture(emissive);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 8;
  disposables.push(map, emissiveMap);
  return { map, emissiveMap };
}

/** High-resolution brushed carbon & Lamborghini gold Horizon Festival gantry fascia texture. */
function createGantryBannerTexture(disposables: Disposable[]): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const eCanvas = document.createElement('canvas');
  eCanvas.width = w;
  eCanvas.height = h;
  const ectx = eCanvas.getContext('2d')!;

  // Matte forged carbon backing
  ctx.fillStyle = '#121316';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // Subtle twill carbon diagonal micro-weave
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 2;
  for (let x = -h; x < w + h; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + h, h);
    ctx.stroke();
  }

  // Brushed gold chamfer accent strips top & bottom
  ctx.fillStyle = '#ddb334';
  ctx.fillRect(0, 14, w, 8);
  ctx.fillRect(0, h - 22, w, 8);
  ectx.fillStyle = '#f2be35';
  ectx.fillRect(0, 16, w, 4);
  ectx.fillRect(0, h - 20, w, 4);

  // Italian angular Lamborghini chevron accents at both ends
  const drawChevron = (ox: number, dir: number) => {
    for (let k = 0; k < 3; k++) {
      const bx = ox + k * 28 * dir;
      const drawPoly = (t: CanvasRenderingContext2D, fill: string) => {
        t.fillStyle = fill;
        t.beginPath();
        t.moveTo(bx, 48);
        t.lineTo(bx + 14 * dir, 48);
        t.lineTo(bx + 42 * dir, h * 0.5);
        t.lineTo(bx + 14 * dir, h - 48);
        t.lineTo(bx, h - 48);
        t.lineTo(bx + 28 * dir, h * 0.5);
        t.closePath();
        t.fill();
      };
      drawPoly(ctx, k === 0 ? '#e5b92f' : '#2a2e35');
      if (k === 0) drawPoly(ectx, '#d9a422');
    }
  };
  drawChevron(42, 1);
  drawChevron(w - 42, -1);

  // Crisp architectural typography
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f7f3e8';
  ctx.font = '700 54px "Segoe UI", Arial, sans-serif';
  ctx.fillText('HORIZON COASTAL', w * 0.5, h * 0.42);

  ctx.fillStyle = '#e5b92f';
  ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText('AUTOMOBILI LAMBORGHINI  •  START / FINISH', w * 0.5, h * 0.72);

  ectx.textAlign = 'center';
  ectx.textBaseline = 'middle';
  ectx.fillStyle = '#e8dec4';
  ectx.font = '700 54px "Segoe UI", Arial, sans-serif';
  ectx.fillText('HORIZON COASTAL', w * 0.5, h * 0.42);
  ectx.fillStyle = '#f2be35';
  ectx.font = '600 24px "Segoe UI", Arial, sans-serif';
  ectx.fillText('AUTOMOBILI LAMBORGHINI  •  START / FINISH', w * 0.5, h * 0.72);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const emissiveMap = new THREE.CanvasTexture(eCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 8;
  disposables.push(map, emissiveMap);
  return { map, emissiveMap };
}

/**
 * Builds an authentic sweeping upturned Japanese pagoda hip roof (`sori` curved eaves)
 * with underside cavity and exposed radiating timber rafter tails (`taruki`).
 */
function buildCurvedPagodaRoof(
  baseWidth: number,
  height: number,
  cornerLift: number,
  roofMat: THREE.Material,
  rafterMat: THREE.Material,
  ridgeMat: THREE.Material,
  disposables: Disposable[]
): THREE.Group {
  const roofGroup = new THREE.Group();
  const rings = 7;
  const segPerSide = 8;
  const perimCount = segPerSide * 4;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfTop = baseWidth * 0.14;
  const halfBot = baseWidth * 0.56;

  for (let r = 0; r <= rings; r++) {
    const u = r / rings; // 0 = crown, 1 = eave tip
    // Authentic concave curved roof sweep
    const droop = safePow(u, 0.68);
    const eaveTurn = safePow(u, 3.2) * 0.16;
    const baseY = height * (1 - droop + eaveTurn);
    const halfSpan = THREE.MathUtils.lerp(halfTop, halfBot, safePow(u, 0.92));

    for (let s = 0; s <= perimCount; s++) {
      const wrapped = s % perimCount;
      const side = Math.floor(wrapped / segPerSide);
      const frac = (wrapped % segPerSide) / segPerSide; // 0..1 along side
      const centered = frac * 2 - 1; // -1..+1, corners at ±1

      // Corner outward flare & upward `sori` sweep
      const cornerFactor = safePow(Math.abs(centered), 2.4);
      const flare = 1 + cornerFactor * 0.14 * safePow(u, 1.5);
      const lift = cornerFactor * cornerLift * safePow(u, 2.2);

      let lx: number;
      let lz: number;
      if (side === 0) {
        lx = centered * halfSpan;
        lz = halfSpan;
      } else if (side === 1) {
        lx = halfSpan;
        lz = -centered * halfSpan;
      } else if (side === 2) {
        lx = -centered * halfSpan;
        lz = -halfSpan;
      } else {
        lx = -halfSpan;
        lz = centered * halfSpan;
      }

      positions.push(lx * flare, baseY + lift, lz * flare);
      uvs.push(s * 0.5, u * 3.5);
    }
  }

  const rowStride = perimCount + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < perimCount; s++) {
      const a = r * rowStride + s;
      const b = a + 1;
      const c = (r + 1) * rowStride + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  roofGeo.setIndex(indices);
  roofGeo.computeVertexNormals();
  disposables.push(roofGeo);

  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofGroup.add(roofMesh);

  // 4 sweeping hip ridge beams running from crown to the 4 upturned corners
  const ridgeParts: THREE.BufferGeometry[] = [];
  for (let c = 0; c < 4; c++) {
    const ang = c * (Math.PI * 0.5) + Math.PI * 0.25;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 6; k++) {
      const u = k / 6;
      const span = THREE.MathUtils.lerp(halfTop, halfBot, safePow(u, 0.92)) * (1 + 0.14 * safePow(u, 1.5)) * Math.SQRT2;
      const y = height * (1 - safePow(u, 0.68) + safePow(u, 3.2) * 0.16) + cornerLift * safePow(u, 2.2) + 0.16;
      pts.push(new THREE.Vector3(Math.cos(ang) * span, y, Math.sin(ang) * span));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 12, 0.18, 5, false);
    ridgeParts.push(tube);
  }
  const mergedRidges = mergeGeometries(ridgeParts);
  ridgeParts.forEach((g) => g.dispose());
  disposables.push(mergedRidges);
  roofGroup.add(new THREE.Mesh(mergedRidges, ridgeMat));

  // Exposed under-eave timber rafter tails (`taruki`) + bracket blocks (`tokyo`)
  const rafterParts: THREE.BufferGeometry[] = [];
  const rafterLen = baseWidth * 0.26;
  const raftersPerSide = 9;
  const eaveInner = baseWidth * 0.34;
  for (let side = 0; side < 4; side++) {
    const sideYaw = side * Math.PI * 0.5;
    for (let i = 0; i < raftersPerSide; i++) {
      const frac = i / (raftersPerSide - 1);
      const offset = (frac * 2 - 1) * (baseWidth * 0.44);
      const cornerBoost = safePow(Math.abs(frac * 2 - 1), 2.4) * cornerLift * 0.55;
      const rGeo = new THREE.BoxGeometry(0.14, 0.18, rafterLen);
      rGeo.rotateX(0.22);
      rGeo.translate(offset, 0.14 + cornerBoost, eaveInner + rafterLen * 0.42);
      rGeo.rotateY(sideYaw);
      rafterParts.push(rGeo);
    }
    // Stepped bracket blocks (`tokyo`) under each eave bay
    for (let b = -1; b <= 1; b++) {
      const bGeo = new THREE.BoxGeometry(0.52, 0.34, 0.58);
      bGeo.translate(b * (baseWidth * 0.24), -0.14, baseWidth * 0.36);
      bGeo.rotateY(sideYaw);
      rafterParts.push(bGeo);
    }
  }
  const mergedRafters = mergeGeometries(rafterParts);
  rafterParts.forEach((g) => g.dispose());
  disposables.push(mergedRafters);
  roofGroup.add(new THREE.Mesh(mergedRafters, rafterMat));

  return roofGroup;
}

/** Builds a sculpted rocky headland promontory with stratified cliffs & mossy top. */
function createHeadlandRock(
  radiusX: number,
  height: number,
  radiusZ: number,
  cliffPbr: PbrTextureSet,
  seed: number,
  disposables: Disposable[]
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(0.52, 1.0, 1.0, 28, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i); // -0.5 .. +0.5
    const vz = pos.getZ(i);
    const hNorm = vy + 0.5; // 0 bottom .. 1 top
    const ang = Math.atan2(vz, vx);

    const crag =
      1.0 +
      Math.sin(ang * 5 + seed) * 0.14 +
      Math.cos(ang * 9 - hNorm * 3.8 + seed) * 0.08 +
      Math.sin(hNorm * 14.0 + ang * 3.0) * 0.04;
    const flatTopScale = hNorm > 0.88 ? THREE.MathUtils.lerp(crag, 0.94, (hNorm - 0.88) / 0.12) : crag;

    pos.setXYZ(
      i,
      vx * radiusX * flatTopScale,
      hNorm * height,
      vz * radiusZ * flatTopScale
    );
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const uvs = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const wetCol = new THREE.Color('#473f38');
  const stoneCol = new THREE.Color('#c8ab89');
  const grassCol = new THREE.Color('#456332');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    uvs.setXY(i, (Math.atan2(z, x) / (Math.PI * 2)) * 4.5, y * 0.12);
    const wetBlend = THREE.MathUtils.clamp((y - 2.0) / (height * 0.45), 0, 1);
    tmp.copy(wetCol).lerp(stoneCol, wetBlend);
    if (ny > 0.62 && y > height * 0.68) {
      tmp.lerp(grassCol, THREE.MathUtils.smoothstep(ny, 0.62, 0.9) * 0.8);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    map: cliffPbr.map,
    normalMap: cliffPbr.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });

  disposables.push(geo, mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * LANDMARK 1: Iconic Coastal Lighthouse on a Rocky Headland.
 * Stepped stone masonry plinth, keeper's cottage, tapered crimson-white striped tower,
 * observation balcony railing, glowing glass lantern room, and rotating volumetric light cone!
 */
function createCoastalLighthouse(
  track: CoastalTrack,
  cliffPbr: PbrTextureSet,
  stonePbr: PbrTextureSet,
  timberPbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset,
  disposables: Disposable[]
): {
  group: THREE.Group;
  beamPivot: THREE.Group;
  lanternMat: THREE.MeshStandardMaterial;
  cottageGlowMat: THREE.MeshStandardMaterial;
  beamUniforms: { uTime: { value: number }; uOpacity: { value: number }; uColor: { value: THREE.Color } };
} {
  const group = new THREE.Group();
  group.name = 'CoastalLighthouseLandmark';

  // Anchor directly at @world-architect's Lighthouse Headland cape (idx ~325, transition to `amalfi_cliffs`)
  const anchor = pickBiomeSample(track, 'amalfi_cliffs', 0.015, 0.232);
  let offset = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 68;
  let lx = anchor.position.x - anchor.right.x * offset;
  let lz = anchor.position.z - anchor.right.z * offset;
  // Guarantee generous clearance from every point of the track spline
  while (!isTrackClear(track, lx, lz, 72) && offset < 220) {
    offset += 16;
    lx = anchor.position.x - anchor.right.x * offset;
    lz = anchor.position.z - anchor.right.z * offset;
  }

  group.position.set(lx, 0, lz);
  group.rotation.y = Math.atan2(anchor.right.x, anchor.right.z);

  // 1. Sculpted Rocky Headland rising from seabed (-7m) to +11.5m plateau
  const headland = createHeadlandRock(26, 18.5, 23, cliffPbr, 77, disposables);
  headland.position.y = -7.0;
  group.add(headland);

  const deckY = 11.4;

  // Materials
  const stoneMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 0.9,
    metalness: 0.03,
  });
  const stripeTex = createLighthouseStripeTexture(disposables);
  const towerMat = new THREE.MeshStandardMaterial({
    map: stripeTex,
    roughness: 0.78,
    metalness: 0.04,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#1e2228',
    roughness: 0.42,
    metalness: 0.78,
  });
  const copperDomeMat = new THREE.MeshStandardMaterial({
    color: '#3e7366',
    roughness: 0.48,
    metalness: 0.56,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    map: timberPbr.map,
    normalMap: timberPbr.normalMap,
    roughness: 0.84,
    metalness: 0.02,
  });
  const terracottaMat = new THREE.MeshStandardMaterial({
    color: '#b44d31',
    roughness: 0.76,
    metalness: 0.04,
  });
  const lanternGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#d8f0ff',
    roughness: 0.12,
    metalness: 0.08,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: '#fff6d6',
    emissive: new THREE.Color('#ffd373'),
    emissiveIntensity: initialPreset === 'daylight' ? 1.2 : initialPreset === 'dusk' ? 4.4 : 3.2,
    roughness: 0.2,
  });
  const cottageGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffe8b8',
    emissive: new THREE.Color('#ffae48'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.15 : initialPreset === 'dusk' ? 2.4 : 1.35,
    roughness: 0.35,
  });
  disposables.push(
    stoneMat,
    towerMat,
    ironMat,
    copperDomeMat,
    timberMat,
    terracottaMat,
    lanternGlassMat,
    lanternMat,
    cottageGlowMat
  );

  // 2. Stepped Octagonal Stone Masonry Plinth & Seawall Terrace
  const baseTier1 = new THREE.CylinderGeometry(8.8, 10.6, 4.2, 8);
  const baseTier2 = new THREE.CylinderGeometry(6.6, 7.6, 3.0, 8);
  const copingGeo = new THREE.CylinderGeometry(7.0, 7.0, 0.45, 8);
  baseTier1.translate(0, deckY + 1.0, 0);
  baseTier2.translate(0, deckY + 4.4, 0);
  copingGeo.translate(0, deckY + 6.0, 0);
  const mergedPlinth = mergeGeometries([baseTier1, baseTier2, copingGeo]);
  baseTier1.dispose();
  baseTier2.dispose();
  copingGeo.dispose();
  disposables.push(mergedPlinth);
  group.add(new THREE.Mesh(mergedPlinth, stoneMat));

  // Curved exterior stone steps ascending the terrace
  const stepParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const st = new THREE.BoxGeometry(2.6, 0.42, 0.9);
    st.translate(0, deckY + 0.2 + i * 0.4, 8.2 + (7 - i) * 0.55);
    stepParts.push(st);
  }
  const mergedSteps = mergeGeometries(stepParts);
  stepParts.forEach((g) => g.dispose());
  disposables.push(mergedSteps);
  group.add(new THREE.Mesh(mergedSteps, stoneMat));

  // 3. Tapered White-and-Crimson Striped Lighthouse Tower (33m shaft)
  const towerBaseY = deckY + 6.0;
  const towerHeight = 33.0;
  const towerGeo = new THREE.CylinderGeometry(2.9, 5.1, towerHeight, 24, 1);
  towerGeo.translate(0, towerBaseY + towerHeight * 0.5, 0);
  disposables.push(towerGeo);
  group.add(new THREE.Mesh(towerGeo, towerMat));

  // Recessed stone doorway surround + warm staircase slit windows
  const doorFrame = new THREE.BoxGeometry(2.2, 3.2, 1.3);
  doorFrame.translate(0, towerBaseY + 1.6, 4.75);
  disposables.push(doorFrame);
  group.add(new THREE.Mesh(doorFrame, stoneMat));

  const doorLeaf = new THREE.BoxGeometry(1.45, 2.55, 0.3);
  doorLeaf.translate(0, towerBaseY + 1.3, 5.32);
  disposables.push(doorLeaf);
  group.add(new THREE.Mesh(doorLeaf, timberMat));

  const slitParts: THREE.BufferGeometry[] = [];
  const slitHeights = [8.5, 16.5, 24.5];
  slitHeights.forEach((h, idx) => {
    const ang = idx * 1.45 - 0.5;
    const rad = THREE.MathUtils.lerp(5.0, 2.95, h / towerHeight);
    const slit = new THREE.BoxGeometry(0.68, 1.45, 0.35);
    slit.translate(0, towerBaseY + h, rad - 0.04);
    slit.rotateY(ang);
    slitParts.push(slit);
  });
  const mergedSlits = mergeGeometries(slitParts);
  slitParts.forEach((g) => g.dispose());
  disposables.push(mergedSlits);
  group.add(new THREE.Mesh(mergedSlits, cottageGlowMat));

  // 4. Corbelled Stone Observation Balcony Deck + Wrought-Iron Gallery Railing
  const galleryY = towerBaseY + towerHeight;
  const galleryParts: THREE.BufferGeometry[] = [];
  const corbelRing = new THREE.CylinderGeometry(4.45, 3.05, 1.4, 24);
  corbelRing.translate(0, galleryY - 0.35, 0);
  galleryParts.push(corbelRing);

  const deckSlab = new THREE.CylinderGeometry(4.65, 4.65, 0.55, 24);
  deckSlab.translate(0, galleryY + 0.55, 0);
  galleryParts.push(deckSlab);

  for (let b = 0; b < 16; b++) {
    const ang = (b / 16) * Math.PI * 2;
    const bracket = new THREE.BoxGeometry(0.36, 1.25, 1.1);
    bracket.translate(0, galleryY - 0.55, 3.55);
    bracket.rotateY(ang);
    galleryParts.push(bracket);
  }
  const mergedGallery = mergeGeometries(galleryParts);
  galleryParts.forEach((g) => g.dispose());
  disposables.push(mergedGallery);
  group.add(new THREE.Mesh(mergedGallery, stoneMat));

  // Wrought-iron balcony railing (posts + top/mid torus handrails)
  const railParts: THREE.BufferGeometry[] = [];
  const railRadius = 4.42;
  const topRing = new THREE.TorusGeometry(railRadius, 0.075, 6, 32);
  topRing.rotateX(Math.PI / 2);
  topRing.translate(0, galleryY + 2.05, 0);
  railParts.push(topRing);

  const midRing = new THREE.TorusGeometry(railRadius, 0.055, 6, 32);
  midRing.rotateX(Math.PI / 2);
  midRing.translate(0, galleryY + 1.42, 0);
  railParts.push(midRing);

  for (let p = 0; p < 24; p++) {
    const ang = (p / 24) * Math.PI * 2;
    const post = new THREE.CylinderGeometry(0.05, 0.055, 1.28, 6);
    post.translate(Math.cos(ang) * railRadius, galleryY + 1.42, Math.sin(ang) * railRadius);
    railParts.push(post);
  }
  const mergedRail = mergeGeometries(railParts);
  railParts.forEach((g) => g.dispose());
  disposables.push(mergedRail);
  group.add(new THREE.Mesh(mergedRail, ironMat));

  // 5. Glowing Glass Lantern Room, Structural Mullions & Verdigris-Copper Cupola Dome
  const lanternBaseY = galleryY + 0.82;
  const parapetGeo = new THREE.CylinderGeometry(2.75, 2.82, 1.45, 20);
  parapetGeo.translate(0, lanternBaseY + 0.72, 0);
  disposables.push(parapetGeo);
  group.add(new THREE.Mesh(parapetGeo, ironMat));

  const glassCenterY = lanternBaseY + 3.2;
  const glassGeo = new THREE.CylinderGeometry(2.58, 2.58, 3.6, 20, 1, true);
  glassGeo.translate(0, glassCenterY, 0);
  disposables.push(glassGeo);
  group.add(new THREE.Mesh(glassGeo, lanternGlassMat));

  // Lantern vertical mullions + roof ring
  const mullionParts: THREE.BufferGeometry[] = [];
  for (let m = 0; m < 10; m++) {
    const ang = (m / 10) * Math.PI * 2;
    const mul = new THREE.BoxGeometry(0.14, 3.7, 0.14);
    mul.translate(Math.cos(ang) * 2.6, glassCenterY, Math.sin(ang) * 2.6);
    mullionParts.push(mul);
  }
  const lanternCapRing = new THREE.CylinderGeometry(2.95, 2.85, 0.35, 20);
  lanternCapRing.translate(0, lanternBaseY + 5.1, 0);
  mullionParts.push(lanternCapRing);
  const mergedMullions = mergeGeometries(mullionParts);
  mullionParts.forEach((g) => g.dispose());
  disposables.push(mergedMullions);
  group.add(new THREE.Mesh(mergedMullions, ironMat));

  // Oxidized Copper Cupola Dome + Lightning Finial
  const domeParts: THREE.BufferGeometry[] = [];
  const dome = new THREE.SphereGeometry(2.78, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54);
  dome.translate(0, lanternBaseY + 5.2, 0);
  domeParts.push(dome);
  const ventBall = new THREE.SphereGeometry(0.55, 12, 10);
  ventBall.translate(0, lanternBaseY + 8.15, 0);
  domeParts.push(ventBall);
  const spike = new THREE.CylinderGeometry(0.04, 0.12, 2.4, 8);
  spike.translate(0, lanternBaseY + 9.5, 0);
  domeParts.push(spike);
  const mergedDome = mergeGeometries(domeParts);
  domeParts.forEach((g) => g.dispose());
  disposables.push(mergedDome);
  group.add(new THREE.Mesh(mergedDome, copperDomeMat));

  // Glowing Fresnel Lens Core inside lantern room
  const fresnelGeo = new THREE.CylinderGeometry(1.25, 1.25, 2.4, 16);
  fresnelGeo.translate(0, glassCenterY, 0);
  disposables.push(fresnelGeo);
  group.add(new THREE.Mesh(fresnelGeo, lanternMat));

  // 6. Keeper's Stone Cottage Annex nestled at the foot of the lighthouse
  const cottageGroup = new THREE.Group();
  cottageGroup.position.set(8.6, deckY + 1.0, -2.4);
  cottageGroup.rotation.y = -0.35;

  const cotPlinth = new THREE.BoxGeometry(9.6, 5.2, 7.2);
  cotPlinth.translate(0, -1.6, 0);
  const cotBody = new THREE.BoxGeometry(8.6, 4.4, 6.2);
  cotBody.translate(0, 3.0, 0);
  const chimney = new THREE.BoxGeometry(1.15, 3.6, 1.15);
  chimney.translate(2.6, 6.4, -1.4);
  const mergedCotStone = mergeGeometries([cotPlinth, cotBody, chimney]);
  cotPlinth.dispose();
  cotBody.dispose();
  chimney.dispose();
  disposables.push(mergedCotStone);
  cottageGroup.add(new THREE.Mesh(mergedCotStone, stoneMat));

  // Sloped pitched terracotta roof with overhanging eaves
  const roofL = new THREE.BoxGeometry(9.6, 0.32, 4.4);
  roofL.rotateX(0.46);
  roofL.translate(0, 6.05, 1.65);
  const roofR = new THREE.BoxGeometry(9.6, 0.32, 4.4);
  roofR.rotateX(-0.46);
  roofR.translate(0, 6.05, -1.65);
  const mergedCotRoof = mergeGeometries([roofL, roofR]);
  roofL.dispose();
  roofR.dispose();
  disposables.push(mergedCotRoof);
  cottageGroup.add(new THREE.Mesh(mergedCotRoof, terracottaMat));

  // Warm lit mullioned cottage windows
  const winParts: THREE.BufferGeometry[] = [];
  [-2.2, 2.2].forEach((wx) => {
    const wf = new THREE.BoxGeometry(1.45, 1.65, 0.25);
    wf.translate(wx, 3.25, 3.12);
    winParts.push(wf);
    const wb = new THREE.BoxGeometry(1.45, 1.65, 0.25);
    wb.translate(wx, 3.25, -3.12);
    winParts.push(wb);
  });
  const mergedCotWins = mergeGeometries(winParts);
  winParts.forEach((g) => g.dispose());
  disposables.push(mergedCotWins);
  cottageGroup.add(new THREE.Mesh(mergedCotWins, cottageGlowMat));
  group.add(cottageGroup);

  // 7. Slowly Rotating Translucent Volumetric Light Cone Sweeping the Bay
  const beamPivot = new THREE.Group();
  beamPivot.position.set(0, glassCenterY, 0);

  const beamUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: initialPreset === 'daylight' ? 0.14 : initialPreset === 'dusk' ? 0.56 : 0.38 },
    uColor: { value: new THREE.Color(initialPreset === 'daylight' ? '#fff7dd' : '#ffdb8a') },
  };

  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: beamUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        // vUv.y: 1 near Fresnel lens apex -> 0 far end of cone
        float axial = smoothstep(0.0, 0.92, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
        float edgeSoft = pow(max(abs(dot(normalize(vWorldNormal), normalize(vViewDir))), 0.0001), 1.65);
        float dust = 0.88 + 0.12 * sin(vUv.y * 18.0 - uTime * 1.4 + vUv.x * 12.56);
        float alpha = axial * axial * edgeSoft * dust * uOpacity;
        gl_FragColor = vec4(uColor * (1.0 + vUv.y * 0.45), alpha);
      }
    `,
  });

  // Open-ended tapered cone extending 165m outward on two opposing Fresnel faces
  const coneLen = 165;
  const coneGeo = new THREE.CylinderGeometry(1.1, 21.5, coneLen, 24, 1, true);
  // Orient cone along +Z starting cleanly at the lantern glass perimeter
  coneGeo.rotateX(Math.PI / 2);
  coneGeo.translate(0, 0, coneLen * 0.5 + 2.4);
  disposables.push(coneGeo, beamMat);

  const beamA = new THREE.Mesh(coneGeo, beamMat);
  const beamB = new THREE.Mesh(coneGeo, beamMat);
  beamB.rotation.y = Math.PI;
  beamPivot.add(beamA, beamB);
  group.add(beamPivot);

  return { group, beamPivot, lanternMat, cottageGlowMat, beamUniforms };
}

/**
 * LANDMARK 2: Grand Bay Suspension Bridge & Illuminated Distant Bay City Skyline.
 * Placed cleanly across the open sunset bay visible from `beach_straight` with zero track intrusion:
 * twin crimson-steel H-pylons, concrete underwater caissons, sweeping catenary cables,
 * 84 instanced vertical suspender rods, illuminated roadway lamps, 72 varied multi-tier skyscrapers,
 * and a 320m iconic bay landmark spire tower!
 */
function createGrandBridgeAndBaySkyline(
  track: CoastalTrack,
  stonePbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset,
  disposables: Disposable[]
): {
  group: THREE.Group;
  windowMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  roadLampMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.name = 'GrandBayBridgeAndSkyline';
  const dummy = new THREE.Object3D();

  // Align directly with @world-architect's open Sunset Bay coordinates ahead-left from `beach_straight`
  // (clear of mid headland at (2620, 2260) & north peninsula at (-650, 3180), framed cleanly under sunset!)
  const bounds = computeTrackBounds(track);
  const isExpandedMap = bounds.maxX - bounds.minX > 1600;
  let bayBridgeX = isExpandedMap ? 1840 : bounds.maxX + 780;
  let bayBridgeZ = isExpandedMap ? 1640 : bounds.maxZ + 480;
  if (!isTrackClear(track, bayBridgeX, bayBridgeZ, 380)) {
    bayBridgeX = bounds.maxX + 920;
    bayBridgeZ = bounds.maxZ + 420;
  }
  const cityOriginX = isExpandedMap ? 1680 : bounds.maxX + 420;
  const cityOriginZ = isExpandedMap ? 2480 : bounds.maxZ + 980;

  // --- Shared illuminated materials ---
  const facade = createSkyscraperFacadeTexture();
  disposables.push(facade);

  const windowMat = new THREE.MeshStandardMaterial({
    map: facade.map,
    emissive: new THREE.Color('#ffd08a'),
    emissiveMap: facade.emissiveMap,
    emissiveIntensity: initialPreset === 'daylight' ? 0.14 : initialPreset === 'dusk' ? 2.5 : 1.35,
    roughness: 0.34,
    metalness: 0.56,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#ff4238',
    emissive: new THREE.Color('#ff2f26'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.8 : initialPreset === 'dusk' ? 4.2 : 2.8,
    roughness: 0.25,
  });
  const roadLampMat = new THREE.MeshStandardMaterial({
    color: '#ffe5ad',
    emissive: new THREE.Color('#ffbd54'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.2 : initialPreset === 'dusk' ? 4.4 : 2.7,
    roughness: 0.25,
  });
  const stoneEmbankMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    color: '#887f75',
    roughness: 0.9,
  });
  const bridgeSteelMat = new THREE.MeshStandardMaterial({
    color: '#be3a2c',
    roughness: 0.44,
    metalness: 0.62,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: '#2c3138',
    roughness: 0.64,
    metalness: 0.38,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: '#d8d2c7',
    roughness: 0.36,
    metalness: 0.72,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: '#9e978e',
    roughness: 0.88,
    metalness: 0.04,
  });

  disposables.push(
    windowMat,
    beaconMat,
    roadLampMat,
    stoneEmbankMat,
    bridgeSteelMat,
    darkSteelMat,
    cableMat,
    concreteMat
  );

  // =========================================================================
  // PART A: GRAND BAY SUSPENSION BRIDGE (1,480m span)
  // =========================================================================
  const bridgeGroup = new THREE.Group();
  bridgeGroup.position.set(bayBridgeX, 0, bayBridgeZ);
  bridgeGroup.rotation.y = -0.62;

  const spanHalf = 740; // Total 1,480m
  const pylonZ = 310;
  const deckY = 46;
  const pylonTopY = 206;
  const halfDeckW = 13.5;

  // Roadway asphalt slab + stiffening under-deck truss box + outer guard girders
  const deckGeo = new THREE.BoxGeometry(halfDeckW * 2, 3.6, spanHalf * 2);
  const deckMesh = new THREE.Mesh(deckGeo, darkSteelMat);
  deckMesh.position.set(0, deckY, 0);
  bridgeGroup.add(deckMesh);

  const trussSideGeo = new THREE.BoxGeometry(1.4, 5.4, spanHalf * 2);
  const leftGirder = new THREE.Mesh(trussSideGeo, bridgeSteelMat);
  leftGirder.position.set(-halfDeckW, deckY - 1.2, 0);
  const rightGirder = new THREE.Mesh(trussSideGeo, bridgeSteelMat);
  rightGirder.position.set(halfDeckW, deckY - 1.2, 0);
  bridgeGroup.add(leftGirder, rightGirder);
  disposables.push(deckGeo, trussSideGeo);

  // Twin Monumental Red-Steel H-Pylons anchored on concrete underwater caissons
  const pylonParts: THREE.BufferGeometry[] = [];
  const caissonParts: THREE.BufferGeometry[] = [];
  const beaconGeo = new THREE.SphereGeometry(3.2, 10, 8);
  disposables.push(beaconGeo);

  [-pylonZ, pylonZ].forEach((pz) => {
    // Concrete caisson pedestal plunging below waterline
    const caisson = new THREE.BoxGeometry(halfDeckW * 2 + 16, 22, 24);
    caisson.translate(0, 6, pz);
    caissonParts.push(caisson);

    // Tapered twin stepped H-pylon columns (3 receding Art-Deco tiers)
    [-halfDeckW, halfDeckW].forEach((px) => {
      const lowerLeg = new THREE.BoxGeometry(7.2, 82, 9.6);
      lowerLeg.translate(px, 52, pz);
      pylonParts.push(lowerLeg);

      const midLeg = new THREE.BoxGeometry(5.8, 66, 7.8);
      midLeg.translate(px, 124, pz);
      pylonParts.push(midLeg);

      const topLeg = new THREE.BoxGeometry(4.6, 52, 6.4);
      topLeg.translate(px, 180, pz);
      pylonParts.push(topLeg);
    });

    // 4 horizontal cross-braced portal struts between pylon legs
    [34, 88, 138, 192].forEach((cy, idx) => {
      const strut = new THREE.BoxGeometry(halfDeckW * 2 + 4.5, idx === 3 ? 7.2 : 5.8, 6.2);
      strut.translate(0, cy, pz);
      pylonParts.push(strut);
    });

    // Diagonal X-bracing between middle portal tiers
    for (const dir of [-1, 1]) {
      const diag = new THREE.BoxGeometry(halfDeckW * 1.9, 2.2, 2.2);
      diag.rotateZ(dir * 0.72);
      diag.translate(0, 113, pz);
      pylonParts.push(diag);

      const diagUpper = new THREE.BoxGeometry(halfDeckW * 1.9, 2.0, 2.0);
      diagUpper.rotateZ(dir * 0.74);
      diagUpper.translate(0, 165, pz);
      pylonParts.push(diagUpper);
    }

    // Twin aviation warning beacons atop each pylon
    [-halfDeckW, halfDeckW].forEach((px) => {
      const b = new THREE.Mesh(beaconGeo, beaconMat);
      b.position.set(px, pylonTopY + 5, pz);
      bridgeGroup.add(b);
    });
  });

  // Approach concrete viaduct piers supporting outer bridge ends into the bay
  [-640, -510, 510, 640].forEach((az) => {
    [-halfDeckW + 3, halfDeckW - 3].forEach((ax) => {
      const pier = new THREE.BoxGeometry(4.6, deckY + 10, 5.4);
      pier.translate(ax, (deckY - 10) * 0.5, az);
      caissonParts.push(pier);
    });
  });

  const mergedPylons = mergeGeometries(pylonParts);
  pylonParts.forEach((g) => g.dispose());
  const mergedCaissons = mergeGeometries(caissonParts);
  caissonParts.forEach((g) => g.dispose());
  disposables.push(mergedPylons, mergedCaissons);
  bridgeGroup.add(new THREE.Mesh(mergedPylons, bridgeSteelMat));
  bridgeGroup.add(new THREE.Mesh(mergedCaissons, concreteMat));

  // Mathematical catenary height helper shared by main cables AND vertical suspender rods
  const evalCableY = (z: number): number => {
    if (z < -pylonZ) {
      const u = THREE.MathUtils.clamp((z + spanHalf) / (spanHalf - pylonZ), 0, 1);
      const sag = 4 * u * (1 - u) * 32;
      return THREE.MathUtils.lerp(deckY + 4, pylonTopY - 4, u) - sag;
    }
    if (z > pylonZ) {
      const u = THREE.MathUtils.clamp((z - pylonZ) / (spanHalf - pylonZ), 0, 1);
      const sag = 4 * u * (1 - u) * 32;
      return THREE.MathUtils.lerp(pylonTopY - 4, deckY + 4, u) - sag;
    }
    const u = (z + pylonZ) / (pylonZ * 2);
    const sag = 4 * u * (1 - u);
    return pylonTopY - 4 - sag * (pylonTopY - 4 - (deckY + 12));
  };

  // Sweeping Main Suspension Cables (left & right sides)
  const buildCableSpan = (xSide: number, z0: number, z1: number) => {
    const pts: THREE.Vector3[] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const z = THREE.MathUtils.lerp(z0, z1, i / steps);
      pts.push(new THREE.Vector3(xSide, evalCableY(z), z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tubeGeo = new THREE.TubeGeometry(curve, 28, 1.05, 6, false);
    disposables.push(tubeGeo);
    return new THREE.Mesh(tubeGeo, cableMat);
  };

  [-halfDeckW, halfDeckW].forEach((side) => {
    bridgeGroup.add(buildCableSpan(side, -spanHalf, -pylonZ));
    bridgeGroup.add(buildCableSpan(side, -pylonZ, pylonZ));
    bridgeGroup.add(buildCableSpan(side, pylonZ, spanHalf));
  });

  // 84 Instanced Vertical Steel Suspender Rods dropping from catenary to roadway deck
  const hangerGeo = new THREE.CylinderGeometry(0.24, 0.24, 1, 5);
  disposables.push(hangerGeo);
  const hangerMatrices: THREE.Matrix4[] = [];
  for (let z = -spanHalf + 36; z <= spanHalf - 36; z += 34) {
    if (Math.abs(Math.abs(z) - pylonZ) < 18) continue;
    const topY = evalCableY(z);
    const rodLen = Math.max(2, topY - (deckY + 1.5));
    for (const side of [-halfDeckW, halfDeckW]) {
      dummy.position.set(side, deckY + 1.5 + rodLen * 0.5, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, rodLen, 1);
      dummy.updateMatrix();
      hangerMatrices.push(dummy.matrix.clone());
    }
  }
  const hangerInst = new THREE.InstancedMesh(hangerGeo, cableMat, hangerMatrices.length);
  hangerMatrices.forEach((m, i) => hangerInst.setMatrixAt(i, m));
  bridgeGroup.add(hangerInst);

  // Illuminated Warm Roadway String Lights spanning the full bridge deck
  const lampGeo = new THREE.BoxGeometry(1.5, 1.5, 2.4);
  disposables.push(lampGeo);
  const lampCount = 72;
  const lampInst = new THREE.InstancedMesh(lampGeo, roadLampMat, lampCount);
  for (let i = 0; i < lampCount; i++) {
    const z = -spanHalf + 24 + (i / (lampCount - 1)) * (spanHalf * 2 - 48);
    const side = i % 2 === 0 ? -halfDeckW + 1.2 : halfDeckW - 1.2;
    dummy.position.set(side, deckY + 4.8, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampInst.setMatrixAt(i, dummy.matrix);
  }
  bridgeGroup.add(lampInst);
  group.add(bridgeGroup);

  // =========================================================================
  // PART B: ILLUMINATED DISTANT BAY CITY SKYLINE (72 Varied Multi-Tier Towers)
  // =========================================================================
  const cityGroup = new THREE.Group();
  cityGroup.position.set(cityOriginX, 0, cityOriginZ);
  cityGroup.rotation.y = -0.24;

  // Stone Waterfront Seawall Embankment anchoring the skyline into the bay
  const seawallGeo = new THREE.BoxGeometry(1280, 14, 420);
  const seawall = new THREE.Mesh(seawallGeo, stoneEmbankMat);
  seawall.position.set(0, 1, 0);
  cityGroup.add(seawall);
  disposables.push(seawallGeo);

  const rng = mulberry32(8421);
  const buildingCount = 72;
  const shaftGeo = new THREE.BoxGeometry(1, 1, 1);
  const crownGeo = new THREE.BoxGeometry(1, 1, 1);
  const spirePinGeo = new THREE.CylinderGeometry(0.4, 1.3, 1, 6);
  disposables.push(shaftGeo, crownGeo, spirePinGeo);

  const shaftInst = new THREE.InstancedMesh(shaftGeo, windowMat, buildingCount);
  const crownMats: THREE.Matrix4[] = [];
  const crownColors: THREE.Color[] = [];
  const pinMats: THREE.Matrix4[] = [];

  const architecturalTints = [
    new THREE.Color('#dce6f2'),
    new THREE.Color('#cfd8e3'),
    new THREE.Color('#e8d9c8'),
    new THREE.Color('#bac8d8'),
    new THREE.Color('#d8cfc4'),
  ];

  for (let i = 0; i < buildingCount; i++) {
    const spreadX = (rng() - 0.5) * 1160;
    const spreadZ = (rng() - 0.5) * 340;
    const radialBias = Math.max(0.24, 1 - Math.abs(spreadX) / 680);
    const w = 20 + rng() * 34;
    const d = 20 + rng() * 32;
    const h = (44 + rng() * 195) * (0.45 + radialBias * 0.72);
    const yaw = (rng() - 0.5) * 0.22;
    const tint = architecturalTints[Math.floor(rng() * architecturalTints.length)];

    dummy.position.set(spreadX, 6 + h * 0.5, spreadZ);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    shaftInst.setMatrixAt(i, dummy.matrix);
    shaftInst.setColorAt(i, tint);

    // Stepped upper architectural setback tier on taller towers
    if (h > 95) {
      const ch = 18 + rng() * 36;
      dummy.position.set(spreadX, 6 + h + ch * 0.5, spreadZ);
      dummy.scale.set(w * 0.64, ch, d * 0.64);
      dummy.updateMatrix();
      crownMats.push(dummy.matrix.clone());
      crownColors.push(tint);

      if (h > 138) {
        const pinH = 20 + rng() * 34;
        dummy.position.set(spreadX, 6 + h + ch + pinH * 0.5, spreadZ);
        dummy.scale.set(1.2, pinH, 1.2);
        dummy.updateMatrix();
        pinMats.push(dummy.matrix.clone());
      }
    }
  }
  shaftInst.instanceColor!.needsUpdate = true;
  cityGroup.add(shaftInst);

  if (crownMats.length > 0) {
    const crownInst = new THREE.InstancedMesh(crownGeo, windowMat, crownMats.length);
    crownMats.forEach((m, idx) => {
      crownInst.setMatrixAt(idx, m);
      crownInst.setColorAt(idx, crownColors[idx]);
    });
    crownInst.instanceColor!.needsUpdate = true;
    cityGroup.add(crownInst);
  }
  if (pinMats.length > 0) {
    const pinInst = new THREE.InstancedMesh(spirePinGeo, darkSteelMat, pinMats.length);
    pinMats.forEach((m, idx) => pinInst.setMatrixAt(idx, m));
    cityGroup.add(pinInst);
  }

  // Iconic Tall Bay Landmark Spire Tower (320m tapered lattice tower + glowing observation deck!)
  const landmarkGroup = new THREE.Group();
  landmarkGroup.position.set(-75, 6, -45);

  const spireLower = new THREE.CylinderGeometry(12, 28, 125, 4);
  spireLower.rotateY(Math.PI / 4);
  spireLower.translate(0, 62.5, 0);
  const spireMid = new THREE.CylinderGeometry(6.5, 12, 108, 4);
  spireMid.rotateY(Math.PI / 4);
  spireMid.translate(0, 178, 0);
  const spireTop = new THREE.CylinderGeometry(1.1, 4.2, 82, 8);
  spireTop.translate(0, 272, 0);
  const mergedSpire = mergeGeometries([spireLower, spireMid, spireTop]);
  spireLower.dispose();
  spireMid.dispose();
  spireTop.dispose();
  disposables.push(mergedSpire);
  landmarkGroup.add(new THREE.Mesh(mergedSpire, bridgeSteelMat));

  // Twin Glowing Observation Pods
  const obsLowerGeo = new THREE.CylinderGeometry(18.5, 16.5, 12, 16);
  const obsLower = new THREE.Mesh(obsLowerGeo, roadLampMat);
  obsLower.position.y = 128;
  const obsUpperGeo = new THREE.CylinderGeometry(10.5, 9.5, 9, 16);
  const obsUpper = new THREE.Mesh(obsUpperGeo, roadLampMat);
  obsUpper.position.y = 228;
  const spireBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  spireBeacon.position.y = 315;
  landmarkGroup.add(obsLower, obsUpper, spireBeacon);
  disposables.push(obsLowerGeo, obsUpperGeo);

  cityGroup.add(landmarkGroup);
  group.add(cityGroup);

  return { group, windowMat, beaconMat, roadLampMat };
}

/**
 * LANDMARK 3: Clifftop Vermilion Shrine / Horizon Scenic Pagoda Overlook & Cascading Waterfall.
 * Inspired by Forza Horizon 6 & Kasumidera Ultra-Realism:
 * - Multi-tier curved-eave vermilion pagoda with exposed rafter tails (`taruki`) & warm shoji glow
 * - Sculpted vermilion Torii gate, carved stone stairs & stone lanterns (`toro`)
 * - Framing blooming Sakura & Japanese black pine trees (keeping clear sky gap around golden finial!)
 * - Dramatic multi-layered animated cliff waterfall with wet rock gorge & rising mist spray!
 */
function createClifftopShrineAndWaterfall(
  track: CoastalTrack,
  cliffPbr: PbrTextureSet,
  stonePbr: PbrTextureSet,
  timberPbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset,
  disposables: Disposable[]
): {
  group: THREE.Group;
  shojiMat: THREE.MeshStandardMaterial;
  lanternGlowMat: THREE.MeshStandardMaterial;
  waterfallUniforms: { uTime: { value: number } };
  mistUniforms: { uTime: { value: number }; uTint: { value: THREE.Color } };
} {
  const group = new THREE.Group();
  group.name = 'ClifftopVermilionShrineAndWaterfall';

  // Anchor directly on @world-architect's Amalfi Scenic Overlook shelf (`idx ~520`, `t ~0.371`)
  const anchor = pickBiomeSample(track, 'amalfi_cliffs', 0.505, 0.371);
  const yaw = Math.atan2(anchor.tangent.x, anchor.tangent.z);

  // Align flush with `coastalTerrain.ts` Ring 4 terraced shelf (`extra = 21.5m` -> `dist = 35m`, `rise ≈ +17m`)
  const macroRidge = 0.86 + Math.sin(anchor.t * Math.PI * 10.0) * 0.14;
  const terraceDist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 22.0;
  const terraceY = anchor.position.y + 17.0 * macroRidge + 0.6;

  const shrineGroup = new THREE.Group();
  shrineGroup.position.set(
    anchor.position.x + anchor.right.x * terraceDist,
    terraceY,
    anchor.position.z + anchor.right.z * terraceDist
  );
  // Orient front of pagoda & torii facing outward toward the highway & ocean sunset vista (`-right`)
  shrineGroup.rotation.y = yaw - Math.PI * 0.5;

  // --- Materials ---
  const stoneMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughness: 0.91,
    metalness: 0.02,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    map: timberPbr.map,
    normalMap: timberPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.82,
    metalness: 0.03,
  });
  const vermilionTex = createVermilionWoodTexture(disposables);
  const vermilionMat = new THREE.MeshStandardMaterial({
    map: vermilionTex,
    roughness: 0.62,
    metalness: 0.06,
  });
  const kawaraTex = createKawaraRoofTileTexture(disposables);
  const roofTileMat = new THREE.MeshStandardMaterial({
    map: kawaraTex,
    roughness: 0.74,
    metalness: 0.14,
    side: THREE.DoubleSide,
  });
  const ridgeCapMat = new THREE.MeshStandardMaterial({
    color: '#23272c',
    roughness: 0.55,
    metalness: 0.28,
  });
  const goldBronzeMat = new THREE.MeshStandardMaterial({
    color: '#d9ac48',
    roughness: 0.34,
    metalness: 0.82,
  });
  const plasterMat = new THREE.MeshStandardMaterial({
    color: '#ebe2d0',
    roughness: 0.88,
  });
  const shojiTex = createShojiScreenTexture(disposables);
  const shojiMat = new THREE.MeshStandardMaterial({
    map: shojiTex.map,
    emissive: new THREE.Color('#ffba59'),
    emissiveMap: shojiTex.emissiveMap,
    emissiveIntensity: initialPreset === 'daylight' ? 0.2 : initialPreset === 'dusk' ? 2.5 : 1.45,
    roughness: 0.72,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: '#fff1cc',
    emissive: new THREE.Color('#ffad42'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.3 : initialPreset === 'dusk' ? 3.8 : 2.3,
  });
  disposables.push(
    stoneMat,
    timberMat,
    vermilionMat,
    roofTileMat,
    ridgeCapMat,
    goldBronzeMat,
    plasterMat,
    shojiMat,
    lanternGlowMat
  );

  // 1. Deep Stepped Stone Retaining Plinth & Courtyard Deck (plunges -22m into cliff so ZERO floating!)
  const plinthParts: THREE.BufferGeometry[] = [];
  const mainWall = new THREE.BoxGeometry(28, 22, 24);
  mainWall.translate(0, -11, 0);
  plinthParts.push(mainWall);

  const upperPodium = new THREE.BoxGeometry(16.5, 2.2, 16.5);
  upperPodium.translate(0, 1.1, -1.5);
  plinthParts.push(upperPodium);

  // Carved stone staircase descending forward toward the highway overlook
  for (let s = 0; s < 12; s++) {
    const step = new THREE.BoxGeometry(6.8, 0.75, 1.15);
    step.translate(0, -0.35 - s * 0.65, 12.2 + s * 0.92);
    plinthParts.push(step);
  }
  // Low stone stair cheek walls
  for (const side of [-3.8, 3.8]) {
    const cheek = new THREE.BoxGeometry(0.9, 3.2, 12.6);
    cheek.rotateX(0.58);
    cheek.translate(side, -4.0, 17.2);
    plinthParts.push(cheek);
  }
  const mergedPlinth = mergeGeometries(plinthParts);
  plinthParts.forEach((g) => g.dispose());
  disposables.push(mergedPlinth);
  shrineGroup.add(new THREE.Mesh(mergedPlinth, stoneMat));

  // 2. Iconic Vermilion Torii Entrance Gate framing the stairs & pagoda
  const toriiGroup = new THREE.Group();
  toriiGroup.position.set(0, 0, 10.6);

  const toriiStoneParts: THREE.BufferGeometry[] = [];
  const toriiRedParts: THREE.BufferGeometry[] = [];
  for (const side of [-3.6, 3.6]) {
    // Dark stone pedestal (`kamebara`)
    const ped = new THREE.CylinderGeometry(0.62, 0.76, 1.35, 10);
    ped.translate(side, 0.65, 0);
    toriiStoneParts.push(ped);

    // Slightly inward-canted vermilion pillar (`hashira`)
    const pillar = new THREE.CylinderGeometry(0.36, 0.44, 8.6, 12);
    pillar.rotateZ(side > 0 ? 0.045 : -0.045);
    pillar.translate(side * 0.96, 5.2, 0);
    toriiRedParts.push(pillar);
  }

  // Lower horizontal tie beam (`nuki`) piercing through pillars
  const nuki = new THREE.BoxGeometry(10.4, 0.58, 0.46);
  nuki.translate(0, 7.65, 0);
  toriiRedParts.push(nuki);

  // Center nameplate strut (`gakuzuka`)
  const strut = new THREE.BoxGeometry(0.75, 1.6, 0.36);
  strut.translate(0, 8.5, 0);
  toriiRedParts.push(strut);

  // Sweeping upturned top lintel (`kasagi` + charcoal cap)
  const kasagiPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const u = i / 12;
    const x = (u * 2 - 1) * 6.2;
    const lift = safePow(Math.abs(u * 2 - 1), 2.4) * 0.95;
    kasagiPts.push(new THREE.Vector3(x, 9.45 + lift, 0));
  }
  const kasagiCurve = new THREE.CatmullRomCurve3(kasagiPts);
  const kasagiGeo = new THREE.TubeGeometry(kasagiCurve, 20, 0.42, 6, false);
  toriiRedParts.push(kasagiGeo);

  const kasagiCapPts = kasagiPts.map((p) => new THREE.Vector3(p.x * 1.03, p.y + 0.32, 0));
  const capCurve = new THREE.CatmullRomCurve3(kasagiCapPts);
  const capGeo = new THREE.TubeGeometry(capCurve, 20, 0.36, 6, false);
  disposables.push(capGeo);
  toriiGroup.add(new THREE.Mesh(capGeo, ridgeCapMat));

  const mergedToriiStone = mergeGeometries(toriiStoneParts);
  toriiStoneParts.forEach((g) => g.dispose());
  const mergedToriiRed = mergeGeometries(toriiRedParts);
  toriiRedParts.forEach((g) => g.dispose());
  disposables.push(mergedToriiStone, mergedToriiRed);
  toriiGroup.add(new THREE.Mesh(mergedToriiStone, ridgeCapMat));
  toriiGroup.add(new THREE.Mesh(mergedToriiRed, vermilionMat));
  shrineGroup.add(toriiGroup);

  // 3. 3-Tier Vermilion Scenic Pagoda (`Sanju-no-to`) with Curved Eaves & Rafter Tails
  const pagodaGroup = new THREE.Group();
  pagodaGroup.position.set(0, 2.2, -1.5);

  const tierSpecs = [
    { y: 0, width: 11.4, wallH: 5.2, roofW: 16.2, roofH: 3.2, lift: 1.35 },
    { y: 6.4, width: 8.8, wallH: 4.3, roofW: 13.0, roofH: 2.8, lift: 1.15 },
    { y: 11.8, width: 6.5, wallH: 3.7, roofW: 10.2, roofH: 2.8, lift: 1.05 },
  ];

  const pagodaTimberParts: THREE.BufferGeometry[] = [];
  const pagodaRedParts: THREE.BufferGeometry[] = [];
  const pagodaPlasterParts: THREE.BufferGeometry[] = [];
  const pagodaShojiParts: THREE.BufferGeometry[] = [];

  tierSpecs.forEach((tier, tIdx) => {
    // Honey-cedar wrap-around veranda deck (`engawa`) + perimeter railing
    const deckW = tier.width + 2.2;
    const deck = new THREE.BoxGeometry(deckW, 0.42, deckW);
    deck.translate(0, tier.y + 0.21, 0);
    pagodaTimberParts.push(deck);

    const railHalf = deckW * 0.48;
    for (const side of [-1, 1]) {
      const railX = new THREE.BoxGeometry(deckW, 0.16, 0.16);
      railX.translate(0, tier.y + 1.35, side * railHalf);
      pagodaRedParts.push(railX);
      const railZ = new THREE.BoxGeometry(0.16, 0.16, deckW);
      railZ.translate(side * railHalf, tier.y + 1.35, 0);
      pagodaRedParts.push(railZ);
    }

    // Recessed warm cream plaster core wall
    const core = new THREE.BoxGeometry(tier.width * 0.84, tier.wallH, tier.width * 0.84);
    core.translate(0, tier.y + tier.wallH * 0.5 + 0.35, 0);
    pagodaPlasterParts.push(core);

    // Warm backlit Shoji screen lattice panels on all 4 facades
    const screenW = tier.width * 0.48;
    const screenH = tier.wallH * 0.62;
    const screenOffset = tier.width * 0.42 + 0.05;
    for (let f = 0; f < 4; f++) {
      const panel = new THREE.PlaneGeometry(screenW, screenH);
      panel.translate(0, tier.y + tier.wallH * 0.52 + 0.35, screenOffset);
      panel.rotateY(f * Math.PI * 0.5);
      pagodaShojiParts.push(panel);
    }

    // 12 vermilion structural columns & tie beams around each story
    const colHalf = tier.width * 0.44;
    const colStep = colHalf * 0.68;
    const colPositions: Array<[number, number]> = [
      [-colHalf, -colHalf], [colHalf, -colHalf], [-colHalf, colHalf], [colHalf, colHalf],
      [-colStep, colHalf], [colStep, colHalf], [-colStep, -colHalf], [colStep, -colHalf],
      [colHalf, -colStep], [colHalf, colStep], [-colHalf, -colStep], [-colHalf, colStep],
    ];
    for (const [cx, cz] of colPositions) {
      const col = new THREE.CylinderGeometry(0.22 - tIdx * 0.03, 0.25 - tIdx * 0.03, tier.wallH + 0.3, 8);
      col.translate(cx, tier.y + tier.wallH * 0.5 + 0.35, cz);
      pagodaRedParts.push(col);
    }

    // Sweeping curved pagoda hipped roof with exposed timber rafter tails!
    const roof = buildCurvedPagodaRoof(
      tier.roofW,
      tier.roofH,
      tier.lift,
      roofTileMat,
      timberMat,
      ridgeCapMat,
      disposables
    );
    roof.position.y = tier.y + tier.wallH + 0.32;
    pagodaGroup.add(roof);
  });

  const mergedPagTimber = mergeGeometries(pagodaTimberParts);
  pagodaTimberParts.forEach((g) => g.dispose());
  const mergedPagRed = mergeGeometries(pagodaRedParts);
  pagodaRedParts.forEach((g) => g.dispose());
  const mergedPagPlaster = mergeGeometries(pagodaPlasterParts);
  pagodaPlasterParts.forEach((g) => g.dispose());
  const mergedPagShoji = mergeGeometries(pagodaShojiParts);
  pagodaShojiParts.forEach((g) => g.dispose());
  disposables.push(mergedPagTimber, mergedPagRed, mergedPagPlaster, mergedPagShoji);

  pagodaGroup.add(
    new THREE.Mesh(mergedPagTimber, timberMat),
    new THREE.Mesh(mergedPagRed, vermilionMat),
    new THREE.Mesh(mergedPagPlaster, plasterMat),
    new THREE.Mesh(mergedPagShoji, shojiMat)
  );

  // Ornate Golden-Bronze Roof Spire Finial (`Sorin` with 9 sacred rings + lotus orb)
  const finialBaseY = 18.2;
  const finialParts: THREE.BufferGeometry[] = [];
  const finialBase = new THREE.BoxGeometry(1.4, 0.7, 1.4);
  finialBase.translate(0, finialBaseY, 0);
  finialParts.push(finialBase);
  const finialShaft = new THREE.CylinderGeometry(0.08, 0.22, 6.2, 8);
  finialShaft.translate(0, finialBaseY + 3.2, 0);
  finialParts.push(finialShaft);
  for (let r = 0; r < 7; r++) {
    const ring = new THREE.TorusGeometry(0.46 - r * 0.035, 0.06, 6, 12);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, finialBaseY + 1.4 + r * 0.48, 0);
    finialParts.push(ring);
  }
  const jewel = new THREE.SphereGeometry(0.32, 10, 8);
  jewel.translate(0, finialBaseY + 6.4, 0);
  finialParts.push(jewel);
  const mergedFinial = mergeGeometries(finialParts);
  finialParts.forEach((g) => g.dispose());
  disposables.push(mergedFinial);
  pagodaGroup.add(new THREE.Mesh(mergedFinial, goldBronzeMat));

  shrineGroup.add(pagodaGroup);

  // 4. Pair of Carved Granite Garden Lanterns (`Toro`) with Warm Glowing Candle Cores
  const lanternStoneParts: THREE.BufferGeometry[] = [];
  const lanternCoreParts: THREE.BufferGeometry[] = [];
  [-5.2, 5.2].forEach((lx) => {
    const ped = new THREE.CylinderGeometry(0.32, 0.58, 2.2, 6);
    ped.translate(lx, 1.1, 8.2);
    lanternStoneParts.push(ped);
    const cap = new THREE.ConeGeometry(0.95, 0.72, 6);
    cap.translate(lx, 3.25, 8.2);
    lanternStoneParts.push(cap);
    const core = new THREE.CylinderGeometry(0.34, 0.34, 0.72, 6);
    core.translate(lx, 2.55, 8.2);
    lanternCoreParts.push(core);
  });
  const mergedLanternStone = mergeGeometries(lanternStoneParts);
  lanternStoneParts.forEach((g) => g.dispose());
  const mergedLanternCore = mergeGeometries(lanternCoreParts);
  lanternCoreParts.forEach((g) => g.dispose());
  disposables.push(mergedLanternStone, mergedLanternCore);
  shrineGroup.add(
    new THREE.Mesh(mergedLanternStone, stoneMat),
    new THREE.Mesh(mergedLanternCore, lanternGlowMat)
  );

  // 5. Framing Blooming Sakura & Mountain Pine Grove (open gap around finial per Kasumidera!)
  const barkMat = new THREE.MeshStandardMaterial({ color: '#473429', roughness: 0.92 });
  const sakuraMat = new THREE.MeshStandardMaterial({ color: '#f5b3cb', roughness: 0.76 });
  const pineMat = new THREE.MeshStandardMaterial({ color: '#244729', roughness: 0.82 });
  disposables.push(barkMat, sakuraMat, pineMat);

  const groveSpecs: Array<[number, number, number, boolean, number]> = [
    [-12.5, 0.2, 5.5, true, 1.15],
    [13.2, 0.2, 4.2, true, 1.22],
    [-14.0, 0.4, -7.8, false, 1.3],
    [14.2, 0.4, -8.5, true, 1.05],
    [-10.2, 0.2, -11.5, false, 1.25],
    [10.8, 0.2, -11.0, false, 1.18],
  ];
  const groveTrunkParts: THREE.BufferGeometry[] = [];
  const groveSakuraParts: THREE.BufferGeometry[] = [];
  const grovePineParts: THREE.BufferGeometry[] = [];

  groveSpecs.forEach(([tx, ty, tz, isSakura, sc], idx) => {
    const trunk = new THREE.CylinderGeometry(0.24 * sc, 0.42 * sc, 5.2 * sc, 7);
    trunk.rotateZ((idx % 2 === 0 ? 1 : -1) * 0.14);
    trunk.translate(tx, ty + 2.4 * sc, tz);
    groveTrunkParts.push(trunk);

    const puffs: Array<[number, number, number, number]> = [
      [0, 5.6, 0, 2.7],
      [-1.9, 4.9, 0.9, 2.0],
      [1.8, 5.1, -0.8, 2.1],
      [0.3, 6.6, 0.2, 1.8],
    ];
    for (const [px, py, pz, rad] of puffs) {
      const crown = new THREE.IcosahedronGeometry(rad * sc, 1);
      crown.scale(1.15, 0.68, 1.1);
      crown.translate(tx + px * sc, ty + py * sc, tz + pz * sc);
      if (isSakura) {
        groveSakuraParts.push(crown);
      } else {
        grovePineParts.push(crown);
      }
    }
  });
  const mergedGroveTrunks = mergeGeometries(groveTrunkParts);
  groveTrunkParts.forEach((g) => g.dispose());
  const mergedGroveSakura = mergeGeometries(groveSakuraParts);
  groveSakuraParts.forEach((g) => g.dispose());
  const mergedGrovePine = mergeGeometries(grovePineParts);
  grovePineParts.forEach((g) => g.dispose());
  disposables.push(mergedGroveTrunks, mergedGroveSakura, mergedGrovePine);
  shrineGroup.add(
    new THREE.Mesh(mergedGroveTrunks, barkMat),
    new THREE.Mesh(mergedGroveSakura, sakuraMat),
    new THREE.Mesh(mergedGrovePine, pineMat)
  );

  group.add(shrineGroup);

  // =========================================================================
  // 6. DRAMATIC MULTI-LAYERED ANIMATED CLIFF WATERFALL & RISING MIST SPRAY
  // =========================================================================
  const fallGroup = new THREE.Group();
  // Positioned right beside the shrine terrace along @world-architect's steep inland cliff wall (`+right * 54m`)
  const fallDist = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 39.5;
  fallGroup.position.set(
    anchor.position.x + anchor.right.x * fallDist + anchor.tangent.x * 42,
    anchor.position.y + 5.5,
    anchor.position.z + anchor.right.z * fallDist + anchor.tangent.z * 42
  );
  fallGroup.rotation.y = yaw - Math.PI * 0.5;

  // Dark wet cliff chute & rocky plunge gorge framing the waterfall
  const wetRockMat = new THREE.MeshStandardMaterial({
    map: cliffPbr.map,
    normalMap: cliffPbr.normalMap,
    color: '#4e4842',
    roughness: 0.42,
    metalness: 0.08,
  });
  const gorgeLeft = createHeadlandRock(11, 64, 12, cliffPbr, 401, disposables);
  gorgeLeft.position.set(-12, -6, -4);
  const gorgeRight = createHeadlandRock(11, 60, 12, cliffPbr, 402, disposables);
  gorgeRight.position.set(12, -6, -4);
  const gorgeBack = new THREE.BoxGeometry(20, 62, 6);
  gorgeBack.translate(0, 26, -7.5);
  disposables.push(wetRockMat, gorgeBack);
  fallGroup.add(gorgeLeft, gorgeRight, new THREE.Mesh(gorgeBack, wetRockMat));

  // Custom NaN-free GLSL Multi-Layer Cascading Water Shader
  const waterfallUniforms = { uTime: { value: 0 } };
  const waterfallMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: waterfallUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float flow1 = sin(vUv.x * 28.0 + sin(vUv.y * 9.0 + uTime * 5.2)) * 0.5 + 0.5;
        float flow2 = cos(vUv.x * 54.0 + vUv.y * 16.0 + uTime * 8.4) * 0.5 + 0.5;
        float ribbons = sin(vUv.x * 14.0 - sin(vUv.y * 5.0 + uTime * 3.1)) * 0.5 + 0.5;
        float aerated = smoothstep(0.24, 0.86, flow1 * 0.45 + flow2 * 0.35 + ribbons * 0.28);
        float splashBase = smoothstep(0.32, 0.0, vUv.y);
        float edgeFade = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        float vertFade = smoothstep(0.0, 0.1, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
        vec3 deepWater = vec3(0.42, 0.78, 0.88);
        vec3 whiteFoam = vec3(0.98, 0.99, 1.0);
        vec3 col = mix(deepWater, whiteFoam, clamp(aerated * 0.85 + splashBase * 0.55, 0.0, 1.0));
        float alpha = edgeFade * vertFade * (0.48 + aerated * 0.44 + splashBase * 0.12);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `,
  });

  // Curved main plunging curtain + stepped foreground cascade + side trickle veil
  const makeFallSheet = (w: number, h: number, bulge: number) => {
    const g = new THREE.PlaneGeometry(w, h, 10, 18);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const v = (y + h * 0.5) / h; // 0 bottom .. 1 top
      const parabolic = Math.sin(v * Math.PI) * bulge + (1 - v) * bulge * 0.65;
      p.setZ(i, parabolic);
    }
    g.computeVertexNormals();
    disposables.push(g);
    return g;
  };

  const mainFall = new THREE.Mesh(makeFallSheet(13.5, 58, 3.8), waterfallMat);
  mainFall.position.set(0, 29, -2.5);
  const frontFall = new THREE.Mesh(makeFallSheet(9.2, 46, 5.2), waterfallMat);
  frontFall.position.set(1.2, 23, -0.5);
  const sideVeil = new THREE.Mesh(makeFallSheet(5.4, 52, 2.6), waterfallMat);
  sideVeil.position.set(-6.8, 25, -1.8);
  fallGroup.add(mainFall, frontFall, sideVeil);

  // Animated Rising Mist Spray Plumes at Waterfall Plunge Pool
  const mistUniforms = {
    uTime: { value: 0 },
    uTint: {
      value: new THREE.Color(
        initialPreset === 'daylight' ? '#eef8ff' : initialPreset === 'dusk' ? '#c8a6c4' : '#ffe2c2'
      ),
    },
  };
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: mistUniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec2 centered = vUv - vec2(0.5, 0.42);
        float dist = length(centered * vec2(1.0, 1.15));
        float billow = sin(vUv.x * 9.0 + uTime * 0.9) * cos(vUv.y * 8.0 - uTime * 1.45) * 0.14;
        float puff = smoothstep(0.52, 0.08, dist + billow);
        float riseFade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
        gl_FragColor = vec4(uTint, puff * riseFade * 0.44);
      }
    `,
  });
  const mistGeo = new THREE.PlaneGeometry(24, 18);
  disposables.push(waterfallMat, mistMat, mistGeo);

  for (let m = 0; m < 4; m++) {
    const mistPlane = new THREE.Mesh(mistGeo, mistMat);
    mistPlane.position.set((m - 1.5) * 4.5, 7.5 + (m % 2) * 2.5, 4.2 + m * 1.4);
    mistPlane.rotation.y = (m - 1.5) * 0.24;
    fallGroup.add(mistPlane);
  }

  group.add(fallGroup);
  return { group, shojiMat, lanternGlowMat, waterfallUniforms, mistUniforms };
}

/**
 * LANDMARK 4: Sheltered Marina Wooden Pier, Boathouses & Moored Sailboats.
 * Extends cleanly from a calm sandy cove on `beach_straight` (`-right` ocean side)
 * out into the turquoise bay with timber pilings, cambered plank deck, warm harbour lantern posts,
 * twin coastal timber boathouses, and 3 moored sailboats bobbing gently in the cove!
 */
function createShelteredMarinaPier(
  track: CoastalTrack,
  timberPbr: PbrTextureSet,
  stonePbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset,
  disposables: Disposable[]
): {
  group: THREE.Group;
  mooredBoats: Array<{ mesh: THREE.Group; baseY: number; phase: number }>;
  pierLampMat: THREE.MeshStandardMaterial;
  boathouseGlowMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.name = 'ShelteredMarinaWoodenPier';

  // Anchor directly at @world-architect's Marina Cove (`beach_straight` mid, `idx ~170`, `t ~0.121`)
  // Beach waterline meets ocean at `extra ≈ 12..14m`, so anchor stone abutment flush on dry sand at `extra = 9m`!
  const anchor = pickBiomeSample(track, 'beach_straight', 0.53, 0.121);
  const startOffset = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 9.0;
  group.position.set(
    anchor.position.x - anchor.right.x * startOffset,
    0,
    anchor.position.z - anchor.right.z * startOffset
  );
  // Orient +Z of pier extending straight out into the ocean (`-right`)
  group.rotation.y = Math.atan2(-anchor.right.x, -anchor.right.z);

  const timberMat = new THREE.MeshStandardMaterial({
    map: timberPbr.map,
    normalMap: timberPbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.86,
    metalness: 0.02,
  });
  const darkPilingMat = new THREE.MeshStandardMaterial({
    map: timberPbr.map,
    color: '#5a4636',
    roughness: 0.92,
  });
  const stoneQuayMat = new THREE.MeshStandardMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    roughness: 0.9,
  });
  const clapboardMat = new THREE.MeshStandardMaterial({
    color: '#dcd4c6',
    roughness: 0.84,
  });
  const roofSlateMat = new THREE.MeshStandardMaterial({
    color: '#34414f',
    roughness: 0.72,
    metalness: 0.18,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: '#22262b',
    roughness: 0.45,
    metalness: 0.72,
  });
  const pierLampMat = new THREE.MeshStandardMaterial({
    color: '#ffeac0',
    emissive: new THREE.Color('#ffba52'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.2 : initialPreset === 'dusk' ? 4.2 : 2.5,
  });
  const boathouseGlowMat = new THREE.MeshStandardMaterial({
    color: '#ffe4b0',
    emissive: new THREE.Color('#ffa842'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.18 : initialPreset === 'dusk' ? 2.4 : 1.35,
  });
  const boatHullMat = new THREE.MeshStandardMaterial({ color: '#f4f2ec', roughness: 0.34, metalness: 0.08 });
  const boatTrimMat = new THREE.MeshStandardMaterial({ color: '#1b3b5c', roughness: 0.42 });
  const furledSailMat = new THREE.MeshStandardMaterial({ color: '#ece5d6', roughness: 0.88 });

  disposables.push(
    timberMat,
    darkPilingMat,
    stoneQuayMat,
    clapboardMat,
    roofSlateMat,
    ironMat,
    pierLampMat,
    boathouseGlowMat,
    boatHullMat,
    boatTrimMat,
    furledSailMat
  );

  const deckY = 1.68;
  const pierLength = 76;
  const pierWidth = 6.8;

  // Stone shoreline abutment grounding the pier into the beach sand
  const abutGeo = new THREE.BoxGeometry(14.5, 4.2, 10.5);
  abutGeo.translate(0, 0.2, 2.5);
  disposables.push(abutGeo);
  group.add(new THREE.Mesh(abutGeo, stoneQuayMat));

  // Main cambered plank pier deck + cross-bearers + 2 perpendicular L-finger boat slips
  const deckParts: THREE.BufferGeometry[] = [];
  const mainDeck = new THREE.BoxGeometry(pierWidth, 0.34, pierLength);
  mainDeck.translate(0, deckY, pierLength * 0.5);
  deckParts.push(mainDeck);

  // Side timber curb stringers
  for (const side of [-pierWidth * 0.48, pierWidth * 0.48]) {
    const curb = new THREE.BoxGeometry(0.28, 0.26, pierLength);
    curb.translate(side, deckY + 0.24, pierLength * 0.5);
    deckParts.push(curb);
  }

  // Two perpendicular finger docks for moored sailboats
  const fingerSpecs: Array<[number, number, number]> = [
    [13.5, 38, 22],
    [-13.5, 58, 22],
  ];
  for (const [fx, fz, fLen] of fingerSpecs) {
    const fDeck = new THREE.BoxGeometry(fLen, 0.3, 3.6);
    fDeck.translate(fx, deckY - 0.12, fz);
    deckParts.push(fDeck);
  }

  const mergedDeck = mergeGeometries(deckParts);
  deckParts.forEach((g) => g.dispose());
  disposables.push(mergedDeck);
  const deckMesh = new THREE.Mesh(mergedDeck, timberMat);
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  // Weathered Heavy Timber Pilings driven deep into the sandy seabed (`InstancedMesh`)
  const pilingGeo = new THREE.CylinderGeometry(0.26, 0.3, 7.6, 8);
  disposables.push(pilingGeo);
  const pilingPositions: Array<[number, number]> = [];
  for (let z = 6; z <= pierLength; z += 6.5) {
    pilingPositions.push([-pierWidth * 0.46, z], [pierWidth * 0.46, z]);
  }
  // Finger dock pilings
  for (const [fx, fz, fLen] of fingerSpecs) {
    const dir = Math.sign(fx);
    for (let d = 5; d <= fLen; d += 6.5) {
      const px = dir * (pierWidth * 0.5 + d);
      pilingPositions.push([px, fz - 1.5], [px, fz + 1.5]);
    }
  }
  const pilingInst = new THREE.InstancedMesh(pilingGeo, darkPilingMat, pilingPositions.length);
  const dummy = new THREE.Object3D();
  pilingPositions.forEach(([px, pz], idx) => {
    dummy.position.set(px, deckY - 3.3, pz);
    dummy.rotation.set(0, idx * 0.7, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pilingInst.setMatrixAt(idx, dummy.matrix);
  });
  group.add(pilingInst);

  // Warm Harbour Lantern Posts lining both sides of the wooden pier
  const postParts: THREE.BufferGeometry[] = [];
  const bulbParts: THREE.BufferGeometry[] = [];
  for (let z = 12; z <= pierLength - 4; z += 15) {
    const side = ((z / 15) | 0) % 2 === 0 ? -pierWidth * 0.45 : pierWidth * 0.45;
    const pole = new THREE.CylinderGeometry(0.08, 0.11, 3.6, 6);
    pole.translate(side, deckY + 1.85, z);
    postParts.push(pole);
    const arm = new THREE.BoxGeometry(0.7, 0.08, 0.08);
    arm.translate(side - Math.sign(side) * 0.28, deckY + 3.55, z);
    postParts.push(arm);
    const lantern = new THREE.CylinderGeometry(0.18, 0.14, 0.42, 6);
    lantern.translate(side - Math.sign(side) * 0.55, deckY + 3.25, z);
    bulbParts.push(lantern);
  }
  const mergedPosts = mergeGeometries(postParts);
  postParts.forEach((g) => g.dispose());
  const mergedBulbs = mergeGeometries(bulbParts);
  bulbParts.forEach((g) => g.dispose());
  disposables.push(mergedPosts, mergedBulbs);
  group.add(new THREE.Mesh(mergedPosts, ironMat), new THREE.Mesh(mergedBulbs, pierLampMat));

  // Twin Coastal Timber Boathouses (harbour quay root + mid-pier boathouse)
  const buildBoathouse = (bx: number, bz: number, yaw: number, w: number, l: number, h: number) => {
    const bh = new THREE.Group();
    bh.position.set(bx, deckY + 0.15, bz);
    bh.rotation.y = yaw;

    // Support stilts below boathouse
    const stiltParts: THREE.BufferGeometry[] = [];
    for (const sx of [-w * 0.44, 0, w * 0.44]) {
      for (const sz of [-l * 0.44, 0, l * 0.44]) {
        const st = new THREE.CylinderGeometry(0.24, 0.28, 6.2, 7);
        st.translate(sx, -3.1, sz);
        stiltParts.push(st);
      }
    }
    const mergedStilts = mergeGeometries(stiltParts);
    stiltParts.forEach((g) => g.dispose());
    disposables.push(mergedStilts);
    bh.add(new THREE.Mesh(mergedStilts, darkPilingMat));

    // Clapboard timber shell + wide boat-slip entrance recess
    const bodyGeo = new THREE.BoxGeometry(w, h, l);
    bodyGeo.translate(0, h * 0.5, 0);
    disposables.push(bodyGeo);
    bh.add(new THREE.Mesh(bodyGeo, clapboardMat));

    // Overhanging pitched gable slate roof
    const roofW = w * 0.66;
    const rL = new THREE.BoxGeometry(roofW, 0.24, l + 1.4);
    rL.rotateZ(0.46);
    rL.translate(-w * 0.27, h + 0.95, 0);
    const rR = new THREE.BoxGeometry(roofW, 0.24, l + 1.4);
    rR.rotateZ(-0.46);
    rR.translate(w * 0.27, h + 0.95, 0);
    const mergedRoof = mergeGeometries([rL, rR]);
    rL.dispose();
    rR.dispose();
    disposables.push(mergedRoof);
    bh.add(new THREE.Mesh(mergedRoof, roofSlateMat));

    // Warm glowing boat-slip door & side harbour windows
    const slipDoor = new THREE.BoxGeometry(w * 0.54, h * 0.68, 0.22);
    slipDoor.translate(0, h * 0.34, l * 0.5 + 0.05);
    const winSide1 = new THREE.BoxGeometry(0.22, 1.35, 1.8);
    winSide1.translate(w * 0.5 + 0.05, h * 0.58, -l * 0.18);
    const winSide2 = new THREE.BoxGeometry(0.22, 1.35, 1.8);
    winSide2.translate(-w * 0.5 - 0.05, h * 0.58, l * 0.18);
    const mergedGlow = mergeGeometries([slipDoor, winSide1, winSide2]);
    slipDoor.dispose();
    winSide1.dispose();
    winSide2.dispose();
    disposables.push(mergedGlow);
    bh.add(new THREE.Mesh(mergedGlow, boathouseGlowMat));

    group.add(bh);
  };

  buildBoathouse(-9.4, 15.5, 0.08, 7.6, 12.2, 4.6);
  buildBoathouse(8.6, 23.0, -0.04, 6.4, 9.8, 4.1);

  // 3 Moored Coastal Sailboats gently tied alongside the finger docks
  const mooredBoats: Array<{ mesh: THREE.Group; baseY: number; phase: number }> = [];
  const boatConfigs: Array<[number, number, number, number]> = [
    [13.5, 44.5, 0.06, 1.0],
    [16.5, 31.5, Math.PI - 0.05, 0.88],
    [-13.5, 64.5, -0.08, 1.05],
  ];

  boatConfigs.forEach(([bx, bz, yaw, sc], idx) => {
    const boat = new THREE.Group();
    boat.position.set(bx, 0.15, bz);
    boat.rotation.y = yaw;
    boat.scale.setScalar(sc);

    // Tapered sailboat hull
    const hullGeo = new THREE.BoxGeometry(3.1, 1.45, 11.4, 2, 1, 6);
    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const z = hp.getZ(i);
      const zn = z / 5.7;
      const taper = zn > 0 ? Math.max(0.06, 1 - safePow(zn, 1.45)) : Math.max(0.62, 1 - safePow(-zn, 2.0) * 0.36);
      hp.setX(i, hp.getX(i) * taper);
    }
    hullGeo.computeVertexNormals();
    const hull = new THREE.Mesh(hullGeo, boatHullMat);
    hull.position.y = 0.55;
    boat.add(hull);

    // Dark navy bootstripe + coachroof cabin
    const cabinGeo = new THREE.BoxGeometry(2.1, 0.9, 4.4);
    const cabin = new THREE.Mesh(cabinGeo, boatTrimMat);
    cabin.position.set(0, 1.55, -0.6);
    boat.add(cabin);

    // Tall aluminum mast + furled horizontal boom sail
    const mastGeo = new THREE.CylinderGeometry(0.08, 0.12, 13.8, 7);
    const mast = new THREE.Mesh(mastGeo, ironMat);
    mast.position.set(0, 7.8, 0.8);
    boat.add(mast);

    const boomGeo = new THREE.CylinderGeometry(0.18, 0.22, 5.2, 7);
    boomGeo.rotateX(Math.PI / 2);
    const boom = new THREE.Mesh(boomGeo, furledSailMat);
    boom.position.set(0, 2.8, -1.9);
    boat.add(boom);

    const cabinLight = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.34, 1.8), boathouseGlowMat);
    cabinLight.position.set(0, 1.62, -0.4);
    boat.add(cabinLight);

    disposables.push(hullGeo, cabinGeo, mastGeo, boomGeo, cabinLight.geometry);
    group.add(boat);
    mooredBoats.push({ mesh: boat, baseY: 0.15, phase: idx * 2.15 });
  });

  return { group, mooredBoats, pierLampMat, boathouseGlowMat };
}

/**
 * LANDMARK 5: Horizon Festival Coastal Start/Finish Archway Gantry.
 * Placed cleanly ahead of the start pose on `beach_straight` with sleek forged-carbon truss towers,
 * golden Lamborghini accent lighting, illuminated fascia banners & wind-animated waving festival pennants!
 */
function createHorizonFestivalArchway(
  track: CoastalTrack,
  initialPreset: TimeOfDayPreset,
  disposables: Disposable[]
): {
  group: THREE.Group;
  goldAccentMat: THREE.MeshStandardMaterial;
  bannerMat: THREE.MeshStandardMaterial;
  flagUniforms: { uTime: { value: number } };
} {
  const group = new THREE.Group();
  group.name = 'HorizonFestivalStartFinishArchway';

  // Position ~72m ahead of the car's start pose on `beach_straight` (around idx 51) so it frames launch cleanly!
  const startPose = track.getStartPose();
  const startInfo = track.getNearestRoadInfo(startPose.position.x, startPose.position.z);
  const offsetT = 72 / Math.max(track.totalLength, 1000);
  const archSample = track.sampleAt(startInfo.t + offsetT);

  group.position.copy(archSample.position);
  group.rotation.y = Math.atan2(archSample.tangent.x, archSample.tangent.z);

  // Place gantry footings strictly outside road + stone sidewalk (`HALF_ROAD_WIDTH + SHOULDER_WIDTH = 13.5m`)
  // Inner face of 2.6m concrete base sits at `15.4 - 1.3 = 14.1m` (zero shoulder clipping!)
  const towerX = HALF_ROAD_WIDTH + SHOULDER_WIDTH + 1.9;
  const clearHeight = 10.2;
  const spanWidth = towerX * 2 + 2.4;

  // Materials
  const carbonMat = new THREE.MeshStandardMaterial({
    color: '#17191d',
    roughness: 0.36,
    metalness: 0.64,
  });
  const trussSteelMat = new THREE.MeshStandardMaterial({
    color: '#2b3038',
    roughness: 0.42,
    metalness: 0.72,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: '#9c968d',
    roughness: 0.88,
  });
  const goldAccentMat = new THREE.MeshStandardMaterial({
    color: '#ecc033',
    emissive: new THREE.Color('#dfa21e'),
    emissiveIntensity: initialPreset === 'daylight' ? 0.65 : initialPreset === 'dusk' ? 2.6 : 1.65,
    roughness: 0.28,
    metalness: 0.55,
  });
  const bannerTex = createGantryBannerTexture(disposables);
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex.map,
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: bannerTex.emissiveMap,
    emissiveIntensity: initialPreset === 'daylight' ? 0.25 : initialPreset === 'dusk' ? 1.55 : 0.95,
    roughness: 0.4,
    metalness: 0.25,
  });
  disposables.push(carbonMat, trussSteelMat, concreteMat, goldAccentMat, bannerMat);

  // 1. Concrete Anchor Plinths + Sculpted Carbon Side Pylon Towers
  const concreteParts: THREE.BufferGeometry[] = [];
  const carbonParts: THREE.BufferGeometry[] = [];
  const trussParts: THREE.BufferGeometry[] = [];
  const goldParts: THREE.BufferGeometry[] = [];

  for (const side of [-1, 1]) {
    const px = side * towerX;
    // Chamfered concrete base plinth (strictly outside 13.5m sidewalk edge!)
    const base = new THREE.BoxGeometry(2.6, 1.5, 3.6);
    base.translate(px, 0.45, 0);
    concreteParts.push(base);

    // Twin sleek angled carbon outer/inner pylon legs
    const outerLeg = new THREE.BoxGeometry(0.68, clearHeight + 2.4, 2.3);
    outerLeg.translate(px + side * 0.55, (clearHeight + 2.4) * 0.5, 0);
    carbonParts.push(outerLeg);

    const innerLeg = new THREE.BoxGeometry(0.45, clearHeight + 1.8, 1.6);
    innerLeg.translate(px - side * 0.48, (clearHeight + 1.8) * 0.5, 0);
    trussParts.push(innerLeg);

    // Vertical golden LED accent spine facing the road
    const ledSpine = new THREE.BoxGeometry(0.18, clearHeight - 1.2, 0.32);
    ledSpine.translate(px - side * 0.74, clearHeight * 0.52, 0);
    goldParts.push(ledSpine);

    // Diagonal cross-bracing struts inside side tower
    for (let k = 0; k < 4; k++) {
      const brace = new THREE.BoxGeometry(1.15, 0.14, 1.7);
      brace.rotateZ(k % 2 === 0 ? 0.62 : -0.62);
      brace.translate(px, 2.0 + k * 2.1, 0);
      trussParts.push(brace);
    }
  }

  // 2. Overhead 3D Space-Frame Carbon Truss Span
  const topChordF = new THREE.BoxGeometry(spanWidth, 0.38, 0.38);
  topChordF.translate(0, clearHeight + 2.1, 1.05);
  const topChordB = new THREE.BoxGeometry(spanWidth, 0.38, 0.38);
  topChordB.translate(0, clearHeight + 2.1, -1.05);
  const botChordF = new THREE.BoxGeometry(spanWidth, 0.38, 0.38);
  botChordF.translate(0, clearHeight, 1.05);
  const botChordB = new THREE.BoxGeometry(spanWidth, 0.38, 0.38);
  botChordB.translate(0, clearHeight, -1.05);
  carbonParts.push(topChordF, topChordB, botChordF, botChordB);

  // Diagonal truss web bays across the span
  const bays = 12;
  const bayW = spanWidth / bays;
  for (let b = 0; b < bays; b++) {
    const bx = -spanWidth * 0.5 + (b + 0.5) * bayW;
    for (const zOff of [-1.05, 1.05]) {
      const diag = new THREE.BoxGeometry(bayW * 1.18, 0.16, 0.16);
      diag.rotateZ(b % 2 === 0 ? 0.75 : -0.75);
      diag.translate(bx, clearHeight + 1.05, zOff);
      trussParts.push(diag);
    }
    const crossTie = new THREE.BoxGeometry(0.16, 0.16, 2.1);
    crossTie.translate(bx, clearHeight + 2.1, 0);
    trussParts.push(crossTie);
  }

  // Lower golden accent light strip across entire gantry underside
  const underGold = new THREE.BoxGeometry(spanWidth - 1.2, 0.24, 2.28);
  underGold.translate(0, clearHeight - 0.12, 0);
  goldParts.push(underGold);

  const mergedConc = mergeGeometries(concreteParts);
  concreteParts.forEach((g) => g.dispose());
  const mergedCarb = mergeGeometries(carbonParts);
  carbonParts.forEach((g) => g.dispose());
  const mergedTruss = mergeGeometries(trussParts);
  trussParts.forEach((g) => g.dispose());
  const mergedGold = mergeGeometries(goldParts);
  goldParts.forEach((g) => g.dispose());
  disposables.push(mergedConc, mergedCarb, mergedTruss, mergedGold);

  const carbMesh = new THREE.Mesh(mergedCarb, carbonMat);
  carbMesh.castShadow = true;
  const trussMesh = new THREE.Mesh(mergedTruss, trussSteelMat);
  trussMesh.castShadow = true;
  group.add(
    new THREE.Mesh(mergedConc, concreteMat),
    carbMesh,
    trussMesh,
    new THREE.Mesh(mergedGold, goldAccentMat)
  );

  // 3. Illuminated Front & Back Horizon Fascia Signboards
  const fasciaGeo = new THREE.BoxGeometry(spanWidth - 2.6, 2.35, 0.22);
  disposables.push(fasciaGeo);
  const frontFascia = new THREE.Mesh(fasciaGeo, bannerMat);
  frontFascia.position.set(0, clearHeight + 1.05, -1.16);
  frontFascia.rotation.y = Math.PI; // Faces approaching car at start pose (+Z travel)
  const backFascia = new THREE.Mesh(fasciaGeo, bannerMat);
  backFascia.position.set(0, clearHeight + 1.05, 1.16);
  group.add(frontFascia, backFascia);

  // 4. Shader-Animated Waving Festival Pennant Flags & Trackside Feather Banners
  const flagUniforms = { uTime: { value: 0 } };
  const flagMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: flagUniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec3 color;
      varying vec3 vColor;
      varying vec2 vUv;
      void main() {
        vColor = color;
        vUv = uv;
        vec3 p = position;
        // Flutter increases smoothly along the free flag tail (uv.x = 0 pinned, 1 free tip)
        float flutter = sin(uTime * 5.2 + p.x * 0.9 + uv.x * 5.5) * 0.32 * uv.x;
        float ripple = cos(uTime * 8.1 - uv.x * 8.0 + p.y * 1.4) * 0.12 * uv.x;
        p.z += flutter + ripple;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying vec2 vUv;
      void main() {
        float shade = 0.88 + 0.12 * sin(vUv.x * 9.0);
        gl_FragColor = vec4(vColor * shade, 1.0);
      }
    `,
  });

  const flagParts: THREE.BufferGeometry[] = [];
  const flagPalette = [
    new THREE.Color('#e6b82e'),
    new THREE.Color('#f4efe4'),
    new THREE.Color('#1d2026'),
  ];

  const pennantPoleParts: THREE.BufferGeometry[] = [];
  // 9 waving triangular festival pennants arrayed across the top of the gantry
  const pennantCount = 9;
  for (let i = 0; i < pennantCount; i++) {
    const px = THREE.MathUtils.lerp(-spanWidth * 0.42, spanWidth * 0.42, i / (pennantCount - 1));
    // Pole mast
    const pole = new THREE.CylinderGeometry(0.05, 0.06, 3.2, 6);
    pole.translate(px, clearHeight + 3.7, 0);
    pennantPoleParts.push(pole);

    // Subdivided fluttering pennant banner
    const pGeo = new THREE.PlaneGeometry(2.1, 1.15, 8, 2);
    const pp = pGeo.attributes.position;
    const puv = pGeo.attributes.uv;
    const pCols = new Float32Array(pp.count * 3);
    const col = flagPalette[i % flagPalette.length];
    for (let v = 0; v < pp.count; v++) {
      const u = puv.getX(v);
      // Taper height toward pennant tail tip
      pp.setY(v, pp.getY(v) * (1 - u * 0.68));
      pp.setX(v, pp.getX(v) + 1.05);
      pCols[v * 3] = col.r;
      pCols[v * 3 + 1] = col.g;
      pCols[v * 3 + 2] = col.b;
    }
    pGeo.setAttribute('color', new THREE.BufferAttribute(pCols, 3));
    pGeo.translate(px, clearHeight + 4.65, 0);
    flagParts.push(pGeo);
  }

  const mergedPennantPoles = mergeGeometries(pennantPoleParts);
  pennantPoleParts.forEach((g) => g.dispose());
  const mergedFlags = mergeGeometries(flagParts);
  flagParts.forEach((g) => g.dispose());
  disposables.push(mergedPennantPoles, mergedFlags, flagMat);
  group.add(new THREE.Mesh(mergedPennantPoles, trussSteelMat), new THREE.Mesh(mergedFlags, flagMat));

  return { group, goldAccentMat, bannerMat, flagUniforms };
}

/**
 * Creates all 5 monumental multi-part coastal architectural landmarks aligned cleanly
 * with the expanded ~10.5 km `CoastalTrack` spline (ZERO road intrusion, ZERO plain boxes).
 */
export function createCoastalLandmarks(
  track: CoastalTrack,
  cliffPbr: PbrTextureSet,
  initialPreset: TimeOfDayPreset
): CoastalPropsController {
  const root = new THREE.Group();
  root.name = 'CoastalHeroLandmarks';
  const disposables: Disposable[] = [];

  // Shared high-detail procedural masonry & timber PBR textures
  const stonePbr = createStoneMasonryPbr();
  const timberPbr = createTimberPbr();
  disposables.push(stonePbr, timberPbr);

  // 1. Iconic Coastal Lighthouse on Rocky Headland
  const lighthouse = createCoastalLighthouse(
    track,
    cliffPbr,
    stonePbr,
    timberPbr,
    initialPreset,
    disposables
  );
  root.add(lighthouse.group);

  // 2. Grand Bay Suspension Bridge & Illuminated Distant Bay City Skyline
  const bridgeAndSkyline = createGrandBridgeAndBaySkyline(
    track,
    stonePbr,
    initialPreset,
    disposables
  );
  root.add(bridgeAndSkyline.group);

  // 3. Clifftop Vermilion Shrine / Horizon Scenic Pagoda Overlook & Cascading Waterfall
  const shrineAndWaterfall = createClifftopShrineAndWaterfall(
    track,
    cliffPbr,
    stonePbr,
    timberPbr,
    initialPreset,
    disposables
  );
  root.add(shrineAndWaterfall.group);

  // 4. Sheltered Marina Wooden Pier, Boathouses & Moored Sailboats
  const marina = createShelteredMarinaPier(
    track,
    timberPbr,
    stonePbr,
    initialPreset,
    disposables
  );
  root.add(marina.group);

  // 5. Horizon Festival Coastal Start/Finish Archway Gantry
  const archway = createHorizonFestivalArchway(track, initialPreset, disposables);
  root.add(archway.group);

  let beaconBaseIntensity =
    initialPreset === 'daylight' ? 0.8 : initialPreset === 'dusk' ? 4.4 : 2.8;

  const setTimeOfDay = (preset: TimeOfDayPreset) => {
    const isDay = preset === 'daylight';
    const isDusk = preset === 'dusk';

    // Lighthouse beacon & volumetric beam intensity
    lighthouse.lanternMat.emissiveIntensity = isDay ? 1.1 : isDusk ? 4.6 : 3.2;
    lighthouse.cottageGlowMat.emissiveIntensity = isDay ? 0.14 : isDusk ? 2.5 : 1.35;
    lighthouse.beamUniforms.uOpacity.value = isDay ? 0.12 : isDusk ? 0.56 : 0.38;
    lighthouse.beamUniforms.uColor.value.set(isDay ? '#fff8df' : isDusk ? '#ffe29c' : '#ffd884');

    // Grand Bay Bridge & Skyline
    bridgeAndSkyline.windowMat.emissiveIntensity = isDay ? 0.12 : isDusk ? 2.6 : 1.35;
    beaconBaseIntensity = isDay ? 0.75 : isDusk ? 4.4 : 2.8;
    bridgeAndSkyline.beaconMat.emissiveIntensity = beaconBaseIntensity;
    bridgeAndSkyline.roadLampMat.emissiveIntensity = isDay ? 0.18 : isDusk ? 4.6 : 2.7;

    // Clifftop Vermilion Shrine & Waterfall Mist Tint
    shrineAndWaterfall.shojiMat.emissiveIntensity = isDay ? 0.18 : isDusk ? 2.7 : 1.5;
    shrineAndWaterfall.lanternGlowMat.emissiveIntensity = isDay ? 0.28 : isDusk ? 4.0 : 2.4;
    shrineAndWaterfall.mistUniforms.uTint.value.set(
      isDay ? '#eff8ff' : isDusk ? '#c9a9c8' : '#ffe2c2'
    );

    // Marina Pier & Boathouses
    marina.pierLampMat.emissiveIntensity = isDay ? 0.18 : isDusk ? 4.4 : 2.5;
    marina.boathouseGlowMat.emissiveIntensity = isDay ? 0.16 : isDusk ? 2.5 : 1.35;

    // Horizon Start/Finish Archway Gantry
    archway.goldAccentMat.emissiveIntensity = isDay ? 0.65 : isDusk ? 2.7 : 1.65;
    archway.bannerMat.emissiveIntensity = isDay ? 0.22 : isDusk ? 1.65 : 0.95;
  };

  const update = (elapsed: number) => {
    // Rotate lighthouse volumetric Fresnel beam smoothly across the bay
    lighthouse.beamPivot.rotation.y = elapsed * 0.42;
    lighthouse.beamUniforms.uTime.value = elapsed;

    // Animate waterfall cascade & rising plunge-pool mist
    shrineAndWaterfall.waterfallUniforms.uTime.value = elapsed;
    shrineAndWaterfall.mistUniforms.uTime.value = elapsed;

    // Animate waving festival pennants on Start/Finish gantry
    archway.flagUniforms.uTime.value = elapsed;

    // Gentle harbour swell rocking on moored marina sailboats
    const boats = marina.mooredBoats;
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      b.mesh.position.y = b.baseY + Math.sin(elapsed * 1.35 + b.phase) * 0.12;
      b.mesh.rotation.z = Math.sin(elapsed * 1.1 + b.phase) * 0.042;
      b.mesh.rotation.x = Math.cos(elapsed * 0.85 + b.phase) * 0.024;
    }

    // Smooth aviation warning beacon pulse on bridge pylons & bay spire
    const pulse = 0.72 + 0.28 * Math.sin(elapsed * 2.6);
    bridgeAndSkyline.beaconMat.emissiveIntensity = beaconBaseIntensity * pulse;
  };

  const dispose = () => {
    root.removeFromParent();
    for (let i = 0; i < disposables.length; i++) {
      disposables[i].dispose();
    }
  };

  return { root, setTimeOfDay, update, dispose };
}
