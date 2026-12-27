import * as THREE from 'three';
import type { CoastalTrack } from './coastalTrack';
import {
  createBeachSandPbr,
  createHighwayAsphaltPbr,
  createStratifiedCliffPbr,
} from './proceduralTextures';
import { createOceanAndSkySystem } from './oceanAndSkyShaders';
import { createCoastalTerrain } from './coastalTerrain';
import { createCoastalFoliageAndProps } from './coastalFoliageAndProps';
import { createCoastalLandmarks } from './coastalLandmarks';
import type { TimeOfDayPreset } from '../types';

export interface CoastalEnvironmentController {
  root: THREE.Group;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  sunDirection: THREE.Vector3;
  setTimeOfDay: (preset: TimeOfDayPreset) => void;
  update: (elapsedSeconds: number, dt: number, carPosition: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Composes the full ~10.5 km Forza Horizon-inspired Coastal Paradise world:
 * - Planar-reflection Gerstner ocean, shoreline surf & HDR-calibrated volumetric sky
 * - Multi-biome coastal highway, Amalfi balustrade, bay viaduct, 10-ring cliffs & alpine peaks
 * - Biome-matched GPU-instanced foliage, wave-driven sailing fleet & articulated seabirds
 * - Museum-grade coastal landmarks (lighthouse, bay suspension bridge & skyline, cliff pagoda & waterfall, marina pier, start gantry)
 */
export function createCoastalEnvironment(
  scene: THREE.Scene,
  track: CoastalTrack,
  initialPreset: TimeOfDayPreset = 'sunset'
): CoastalEnvironmentController {
  const root = new THREE.Group();
  root.name = 'ForzaCoastalEnvironmentAAA';

  // Shared procedural PBR texture sets owned and disposed by this orchestrator
  const asphaltPbr = createHighwayAsphaltPbr();
  const cliffPbr = createStratifiedCliffPbr();
  const sandPbr = createBeachSandPbr();

  // 1. Planar-Reflection Gerstner Ocean, Coastal Surf, Atmospheric Sky, Clouds, God-Rays & Texel-Snapped Sun
  const oceanAndSky = createOceanAndSkySystem(scene, track, initialPreset);
  root.add(oceanAndSky.root);

  // 2. Multi-Biome ~10.5 km Roadway, Ocean Viaduct, 10-Ring Cliffs, Central Alpine Massif & Distant Horizons
  const terrain = createCoastalTerrain(track, cliffPbr, sandPbr, asphaltPbr);
  root.add(terrain.root);

  // 3. Biome-Matched Instanced Foliage, Amalfi Villas, Wave-Driven Sailing Fleet & Articulated Seagulls
  const propsController = createCoastalFoliageAndProps(
    track,
    cliffPbr,
    initialPreset,
    oceanAndSky.getWaveHeightAt
  );
  root.add(propsController.root);

  // 4. Iconic 3D Coastal Landmarks (Lighthouse, Grand Bridge & Bay Skyline, Pagoda & Waterfall, Marina, Start Arch)
  const landmarksController = createCoastalLandmarks(track, cliffPbr, initialPreset);
  root.add(landmarksController.root);

  scene.add(root);

  const setTimeOfDay = (nextPreset: TimeOfDayPreset) => {
    oceanAndSky.setTimeOfDay(nextPreset);
    propsController.setTimeOfDay(nextPreset);
    landmarksController.setTimeOfDay(nextPreset);
  };

  const update = (elapsedSeconds: number, _dt: number, carPosition: THREE.Vector3) => {
    oceanAndSky.update(elapsedSeconds, carPosition);
    propsController.update(elapsedSeconds);
    landmarksController.update(elapsedSeconds);
  };

  const dispose = () => {
    landmarksController.dispose();
    propsController.dispose();
    terrain.dispose();
    oceanAndSky.dispose();
    root.removeFromParent();
    asphaltPbr.dispose();
    cliffPbr.dispose();
    sandPbr.dispose();
    if (scene.fog) {
      scene.fog = null;
    }
  };

  return {
    root,
    sunLight: oceanAndSky.sunLight,
    hemiLight: oceanAndSky.hemiLight,
    sunDirection: oceanAndSky.sunDirection,
    setTimeOfDay,
    update,
    dispose,
  };
}
