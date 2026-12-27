import * as THREE from 'three';
import {
  CoastalTrack,
  GUARDRAIL_OFFSET,
  HALF_ROAD_WIDTH,
  SHOULDER_WIDTH,
} from '../world/coastalTrack';
import type { DriveTelemetry, GarageCarSpec } from '../types';

export interface DriveInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

export interface PhysicsStepOutput {
  position: THREE.Vector3;
  headingRad: number;
  slopePitchRad: number;
  bodyPitchRad: number;
  bodyRollRad: number;
  steerVisualRad: number;
  wheelSpinDeltaRad: number;
  gearChanged: boolean;
  telemetry: DriveTelemetry;
}

const GEAR_THRESHOLDS_RATIO = [0, 0.22, 0.37, 0.52, 0.67, 0.81, 0.92, 1.05];

export class ArcadeCarPhysics {
  public position = new THREE.Vector3();
  public headingRad = 0;

  private speedMs = 0; // forward speed (m/s), negative when reversing
  private lateralVel = 0; // drift lateral slip (m/s)
  private steerSmoothed = 0; // -1..1 (+1 = turn left / CCW, -1 = turn right / CW)
  private rpm = 1350;
  private gearIndex = 1; // 0 = R, 1..7 = forward gears
  private shiftCooldown = 0;
  private topSpeedKmh = 0;

  private bodyPitch = 0;
  private bodyRoll = 0;
  private slopePitch = 0;

  private spec: GarageCarSpec;
  private readonly track: CoastalTrack;

  constructor(track: CoastalTrack, spec: GarageCarSpec) {
    this.track = track;
    this.spec = spec;
    this.resetToStart();
  }

  public setCarSpec(spec: GarageCarSpec) {
    this.spec = spec;
  }

  public resetToStart() {
    const start = this.track.getStartPose();
    this.position.copy(start.position);
    this.headingRad = start.headingRad;
    this.speedMs = 0;
    this.lateralVel = 0;
    this.steerSmoothed = 0;
    this.rpm = 1350;
    this.gearIndex = 1;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.slopePitch = 0;
  }

  /** Resets cleanly onto the nearest point of the highway facing forward. */
  public resetToRoad() {
    const near = this.track.getNearestRoadInfo(this.position.x, this.position.z);
    this.position.copy(near.point);
    this.headingRad = Math.atan2(near.tangent.x, near.tangent.z);
    this.speedMs = 0;
    this.lateralVel = 0;
    this.steerSmoothed = 0;
    this.gearIndex = 1;
    this.rpm = 1350;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
  }

  public step(dt: number, input: DriveInput): PhysicsStepOutput {
    const clampedDt = Math.min(dt, 0.05);
    const maxSpeedMs = this.spec.topSpeedKmh / 3.6;
    const maxReverseMs = -68 / 3.6;

    const throttleVal = input.throttle ? 1 : 0;
    const brakeVal = input.brake ? 1 : 0;
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);

    // Smooth steering input (faster return to center, planted at 300+ km/h)
    const speedRatio = Math.min(Math.abs(this.speedMs) / maxSpeedMs, 1);
    const steerRate = steerInput !== 0 ? 5.5 : 8.5;
    this.steerSmoothed = THREE.MathUtils.lerp(
      this.steerSmoothed,
      steerInput,
      1 - Math.exp(-steerRate * clampedDt)
    );

    const prevGear = this.gearIndex;
    this.shiftCooldown = Math.max(0, this.shiftCooldown - clampedDt);

    // Longitudinal forces
    let accel = 0;
    let isBrakingForward = false;
    let isTcrActive = false;

    if (throttleVal > 0) {
      if (this.speedMs < -1.0) {
        // Braking from reverse
        accel = 28;
        isBrakingForward = true;
      } else {
        // Forza-style strong low-end launch + steady pull all the way to 350+ km/h
        const powerCurve = Math.max(0.24, 1.0 - Math.pow(speedRatio, 1.45) * 0.76);
        const shiftBoost = this.shiftCooldown > 0 ? 0.55 : 1.0;
        accel = this.spec.accelPower * powerCurve * shiftBoost;
        if (speedRatio < 0.25 && Math.abs(this.steerSmoothed) > 0.35) {
          isTcrActive = true;
        }
      }
    } else if (brakeVal > 0) {
      if (this.speedMs > 1.2) {
        accel = -34; // Carbon-ceramic supercar brakes
        isBrakingForward = true;
      } else {
        // Engage reverse
        accel = -10.5;
      }
    }

    // Handbrake slows slightly and kicks out tail for Forza-style coastal drifts
    if (input.handbrake && Math.abs(this.speedMs) > 4) {
      accel -= Math.sign(this.speedMs) * 14;
    }

    // Aerodynamic drag + rolling resistance
    const nearBefore = this.track.getNearestRoadInfo(this.position.x, this.position.z);
    const offRoadDrag = nearBefore.surface === 'sand' ? 2.4 : nearBefore.surface === 'shoulder' ? 0.55 : 0;
    const aeroDrag = 0.00145 * this.speedMs * Math.abs(this.speedMs);
    const rollingDrag = this.speedMs * (0.095 + offRoadDrag);

    this.speedMs += (accel - aeroDrag - rollingDrag) * clampedDt;

    // Gentle stop deadzone when coasting near 0
    if (throttleVal === 0 && brakeVal === 0 && Math.abs(this.speedMs) < 0.25) {
      this.speedMs = 0;
    }

    this.speedMs = THREE.MathUtils.clamp(this.speedMs, maxReverseMs, maxSpeedMs * 1.015);

    // Steering yaw rate — agile at city pace, rock-solid at 350 km/h
    const speedFactor = THREE.MathUtils.clamp(Math.abs(this.speedMs) / 14, 0, 1);
    const highSpeedStability = THREE.MathUtils.lerp(1.0, 0.36, Math.pow(speedRatio, 0.78));
    const driftBonus = input.handbrake ? 1.45 : 1.0;
    const directionSign = this.speedMs >= -0.1 ? 1 : -1;
    const yawRate =
      this.steerSmoothed * 2.15 * speedFactor * highSpeedStability * driftBonus * directionSign;

    this.headingRad += yawRate * clampedDt;

    // Lateral drift slip physics
    const targetLateral =
      input.handbrake && Math.abs(this.speedMs) > 12
        ? -this.steerSmoothed * Math.min(Math.abs(this.speedMs) * 0.42, 16)
        : Math.abs(this.steerSmoothed) > 0.65 && Math.abs(this.speedMs) > 42
        ? -this.steerSmoothed * (Math.abs(this.speedMs) - 38) * 0.14
        : 0;

    const lateralGrip = input.handbrake ? 3.2 : 8.8;
    this.lateralVel = THREE.MathUtils.lerp(
      this.lateralVel,
      targetLateral,
      1 - Math.exp(-lateralGrip * clampedDt)
    );

    // Integrate world XZ position
    const fwdX = Math.sin(this.headingRad);
    const fwdZ = Math.cos(this.headingRad);
    // Screen right is (-cos, +sin) when forward is (sin, cos)
    const rightX = -fwdZ;
    const rightZ = fwdX;

    this.position.x += (fwdX * this.speedMs + rightX * this.lateralVel) * clampedDt;
    this.position.z += (fwdZ * this.speedMs + rightZ * this.lateralVel) * clampedDt;

    // Snap elevation to road / shoulder / soft guardrail containment
    const near = this.track.getNearestRoadInfo(this.position.x, this.position.z);
    const maxOceanOffset = -(GUARDRAIL_OFFSET - 1.25); // ocean balustrade / bridge parapet on -right
    const maxInlandOffset =
      near.biome === 'ocean_bridge'
        ? GUARDRAIL_OFFSET - 1.25 // symmetrical concrete bridge parapet on +right
        : HALF_ROAD_WIDTH + SHOULDER_WIDTH - 0.9; // sandstone curb before inland cliff wall on +right

    let clampedOffset = near.lateralOffset;
    let hitBarrier = false;

    if (clampedOffset < maxOceanOffset) {
      clampedOffset = maxOceanOffset;
      hitBarrier = true;
    } else if (clampedOffset > maxInlandOffset) {
      clampedOffset = maxInlandOffset;
      hitBarrier = true;
    }

    if (hitBarrier) {
      this.position.x = near.point.x + near.right.x * clampedOffset;
      this.position.z = near.point.z + near.right.z * clampedOffset;
      // Gently redirect velocity along guardrail instead of sticking
      this.speedMs *= 0.94;
      this.lateralVel *= -0.25;
      const roadHeading = Math.atan2(near.tangent.x, near.tangent.z);
      const diff = Math.atan2(
        Math.sin(roadHeading - this.headingRad),
        Math.cos(roadHeading - this.headingRad)
      );
      this.headingRad += diff * 0.14;
    }

    // Smooth ground height + raised stone curb profile + road slope pitch
    const absClamped = Math.abs(clampedOffset);
    const curbRatio =
      absClamped > HALF_ROAD_WIDTH
        ? THREE.MathUtils.clamp((absClamped - HALF_ROAD_WIDTH) / SHOULDER_WIDTH, 0, 1)
        : 0;
    const curbLift = curbRatio * (clampedOffset > 0 ? 0.14 : 0.1);
    const targetY = near.point.y + curbLift;
    this.position.y = THREE.MathUtils.lerp(this.position.y, targetY, 1 - Math.exp(-22 * clampedDt));

    const forwardAlignment = fwdX * near.tangent.x + fwdZ * near.tangent.z;
    const targetSlopePitch = -Math.asin(THREE.MathUtils.clamp(near.tangent.y * forwardAlignment, -0.35, 0.35));
    this.slopePitch = THREE.MathUtils.lerp(this.slopePitch, targetSlopePitch, 1 - Math.exp(-10 * clampedDt));

    // Dynamic chassis pitch (squat on launch, dive on braking) & roll (lean in corners)
    const targetBodyPitch = THREE.MathUtils.clamp(-accel * 0.0021, -0.042, 0.048);
    const targetBodyRoll = THREE.MathUtils.clamp(
      -this.steerSmoothed * speedRatio * 0.068 - this.lateralVel * 0.004,
      -0.085,
      0.085
    );
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, targetBodyPitch, 1 - Math.exp(-9 * clampedDt));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, targetBodyRoll, 1 - Math.exp(-9 * clampedDt));

    // 7-speed automatic transmission & RPM calculation
    const speedKmh = Math.abs(this.speedMs) * 3.6;
    if (speedKmh > this.topSpeedKmh) {
      this.topSpeedKmh = speedKmh;
    }

    if (this.speedMs < -0.5) {
      this.gearIndex = 0; // Reverse
    } else if (speedKmh < 1.5 && throttleVal === 0) {
      this.gearIndex = 1;
    } else {
      let computedGear = 1;
      for (let g = 1; g <= 7; g++) {
        if (speedRatio >= GEAR_THRESHOLDS_RATIO[g - 1]) {
          computedGear = g;
        }
      }
      this.gearIndex = computedGear;
    }

    const gearChanged = this.gearIndex !== prevGear && this.gearIndex > 0 && prevGear > 0;
    if (gearChanged) {
      this.shiftCooldown = 0.14;
    }

    const idleRpm = 1250;
    const redlineRpm = Math.round(this.spec.maxRpm * 0.89);
    let targetRpm: number;

    if (this.gearIndex === 0) {
      targetRpm = idleRpm + Math.min(Math.abs(this.speedMs) / 18, 1) * (redlineRpm - idleRpm);
    } else {
      const low = GEAR_THRESHOLDS_RATIO[this.gearIndex - 1];
      const high = GEAR_THRESHOLDS_RATIO[this.gearIndex];
      const inGearRatio = THREE.MathUtils.clamp((speedRatio - low) / Math.max(high - low, 0.08), 0, 1);
      const revFloor = this.gearIndex === 1 ? idleRpm : this.spec.maxRpm * 0.46;
      targetRpm = revFloor + inGearRatio * (this.spec.maxRpm * 0.96 - revFloor);
      if (throttleVal > 0 && speedKmh < 3) {
        targetRpm = Math.max(targetRpm, this.spec.maxRpm * 0.42);
      }
    }

    const rpmSmooth = gearChanged ? 18 : 11;
    this.rpm = THREE.MathUtils.lerp(this.rpm, targetRpm, 1 - Math.exp(-rpmSmooth * clampedDt));

    const isDrifting = Math.abs(this.lateralVel) > 2.8 && speedKmh > 42;
    const isAbsActive = isBrakingForward && speedKmh > 40;
    const wheelRadius = 0.36;
    const wheelSpinDeltaRad = (this.speedMs * clampedDt) / wheelRadius;
    const steerVisualRad = this.steerSmoothed * 0.44 * THREE.MathUtils.lerp(1.0, 0.45, speedRatio);

    const gearLabel =
      this.gearIndex === 0 ? 'R' : speedKmh < 0.8 && throttleVal === 0 ? 'N' : String(this.gearIndex);

    return {
      position: this.position,
      headingRad: this.headingRad,
      slopePitchRad: this.slopePitch,
      bodyPitchRad: this.bodyPitch,
      bodyRollRad: this.bodyRoll,
      steerVisualRad,
      wheelSpinDeltaRad,
      gearChanged,
      telemetry: {
        speedKmh,
        rpm: this.rpm,
        maxRpm: this.spec.maxRpm,
        redlineRpm,
        gear: gearLabel,
        topSpeedKmh: this.topSpeedKmh,
        throttle: throttleVal,
        brake: isBrakingForward ? 1 : 0,
        steerAngle: this.steerSmoothed,
        isDrifting,
        isAbsActive,
        isTcrActive,
        carX: this.position.x,
        carZ: this.position.z,
        headingRad: this.headingRad,
        roadProgress: near.t,
        offRoad: near.surface !== 'asphalt',
        biome: near.biome,
      },
    };
  }
}
