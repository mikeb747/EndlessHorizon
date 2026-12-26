/**
 * Shared procedural spline math for the endless Temple-Run-style neon road.
 * Curves and workout-driven elevation grades are evaluated relative to the cyclist's
 * current worldDistance and workoutElapsedSec so the rider stays anchored at local
 * (0, 0, 0) while the road bends and climbs authentically toward the horizon (-Z).
 */

import {
  FreeRideTerrainProfile,
  sampleFreeRideElevation,
  sampleFreeRideGrade,
} from '../core/freeRide';
import { getPowerZone } from '../core/zones';
import { ParsedWorkout } from '../core/zwoParser';
import {
  CompiledGpsRoute,
  sampleCompiledRouteCurvature,
  sampleCompiledRouteElevation,
  sampleCompiledRouteGrade,
} from '../recording/gpsRoutes';
import { SceneryDisplayId } from '../recording/types';
import { CadenceMatcherState, createCadenceMatcherState } from './cadenceMatcher';
import { createWeatherRuntimeState, WeatherRuntimeState } from './weatherSystem';

export const ROAD_WIDTH = 7.4;
export const ROAD_HALF_WIDTH = ROAD_WIDTH / 2;

/** Extended draw-distance road horizon (trimmed right behind camera at +7.5m to skip unseen rear geometry). */
export const ROAD_Z_NEAR = 7.5;
export const ROAD_Z_FAR = -265;
export const ROAD_Z_SPAN = ROAD_Z_NEAR - ROAD_Z_FAR; // 272.5 m
/** Adaptive non-linear LOD segment count (denser near camera, coarser toward horizon for 60fps). */
export const ROAD_SEGMENTS = 56;
/** Pre-allocated forward curve LUT resolution for GPS Art & F1 in-game corners (zero per-frame GC). */
export const CURVE_LUT_SAMPLES = 96;
/** Max visual heading sweep toward horizon (~73.3 deg) so tight Fairmont-style hairpins bend sharply without folding. */
export const MAX_VISIBLE_HEADING_RAD = 1.28;
/** Maximum road banking roll angle on tight hairpins: exact 30 degrees (Math.PI / 6 rad). */
export const MAX_BANK_ANGLE_RAD = Math.PI / 6;

/** Camera depth-buffer precision planes (higher near improves 24-bit depth precision ~4.5x). */
export const WORLD_CAMERA_NEAR = 0.45;
export const WORLD_CAMERA_FAR = 480;
/** Full 360° Sky Dome radius (wraps completely overhead even on +20% climbs & ultrawide). */
export const SKY_DOME_RADIUS = 410;
/** Wide-screen Palm Grove cliff ridge width (covers ultrawide 21:9 / 32:9 edge-to-edge). */
export const PALM_GROVE_CLIFF_WIDTH = 660;

/** Neon City raised sidewalk & building setback dimensions (meters). */
export const NEON_CITY_CURB_GAP = 0.24;
/** Clear walkable promenade width in front of skyscraper facades (meters). */
export const NEON_CITY_SIDEWALK_WIDTH = 3.8;
/** Visual paved sidewalk width (2x walkway) extending cleanly under the building fronts. */
export const NEON_CITY_SIDEWALK_PAVED_WIDTH = 7.8;
/** Total solid sidewalk + under-building foundation apron width (eliminates all floor gaps). */
export const NEON_CITY_SIDEWALK_TOTAL_WIDTH = 24.0;
export const NEON_CITY_SIDEWALK_HEIGHT = 0.18;
export const NEON_CITY_BUILDING_SETBACK = 0.42;
export const NEON_CITY_BUILDING_MAX_JITTER = 4.6;
export const NEON_CITY_BUILDING_MAX_WIDTH = 8.0;
export const NEON_CITY_MIN_BUILDING_FRONT_X =
  ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + NEON_CITY_SIDEWALK_WIDTH + NEON_CITY_BUILDING_SETBACK;

/** Island Causeway (Lüttmoorsiel–Nordstrandischmoor inspired) raised embankment dimensions. */
export const CAUSEWAY_EMBANKMENT_DROP_M = 2.85;
export const CAUSEWAY_EMBANKMENT_TOE_X = ROAD_HALF_WIDTH + 6.4;

/** Cloud Horizon 2D billboard sprite count (2 triangles per sprite vs 36 for 3D dodecahedrons). */
export const CLOUD_HORIZON_SPRITE_COUNT = 32;

/**
 * Compute non-linear LOD Z coordinate for a road/sidewalk/grid strip segment.
 * Allocates denser geometry close to the cyclist (smooth curves & crests) and
 * progressively longer segments toward the far horizon to keep vertex work light at 60fps.
 */
export function computeRoadSegmentZ(
  segmentIndex: number,
  totalSegments = ROAD_SEGMENTS,
  zNear = ROAD_Z_NEAR,
  zFar = ROAD_Z_FAR
): number {
  if (totalSegments <= 0) return zNear;
  const u = Math.max(0, Math.min(1, segmentIndex / totalSegments));
  const warped = 0.38 * u + 0.62 * u * u;
  return zNear - warped * (zNear - zFar);
}

/**
 * Map a world Z coordinate linearly into [0, 1] along the road span so texture UVs remain
 * uniformly spaced in world meters even when using non-linear LOD vertex spacing.
 */
export function computeLinearRoadT(
  z: number,
  zNear = ROAD_Z_NEAR,
  zFar = ROAD_Z_FAR
): number {
  const span = zNear - zFar;
  if (span <= 0) return 0;
  return (zNear - z) / span;
}

/**
 * Compute lateral center offset for a Neon City building of width `buildingWidth`
 * so its street-facing facade is guaranteed to sit behind the full raised sidewalk.
 */
export function computeBuildingCenterOffset(
  buildingWidth: number,
  minFrontX = NEON_CITY_MIN_BUILDING_FRONT_X,
  extraJitter = 0
): number {
  return minFrontX + Math.max(0, buildingWidth) * 0.5 + Math.max(0, extraJitter);
}

export const PALM_GROVE_PALM_COUNT = 64;
export const PALM_GROVE_LANE_STEP_M = 7.8;
/** Average meters between consecutive palms in Palm Grove (3.9 m). */
export const PALM_GROVE_AVG_SPACING_M =
  ((PALM_GROVE_PALM_COUNT / 2) * PALM_GROVE_LANE_STEP_M) / PALM_GROVE_PALM_COUNT;
/** Cloud Horizon low-poly bushes are 16x less frequent than Palm Grove palms (~62.4 m). */
export const CLOUD_HORIZON_BUSH_SPACING_M = PALM_GROVE_AVG_SPACING_M * 16;

/**
 * Compute UV.y texture offset so horizontal grid lines on a ground/road plane where
 * uv.y=0 is near the camera (+Z) and uv.y=1 is far toward the horizon (-Z) scroll
 * DOWN the screen (toward the cyclist) at an exact 1:1 physical speed match.
 */
export function computeForwardScrollOffset(
  distanceM: number,
  repeatY: number,
  spanM: number
): number {
  if (spanM <= 0 || repeatY <= 0) return 0;
  const raw = (distanceM * (repeatY / spanM)) % 1;
  return raw < 0 ? raw + 1 : raw;
}

export interface SpeedStreakParams {
  visible: boolean;
  activeCount: number;
  streakLength: number;
  opacity: number;
  travelSpeed: number;
}

/**
 * Pure zone-reactive calculation for speed lines rushing toward the camera:
 * - Hidden completely in Zone 1 and Zone 2 (or on Low quality / stationary).
 * - Active in Zone 3+ and accelerates noticeably in higher zones (Z3 < Z4 < Z5 < Z6 < Z7).
 */
export function computeSpeedStreakParams(
  zoneNumber: number,
  speedMps: number,
  intensityNorm: number,
  quality: 'low' | 'medium' | 'high',
  maxStreaks = 84
): SpeedStreakParams {
  const speedFactor = Math.min(1.6, Math.max(0, speedMps) / 10);
  if (quality === 'low' || zoneNumber <= 2 || speedFactor < 0.04) {
    return {
      visible: false,
      activeCount: 0,
      streakLength: 0,
      opacity: 0,
      travelSpeed: 0,
    };
  }

  const clampedIntensity = Math.max(0, Math.min(1, intensityNorm));
  const zoneStep = Math.max(0, zoneNumber - 3); // 0 for Z3 .. 4 for Z7
  const zoneSpeedMul = 1.0 + zoneStep * 0.45 + zoneStep * zoneStep * 0.08;
  const intensityBoost = 0.45 + clampedIntensity * 1.25;
  const activeCount = Math.min(
    maxStreaks,
    Math.floor((quality === 'high' ? 28 : 16) + clampedIntensity * 56)
  );
  const streakLength = (1.6 + speedFactor * 3.8) * intensityBoost;
  const opacity = Math.min(0.78, 0.18 + speedFactor * 0.25 + clampedIntensity * 0.35);
  const travelSpeed = (Math.max(0, speedMps) * 2.4 + 4 * speedFactor) * zoneSpeedMul;

  return {
    visible: true,
    activeCount,
    streakLength,
    opacity,
    travelSpeed,
  };
}

/**
 * Reference forward speed (m/s) used to project workout timeline seconds into
 * ahead-of-bike road meters so upcoming climbs and the finish line appear cleanly
 * ~15–18 seconds ahead on the horizon.
 */
export const REF_ROAD_SPEED_MPS = 10.0;

/**
 * Map Coggan Power Zone (1..7) to exact in-game road gradient (rise / run):
 * - Zone 1: Flat (0%)
 * - Zone 2: Gentle incline (3%)
 * - Zone 3: Tempo incline (6%)
 * - Zone 4: Threshold climb (10%)
 * - Zone 5+: Steep mountain climb (22%, and +10% steeper = 32% on Neon City)
 */
export function isNeonCityTheme(sceneryTheme?: SceneryDisplayId): boolean {
  return (
    sceneryTheme === 'neon-city' ||
    sceneryTheme === 'neon-city-night' ||
    sceneryTheme === 'neon-city-morning'
  );
}

export function getZoneGradient(zoneNumber: number, sceneryTheme?: SceneryDisplayId): number {
  if (zoneNumber <= 1) return 0.0;
  if (zoneNumber === 2) return 0.03;
  if (zoneNumber === 3) return 0.06;
  if (zoneNumber === 4) return 0.1;
  return isNeonCityTheme(sceneryTheme) ? 0.32 : 0.22;
}

export interface WorkoutElevationProfile {
  workoutId: string;
  totalDuration: number;
  /** Smoothed road gradient (rise / run) at each integer second [0..totalDuration] */
  gradeAtSec: Float32Array;
  /** Cumulative elevation in meters at each integer second [0..totalDuration] */
  cumElevMeters: Float32Array;
}

/**
 * Precompute a continuous, smoothed 1 Hz elevation lookup table from a loaded workout's
 * timeline. Runs once per workout load (O(N) ~3300 floats) so every 60 fps road vertex
 * sample is O(1) with zero per-frame allocations.
 */
export function buildWorkoutElevationProfile(
  workout: ParsedWorkout,
  sceneryTheme?: SceneryDisplayId
): WorkoutElevationProfile {
  const totalSec = Math.max(1, Math.ceil(workout.totalDuration));
  const rawGrade = new Float32Array(totalSec + 1);
  const timeline = workout.timeline;

  let stepIdx = 0;
  for (let t = 0; t <= totalSec; t++) {
    while (stepIdx < timeline.length - 1 && t >= timeline[stepIdx].endTime) {
      stepIdx++;
    }
    const step = timeline[stepIdx];
    if (!step) {
      rawGrade[t] = 0;
      continue;
    }
    const stepElapsed = Math.max(0, Math.min(step.duration, t - step.startTime));
    const progress = step.duration > 0 ? stepElapsed / step.duration : 0;
    const powerFraction =
      step.powerLow === step.powerHigh
        ? step.powerLow
        : step.powerLow + (step.powerHigh - step.powerLow) * progress;
    const zone = getPowerZone(powerFraction);
    rawGrade[t] = getZoneGradient(zone.zone, sceneryTheme);
  }

  // Smooth gradient transitions over a gentle 3-second centered moving window so
  // abrupt Z1 (0%) <-> Z6 (20%) transitions form realistic vertical transition curves
  // while steady intervals still hold their exact target grade.
  const gradeAtSec = new Float32Array(totalSec + 1);
  for (let t = 0; t <= totalSec; t++) {
    const prev = rawGrade[Math.max(0, t - 1)];
    const curr = rawGrade[t];
    const next = rawGrade[Math.min(totalSec, t + 1)];
    gradeAtSec[t] = prev * 0.2 + curr * 0.6 + next * 0.2;
  }

  // Integrate elevation using trapezoidal rule at REF_ROAD_SPEED_MPS meters per second
  const cumElevMeters = new Float32Array(totalSec + 1);
  cumElevMeters[0] = 0;
  for (let t = 1; t <= totalSec; t++) {
    const avgGrade = 0.5 * (gradeAtSec[t - 1] + gradeAtSec[t]);
    cumElevMeters[t] = cumElevMeters[t - 1] + avgGrade * REF_ROAD_SPEED_MPS;
  }

  return {
    workoutId: workout.id,
    totalDuration: totalSec,
    gradeAtSec,
    cumElevMeters,
  };
}

/**
 * Sample smoothed road gradient (rise / run) at an arbitrary fractional workout time.
 */
export function sampleGradeAtTime(profile: WorkoutElevationProfile, timeSec: number): number {
  if (timeSec <= 0) return profile.gradeAtSec[0];
  if (timeSec >= profile.totalDuration) return 0; // Flat finish apron after workout end
  const i0 = Math.floor(timeSec);
  const i1 = Math.min(profile.totalDuration, i0 + 1);
  const frac = timeSec - i0;
  return profile.gradeAtSec[i0] + (profile.gradeAtSec[i1] - profile.gradeAtSec[i0]) * frac;
}

/**
 * Sample cumulative road elevation (meters) at an arbitrary fractional workout time.
 * Extrapolates smoothly before t=0 and continues flat after t=totalDuration.
 */
export function sampleElevationMeters(profile: WorkoutElevationProfile, timeSec: number): number {
  if (timeSec <= 0) {
    return timeSec * profile.gradeAtSec[0] * REF_ROAD_SPEED_MPS;
  }
  if (timeSec >= profile.totalDuration) {
    return profile.cumElevMeters[profile.totalDuration];
  }
  const i0 = Math.floor(timeSec);
  const i1 = Math.min(profile.totalDuration, i0 + 1);
  const frac = timeSec - i0;
  return profile.cumElevMeters[i0] + (profile.cumElevMeters[i1] - profile.cumElevMeters[i0]) * frac;
}

function rawCurveX(s: number): number {
  return Math.sin(s * 0.011) * 8.5 + Math.sin(s * 0.023 + 1.4) * 3.4;
}

function rawCurveDerivX(s: number): number {
  return Math.cos(s * 0.011) * 8.5 * 0.011 + Math.cos(s * 0.023 + 1.4) * 3.4 * 0.023;
}

function rawDemoElevationY(s: number): number {
  return Math.sin(s * 0.015 + 0.6) * 2.0 + Math.cos(s * 0.031) * 0.7;
}

function rawDemoElevationDerivY(s: number): number {
  return Math.cos(s * 0.015 + 0.6) * 2.0 * 0.015 - Math.sin(s * 0.031) * 0.7 * 0.031;
}

export interface RoadSample {
  x: number;
  y: number;
  slopeX: number;
  slopeY: number;
}

const _sampleOut: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

let _activeRoadCurveSource: WorldRuntimeState | null = null;

/**
 * Bind the active WorldRuntimeState curve LUT once per frame in SceneDriver so every
 * road strip, sidewalk, building, palm, embankment, and finish sign automatically follows
 * the exact same GPS Art corners with O(1) lookup and zero per-frame allocations.
 */
export function setActiveRoadCurveSource(rt: WorldRuntimeState | null): void {
  _activeRoadCurveSource = rt;
}

const _bankSmoothScratch = new Float32Array(CURVE_LUT_SAMPLES);
const _curveTargetX = new Float32Array(CURVE_LUT_SAMPLES);
const _curveTargetSlopeX = new Float32Array(CURVE_LUT_SAMPLES);

/**
 * Compute road cross-slope banking roll angle (radians) for a given corner curvature.
 * Positive curvature = RIGHT turn (+X ahead) -> NEGATIVE Z-roll so the LEFT (outer) edge rises
 * and the RIGHT (inner) edge dips, tilting the road normal INTO the turn (up to exact 30° = Math.PI/6).
 * Negative curvature = LEFT turn (-X ahead) -> POSITIVE Z-roll so the RIGHT (outer) edge rises.
 */
export function computeRoadBankAngle(curvature: number): number {
  if (!Number.isFinite(curvature)) return 0;
  const absK = Math.abs(curvature);
  if (absK < 1e-4) return 0;
  // C1-smooth Hermite smoothstep (zero slope at both 0° and 30°) prevents banking kinks & waviness
  const t = Math.min(1, absK / 0.072);
  const shaped = t * t * (3 - 2 * t);
  const mag = MAX_BANK_ANGLE_RAD * shaped;
  return curvature > 0 ? -mag : mag;
}

/**
 * Vertical lift applied to a banked road centerline so the LOW inner edge stays cleanly
 * at ground height (y = 0, never sinking below terrain) while the HIGH outer edge rises
 * up by 2 * ROAD_HALF_WIDTH * |sin(bank)|.
 */
export function computeRoadBankLift(bankRad: number): number {
  if (!Number.isFinite(bankRad)) return 0;
  return ROAD_HALF_WIDTH * Math.abs(Math.sin(bankRad));
}

/**
 * Exact vertical offset of the left (-1) or right (+1) road edge under banking:
 * - Low side = 0 (flush at ground height)
 * - High side = 2 * ROAD_HALF_WIDTH * |sin(bank)|
 */
export function computeBankedEdgeY(side: -1 | 1, bankRad: number): number {
  if (!Number.isFinite(bankRad)) return 0;
  const sb = Math.sin(bankRad);
  return side * ROAD_HALF_WIDTH * sb + ROAD_HALF_WIDTH * Math.abs(sb);
}

/**
 * Integrate bounded GPS Art / F1 route curvature into the pre-allocated road curve & banking LUTs
 * from local Z = 0 forward to ROAD_Z_FAR and backward to ROAD_Z_NEAR.
 * Tight 180° Fairmont-style hairpins carve sharply with up to 30° banking while remaining non-folding.
 * When `dt > 0`, applies distance-graded temporal smoothing to the far horizon curve so distant
 * background scenery glides steadily without left-right wobble through rapid chicanes.
 */
export function updateRoadCurveLut(rt: WorldRuntimeState, dt = 0): void {
  const route = rt.gpsRoute;
  if (!route) {
    rt.curveLutReady = false;
    rt.currentCurvature = 0;
    rt.curveLutBank.fill(0);
    rt.lastCurveRouteId = null;
    rt.lastCurveDist = rt.distance;
    return;
  }

  const n = rt.curveLutX.length;
  const maxIdx = n - 1;
  const dz = ROAD_Z_SPAN / maxIdx;
  const uZero = ROAD_Z_NEAR / ROAD_Z_SPAN;
  const idxZero = uZero * maxIdx;
  const iFwdStart = Math.ceil(idxZero);
  const iBackStart = Math.floor(idxZero);

  // Forward integration from z = 0 (x = 0, heading = 0) toward ROAD_Z_FAR (-265m)
  let theta = 0;
  let x = 0;
  let prevSlope = 0;
  let prevAhead = 0;

  for (let i = iFwdStart; i < n; i++) {
    const z = ROAD_Z_NEAR - i * dz;
    const ahead = -z; // >= 0
    const ds = ahead - prevAhead;
    const kSample = sampleCompiledRouteCurvature(route, rt.distance + ahead);
    if (ds > 0) {
      const k = sampleCompiledRouteCurvature(route, rt.distance + prevAhead + ds * 0.5);
      theta += k * ds;
      const clampedHeading =
        MAX_VISIBLE_HEADING_RAD * Math.tanh(theta / MAX_VISIBLE_HEADING_RAD);
      const slope = Math.tan(clampedHeading);
      x += 0.5 * (prevSlope + slope) * ds;
      prevSlope = slope;
      prevAhead = ahead;
    }
    _curveTargetX[i] = x;
    _curveTargetSlopeX[i] = prevSlope;
    rt.curveLutBank[i] = computeRoadBankAngle(kSample);
  }

  // Backward integration from z = 0 toward ROAD_Z_NEAR (+7.5m behind rider)
  theta = 0;
  x = 0;
  prevSlope = 0;
  let prevBehind = 0;

  for (let i = iBackStart; i >= 0; i--) {
    const z = ROAD_Z_NEAR - i * dz;
    const behind = Math.max(0, z);
    const ds = behind - prevBehind;
    const kSample = sampleCompiledRouteCurvature(route, rt.distance - behind);
    if (ds > 0) {
      const k = sampleCompiledRouteCurvature(route, rt.distance - prevBehind - ds * 0.5);
      theta -= k * ds;
      const clampedHeading =
        MAX_VISIBLE_HEADING_RAD * Math.tanh(theta / MAX_VISIBLE_HEADING_RAD);
      const slope = Math.tan(clampedHeading);
      x -= 0.5 * (prevSlope + slope) * ds;
      prevSlope = slope;
      prevBehind = behind;
    }
    _curveTargetX[i] = x;
    _curveTargetSlopeX[i] = prevSlope;
    rt.curveLutBank[i] = computeRoadBankAngle(kSample);
  }

  const canBlendTemporally =
    dt > 0 &&
    rt.curveLutReady &&
    rt.lastCurveRouteId === route.id &&
    Math.abs(rt.distance - rt.lastCurveDist) < 20;

  if (canBlendTemporally) {
    const safeDt = Math.min(0.1, dt);
    for (let i = 0; i < n; i++) {
      const z = ROAD_Z_NEAR - i * dz;
      const distRatio = Math.min(1, Math.abs(z) / 185);
      const smoothFar = distRatio * distRatio * (3 - 2 * distRatio);
      // Responsive near the rider (15/s), silky low-pass in the far background (2.6/s)
      const rate = 15.0 - smoothFar * 12.4;
      const alpha = 1 - Math.exp(-rate * safeDt);
      rt.curveLutX[i] += (_curveTargetX[i] - rt.curveLutX[i]) * alpha;
    }
    // Derive curveLutSlopeX directly from the smoothed curveLutX so tangent yaw
    // matches the rendered road & sidewalk geometry 1:1 with zero lag mismatch.
    for (let i = 0; i < n; i++) {
      const iPrev = Math.max(0, i - 1);
      const iNext = Math.min(n - 1, i + 1);
      const spanZ = (iNext - iPrev) * dz;
      rt.curveLutSlopeX[i] = spanZ > 1e-6 ? (rt.curveLutX[iNext] - rt.curveLutX[iPrev]) / spanZ : 0;
    }
  } else {
    rt.curveLutX.set(_curveTargetX);
    rt.curveLutSlopeX.set(_curveTargetSlopeX);
  }

  // 10-pass zero-allocation spatial Gaussian smooth on road bank angles (~19m transition envelope)
  // so banked corner entries, apexes, and exits form a glass-smooth ribbon with zero waviness.
  const bankLut = rt.curveLutBank;
  for (let pass = 0; pass < 10; pass++) {
    _bankSmoothScratch[0] = bankLut[0] * 0.75 + bankLut[1] * 0.25;
    for (let i = 1; i < n - 1; i++) {
      _bankSmoothScratch[i] =
        bankLut[i - 1] * 0.25 + bankLut[i] * 0.5 + bankLut[i + 1] * 0.25;
    }
    _bankSmoothScratch[n - 1] = bankLut[n - 2] * 0.25 + bankLut[n - 1] * 0.75;
    bankLut.set(_bankSmoothScratch);
  }

  // Smooth 3-point look-ahead average so cyclist lean & skybox turn rate anticipate corners smoothly
  const k0 = sampleCompiledRouteCurvature(route, rt.distance);
  const k6 = sampleCompiledRouteCurvature(route, rt.distance + 6);
  const k12 = sampleCompiledRouteCurvature(route, rt.distance + 12);
  rt.currentCurvature = k0 * 0.25 + k6 * 0.5 + k12 * 0.25;
  rt.lastCurveRouteId = route.id;
  rt.lastCurveDist = rt.distance;
  rt.curveLutReady = true;
}

/**
 * Smoothly integrate 360° world-anchored skybox yaw heading (radians) from instantaneous road curvature.
 * Compensates for the 2.05x in-game visual curvature boost on GPS/F1 routes (so skybox compass rotation
 * matches true 1:1 track heading) and low-pass filters turn rate to prevent left-right horizon wobble.
 */
export function stepSmoothWorldHeading(
  rt: WorldRuntimeState,
  activeCurvature: number,
  isGpsRoute: boolean,
  speedMps: number,
  dt: number
): number {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const safeK = Number.isFinite(activeCurvature) ? activeCurvature : 0;
  const safeSpeed = Math.max(0, Number.isFinite(speedMps) ? speedMps : 0);

  // GPS/F1 curvatureLut is boosted ~2.05x for dramatic corners; scale by 0.48 for true 1:1 compass yaw
  const targetTurnRate = isGpsRoute ? safeK * 0.48 : safeK * 0.22;
  const alpha = 1 - Math.exp(-2.6 * safeDt);
  rt.smoothedTurnRate += (targetTurnRate - rt.smoothedTurnRate) * alpha;
  rt.worldHeadingRad += rt.smoothedTurnRate * safeSpeed * safeDt;
  return rt.worldHeadingRad;
}

/**
 * Sample road banking roll angle (radians, ±Math.PI/6 = ±30° max) at local Z.
 * Works for both GPS/F1 routes (via curveLutBank) and the classic Ura-shima default spline.
 */
export function sampleRoadBankAtZ(
  worldDistance: number,
  localZ: number,
  curveSource?: WorldRuntimeState | null
): number {
  const activeCurve = curveSource !== undefined ? curveSource : _activeRoadCurveSource;
  if (activeCurve && activeCurve.curveLutReady) {
    const lutBank = activeCurve.curveLutBank;
    const maxIdx = lutBank.length - 1;
    const t = Math.max(0, Math.min(1, (ROAD_Z_NEAR - localZ) / ROAD_Z_SPAN));
    const f = t * maxIdx;
    const i0 = Math.floor(f);
    const i1 = Math.min(maxIdx, i0 + 1);
    const frac = f - i0;
    return lutBank[i0] + (lutBank[i1] - lutBank[i0]) * frac;
  }
  // Gentle subtle banking on the classic Ura-shima spline
  const s = worldDistance - localZ;
  const k = getRoadCurvatureAt(s) * 0.12;
  return computeRoadBankAngle(k);
}

/**
 * Evaluate road centerline offset (x, y) at a local Z coordinate (z <= 0 is ahead of cyclist)
 * given the rider's cumulative forward distance in meters and optional workout elevation profile.
 * Mutates and returns a reusable object (or target) to avoid per-frame GC allocations.
 */
export function sampleRoadAtZ(
  worldDistance: number,
  localZ: number,
  target: RoadSample = _sampleOut,
  elevationProfile: WorkoutElevationProfile | null = null,
  workoutElapsedSec = 0,
  freeRideTerrain: FreeRideTerrainProfile | null = null,
  curveSource?: WorldRuntimeState | null
): RoadSample {
  const aheadDist = -localZ; // positive ahead of bike
  const s = worldDistance + aheadDist;

  const activeCurve = curveSource !== undefined ? curveSource : _activeRoadCurveSource;
  if (activeCurve && activeCurve.curveLutReady) {
    const lutX = activeCurve.curveLutX;
    const lutSlope = activeCurve.curveLutSlopeX;
    const maxIdx = lutX.length - 1;
    const t = Math.max(0, Math.min(1, (ROAD_Z_NEAR - localZ) / ROAD_Z_SPAN));
    const f = t * maxIdx;
    const i0 = Math.floor(f);
    const i1 = Math.min(maxIdx, i0 + 1);
    const frac = f - i0;
    target.x = lutX[i0] + (lutX[i1] - lutX[i0]) * frac;
    target.slopeX = lutSlope[i0] + (lutSlope[i1] - lutSlope[i0]) * frac;
  } else {
    const baseX = rawCurveX(worldDistance);
    const baseDx = rawCurveDerivX(worldDistance);

    // Subtract tangent at bike position so local road leaves (0,0,0) heading straight -Z
    // and gently curves into the distance
    target.x = rawCurveX(s) - baseX - baseDx * aheadDist * 0.55;
    target.slopeX = rawCurveDerivX(s) - baseDx * 0.55;
  }

  const gpsRoute = activeCurve?.gpsRoute ?? null;
  if (gpsRoute && gpsRoute.hasElevation) {
    const baseElev = sampleCompiledRouteElevation(gpsRoute, worldDistance);
    target.y = sampleCompiledRouteElevation(gpsRoute, s) - baseElev;
    target.slopeY = sampleCompiledRouteGrade(gpsRoute, s);
  } else if (freeRideTerrain) {
    const baseElev = sampleFreeRideElevation(freeRideTerrain, worldDistance);
    target.y = sampleFreeRideElevation(freeRideTerrain, s) - baseElev;
    target.slopeY = sampleFreeRideGrade(freeRideTerrain, s);
  } else if (elevationProfile) {
    const tBike = workoutElapsedSec;
    const tSample = tBike + aheadDist / REF_ROAD_SPEED_MPS;
    const baseElev = sampleElevationMeters(elevationProfile, tBike);
    target.y = sampleElevationMeters(elevationProfile, tSample) - baseElev;
    target.slopeY = sampleGradeAtTime(elevationProfile, tSample);
  } else {
    const baseY = rawDemoElevationY(worldDistance);
    const baseDy = rawDemoElevationDerivY(worldDistance);
    target.y = rawDemoElevationY(s) - baseY - baseDy * aheadDist * 0.65;
    target.slopeY = rawDemoElevationDerivY(s) - baseDy * 0.65;
  }

  return target;
}

/**
 * Smooth banking curvature signal for the default non-GPS road spline.
 * Positive values indicate a right-hand turn (+X ahead), negative indicate left-hand (-X ahead).
 */
export function getRoadCurvatureAt(worldDistance: number): number {
  const d1 = rawCurveDerivX(worldDistance);
  const d2 = rawCurveDerivX(worldDistance + 12);
  return (d2 - d1) * 1.35;
}

/**
 * Compute bike Z-axis roll angle (radians) for leaning INTO corners.
 * In Three.js right-handed coordinates facing -Z (+X right, +Y up, +Z toward camera):
 * - Right turn (curvature > 0) requires NEGATIVE rotation.z so the top of the bike tilts RIGHT (+X).
 * - Left turn (curvature < 0) requires POSITIVE rotation.z so the top of the bike tilts LEFT (-X).
 */
export function computeCornerLeanAngle(
  curvature: number,
  isGpsRoute: boolean,
  speedMps: number
): number {
  if (speedMps <= 0.5 || !Number.isFinite(curvature)) return 0;
  const maxLean = isGpsRoute ? 0.28 : 0.22;
  const scaled = isGpsRoute ? curvature * 10.5 : curvature;
  const clamped = Math.max(-maxLean, Math.min(maxLean, scaled));
  return -clamped;
}

/**
 * Shared mutable world animation state driven by the 3D render loop so sub-components
 * stay synchronized at 60 fps without triggering React re-renders.
 */
export interface WorldRuntimeState {
  distance: number; // meters traveled
  speedMps: number; // smoothed forward speed (m/s)
  cadenceRad: number; // cumulative crank angle (radians)
  modelCadenceRpm: number; // exact 3D model pedalling RPM matched to sensor
  cadenceMatcher: CadenceMatcherState;
  wheelRad: number; // cumulative wheel angle (radians)
  pedalPulse: number; // 0..1 pulse peaking twice per crank revolution
  intervalBurst: number; // 0..1 shockwave progress on step start
  edgeFlash: number; // 0..1 extra emissive boost on step start
  intensityNorm: number; // 0..1 normalized zone intensity (higher in Z5+)
  zoneNumber: number; // active Coggan zone 1..7 (used to gate & accelerate speed lines)
  leanAngle: number; // rider relative body roll angle in radians
  currentBankAngle: number; // smoothed road deck banking angle at cyclist (radians, ±30° max)
  lastPulseCount: number;
  // Workout-driven or Free Ride undulating elevation & finish pass state
  elevationProfile: WorkoutElevationProfile | null;
  freeRideTerrain: FreeRideTerrainProfile | null;
  workoutElapsedSec: number; // smoothly interpolated workout clock for continuous hill travel
  lastStoreElapsed: number;
  subSecAccum: number;
  workoutDurationSec: number;
  currentGrade: number; // smoothed rise/run gradient (-0.14..0.32)
  pitchAngle: number; // atan(currentGrade) radians
  finishPassDist: number; // meters past the finish line during post-completion coast
  // GPS Art / F1 route corner & 30° banking LUT (pre-allocated once, updated per frame in SceneDriver)
  gpsRoute: CompiledGpsRoute | null;
  curveLutReady: boolean;
  curveLutX: Float32Array;
  curveLutSlopeX: Float32Array;
  curveLutBank: Float32Array;
  currentCurvature: number;
  lastCurveRouteId: string | null;
  lastCurveDist: number;
  // 360° world-anchored skybox yaw heading (radians), smoothed turn rate & terrain horizon elevation
  worldHeadingRad: number;
  smoothedTurnRate: number;
  horizonElevRad: number;
  // Dynamic in-game weather cycle runtime state (zero per-frame allocations)
  weather: WeatherRuntimeState;
  // Shared per-frame camera frustum planes (6 planes * 4 floats) & live culling telemetry
  frustumPlanes: Float32Array;
  frustumReady: boolean;
  cameraZ: number;
  drawnInstances: number;
  culledInstances: number;
  // Live telemetry populated from LiveTelemetryBuffer inside SceneDriver (zero React re-renders)
  livePower: number;
  livePower3s: number;
  liveCadence: number;
  liveSpeedKmh: number;
  liveFtpPct: number;
  liveHeartRate: number;
  liveHrConnected: boolean;
  liveTargetWatts: number;
  liveTss: number;
  liveZoneHex: string;
  // Active Workout Step Gate Z positions & reflection intensities for GPU road reflections
  stepGateZ: Float32Array;
  stepGateStrength: Float32Array;
  visibleStepGateCount: number;
  // Adaptive graphics governor scenery instance multiplier (1.0 normal, 0.5 degraded)
  sceneryScale: number;
  // User-adjustable neon world emission intensity multiplier (0.0..2.0, default 1.0)
  neonEmissionScale: number;
}

export function createWorldRuntime(): WorldRuntimeState {
  const cadenceMatcher = createCadenceMatcherState();
  return {
    distance: 0,
    speedMps: 0,
    cadenceRad: cadenceMatcher.crankRad,
    modelCadenceRpm: 0,
    cadenceMatcher,
    wheelRad: 0,
    pedalPulse: 0,
    intervalBurst: 0,
    edgeFlash: 0,
    intensityNorm: 0.25,
    zoneNumber: 2,
    leanAngle: 0,
    currentBankAngle: 0,
    lastPulseCount: 0,
    elevationProfile: null,
    freeRideTerrain: null,
    workoutElapsedSec: 0,
    lastStoreElapsed: 0,
    subSecAccum: 0,
    workoutDurationSec: 0,
    currentGrade: 0,
    pitchAngle: 0,
    finishPassDist: 0,
    gpsRoute: null,
    curveLutReady: false,
    curveLutX: new Float32Array(CURVE_LUT_SAMPLES),
    curveLutSlopeX: new Float32Array(CURVE_LUT_SAMPLES),
    curveLutBank: new Float32Array(CURVE_LUT_SAMPLES),
    currentCurvature: 0,
    lastCurveRouteId: null,
    lastCurveDist: 0,
    worldHeadingRad: 0,
    smoothedTurnRate: 0,
    horizonElevRad: -0.012,
    weather: createWeatherRuntimeState(),
    frustumPlanes: new Float32Array(24),
    frustumReady: false,
    cameraZ: 4.7,
    drawnInstances: 0,
    culledInstances: 0,
    livePower: 0,
    livePower3s: 0,
    liveCadence: 0,
    liveSpeedKmh: 0,
    liveFtpPct: 0,
    liveHeartRate: 0,
    liveHrConnected: false,
    liveTargetWatts: 170,
    liveTss: 0,
    liveZoneHex: '#00f0ff',
    stepGateZ: new Float32Array([-9999, -9999, -9999, -9999]),
    stepGateStrength: new Float32Array(4),
    visibleStepGateCount: 0,
    sceneryScale: 1.0,
    neonEmissionScale: 1.0,
  };
}
