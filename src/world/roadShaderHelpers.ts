import * as THREE from 'three';
import type { SceneryTheme } from '../store/useAppStore';
import {
  computeLinearRoadT,
  computeRoadSegmentZ,
  ROAD_SEGMENTS,
  ROAD_Z_FAR,
  ROAD_Z_NEAR,
  RoadSample,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  WorldRuntimeState,
} from './roadMath';

export const ROAD_PROFILE_COUNT = ROAD_SEGMENTS + 1;

export const ROAD_SEGMENT_Z = new Float32Array(ROAD_PROFILE_COUNT);
export const ROAD_SEGMENT_LINEAR_T = new Float32Array(ROAD_PROFILE_COUNT);

for (let i = 0; i < ROAD_PROFILE_COUNT; i++) {
  const z = computeRoadSegmentZ(i, ROAD_SEGMENTS, ROAD_Z_NEAR, ROAD_Z_FAR);
  ROAD_SEGMENT_Z[i] = z;
  ROAD_SEGMENT_LINEAR_T[i] = computeLinearRoadT(z, ROAD_Z_NEAR, ROAD_Z_FAR);
}

const _packSample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

/**
 * Create a preallocated array of ROAD_PROFILE_COUNT Vector4 uniforms for GPU vertex-shader
 * road bending & elevation. Each entry holds (centerX, centerY, slopeX, slopeY).
 */
export function createRoadProfileUniformArray(): THREE.Vector4[] {
  const arr: THREE.Vector4[] = new Array(ROAD_PROFILE_COUNT);
  for (let i = 0; i < ROAD_PROFILE_COUNT; i++) {
    arr[i] = new THREE.Vector4(0, 0, 0, 0);
  }
  return arr;
}

/**
 * Create a preallocated array of ROAD_PROFILE_COUNT float bank angles (radians, ±30° max)
 * for GPU vertex-shader hairpin banking.
 */
export function createRoadBankUniformArray(): Float32Array {
  return new Float32Array(ROAD_PROFILE_COUNT);
}

/**
 * Sample the active road spline + elevation profile into the preallocated GPU uniform array
 * with ZERO heap allocations per frame.
 */
export function packRoadProfileUniforms(
  rt: WorldRuntimeState,
  profileOut: THREE.Vector4[],
  segmentZ: Float32Array = ROAD_SEGMENT_Z
): void {
  const count = Math.min(profileOut.length, segmentZ.length);
  const dist = rt.distance;
  for (let i = 0; i < count; i++) {
    sampleRoadAtZ(
      dist,
      segmentZ[i],
      _packSample,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain
    );
    profileOut[i].set(_packSample.x, _packSample.y, _packSample.slopeX, _packSample.slopeY);
  }
}

/**
 * Sample the active road banking angle (radians, up to ±30° on tight hairpins) into the
 * preallocated GPU float uniform array with ZERO heap allocations per frame.
 */
export function packRoadBankUniforms(
  rt: WorldRuntimeState,
  bankOut: Float32Array,
  segmentZ: Float32Array = ROAD_SEGMENT_Z
): void {
  const count = Math.min(bankOut.length, segmentZ.length);
  const dist = rt.distance;
  for (let i = 0; i < count; i++) {
    bankOut[i] = sampleRoadBankAtZ(dist, segmentZ[i], rt);
  }
}

export const NEON_NIGHT_SKYBOX_PATH =
  '/assets/aistudio/neon-city-skyline-at-night-4096x2048_0ad98977.webp';
export const MORNING_CITY_SKYBOX_PATH =
  '/assets/aistudio/morning-city-skyline_0f16eefd.webp';

/** Six 1024x1024 OpenGL cubemap faces (+X, -X, +Y, -Y, +Z, -Z) for Neon Skyline. */
export const NEON_NIGHT_CUBEMAP_FACES: readonly [string, string, string, string, string, string] = [
  '/assets/aistudio/px_fd149186.webp',
  '/assets/aistudio/nx_a5f9f61a.webp',
  '/assets/aistudio/py_c5bc2247.webp',
  '/assets/aistudio/ny_4dff345b.webp',
  '/assets/aistudio/pz_5f9ba0c5.webp',
  '/assets/aistudio/nz_5a0a9f5a.webp',
];

export type NeonCityVariantId = 'classic' | 'night-skyline' | 'morning-city';

export interface NeonCityBuildingSeedSpec {
  side: -1 | 1;
  slotZ: number;
  h: number;
  w: number;
  d: number;
  heightScale: number;
  jitter: number;
}

export interface NeonCityBuildingLayout {
  count: number;
  laneStep: number;
  seeds: NeonCityBuildingSeedSpec[];
}

/**
 * Deterministic building density, gap spacing, and height distribution for Neon City variants:
 * - classic: 86 dense tall skyscrapers (6.8m spacing, 100% height)
 * - night-skyline (Neon Skyline): half as many buildings (44, 13.4m spacing), 50% at half height
 * - morning-city (Morning City): 25% as many buildings (22, 26.6m spacing), all 25%–50% height
 */
export function getNeonCityBuildingLayout(variant: NeonCityVariantId): NeonCityBuildingLayout {
  const count = variant === 'morning-city' ? 22 : variant === 'night-skyline' ? 44 : 86;
  const laneStep = variant === 'morning-city' ? 26.6 : variant === 'night-skyline' ? 18.5 : 6.8;

  const seeds: NeonCityBuildingSeedSpec[] = [];
  for (let i = 0; i < count; i++) {
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    const lane = Math.floor(i / 2);
    const baseH = 17 + ((i * 7.3) % 28);

    let heightScale = 1.0;
    if (variant === 'night-skyline') {
      // Exactly 50% of buildings are half as tall (interleaved across both sides for skyline rhythm)
      const isHalfTall = (Math.floor(i / 2) + (i % 2)) % 2 === 0;
      heightScale = isHalfTall ? 0.5 : 1.0;
    } else if (variant === 'morning-city') {
      // Every building is between 25% and 50% of classic height so pre-sunrise skyline dominates
      const frac = ((i * 7 + 3) % count) / Math.max(1, count - 1);
      heightScale = 0.25 + frac * 0.25;
    }

    const h = baseH * heightScale;
    const w = 4.2 + ((i * 2.1) % 3.8);
    const d = 4.6 + ((i * 3.7) % 4.4);
    const jitter = (i * 1.9) % 4.6;
    // Slight deterministic staggered Z offset on sparse worlds for natural urban gaps
    const zStagger = variant === 'classic' ? 0 : side === 1 ? laneStep * 0.35 : 0;

    seeds.push({
      side,
      slotZ: lane * laneStep + zStagger,
      h,
      w,
      d,
      heightScale,
      jitter,
    });
  }

  return { count, laneStep, seeds };
}

/**
 * Compute world-anchored road-perpendicular pose for a roadside building:
 * offsets the building center strictly perpendicular to the curved road tangent at constant
 * distance `latOffset` and aligns its facade flush to the sidewalk (`yaw = -atan(slopeX)`).
 * Eliminates both the 90° camera-space wall-flipping spin around corners (seen at yaw=0) and
 * lateral clearance sliding / sheared pivoting on sharp hairpins.
 */
export function computeFixedBuildingPose(
  roadX: number,
  roadSlopeX: number,
  side: -1 | 1,
  latOffset: number,
  _depth: number,
  baseZ = 0
): { x: number; z: number; yaw: number } {
  const safeSlope = Number.isFinite(roadSlopeX) ? roadSlopeX : 0;
  const alpha = Math.atan(safeSlope);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  return {
    x: roadX + side * latOffset * cosA,
    z: baseZ + side * latOffset * sinA,
    yaw: alpha === 0 ? 0 : -alpha,
  };
}

export interface UnifiedSkyThemeParams {
  shaderIndex: number;
  sunBaseElev: number;
  sunAngularRadius: number;
  haloColorHex: string;
  skyboxAssetPath: string | null;
  skyboxCubeFaces: readonly [string, string, string, string, string, string] | null;
  skyboxYawOffset: number;
  skyboxGain: number;
}

export function getUnifiedSkyThemeParams(theme: SceneryTheme): UnifiedSkyThemeParams {
  switch (theme) {
    case 'neon-city-night':
      return {
        shaderIndex: 4,
        sunBaseElev: 0.12,
        sunAngularRadius: 0.18,
        haloColorHex: '#56d8ff',
        skyboxAssetPath: NEON_NIGHT_SKYBOX_PATH,
        skyboxCubeFaces: NEON_NIGHT_CUBEMAP_FACES,
        // Face the +X dense glowing skyscraper skyline straight ahead down the boulevard at yaw=0
        skyboxYawOffset: Math.PI * 0.5,
        skyboxGain: 1.34,
      };
    case 'neon-city-morning':
      return {
        shaderIndex: 5,
        sunBaseElev: 0.08,
        sunAngularRadius: 0.2,
        haloColorHex: '#ffdf88',
        skyboxAssetPath: MORNING_CITY_SKYBOX_PATH,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.28,
      };
    case 'branch-a-countryside':
      return {
        shaderIndex: 6,
        sunBaseElev: 0.16,
        sunAngularRadius: 0.18,
        haloColorHex: '#fff3c4',
        skyboxAssetPath: null,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.0,
      };
    case 'causeway-embankment':
      return {
        shaderIndex: 3,
        sunBaseElev: 0.115,
        sunAngularRadius: 0.2,
        haloColorHex: '#ff925c',
        skyboxAssetPath: null,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.0,
      };
    case 'cloud-horizon':
      return {
        shaderIndex: 2,
        sunBaseElev: 0.125,
        sunAngularRadius: 0.235,
        haloColorHex: '#66e8ff',
        skyboxAssetPath: null,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.0,
      };
    case 'palm-grove':
      return {
        shaderIndex: 1,
        sunBaseElev: 0.115,
        sunAngularRadius: 0.145,
        haloColorHex: '#ff4ab2',
        skyboxAssetPath: null,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.0,
      };
    case 'neon-city':
    default:
      return {
        shaderIndex: 0,
        sunBaseElev: 0.13,
        sunAngularRadius: 0.21,
        haloColorHex: '#ff2a9d',
        skyboxAssetPath: null,
        skyboxCubeFaces: null,
        skyboxYawOffset: 0,
        skyboxGain: 1.0,
      };
  }
}
