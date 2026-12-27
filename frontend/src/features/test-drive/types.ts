import type { CarConfiguration } from '../configurator/types';
import type { CarModelSlug } from '../configurator/data/modelCatalog';
import type { CoastalBiome } from './world/coastalTrack';

export type DriveCameraMode = 'chase_near' | 'chase_far' | 'cockpit' | 'hood';

export type TimeOfDayPreset = 'sunset' | 'daylight' | 'dusk';

export interface GarageCarSpec {
  id: string;
  name: string;
  subtitle: string;
  modelUrl: string;
  soundSlug: CarModelSlug;
  isCustom?: boolean;
  /** Top speed in km/h */
  topSpeedKmh: number;
  /** Acceleration factor (m/s^2 base) */
  accelPower: number;
  /** Max engine RPM for tachometer */
  maxRpm: number;
  /** Optional extra yaw correction in radians for custom GLBs */
  extraYawRad?: number;
}

export interface DriveTelemetry {
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  gear: string;
  topSpeedKmh: number;
  throttle: number;
  brake: number;
  steerAngle: number;
  isDrifting: boolean;
  isAbsActive: boolean;
  isTcrActive: boolean;
  carX: number;
  carZ: number;
  headingRad: number;
  roadProgress: number;
  offRoad: boolean;
  biome?: CoastalBiome;
}

export interface PhotoModeState {
  active: boolean;
  fov: number;
  exposure: number;
}

export interface TestDriveLocationState {
  config?: CarConfiguration;
  modelTitle?: string;
  maXe?: number;
}

export const CAMERA_MODE_LABELS: Record<DriveCameraMode, string> = {
  chase_near: 'CHASE GẦN',
  chase_far: 'CHASE XA',
  cockpit: 'BUỒNG LÁI',
  hood: 'MŨI XE',
};

export const CAMERA_MODE_ORDER: DriveCameraMode[] = [
  'chase_near',
  'chase_far',
  'cockpit',
  'hood',
];

export const TIME_OF_DAY_LABELS: Record<TimeOfDayPreset, string> = {
  sunset: 'HOÀNG HÔN',
  daylight: 'NẮNG TRƯA',
  dusk: 'CHẠNG VẠNG',
};

export const TIME_OF_DAY_ORDER: TimeOfDayPreset[] = ['sunset', 'daylight', 'dusk'];
