import { listCarModels, getCarModel, type CarModelSlug } from '../../configurator/data/modelCatalog';
import type { GarageCarSpec } from '../types';

const SPEC_BY_SLUG: Record<
  CarModelSlug,
  { subtitle: string; topSpeedKmh: number; accelPower: number; maxRpm: number }
> = {
  revuelto: {
    subtitle: 'V12 HPEV • 1,015 CV',
    topSpeedKmh: 365,
    accelPower: 18.8,
    maxRpm: 9500,
  },
  temerario: {
    subtitle: 'V8 Twin-Turbo Hybrid • 920 CV',
    topSpeedKmh: 350,
    accelPower: 18.0,
    maxRpm: 10000,
  },
  huracan: {
    subtitle: 'V10 Naturally Aspirated • 640 CV',
    topSpeedKmh: 335,
    accelPower: 16.8,
    maxRpm: 8800,
  },
  urus: {
    subtitle: 'V8 Super SUV • 666 CV',
    topSpeedKmh: 312,
    accelPower: 15.2,
    maxRpm: 7200,
  },
};

export function getBuiltInGarageCars(): GarageCarSpec[] {
  return listCarModels().map((m) => {
    const perf = SPEC_BY_SLUG[m.slug];
    return {
      id: m.slug,
      name: m.displayName,
      subtitle: perf.subtitle,
      modelUrl: m.modelUrl,
      soundSlug: m.slug,
      topSpeedKmh: perf.topSpeedKmh,
      accelPower: perf.accelPower,
      maxRpm: perf.maxRpm,
    };
  });
}

export function resolveInitialGarageCar(
  modelNameOrUrl?: string | null,
  customModelUrl?: string | null,
  customModelName?: string | null
): GarageCarSpec {
  if (customModelUrl) {
    return createCustomGarageCar(customModelName || modelNameOrUrl || 'Custom GLB', customModelUrl);
  }
  const matched = getCarModel(modelNameOrUrl);
  const perf = SPEC_BY_SLUG[matched.slug];
  return {
    id: matched.slug,
    name: matched.displayName,
    subtitle: perf.subtitle,
    modelUrl: matched.modelUrl,
    soundSlug: matched.slug,
    topSpeedKmh: perf.topSpeedKmh,
    accelPower: perf.accelPower,
    maxRpm: perf.maxRpm,
  };
}

export function createCustomGarageCar(fileName: string, objectUrl: string): GarageCarSpec {
  const cleanName = fileName.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Custom Supercar';
  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    subtitle: 'Custom GLB • 350+ KM/H',
    modelUrl: objectUrl,
    soundSlug: 'revuelto',
    isCustom: true,
    topSpeedKmh: 355,
    accelPower: 18.2,
    maxRpm: 9200,
    extraYawRad: 0,
  };
}
