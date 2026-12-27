import * as THREE from 'three';
import {
  CoastalTrack,
  HALF_ROAD_WIDTH,
  SHOULDER_WIDTH,
  type CoastalBiome,
} from './coastalTrack';
import { createWaterNormalsTexture, mulberry32 } from './proceduralTextures';
import type { TimeOfDayPreset } from '../types';

export interface OceanAndSkyController {
  root: THREE.Group;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  sunDirection: THREE.Vector3;
  setTimeOfDay: (preset: TimeOfDayPreset) => void;
  update: (elapsedSeconds: number, carPosition: THREE.Vector3) => void;
  getWaveHeightAt: (x: number, z: number, elapsedSeconds: number) => number;
  dispose: () => void;
}

interface AtmospherePreset {
  elevationDeg: number;
  /** Degrees in XZ where 0 = +Z, 90 = +X (open ocean bay to the front-left of beach_straight). */
  azimuthDeg: number;
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  skyAntiHorizon: THREE.Color;
  sunGlow: THREE.Color;
  sunCore: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  fogDensity: number;
  waterDeep: THREE.Color;
  waterShallow: THREE.Color;
  waterScatter: THREE.Color;
  waterSunSpec: THREE.Color;
  glitterIntensity: number;
  scatterIntensity: number;
  reflectionStrength: number;
  distortionScale: number;
  cloudShadow: THREE.Color;
  cloudMid: THREE.Color;
  cloudLit: THREE.Color;
  cloudDensity: number;
  cirrusDensity: number;
  godRayStrength: number;
  starVisibility: number;
  surfFoamColor: THREE.Color;
  shallowsTint: THREE.Color;
  surfFoamOpacity: number;
  mistColor: THREE.Color;
  mistSunTint: THREE.Color;
  mistOpacity: number;
  moteColor: THREE.Color;
  moteOpacity: number;
}

const ATMOSPHERE_PRESETS: Record<TimeOfDayPreset, AtmospherePreset> = {
  sunset: {
    elevationDeg: 9.8,
    azimuthDeg: 27,
    skyTop: new THREE.Color('#142e61'),
    skyMid: new THREE.Color('#4d5e8c'),
    skyHorizon: new THREE.Color('#ed9d59'),
    skyAntiHorizon: new THREE.Color('#8c6b7c'),
    sunGlow: new THREE.Color('#ffd588'),
    sunCore: new THREE.Color('#fff1c4'),
    sunColor: new THREE.Color('#ffba72'),
    sunIntensity: 2.95,
    hemiSky: new THREE.Color('#ffc094'),
    hemiGround: new THREE.Color('#3c322b'),
    hemiIntensity: 1.12,
    fogColor: new THREE.Color('#d99f78'),
    fogDensity: 0.000175,
    waterDeep: new THREE.Color('#072d47'),
    waterShallow: new THREE.Color('#0f5c73'),
    waterScatter: new THREE.Color('#22a090'),
    waterSunSpec: new THREE.Color('#ffbe66'),
    glitterIntensity: 1.24,
    scatterIntensity: 0.92,
    reflectionStrength: 0.9,
    distortionScale: 0.036,
    cloudShadow: new THREE.Color('#32375e'),
    cloudMid: new THREE.Color('#9c6878'),
    cloudLit: new THREE.Color('#ffbe6e'),
    cloudDensity: 0.86,
    cirrusDensity: 0.56,
    godRayStrength: 0.48,
    starVisibility: 0.0,
    surfFoamColor: new THREE.Color('#fff2df'),
    shallowsTint: new THREE.Color('#138f8c'),
    surfFoamOpacity: 0.68,
    mistColor: new THREE.Color('#d8a789'),
    mistSunTint: new THREE.Color('#ffd89b'),
    mistOpacity: 0.16,
    moteColor: new THREE.Color('#ffd78c'),
    moteOpacity: 0.42,
  },
  daylight: {
    elevationDeg: 42,
    azimuthDeg: 34,
    skyTop: new THREE.Color('#115ab3'),
    skyMid: new THREE.Color('#4697df'),
    skyHorizon: new THREE.Color('#b8dff5'),
    skyAntiHorizon: new THREE.Color('#a6d2ec'),
    sunGlow: new THREE.Color('#fff4d6'),
    sunCore: new THREE.Color('#fffdf2'),
    sunColor: new THREE.Color('#fff8eb'),
    sunIntensity: 3.05,
    hemiSky: new THREE.Color('#a8d8ff'),
    hemiGround: new THREE.Color('#6e6858'),
    hemiIntensity: 1.22,
    fogColor: new THREE.Color('#afd7f0'),
    fogDensity: 0.00014,
    waterDeep: new THREE.Color('#064970'),
    waterShallow: new THREE.Color('#0c8a9e'),
    waterScatter: new THREE.Color('#18cbbd'),
    waterSunSpec: new THREE.Color('#fff6de'),
    glitterIntensity: 1.08,
    scatterIntensity: 1.04,
    reflectionStrength: 0.86,
    distortionScale: 0.032,
    cloudShadow: new THREE.Color('#7494b8'),
    cloudMid: new THREE.Color('#c2d6e8'),
    cloudLit: new THREE.Color('#f7faff'),
    cloudDensity: 0.72,
    cirrusDensity: 0.48,
    godRayStrength: 0.2,
    starVisibility: 0.0,
    surfFoamColor: new THREE.Color('#f6fbff'),
    shallowsTint: new THREE.Color('#12b8b3'),
    surfFoamOpacity: 0.72,
    mistColor: new THREE.Color('#cde6f7'),
    mistSunTint: new THREE.Color('#fff9e8'),
    mistOpacity: 0.11,
    moteColor: new THREE.Color('#fff7dc'),
    moteOpacity: 0.24,
  },
  dusk: {
    elevationDeg: 3.2,
    azimuthDeg: 29,
    skyTop: new THREE.Color('#070d24'),
    skyMid: new THREE.Color('#24234f'),
    skyHorizon: new THREE.Color('#bd5a66'),
    skyAntiHorizon: new THREE.Color('#2d2a52'),
    sunGlow: new THREE.Color('#ff9669'),
    sunCore: new THREE.Color('#ffb88a'),
    sunColor: new THREE.Color('#ff7d57'),
    sunIntensity: 1.65,
    hemiSky: new THREE.Color('#5c639e'),
    hemiGround: new THREE.Color('#1a1929'),
    hemiIntensity: 0.88,
    fogColor: new THREE.Color('#3a365c'),
    fogDensity: 0.000235,
    waterDeep: new THREE.Color('#05172e'),
    waterShallow: new THREE.Color('#0c3354'),
    waterScatter: new THREE.Color('#42528c'),
    waterSunSpec: new THREE.Color('#f08a7a'),
    glitterIntensity: 1.18,
    scatterIntensity: 0.54,
    reflectionStrength: 0.92,
    distortionScale: 0.034,
    cloudShadow: new THREE.Color('#141433'),
    cloudMid: new THREE.Color('#4e3057'),
    cloudLit: new THREE.Color('#f06d5e'),
    cloudDensity: 0.82,
    cirrusDensity: 0.56,
    godRayStrength: 0.32,
    starVisibility: 1.0,
    surfFoamColor: new THREE.Color('#bab7d6'),
    shallowsTint: new THREE.Color('#17486b'),
    surfFoamOpacity: 0.58,
    mistColor: new THREE.Color('#5c527a'),
    mistSunTint: new THREE.Color('#e68773'),
    mistOpacity: 0.15,
    moteColor: new THREE.Color('#f5a57a'),
    moteOpacity: 0.34,
  },
};

interface GerstnerWaveDef {
  dx: number;
  dz: number;
  wavelength: number;
  k: number;
  amplitude: number;
  steepness: number;
  omega: number;
}

const TWO_PI = Math.PI * 2;
const GRAVITY = 9.81;

/**
 * 6-component deep-water Gerstner swell spectrum shared identically by CPU buoyancy
 * (`getWaveHeightAt`) and the per-pixel analytic ocean fragment shader.
 * Sum of steepness = 0.67 (< 0.95) so Jacobian never folds or forms white slabs.
 */
const WAVE_SPECS: ReadonlyArray<{
  wavelength: number;
  amplitude: number;
  steepness: number;
  headingDeg: number;
}> = [
  { wavelength: 68.0, amplitude: 0.22, steepness: 0.14, headingDeg: 28 },
  { wavelength: 41.0, amplitude: 0.16, steepness: 0.13, headingDeg: 52 },
  { wavelength: 24.0, amplitude: 0.11, steepness: 0.12, headingDeg: 8 },
  { wavelength: 14.5, amplitude: 0.075, steepness: 0.11, headingDeg: -22 },
  { wavelength: 8.6, amplitude: 0.048, steepness: 0.09, headingDeg: 74 },
  { wavelength: 4.9, amplitude: 0.028, steepness: 0.08, headingDeg: -46 },
];

const OCEAN_WAVES: readonly GerstnerWaveDef[] = WAVE_SPECS.map((w) => {
  const rad = THREE.MathUtils.degToRad(w.headingDeg);
  const k = TWO_PI / w.wavelength;
  return {
    dx: Math.cos(rad),
    dz: Math.sin(rad),
    wavelength: w.wavelength,
    k,
    amplitude: w.amplitude,
    steepness: w.steepness,
    omega: Math.sqrt(GRAVITY * k),
  };
});

/** Shared GLSL safe power & horizon haze functions so sky, ocean & surf blend seamlessly in 360°. */
const SHARED_ATMOSPHERE_GLSL = /* glsl */ `
  float safePow(float base, float exponent) {
    return pow(max(base, 0.0001), exponent);
  }

  vec3 computeHorizonHaze(
    vec3 dir,
    vec3 sunDir,
    vec3 skyHorizon,
    vec3 skyAntiHorizon,
    vec3 sunGlow
  ) {
    vec2 dirXZ = dir.xz;
    vec2 sunXZ = sunDir.xz;
    float dirXZLen = max(length(dirXZ), 0.0001);
    float sunXZLen = max(length(sunXZ), 0.0001);
    float azAlign = dot(dirXZ / dirXZLen, sunXZ / sunXZLen);
    float sunSide = smoothstep(-0.7, 0.85, azAlign);
    vec3 baseHor = mix(skyAntiHorizon, skyHorizon, sunSide);
    float sunFocus = safePow(max(azAlign, 0.0), 3.0);
    return baseHor + sunGlow * sunFocus * 0.22;
  }
`;

/** Builds GLSL constants array for the 6 Gerstner waves directly from OCEAN_WAVES so CPU & GPU never diverge. */
function buildWaveConstantsGlsl(): string {
  const lines = OCEAN_WAVES.map(
    (w, i) =>
      `const vec4 W_DIR_KL_${i} = vec4(${w.dx.toFixed(6)}, ${w.dz.toFixed(6)}, ${w.k.toFixed(6)}, ${w.wavelength.toFixed(3)});\n` +
      `const vec2 W_AS_${i} = vec2(${w.amplitude.toFixed(5)}, ${w.steepness.toFixed(4)});`
  );
  return lines.join('\n');
}

function computeSunDir(elevationDeg: number, azimuthDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
  const theta = THREE.MathUtils.degToRad(azimuthDeg);
  return out.setFromSphericalCoords(1, phi, theta).normalize();
}

/**
 * Computes exact bridge-interior fade (0 on land right up to abutments, smoothly ramping to 1
 * across the first/last 12 samples inside `ocean_bridge`) matching `coastalTerrain.ts`.
 */
function computeBridgeFadeMask(track: CoastalTrack, rampSamples = 12): Float32Array {
  const n = track.samples.length;
  const active = new Float32Array(n).fill(1);
  const runs: number[][] = [];
  let current: number[] = [];

  for (let i = 0; i < n; i++) {
    if (track.samples[i].biome === 'ocean_bridge') {
      current.push(i);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);

  if (
    runs.length > 1 &&
    track.samples[0].biome === 'ocean_bridge' &&
    track.samples[n - 1].biome === 'ocean_bridge'
  ) {
    const last = runs.pop()!;
    runs[0] = [...last, ...runs[0]];
  }

  for (const run of runs) {
    const len = run.length;
    for (let k = 0; k < len; k++) {
      const distFromEdge = Math.min(k, len - 1 - k);
      const t = THREE.MathUtils.clamp(distFromEdge / Math.max(rampSamples, 1), 0, 1);
      const dip = t * t * (3 - 2 * t);
      active[run[k]] = 1 - dip;
    }
  }
  return active;
}

/**
 * Solves the exact offshore distance (`extra` meters beyond road+shoulder) where `coastalTerrain.ts`'s
 * ocean shoreline mesh crosses sea level (`y = 0`), so breaking surf & turquoise shallows hug every
 * beach, rocky Amalfi cove, and forest headland seamlessly without gaps or cliff burial.
 */
function computeShoreWaterlineExtras(track: CoastalTrack): {
  waterlineExtra: Float32Array;
  cliffFactor: Float32Array;
} {
  const n = track.samples.length;
  const waterlineExtra = new Float32Array(n);
  const cliffFactorOut = new Float32Array(n);

  // Matches `coastalTerrain.ts` buildOceanShoreGeometry ring profile
  const ringOffsets = [0, 3.0, 8.5, 17.0, 29.0, 44.0, 62.0, 82.0, 102.0];
  const ringCount = ringOffsets.length;
  const radius = 14;

  for (let i = 0; i < n; i++) {
    let cliffsW = 0;
    let forestW = 0;
    let wSum = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = (i + k + n) % n;
      const w = 0.5 + 0.5 * Math.cos((k / (radius + 1)) * Math.PI);
      const b: CoastalBiome = track.samples[idx].biome;
      if (b === 'amalfi_cliffs') cliffsW += w;
      else if (b === 'coastal_forest') forestW += w;
      wSum += w;
    }
    const inv = 1 / wSum;
    const s = track.samples[i];
    const cf = THREE.MathUtils.clamp(
      cliffsW * inv * 0.95 +
        forestW * inv * 0.55 +
        THREE.MathUtils.smoothstep(s.elevation, 5.5, 14.0) * 0.35,
      0,
      1
    );
    cliffFactorOut[i] = cf;

    // Locate zero-crossing of terrain shore elevation across rings
    let prevY = s.position.y - 0.07;
    let prevExtra = ringOffsets[0];
    let hitExtra = 16.0;
    for (let r = 1; r < ringCount; r++) {
      const u = r / (ringCount - 1);
      const beachY = THREE.MathUtils.lerp(s.position.y - 0.06, -5.6, Math.pow(u, 0.92));
      const cliffY = THREE.MathUtils.lerp(s.position.y - 0.08, -7.2, Math.pow(u, 0.44));
      const y = THREE.MathUtils.lerp(beachY, cliffY, cf);
      const extra = ringOffsets[r];
      if (prevY >= 0 && y <= 0) {
        const frac = prevY / Math.max(prevY - y, 0.0001);
        hitExtra = THREE.MathUtils.lerp(prevExtra, extra, frac);
        break;
      }
      prevY = y;
      prevExtra = extra;
    }
    waterlineExtra[i] = hitExtra;
  }

  return { waterlineExtra, cliffFactor: cliffFactorOut };
}

/**
 * Evaluates the exact same 6-wave deep-water Gerstner swell spectrum as the GPU ocean shader,
 * using 3 fixed-point steps to invert horizontal Gerstner displacement so boats & yachts ride crests accurately.
 */
function sampleOceanWaveHeight(x: number, z: number, elapsedSeconds: number): number {
  let px = x;
  let pz = z;

  // Invert subtle horizontal wave displacement (3 fixed-point iterations)
  for (let iter = 0; iter < 3; iter++) {
    let dispX = 0;
    let dispZ = 0;
    for (let i = 0; i < OCEAN_WAVES.length; i++) {
      const w = OCEAN_WAVES[i];
      const phase = ((w.omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
      const theta = w.k * (w.dx * px + w.dz * pz) - phase;
      const horizAmp = w.amplitude * 1.35;
      const s = Math.sin(theta);
      dispX -= horizAmp * w.dx * s;
      dispZ -= horizAmp * w.dz * s;
    }
    px = x - dispX;
    pz = z - dispZ;
  }

  let height = 0;
  for (let i = 0; i < OCEAN_WAVES.length; i++) {
    const w = OCEAN_WAVES[i];
    const phase = ((w.omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const theta = w.k * (w.dx * px + w.dz * pz) - phase;
    height += w.amplitude * Math.cos(theta);
  }
  return height;
}

/**
 * AAA Calibrated HDR-Safe Atmospheric Sky Dome:
 * - Sky gradient + Belt of Venus anti-solar horizon band + Mie aureole
 * - Stratum 1: High-altitude wispy wind-streaked backlit cirrus
 * - Stratum 2: Lower volumetric fBM cumulus cloud banks with directional self-shadowing & golden silver linings
 * - Volumetric radial sun god-ray shafts streaming diagonally down through cloud breaks
 * - Twinkling zenith starfield emerging cleanly in `dusk` mode
 * - Smooth HDR luminance knee caps sky/clouds <= 1.14 while keeping crisp solar disc core ~2.1 for UnrealBloomPass
 */
function createAtmosphericSkyDome(preset: AtmospherePreset, sunDirection: THREE.Vector3) {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone() },
    uSkyTop: { value: preset.skyTop.clone() },
    uSkyMid: { value: preset.skyMid.clone() },
    uSkyHorizon: { value: preset.skyHorizon.clone() },
    uSkyAntiHorizon: { value: preset.skyAntiHorizon.clone() },
    uSunGlow: { value: preset.sunGlow.clone() },
    uSunCore: { value: preset.sunCore.clone() },
    uCloudShadow: { value: preset.cloudShadow.clone() },
    uCloudMid: { value: preset.cloudMid.clone() },
    uCloudLit: { value: preset.cloudLit.clone() },
    uCloudDensity: { value: preset.cloudDensity },
    uCirrusDensity: { value: preset.cirrusDensity },
    uGodRayStrength: { value: preset.godRayStrength },
    uStarVisibility: { value: preset.starVisibility },
  };

  const material = new THREE.ShaderMaterial({
    name: 'CoastalAtmosphericSkyAAA',
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        // Project as true sky-at-infinity centered on active camera (works identically for main & planar mirror cameras!)
        // Rendered first (renderOrder = -1000) with depthTest/depthWrite off so distant mountains/ocean NEVER z-fight or clip.
        vec3 viewDir = mat3(viewMatrix) * position;
        vec4 clipPos = projectionMatrix * vec4(viewDir, 1.0);
        gl_Position = vec4(clipPos.xy, 0.0, clipPos.w);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyAntiHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uSunCore;
      uniform vec3 uCloudShadow;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudLit;
      uniform float uCloudDensity;
      uniform float uCirrusDensity;
      uniform float uGodRayStrength;
      uniform float uStarVisibility;

      varying vec3 vDir;

      ${SHARED_ATMOSPHERE_GLSL}

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float valueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm5(vec2 p) {
        float sum = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          sum += amp * valueNoise(p);
          p = rot * p * 2.03 + vec2(13.7, 7.9);
          amp *= 0.5;
        }
        return sum;
      }

      float fbm3(vec2 p) {
        float sum = 0.0;
        float amp = 0.54;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          sum += amp * valueNoise(p);
          p = rot * p * 2.06 + vec2(9.2, 15.4);
          amp *= 0.48;
        }
        return sum;
      }

      float cumulusField(vec2 uv, vec2 drift) {
        float base = fbm5(uv * 1.18 + drift);
        float warp = fbm3(uv * 2.45 - drift * 1.25 + vec2(base * 0.55));
        float billows = 1.0 - abs(valueNoise(uv * 3.8 + drift * 1.6) * 2.0 - 1.0);
        return base * 0.58 + warp * 0.28 + billows * 0.14;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 sDir = normalize(uSunDir);
        float h = clamp(d.y, 0.0, 1.0);

        // 1. Directional horizon haze (shared 1:1 with ocean shader!) & sky zenith gradient
        vec3 horCol = computeHorizonHaze(d, sDir, uSkyHorizon, uSkyAntiHorizon, uSunGlow);
        vec3 col = mix(horCol, uSkyMid, smoothstep(0.0, 0.25, h));
        col = mix(col, uSkyTop, smoothstep(0.16, 0.78, h));

        // 2. Physically-inspired Mie forward scatter & horizon warmth
        float sunDot = max(dot(d, sDir), 0.0001);
        float horizonGlow = exp(-h * 7.2) * safePow(sunDot, 2.2) * 0.34;
        float mieHalo = safePow(sunDot, 16.0) * 0.24 + safePow(sunDot, 180.0) * 0.48;
        col += uSunGlow * (horizonGlow + mieHalo);

        // 3. Dusk Zenith Starfield (evaluated only when dusk star visibility > 0)
        float totalCloudAlpha = 0.0;
        if (uStarVisibility > 0.005 && d.y > 0.07) {
          float starFade = smoothstep(0.07, 0.38, d.y) * uStarVisibility;
          vec3 grid1 = floor(d * 260.0);
          float r1 = hash31(grid1);
          if (r1 > 0.9945) {
            vec3 cellCenter = normalize(grid1 + vec3(0.5));
            float angDist = length(d - cellCenter) * 260.0;
            float pinpoint = smoothstep(0.36, 0.04, angDist);
            float twinkle = 0.65 + 0.35 * sin(uTime * (2.2 + fract(r1 * 83.1) * 3.6) + r1 * 120.0);
            float hue = fract(r1 * 173.7);
            vec3 starTint = mix(vec3(0.76, 0.86, 1.0), vec3(1.0, 0.92, 0.78), hue);
            col += starTint * pinpoint * twinkle * starFade * 0.82;
          }
          vec3 grid2 = floor(d * 145.0 + vec3(19.3));
          float r2 = hash31(grid2);
          if (r2 > 0.9968) {
            vec3 cellCenter2 = normalize(grid2 - vec3(19.3) + vec3(0.5));
            float angDist2 = length(d - cellCenter2) * 145.0;
            float pinpoint2 = smoothstep(0.28, 0.03, angDist2);
            float twinkle2 = 0.72 + 0.28 * sin(uTime * 1.9 + r2 * 90.0);
            col += vec3(0.95, 0.96, 1.0) * pinpoint2 * twinkle2 * starFade * 0.95;
          }
        }

        // 4. Stratum 1: High-Altitude Wispy Backlit Cirrus Streaks
        if (d.y > 0.012) {
          vec2 cirrusUv = d.xz / (d.y + 0.20);
          // Rotate and stretch anisotropically along upper-atmosphere jet stream
          mat2 jetRot = mat2(0.86, -0.51, 0.51, 0.86);
          vec2 stretched = jetRot * cirrusUv * vec2(0.76, 2.75) + vec2(uTime * 0.0022, uTime * 0.0009);
          float warp = fbm3(stretched * 0.9) * 1.05;
          float streak = fbm3(stretched + vec2(warp, -warp * 0.45));
          float wisps = smoothstep(0.49, 0.74, streak)
            * smoothstep(0.012, 0.09, d.y)
            * (1.0 - smoothstep(0.76, 0.99, d.y));
          float cirrusLit = 0.48 + 0.52 * safePow(sunDot, 2.2);
          vec3 cirrusCol = mix(uCloudMid, uCloudLit, cirrusLit);
          float cAlpha = wisps * uCirrusDensity;
          col = mix(col, cirrusCol, cAlpha);
          totalCloudAlpha = max(totalCloudAlpha, cAlpha * 0.48);
        }

        // 5. Stratum 2: Lower Volumetric Cumulus Cloud Banks (Sculpted Directional Self-Shadow + Silver Lining)
        vec2 sunXZNorm = sDir.xz / max(length(sDir.xz), 0.0001);
        if (d.y > 0.01) {
          vec2 cloudUv = d.xz / (d.y + 0.13) * 0.88;
          vec2 drift = vec2(uTime * 0.0042, uTime * 0.0020);
          float density = cumulusField(cloudUv, drift);

          // Sample cloud density offset toward the sun for pronounced volumetric self-shadowing
          float towardSunDensity = cumulusField(cloudUv + sunXZNorm * 0.105, drift);
          float opticalDepth = max(towardSunDensity - density * 0.30, 0.0);
          float transmittance = exp(-opticalDepth * 5.2);

          float horizonFade = smoothstep(0.01, 0.068, d.y);
          float zenithFade = 1.0 - smoothstep(0.74, 0.99, d.y);
          // Sculpted cumulus silhouettes with crisp sky breaks between banks
          float coverage = smoothstep(0.47, 0.68, density) * horizonFade * zenithFade;

          // Dramatic golden-orange silver lining along backlit cloud rims facing the sun
          float thinEdge = smoothstep(0.44, 0.56, density) * (1.0 - smoothstep(0.56, 0.72, density));
          float silverLining = thinEdge * safePow(sunDot, 4.5) * 1.05;

          // Deep cool slate-violet shadowed undersides -> warm dusty rose mid -> luminous sunlit faces
          float litFactor = clamp(transmittance * 0.74 + safePow(sunDot, 2.0) * 0.34, 0.0, 1.0);
          vec3 cCol = mix(uCloudShadow, uCloudMid, smoothstep(0.14, 0.55, litFactor));
          cCol = mix(cCol, uCloudLit, smoothstep(0.46, 0.90, litFactor));
          cCol += uSunGlow * silverLining * 0.78;

          // Keep distant horizon clouds clearly readable with subtle aerial mist tint
          float distFade = 1.0 - smoothstep(0.01, 0.11, d.y);
          cCol = mix(cCol, horCol, distFade * 0.32);

          float alpha = clamp(coverage * uCloudDensity, 0.0, 0.95);
          col = mix(col, cCol, alpha);
          totalCloudAlpha = clamp(totalCloudAlpha + alpha, 0.0, 1.0);
        }

        // 6. Subtle Volumetric Radial Sun God-Ray Shafts streaming diagonally through cloud breaks
        if (uGodRayStrength > 0.005 && d.y > -0.02 && sunDot > 0.35 && sunDot < 0.9994) {
          float rayAccum = 0.0;
          vec2 driftRay = vec2(uTime * 0.0042, uTime * 0.0020);
          for (int stepIdx = 1; stepIdx <= 5; stepIdx++) {
            float frac = float(stepIdx) * 0.17;
            vec3 sampleDir = normalize(mix(d, sDir, frac));
            float sy = max(sampleDir.y, 0.04);
            vec2 suv = sampleDir.xz / (sy + 0.13) * 0.88;
            float occ = smoothstep(0.48, 0.67, fbm3(suv * 1.18 + driftRay));
            rayAccum += (1.0 - occ) * (1.0 - frac * 0.50);
          }
          rayAccum *= 0.2;

          // Angular shaft striations radiating diagonally down from sun toward ocean horizon
          vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sDir));
          vec3 sunUp = cross(sDir, sunRight);
          vec3 rel = d - sDir * dot(d, sDir);
          float relX = dot(rel, sunRight);
          float relY = dot(rel, sunUp);
          // Guard against atan(0.0, 0.0) NaN near exact solar center
          float rayAngle = (abs(relX) + abs(relY) > 0.0001) ? atan(relY, relX) : 0.0;
          float beams = 0.5 + 0.5 * valueNoise(vec2(rayAngle * 8.0 + uTime * 0.015, 2.7));
          beams = smoothstep(0.24, 0.82, beams);

          // Stronger below & diagonally beneath the sun toward the ocean horizon
          float downwardBias = smoothstep(sDir.y + 0.22, sDir.y - 0.14, d.y);
          float radialFalloff = safePow(sunDot, 4.8) * (1.0 - smoothstep(0.997, 0.9995, sunDot));
          float horizonClamp = smoothstep(-0.02, 0.04, d.y);
          float godRay = rayAccum * beams * downwardBias * radialFalloff * horizonClamp * uGodRayStrength;
          col += uSunGlow * godRay * 0.95;
        }

        // 7. Smooth below-horizon ocean nadir fade (keeps mirror reflections artifact-free)
        if (d.y < 0.0) {
          float belowT = clamp(-d.y * 5.0, 0.0, 1.0);
          col = mix(horCol, horCol * 0.58, belowT);
        }

        // 8. Smooth HDR Radiance Knee: guarantees sky/clouds/god-rays stay <= 1.14 (ZERO bloom washout!)
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        if (lum > 1.02) {
          float excess = (lum - 1.02) / 0.36;
          float targetLum = 1.02 + 0.12 * (excess / (1.0 + excess));
          col *= targetLum / max(lum, 0.0001);
        }

        // 9. Crisp Selective-Bloom Solar Disc Core (~2.1 HDR strictly on a cinematic ~1.6° solar disc!)
        float sunDisc = smoothstep(0.99938, 0.99976, sunDot);
        float cloudOcclude = 1.0 - totalCloudAlpha * 0.58;
        float aboveHorizon = smoothstep(-0.012, 0.015, d.y);
        col += uSunCore * sunDisc * 2.1 * cloudOcclude * aboveHorizon;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const geometry = new THREE.SphereGeometry(500, 64, 36);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CoastalAtmosphericSkyDome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  return { mesh, geometry, material, uniforms };
}

/**
 * AAA Planar-Reflection Open Ocean (`18000 x 18000` plane):
 * - Real-time oblique-clip-plane mirror reflection of sky, clouds, bridge, tall ships, cliffs & skyline
 * - Per-pixel analytic derivatives of 6 deep-water Gerstner swell waves + pixel-footprint anti-moiré fade
 * - Dual-octave animated capillary wind ripples (faded by distance & footprint)
 * - Sunlit turquoise/emerald subsurface scattering through wave crests
 * - Calibrated multi-lobe HDR sun-glitter path (golden molten silk / crystal diamond / copper-violet)
 * - Jacobian-driven lacy open-ocean whitecap foam on steeper crests (fading cleanly in distance)
 * - Exact 360° horizon aerial-perspective blend matching the sky dome (ZERO horizon seam!)
 */
function createPlanarOceanSystem(
  preset: AtmospherePreset,
  sunDirection: THREE.Vector3,
  onBeforeMirrorPass: (hide: boolean) => void
) {
  const waterNormals = createWaterNormalsTexture();

  // 16:9 high-clarity planar mirror render target so photoscanned ship_pinnace masts, sea cliffs & lighthouse stay crisp
  const mirrorRenderTarget = new THREE.WebGLRenderTarget(1024, 576, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const textureMatrix = new THREE.Matrix4();
  const eye = new THREE.Vector3();

  const uniforms = {
    uMirrorSampler: { value: mirrorRenderTarget.texture },
    uNormalSampler: { value: waterNormals },
    uTextureMatrix: { value: textureMatrix },
    uEye: { value: eye },
    uTime: { value: 0 },
    uPhase0: { value: new THREE.Vector4(0, 0, 0, 0) },
    uPhase1: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: sunDirection.clone() },
    uWaterDeep: { value: preset.waterDeep.clone() },
    uWaterShallow: { value: preset.waterShallow.clone() },
    uWaterScatter: { value: preset.waterScatter.clone() },
    uSunSpecColor: { value: preset.waterSunSpec.clone() },
    uSkyHorizon: { value: preset.skyHorizon.clone() },
    uSkyAntiHorizon: { value: preset.skyAntiHorizon.clone() },
    uSkyTop: { value: preset.skyTop.clone() },
    uSunGlow: { value: preset.sunGlow.clone() },
    uGlitterIntensity: { value: preset.glitterIntensity },
    uScatterIntensity: { value: preset.scatterIntensity },
    uReflectionStrength: { value: preset.reflectionStrength },
    uDistortionScale: { value: preset.distortionScale },
    uFogDensity: { value: preset.fogDensity },
    uFoamColor: { value: preset.surfFoamColor.clone() },
  };

  const material = new THREE.ShaderMaterial({
    name: 'CoastalOceanPlanarAAA',
    uniforms,
    vertexShader: /* glsl */ `
      uniform mat4 uTextureMatrix;

      varying vec4 vMirrorCoord;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vMirrorCoord = uTextureMatrix * worldPosition;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMirrorSampler;
      uniform sampler2D uNormalSampler;
      uniform vec3 uEye;
      uniform float uTime;
      uniform vec4 uPhase0;
      uniform vec2 uPhase1;
      uniform vec3 uSunDir;
      uniform vec3 uWaterDeep;
      uniform vec3 uWaterShallow;
      uniform vec3 uWaterScatter;
      uniform vec3 uSunSpecColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyAntiHorizon;
      uniform vec3 uSkyTop;
      uniform vec3 uSunGlow;
      uniform float uGlitterIntensity;
      uniform float uScatterIntensity;
      uniform float uReflectionStrength;
      uniform float uDistortionScale;
      uniform float uFogDensity;
      uniform vec3 uFoamColor;

      varying vec4 vMirrorCoord;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_ATMOSPHERE_GLSL}
      ${buildWaveConstantsGlsl()}

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      float foamNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void accumGerstnerWave(
        vec2 xz,
        vec4 dirKL,
        vec2 ampSteep,
        float phase,
        float footprint,
        inout float heightSum,
        inout vec3 dPdx,
        inout vec3 dPdz
      ) {
        float L = dirKL.w;
        float fade = 1.0 - smoothstep(0.18 * L, 0.52 * L, footprint);
        if (fade <= 0.001) return;

        vec2 d = dirKL.xy;
        float k = dirKL.z;
        float A = ampSteep.x * fade;
        float S = ampSteep.y * fade;

        float theta = k * dot(d, xz) - phase;
        float s = sin(theta);
        float c = cos(theta);

        heightSum += A * c;
        float slope = A * k * s;

        dPdx.x -= S * d.x * d.x * c;
        dPdx.y -= slope * d.x;
        dPdx.z -= S * d.x * d.y * c;

        dPdz.x -= S * d.x * d.y * c;
        dPdz.y -= slope * d.y;
        dPdz.z -= S * d.y * d.y * c;
      }

      void main() {
        #include <logdepthbuf_fragment>

        vec2 xz = vWorldPos.xz;
        vec3 toEye = uEye - vWorldPos;
        float dist = max(length(toEye), 0.001);
        vec3 V = toEye / dist;
        vec3 sunDir = normalize(uSunDir);

        // Pixel footprint in meters for per-wave anti-moiré attenuation
        float footprint = 2.0 * (fwidth(xz.x) + fwidth(xz.y));

        // 1. Analytic 6-wave deep-water Gerstner spectrum (per-pixel normals + Jacobian)
        float waveH = 0.0;
        vec3 dPdx = vec3(1.0, 0.0, 0.0);
        vec3 dPdz = vec3(0.0, 0.0, 1.0);

        accumGerstnerWave(xz, W_DIR_KL_0, W_AS_0, uPhase0.x, footprint, waveH, dPdx, dPdz);
        accumGerstnerWave(xz, W_DIR_KL_1, W_AS_1, uPhase0.y, footprint, waveH, dPdx, dPdz);
        accumGerstnerWave(xz, W_DIR_KL_2, W_AS_2, uPhase0.z, footprint, waveH, dPdx, dPdz);
        accumGerstnerWave(xz, W_DIR_KL_3, W_AS_3, uPhase0.w, footprint, waveH, dPdx, dPdz);
        accumGerstnerWave(xz, W_DIR_KL_4, W_AS_4, uPhase1.x, footprint, waveH, dPdx, dPdz);
        accumGerstnerWave(xz, W_DIR_KL_5, W_AS_5, uPhase1.y, footprint, waveH, dPdx, dPdz);

        vec3 swellNormal = normalize(cross(dPdz, dPdx));
        // Amplify visual swell slope so wave fronts show rich sapphire/turquoise body troughs against gleaming sunlit crests
        swellNormal = normalize(vec3(swellNormal.x * 1.65, swellNormal.y, swellNormal.z * 1.65));
        float jacobian = dPdx.x * dPdz.z - dPdx.z * dPdz.x;

        // 2. Dual-octave capillary wind ripples faded cleanly with distance & footprint
        float detailFade = (0.48 * exp(-dist / 480.0) + 0.09 * exp(-dist / 2400.0))
          * (1.0 - smoothstep(1.2, 5.2, footprint));
        vec2 capUv1 = xz * (1.0 / 23.0) + vec2(uTime * 0.028, uTime * 0.017);
        vec2 rotXZ = vec2(xz.x * 0.7986 - xz.y * 0.6018, xz.x * 0.6018 + xz.y * 0.7986);
        vec2 capUv2 = rotXZ * (1.0 / 9.2) - vec2(uTime * 0.022, -uTime * 0.031);

        vec2 n1 = texture2D(uNormalSampler, capUv1).xy * 2.0 - 1.0;
        vec2 n2 = texture2D(uNormalSampler, capUv2).xy * 2.0 - 1.0;
        vec2 n2World = vec2(n2.x * 0.7986 + n2.y * 0.6018, -n2.x * 0.6018 + n2.y * 0.7986);
        vec2 capSlope = (n1 * 0.58 + n2World * 0.42) * detailFade;

        vec3 N = normalize(vec3(swellNormal.x + capSlope.x, max(swellNormal.y, 0.25), swellNormal.z + capSlope.y));

        // 3. Clamp reflection vector above horizon (prevents wave-back grey smears!)
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.0025;
        R = normalize(R);

        // Analytic fallback sky reflection for screen-edge feathering
        vec3 reflHor = computeHorizonHaze(R, sunDir, uSkyHorizon, uSkyAntiHorizon, uSunGlow);
        vec3 analyticSkyRefl = mix(reflHor, uSkyTop, smoothstep(0.0, 0.62, R.y));

        // 4. Real-time planar mirror reflection with view-aligned distortion & safe edge clamping
        vec2 baseUv = vMirrorCoord.xy / max(vMirrorCoord.w, 0.0001);
        float distAtten = clamp(32.0 / max(dist, 1.0), 0.16, 0.92);
        vec3 dNView = mat3(viewMatrix) * vec3(N.x, 0.0, N.z);
        vec2 uvOffset = vec2(dNView.x * 0.78, -dNView.z * 0.62) * uDistortionScale * distAtten;
        vec2 sampleUv = clamp(baseUv + uvOffset, vec2(0.003), vec2(0.997));

        float edgeFade = smoothstep(0.003, 0.05, baseUv.x) * smoothstep(0.997, 0.95, baseUv.x)
                       * smoothstep(0.003, 0.05, baseUv.y) * smoothstep(0.997, 0.95, baseUv.y);

        // Hue-preserving soft HDR roll-off keeps HDRI-lit sails, rocks & lighthouse reflections rich & NaN-free
        vec3 planarSample = max(texture2D(uMirrorSampler, sampleUv).rgb, vec3(0.0));
        float reflLum = dot(planarSample, vec3(0.2126, 0.7152, 0.0722));
        if (reflLum > 1.55) {
          float excess = (reflLum - 1.55) / 1.4;
          float mappedLum = 1.55 + 0.65 * (excess / (1.0 + excess));
          planarSample *= mappedLum / max(reflLum, 0.0001);
        }
        vec3 reflectionCol = mix(analyticSkyRefl, planarSample, edgeFade * uReflectionStrength);

        // 5. Water body color + sunlit subsurface scattering through wave crests
        // Keep grazing Fresnel capped at 0.82 so deep coastal sapphire/turquoise troughs ALWAYS stay rich & dimensional!
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = clamp(0.03 + 0.79 * safePow(1.0 - ndotv, 4.2), 0.03, 0.82);

        float towardSun = safePow(max(dot(V, -sunDir), 0.0), 2.2);
        float crestMask = smoothstep(-0.14, 0.34, waveH);
        float thinCrest = 0.35 + 3.2 * clamp(1.0 - N.y, 0.0, 1.0);
        float sss = towardSun * crestMask * thinCrest * (1.0 - smoothstep(140.0, 1500.0, dist));

        vec3 bodyCol = mix(uWaterDeep, uWaterShallow, 0.22 + 0.38 * ndotv);
        bodyCol += uWaterScatter * sss * uScatterIntensity;
        // Gentle diffuse sky bounce into water body
        bodyCol += uSkyHorizon * 0.055 * (0.4 + 0.6 * max(dot(N, sunDir), 0.0));

        // 6. Calibrated Multi-Lobe HDR Sun-Glitter Path
        float rDotL = max(dot(R, sunDir), 0.0);
        vec3 H = normalize(sunDir + V);
        float nDotH = max(dot(N, H), 0.0);

        float broadSilk = safePow(rDotL, 16.0) * 0.15;
        float midSheen  = safePow(rDotL, 88.0) * 0.68;
        float diamondGlint = safePow(nDotH, 860.0) * 2.05 * (0.35 + 0.65 * exp(-dist / 1600.0));
        vec3 sunGlitter = uSunSpecColor * (broadSilk + midSheen + diamondGlint) * uGlitterIntensity;
        sunGlitter = min(sunGlitter, vec3(2.15));

        vec3 waterCol = mix(bodyCol, reflectionCol, fresnel) + sunGlitter;

        // 7. Subtle Jacobian-Driven Lacy Whitecap Crest Foam (fades out cleanly before horizon)
        float foamDistFade = 1.0 - smoothstep(220.0, 1350.0, dist);
        if (foamDistFade > 0.005) {
          float crestTrigger = smoothstep(0.66, 0.34, jacobian) * smoothstep(0.10, 0.38, waveH);
          float pat1 = foamNoise(xz * 0.24 + vec2(uTime * 0.14, -uTime * 0.10));
          float pat2 = foamNoise(xz * 0.72 - vec2(uTime * 0.18, uTime * 0.12));
          float lace = pat1 * 0.62 + pat2 * 0.38;
          float foamMask = smoothstep(0.56 - crestTrigger * 0.35, 0.78 - crestTrigger * 0.28, lace)
            * crestTrigger * foamDistFade * 0.58;
          waterCol = mix(waterCol, uFoamColor, clamp(foamMask, 0.0, 0.65));
        }

        // 8. Seamless 360° Aerial-Perspective Horizon Fog matching Sky Dome exactly
        float fogDist = dist * uFogDensity;
        float fogFactor = 1.0 - exp(-fogDist * fogDist);
        // Reach 100% sky-horizon match by 7250m so both cockpit (far=7500) & exterior (far=9500) have zero horizon clip line
        float edgeFeather = smoothstep(4600.0, 7250.0, dist);
        float finalHaze = clamp(max(fogFactor, edgeFeather), 0.0, 1.0);
        vec3 horizonSkyCol = computeHorizonHaze(-V, sunDir, uSkyHorizon, uSkyAntiHorizon, uSunGlow);

        vec3 finalCol = mix(waterCol, horizonSkyCol, finalHaze);

        gl_FragColor = vec4(finalCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  // Expansive 18 km x 18 km ocean plane with 32x32 grid for tight float32 worldPos precision
  const geometry = new THREE.PlaneGeometry(18000, 18000, 32, 32);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CoastalPlanarOceanAAA';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  // Pre-allocated scratch objects for zero-GC planar mirror camera rendering
  const mirrorPlane = new THREE.Plane();
  const planeNormal = new THREE.Vector3();
  const mirrorWorldPosition = new THREE.Vector3();
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const viewVec = new THREE.Vector3();
  const targetVec = new THREE.Vector3();
  const qVec = new THREE.Vector4();
  const mirrorCamera = new THREE.PerspectiveCamera();
  let isRenderingMirror = false;

  mesh.onBeforeRender = (renderer, activeScene, camera) => {
    if (isRenderingMirror) return;

    mirrorWorldPosition.setFromMatrixPosition(mesh.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

    rotationMatrix.extractRotation(mesh.matrixWorld);
    planeNormal.set(0, 0, 1).applyMatrix4(rotationMatrix);

    viewVec.subVectors(mirrorWorldPosition, cameraWorldPosition);
    // Skip reflection pass if camera is beneath the ocean plane
    if (viewVec.dot(planeNormal) > 0) return;

    isRenderingMirror = true;

    viewVec.reflect(planeNormal).negate().add(mirrorWorldPosition);

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);

    targetVec.subVectors(mirrorWorldPosition, lookAtPosition);
    targetVec.reflect(planeNormal).negate().add(mirrorWorldPosition);

    mirrorCamera.position.copy(viewVec);
    mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(planeNormal);
    mirrorCamera.lookAt(targetVec);
    mirrorCamera.far = camera instanceof THREE.PerspectiveCamera ? camera.far : 9500;
    mirrorCamera.updateMatrixWorld();
    mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);

    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(mirrorCamera.projectionMatrix);
    textureMatrix.multiply(mirrorCamera.matrixWorldInverse);

    // Oblique near-plane clipping (Lengyel) at y = -0.015 for tight waterline contact on rocks & ships
    mirrorPlane.setFromNormalAndCoplanarPoint(planeNormal, mirrorWorldPosition);
    mirrorPlane.applyMatrix4(mirrorCamera.matrixWorldInverse);
    clipPlane.set(
      mirrorPlane.normal.x,
      mirrorPlane.normal.y,
      mirrorPlane.normal.z,
      mirrorPlane.constant
    );

    const projElems = mirrorCamera.projectionMatrix.elements;
    qVec.x = (Math.sign(clipPlane.x) + projElems[8]) / projElems[0];
    qVec.y = (Math.sign(clipPlane.y) + projElems[9]) / projElems[5];
    qVec.z = -1.0;
    qVec.w = (1.0 + projElems[10]) / projElems[14];

    const denom = clipPlane.dot(qVec);
    if (Math.abs(denom) > 1e-6) {
      clipPlane.multiplyScalar(2.0 / denom);
      projElems[2] = clipPlane.x;
      projElems[6] = clipPlane.y;
      projElems[10] = clipPlane.z + 1.0 - 0.015;
      projElems[14] = clipPlane.w;
    }

    eye.setFromMatrixPosition(camera.matrixWorld);

    const currentRenderTarget = renderer.getRenderTarget();
    const currentXrEnabled = renderer.xr.enabled;
    const currentShadowAutoUpdate = renderer.shadowMap.autoUpdate;

    mesh.visible = false;
    onBeforeMirrorPass(true);

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(mirrorRenderTarget);
    renderer.state.buffers.depth.setMask(true);
    if (renderer.autoClear === false) renderer.clear();
    renderer.render(activeScene, mirrorCamera);

    mesh.visible = true;
    onBeforeMirrorPass(false);
    renderer.xr.enabled = currentXrEnabled;
    renderer.shadowMap.autoUpdate = currentShadowAutoUpdate;
    renderer.setRenderTarget(currentRenderTarget);

    const viewport = (camera as THREE.PerspectiveCamera & { viewport?: THREE.Vector4 }).viewport;
    if (viewport !== undefined) {
      renderer.state.viewport(viewport);
    }

    isRenderingMirror = false;
  };

  const dispose = () => {
    mesh.onBeforeRender = () => {};
    mirrorRenderTarget.dispose();
    geometry.dispose();
    material.dispose();
    waterNormals.dispose();
  };

  return { mesh, uniforms, dispose };
}

/**
 * Animated Coastal Turquoise Shallows & Multi-Wave Breaking Lacy Surf Foam Ribbon.
 * Wraps cleanly around the ocean side (`-right`) of `track`, smoothly fading out under
 * `ocean_bridge` spans so open bay water flows uninterrupted beneath the viaduct.
 */
function createCoastalSurfAndShallowsRibbon(
  track: CoastalTrack,
  preset: AtmospherePreset,
  sunDirection: THREE.Vector3,
  waterlineExtra: Float32Array,
  cliffFactorsPerSample: Float32Array
) {
  const samples = track.samples;
  const count = samples.length;

  // Exact abutment-aligned bridge fade + precomputed terrain zero-crossing shoreline contour
  const bridgeFadeMask = computeBridgeFadeMask(track, 12);

  // 4-column ribbon anchored directly to the terrain waterline: tucked slightly inside wet sand/cliff -> breaking surf -> turquoise shallows -> ocean feather
  const stripCols = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const bridgeFades: number[] = [];
  const cliffFactors: number[] = [];
  const indices: number[] = [];

  let dist = 0;
  for (let i = 0; i <= count; i++) {
    const idx = i % count;
    const s = samples[idx];
    if (i > 0) {
      dist += s.position.distanceTo(samples[(i - 1) % count].position);
    }

    const baseEdge = HALF_ROAD_WIDTH + SHOULDER_WIDTH;
    const cf = cliffFactorsPerSample[idx];
    const bFade = bridgeFadeMask[idx];
    const wlExtra = waterlineExtra[idx];
    // Tuck inner edge 6.5m behind exact terrain waterline so depth test clips seamlessly along sand/rock edge
    const innerExtra = Math.max(3.5, wlExtra - 6.5);
    const outerExtra = wlExtra + 68.0;
    const colFracs = [0.0, 0.22, 0.54, 1.0];

    for (let c = 0; c < stripCols; c++) {
      const u = colFracs[c];
      const lat = -(baseEdge + THREE.MathUtils.lerp(innerExtra, outerExtra, u));
      const wx = s.position.x + s.right.x * lat;
      const wz = s.position.z + s.right.z * lat;
      // Gently sit just above y = 0 ocean plane (polygonOffset prevents any distant z-fighting)
      const wy = 0.085;

      positions.push(wx, wy, wz);
      uvs.push(u, dist / 24.0);
      bridgeFades.push(bFade);
      cliffFactors.push(cf);
    }

    if (i < count) {
      for (let c = 0; c < stripCols - 1; c++) {
        const a = i * stripCols + c;
        const b = a + 1;
        const nextA = (i + 1) * stripCols + c;
        const nextB = nextA + 1;
        // Upward-facing winding (+Y normal)
        indices.push(a, nextA, b, b, nextA, nextB);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aBridgeFade', new THREE.Float32BufferAttribute(bridgeFades, 1));
  geometry.setAttribute('aCliffFactor', new THREE.Float32BufferAttribute(cliffFactors, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone() },
    uFoamColor: { value: preset.surfFoamColor.clone() },
    uShallowsColor: { value: preset.shallowsTint.clone() },
    uSkyHorizon: { value: preset.skyHorizon.clone() },
    uSkyAntiHorizon: { value: preset.skyAntiHorizon.clone() },
    uSunGlow: { value: preset.sunGlow.clone() },
    uFogDensity: { value: preset.fogDensity },
    uFoamOpacity: { value: preset.surfFoamOpacity },
  };

  const material = new THREE.ShaderMaterial({
    name: 'CoastalSurfAndShallowsAAA',
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aBridgeFade;
      attribute float aCliffFactor;

      varying vec2 vUv;
      varying float vBridgeFade;
      varying float vCliffFactor;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vUv = uv;
        vBridgeFade = aBridgeFade;
        vCliffFactor = aCliffFactor;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFoamColor;
      uniform vec3 uShallowsColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyAntiHorizon;
      uniform vec3 uSunGlow;
      uniform float uFogDensity;
      uniform float uFoamOpacity;

      varying vec2 vUv;
      varying float vBridgeFade;
      varying float vCliffFactor;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_ATMOSPHERE_GLSL}

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 19.19);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>

        if (vBridgeFade <= 0.005) discard;

        float u = vUv.x; // 0 = inner shore edge, 1 = deep ocean edge
        float v = vUv.y;

        // Organic domain-warped shoreline modulation so breaking surf undulates naturally in coves (never ruler-straight!)
        float shoreWarp = (vnoise(vec2(v * 0.34, 1.7)) - 0.5) * 0.24
                        + (vnoise(vec2(v * 0.95 + uTime * 0.04, 4.3)) - 0.5) * 0.11
                        + (vnoise(vec2(v * 2.2 - uTime * 0.06, 8.1)) - 0.5) * 0.045;
        float uWarped = clamp(u + shoreWarp, 0.0, 1.0);

        // 1. Luminous Coastal Turquoise Shallows Tint (rich Amalfi emerald-turquoise near shore, seamless fade offshore)
        float shallowBand = smoothstep(0.01, 0.16, uWarped) * (1.0 - smoothstep(0.42, 0.96, uWarped));
        float shallowAlpha = shallowBand * mix(0.46, 0.26, vCliffFactor);

        // 2. Broken, organic multi-wave rolling surf breakers advancing shoreward with along-shore curl modulation
        float waveBreak1 = smoothstep(0.20, 0.82, vnoise(vec2(v * 0.72 - uTime * 0.07, uWarped * 2.8 + 1.1)));
        float waveBreak2 = smoothstep(0.24, 0.85, vnoise(vec2(v * 1.18 + uTime * 0.09, uWarped * 4.2 + 5.7)));
        float phase1 = uWarped * 16.5 + uTime * 1.45 + sin(v * 1.7 + uTime * 0.32) * 1.85;
        float phase2 = uWarped * 26.0 + uTime * 2.05 + cos(v * 2.6 - uTime * 0.40) * 1.5;
        float crest1 = safePow(0.5 + 0.5 * sin(phase1), 4.2) * (0.35 + 0.65 * waveBreak1);
        float crest2 = safePow(0.5 + 0.5 * sin(phase2), 5.4) * (0.30 + 0.70 * waveBreak2);

        // Reticulated lacy sea-foam filigree (cellular foam webbing + fine spray)
        float nA = vnoise(vec2(uWarped * 18.0 + uTime * 0.22, v * 5.8));
        float nB = vnoise(vec2(uWarped * 42.0 + uTime * 0.42, v * 16.5 - uTime * 0.18));
        float web = 1.0 - abs(vnoise(vec2(uWarped * 28.0 + nA * 1.4, v * 10.5 + nB * 1.2)) * 2.0 - 1.0);
        float lace = nA * 0.35 + nB * 0.30 + safePow(web, 2.0) * 0.48;

        // Concentrate frothy whitewater along inner swash + breaking surf zone, with crisp splash along rocky cliffs
        float innerSwash = smoothstep(0.01, 0.08, uWarped) * (1.0 - smoothstep(0.11, 0.24, uWarped)) * (0.45 + 0.55 * nB);
        float surfZone = smoothstep(0.03, 0.14, uWarped) * (1.0 - smoothstep(0.28, 0.60, uWarped));
        float breaker = (crest1 * 0.72 + crest2 * 0.50) * surfZone;
        float cliffSplash = smoothstep(0.04, 0.12, uWarped) * (1.0 - smoothstep(0.16, 0.34, uWarped)) * vCliffFactor * 0.48 * waveBreak2;
        float foamRaw = (breaker + innerSwash * 0.58 + cliffSplash) * (0.32 + 0.98 * lace);
        float foamMask = smoothstep(0.28, 0.74, foamRaw) * uFoamOpacity;

        // Combine turquoise shallows & crisp breaking sea foam
        float combinedAlpha = clamp(max(shallowAlpha, foamMask), 0.0, 0.88) * vBridgeFade;
        vec3 baseCol = mix(uShallowsColor, uFoamColor, clamp(foamMask / max(combinedAlpha, 0.001), 0.0, 1.0));

        // Distance aerial-perspective fog + far fade so distant ribbons never pop
        vec3 viewVec = vWorldPos - cameraPosition;
        float dist = max(length(viewVec), 0.001);
        float fogDist = dist * uFogDensity;
        float fogFactor = 1.0 - exp(-fogDist * fogDist);
        vec3 horizonSkyCol = computeHorizonHaze(viewVec / dist, normalize(uSunDir), uSkyHorizon, uSkyAntiHorizon, uSunGlow);
        vec3 finalCol = mix(baseCol, horizonSkyCol, clamp(fogFactor, 0.0, 1.0));

        // Fade alpha cleanly at very long distance (> 2400m)
        float distAlphaFade = 1.0 - smoothstep(1400.0, 2900.0, dist);
        float finalAlpha = combinedAlpha * distAlphaFade;
        if (finalAlpha <= 0.003) discard;

        gl_FragColor = vec4(finalCol, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CoastalSurfAndShallowsRibbon';
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, uniforms, dispose };
}

/**
 * Lightweight GPU Volumetric Coastal Sea-Mist & Cliff-Valley Haze Plumes (1 single instanced draw call).
 * - 140 camera-aligned soft volumetric mist cards seeded deterministically along breaking beaches,
 *   Amalfi cliff coves, Sakura valley ridges & Sunset Bay horizons.
 * - Animated 100% in GPU vertex/fragment shaders (0 CPU loop, 0 buffer uploads, 0 fill-rate when out of range).
 * - Strictly fades out inside 22m around the camera so cockpit/chase views stay crystal clear.
 */
function createVolumetricSeaMistSystem(
  track: CoastalTrack,
  preset: AtmospherePreset,
  sunDirection: THREE.Vector3,
  waterlineExtra: Float32Array
) {
  const rng = mulberry32(90421);
  const samples = track.samples;
  const sampleCount = samples.length;
  const baseEdge = HALF_ROAD_WIDTH + SHOULDER_WIDTH;

  const origins: number[] = [];
  const params: number[] = []; // [width, height, phase, windSpeed]

  const pushPlume = (x: number, y: number, z: number, width: number, height: number, speed: number) => {
    origins.push(x, y, z);
    params.push(width, height, rng() * TWO_PI, speed);
  };

  // 1. Shoreline sea-spray mist hugging breaking surf across non-bridge biomes (~84 plumes)
  for (let i = 0; i < sampleCount; i += 14) {
    const s = samples[i];
    if (s.biome === 'ocean_bridge') continue;
    const wl = waterlineExtra[i];
    const lat = -(baseEdge + wl + 8 + rng() * 24);
    const wx = s.position.x + s.right.x * lat + (rng() - 0.5) * 14;
    const wz = s.position.z + s.right.z * lat + (rng() - 0.5) * 14;
    const isCliff = s.biome === 'amalfi_cliffs';
    const wy = isCliff ? 5.5 + rng() * 9.5 : 3.2 + rng() * 4.8;
    pushPlume(wx, wy, wz, 56 + rng() * 42, 16 + rng() * 12, 0.24 + rng() * 0.22);
  }

  // 2. Amalfi cliff cove & Pagoda overlook ridge mist (~24 plumes)
  for (let i = 335; i < 700; i += 16) {
    const s = samples[i % sampleCount];
    const inland = rng() > 0.42;
    const lat = inland ? baseEdge + 46 + rng() * 54 : -(baseEdge + 54 + rng() * 44);
    const wx = s.position.x + s.right.x * lat;
    const wz = s.position.z + s.right.z * lat;
    const wy = inland ? s.elevation + 10 + rng() * 20 : Math.max(8, s.elevation * 0.45 + rng() * 12);
    pushPlume(wx, wy, wz, 74 + rng() * 48, 22 + rng() * 14, 0.18 + rng() * 0.16);
  }

  // 3. Coastal forest Sakura mountain valley haze (~18 plumes)
  for (let i = 1025; i < 1365; i += 19) {
    const s = samples[i % sampleCount];
    const lat = baseEdge + 44 + rng() * 62;
    const wx = s.position.x + s.right.x * lat;
    const wz = s.position.z + s.right.z * lat;
    const wy = s.elevation + 8 + rng() * 18;
    pushPlume(wx, wy, wz, 82 + rng() * 48, 24 + rng() * 16, 0.16 + rng() * 0.14);
  }

  // 4. Open Sunset Bay, Lighthouse Headland & Ocean Bay Bridge atmospheric depth curtains (~14 plumes)
  const baySpots: ReadonlyArray<[number, number, number, number, number]> = [
    [1060, 14, 1260, 145, 34], // Lighthouse headland sea mist
    [1320, 18, 1080, 170, 40], // Inner Sunset Bay
    [1540, 22, 1460, 195, 44], // Mid Sunset Bay approaching Suspension Bridge
    [1780, 26, 1760, 210, 48], // Grand Suspension Bridge foreground veil
    [1420, 16, 480, 165, 36],  // Marina offshore breeze
    [1260, 14, -240, 155, 34], // Southern beach bay haze
    [-1120, 14, 520, 160, 36], // Ocean Bay Bridge inland turquoise inlet
    [-1140, 14, -180, 165, 36], // Ocean Bay Bridge south inlet
    [-1560, 16, 180, 175, 40], // Ocean Bay Bridge west open sea
    [-1480, 16, -620, 160, 36], // Southwest headland mist
    [520, 24, 2180, 165, 42],  // Amalfi north cape sea fog
    [-260, 32, 2240, 175, 44], // Pagoda headland sea mist
    [1640, 28, 2180, 220, 52], // Distant Bay Skyline waterfront haze
    [1180, 20, 1880, 180, 42], // North bay shipping lane veil
  ];
  for (const [bx, by, bz, bw, bh] of baySpots) {
    pushPlume(bx, by, bz, bw, bh, 0.14 + rng() * 0.1);
  }

  const instanceCount = origins.length / 3;
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)
  );
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = instanceCount;
  geometry.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(new Float32Array(origins), 3));
  geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(new Float32Array(params), 4));

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone() },
    uMistColor: { value: preset.mistColor.clone() },
    uMistSunTint: { value: preset.mistSunTint.clone() },
    uSkyHorizon: { value: preset.skyHorizon.clone() },
    uSkyAntiHorizon: { value: preset.skyAntiHorizon.clone() },
    uSunGlow: { value: preset.sunGlow.clone() },
    uMistOpacity: { value: preset.mistOpacity },
    uFogDensity: { value: preset.fogDensity },
  };

  const material = new THREE.ShaderMaterial({
    name: 'CoastalVolumetricSeaMistAAA',
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aOrigin;
      attribute vec4 aParams;

      uniform float uTime;

      varying vec2 vUv;
      varying float vPhase;
      varying float vAlphaFade;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vUv = uv;
        vPhase = aParams.z;

        // Gentle wind-driven sea-mist drift on GPU
        float driftT = uTime * aParams.w + aParams.z;
        vec3 center = aOrigin + vec3(
          sin(driftT * 0.45) * 10.0,
          sin(driftT * 0.32 + 1.1) * 1.8,
          cos(driftT * 0.38) * 10.0
        );

        float camDist = length(center - cameraPosition);
        // Zero-fillrate culling when too close (cockpit safety) or far beyond horizon mist
        if (camDist < 18.0 || camDist > 2900.0) {
          vAlphaFade = 0.0;
          vWorldPos = center;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        float nearFade = smoothstep(22.0, 92.0, camDist);
        float farFade = 1.0 - smoothstep(1450.0, 2850.0, camDist);
        vAlphaFade = nearFade * farFade;

        // Camera-facing horizon-stabilized billboard basis directly from viewMatrix (zero CPU work!)
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 mistUp = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, 0.35));
        vec3 worldPos = center
          + camRight * (position.x * aParams.x)
          + mistUp * (position.y * aParams.y);

        vWorldPos = worldPos;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uMistColor;
      uniform vec3 uMistSunTint;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyAntiHorizon;
      uniform vec3 uSunGlow;
      uniform float uMistOpacity;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vPhase;
      varying float vAlphaFade;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_ATMOSPHERE_GLSL}

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 23.45);
        return fract(p.x * p.y);
      }

      float mnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>

        if (vAlphaFade <= 0.004) discard;

        // Soft sculpted elliptical cloud-wisp mask (zero hard quad edges)
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 >= 1.0) discard;
        float radial = safePow(1.0 - r2, 2.2);

        // Dual-octave drifting vapor wisp texture
        vec2 driftUv = vUv * vec2(2.8, 1.9) + vec2(uTime * 0.038 + vPhase, -uTime * 0.015);
        float w1 = mnoise(driftUv);
        float w2 = mnoise(driftUv * 2.15 - vec2(uTime * 0.024, vPhase * 0.7));
        float wisp = smoothstep(0.24, 0.86, w1 * 0.65 + w2 * 0.35);

        // Soft ground/waterline feather so mist hugs bottom smoothly
        float vertSoft = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
        float alpha = radial * wisp * vertSoft * vAlphaFade * uMistOpacity;
        if (alpha <= 0.003) discard;

        // Backlit Mie sun forward-scattering (warm golden rim when looking toward sunset!)
        vec3 viewVec = vWorldPos - cameraPosition;
        float dist = max(length(viewVec), 0.001);
        vec3 viewDir = viewVec / dist;
        float sunAlign = max(dot(viewDir, normalize(uSunDir)), 0.0);
        float backlit = safePow(sunAlign, 4.0) * 0.72 + safePow(sunAlign, 18.0) * 0.32;

        vec3 col = mix(uMistColor, uMistSunTint, clamp(backlit, 0.0, 1.0));
        // Keep strictly calibrated below UnrealBloomPass threshold (1.08)
        col = min(col, vec3(0.98));

        // Seamless distance aerial-perspective tint
        float fogDist = dist * uFogDensity;
        float fogFactor = 1.0 - exp(-fogDist * fogDist);
        vec3 horCol = computeHorizonHaze(viewDir, normalize(uSunDir), uSkyHorizon, uSkyAntiHorizon, uSunGlow);
        col = mix(col, horCol, clamp(fogFactor * 0.85, 0.0, 0.88));

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.34));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'CoastalVolumetricSeaMist';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, uniforms, dispose };
}

/**
 * Lightweight GPU Toroidal-Wrapping Golden Sun-Motes & Sea-Spray Sparkles (1 single Points draw call).
 * - 260 tiny drifting atmospheric motes wrap seamlessly around `uCarPos` inside a 130m x 22m x 130m box
 *   with ZERO per-frame CPU updates and a strict 6m cockpit safety fade bubble!
 */
function createGoldenSunMotesSystem(
  preset: AtmospherePreset,
  sunDirection: THREE.Vector3
) {
  const rng = mulberry32(314159);
  const moteCount = 260;
  const positions = new Float32Array(moteCount * 3);
  const seeds = new Float32Array(moteCount * 4); // [sizePx, speed, phase, driftBias]

  for (let i = 0; i < moteCount; i++) {
    positions[i * 3] = rng();
    positions[i * 3 + 1] = rng();
    positions[i * 3 + 2] = rng();

    seeds[i * 4] = 2.4 + rng() * 3.8;
    seeds[i * 4 + 1] = 0.55 + rng() * 0.85;
    seeds[i * 4 + 2] = rng() * TWO_PI;
    seeds[i * 4 + 3] = (rng() - 0.5) * 2.0;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const uniforms = {
    uTime: { value: 0 },
    uCarPos: { value: new THREE.Vector3() },
    uSunDir: { value: sunDirection.clone() },
    uMoteColor: { value: preset.moteColor.clone() },
    uMoteOpacity: { value: preset.moteOpacity },
  };

  const material = new THREE.ShaderMaterial({
    name: 'CoastalGoldenSunMotesAAA',
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;

      uniform float uTime;
      uniform vec3 uCarPos;

      varying float vAlpha;
      varying float vTwinkle;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vec3 boxSize = vec3(130.0, 22.0, 130.0);
        // Smooth GPU coastal breeze drift + gentle vertical buoyancy
        vec3 windDrift = vec3(
          uTime * (1.35 * aSeed.y) + sin(uTime * 0.5 + aSeed.z) * 2.4,
          sin(uTime * (0.42 * aSeed.y) + aSeed.z) * 1.45 + uTime * 0.14 * aSeed.w,
          uTime * (0.75 * aSeed.y) + cos(uTime * 0.46 + aSeed.z) * 2.1
        );

        vec3 rel = mod(position * boxSize + windDrift - uCarPos, boxSize) - boxSize * 0.5;
        vec3 worldPos = uCarPos + vec3(rel.x, rel.y + 4.8, rel.z);
        // Never dip beneath ocean surface
        worldPos.y = max(worldPos.y, 0.9);
        vWorldPos = worldPos;

        float camDist = length(worldPos - cameraPosition);
        // Strict 6m cockpit & hood camera safety bubble (ZERO flashes inside interior!)
        if (camDist < 6.0 || camDist > 64.0) {
          vAlpha = 0.0;
          vTwinkle = 0.0;
          gl_PointSize = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        // Smooth edge fade inside toroidal wrap box so motes never pop in/out
        vec3 boxNorm = abs(rel) / (boxSize * 0.5);
        float boxFade = (1.0 - smoothstep(0.72, 1.0, boxNorm.x))
                      * (1.0 - smoothstep(0.72, 1.0, boxNorm.y))
                      * (1.0 - smoothstep(0.72, 1.0, boxNorm.z));
        float nearFade = smoothstep(6.2, 16.5, camDist);
        float farFade = 1.0 - smoothstep(38.0, 62.0, camDist);
        vAlpha = boxFade * nearFade * farFade;
        vTwinkle = 0.58 + 0.42 * sin(uTime * (1.8 + aSeed.y * 1.5) + aSeed.z);

        vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
        gl_Position = projectionMatrix * mvPos;
        float perspectiveScale = clamp(32.0 / max(-mvPos.z, 1.0), 0.65, 2.2);
        gl_PointSize = clamp(aSeed.x * perspectiveScale, 1.5, 8.5);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uMoteColor;
      uniform float uMoteOpacity;

      varying float vAlpha;
      varying float vTwinkle;
      varying vec3 vWorldPos;

      #include <common>
      #include <logdepthbuf_pars_fragment>

      ${SHARED_ATMOSPHERE_GLSL}

      void main() {
        #include <logdepthbuf_fragment>

        if (vAlpha <= 0.004) discard;

        vec2 c = gl_PointCoord - vec2(0.5);
        float d2 = dot(c, c);
        if (d2 > 0.25) discard;
        float softDisc = smoothstep(0.25, 0.015, d2);

        // Sunlit forward-scatter boost when looking into golden hour sunbeams
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunBoost = 0.62 + 0.68 * safePow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.0);

        float finalAlpha = softDisc * vAlpha * vTwinkle * uMoteOpacity * sunBoost;
        if (finalAlpha <= 0.003) discard;

        // Keep radiance calibrated (<= 1.02) so motes shimmer poetically without false bloom blobs.
        // AdditiveBlending uses (SRC_ALPHA, ONE), so pass un-premultiplied col with alpha = finalAlpha.
        vec3 col = min(uMoteColor * (0.85 + 0.25 * vTwinkle), vec3(1.02));
        gl_FragColor = vec4(col, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'CoastalGoldenSunMotes';
  points.frustumCulled = false;
  points.renderOrder = 4;
  points.matrixAutoUpdate = false;
  points.updateMatrix();

  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { points, uniforms, dispose };
}

export function createOceanAndSkySystem(
  scene: THREE.Scene,
  track: CoastalTrack,
  initialPreset: TimeOfDayPreset
): OceanAndSkyController {
  const root = new THREE.Group();
  root.name = 'CoastalOceanAndSkySystemAAA';

  const preset = ATMOSPHERE_PRESETS[initialPreset];
  const sunDirection = computeSunDir(preset.elevationDeg, preset.azimuthDeg);

  // Seamless aerial-perspective fog tuned for the ~10.5 km coastal highway world
  const fog = new THREE.FogExp2(preset.fogColor.getHex(), preset.fogDensity);
  scene.fog = fog;

  // Hemisphere skylight
  const hemiLight = new THREE.HemisphereLight(
    preset.hemiSky,
    preset.hemiGround,
    preset.hemiIntensity
  );
  root.add(hemiLight);

  // Texel-snapped directional sun light (2048x2048, shadowExtent = 56, bias = -0.00035, normalBias = 0.028)
  const SHADOW_MAP_SIZE = 2048;
  const SHADOW_EXTENT = 56;
  const SHADOW_TEXEL_SIZE = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE;
  const SUN_DISTANCE = 140;

  const sunLight = new THREE.DirectionalLight(preset.sunColor, preset.sunIntensity);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 360;
  sunLight.shadow.camera.left = -SHADOW_EXTENT;
  sunLight.shadow.camera.right = SHADOW_EXTENT;
  sunLight.shadow.camera.top = SHADOW_EXTENT;
  sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.028;
  sunLight.shadow.camera.updateProjectionMatrix();
  root.add(sunLight);
  root.add(sunLight.target);

  // Orthonormal light-space basis for exact shadow texel snapping (zero shadow crawl/shimmer!)
  const WORLD_UP = new THREE.Vector3(0, 1, 0);
  const lightForward = new THREE.Vector3();
  const lightRight = new THREE.Vector3();
  const lightUp = new THREE.Vector3();
  const snappedTarget = new THREE.Vector3();

  const rebuildLightBasis = () => {
    lightForward.copy(sunDirection).normalize();
    lightRight.crossVectors(WORLD_UP, lightForward);
    if (lightRight.lengthSq() < 1e-6) {
      lightRight.set(1, 0, 0);
    } else {
      lightRight.normalize();
    }
    lightUp.crossVectors(lightForward, lightRight).normalize();
  };
  rebuildLightBasis();

  const snapSunShadowToCar = (carPosition: THREE.Vector3) => {
    const projRight = carPosition.dot(lightRight);
    const projUp = carPosition.dot(lightUp);
    const projFwd = carPosition.dot(lightForward);

    const snappedRight = Math.round(projRight / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE;
    const snappedUp = Math.round(projUp / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE;
    const snappedFwd = Math.round(projFwd / SHADOW_TEXEL_SIZE) * SHADOW_TEXEL_SIZE;

    snappedTarget
      .set(0, 0, 0)
      .addScaledVector(lightRight, snappedRight)
      .addScaledVector(lightUp, snappedUp)
      .addScaledVector(lightForward, snappedFwd);

    sunLight.target.position.copy(snappedTarget);
    sunLight.position.copy(snappedTarget).addScaledVector(sunDirection, SUN_DISTANCE);
    sunLight.target.updateMatrixWorld();
  };

  // Precompute exact terrain shoreline contour once (shared by surf ribbon & volumetric sea-mist plumes)
  const { waterlineExtra, cliffFactor: cliffFactorsPerSample } = computeShoreWaterlineExtras(track);

  // 1. Atmospheric Sky Dome (2-strata clouds, god-rays, dusk stars, HDR-calibrated solar disc)
  const sky = createAtmosphericSkyDome(preset, sunDirection);
  root.add(sky.mesh);

  // 2. Shoreline Turquoise Shallows & Animated Lacy Surf Ribbon
  const surf = createCoastalSurfAndShallowsRibbon(
    track,
    preset,
    sunDirection,
    waterlineExtra,
    cliffFactorsPerSample
  );
  root.add(surf.mesh);

  // 3. GPU Volumetric Coastal Sea-Mist & Cliff-Valley Haze Plumes (1 instanced draw call)
  const seaMist = createVolumetricSeaMistSystem(track, preset, sunDirection, waterlineExtra);
  root.add(seaMist.mesh);

  // 4. GPU Toroidal-Wrapping Golden Sun-Motes & Coastal Breeze Sparkles (1 Points draw call)
  const sunMotes = createGoldenSunMotesSystem(preset, sunDirection);
  root.add(sunMotes.points);

  // 5. Planar-Reflection Gerstner Open Ocean (hides surf, mist & motes during mirror reflection pass)
  const ocean = createPlanarOceanSystem(preset, sunDirection, (hide) => {
    surf.mesh.visible = !hide;
    seaMist.mesh.visible = !hide;
    sunMotes.points.visible = !hide;
  });
  root.add(ocean.mesh);

  // Position initial sun shadow & sun-mote wrap origin cleanly near track start
  const startPose = track.getStartPose();
  sunMotes.uniforms.uCarPos.value.copy(startPose.position);
  snapSunShadowToCar(startPose.position);

  const setTimeOfDay = (nextPreset: TimeOfDayPreset) => {
    const p = ATMOSPHERE_PRESETS[nextPreset];
    computeSunDir(p.elevationDeg, p.azimuthDeg, sunDirection);
    rebuildLightBasis();

    // Update Lights & Aerial Fog
    sunLight.color.copy(p.sunColor);
    sunLight.intensity = p.sunIntensity;
    hemiLight.color.copy(p.hemiSky);
    hemiLight.groundColor.copy(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity;

    fog.color.copy(p.fogColor);
    fog.density = p.fogDensity;

    // Update Sky Uniforms
    sky.uniforms.uSunDir.value.copy(sunDirection);
    sky.uniforms.uSkyTop.value.copy(p.skyTop);
    sky.uniforms.uSkyMid.value.copy(p.skyMid);
    sky.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    sky.uniforms.uSkyAntiHorizon.value.copy(p.skyAntiHorizon);
    sky.uniforms.uSunGlow.value.copy(p.sunGlow);
    sky.uniforms.uSunCore.value.copy(p.sunCore);
    sky.uniforms.uCloudShadow.value.copy(p.cloudShadow);
    sky.uniforms.uCloudMid.value.copy(p.cloudMid);
    sky.uniforms.uCloudLit.value.copy(p.cloudLit);
    sky.uniforms.uCloudDensity.value = p.cloudDensity;
    sky.uniforms.uCirrusDensity.value = p.cirrusDensity;
    sky.uniforms.uGodRayStrength.value = p.godRayStrength;
    sky.uniforms.uStarVisibility.value = p.starVisibility;

    // Update Ocean Uniforms
    ocean.uniforms.uSunDir.value.copy(sunDirection);
    ocean.uniforms.uWaterDeep.value.copy(p.waterDeep);
    ocean.uniforms.uWaterShallow.value.copy(p.waterShallow);
    ocean.uniforms.uWaterScatter.value.copy(p.waterScatter);
    ocean.uniforms.uSunSpecColor.value.copy(p.waterSunSpec);
    ocean.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    ocean.uniforms.uSkyAntiHorizon.value.copy(p.skyAntiHorizon);
    ocean.uniforms.uSkyTop.value.copy(p.skyTop);
    ocean.uniforms.uSunGlow.value.copy(p.sunGlow);
    ocean.uniforms.uGlitterIntensity.value = p.glitterIntensity;
    ocean.uniforms.uScatterIntensity.value = p.scatterIntensity;
    ocean.uniforms.uReflectionStrength.value = p.reflectionStrength;
    ocean.uniforms.uDistortionScale.value = p.distortionScale;
    ocean.uniforms.uFogDensity.value = p.fogDensity;
    ocean.uniforms.uFoamColor.value.copy(p.surfFoamColor);

    // Update Surf & Shallows Uniforms
    surf.uniforms.uSunDir.value.copy(sunDirection);
    surf.uniforms.uFoamColor.value.copy(p.surfFoamColor);
    surf.uniforms.uShallowsColor.value.copy(p.shallowsTint);
    surf.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    surf.uniforms.uSkyAntiHorizon.value.copy(p.skyAntiHorizon);
    surf.uniforms.uSunGlow.value.copy(p.sunGlow);
    surf.uniforms.uFogDensity.value = p.fogDensity;
    surf.uniforms.uFoamOpacity.value = p.surfFoamOpacity;

    // Update Volumetric Sea-Mist & Golden Sun-Motes Uniforms
    seaMist.uniforms.uSunDir.value.copy(sunDirection);
    seaMist.uniforms.uMistColor.value.copy(p.mistColor);
    seaMist.uniforms.uMistSunTint.value.copy(p.mistSunTint);
    seaMist.uniforms.uSkyHorizon.value.copy(p.skyHorizon);
    seaMist.uniforms.uSkyAntiHorizon.value.copy(p.skyAntiHorizon);
    seaMist.uniforms.uSunGlow.value.copy(p.sunGlow);
    seaMist.uniforms.uMistOpacity.value = p.mistOpacity;
    seaMist.uniforms.uFogDensity.value = p.fogDensity;

    sunMotes.uniforms.uSunDir.value.copy(sunDirection);
    sunMotes.uniforms.uMoteColor.value.copy(p.moteColor);
    sunMotes.uniforms.uMoteOpacity.value = p.moteOpacity;

    // Re-snap light position with new sun angle
    sunLight.position
      .copy(sunLight.target.position)
      .addScaledVector(sunDirection, SUN_DISTANCE);
    sunLight.target.updateMatrixWorld();
  };

  const update = (elapsedSeconds: number, carPosition: THREE.Vector3) => {
    // Wrap Gerstner phases in float64 on CPU so GPU sin() stays crisp even after hours of driving
    const p0 = ((OCEAN_WAVES[0].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const p1 = ((OCEAN_WAVES[1].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const p2 = ((OCEAN_WAVES[2].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const p3 = ((OCEAN_WAVES[3].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const p4 = ((OCEAN_WAVES[4].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;
    const p5 = ((OCEAN_WAVES[5].omega * elapsedSeconds) % TWO_PI + TWO_PI) % TWO_PI;

    ocean.uniforms.uPhase0.value.set(p0, p1, p2, p3);
    ocean.uniforms.uPhase1.value.set(p4, p5);
    ocean.uniforms.uTime.value = elapsedSeconds;

    sky.uniforms.uTime.value = elapsedSeconds;
    surf.uniforms.uTime.value = elapsedSeconds;

    seaMist.uniforms.uTime.value = elapsedSeconds;
    sunMotes.uniforms.uTime.value = elapsedSeconds;
    sunMotes.uniforms.uCarPos.value.copy(carPosition);

    snapSunShadowToCar(carPosition);
  };

  const getWaveHeightAt = (x: number, z: number, elapsedSeconds: number): number =>
    sampleOceanWaveHeight(x, z, elapsedSeconds);

  const dispose = () => {
    ocean.dispose();
    surf.dispose();
    seaMist.dispose();
    sunMotes.dispose();
    sky.geometry.dispose();
    sky.material.dispose();
    root.removeFromParent();
  };

  return {
    root,
    sunLight,
    hemiLight,
    sunDirection,
    setTimeOfDay,
    update,
    getWaveHeightAt,
    dispose,
  };
}
