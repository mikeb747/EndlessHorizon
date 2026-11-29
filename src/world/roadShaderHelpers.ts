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

export interface UnifiedSkyThemeParams {
  shaderIndex: number;
  sunBaseElev: number;
  sunAngularRadius: number;
  haloColorHex: string;
  skyboxAssetPath: string | null;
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
        skyboxGain: 1.24,
      };
    case 'neon-city-morning':
      return {
        shaderIndex: 5,
        sunBaseElev: 0.08,
        sunAngularRadius: 0.2,
        haloColorHex: '#ffdf88',
        skyboxAssetPath: MORNING_CITY_SKYBOX_PATH,
        skyboxGain: 1.28,
      };
    case 'causeway-embankment':
      return {
        shaderIndex: 3,
        sunBaseElev: 0.115,
        sunAngularRadius: 0.2,
        haloColorHex: '#ff925c',
        skyboxAssetPath: null,
        skyboxGain: 1.0,
      };
    case 'cloud-horizon':
      return {
        shaderIndex: 2,
        sunBaseElev: 0.125,
        sunAngularRadius: 0.235,
        haloColorHex: '#66e8ff',
        skyboxAssetPath: null,
        skyboxGain: 1.0,
      };
    case 'palm-grove':
      return {
        shaderIndex: 1,
        sunBaseElev: 0.115,
        sunAngularRadius: 0.145,
        haloColorHex: '#ff4ab2',
        skyboxAssetPath: null,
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
        skyboxGain: 1.0,
      };
  }
}
