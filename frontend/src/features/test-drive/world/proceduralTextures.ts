import * as THREE from 'three';

/** Deterministic PRNG for repeatable high-detail procedural textures. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fast smooth 2D tileable value noise (wraps seamlessly on [0, period)). */
function tileHash(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function tileNoise(u: number, v: number, period: number, seed: number): number {
  const fx = u * period;
  const fy = v * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const a = tileHash(ix, iy, period, seed);
  const b = tileHash(ix + 1, iy, period, seed);
  const c = tileHash(ix, iy + 1, period, seed);
  const d = tileHash(ix + 1, iy + 1, period, seed);

  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = basePeriod;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise(u, v, freq, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

interface TextureConfig {
  isColor: boolean;
  anisotropy?: number;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
}

/**
 * Standardizes GPU sampling & color space across ALL textures per `threejs-textures` & `threejs-materials`:
 * - `SRGBColorSpace` ONLY for albedo (`map`) and `emissiveMap` color data.
 * - `NoColorSpace` strictly for normal, roughness, metalness, and AO scalar maps.
 * - Full trilinear mipmapping + high anisotropic filtering (8..16) for crisp grazing angles.
 */
function configureTexture<T extends THREE.Texture>(tex: T, cfg: TextureConfig): T {
  tex.wrapS = cfg.wrapS ?? THREE.RepeatWrapping;
  tex.wrapT = cfg.wrapT ?? THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = cfg.anisotropy ?? 16;
  tex.colorSpace = cfg.isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const isBrowser =
  typeof document !== 'undefined' && typeof Image !== 'undefined';

/** Shared image-element fetch cache so multiple callers never duplicate HTTP/JPEG decodes. */
const imageCache = new Map<string, Promise<HTMLImageElement>>();
let sharedImageLoader: THREE.ImageLoader | null = null;

function loadCachedImage(url: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(url);
  if (cached) return cached;

  if (!sharedImageLoader) {
    sharedImageLoader = new THREE.ImageLoader();
  }

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    sharedImageLoader!.load(
      url,
      (img) => resolve(img),
      undefined,
      (err) => {
        imageCache.delete(url);
        reject(err);
      }
    );
  });

  imageCache.set(url, promise);
  return promise;
}

/**
 * Wraps an RGBA pixel buffer as a browser `THREE.Texture(canvas)` so its `.image` can be upgraded
 * in-place to a real photoscanned `HTMLImageElement` with ZERO black flash & ZERO shader recompile.
 * Falls back cleanly to a `THREE.DataTexture` in headless SSR environments.
 */
function createUpgradableRgbaTexture(
  data: Uint8Array,
  size: number,
  cfg: TextureConfig
): THREE.Texture {
  if (isBrowser) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const imgData = ctx.createImageData(size, size);
      imgData.data.set(data);
      ctx.putImageData(imgData, 0, 0);
      return configureTexture(new THREE.Texture(canvas), cfg);
    }
  }
  return configureTexture(new THREE.DataTexture(data, size, size, THREE.RGBAFormat), cfg);
}

/** Converts a scalar height buffer (size x size, 0..1) into tangent-space RGBA normal bytes. */
function heightBufferToNormalBytes(
  heights: Float32Array,
  size: number,
  strength: number
): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const invLen = 1 / Math.hypot(dX, dY, 1);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  return data;
}

/** Converts a scalar height buffer into a tangent-space Normal `DataTexture` (`NoColorSpace`). */
function heightToNormalDataTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  anisotropy = 8
): THREE.DataTexture {
  const data = heightBufferToNormalBytes(heights, size, strength);
  return configureTexture(new THREE.DataTexture(data, size, size, THREE.RGBAFormat), {
    isColor: false,
    anisotropy,
  });
}

/** Packs AO (R) + Roughness (G) + Metalness=0 (B) fallback bytes matching Poly Haven `arm.jpg` layout. */
function buildFallbackArmBytes(
  heights: Float32Array,
  roughs: Float32Array,
  size: number
): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const ao = THREE.MathUtils.clamp(0.72 + heights[i] * 0.28, 0.35, 1.0);
    const r = THREE.MathUtils.clamp(roughs[i], 0.08, 1.0);
    const idx = i * 4;
    data[idx] = Math.round(ao * 255); // Red = AO
    data[idx + 1] = Math.round(r * 255); // Green = Roughness
    data[idx + 2] = 0; // Blue = Metalness (dielectric)
    data[idx + 3] = 255;
  }
  return data;
}

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap?: THREE.Texture;
  aoMap?: THREE.Texture;
  dispose: () => void;
}

interface PolyHavenFallbackBuffers {
  size: number;
  albedoBytes: Uint8Array;
  heights: Float32Array;
  roughs: Float32Array;
  normalStrength: number;
}

const POLY_HAVEN_TEX_BASE = '/assets/coastal/textures';

/**
 * Creates a full 4-slot PBR texture set (`map`, `normalMap`, `roughnessMap`, `aoMap`) backed by
 * an instant procedural fallback on frame 0 (zero black flash, zero late shader rebuild) that
 * progressively upgrades in-place to real 1K Poly Haven CC0 photoscanned textures (`diffuse.jpg`,
 * `nor_gl.jpg`, and packed `arm.jpg` where R=AO, G=Roughness, B=Metalness).
 */
function createProgressivePolyHavenPbr(
  assetFolder: string,
  fallback: PolyHavenFallbackBuffers,
  anisotropy = 16
): PbrTextureSet {
  const map = createUpgradableRgbaTexture(fallback.albedoBytes, fallback.size, {
    isColor: true,
    anisotropy,
  });

  const normalBytes = heightBufferToNormalBytes(
    fallback.heights,
    fallback.size,
    fallback.normalStrength
  );
  const normalMap = createUpgradableRgbaTexture(normalBytes, fallback.size, {
    isColor: false,
    anisotropy,
  });

  // Packed ARM texture (R = AO, G = Roughness, B = Metalness) shared across `aoMap` & `roughnessMap`
  const armBytes = buildFallbackArmBytes(fallback.heights, fallback.roughs, fallback.size);
  const armMap = createUpgradableRgbaTexture(armBytes, fallback.size, {
    isColor: false,
    anisotropy,
  });

  let disposed = false;

  if (isBrowser) {
    const base = `${POLY_HAVEN_TEX_BASE}/${assetFolder}`;

    const upgradeTexture = (tex: THREE.Texture, url: string) => {
      loadCachedImage(url)
        .then((img) => {
          if (disposed) return;
          tex.image = img;
          tex.needsUpdate = true;
        })
        .catch(() => {
          // Keep crisp procedural fallback silently if asset is unavailable
        });
    };

    upgradeTexture(map, `${base}/diffuse.jpg`);
    upgradeTexture(normalMap, `${base}/nor_gl.jpg`);
    upgradeTexture(armMap, `${base}/arm.jpg`);
  }

  return {
    map,
    normalMap,
    roughnessMap: armMap,
    aoMap: armMap,
    dispose: () => {
      disposed = true;
      map.dispose();
      normalMap.dispose();
      armMap.dispose();
    },
  };
}

/**
 * Seamless tileable Ocean Wave Normal Map for Three.js planar-reflection `Water`.
 * Combines multi-directional open-ocean swells + crisp capillary wind ripples.
 */
export function createWaterNormalsTexture(): THREE.DataTexture {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const swell =
        Math.sin(u * Math.PI * 4 + v * Math.PI * 2) * 0.22 +
        Math.cos(v * Math.PI * 6 - u * Math.PI * 2) * 0.18 +
        Math.sin((u - v) * Math.PI * 8) * 0.08;
      const mid = tileFbm(u, v, 6, 4, 771) * 0.68;
      const detail = tileFbm(u + 0.37, v + 0.19, 18, 3, 919) * 0.28;
      heights[y * size + x] = swell + mid + detail;
    }
  }
  return heightToNormalDataTexture(heights, size, 2.35, 8);
}

/** Paints weathered Forza coastal highway lane markings + shoulder sand dust onto the road canvas. */
function drawCoastalHighwayMarkings(ctx: CanvasRenderingContext2D, size: number) {
  const rng = mulberry32(4207);

  // Subtle worn darker tire-track patina along the 4 primary wheel paths
  const tracks = [0.19, 0.34, 0.66, 0.81];
  tracks.forEach((tx) => {
    const gx = tx * size;
    const grad = ctx.createLinearGradient(gx - 54, 0, gx + 54, 0);
    grad.addColorStop(0, 'rgba(18,19,22,0)');
    grad.addColorStop(0.5, 'rgba(18,19,22,0.24)');
    grad.addColorStop(1, 'rgba(18,19,22,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx - 54, 0, 108, size);
  });

  // Light coastal sand wind-drift hugging the outermost road shoulders
  const leftDust = ctx.createLinearGradient(0, 0, size * 0.085, 0);
  leftDust.addColorStop(0, 'rgba(202,180,148,0.28)');
  leftDust.addColorStop(1, 'rgba(202,180,148,0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, size * 0.085, size);

  const rightDust = ctx.createLinearGradient(size * 0.915, 0, size, 0);
  rightDust.addColorStop(0, 'rgba(202,180,148,0)');
  rightDust.addColorStop(1, 'rgba(202,180,148,0.24)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(size * 0.915, 0, size * 0.085, size);

  // Weathered painted markings with natural micro-abrasion letting aggregate subtly peek through
  const paintWeatheredStripe = (
    x: number,
    y: number,
    w: number,
    h: number,
    fillStyle: string
  ) => {
    ctx.fillStyle = fillStyle;
    ctx.fillRect(x, y, w, h);

    const chipCount = Math.max(12, Math.floor((w * h) / 56));
    for (let k = 0; k < chipCount; k++) {
      const px = x + rng() * w;
      const py = y + rng() * h;
      const edgeBias = Math.abs((px - x) / Math.max(w, 1) - 0.5) * 2;
      if (rng() < 0.22 + edgeBias * 0.4) {
        const v = 46 + Math.floor(rng() * 18);
        ctx.fillStyle = `rgba(${v},${v + 1},${v + 3},0.55)`;
        ctx.fillRect(px, py, 2 + rng() * 2, 2 + rng() * 3);
      }
    }
  };

  // Crisp white outer edge lines
  paintWeatheredStripe(Math.floor(size * 0.044), 0, 15, size, 'rgba(242, 239, 230, 0.93)');
  paintWeatheredStripe(Math.floor(size * 0.956) - 15, 0, 15, size, 'rgba(242, 239, 230, 0.93)');

  // Double-gold Forza coastal center divider
  paintWeatheredStripe(Math.floor(size * 0.5) - 17, 0, 11, size, 'rgba(236, 177, 42, 0.95)');
  paintWeatheredStripe(Math.floor(size * 0.5) + 6, 0, 11, size, 'rgba(236, 177, 42, 0.95)');

  // Crisp dashed lane separators
  for (let y = 0; y < size; y += 256) {
    paintWeatheredStripe(Math.floor(size * 0.27), y + 36, 9, 128, 'rgba(238, 237, 230, 0.80)');
    paintWeatheredStripe(Math.floor(size * 0.73) - 9, y + 36, 9, 128, 'rgba(238, 237, 230, 0.80)');
  }
}

/**
 * AAA dry coastal highway asphalt PBR set (`map`, `normalMap`, `roughnessMap`, `aoMap`).
 * - Frame 0: Crisp procedural dry matte-satin coastal tarmac + Forza highway stripes (zero black flash).
 * - Progressive Wave 2 upgrade: composites real photoscanned Poly Haven `asphalt_02/diffuse.jpg`
 *   (2×3 square-aspect tiling across the 18m × 28m road UV cell) right beneath the crisp weathered
 *   highway stripes, paired with real `asphalt_02/nor_gl.jpg`, `asphalt_02/rough.jpg`, and `asphalt_02/arm.jpg`
 *   at exact `(2, 3)` UV registration!
 */
export function createHighwayAsphaltPbr(): PbrTextureSet {
  const size = 1024;
  const tileU = 2;
  const tileV = 3;

  // Frame-0 procedural normal, roughness, and AO fallback buffers (fast 128px, upgraded in-place to 1K scans)
  const fSize = 128;
  const nHeights = new Float32Array(fSize * fSize);
  const fRoughs = new Float32Array(fSize * fSize);
  for (let y = 0; y < fSize; y++) {
    const v = y / fSize;
    for (let x = 0; x < fSize; x++) {
      const u = x / fSize;
      const g = tileFbm(u, v, 16, 3, 551) * 0.6 + tileNoise(u, v, 48, 882) * 0.4;
      nHeights[y * fSize + x] = g;
      // Calibrated dry matte-satin tarmac roughness [0.76..0.95]
      fRoughs[y * fSize + x] = 0.8 + (1 - g) * 0.14;
    }
  }

  const normalMap = createUpgradableRgbaTexture(
    heightBufferToNormalBytes(nHeights, fSize, 1.55),
    fSize,
    { isColor: false, anisotropy: 16 }
  );
  normalMap.repeat.set(tileU, tileV);

  const roughBytes = new Uint8Array(fSize * fSize * 4);
  for (let i = 0; i < fSize * fSize; i++) {
    const v = Math.round(fRoughs[i] * 255);
    roughBytes[i * 4] = v;
    roughBytes[i * 4 + 1] = v;
    roughBytes[i * 4 + 2] = v;
    roughBytes[i * 4 + 3] = 255;
  }
  const roughnessMap = createUpgradableRgbaTexture(roughBytes, fSize, {
    isColor: false,
    anisotropy: 16,
  });
  roughnessMap.repeat.set(tileU, tileV);

  const aoMap = createUpgradableRgbaTexture(
    buildFallbackArmBytes(nHeights, fRoughs, fSize),
    fSize,
    { isColor: false, anisotropy: 16 }
  );
  aoMap.repeat.set(tileU, tileV);

  // Frame-0 procedural diffuse road canvas with crisp lane markings
  let map: THREE.Texture;
  let colorCanvas: HTMLCanvasElement | null = null;

  if (isBrowser) {
    colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const ctx = colorCanvas.getContext('2d')!;

    ctx.fillStyle = '#33363b';
    ctx.fillRect(0, 0, size, size);

    const rng = mulberry32(4201);
    for (let i = 0; i < 48; i++) {
      const rx = rng() * size;
      const ry = rng() * size;
      const rad = 45 + rng() * 120;
      const tone = 44 + Math.floor(rng() * 16);
      const g = ctx.createRadialGradient(rx, ry, 4, rx, ry, rad);
      g.addColorStop(0, `rgba(${tone + 1},${tone + 2},${tone + 4},0.2)`);
      g.addColorStop(1, 'rgba(51,54,59,0)');
      ctx.fillStyle = g;
      ctx.fillRect(rx - rad, ry - rad, rad * 2, rad * 2);
    }

    for (let i = 0; i < 42000; i++) {
      const x = Math.floor(rng() * size);
      const y = Math.floor(rng() * size);
      const v = 36 + Math.floor(rng() * 34);
      ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
      ctx.fillRect(x, y, 2, 2);
    }

    drawCoastalHighwayMarkings(ctx, size);

    map = configureTexture(new THREE.CanvasTexture(colorCanvas), {
      isColor: true,
      anisotropy: 16,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.RepeatWrapping,
    });
  } else {
    const fallbackBytes = new Uint8Array(fSize * fSize * 4);
    for (let i = 0; i < fSize * fSize; i++) {
      const v = Math.round(48 + nHeights[i] * 24);
      fallbackBytes[i * 4] = v;
      fallbackBytes[i * 4 + 1] = v + 1;
      fallbackBytes[i * 4 + 2] = v + 3;
      fallbackBytes[i * 4 + 3] = 255;
    }
    map = configureTexture(new THREE.DataTexture(fallbackBytes, fSize, fSize, THREE.RGBAFormat), {
      isColor: true,
      anisotropy: 16,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.RepeatWrapping,
    });
  }

  let disposed = false;

  if (isBrowser && colorCanvas) {
    const base = `${POLY_HAVEN_TEX_BASE}/asphalt_02`;

    // Composite real Poly Haven `asphalt_02/diffuse.jpg` (2x3 tiled) right underneath crisp highway stripes
    loadCachedImage(`${base}/diffuse.jpg`)
      .then((img) => {
        if (disposed || !colorCanvas) return;
        const ctx = colorCanvas.getContext('2d');
        if (!ctx) return;

        const tileW = size / tileU;
        const tileH = size / tileV;
        for (let ty = 0; ty < tileV; ty++) {
          for (let tx = 0; tx < tileU; tx++) {
            ctx.drawImage(img, tx * tileW, ty * tileH, tileW, tileH);
          }
        }

        // Subtle dry charcoal coastal tarmac balance so white/gold Forza lane markings pop crisply
        ctx.fillStyle = 'rgba(26, 28, 33, 0.22)';
        ctx.fillRect(0, 0, size, size);

        drawCoastalHighwayMarkings(ctx, size);
        map.needsUpdate = true;
      })
      .catch(() => {
        // Keep procedural fallback silently
      });

    // Real Poly Haven `asphalt_02/nor_gl.jpg`
    loadCachedImage(`${base}/nor_gl.jpg`)
      .then((img) => {
        if (disposed) return;
        normalMap.image = img;
        normalMap.needsUpdate = true;
      })
      .catch(() => {});

    // Real Poly Haven `asphalt_02/rough.jpg`
    loadCachedImage(`${base}/rough.jpg`)
      .then((img) => {
        if (disposed) return;
        roughnessMap.image = img;
        roughnessMap.needsUpdate = true;
      })
      .catch(() => {});

    // Real Poly Haven `asphalt_02/arm.jpg` (Red channel = micro-aggregate AO)
    loadCachedImage(`${base}/arm.jpg`)
      .then((img) => {
        if (disposed) return;
        aoMap.image = img;
        aoMap.needsUpdate = true;
      })
      .catch(() => {});
  }

  return {
    map,
    normalMap,
    roughnessMap,
    aoMap,
    dispose: () => {
      disposed = true;
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      aoMap.dispose();
    },
  };
}

/**
 * Stratified Mediterranean / Amalfi limestone cliff PBR set (`cliff_side`).
 * Frame-0 instant procedural strata fallback -> progressive 1K Poly Haven `cliff_side` upgrade!
 */
export function createStratifiedCliffPbr(): PbrTextureSet {
  const size = 128;
  const albedoBytes = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = tileFbm(u, v, 3, 3, 103) * 0.26;
      const strataRaw = Math.sin((v + warp) * Math.PI * 8) * 0.5 + 0.5;
      const strata = Math.floor(strataRaw * 4) * 0.16 + strataRaw * 0.36;
      const fractures = tileFbm(u * 1.4 + warp * 0.4, v * 1.2, 6, 4, 211);
      const ridgeCracks = Math.abs(tileFbm(u, v, 10, 3, 419) * 2 - 1);

      const h = fractures * 0.48 + ridgeCracks * 0.28 + strata * 0.24;
      heights[y * size + x] = h;
      roughs[y * size + x] = 0.95 - h * 0.14;

      const lit = Math.pow(Math.max(0.01, h), 0.94);
      const idx = (y * size + x) * 4;
      albedoBytes[idx] = Math.min(255, Math.round(112 + lit * 98 + strataRaw * 14));
      albedoBytes[idx + 1] = Math.min(255, Math.round(98 + lit * 84 + strataRaw * 10));
      albedoBytes[idx + 2] = Math.min(255, Math.round(82 + lit * 66 + strataRaw * 6));
      albedoBytes[idx + 3] = 255;
    }
  }

  return createProgressivePolyHavenPbr(
    'cliff_side',
    { size, albedoBytes, heights, roughs, normalStrength: 2.5 },
    16
  );
}

/**
 * Alpine Grass & Fractured Mountain Rock PBR set (`aerial_grass_rock`).
 * Frame-0 instant procedural grass-rock blend -> progressive 1K Poly Haven `aerial_grass_rock` upgrade!
 * Built specifically for the 220m central alpine mountain range & upper mountain ridges.
 */
export function createAlpineGrassRockPbr(): PbrTextureSet {
  const size = 128;
  const albedoBytes = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const rockMask = THREE.MathUtils.smoothstep(tileFbm(u, v, 4, 4, 617), 0.42, 0.66);
      const detail = tileFbm(u, v, 14, 3, 727);
      const h = THREE.MathUtils.lerp(0.32 + detail * 0.35, 0.55 + detail * 0.45, rockMask);
      heights[y * size + x] = h;
      roughs[y * size + x] = THREE.MathUtils.lerp(0.92, 0.86, rockMask);

      const grassR = 66 + detail * 38;
      const grassG = 94 + detail * 44;
      const grassB = 50 + detail * 24;
      const rockR = 132 + detail * 48;
      const rockG = 124 + detail * 44;
      const rockB = 112 + detail * 38;

      const idx = (y * size + x) * 4;
      albedoBytes[idx] = Math.round(THREE.MathUtils.lerp(grassR, rockR, rockMask));
      albedoBytes[idx + 1] = Math.round(THREE.MathUtils.lerp(grassG, rockG, rockMask));
      albedoBytes[idx + 2] = Math.round(THREE.MathUtils.lerp(grassB, rockB, rockMask));
      albedoBytes[idx + 3] = 255;
    }
  }

  return createProgressivePolyHavenPbr(
    'aerial_grass_rock',
    { size, albedoBytes, heights, roughs, normalStrength: 2.1 },
    16
  );
}

/**
 * Golden wind-rippled coastal beach sand PBR set (`coast_sand_01`).
 * Frame-0 instant procedural wind-rippled sand -> progressive 1K Poly Haven `coast_sand_01` upgrade!
 */
export function createBeachSandPbr(): PbrTextureSet {
  const size = 128;
  const albedoBytes = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const windWarp = tileFbm(u, v, 4, 3, 401) * 3.4;
      const ripple = Math.sin(u * Math.PI * 16 + windWarp) * 0.5 + 0.5;
      const grain = tileFbm(u, v, 20, 3, 509);
      const h = ripple * 0.5 + grain * 0.5;
      heights[y * size + x] = h;
      roughs[y * size + x] = 0.84 + (1 - ripple) * 0.1;

      const idx = (y * size + x) * 4;
      albedoBytes[idx] = Math.min(255, Math.round(196 + h * 42));
      albedoBytes[idx + 1] = Math.min(255, Math.round(169 + h * 36));
      albedoBytes[idx + 2] = Math.min(255, Math.round(126 + h * 30));
      albedoBytes[idx + 3] = 255;
    }
  }

  return createProgressivePolyHavenPbr(
    'coast_sand_01',
    { size, albedoBytes, heights, roughs, normalStrength: 1.55 },
    16
  );
}

/**
 * Weathered Mediterranean stone masonry PBR set (`byzantine_stone_wall`).
 * Frame-0 instant procedural Amalfi ashlar stone fallback -> progressive 1K Poly Haven `byzantine_stone_wall` upgrade!
 * Used for stone curbs, retaining walls, coastal balustrades, viaduct piers, lighthouse bases & villa terraces.
 */
export function createStoneMasonryPbr(): PbrTextureSet {
  const size = 128;
  const albedoBytes = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const rows = 8;
  const cols = 4;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowF = v * rows;
    const rowIdx = Math.floor(rowF);
    const localV = rowF - rowIdx;
    const stagger = (rowIdx % 2) * 0.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const colF = (u + stagger / cols) * cols;
      const colIdx = Math.floor(colF);
      const localU = colF - colIdx;

      const blockHash = tileHash(colIdx, rowIdx, cols * 2, 1907);
      const distU = Math.min(localU, 1 - localU);
      const distV = Math.min(localV, 1 - localV);
      const blockMask =
        THREE.MathUtils.smoothstep(distU, 0.035, 0.11) *
        THREE.MathUtils.smoothstep(distV, 0.055, 0.15);

      const grain = tileFbm(u, v, 14, 3, 1423);
      const h = THREE.MathUtils.lerp(0.16, 0.62 + blockHash * 0.16 + grain * 0.2, blockMask);
      heights[y * size + x] = h;
      roughs[y * size + x] = THREE.MathUtils.lerp(0.95, 0.82 + (1 - grain) * 0.1, blockMask);

      const warm = (blockHash - 0.5) * 26;
      const idx = (y * size + x) * 4;
      albedoBytes[idx] = Math.round(
        THREE.MathUtils.clamp(THREE.MathUtils.lerp(106, 178 + warm + grain * 24, blockMask), 0, 255)
      );
      albedoBytes[idx + 1] = Math.round(
        THREE.MathUtils.clamp(THREE.MathUtils.lerp(100, 165 + warm * 0.78 + grain * 20, blockMask), 0, 255)
      );
      albedoBytes[idx + 2] = Math.round(
        THREE.MathUtils.clamp(THREE.MathUtils.lerp(90, 144 + warm * 0.45 + grain * 16, blockMask), 0, 255)
      );
      albedoBytes[idx + 3] = 255;
    }
  }

  return createProgressivePolyHavenPbr(
    'byzantine_stone_wall',
    { size, albedoBytes, heights, roughs, normalStrength: 2.6 },
    16
  );
}

/**
 * Mediterranean Terracotta Clay Roof Tiles PBR set (`clay_roof_tiles_02`).
 * Frame-0 instant procedural curved clay tiles -> progressive 1K Poly Haven `clay_roof_tiles_02` upgrade!
 * Ideal for Amalfi villas, lighthouse keeper's cottage & coastal boathouse roofs.
 */
export function createClayRoofTilesPbr(): PbrTextureSet {
  const size = 128;
  const albedoBytes = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const cols = 8;
  const rows = 6;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowF = v * rows;
    const rowIdx = Math.floor(rowF);
    const localV = rowF - rowIdx;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const colF = u * cols;
      const colIdx = Math.floor(colF);
      const localU = colF - colIdx;

      const barrelArch = Math.sin(localU * Math.PI);
      const overlapLip = THREE.MathUtils.smoothstep(localV, 0.0, 0.14);
      const tileVar = tileHash(colIdx, rowIdx, cols * 2, 5107);
      const weather = tileFbm(u, v, 12, 3, 5413);

      const h = (0.28 + barrelArch * 0.56) * overlapLip + weather * 0.12;
      heights[y * size + x] = h;
      roughs[y * size + x] = 0.78 + (1 - barrelArch) * 0.14;

      const shade = 0.74 + barrelArch * 0.26;
      const idx = (y * size + x) * 4;
      albedoBytes[idx] = Math.round(
        THREE.MathUtils.clamp((174 + (tileVar - 0.5) * 32 + weather * 18) * shade, 0, 255)
      );
      albedoBytes[idx + 1] = Math.round(
        THREE.MathUtils.clamp((94 + (tileVar - 0.5) * 20 + weather * 12) * shade, 0, 255)
      );
      albedoBytes[idx + 2] = Math.round(
        THREE.MathUtils.clamp((64 + (tileVar - 0.5) * 14 + weather * 8) * shade, 0, 255)
      );
      albedoBytes[idx + 3] = 255;
    }
  }

  return createProgressivePolyHavenPbr(
    'clay_roof_tiles_02',
    { size, albedoBytes, heights, roughs, normalStrength: 2.4 },
    16
  );
}

/**
 * Warm weathered hinoki / cedar timber planks PBR set (`map`, `normalMap`, `roughnessMap`, `aoMap`).
 * Built for marina piers, lifeguard watchtowers, boathouses & pavilion eaves.
 */
export function createTimberPbr(): PbrTextureSet {
  const size = 256;
  const colorData = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const roughs = new Float32Array(size * size);
  const plankCount = 8;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const plankF = u * plankCount;
      const plankIdx = Math.floor(plankF);
      const localU = plankF - plankIdx;

      const buttOffset = tileHash(plankIdx, 3, plankCount * 2, 3109);
      const localV = (v + buttOffset) % 1;
      const plankTone = tileHash(plankIdx, 7, plankCount * 2, 3517);
      const plankAge = tileHash(plankIdx + 5, 11, plankCount * 2, 3911);

      const warp = tileFbm(u * 2.2, v * 0.45, 6, 3, 4127 + plankIdx * 13) * 0.45;
      const rings = Math.sin((localU * 9.5 + warp * 5.2 + plankTone * 6.0) * Math.PI) * 0.5 + 0.5;
      const fibers = tileFbm(u * 6.0, v * 0.75, 14, 4, 4451);
      const fineStreaks = tileNoise(u, v * 0.25, 64, 4801);

      const sideSeam = THREE.MathUtils.smoothstep(Math.min(localU, 1 - localU), 0.018, 0.068);
      const endSeam = THREE.MathUtils.smoothstep(Math.min(localV, 1 - localV), 0.005, 0.018);
      const seamMask = sideSeam * endSeam;

      const pegV = Math.min(Math.abs(localV - 0.055), Math.abs(localV - 0.945));
      const pegU1 = Math.abs(localU - 0.28);
      const pegU2 = Math.abs(localU - 0.72);
      const pegDist = Math.min(Math.hypot(pegU1 * 0.14, pegV), Math.hypot(pegU2 * 0.14, pegV));
      const pegMask = THREE.MathUtils.smoothstep(pegDist, 0.008, 0.016);

      const woodHeight = (0.58 + rings * 0.16 + fibers * 0.2 + fineStreaks * 0.06) * pegMask;
      const h = THREE.MathUtils.lerp(0.08, woodHeight, seamMask);
      heights[y * size + x] = h;

      const grainRough = 0.72 + (1 - rings) * 0.1 + (1 - fibers) * 0.08 + plankAge * 0.05;
      roughs[y * size + x] = THREE.MathUtils.lerp(0.94, grainRough, seamMask * pegMask);

      const boardVar = (plankTone - 0.5) * 28;
      const silverWeather = plankAge * 0.18 * (1 - rings * 0.4);
      let r = 136 + boardVar + rings * 28 + fibers * 22;
      let g = 92 + boardVar * 0.74 + rings * 22 + fibers * 16;
      let b = 56 + boardVar * 0.48 + rings * 14 + fibers * 12;

      r = THREE.MathUtils.lerp(r, 152, silverWeather);
      g = THREE.MathUtils.lerp(g, 140, silverWeather);
      b = THREE.MathUtils.lerp(b, 126, silverWeather);

      const occ =
        THREE.MathUtils.lerp(0.28, 1.0, seamMask) * THREE.MathUtils.lerp(0.42, 1.0, pegMask);
      const idx = (y * size + x) * 4;
      colorData[idx] = Math.round(THREE.MathUtils.clamp(r * occ, 0, 255));
      colorData[idx + 1] = Math.round(THREE.MathUtils.clamp(g * occ, 0, 255));
      colorData[idx + 2] = Math.round(THREE.MathUtils.clamp(b * occ, 0, 255));
      colorData[idx + 3] = 255;
    }
  }

  const map = configureTexture(new THREE.DataTexture(colorData, size, size, THREE.RGBAFormat), {
    isColor: true,
    anisotropy: 12,
  });
  const normalMap = heightToNormalDataTexture(heights, size, 2.2, 12);
  const armMap = configureTexture(
    new THREE.DataTexture(buildFallbackArmBytes(heights, roughs, size), size, size, THREE.RGBAFormat),
    { isColor: false, anisotropy: 8 }
  );

  return {
    map,
    normalMap,
    roughnessMap: armMap,
    aoMap: armMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      armMap.dispose();
    },
  };
}

/**
 * Distant bay city skyscraper illuminated glass curtain-wall texture (Albedo + Emissive).
 */
export function createSkyscraperFacadeTexture(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const w = 256;
  const h = 512;
  const albedo = document.createElement('canvas');
  albedo.width = w;
  albedo.height = h;
  const ctx = albedo.getContext('2d')!;

  const emissive = document.createElement('canvas');
  emissive.width = w;
  emissive.height = h;
  const ectx = emissive.getContext('2d')!;

  ctx.fillStyle = '#283242';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const rng = mulberry32(8088);
  const cols = 12;
  const rows = 32;
  const cellW = w / cols;
  const cellH = h / rows;

  for (let r = 0; r < rows; r++) {
    const floorLitBias = rng();
    ctx.fillStyle = '#1e2633';
    ctx.fillRect(0, r * cellH, w, 2);

    for (let c = 0; c < cols; c++) {
      const x = c * cellW + 3;
      const y = r * cellH + 3;
      const ww = cellW - 6;
      const wh = cellH - 6;

      const blueTone = 56 + Math.floor(rng() * 34);
      ctx.fillStyle = `rgb(${blueTone - 8}, ${blueTone + 4}, ${blueTone + 22})`;
      ctx.fillRect(x, y, ww, wh);

      if (rng() < 0.34 + floorLitBias * 0.25) {
        const warm = rng() > 0.25 ? '#ffd699' : '#c7e5ff';
        ectx.fillStyle = warm;
        ectx.fillRect(x, y, ww, wh);
      }
    }
  }

  const map = configureTexture(new THREE.CanvasTexture(albedo), { isColor: true, anisotropy: 8 });
  const emissiveMap = configureTexture(new THREE.CanvasTexture(emissive), {
    isColor: true,
    anisotropy: 8,
  });

  return {
    map,
    emissiveMap,
    dispose: () => {
      map.dispose();
      emissiveMap.dispose();
    },
  };
}

/** Forza-style yellow-black chevron corner warning board texture. */
export function createChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#151618';
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = '#f5c518';
  for (let i = 0; i < 3; i++) {
    const ox = 18 + i * 78;
    ctx.beginPath();
    ctx.moveTo(ox, 16);
    ctx.lineTo(ox + 36, 16);
    ctx.lineTo(ox + 68, 64);
    ctx.lineTo(ox + 36, 112);
    ctx.lineTo(ox, 112);
    ctx.lineTo(ox + 32, 64);
    ctx.closePath();
    ctx.fill();
  }

  return configureTexture(new THREE.CanvasTexture(canvas), {
    isColor: true,
    anisotropy: 8,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
}

/** Detailed multi-story Mediterranean coastal villa facade texture (plaster, terracotta shutters, arched windows). */
export function createVillaFacadeTexture(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const w = 256;
  const h = 256;
  const albedo = document.createElement('canvas');
  albedo.width = w;
  albedo.height = h;
  const ctx = albedo.getContext('2d')!;

  const emissive = document.createElement('canvas');
  emissive.width = w;
  emissive.height = h;
  const ectx = emissive.getContext('2d')!;

  ctx.fillStyle = '#efe2cd';
  ctx.fillRect(0, 0, w, h);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const rng = mulberry32(9317);
  for (let i = 0; i < 240; i++) {
    const px = rng() * w;
    const py = rng() * h;
    const rad = 8 + rng() * 24;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(210,192,166,0.09)' : 'rgba(255,248,236,0.08)';
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#b9a68e';
  ctx.fillRect(0, h - 42, w, 42);
  ctx.fillStyle = 'rgba(72,62,50,0.22)';
  ctx.fillRect(0, h - 43, w, 3);

  ctx.fillStyle = '#c8724e';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, 124, w, 8);
  ctx.fillStyle = 'rgba(65,38,24,0.22)';
  ctx.fillRect(0, 12, w, 4);
  ctx.fillRect(0, 132, w, 4);

  const rows = [34, 146];
  const cols = [32, 108, 184];
  rows.forEach((ry) => {
    cols.forEach((cx) => {
      ctx.fillStyle = '#5c4636';
      ctx.fillRect(cx - 8, ry + 8, 8, 52);
      ctx.fillRect(cx + 38, ry + 8, 8, 52);

      ctx.fillStyle = '#d5c6b0';
      ctx.fillRect(cx - 4, ry + 60, 46, 5);

      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(cx + 19, ry + 18, 18, Math.PI, 0);
      ctx.lineTo(cx + 37, ry + 60);
      ctx.lineTo(cx + 1, ry + 60);
      ctx.closePath();
      ctx.fill();

      ectx.fillStyle = '#ffcf86';
      ectx.beginPath();
      ectx.arc(cx + 19, ry + 18, 15, Math.PI, 0);
      ectx.lineTo(cx + 34, ry + 57);
      ectx.lineTo(cx + 4, ry + 57);
      ectx.closePath();
      ectx.fill();
    });
  });

  const map = configureTexture(new THREE.CanvasTexture(albedo), {
    isColor: true,
    anisotropy: 8,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  const emissiveMap = configureTexture(new THREE.CanvasTexture(emissive), {
    isColor: true,
    anisotropy: 8,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });

  return {
    map,
    emissiveMap,
    dispose: () => {
      map.dispose();
      emissiveMap.dispose();
    },
  };
}
