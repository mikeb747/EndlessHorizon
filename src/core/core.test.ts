import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getPowerZone, getTargetWatts, getEffectiveFtp, powerToSpeedKmh, formatClock, ZoneNumber } from './zones';
import { parseZwoWorkout } from './zwoParser';
import { BUILT_IN_HIIT_ZWO, BUILT_IN_WORKOUTS } from './builtInWorkouts';
import {
  filterWorkoutsForLibrary,
  formatLastRiddenDate,
  formatLastRiddenLabel,
  getFolderBreadcrumbs,
  getFolderListing,
  getParentFolderPath,
  mergeLastRiddenFromSavedRides,
  parseWorkoutFilesMap,
  resolveInitialActiveWorkout,
} from './workoutLibrary';
import {
  clampFreeRideCenterWatts,
  computeFreeRideTargetWatts,
  computeGradeSimTargetWatts,
  createFreeRideTerrain,
  FREE_RIDE_MAX_GRADE,
  FREE_RIDE_MIN_GRADE,
  getZoneWattRange,
  sampleFreeRideGrade,
  stepFreeRideWatts,
} from './freeRide';
import {
  buildFtpRampTestWorkout,
  calculateRampTestFtp,
  FTP_RAMP_TEST_ID,
  isFtpRampTestWorkout,
} from './ftpRampTest';
import {
  compileBuilderDraftToWorkout,
  createBuilderBlock,
  createDefaultBuilderDraft,
  serializeBuilderDraftToZwo,
  workoutToBuilderDraft,
} from './workoutBuilder';
import { AUTO_PAUSE_DELAY_SEC, evaluateAutoPause } from './autoPause';
import {
  ErgSpiralAndRampController,
  extendWorkoutStep,
  PowerMatchController,
  scaleGradeByTrainerDifficulty,
} from './ergControl';
import {
  encodeFtmsSimulationParameters,
  encodeFtmsTargetResistance,
  FTMS_OP_SET_INDOOR_BIKE_SIM,
  FTMS_OP_SET_TARGET_RESISTANCE,
} from '../devices/bleHardening';
import { evaluateWorkoutAtTime, RollingPowerBuffer, calculateLiveTss } from './workoutEngine';
import { WorkoutWallClock } from './workoutClock';
import { clampFtp, WorkoutEngine, WorkerLike } from '../logic/WorkoutEngine';
import {
  buildWorkoutElevationProfile,
  CAUSEWAY_EMBANKMENT_DROP_M,
  CAUSEWAY_EMBANKMENT_TOE_X,
  CLOUD_HORIZON_BUSH_SPACING_M,
  CLOUD_HORIZON_SPRITE_COUNT,
  computeBankedEdgeY,
  computeBuildingCenterOffset,
  computeCornerLeanAngle,
  computeForwardScrollOffset,
  computeLinearRoadT,
  computeRoadBankAngle,
  computeRoadBankLift,
  computeRoadSegmentZ,
  computeSpeedStreakParams,
  createWorldRuntime,
  getZoneGradient,
  MAX_BANK_ANGLE_RAD,
  MAX_VISIBLE_HEADING_RAD,
  NEON_CITY_BUILDING_MAX_JITTER,
  NEON_CITY_BUILDING_MAX_WIDTH,
  NEON_CITY_CURB_GAP,
  NEON_CITY_MIN_BUILDING_FRONT_X,
  NEON_CITY_SIDEWALK_PAVED_WIDTH,
  NEON_CITY_SIDEWALK_TOTAL_WIDTH,
  NEON_CITY_SIDEWALK_WIDTH,
  PALM_GROVE_AVG_SPACING_M,
  PALM_GROVE_CLIFF_WIDTH,
  ROAD_HALF_WIDTH,
  ROAD_SEGMENTS,
  ROAD_Z_FAR,
  ROAD_Z_NEAR,
  ROAD_Z_SPAN,
  sampleGradeAtTime,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  SKY_DOME_RADIUS,
  stepSmoothWorldHeading,
  updateRoadCurveLut,
  WORLD_CAMERA_NEAR,
} from '../world/roadMath';
import {
  computeVisibleStepGates,
  createVisibleStepGateBuffer,
  extractWorkoutStepBoundaryTimes,
  MAX_VISIBLE_STEP_GATES,
} from '../world/stepGateMath';
import {
  computeDistanceFogRange,
  computeOverlayWeatherTargets,
  createWeatherRuntimeState,
  DEFAULT_WEATHER_OVERLAYS,
  formatActiveWeatherSummary,
  hasAnyWeatherOverlay,
  resolveWeatherPhaseAtTime,
  snapWeatherToMode,
  stepWeatherRuntime,
  WEATHER_CYCLE_SCHEDULE,
  WEATHER_MODE_OPTIONS,
  WEATHER_OVERLAY_CONTROLS,
  WeatherOverlays,
} from '../world/weatherSystem';
import {
  DEGRADATION_ORDER,
  detectRecommendedQuality,
  getEffectiveRenderConfig,
  GraphicsGovernor,
} from '../world/graphicsGovernor';
import {
  computeFixedBuildingPose,
  createRoadBankUniformArray,
  createRoadProfileUniformArray,
  getNeonCityBuildingLayout,
  getUnifiedSkyThemeParams,
  MORNING_CITY_SKYBOX_PATH,
  NEON_NIGHT_CUBEMAP_FACES,
  NEON_NIGHT_SKYBOX_PATH,
  packRoadBankUniforms,
  packRoadProfileUniforms,
  ROAD_PROFILE_COUNT,
  ROAD_SEGMENT_Z,
} from '../world/roadShaderHelpers';
import {
  computeCrossMonorailTrainX,
  computeLandmarkTowerPose,
  computeParallelMonorailTrainZ,
  MONORAIL_CROSS_VIADUCT_Y,
  MONORAIL_PARALLEL_Y,
  resolveBuildingArchitecture,
} from '../world/cityArchitecture';
import type {
  WorkoutEngineWorkerCommand,
  WorkoutEngineWorkerEvent,
} from '../workers/workoutEngine.worker';
import {
  CHECKPOINT_INTERVAL_MS,
  finalizeRecoveryToSavedRide,
  RideRecorder,
} from '../recording/rideRecorder';
import { assembleRecoveryFromChunks } from '../recording/rideStorage';
import {
  IncrementalTssTracker,
  LiveTelemetryBuffer,
  RideHistoryBuffer,
  TelemetryRingReadout,
} from '../recording/telemetryBuffer';
import { buildFitFileName, encodeRideToFit, verifyFitBinary } from '../recording/fitEncoder';
import {
  BIKE_LINE_ART_POINTS,
  buildActiveGpsRoute,
  compileGpsRoute,
  findNextRouteSummit,
  getGpsRouteCategory,
  getGpsRoutePresetsByCategory,
  getGpsRoutePreviewPoints,
  GPS_ROUTE_CATEGORIES,
  isValidGpsRoutePresetId,
  MAX_IN_GAME_CURVATURE,
  sampleCompiledRouteCurvature,
  sampleCompiledRouteElevation,
  sampleCompiledRouteGps,
  sampleCompiledRouteGrade,
  sampleCompiledRouteProgress,
  sampleRouteTraversal,
} from '../recording/gpsRoutes';
import { BUILT_IN_LINE_ART_ROUTES } from '../recording/gpsLineArtCatalog';
import { F1_TRACK_ROUTES } from '../recording/f1TracksCatalog';
import { REAL_WORLD_CLIMB_ROUTES } from '../recording/realWorldClimbs';
import { verifyStravaUploadAccess } from '../server/uploadAuth';
import { parseGpsTrackXml } from '../recording/gpsTrackParser';
import { traceLineDrawingRgba } from '../recording/lineArtTracer';
import {
  FIT_SPORT_CYCLING,
  FIT_SUB_SPORT_VIRTUAL_ACTIVITY,
  formatFitActivityName,
  getSceneryDisplayName,
} from '../recording/types';
import { URASHIMA_CENTER_LAT, URASHIMA_CENTER_LON, VIRTUAL_START_ALTITUDE_M } from '../recording/virtualGps';
import {
  createCrankRevState,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseFtmsIndoorBikeData,
  parseHeartRateMeasurement,
} from '../devices/bleParsers';
import {
  computeReconnectBackoffMs,
  loadSavedDevices,
  removeSavedDevice,
  runTrainerReconnectRecovery,
  saveSavedDevices,
  upsertSavedDevice,
} from '../devices/devicePersistence';
import {
  CoalescingErgQueue,
  CONTROL_NOT_PERMITTED_MESSAGE,
  FTMS_OP_REQUEST_CONTROL,
  FTMS_OP_RESPONSE_CODE,
  FTMS_RESULT_CONTROL_NOT_PERMITTED,
  FTMS_RESULT_SUCCESS,
  parseFtmsControlPointResponse,
  withBluetoothRetry,
  withBluetoothTimeout,
} from '../devices/bleHardening';
import {
  BleCharacteristicLike,
  BleDeviceLike,
  WebBluetoothCadenceDevice,
  WebBluetoothHeartRateDevice,
  WebBluetoothTrainerDevice,
} from '../devices/webBluetoothDevices';
import {
  createCadenceMatcherState,
  solveTwoBoneLegIK,
  stepCadenceMatcher,
} from '../world/cadenceMatcher';
import {
  AM_CHORD_PROGRESSION_8BAR,
  computeEffectiveMusicLayers,
  computeFourBarRampSeconds,
  createZoneHysteresisState,
  evaluateIntervalAnticipation,
  mapCogganToMusicZone,
  resolveMusicCandidateZone,
  stepZoneHysteresis,
  ZONE_BPM,
} from '../audio/musicEngineLogic';
import {
  CAMERA_FOV_MAX,
  CAMERA_FOV_MIN,
  computeAdaptiveCameraFraming,
  computeFogCullDistance,
  extractFrustumPlanes,
  isAabbInFrustum,
  isSphereInFrustum,
} from '../world/frustumCuller';
import {
  clampAudioVolume,
  computeEffectiveMasterGain,
  computeSynthwaveMixParams,
  DEFAULT_AUDIO_MASTER_VOLUME,
  getThemeRootOffset,
  midiToFreq,
} from '../audio/synthwaveMath';
import * as THREE from 'three';

test('Coggan power zones map accurately across all 7 zones', () => {
  assert.equal(getPowerZone(0.50).zone, 1);
  assert.equal(getPowerZone(0.68).zone, 2);
  assert.equal(getPowerZone(0.84).zone, 3);
  assert.equal(getPowerZone(0.95).zone, 4);
  assert.equal(getPowerZone(1.12).zone, 5);
  assert.equal(getPowerZone(1.26).zone, 6);
  assert.equal(getPowerZone(1.65).zone, 7);
});

test('target watts scales with FTP and intensity offset', () => {
  assert.equal(getEffectiveFtp(250, 0), 250);
  assert.equal(getEffectiveFtp(250, 4), 260);
  assert.equal(getTargetWatts(0.92, 250, 0), 230);
  assert.equal(getTargetWatts(1.26, 250, 0), 315);
  assert.equal(getTargetWatts(0.496, 250, 0), 124);
  assert.equal(getTargetWatts(1.0, 250, -2), 245);
  assert.equal(getTargetWatts(1.0, 250, 2), 255);
});

test('ZWO parser builds grouped tree and flattened execution timeline', () => {
  const workout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'test-hiit');
  assert.equal(workout.name, 'HIIT30/15 for Time Trial Power Profile');
  assert.equal(workout.author, 'octaperformance');
  assert.ok(workout.tags.includes('HIIT'));
  assert.ok(workout.tags.includes('Time Trial'));

  // 9 top-level tree nodes: Warmup, Primer, Recovery, Block 1, Rec 1, Block 2, Rec 2, Block 3, Cooldown
  assert.equal(workout.tree.length, 9);
  assert.equal(workout.tree[0].type, 'step');
  assert.equal(workout.tree[3].type, 'group');
  if (workout.tree[3].type === 'group') {
    assert.equal(workout.tree[3].repeat, 13);
    assert.equal(workout.tree[3].childrenTemplate.length, 2);
    assert.equal(workout.tree[3].childrenTemplate[0].duration, 30);
    assert.equal(workout.tree[3].childrenTemplate[1].duration, 15);
  }

  // Timeline: 1 + 1 + 1 + 26 + 1 + 26 + 1 + 26 + 1 = 84 flattened steps
  assert.equal(workout.timeline.length, 84);
  // Total duration: 600 + 120 + 180 + 3*(13*45) + 2*180 + 300 = 3315 s (55:15)
  assert.equal(workout.totalDuration, 3315);
  assert.ok(workout.estimatedTss > 40 && workout.estimatedTss < 120);
});

test('workout engine interpolates ramps and triggers 5-second countdown cues', () => {
  const workout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'test-hiit');

  // Halfway through 600s warmup (0.54 -> 0.82 => 0.68 = 170W @ 250W FTP)
  const midWarmup = evaluateWorkoutAtTime(workout.timeline, 300, 250, 0);
  assert.ok(midWarmup);
  assert.equal(midWarmup.stepIndex, 0);
  assert.equal(midWarmup.targetWatts, 170);
  assert.equal(midWarmup.zone.zone, 2);
  assert.equal(midWarmup.countdownSec, null);

  // 3 seconds before Warmup ends -> countdown cue = 3
  const countdownSnap = evaluateWorkoutAtTime(workout.timeline, 597, 250, 0);
  assert.ok(countdownSnap);
  assert.equal(countdownSnap.countdownSec, 3);

  // Into Threshold primer (step 1: 600..720 @ 0.92 -> 230W, Z4 Threshold)
  const primerSnap = evaluateWorkoutAtTime(workout.timeline, 610, 250, 0);
  assert.ok(primerSnap);
  assert.equal(primerSnap.stepIndex, 1);
  assert.equal(primerSnap.targetWatts, 230);
  assert.equal(primerSnap.zone.zone, 4);

  // First HIIT ON interval (starts at 900s, 1.26 FTP -> 315W, Z6 Anaerobic)
  const hiitSnap = evaluateWorkoutAtTime(workout.timeline, 905, 250, 0);
  assert.ok(hiitSnap);
  assert.equal(hiitSnap.step.repeatIndex, 1);
  assert.equal(hiitSnap.step.repeatTotal, 13);
  assert.equal(hiitSnap.targetWatts, 315);
  assert.equal(hiitSnap.zone.zone, 6);
});

test('3-second rolling power buffer averages only samples within 3000ms window', () => {
  const buf = new RollingPowerBuffer(3000);
  assert.equal(buf.push(200, 1000), 200);
  assert.equal(buf.push(260, 2000), 230);
  assert.equal(buf.push(290, 3000), 250);
  // Sample at 5000ms drops t=1000ms (cutoff 2000ms) -> avg(260, 290, 350) = 300
  assert.equal(buf.push(350, 5000), 300);
});

test('physics speed estimator and live TSS produce realistic cycling metrics', () => {
  assert.equal(powerToSpeedKmh(0), 0);
  const speed250 = powerToSpeedKmh(250);
  assert.ok(speed250 > 33 && speed250 < 41, `Expected ~37 km/h at 250W, got ${speed250}`);

  const steadyHour = new Array(3600).fill(250);
  assert.equal(calculateLiveTss(steadyHour, 250), 100);
  assert.equal(formatClock(3315), '55:15');
});

test('WorkoutEngine manages nested timeline, FTP/intensity targets, and worker protocol', () => {
  const workout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'test-engine');
  const sentCommands: WorkoutEngineWorkerCommand[] = [];
  const ergLog: Array<{ targetWatts: number; reason: string }> = [];
  const stateTicks: number[] = [];
  let completed = false;

  let workerMessageHandler: ((event: MessageEvent<WorkoutEngineWorkerEvent>) => void) | null = null;
  let terminated = false;

  const mockWorker: WorkerLike = {
    postMessage(cmd) {
      sentCommands.push(cmd);
    },
    terminate() {
      terminated = true;
    },
    set onmessage(fn: ((event: MessageEvent<WorkoutEngineWorkerEvent>) => void) | null) {
      workerMessageHandler = fn;
    },
    get onmessage() {
      return workerMessageHandler;
    },
  };

  const engine = new WorkoutEngine(workout, {
    ftp: 250,
    intensityOffsetPct: 0,
    useWorker: true,
    workerFactory: () => mockWorker,
    callbacks: {
      onStateUpdate: (ev) => stateTicks.push(ev.elapsedSec),
      onErgCommand: (ev) => ergLog.push({ targetWatts: ev.targetWatts, reason: ev.reason }),
      onComplete: () => {
        completed = true;
      },
    },
  });

  // Nested tree navigation: jump straight to HIIT Block 1 repeat group
  const hiitGroup = engine.getNestedTree()[3];
  assert.equal(hiitGroup.type, 'group');
  const hiitSnap = engine.jumpToNode(hiitGroup.id);
  assert.ok(hiitSnap);
  assert.equal(engine.getTargetPower(), 315);
  const repeatCtx = engine.getActiveRepeatContext();
  assert.ok(repeatCtx);
  assert.equal(repeatCtx.currentRep, 1);
  assert.equal(repeatCtx.totalReps, 13);

  // Changing FTP to 315W and +2% intensity recomputes target power accurately
  assert.equal(clampFtp(315), 315);
  assert.equal(clampFtp(40), 80);
  assert.equal(clampFtp(900), 600);
  engine.setFtp(315);
  engine.adjustIntensity(2);
  assert.equal(engine.getEffectiveFtp(), 321);
  // effectiveFtp = round(315 * 1.02) = 321; round(1.26 * 321) = 404 W
  assert.equal(engine.getTargetPower(), 404);

  // Start dispatches LOAD_WORKOUT + START to worker and immediate ERG command
  engine.start();
  assert.ok(sentCommands.some((c) => c.type === 'LOAD_WORKOUT'));
  assert.ok(sentCommands.some((c) => c.type === 'START'));
  assert.equal(ergLog[ergLog.length - 1]?.reason, 'start');
  assert.equal(ergLog[ergLog.length - 1]?.targetWatts, 404);

  // Simulate worker emitting an ERG keep-alive heartbeat & state update
  const dispatchWorkerEvent = (data: WorkoutEngineWorkerEvent) => {
    assert.ok(mockWorker.onmessage, 'Expected WorkoutEngine to register onmessage handler');
    mockWorker.onmessage({ data } as MessageEvent<WorkoutEngineWorkerEvent>);
  };

  dispatchWorkerEvent({
    type: 'ERG_KEEPALIVE',
    targetWatts: 404,
    elapsedSec: 905,
    nowMs: Date.now(),
  });
  assert.equal(ergLog[ergLog.length - 1]?.reason, 'keep-alive');

  const updatedSnap = evaluateWorkoutAtTime(workout.timeline, 905, 315, 2);
  dispatchWorkerEvent({
    type: 'STATE_UPDATE',
    elapsedSec: 905,
    dtSec: 1,
    runState: 'running',
    snapshot: updatedSnap,
    stepChanged: false,
    shouldSendErg: false,
    nowMs: Date.now(),
  });
  assert.equal(engine.getElapsedSec(), 905);
  assert.deepEqual(stateTicks, [905]);

  // Simulate worker completion event
  dispatchWorkerEvent({
    type: 'COMPLETED',
    elapsedSec: workout.totalDuration,
    snapshot: evaluateWorkoutAtTime(workout.timeline, workout.totalDuration, 315, 2),
    nowMs: Date.now(),
  });
  assert.equal(completed, true);
  assert.equal(engine.getRunState(), 'completed');

  engine.dispose();
  assert.equal(terminated, true);
});

test('zone gradients are steeper overall and +10% steeper for Zone 5+ on Neon City', () => {
  assert.equal(getZoneGradient(1), 0.0);
  assert.equal(getZoneGradient(2), 0.03);
  assert.equal(getZoneGradient(3), 0.06);
  assert.equal(getZoneGradient(4), 0.1);
  assert.equal(getZoneGradient(5, 'palm-grove'), 0.22);
  assert.equal(getZoneGradient(6, 'cloud-horizon'), 0.22);
  assert.equal(getZoneGradient(7, 'causeway-embankment'), 0.22);

  // Neon City Zone 5+ is exactly +10% steeper (32% vs 22%)
  assert.ok(Math.abs(getZoneGradient(5, 'neon-city') - getZoneGradient(5, 'palm-grove') - 0.1) < 1e-9);
  assert.equal(getZoneGradient(5, 'neon-city'), 0.32);
  assert.equal(getZoneGradient(6, 'neon-city'), 0.32);
  assert.equal(getZoneGradient(7, 'neon-city'), 0.32);

  const workout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'test-elev');
  const profile = buildWorkoutElevationProfile(workout, 'palm-grove');
  const neonProfile = buildWorkoutElevationProfile(workout, 'neon-city');

  // Start of Warmup (t=5s, Z1 Active Recovery) -> completely flat (0%)
  assert.equal(sampleGradeAtTime(profile, 5), 0);
  // Mid Warmup (t=300s, 68% FTP = Z2 Endurance) -> 3%
  assert.ok(Math.abs(sampleGradeAtTime(profile, 300) - 0.03) < 1e-5);
  // Threshold Primer (t=660s, 92% FTP = Z4 Threshold) -> 10%
  assert.ok(Math.abs(sampleGradeAtTime(profile, 660) - 0.1) < 1e-5);
  // HIIT Block 1 Work (t=915s, 126% FTP = Z6 Anaerobic) -> 22% (other worlds) vs 32% (Neon City)
  assert.ok(Math.abs(sampleGradeAtTime(profile, 915) - 0.22) < 1e-5);
  assert.ok(Math.abs(sampleGradeAtTime(neonProfile, 915) - 0.32) < 1e-5);

  // Verify 50m ahead during steady 22% climb rises ~11m, and 32% Neon City climb rises ~16m
  const flatSample = sampleRoadAtZ(0, -50, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, profile, 5);
  assert.ok(Math.abs(flatSample.y) < 0.01, `Expected flat road at Z1, got y=${flatSample.y}`);

  const climbSample = sampleRoadAtZ(0, -50, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, profile, 910);
  assert.ok(
    climbSample.y > 10.5 && climbSample.y < 11.5,
    `Expected ~11m vertical rise over 50m on 22% climb, got y=${climbSample.y}`
  );
  const neonClimbSample = sampleRoadAtZ(0, -50, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, neonProfile, 910);
  assert.ok(
    neonClimbSample.y > 15.2 && neonClimbSample.y < 16.8,
    `Expected ~16m vertical rise over 50m on 32% Neon City climb, got y=${neonClimbSample.y}`
  );
});

test('RideRecorder tracks HR/Power/Cadence/Speed/Distance/Altitude and auto-splits Laps on step changes', () => {
  const recorder = new RideRecorder();
  const startMs = Date.UTC(2026, 4, 10, 8, 30, 0);
  recorder.beginSession('hiit-1', 'HIIT30/15 Test', 250, startMs, 0, 'Warmup');

  // 5 seconds in step 0 (flat 0% grade, 150W, 36 km/h = 10 m/s)
  for (let i = 1; i <= 5; i++) {
    recorder.recordSample({
      timestampMs: startMs + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 150,
      heartRate: 128 + i,
      cadence: 86,
      speedKmh: 36,
      gradePct: 0,
      stepIndex: 0,
      stepLabel: 'Warmup',
    });
  }

  // 5 seconds in step 1 (Z4 8% grade, 240W, 36 km/h = 10 m/s -> +0.8 m/s altitude = +4 m climb)
  for (let i = 6; i <= 10; i++) {
    recorder.recordSample({
      timestampMs: startMs + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 240,
      heartRate: 155,
      cadence: 92,
      speedKmh: 36,
      gradePct: 8,
      stepIndex: 1,
      stepLabel: 'Threshold Primer',
    });
  }

  // 5 seconds in step 2 (Z6 20% grade, 320W, 36 km/h = 10 m/s -> +2.0 m/s altitude = +10 m climb)
  for (let i = 11; i <= 15; i++) {
    recorder.recordSample({
      timestampMs: startMs + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 320,
      heartRate: 172,
      cadence: 96,
      speedKmh: 36,
      gradePct: 20,
      stepIndex: 2,
      stepLabel: 'HIIT Block 1 - Work',
    });
  }

  const ride = recorder.finalize(startMs + 15000);
  assert.ok(ride);
  assert.equal(ride.startTimeMs, startMs);
  assert.equal(ride.sport, FIT_SPORT_CYCLING);
  assert.equal(ride.subSport, FIT_SUB_SPORT_VIRTUAL_ACTIVITY);
  assert.equal(ride.records.length, 15);
  assert.equal(ride.laps.length, 3);
  assert.equal(ride.laps[0].stepLabel, 'Warmup');
  assert.equal(ride.laps[0].avgPower, 150);
  assert.equal(ride.laps[1].stepLabel, 'Threshold Primer');
  assert.equal(ride.laps[1].avgPower, 240);
  assert.equal(ride.laps[2].stepLabel, 'HIIT Block 1 - Work');
  assert.equal(ride.laps[2].avgPower, 320);
  assert.equal(ride.totalDistanceM, 150);
  assert.equal(ride.totalAscentM, 14);
  assert.equal(ride.maxPower, 320);
  assert.equal(ride.maxHeartRate, 172);
  assert.equal(ride.uploadedToStrava, false);

  // Encode to Garmin FIT binary and verify header, CRCs, enums, Ura-shima GPS, and virtual altitude
  const fitBytes = encodeRideToFit(ride);
  const summary = verifyFitBinary(fitBytes);
  assert.equal(summary.validHeaderSignature, true);
  assert.equal(summary.headerCrcValid, true);
  assert.equal(summary.fileCrcValid, true);
  assert.equal(summary.dataSizeMatches, true);
  assert.equal(summary.messageCountsByGlobalNum[20], 15, 'Expected 15 FIT record messages');
  assert.equal(summary.messageCountsByGlobalNum[19], 3, 'Expected 3 FIT lap messages');
  assert.equal(summary.messageCountsByGlobalNum[18], 1, 'Expected 1 FIT session message');
  assert.equal(summary.sessionSport, 2, 'Expected sport = 2 (cycling)');
  assert.equal(summary.sessionSubSport, 58, 'Expected sub_sport = 58 (virtual_activity)');
  assert.deepEqual(summary.lapSports, [2, 2, 2]);
  assert.deepEqual(summary.lapSubSports, [58, 58, 58]);

  assert.ok(summary.firstRecordLatDeg !== null && Math.abs(summary.firstRecordLatDeg - URASHIMA_CENTER_LAT) < 0.02);
  assert.ok(summary.firstRecordLonDeg !== null && Math.abs(summary.firstRecordLonDeg - URASHIMA_CENTER_LON) < 0.02);
  assert.ok(
    summary.firstRecordAltitudeM !== null &&
      Math.abs(summary.firstRecordAltitudeM - VIRTUAL_START_ALTITUDE_M) < 0.3
  );
  assert.ok(
    summary.lastRecordAltitudeM !== null &&
      Math.abs(summary.lastRecordAltitudeM - (VIRTUAL_START_ALTITUDE_M + 14)) < 0.3
  );

  const fileName = buildFitFileName(ride);
  assert.ok(fileName.startsWith('EndlessHorizon_HIIT30-15-Test_'));
  assert.ok(fileName.endsWith('.fit'));
});

test('default library contains HIIT30/15 plus Progressions, pyramids, and SS with efforts', () => {
  assert.equal(BUILT_IN_WORKOUTS.length, 4);
  const names = BUILT_IN_WORKOUTS.map((w) => w.name);
  assert.ok(names.includes('HIIT30/15 for Time Trial Power Profile'));
  assert.ok(names.includes('Progressions'));
  assert.ok(names.includes('pyramids'));
  assert.ok(names.includes('SS with efforts'));

  const progressions = BUILT_IN_WORKOUTS.find((w) => w.name === 'Progressions')!;
  assert.equal(progressions.timeline.length, 19);
  assert.equal(progressions.totalDuration, 3600);

  const pyramids = BUILT_IN_WORKOUTS.find((w) => w.name === 'pyramids')!;
  assert.ok(pyramids.timeline.length > 25);
  assert.ok(pyramids.totalDuration > 3000);

  const ssWithEfforts = BUILT_IN_WORKOUTS.find((w) => w.name === 'SS with efforts')!;
  assert.ok(ssWithEfforts.timeline.length >= 20);
  assert.ok(ssWithEfforts.totalDuration > 3000);
});

test('Free Ride undulating terrain stays strictly <= 15% gradient across seeds and distances', () => {
  const seeds = [1, 42, 1984, 99999, 1234567];
  for (const seed of seeds) {
    const terrain = createFreeRideTerrain(seed);
    let minObserved = Infinity;
    let maxObserved = -Infinity;

    for (let dist = 0; dist <= 25000; dist += 17) {
      const grade = sampleFreeRideGrade(terrain, dist);
      assert.ok(
        grade <= FREE_RIDE_MAX_GRADE + 1e-9,
        `Seed ${seed} at ${dist}m exceeded 15% grade: ${(grade * 100).toFixed(2)}%`
      );
      assert.ok(
        grade >= FREE_RIDE_MIN_GRADE - 1e-9,
        `Seed ${seed} at ${dist}m dropped below min grade: ${(grade * 100).toFixed(2)}%`
      );
      if (grade < minObserved) minObserved = grade;
      if (grade > maxObserved) maxObserved = grade;
    }

    // Must undulate meaningfully (both climbs and descents)
    assert.ok(maxObserved > 0.05, `Expected climbs > 5% for seed ${seed}, got ${maxObserved}`);
    assert.ok(minObserved < -0.04, `Expected descents < -4% for seed ${seed}, got ${minObserved}`);

    // Confirm roadMath integration uses the Free Ride terrain smoothly
    const sample = sampleRoadAtZ(500, -40, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, null, 0, terrain);
    assert.ok(Number.isFinite(sample.y));
    assert.ok(Math.abs(sample.slopeY) <= FREE_RIDE_MAX_GRADE + 1e-6);
  }
});

test('Free Ride ERG target stays strictly within selected zone range and supports ±5W mid-range shifts', () => {
  const zones: ZoneNumber[] = [1, 2, 3, 4, 5, 6, 7];
  const ftp = 250;
  const grades = [-0.14, -0.08, 0, 0.06, 0.12, 0.15];
  const offsets = [-200, -15, -5, 0, 5, 15, 200];

  for (const z of zones) {
    const range = getZoneWattRange(z, ftp);
    assert.ok(range.minWatts < range.maxWatts);
    assert.ok(range.midWatts >= range.minWatts && range.midWatts <= range.maxWatts);

    // +5W and -5W shift the mid-range center cleanly by 5W
    const up5 = clampFreeRideCenterWatts(z, ftp, 5);
    const down5 = clampFreeRideCenterWatts(z, ftp, -5);
    assert.equal(up5.centerWatts, Math.min(range.maxWatts, range.midWatts + 5));
    assert.equal(down5.centerWatts, Math.max(range.minWatts, range.midWatts - 5));

    for (const offset of offsets) {
      const clamped = clampFreeRideCenterWatts(z, ftp, offset);
      assert.ok(clamped.centerWatts >= range.minWatts && clamped.centerWatts <= range.maxWatts);

      for (const grade of grades) {
        const target = computeFreeRideTargetWatts(z, ftp, offset, grade);
        assert.ok(
          target >= range.minWatts && target <= range.maxWatts,
          `Zone ${z} target ${target}W escaped [${range.minWatts}, ${range.maxWatts}] at offset=${offset}, grade=${grade}`
        );
      }
    }
  }

  // Pressing +5W while already at top of Z4 jumps to bottom of Z5
  const z4Range = getZoneWattRange(4, ftp);
  const z5Range = getZoneWattRange(5, ftp);
  const z4TopOffset = z4Range.maxWatts - z4Range.midWatts;
  const jumped = stepFreeRideWatts(4, ftp, z4TopOffset, 5);
  assert.equal(jumped.zone, 5);
  assert.equal(jumped.centerWatts, z5Range.minWatts);

  // Pressing +5W while already at top of Z7 stays clamped at Z7 max
  const z7Range = getZoneWattRange(7, ftp);
  const z7TopOffset = z7Range.maxWatts - z7Range.midWatts;
  const stayed = stepFreeRideWatts(7, ftp, z7TopOffset, 5);
  assert.equal(stayed.zone, 7);
  assert.equal(stayed.centerWatts, z7Range.maxWatts);
});

test('Auto-Pause triggers after 5 consecutive seconds of 0W/0rpm, resets on pedalling, and respects toggle', () => {
  assert.equal(AUTO_PAUSE_DELAY_SEC, 5);

  // Disabled setting never triggers auto-pause
  const disabled = evaluateAutoPause({
    enabled: false,
    isRunning: true,
    isAutoPaused: false,
    instantPower: 0,
    cadence: 0,
    dtSec: 10,
    zeroPedalSec: 4,
  });
  assert.equal(disabled.shouldAutoPause, false);
  assert.equal(disabled.zeroPedalSec, 0);

  // Accumulate 4 seconds at 0W / 0rpm -> not paused yet
  let zeroSec = 0;
  for (let i = 0; i < 4; i++) {
    const res = evaluateAutoPause({
      enabled: true,
      isRunning: true,
      isAutoPaused: false,
      instantPower: 0,
      cadence: 0,
      dtSec: 1,
      zeroPedalSec: zeroSec,
    });
    assert.equal(res.shouldAutoPause, false);
    zeroSec = res.zeroPedalSec;
  }
  assert.equal(zeroSec, 4);

  // Resuming pedalling before 5s resets timer
  const pedalled = evaluateAutoPause({
    enabled: true,
    isRunning: true,
    isAutoPaused: false,
    instantPower: 140,
    cadence: 85,
    dtSec: 1,
    zeroPedalSec: zeroSec,
  });
  assert.equal(pedalled.shouldAutoPause, false);
  assert.equal(pedalled.zeroPedalSec, 0);

  // Reaching 5s triggers auto-pause
  const triggered = evaluateAutoPause({
    enabled: true,
    isRunning: true,
    isAutoPaused: false,
    instantPower: 0,
    cadence: 0,
    dtSec: 1,
    zeroPedalSec: 4,
  });
  assert.equal(triggered.shouldAutoPause, true);
  assert.equal(triggered.zeroPedalSec, 5);

  // Pedalling again while auto-paused triggers auto-resume
  const resumed = evaluateAutoPause({
    enabled: true,
    isRunning: false,
    isAutoPaused: true,
    instantPower: 120,
    cadence: 75,
    dtSec: 0.25,
    zeroPedalSec: 5,
  });
  assert.equal(resumed.shouldAutoResume, true);
  assert.equal(resumed.zeroPedalSec, 0);
});

test('ground grid UV scroll offset advances positively so lines move down the screen toward rider', () => {
  const repeatY = 42;
  const spanM = 240;
  const off0 = computeForwardScrollOffset(0, repeatY, spanM);
  const off1 = computeForwardScrollOffset(1.0, repeatY, spanM);
  const off2 = computeForwardScrollOffset(2.5, repeatY, spanM);
  assert.equal(off0, 0);
  assert.ok(off1 > off0 && off1 < 1, `Expected positive forward offset, got ${off1}`);
  assert.ok(off2 > off1 && off2 < 1, `Expected monotonic increase within tile, got ${off2}`);

  // Advancing by 1 full tile wraps cleanly back near 0
  const tileMeters = spanM / repeatY;
  const wrapped = computeForwardScrollOffset(tileMeters, repeatY, spanM);
  assert.ok(wrapped < 1e-9 || Math.abs(wrapped - 1) < 1e-9);
});

test('speed streaks are hidden in Zone 1 & Zone 2 and accelerate across Zone 3+', () => {
  const z1 = computeSpeedStreakParams(1, 10, 0.1, 'high');
  const z2 = computeSpeedStreakParams(2, 10, 0.25, 'high');
  assert.equal(z1.visible, false);
  assert.equal(z1.activeCount, 0);
  assert.equal(z2.visible, false);
  assert.equal(z2.activeCount, 0);

  const z3 = computeSpeedStreakParams(3, 10, 0.36, 'high');
  const z4 = computeSpeedStreakParams(4, 10, 0.54, 'high');
  const z5 = computeSpeedStreakParams(5, 10, 0.72, 'high');
  const z6 = computeSpeedStreakParams(6, 10, 0.9, 'high');
  const z7 = computeSpeedStreakParams(7, 10, 1.0, 'high');

  assert.equal(z3.visible, true);
  assert.ok(z3.activeCount > 0);
  assert.ok(z4.travelSpeed > z3.travelSpeed);
  assert.ok(z5.travelSpeed > z4.travelSpeed);
  assert.ok(z6.travelSpeed > z5.travelSpeed);
  assert.ok(z7.travelSpeed > z6.travelSpeed);
});

test('Cloud Horizon low-poly bushes are 16x less frequent than Palm Grove palms', () => {
  const ratio = CLOUD_HORIZON_BUSH_SPACING_M / PALM_GROVE_AVG_SPACING_M;
  assert.ok(Math.abs(ratio - 16) < 1e-6, `Expected 16x spacing ratio, got ${ratio}`);
});

test('BLE parsers decode CSC cadence (with 16-bit rollover), FTMS bike data, Cycling Power, and HRM accurately', () => {
  // 1) BLE CSC 0x2A5B: Crank-only (flags=0x02), 2 revs in 1.333s (1365 ticks @ 1024Hz) => ~90.0 RPM
  let crankState = createCrankRevState();
  const csc1 = new DataView(new ArrayBuffer(5));
  csc1.setUint8(0, 0x02);
  csc1.setUint16(1, 65535, true); // right before uint16 rollover
  csc1.setUint16(3, 65000, true);
  const res1 = parseCscMeasurement(csc1, crankState);
  assert.equal(res1.hasCrankData, true);
  assert.equal(res1.rpm, null); // first baseline packet
  crankState = res1.nextState;

  // Next packet wraps both crank revs (65535 -> 1 = +2 revs) and event time (65000 -> 829 = +1365 ticks = 1.333s)
  const csc2 = new DataView(new ArrayBuffer(5));
  csc2.setUint8(0, 0x02);
  csc2.setUint16(1, 1, true);
  csc2.setUint16(3, (65000 + 1365) & 0xffff, true);
  const res2 = parseCscMeasurement(csc2, crankState);
  assert.equal(res2.newEvent, true);
  assert.ok(res2.rpm !== null && Math.abs(res2.rpm - 90) < 0.2, `Expected ~90 rpm, got ${res2.rpm}`);

  // 2) BLE FTMS Indoor Bike Data 0x2AD2: speed present (bit 0=0), cadence present (bit 2=1), power present (bit 6=1)
  const ftms = new DataView(new ArrayBuffer(8));
  ftms.setUint16(0, 0x0044, true); // bit 2 (cadence) + bit 6 (power), bit 0 = 0 (speed present)
  ftms.setUint16(2, 3450, true); // 34.50 km/h
  ftms.setUint16(4, 184, true); // 184 * 0.5 = 92.0 rpm
  ftms.setInt16(6, 245, true); // 245 W
  const parsedFtms = parseFtmsIndoorBikeData(ftms);
  assert.equal(parsedFtms.speedKmh, 34.5);
  assert.equal(parsedFtms.cadenceRpm, 92);
  assert.equal(parsedFtms.instantPowerW, 245);

  // 3) BLE Cycling Power 0x2A63 with crank revolution data (bit 5 = 0x0020)
  let cpState = createCrankRevState();
  const cp1 = new DataView(new ArrayBuffer(8));
  cp1.setUint16(0, 0x0020, true);
  cp1.setInt16(2, 210, true);
  cp1.setUint16(4, 100, true);
  cp1.setUint16(6, 1000, true);
  cpState = parseCyclingPowerMeasurement(cp1, cpState).cadence.nextState;

  const cp2 = new DataView(new ArrayBuffer(8));
  cp2.setUint16(0, 0x0020, true);
  cp2.setInt16(2, 215, true);
  cp2.setUint16(4, 101, true); // +1 rev
  cp2.setUint16(6, 1000 + 1024, true); // +1.000s => exact 60 RPM
  const parsedCp = parseCyclingPowerMeasurement(cp2, cpState);
  assert.equal(parsedCp.instantPowerW, 215);
  assert.equal(parsedCp.cadence.rpm, 60);

  // 4) BLE HRM 0x2A37 (8-bit BPM)
  const hr = new DataView(new ArrayBuffer(2));
  hr.setUint8(0, 0x00);
  hr.setUint8(1, 152);
  assert.equal(parseHeartRateMeasurement(hr), 152);
});

test('cadenceMatcher locks 3D model crank angular velocity 1:1 to Bluetooth sensor RPM and coasts on stale packets', () => {
  const matcher = createCadenceMatcherState();
  let nowMs = 10000;

  // Ramp to exact 90 RPM over 2 seconds of 60Hz frames
  for (let i = 0; i < 120; i++) {
    nowMs += 16.6667;
    stepCadenceMatcher(
      matcher,
      {
        sensorRpm: 90,
        lastPacketMs: nowMs - 100,
        nowMs,
        enabled: true,
        fallbackRpm: 0,
      },
      1 / 60
    );
  }
  assert.ok(Math.abs(matcher.currentRpm - 90) < 0.2, `Expected lock to 90 RPM, got ${matcher.currentRpm}`);

  // Over exactly 1.000s at 90 RPM, crank must rotate 1.5 revolutions = 3π radians
  const radStart = matcher.crankRad;
  for (let i = 0; i < 60; i++) {
    nowMs += 16.6667;
    stepCadenceMatcher(
      matcher,
      {
        sensorRpm: 90,
        lastPacketMs: nowMs - 50,
        nowMs,
        enabled: true,
        fallbackRpm: 0,
      },
      1 / 60
    );
  }
  const deltaRad = matcher.crankRad - radStart;
  const expectedRad = (90 / 60) * Math.PI * 2;
  assert.ok(
    Math.abs(deltaRad - expectedRad) < 0.02,
    `Expected ${expectedRad.toFixed(3)} rad/s at 90 RPM, got ${deltaRad.toFixed(3)}`
  );

  // Stop sending fresh packets (>3000ms stale): matcher must coast cleanly to 0 RPM
  const stalePacketMs = nowMs;
  nowMs += 3500;
  for (let i = 0; i < 180; i++) {
    nowMs += 16.6667;
    stepCadenceMatcher(
      matcher,
      {
        sensorRpm: 90,
        lastPacketMs: stalePacketMs,
        nowMs,
        enabled: true,
        fallbackRpm: 0,
      },
      1 / 60
    );
  }
  assert.equal(matcher.staleZeroed, true);
  assert.equal(matcher.currentRpm, 0);
});

test('solveTwoBoneLegIK maintains exact bone lengths and forward-bending knee across full 360° crank stroke', () => {
  const hipY = 1.03;
  const hipZ = 0.19;
  const thighLen = 0.44;
  const shinLen = 0.43;

  for (let deg = 0; deg < 360; deg += 15) {
    const theta = (deg * Math.PI) / 180;
    const pedalY = 0.38 + 0.165 * Math.cos(theta);
    const pedalZ = 0.06 - 0.165 * Math.sin(theta);
    const pose = solveTwoBoneLegIK(hipY, hipZ, pedalY, pedalZ, thighLen, shinLen);

    assert.ok(Number.isFinite(pose.kneeY) && Number.isFinite(pose.kneeZ));
    // Knee must bend forward (-Z) relative to hip
    assert.ok(pose.kneeZ < hipZ, `Knee bent backward at ${deg}°: kneeZ=${pose.kneeZ}, hipZ=${hipZ}`);

    const actualThigh = Math.hypot(pose.kneeY - hipY, pose.kneeZ - hipZ);
    const actualShin = Math.hypot(pedalY - pose.kneeY, pedalZ - pose.kneeZ);
    assert.ok(Math.abs(actualThigh - thighLen) < 1e-4, `Thigh length drift at ${deg}°: ${actualThigh}`);
    assert.ok(Math.abs(actualShin - shinLen) < 1e-4, `Shin length drift at ${deg}°: ${actualShin}`);
  }
});

test('non-linear road LOD allocates denser near segments, preserves linear world-meter UVs, and extends draw distance', () => {
  assert.ok(ROAD_Z_SPAN >= 260, `Expected extended road draw span >= 260m, got ${ROAD_Z_SPAN}`);
  assert.ok(WORLD_CAMERA_NEAR >= 0.4, `Expected near plane >= 0.4 for depth precision, got ${WORLD_CAMERA_NEAR}`);
  assert.ok(SKY_DOME_RADIUS > ROAD_Z_SPAN, 'Sky dome must enclose full road draw distance');
  assert.ok(PALM_GROVE_CLIFF_WIDTH >= 600, 'Palm Grove cliffs must cover ultrawide horizontal frustum');

  // Monotonic decreasing Z from ROAD_Z_NEAR to ROAD_Z_FAR, denser near camera than near horizon
  const z0 = computeRoadSegmentZ(0, ROAD_SEGMENTS);
  const z1 = computeRoadSegmentZ(1, ROAD_SEGMENTS);
  const zPrev = computeRoadSegmentZ(ROAD_SEGMENTS - 1, ROAD_SEGMENTS);
  const zLast = computeRoadSegmentZ(ROAD_SEGMENTS, ROAD_SEGMENTS);

  assert.equal(z0, ROAD_Z_NEAR);
  assert.equal(zLast, ROAD_Z_FAR);

  const nearStep = z0 - z1;
  const farStep = zPrev - zLast;
  assert.ok(
    nearStep > 0 && farStep > nearStep * 2,
    `Expected denser near segments (${nearStep.toFixed(2)}m) than far (${farStep.toFixed(2)}m)`
  );

  // Linear world-meter UV t stays strictly linear with world Z even under non-linear vertex spacing
  const tNear = computeLinearRoadT(ROAD_Z_NEAR);
  const tMid = computeLinearRoadT((ROAD_Z_NEAR + ROAD_Z_FAR) * 0.5);
  const tFar = computeLinearRoadT(ROAD_Z_FAR);
  assert.equal(tNear, 0);
  assert.ok(Math.abs(tMid - 0.5) < 1e-9);
  assert.equal(tFar, 1);
});

test('Neon City buildings sit cleanly behind the full raised sidewalk across all building widths', () => {
  const widths = [3.5, 4.2, 5.8, 8.0];
  for (const w of widths) {
    const center = computeBuildingCenterOffset(w, NEON_CITY_MIN_BUILDING_FRONT_X, 0);
    const frontFaceX = center - w * 0.5;
    const clearSidewalkWidth = frontFaceX - (ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP);
    assert.ok(
      clearSidewalkWidth >= NEON_CITY_SIDEWALK_WIDTH,
      `Expected >= ${NEON_CITY_SIDEWALK_WIDTH}m sidewalk clearance for width ${w}, got ${clearSidewalkWidth.toFixed(2)}m`
    );
  }
});

test('frustumCuller accurately rejects behind-camera, off-axis, and far instances while keeping visible objects', () => {
  const cam = new THREE.PerspectiveCamera(54, 0.82, 0.45, 320);
  cam.position.set(0, 2.4, 5.0);
  cam.lookAt(0, 1.4, -14);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();

  const projScreen = new THREE.Matrix4().multiplyMatrices(
    cam.projectionMatrix,
    cam.matrixWorldInverse
  );
  const planes = extractFrustumPlanes(projScreen.elements, new Float32Array(24));

  // Directly ahead on the boulevard -> visible
  assert.equal(isSphereInFrustum(planes, 0, 2, -30, 2), true);
  assert.equal(isAabbInFrustum(planes, 10, 12, -45, 3, 12, 3), true);

  // Behind the camera -> culled
  assert.equal(isSphereInFrustum(planes, 0, 2, 12, 2), false);
  assert.equal(isAabbInFrustum(planes, 10, 10, 14, 3, 10, 3), false);

  // Far off to the side outside narrow portrait FOV -> culled
  assert.equal(isSphereInFrustum(planes, 95, 5, -25, 3), false);
  assert.equal(isAabbInFrustum(planes, -140, 18, -60, 4, 18, 4), false);

  // Beyond far clipping plane -> culled
  assert.equal(isSphereInFrustum(planes, 0, 5, -400, 4), false);

  // Tighter FOV culls strictly more off-axis instances than a wide FOV
  const narrowCam = new THREE.PerspectiveCamera(46, 0.82, 0.45, 320);
  narrowCam.position.copy(cam.position);
  narrowCam.lookAt(0, 1.4, -14);
  narrowCam.updateProjectionMatrix();
  narrowCam.updateMatrixWorld();
  const wideCam = new THREE.PerspectiveCamera(78, 0.82, 0.45, 320);
  wideCam.position.copy(cam.position);
  wideCam.lookAt(0, 1.4, -14);
  wideCam.updateProjectionMatrix();
  wideCam.updateMatrixWorld();

  const narrowPlanes = extractFrustumPlanes(
    new THREE.Matrix4().multiplyMatrices(narrowCam.projectionMatrix, narrowCam.matrixWorldInverse).elements,
    new Float32Array(24)
  );
  const widePlanes = extractFrustumPlanes(
    new THREE.Matrix4().multiplyMatrices(wideCam.projectionMatrix, wideCam.matrixWorldInverse).elements,
    new Float32Array(24)
  );

  let narrowVisible = 0;
  let wideVisible = 0;
  for (let x = -180; x <= 180; x += 12) {
    if (isAabbInFrustum(narrowPlanes, x, 10, -80, 3, 10, 3)) narrowVisible += 1;
    if (isAabbInFrustum(widePlanes, x, 10, -80, 3, 10, 3)) wideVisible += 1;
  }
  assert.ok(
    narrowVisible < wideVisible,
    `Expected tighter FOV to draw fewer peripheral instances (${narrowVisible} vs ${wideVisible})`
  );

  // Adaptive FOV stays bounded across portrait, tablet, and ultrawide
  for (const aspect of [0.6, 0.82, 1.33, 1.6, 2.34, 3.2]) {
    const framing = computeAdaptiveCameraFraming(aspect, 3.5);
    assert.ok(
      framing.fov >= CAMERA_FOV_MIN && framing.fov <= CAMERA_FOV_MAX,
      `Aspect ${aspect} produced out-of-bounds FOV ${framing.fov}`
    );
  }

  // Fog cull distance shrinks monotonically with denser fog
  assert.ok(computeFogCullDistance(0.008) < computeFogCullDistance(0.004));
});

test('Neon City extended sidewalk doubles paved width and eliminates all under-building floor gaps', () => {
  // Paved sidewalk is ~2x the open walkway width and slides cleanly beneath building fronts
  assert.ok(
    NEON_CITY_SIDEWALK_PAVED_WIDTH >= NEON_CITY_SIDEWALK_WIDTH * 2,
    `Expected paved sidewalk >= 2x walkway (${NEON_CITY_SIDEWALK_WIDTH * 2}m), got ${NEON_CITY_SIDEWALK_PAVED_WIDTH}m`
  );
  const pavedOuterX = ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + NEON_CITY_SIDEWALK_PAVED_WIDTH;
  assert.ok(
    pavedOuterX > NEON_CITY_MIN_BUILDING_FRONT_X + 2.0,
    `Expected paved sidewalk (${pavedOuterX.toFixed(2)}m) to extend well beneath building fronts (${NEON_CITY_MIN_BUILDING_FRONT_X}m)`
  );

  // Total floor apron extends beyond the deepest possible building back edge so zero gaps can ever appear
  const maxBuildingBackX =
    NEON_CITY_MIN_BUILDING_FRONT_X + NEON_CITY_BUILDING_MAX_JITTER + NEON_CITY_BUILDING_MAX_WIDTH;
  const totalFloorOuterX = ROAD_HALF_WIDTH + NEON_CITY_CURB_GAP + NEON_CITY_SIDEWALK_TOTAL_WIDTH;
  assert.ok(
    totalFloorOuterX > maxBuildingBackX + 5.0,
    `Expected continuous floor outer X (${totalFloorOuterX.toFixed(2)}m) > deepest building back edge (${maxBuildingBackX.toFixed(2)}m)`
  );
});

test('Island Causeway embankment and Cloud Horizon 2D cloud sprite geometry budgets are valid', () => {
  // Raised embankment drops cleanly to Wadden Sea level with a wide sloped armor bank
  assert.ok(CAUSEWAY_EMBANKMENT_DROP_M >= 2.0, 'Embankment must visibly rise above sea level');
  assert.ok(
    CAUSEWAY_EMBANKMENT_TOE_X >= ROAD_HALF_WIDTH + 5.0,
    'Embankment slope toe must extend cleanly outward from road shoulder'
  );

  // Instanced 2D quad cloud sprites (2 tris each) are >10x cheaper than old 48x36 = 1,728 3D dodecahedron tris
  const spriteTriangles = CLOUD_HORIZON_SPRITE_COUNT * 2;
  const legacy3dTriangles = 48 * 36;
  assert.ok(
    spriteTriangles * 10 < legacy3dTriangles,
    `Expected 2D cloud sprites (${spriteTriangles} tris) to be >10x cheaper than 3D (${legacy3dTriangles} tris)`
  );
});

test('synthwave audio volume clamping, gain routing, pause ducking, and zone-adaptive mix parameters', () => {
  // Volume clamping handles out-of-range & non-finite inputs safely
  assert.equal(clampAudioVolume(-0.5, 0.5), 0);
  assert.equal(clampAudioVolume(1.8, 0.5), 1);
  assert.equal(clampAudioVolume(Number.NaN, DEFAULT_AUDIO_MASTER_VOLUME), DEFAULT_AUDIO_MASTER_VOLUME);
  assert.equal(clampAudioVolume(undefined, 0.4), 0.4);

  // MIDI A4 = 69 -> 440 Hz, A3 = 57 -> 220 Hz
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-6);
  assert.ok(Math.abs(midiToFreq(57) - 220) < 1e-6);

  // Disabled or muted always yields 0 gain
  assert.equal(
    computeEffectiveMasterGain({
      enabled: false,
      muted: false,
      masterVolume: 0.8,
      menuVolume: 0.7,
      rideVolume: 0.9,
      screen: 'menu',
      runState: 'idle',
    }),
    0
  );
  assert.equal(
    computeEffectiveMasterGain({
      enabled: true,
      muted: true,
      masterVolume: 0.8,
      menuVolume: 0.7,
      rideVolume: 0.9,
      screen: 'ride',
      runState: 'running',
    }),
    0
  );

  // Main Menu uses menuVolume; Ride uses rideVolume; full volume is perceptually capped <= 0.85
  const menuGain = computeEffectiveMasterGain({
    enabled: true,
    muted: false,
    masterVolume: 1,
    menuVolume: 0.5,
    rideVolume: 1,
    screen: 'menu',
    runState: 'idle',
  });
  const rideRunningGain = computeEffectiveMasterGain({
    enabled: true,
    muted: false,
    masterVolume: 1,
    menuVolume: 0.5,
    rideVolume: 1,
    screen: 'ride',
    runState: 'running',
  });
  const ridePausedGain = computeEffectiveMasterGain({
    enabled: true,
    muted: false,
    masterVolume: 1,
    menuVolume: 0.5,
    rideVolume: 1,
    screen: 'ride',
    runState: 'paused',
  });

  assert.ok(menuGain > 0 && menuGain < rideRunningGain);
  assert.ok(rideRunningGain <= 0.85 + 1e-9);
  assert.ok(ridePausedGain > 0 && ridePausedGain < rideRunningGain, 'Paused ride should gently duck volume');

  // Menu mix is dreamy/relaxed; Ride mix scales BPM, bass pulse, arp, and filter cutoff monotonically with Coggan zone
  const menuMix = computeSynthwaveMixParams({
    screen: 'menu',
    runState: 'idle',
    zone: 2,
    sceneryTheme: 'neon-city',
  });
  const rideZ1 = computeSynthwaveMixParams({
    screen: 'ride',
    runState: 'running',
    zone: 1,
    sceneryTheme: 'neon-city',
  });
  const rideZ4 = computeSynthwaveMixParams({
    screen: 'ride',
    runState: 'running',
    zone: 4,
    sceneryTheme: 'neon-city',
  });
  const rideZ7 = computeSynthwaveMixParams({
    screen: 'ride',
    runState: 'running',
    zone: 7,
    sceneryTheme: 'neon-city',
  });

  assert.equal(menuMix.bpm, 86);
  assert.ok(rideZ1.bpm >= menuMix.bpm);
  assert.ok(rideZ4.bpm > rideZ1.bpm && rideZ7.bpm > rideZ4.bpm);
  assert.ok(rideZ4.filterCutoffHz > rideZ1.filterCutoffHz && rideZ7.filterCutoffHz > rideZ4.filterCutoffHz);
  assert.ok(rideZ7.bassLevel > rideZ1.bassLevel);
  assert.ok(rideZ7.arpLevel > menuMix.arpLevel);

  // Scenery themes provide distinct musical key transpositions
  const offsets = new Set([
    getThemeRootOffset('neon-city'),
    getThemeRootOffset('palm-grove'),
    getThemeRootOffset('cloud-horizon'),
    getThemeRootOffset('causeway-embankment'),
    getThemeRootOffset('branch-a-countryside'),
  ]);
  assert.equal(offsets.size, 5);
});

test('FIT Activity Name formats Free Ride and Workout with scenery and encodes into binary FIT sport & workout messages', () => {
  assert.equal(
    formatFitActivityName({
      rideMode: 'freeride',
      workoutName: 'Free Ride',
      sceneryTheme: 'neon-city',
    }),
    'Free Ride - Neon City'
  );
  assert.equal(
    formatFitActivityName({
      rideMode: 'workout',
      workoutName: 'Progressions',
      sceneryTheme: 'palm-grove',
    }),
    'Progressions - Palm Grove'
  );
  assert.equal(
    formatFitActivityName({
      rideMode: 'freeride',
      workoutName: 'Free Ride',
      sceneryTheme: 'cloud-horizon',
      visitedSceneries: ['neon-city', 'palm-grove', 'cloud-horizon'],
    }),
    'Free Ride - Neon City + 2 Worlds'
  );
  assert.equal(getSceneryDisplayName('causeway-embankment'), 'Island Causeway');
  assert.equal(getSceneryDisplayName('branch-a-countryside'), 'Branch A Countryside');

  // Verify binary FIT embeds Activity Name cleanly into both sport (global 12) and workout (global 26)
  const recorder = new RideRecorder();
  const t0 = Date.UTC(2026, 10, 27, 20, 33, 0);
  recorder.beginSession('freeride-session', 'Free Ride', 250, t0, 2, 'Free Ride · Z2 Endurance', {
    activityName: 'Free Ride - Island Causeway',
    sceneryName: 'Island Causeway',
  });
  for (let i = 0; i < 6; i++) {
    recorder.recordSample({
      timestampMs: t0 + (i + 1) * 1000,
      dtSec: 1,
      elapsedSec: i + 1,
      power: 190,
      heartRate: 138,
      cadence: 88,
      speedKmh: 36,
      gradePct: 1,
      stepIndex: 2,
      stepLabel: 'Free Ride · Z2 Endurance',
    });
  }
  const ride = recorder.finalize(t0 + 6000);
  assert.ok(ride);
  assert.equal(ride.activityName, 'Free Ride - Island Causeway');

  const bytes = encodeRideToFit(ride);
  const summary = verifyFitBinary(bytes);
  assert.equal(summary.validHeaderSignature, true);
  assert.equal(summary.headerCrcValid, true);
  assert.equal(summary.fileCrcValid, true);
  assert.equal(summary.sportActivityName, 'Free Ride - Island Causeway');
  assert.equal(summary.workoutActivityName, 'Free Ride - Island Causeway');

  const fileName = buildFitFileName(ride);
  assert.ok(
    fileName.startsWith('EndlessHorizon_Free-Ride-Island-Causeway_'),
    `Unexpected FIT filename: ${fileName}`
  );
});

test('lineArtTracer extracts an ordered polyline from RGBA pixels and Single-Line Bike produces 1:1 conformal GPS plot', () => {
  // 1) Synthetic 64x64 white canvas with a crisp dark L-shaped single-stroke line
  const w = 64;
  const h = 64;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const paintDark = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = x + dx;
        const py = y + dy;
        if (px >= 0 && px < w && py >= 0 && py < h) {
          const idx = (py * w + px) * 4;
          rgba[idx] = 10;
          rgba[idx + 1] = 10;
          rgba[idx + 2] = 10;
          rgba[idx + 3] = 255;
        }
      }
    }
  };
  for (let x = 8; x <= 48; x++) paintDark(x, 52);
  for (let y = 52; y >= 12; y--) paintDark(48, y);

  const traced = traceLineDrawingRgba(rgba, w, h);
  assert.ok(traced.points.length >= 3, `Expected >= 3 traced points, got ${traced.points.length}`);
  assert.ok(traced.edgeCoverage >= 0.9, `Expected >= 90% coverage, got ${traced.edgeCoverage}`);

  // 2) Verify built-in Single-Line Bike GPS Art path preserves 1:1 conformal aspect ratio around Ura-shima
  assert.ok(BIKE_LINE_ART_POINTS.length > 100);
  assert.ok(BIKE_LINE_ART_POINTS[0].x < 0.05 && BIKE_LINE_ART_POINTS[0].y < 0.05);
  const lastPt = BIKE_LINE_ART_POINTS[BIKE_LINE_ART_POINTS.length - 1];
  assert.ok(lastPt.x > 2.3 && lastPt.y < 0.05);

  const compiled = compileGpsRoute('bike-line-art', 'Single-Line Bike', BIKE_LINE_ART_POINTS, 15000, false);
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (let d = 0; d <= compiled.totalLengthM; d += 25) {
    const pt = sampleCompiledRouteGps(compiled, d);
    if (pt.latDeg < minLat) minLat = pt.latDeg;
    if (pt.latDeg > maxLat) maxLat = pt.latDeg;
    if (pt.lonDeg < minLon) minLon = pt.lonDeg;
    if (pt.lonDeg > maxLon) maxLon = pt.lonDeg;
  }
  const cosLat = Math.cos((URASHIMA_CENTER_LAT * Math.PI) / 180);
  const gpsAspect = ((maxLon - minLon) * cosLat) / (maxLat - minLat);
  const srcMinX = Math.min(...BIKE_LINE_ART_POINTS.map((p) => p.x));
  const srcMaxX = Math.max(...BIKE_LINE_ART_POINTS.map((p) => p.x));
  const srcMinY = Math.min(...BIKE_LINE_ART_POINTS.map((p) => p.y));
  const srcMaxY = Math.max(...BIKE_LINE_ART_POINTS.map((p) => p.y));
  const srcAspect = (srcMaxX - srcMinX) / (srcMaxY - srcMinY);
  assert.ok(
    Math.abs(gpsAspect - srcAspect) < 0.03,
    `Expected conformal 1:1 GPS aspect (${srcAspect.toFixed(3)}), got ${gpsAspect.toFixed(3)}`
  );
});

test('GPS Art corner curvature stays bounded on tight 180-deg hairpins and drives smooth non-folding 3D road bends', () => {
  // Construct a sharp 180-degree right hairpin (goes East, makes a tiny-radius U-turn right, returns West)
  const hairpinPts = [
    { x: 0, y: 0.5 },
    { x: 1.0, y: 0.5 },
    { x: 1.02, y: 0.48 },
    { x: 1.0, y: 0.46 },
    { x: 0, y: 0.46 },
  ];
  const hairpin = compileGpsRoute('custom-drawing', 'Sharp Hairpin', hairpinPts, 4000, false);

  let maxAbsK = 0;
  let peakRightK = 0;
  for (let d = 0; d <= hairpin.totalLengthM; d += 10) {
    const k = sampleCompiledRouteCurvature(hairpin, d);
    assert.ok(Number.isFinite(k));
    if (Math.abs(k) > maxAbsK) maxAbsK = Math.abs(k);
    if (k > peakRightK) peakRightK = k;
  }
  assert.ok(
    maxAbsK <= MAX_IN_GAME_CURVATURE + 1e-6,
    `Expected bounded curvature <= ${MAX_IN_GAME_CURVATURE}, got ${maxAbsK}`
  );
  assert.ok(
    peakRightK > MAX_IN_GAME_CURVATURE * 0.5,
    `Expected strong positive (right-turn) curvature into right hairpin, got ${peakRightK}`
  );

  // Drive WorldRuntimeState curve LUT right before the hairpin apex (~1940m)
  const rt = createWorldRuntime();
  rt.gpsRoute = hairpin;
  rt.distance = 1940;
  updateRoadCurveLut(rt);
  assert.equal(rt.curveLutReady, true);

  // At rider position (z = 0), centerline stays anchored near x = 0
  const atBike = sampleRoadAtZ(rt.distance, 0, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, null, 0, null, rt);
  assert.ok(Math.abs(atBike.x) < 0.25, `Expected road anchored near x=0 at bike, got ${atBike.x}`);

  // Ahead into the right hairpin (z = -120m), road bends cleanly to +X (right) with bounded non-folding slope
  const ahead = sampleRoadAtZ(rt.distance, -120, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, null, 0, null, rt);
  assert.ok(ahead.x > 10, `Expected visible right corner bend (+X > 10m), got ${ahead.x.toFixed(2)}m`);
  const maxAllowedSlope = Math.tan(MAX_VISIBLE_HEADING_RAD) + 1e-4;
  assert.ok(
    Math.abs(ahead.slopeX) <= maxAllowedSlope,
    `Expected non-folding road slope <= ${maxAllowedSlope.toFixed(3)}, got ${ahead.slopeX.toFixed(3)}`
  );
});

test('computeCornerLeanAngle leans bike INTO corners (negative Z roll for right turns, positive Z roll for left turns)', () => {
  // Stopped bike stands upright
  assert.equal(computeCornerLeanAngle(0.02, true, 0), 0);
  assert.equal(computeCornerLeanAngle(-0.02, true, 0.4), 0);

  // Right turn (curvature > 0) -> negative rotation.z in Three.js tilts top of bike RIGHT (+X)
  const rightGpsLean = computeCornerLeanAngle(0.015, true, 10);
  assert.ok(rightGpsLean < 0 && rightGpsLean >= -0.28, `Expected negative roll for right GPS corner, got ${rightGpsLean}`);
  const rightDefaultLean = computeCornerLeanAngle(0.12, false, 10);
  assert.ok(rightDefaultLean < 0 && rightDefaultLean >= -0.22);

  // Left turn (curvature < 0) -> positive rotation.z tilts top of bike LEFT (-X)
  const leftGpsLean = computeCornerLeanAngle(-0.015, true, 10);
  assert.ok(leftGpsLean > 0 && leftGpsLean <= 0.28, `Expected positive roll for left GPS corner, got ${leftGpsLean}`);
  const leftDefaultLean = computeCornerLeanAngle(-0.12, false, 10);
  assert.ok(leftDefaultLean > 0 && leftDefaultLean <= 0.22);
});

test('adaptive music engine logic maps Z5/6/7->Z5, enforces 3s hysteresis, 5s interval anticipation, and Low quality budget', () => {
  // Key of A minor 8-bar progression starts with Am, F, C, G
  assert.equal(AM_CHORD_PROGRESSION_8BAR.length, 8);
  assert.deepEqual(
    AM_CHORD_PROGRESSION_8BAR.slice(0, 4).map((c) => c.name),
    ['Am', 'F', 'C', 'G']
  );

  // Zones 5, 6, 7 all map to MusicZone 5
  assert.equal(mapCogganToMusicZone(1), 1);
  assert.equal(mapCogganToMusicZone(4), 4);
  assert.equal(mapCogganToMusicZone(5), 5);
  assert.equal(mapCogganToMusicZone(6), 5);
  assert.equal(mapCogganToMusicZone(7), 5);

  // Exact BPM ladder & smooth 4-bar ramp duration
  assert.deepEqual(ZONE_BPM, { 1: 90, 2: 100, 3: 110, 4: 122, 5: 132 });
  const rampSec = computeFourBarRampSeconds(100, 120);
  assert.ok(rampSec > 8.5 && rampSec < 9.0, `Expected ~8.73s 4-bar ramp, got ${rampSec}`);

  // Quality Low disables reverb, extra high arp, lead, and saturation
  const lowZ5 = computeEffectiveMusicLayers(5, 'low', true);
  assert.equal(lowZ5.reverbWet, 0);
  assert.equal(lowZ5.highArp, 0);
  assert.equal(lowZ5.lead, 0);
  assert.equal(lowZ5.saturationWet, 0);
  assert.ok(lowZ5.kick > 0 && lowZ5.bass > 0);

  // 3-second hysteresis ignores brief spikes and switches only after 3.0s stability
  let hState = createZoneHysteresisState(2);
  let res = stepZoneHysteresis(hState, 4, 2.5);
  assert.equal(res.changed, false);
  assert.equal(res.activeZone, 2);
  hState = res.nextState;

  // Brief dip back resets timer
  res = stepZoneHysteresis(hState, 2, 0.25);
  assert.equal(res.changed, false);
  hState = res.nextState;

  // Continuous 3.0s at Z4 triggers UP switch
  res = stepZoneHysteresis(hState, 4, 1.5);
  assert.equal(res.changed, false);
  res = stepZoneHysteresis(res.nextState, 4, 1.5);
  assert.equal(res.changed, true);
  assert.equal(res.activeZone, 4);
  assert.equal(res.direction, 'up');

  // Target vs Actual (3s avg) resolution
  assert.equal(
    resolveMusicCandidateZone({
      followMode: 'target',
      rideMode: 'workout',
      targetStepZone: 4,
      freeRideZone: 2,
      power3sAvg: 120,
      ftp: 250,
    }),
    4
  );
  assert.equal(
    resolveMusicCandidateZone({
      followMode: 'actual',
      rideMode: 'workout',
      targetStepZone: 4,
      freeRideZone: 2,
      power3sAvg: 300, // 120% FTP -> Z5/Z6 -> MusicZone 5
      ftp: 250,
    }),
    5
  );

  // 5-second interval anticipation fires only when next step steps UP a music zone
  const stepUp = evaluateIntervalAnticipation({
    runState: 'running',
    rideMode: 'workout',
    countdownSec: 5,
    currentMusicZone: 2,
    nextStepPowerLow: 0.95, // Z4
  });
  assert.equal(stepUp.active, true);
  assert.equal(stepUp.nextMusicZone, 4);

  const stepDown = evaluateIntervalAnticipation({
    runState: 'running',
    rideMode: 'workout',
    countdownSec: 4,
    currentMusicZone: 4,
    nextStepPowerLow: 0.5, // Z1
  });
  assert.equal(stepDown.active, false);
});

test('Step 1: RideRecorder emits append-only delta chunks, reassembles out-of-order chunks, resumes, and exports valid FIT', () => {
  const recorder = new RideRecorder();
  const t0 = Date.UTC(2026, 10, 27, 10, 0, 0);
  recorder.beginSession('w-step1', 'Progressions', 250, t0, 0, 'Warmup', {
    activityName: 'Progressions - Neon City',
    sceneryName: 'Neon City',
    sessionId: 'sess-step1-test',
  });

  const storedChunks = [];
  let latestMeta = null;

  // Record 7 seconds in step 0 -> triggers checkpoint 0
  for (let i = 1; i <= 7; i++) {
    recorder.recordSample({
      timestampMs: t0 + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 160 + i,
      heartRate: 130 + i,
      cadence: 88,
      speedKmh: 32,
      gradePct: 2,
      stepIndex: 0,
      stepLabel: 'Warmup',
    });
  }
  assert.equal(recorder.shouldCheckpoint(t0 + 5000, CHECKPOINT_INTERVAL_MS), false);
  assert.equal(recorder.shouldCheckpoint(t0 + 7000, CHECKPOINT_INTERVAL_MS), true);

  const p0 = recorder.extractCheckpointDelta({
    rideMode: 'workout',
    sceneryTheme: 'neon-city',
    visitedSceneries: ['neon-city'],
    elapsedSec: 7,
    freeRideZone: 2,
    freeRideOffsetWatts: 0,
    nowMs: t0 + 7000,
  });
  assert.ok(p0 && p0.chunk);
  assert.equal(p0.chunk.seq, 0);
  assert.equal(p0.chunk.samples.length, 7);
  assert.equal(p0.chunk.closedLaps.length, 0);
  storedChunks.push(p0.chunk);
  latestMeta = p0.meta;

  // Immediately extracting again with no new samples returns null (append-only, no duplicates)
  assert.equal(
    recorder.extractCheckpointDelta({
      rideMode: 'workout',
      sceneryTheme: 'neon-city',
      visitedSceneries: ['neon-city'],
      elapsedSec: 7,
      freeRideZone: 2,
      freeRideOffsetWatts: 0,
      nowMs: t0 + 7500,
    }),
    null
  );

  // Transition to step 1 and record 8 more seconds -> chunk 1 contains ONLY the 8 new samples + 1 closed lap
  for (let i = 8; i <= 15; i++) {
    recorder.recordSample({
      timestampMs: t0 + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 245,
      heartRate: 158,
      cadence: 92,
      speedKmh: 36,
      gradePct: 6,
      stepIndex: 1,
      stepLabel: 'Threshold Block',
    });
  }
  const p1 = recorder.extractCheckpointDelta({
    rideMode: 'workout',
    sceneryTheme: 'neon-city',
    visitedSceneries: ['neon-city'],
    elapsedSec: 15,
    freeRideZone: 2,
    freeRideOffsetWatts: 0,
    nowMs: t0 + 15000,
  });
  assert.ok(p1 && p1.chunk);
  assert.equal(p1.chunk.seq, 1);
  assert.equal(p1.chunk.samples.length, 8);
  assert.equal(p1.chunk.closedLaps.length, 1);
  assert.equal(p1.chunk.closedLaps[0].stepLabel, 'Warmup');
  storedChunks.push(p1.chunk);
  latestMeta = p1.meta;

  // Simulate tab crash & recovery with out-of-order + duplicate chunks
  const recovery = assembleRecoveryFromChunks(latestMeta, [storedChunks[1], storedChunks[0], storedChunks[1]]);
  assert.equal(recovery.chunks.length, 2);
  assert.equal(recovery.samples.length, 15);
  assert.equal(recovery.laps.length, 1);
  assert.equal(recovery.samples[0].elapsedSec, 1);
  assert.equal(recovery.samples[14].elapsedSec, 15);

  // Option A: Save & export unfinished ride directly to valid FIT
  const recoveredSavedRide = finalizeRecoveryToSavedRide(recovery);
  assert.equal(recoveredSavedRide.records.length, 15);
  assert.equal(recoveredSavedRide.laps.length, 2);
  assert.equal(recoveredSavedRide.activityName, 'Progressions - Neon City');
  const fitSummary = verifyFitBinary(encodeRideToFit(recoveredSavedRide));
  assert.equal(fitSummary.validHeaderSignature, true);
  assert.equal(fitSummary.headerCrcValid, true);
  assert.equal(fitSummary.fileCrcValid, true);
  assert.equal(fitSummary.messageCountsByGlobalNum[20], 15);
  assert.equal(fitSummary.messageCountsByGlobalNum[19], 2);

  // Option B: Resume recording seamlessly into a fresh RideRecorder instance after reload
  const resumed = new RideRecorder();
  resumed.restoreFromRecovery(recovery, null);
  assert.equal(resumed.getRecordCount(), 15);
  assert.equal(resumed.getLapCount(), 2);
  for (let i = 16; i <= 20; i++) {
    resumed.recordSample({
      timestampMs: t0 + i * 1000,
      dtSec: 1,
      elapsedSec: i,
      power: 260,
      heartRate: 162,
      cadence: 94,
      speedKmh: 38,
      gradePct: 6,
      stepIndex: 1,
      stepLabel: 'Threshold Block',
    });
  }
  const p2 = resumed.extractCheckpointDelta({
    rideMode: 'workout',
    sceneryTheme: 'neon-city',
    visitedSceneries: ['neon-city'],
    elapsedSec: 20,
    freeRideZone: 2,
    freeRideOffsetWatts: 0,
    nowMs: t0 + 20000,
  });
  assert.ok(p2 && p2.chunk);
  assert.equal(p2.chunk.seq, 2);
  assert.equal(p2.chunk.samples.length, 5);

  const finalRide = resumed.finalize(t0 + 20000);
  assert.ok(finalRide);
  assert.equal(finalRide.records.length, 20);
  assert.equal(finalRide.laps.length, 2);
});

test('Step 2: saved device persistence, exponential backoff schedule, trainer reconnect ERG recovery, and HR/Cadence error surfacing', async () => {
  // 1) localStorage persistence with upsert & role replacement
  const storeMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => storeMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storeMap.set(k, v);
    },
  };

  let list = loadSavedDevices(mockStorage);
  assert.deepEqual(list, []);

  list = upsertSavedDevice(list, { id: 'kickr-1', name: 'Wahoo KICKR V4', lastConnectedAt: 1000, role: 'trainer' });
  list = upsertSavedDevice(list, { id: 'hrm-1', name: 'Polar H10', lastConnectedAt: 2000, role: 'hr' });
  list = upsertSavedDevice(list, { id: 'kickr-2', name: 'Wahoo KICKR V6', lastConnectedAt: 3000, role: 'trainer' });
  saveSavedDevices(list, mockStorage);

  const reloaded = loadSavedDevices(mockStorage);
  assert.equal(reloaded.length, 2, 'New trainer should replace prior trainer role');
  assert.equal(reloaded[0].id, 'kickr-2');
  assert.equal(reloaded[1].id, 'hrm-1');

  const afterRemove = removeSavedDevice(reloaded, 'hrm-1');
  assert.equal(afterRemove.length, 1);

  // 2) Exponential backoff: 1s, 2s, 4s, 8s, 16s, 30s, 30s
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((n) => computeReconnectBackoffMs(n)),
    [1000, 2000, 4000, 8000, 16000, 30000, 30000]
  );

  // 3) Trainer reconnect recovery calls requestControl -> startResume -> setTargetPower in exact order
  const callOrder: string[] = [];
  const recovery = await runTrainerReconnectRecovery(
    {
      requestControl: async () => {
        callOrder.push('requestControl');
        return true;
      },
      startResume: async () => {
        callOrder.push('startResume');
      },
      setTargetPower: async (w) => {
        callOrder.push(`setTargetPower:${w}`);
      },
    },
    265,
    true
  );
  assert.deepEqual(callOrder, ['requestControl', 'startResume', 'setTargetPower:265']);
  assert.equal(recovery.controlGranted, true);
  assert.equal(recovery.started, true);
  assert.equal(recovery.targetResentWatts, 265);

  // 4) HR and Cadence devices surface explicit error messages rather than swallowing failures
  const hr = new WebBluetoothHeartRateDevice();
  await hr.connect();
  assert.ok(
    hr.getStatus().errorMessage && hr.getStatus().errorMessage!.includes('Web Bluetooth'),
    `Expected explicit HR error message, got: ${hr.getStatus().errorMessage}`
  );
  const cad = new WebBluetoothCadenceDevice();
  await cad.connect();
  assert.ok(
    cad.getStatus().errorMessage && cad.getStatus().errorMessage!.includes('Web Bluetooth'),
    `Expected explicit Cadence error message, got: ${cad.getStatus().errorMessage}`
  );
});

test('Step 3: BLE timeouts/retries, coalescing ERG queue, FTMS 0x80 Control Point responses, and Cycling Power fallback', async () => {
  // 1) Step-labelled timeout rejects cleanly
  await assert.rejects(
    withBluetoothTimeout(new Promise(() => undefined), 25, 'gatt.connect'),
    /\[BLE gatt\.connect\] Timed out after 25ms/
  );

  // 2) Retry succeeds on 3rd attempt
  let attempts = 0;
  const retriedVal = await withBluetoothRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('transient GATT busy');
      return 'ok';
    },
    { stepLabel: 'getCharacteristic', timeoutMs: 200, maxAttempts: 3, retryDelayMs: 5 }
  );
  assert.equal(retriedVal, 'ok');
  assert.equal(attempts, 3);

  // 3) CoalescingErgQueue keeps only the latest target power and recovers cleanly from a stuck write timeout
  const writtenWatts: number[] = [];
  const queue = new CoalescingErgQueue({ writeTimeoutMs: 40, maxRetries: 1, retryDelayMs: 5 });

  let firstAttemptStuck = true;
  const p1 = queue.enqueueTargetPower(150, () => {
    if (firstAttemptStuck) {
      firstAttemptStuck = false;
      return new Promise(() => undefined); // hangs forever -> triggers 40ms timeout!
    }
    writtenWatts.push(150);
    return Promise.resolve();
  }).catch(() => undefined);

  // While p1 is stuck, enqueue 3 rapid targets; only the latest (320W) should be written!
  const p2 = queue.enqueueTargetPower(200, async () => {
    writtenWatts.push(200);
  });
  const p3 = queue.enqueueTargetPower(260, async () => {
    writtenWatts.push(260);
  });
  const p4 = queue.enqueueTargetPower(320, async () => {
    writtenWatts.push(320);
  });
  await Promise.all([p1, p2, p3, p4]);
  assert.deepEqual(writtenWatts, [320]);
  assert.equal(queue.getDroppedTargetsCount(), 3);

  // 4) Parse FTMS 0x80 response codes (Success vs Control Not Permitted)
  const okView = new DataView(new Uint8Array([FTMS_OP_RESPONSE_CODE, FTMS_OP_REQUEST_CONTROL, FTMS_RESULT_SUCCESS]).buffer);
  const okResp = parseFtmsControlPointResponse(okView);
  assert.ok(okResp && okResp.success && !okResp.controlNotPermitted);

  const deniedView = new DataView(new Uint8Array([FTMS_OP_RESPONSE_CODE, FTMS_OP_REQUEST_CONTROL, FTMS_RESULT_CONTROL_NOT_PERMITTED]).buffer);
  const deniedResp = parseFtmsControlPointResponse(deniedView);
  assert.ok(deniedResp && !deniedResp.success && deniedResp.controlNotPermitted);
  assert.equal(deniedResp.errorMessage, CONTROL_NOT_PERMITTED_MESSAGE);

  // 5) WebBluetoothTrainerDevice sets ergControlActive ONLY when Request Control returns 0x01, and shows exact message on 0x05
  let cpListener: ((ev: Event) => void) | null = null;
  let nextControlResultCode = FTMS_RESULT_CONTROL_NOT_PERMITTED;

  const mockControlChar: BleCharacteristicLike = {
    addEventListener: (_ev, cb) => {
      cpListener = cb;
    },
    removeEventListener: () => {
      cpListener = null;
    },
    startNotifications: async () => mockControlChar,
    writeValueWithResponse: async (buf) => {
      const arr = new Uint8Array(buf instanceof ArrayBuffer ? buf : (buf as ArrayBufferView).buffer);
      const opCode = arr[0];
      const respBytes = new Uint8Array([FTMS_OP_RESPONSE_CODE, opCode, nextControlResultCode]);
      const dv = new DataView(respBytes.buffer);
      queueMicrotask(() => {
        cpListener?.({ target: { value: dv } } as unknown as Event);
      });
    },
  };

  const mockBikeDataChar: BleCharacteristicLike = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    startNotifications: async () => mockBikeDataChar,
  };

  const ftmsTrainerDevice: BleDeviceLike = {
    id: 'mock-kickr',
    name: 'Mock KICKR',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    gatt: {
      connected: true,
      connect: async () => ftmsTrainerDevice.gatt!,
      disconnect: () => undefined,
      getPrimaryService: async (uuid) => {
        if (uuid === 0x1826) {
          return {
            getCharacteristic: async (charUuid) =>
              charUuid === 0x2ad2 ? mockBikeDataChar : mockControlChar,
          };
        }
        throw new Error('Service not found');
      },
    },
  };

  const trainer = new WebBluetoothTrainerDevice({ writeTimeoutMs: 250, maxRetries: 1, retryDelayMs: 5 });
  await trainer.attachToDevice(ftmsTrainerDevice, false);
  assert.equal(trainer.getStatus().ergControlActive, false);

  // Control Not Permitted (0x05) -> ergControlActive stays false and exact user message is shown
  const denied = await trainer.requestControl();
  assert.equal(denied, false);
  assert.equal(trainer.getStatus().ergControlActive, false);
  assert.equal(trainer.getStatus().ergControlWarning, CONTROL_NOT_PERMITTED_MESSAGE);

  // Success (0x01) -> ergControlActive flips true and warning clears
  nextControlResultCode = FTMS_RESULT_SUCCESS;
  const granted = await trainer.requestControl();
  assert.equal(granted, true);
  assert.equal(trainer.getStatus().ergControlActive, true);
  assert.equal(trainer.getStatus().ergControlWarning, null);

  // 6) Cycling Power (0x1818) fallback when FTMS (0x1826) is missing
  const cpListenerHolder: { fn: ((ev: Event) => void) | null } = { fn: null };
  const mockCyclingPowerChar: BleCharacteristicLike = {
    addEventListener: (_ev, cb) => {
      cpListenerHolder.fn = cb;
    },
    removeEventListener: () => {
      cpListenerHolder.fn = null;
    },
    startNotifications: async () => mockCyclingPowerChar,
  };

  const cpOnlyDevice: BleDeviceLike = {
    id: 'mock-stages',
    name: 'Stages Power Meter',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    gatt: {
      connected: true,
      connect: async () => cpOnlyDevice.gatt!,
      disconnect: () => undefined,
      getPrimaryService: async (uuid) => {
        if (uuid === 0x1818) {
          return {
            getCharacteristic: async () => mockCyclingPowerChar,
          };
        }
        throw new Error('FTMS service missing');
      },
    },
  };

  const cpTrainer = new WebBluetoothTrainerDevice({ writeTimeoutMs: 250, maxRetries: 1, retryDelayMs: 5 });
  let receivedPower = 0;
  cpTrainer.onTelemetry((t) => {
    receivedPower = t.instantPower;
  });
  await cpTrainer.attachToDevice(cpOnlyDevice, false);
  assert.equal(cpTrainer.getPowerMode(), 'cycling-power');
  assert.equal(cpTrainer.getStatus().status, 'connected');
  assert.equal(cpTrainer.getStatus().ergControlActive, false);

  // Emit a 275W Cycling Power packet
  const cpPkt = new DataView(new ArrayBuffer(4));
  cpPkt.setUint16(0, 0x0000, true);
  cpPkt.setInt16(2, 275, true);
  cpListenerHolder.fn?.({ target: { value: cpPkt } } as unknown as Event);
  assert.equal(receivedPower, 275);
});

test('34. Step 4 – Zero-alloc telemetry ring buffer, wall-clock 1 Hz gap filling, unclamped WorkoutWallClock & O(1) incremental TSS', () => {
  // 1) LiveTelemetryBuffer ring writes, arrival timestamps & 3s rolling average
  const buf = new LiveTelemetryBuffer(3000);
  buf.pushTrainer(200, 88, 34.2, 10_000, 'ble-trainer', false);
  buf.pushHeartRate(142, 10_200);
  buf.pushTrainer(260, 90, 36.1, 11_000, 'ble-trainer', false);
  buf.pushCadence(94, 11_100);
  // Dedicated cadence sensor overrides trainer cadence when connected
  buf.pushTrainer(230, 82, 35.0, 12_000, 'ble-trainer', true);

  assert.equal(buf.instantPower, 230);
  assert.equal(buf.power3sAvg, 230); // avg(200, 260, 230) = 230
  assert.equal(buf.heartRate, 142);
  assert.equal(buf.cadence, 94);
  assert.equal(buf.cadenceSource, 'ble-cadence');
  assert.equal(buf.lastTrainerMs, 12_000);
  assert.equal(buf.lastHrMs, 10_200);
  assert.equal(buf.lastCadenceMs, 11_100);
  assert.equal(buf.getRingCount(), 5);

  const readout: TelemetryRingReadout = { power: 0, heartRate: 0, cadence: 0, speedKmh: 0, timestampMs: 0 };
  assert.equal(buf.readLatest(0, readout), true);
  assert.equal(readout.power, 230);
  assert.equal(readout.timestampMs, 12_000);
  assert.equal(buf.readLatest(4, readout), true);
  assert.equal(readout.power, 200);
  assert.equal(readout.timestampMs, 10_000);

  // 2) RideRecorder wall-clock 1 Hz gap filling across a 5.3 s main-thread stall
  const rec = new RideRecorder();
  const baseTs = 1_760_000_000_000;
  rec.beginSession('w-step4', 'Threshold Test', 250, baseTs, 0, 'Warmup');
  const s0 = rec.recordOnWallClock({
    timestampMs: baseTs,
    dtSec: 1,
    elapsedSec: 1,
    power: 210,
    heartRate: 138,
    cadence: 88,
    speedKmh: 33,
    gradePct: 3,
    stepIndex: 0,
    stepLabel: 'Warmup',
  });
  assert.equal(s0.length, 1);
  assert.equal(s0[0].filled, undefined);

  // Simulate a 5.3-second main-thread stall before the next tick arrives
  const stalledBatch = rec.recordOnWallClock({
    timestampMs: baseTs + 5300,
    dtSec: 5.3,
    elapsedSec: 6.3,
    power: 245,
    heartRate: 148,
    cadence: 92,
    speedKmh: 36,
    gradePct: 6,
    stepIndex: 1,
    stepLabel: 'Interval 1',
  });

  // 4 filled samples (+1s, +2s, +3s, +4s holding 210W) + 1 fresh live sample (+5.3s at 245W)
  assert.equal(stalledBatch.length, 5);
  for (let i = 0; i < 4; i++) {
    assert.equal(stalledBatch[i].filled, true);
    assert.equal(stalledBatch[i].power, 210);
    assert.equal(stalledBatch[i].heartRate, 138);
  }
  assert.equal(stalledBatch[4].filled, undefined);
  assert.equal(stalledBatch[4].power, 245);
  assert.equal(rec.getFilledSampleCount(), 4);
  assert.ok(rec.getMaxSampleGapMs() <= 1400, `Expected max gap <= 1400ms, got ${rec.getMaxSampleGapMs()}`);

  // Intentional 20-second pause must NOT backfill or inflate maxSampleGapMs
  rec.notifyPaused();
  rec.notifyResumed();
  const afterPause = rec.recordOnWallClock({
    timestampMs: baseTs + 25_300,
    dtSec: 1,
    elapsedSec: 7.3,
    power: 220,
    heartRate: 130,
    cadence: 86,
    speedKmh: 34,
    gradePct: 3,
    stepIndex: 1,
    stepLabel: 'Interval 1',
  });
  assert.equal(afterPause.length, 1);
  assert.equal(afterPause[0].filled, undefined);
  assert.ok(rec.getMaxSampleGapMs() <= 1400);

  // 3) WorkoutWallClock: no 2s clamp, pause accounting, and resumeGapSec reporting
  const clock = new WorkoutWallClock();
  clock.load(1800, 0);
  clock.start(100_000);
  let p = clock.poll(101_000);
  assert.equal(p.elapsedSec, 1);
  assert.equal(p.resumeGapSec, 0);

  // 12-second tab sleep / CPU freeze: advances full 12 s without clamping to 2 s
  p = clock.poll(113_000);
  assert.equal(p.elapsedSec, 13);
  assert.equal(p.dtSec, 12);
  assert.equal(p.resumeGapSec, 12);

  // Pause for 30 seconds -> elapsed must stay frozen at 13 s when resumed
  clock.pause(113_000);
  clock.start(143_000);
  p = clock.poll(145_000);
  assert.equal(p.elapsedSec, 15);
  assert.equal(clock.getAccumulatedPausedMs(), 30_000);

  // 4) IncrementalTssTracker matches batch calculateLiveTss exactly, and RideHistoryBuffer tracks averages
  const tssTracker = new IncrementalTssTracker();
  const histBuf = new RideHistoryBuffer();
  const samplePowers: number[] = [];

  for (let sec = 1; sec <= 90; sec++) {
    const w = sec <= 25 ? 160 : sec <= 60 ? 290 : 195;
    samplePowers.push(w);
    tssTracker.pushPower(w);
    histBuf.push(sec, w, 140 + (sec % 15), 250, 88);

    if (sec === 10 || sec === 29 || sec === 30 || sec === 60 || sec === 90) {
      assert.equal(
        tssTracker.getLiveTss(250),
        calculateLiveTss(samplePowers, 250),
        `Incremental TSS mismatch at sec=${sec}`
      );
    }
  }

  assert.equal(histBuf.length, 90);
  assert.equal(histBuf.peakPower, 290);
  assert.ok(histBuf.getAvgPower() > 200);
  assert.ok(histBuf.getAvgHeartRate() >= 140);
});

test('35. Step 5 – Hardware quality auto-detection, ordered GraphicsGovernor degradation, longtask triggers, mid-interval upgrade lock & Low 30 fps cap', () => {
  // 1) Auto-detection across phone, tablet, high-end desktop, and slow CPU benchmark
  const phone = detectRecommendedQuality({
    isTouchDevice: true,
    screenMinDim: 390,
    hardwareConcurrency: 4,
    deviceMemoryGb: 4,
    benchmarkMs: 12,
  });
  assert.equal(phone.quality, 'low');
  assert.equal(phone.isCompactPhone, true);

  const tablet = detectRecommendedQuality({
    isTouchDevice: true,
    screenMinDim: 820,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
    benchmarkMs: 8,
  });
  assert.equal(tablet.quality, 'medium');
  assert.equal(tablet.isCompactPhone, false);

  const desktop = detectRecommendedQuality({
    isTouchDevice: false,
    screenMinDim: 1080,
    hardwareConcurrency: 12,
    deviceMemoryGb: 16,
    benchmarkMs: 3.5,
  });
  assert.equal(desktop.quality, 'high');

  const throttledDesktop = detectRecommendedQuality({
    isTouchDevice: false,
    screenMinDim: 1440,
    hardwareConcurrency: 8,
    deviceMemoryGb: 16,
    benchmarkMs: 32,
  });
  assert.equal(throttledDesktop.quality, 'low');

  // 2) Low quality enforces 30 fps cap, DPR 1.0, and post-FX off out of the box
  const lowCfg = getEffectiveRenderConfig('low', 0, false);
  assert.equal(lowCfg.fpsCap, 30);
  assert.equal(lowCfg.dprMax, 1);
  assert.equal(lowCfg.bloom, false);
  assert.equal(lowCfg.chromaticAberration, false);

  // 3) Ordered degradation ladder: DPR -> chromaticAberration -> bloom -> scenery -> fpsCap30
  assert.deepEqual([...DEGRADATION_ORDER], [
    'dpr',
    'chromaticAberration',
    'bloom',
    'scenery',
    'fpsCap30',
  ]);

  const gov = new GraphicsGovernor({
    degradeCooldownMs: 1000,
    upgradeHoldMs: 2000,
    longTaskWindowMs: 3000,
    longTaskTriggerCount: 2,
    frameBudget60Ms: 22,
  });
  gov.setBaseQuality('high');

  let now = 10_000;
  // Warm up EMA above 22 ms budget, then step through each degradation stage strictly in order
  for (let w = 0; w < 6; w++) {
    now += 40;
    gov.recordFrame(34, now, { isMidInterval: true });
  }
  const observedStages: number[] = [];
  for (let step = 1; step <= 5; step++) {
    if (step > 1) {
      now += 1050;
      gov.recordFrame(34, now, { isMidInterval: true });
    }
    observedStages.push(gov.getStage());
    const cfg = gov.getConfig(false);
    if (step === 1) {
      assert.equal(cfg.dprMax, 1.0);
      assert.equal(cfg.chromaticAberration, true);
      assert.equal(cfg.bloom, true);
      assert.equal(cfg.sceneryScale, 1.0);
      assert.equal(cfg.fpsCap, 60);
    } else if (step === 2) {
      assert.equal(cfg.chromaticAberration, false);
      assert.equal(cfg.bloom, true);
    } else if (step === 3) {
      assert.equal(cfg.bloom, false);
      assert.equal(cfg.sceneryScale, 1.0);
    } else if (step === 4) {
      assert.equal(cfg.sceneryScale, 0.5);
      assert.equal(cfg.fpsCap, 60);
    } else if (step === 5) {
      assert.equal(cfg.fpsCap, 30);
    }
  }
  assert.deepEqual(observedStages, [1, 2, 3, 4, 5]);

  // 4) Mid-interval upgrade lock: fast frames MUST NEVER raise quality while isMidInterval is true
  for (let f = 0; f < 80; f++) {
    now += 100;
    gov.recordFrame(8, now, { isMidInterval: true });
  }
  assert.equal(gov.getStage(), 5, 'Governor must never raise quality mid-interval');

  // 5) Once idle / Z1 recovery (isMidInterval: false), sustained fast frames step back up cleanly
  for (let f = 0; f < 40; f++) {
    now += 100;
    gov.recordFrame(8, now, { isMidInterval: false });
  }
  assert.ok(gov.getStage() < 5, `Expected governor to recover outside interval, got stage ${gov.getStage()}`);

  // 6) PerformanceObserver longtask trigger steps down even when EMA frame time looks normal
  const ltGov = new GraphicsGovernor({ degradeCooldownMs: 500, longTaskTriggerCount: 2 });
  ltGov.setBaseQuality('high');
  ltGov.recordLongTask(75, 50_000);
  ltGov.recordLongTask(82, 50_200);
  ltGov.recordFrame(15, 50_300, { isMidInterval: true });
  assert.equal(ltGov.getStage(), 1);
  assert.equal(ltGov.getDiagnostics().longTaskCount, 2);
});

test('36. Step 6 – GPU road shader profile uniform packing (zero alloc) and unified sky/sun/stars shader parameters', () => {
  // 1) Profile uniform array matches ROAD_SEGMENTS + 1 and reuses exact Vector4 instances in-place
  const profile = createRoadProfileUniformArray();
  assert.equal(profile.length, ROAD_PROFILE_COUNT);
  assert.equal(ROAD_PROFILE_COUNT, ROAD_SEGMENTS + 1);
  const firstRef = profile[0];
  const lastRef = profile[ROAD_PROFILE_COUNT - 1];

  const rt = createWorldRuntime();
  rt.distance = 245.5;
  rt.freeRideTerrain = createFreeRideTerrain(1337);
  rt.gpsRoute = compileGpsRoute('bike-line-art', 'Single-Line Bike', BIKE_LINE_ART_POINTS, 22000);
  updateRoadCurveLut(rt);

  packRoadProfileUniforms(rt, profile);

  // Confirm zero object replacement (in-place mutation)
  assert.equal(profile[0], firstRef);
  assert.equal(profile[ROAD_PROFILE_COUNT - 1], lastRef);

  // Every packed vec4 must match sampleRoadAtZ (x, y, slopeX, slopeY) bit-for-bit
  const expected = { x: 0, y: 0, slopeX: 0, slopeY: 0 };
  for (let i = 0; i < ROAD_PROFILE_COUNT; i++) {
    sampleRoadAtZ(
      rt.distance,
      ROAD_SEGMENT_Z[i],
      expected,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain
    );
    assert.ok(Math.abs(profile[i].x - expected.x) < 1e-6);
    assert.ok(Math.abs(profile[i].y - expected.y) < 1e-6);
    assert.ok(Math.abs(profile[i].z - expected.slopeX) < 1e-6);
    assert.ok(Math.abs(profile[i].w - expected.slopeY) < 1e-6);
  }

  // 2) Unified sky/sun/stars shader exposes distinct shader index and valid sun framing for all 4 themes
  const themes = ['neon-city', 'palm-grove', 'cloud-horizon', 'causeway-embankment'] as const;
  const seenIndices = new Set<number>();
  for (const theme of themes) {
    const p = getUnifiedSkyThemeParams(theme);
    seenIndices.add(p.shaderIndex);
    assert.ok(p.sunBaseElev > 0.05 && p.sunBaseElev < 0.3);
    assert.ok(p.sunAngularRadius > 0.1 && p.sunAngularRadius < 0.4);
    assert.ok(p.haloColorHex.startsWith('#') && p.haloColorHex.length === 7);
  }
  assert.equal(seenIndices.size, 4);
});

test('37. Step 7 & Final Acceptance – Strava upload auth guard + 60-minute throttled ride with forced reload recovery, <=1.5s max gap, <=250ms ERG latency & valid FIT', async () => {
  // 1) Strava upload endpoint guard: shared-secret mode
  const noSecretRes = verifyStravaUploadAccess({
    providedSecret: undefined,
    configuredSecret: 'neon-peloton-secret-42',
    remoteAddress: '127.0.0.1',
    hostHeader: 'localhost:3000',
    forwardedForHeader: undefined,
  });
  assert.equal(noSecretRes.allowed, false);
  assert.equal(noSecretRes.statusCode, 401);
  assert.equal(noSecretRes.requiresSecret, true);

  const wrongSecretRes = verifyStravaUploadAccess({
    providedSecret: 'wrong-secret',
    configuredSecret: 'neon-peloton-secret-42',
    remoteAddress: '203.0.113.10',
    hostHeader: 'trainer.example.com',
    forwardedForHeader: '203.0.113.10',
  });
  assert.equal(wrongSecretRes.allowed, false);
  assert.equal(wrongSecretRes.statusCode, 401);

  const validSecretRes = verifyStravaUploadAccess({
    providedSecret: 'neon-peloton-secret-42',
    configuredSecret: 'neon-peloton-secret-42',
    remoteAddress: '203.0.113.10',
    hostHeader: 'trainer.example.com',
    forwardedForHeader: '203.0.113.10',
  });
  assert.equal(validSecretRes.allowed, true);
  assert.equal(validSecretRes.statusCode, 200);

  // 2) Strava upload endpoint guard: localhost-only fallback when STRAVA_UPLOAD_SECRET is unset
  const localOk = verifyStravaUploadAccess({
    providedSecret: undefined,
    configuredSecret: '',
    remoteAddress: '::ffff:127.0.0.1',
    hostHeader: 'localhost:3000',
    forwardedForHeader: undefined,
  });
  assert.equal(localOk.allowed, true);
  assert.equal(localOk.statusCode, 200);

  const remoteBlocked = verifyStravaUploadAccess({
    providedSecret: undefined,
    configuredSecret: '',
    remoteAddress: '198.51.100.24',
    hostHeader: 'trainer.example.com',
    forwardedForHeader: undefined,
  });
  assert.equal(remoteBlocked.allowed, false);
  assert.equal(remoteBlocked.statusCode, 403);

  const proxiedBlocked = verifyStravaUploadAccess({
    providedSecret: undefined,
    configuredSecret: '',
    remoteAddress: '127.0.0.1',
    hostHeader: 'localhost:3000',
    forwardedForHeader: '203.0.113.99, 127.0.0.1',
  });
  assert.equal(proxiedBlocked.allowed, false);
  assert.equal(proxiedBlocked.statusCode, 403);

  // 3) Full 60-minute (3600 s) acceptance ride under 4x CPU throttle stalls & mid-ride tab reload
  const ftp = 260;
  const stepDurationSec = 300; // 12 x 5-min steps = 3600 s
  const stepTargets = [
    { label: 'Warmup Z2', pct: 0.65 },
    { label: 'Tempo Z3', pct: 0.82 },
    { label: 'Threshold Z4', pct: 0.98 },
    { label: 'Recovery Z1', pct: 0.5 },
    { label: 'VO2 Max Z5', pct: 1.12 },
    { label: 'Recovery Z1', pct: 0.5 },
    { label: 'Threshold Z4', pct: 1.0 },
    { label: 'Tempo Z3', pct: 0.84 },
    { label: 'VO2 Max Z5', pct: 1.15 },
    { label: 'Recovery Z1', pct: 0.52 },
    { label: 'Threshold Z4', pct: 0.96 },
    { label: 'Cooldown Z1', pct: 0.48 },
  ];

  const t0 = Date.UTC(2026, 10, 28, 8, 0, 0);
  const clock = new WorkoutWallClock();
  clock.load(3600, 0);
  clock.start(t0);

  const telemetry = new LiveTelemetryBuffer(3000);
  const ergQueue = new CoalescingErgQueue({ writeTimeoutMs: 250, maxRetries: 2, retryDelayMs: 5 });
  const governor = new GraphicsGovernor({
    degradeCooldownMs: 1000,
    upgradeHoldMs: 5000,
    frameBudget60Ms: 22,
    longTaskTriggerCount: 2,
  });
  governor.setBaseQuality('high');

  let recorder = new RideRecorder();
  recorder.beginSession('accept-60m', '60m Acceptance Block', ftp, t0, 0, stepTargets[0].label, {
    activityName: '60m Acceptance Block - Neon City',
    sceneryName: 'Neon City',
    sessionId: 'sess-accept-60m',
  });

  type DeltaPayload = NonNullable<ReturnType<RideRecorder['extractCheckpointDelta']>>;
  const chunks: NonNullable<DeltaPayload['chunk']>[] = [];
  let latestMeta: DeltaPayload['meta'] | null = null;
  let lastStepIndex = -1;
  let maxErgLatencyMs = 0;
  let ergWritesCount = 0;
  let reloadedOnce = false;

  // Simulate wall-clock ticks across 3600 s, injecting 4 s main-thread stalls every 120 s
  let elapsedSimSec = 0;
  while (elapsedSimSec < 3600) {
    const isStall = elapsedSimSec > 0 && elapsedSimSec % 120 === 0;
    const tickJumpSec = isStall ? 4 : 1;
    elapsedSimSec = Math.min(3600, elapsedSimSec + tickJumpSec);
    const nowMs = t0 + elapsedSimSec * 1000;

    const polled = clock.poll(nowMs);
    const stepIndex = Math.min(stepTargets.length - 1, Math.floor((polled.elapsedSec - 1) / stepDurationSec));
    const step = stepTargets[Math.max(0, stepIndex)];
    const targetWatts = Math.round(ftp * step.pct);

    // Feed BLE telemetry into zero-alloc ring buffer
    telemetry.pushTrainer(targetWatts, 90, powerToSpeedKmh(targetWatts), nowMs, 'ble-trainer', false);
    telemetry.pushHeartRate(130 + Math.round(step.pct * 35), nowMs);

    // Trigger ERG write on every step transition and verify <= 250 ms latency
    if (stepIndex !== lastStepIndex) {
      lastStepIndex = stepIndex;
      const writeStart = performance.now();
      await ergQueue.enqueueTargetPower(targetWatts, async () => {
        // Fast async BLE write acknowledgement (~1 ms)
        await Promise.resolve();
      });
      const writeLatencyMs = performance.now() - writeStart;
      if (writeLatencyMs > maxErgLatencyMs) maxErgLatencyMs = writeLatencyMs;
      ergWritesCount += 1;
    }

    // Feed 4x CPU throttle pressure to the GraphicsGovernor
    if (isStall) {
      governor.recordLongTask(85, nowMs);
      governor.recordLongTask(92, nowMs + 50);
    }
    governor.recordFrame(isStall ? 68 : 36, nowMs, { isMidInterval: step.pct >= 0.8 });

    // Sample recorder on wall-clock seconds (automatically backfills 4 s stalls at 1 Hz)
    recorder.recordOnWallClock({
      timestampMs: nowMs,
      dtSec: polled.dtSec,
      elapsedSec: polled.elapsedSec,
      power: telemetry.instantPower,
      heartRate: telemetry.heartRate,
      cadence: telemetry.cadence,
      speedKmh: telemetry.speedKmh,
      gradePct: step.pct >= 1.0 ? 7 : 2,
      stepIndex,
      stepLabel: step.label,
    });

    // Periodic append-only IndexedDB checkpoint every ~7 s
    if (recorder.shouldCheckpoint(nowMs, CHECKPOINT_INTERVAL_MS)) {
      const delta = recorder.extractCheckpointDelta({
        rideMode: 'workout',
        sceneryTheme: 'neon-city',
        visitedSceneries: ['neon-city'],
        elapsedSec: polled.elapsedSec,
        freeRideZone: 2,
        freeRideOffsetWatts: 0,
        nowMs,
      });
      if (delta?.chunk) {
        chunks.push(delta.chunk);
        latestMeta = delta.meta;
      }
    }

    // Simulate forced browser tab reload at the 30-minute mark (t = 1805 s)
    if (!reloadedOnce && elapsedSimSec >= 1805) {
      reloadedOnce = true;
      assert.ok(
        recorder.getMaxSampleGapMs() <= 1500,
        `Expected pre-reload max sample gap <= 1500 ms, got ${recorder.getMaxSampleGapMs()} ms`
      );
      // Flush final pre-crash delta just before forced reload (simulating pagehide/checkpoint)
      const preReloadDelta = recorder.extractCheckpointDelta({
        rideMode: 'workout',
        sceneryTheme: 'neon-city',
        visitedSceneries: ['neon-city'],
        elapsedSec: polled.elapsedSec,
        freeRideZone: 2,
        freeRideOffsetWatts: 0,
        nowMs,
      });
      if (preReloadDelta?.chunk) {
        chunks.push(preReloadDelta.chunk);
        latestMeta = preReloadDelta.meta;
      }

      assert.ok(latestMeta, 'Expected checkpoint metadata before forced reload');
      const recovered = assembleRecoveryFromChunks(latestMeta, chunks);
      const freshRecorder = new RideRecorder();
      freshRecorder.restoreFromRecovery(recovered, null);
      recorder = freshRecorder;
    }
  }

  assert.ok(
    recorder.getMaxSampleGapMs() <= 1500,
    `Expected post-reload max sample gap <= 1500 ms, got ${recorder.getMaxSampleGapMs()} ms`
  );

  const finalRide = recorder.finalize(t0 + 3600 * 1000);
  assert.ok(finalRide, 'Final 60-minute ride should finalize cleanly');
  assert.ok(finalRide.records.length >= 3590, `Expected ~3600 1 Hz records, got ${finalRide.records.length}`);
  assert.equal(finalRide.laps.length, 12, 'All 12 workout steps should be preserved as laps across reload');

  // Verify no recorded gap > 1.5 s across the entire 60-minute ride
  let maxRecordedGapMs = 0;
  for (let i = 1; i < finalRide.records.length; i++) {
    const gap = finalRide.records[i].timestampMs - finalRide.records[i - 1].timestampMs;
    if (gap > maxRecordedGapMs) maxRecordedGapMs = gap;
  }
  assert.ok(
    maxRecordedGapMs <= 1500,
    `Expected max recorded gap <= 1500 ms across 60-min ride, got ${maxRecordedGapMs} ms`
  );

  // Verify every step change wrote ERG within 250 ms
  assert.equal(ergWritesCount, 12);
  assert.ok(maxErgLatencyMs <= 250, `Expected ERG write latency <= 250 ms, got ${maxErgLatencyMs.toFixed(2)} ms`);

  // Verify GraphicsGovernor lowered quality under 4x CPU throttle without affecting ride integrity
  assert.ok(
    governor.getStage() >= 3,
    `Expected GraphicsGovernor to degrade >= stage 3 under 4x throttle, got stage ${governor.getStage()}`
  );

  // Verify valid Garmin .FIT binary export after reload recovery
  const fitBytes = encodeRideToFit(finalRide);
  const fitVerification = verifyFitBinary(fitBytes);
  assert.equal(fitVerification.validHeaderSignature, true);
  assert.equal(fitVerification.headerCrcValid, true);
  assert.equal(fitVerification.fileCrcValid, true);
  assert.equal(fitVerification.messageCountsByGlobalNum[19], 12);
  assert.equal(fitVerification.messageCountsByGlobalNum[20], finalRide.records.length);
});

test('38. GitHub workouts folder tree, nested sub-folders, strict folder isolation, last-started home workout & Last Ridden DDMMYYYY', () => {
  // 1) Load every .zwo file from /workouts/ on disk and parse via parseWorkoutFilesMap
  const walkZwo = (dir: string, root: string, acc: Record<string, string>) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walkZwo(full, root, acc);
      } else if (ent.name.toLowerCase().endsWith('.zwo')) {
        const rel = '/' + path.relative(root, full).replace(/\\/g, '/');
        acc[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };

  const repoRoot = process.cwd();
  const zwoMap: Record<string, string> = {};
  walkZwo(path.join(repoRoot, 'workouts'), repoRoot, zwoMap);

  const repoWorkouts = parseWorkoutFilesMap(zwoMap, 'repo');
  assert.equal(repoWorkouts.length, 48, `Expected all 48 GitHub workouts to parse, got ${repoWorkouts.length}`);

  const allLibrary = [...BUILT_IN_WORKOUTS, ...repoWorkouts];

  // 2) Root folder listing MUST show TTTuneUp (38) and vo2 (6) folders and ONLY root workouts (4 built-in + 4 repo = 8)
  const rootListing = getFolderListing(allLibrary, '');
  assert.equal(rootListing.workouts.length, 8);
  assert.deepEqual(
    rootListing.subfolders.map((f) => ({ name: f.name, count: f.workoutCount })),
    [
      { name: 'TTTuneUp', count: 38 },
      { name: 'vo2', count: 6 },
    ]
  );
  // Workouts inside TTTuneUp or vo2 must NEVER appear in the root workout list
  assert.equal(
    rootListing.workouts.some((w) => w.folderPath === 'TTTuneUp' || w.folderPath === 'vo2'),
    false
  );

  // 3) Opening TTTuneUp shows only its 38 workouts; opening vo2 shows only its 6 workouts
  const ttListing = getFolderListing(allLibrary, 'TTTuneUp');
  assert.equal(ttListing.workouts.length, 38);
  assert.equal(ttListing.subfolders.length, 0);

  const vo2Listing = getFolderListing(allLibrary, 'vo2');
  assert.equal(vo2Listing.workouts.length, 6);
  assert.equal(vo2Listing.subfolders.length, 0);

  // 4) Nested sub-folders: a folder can contain both sub-folders and multiple workouts
  const nestedWorkout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'custom-nested-1', {
    folderPath: 'TTTuneUp/Week 1/Day 1',
    isCustom: true,
  });
  const nestedListingRoot = getFolderListing([...allLibrary, nestedWorkout], 'TTTuneUp', [
    'TTTuneUp/Week 2',
  ]);
  assert.equal(nestedListingRoot.workouts.length, 38);
  assert.deepEqual(
    nestedListingRoot.subfolders.map((f) => ({
      name: f.name,
      path: f.path,
      workouts: f.workoutCount,
      subfolders: f.subfolderCount,
    })),
    [
      { name: 'Week 1', path: 'TTTuneUp/Week 1', workouts: 1, subfolders: 1 },
      { name: 'Week 2', path: 'TTTuneUp/Week 2', workouts: 0, subfolders: 0 },
    ]
  );
  assert.deepEqual(getFolderBreadcrumbs('TTTuneUp/Week 1/Day 1'), [
    { name: 'All Folders', path: '' },
    { name: 'TTTuneUp', path: 'TTTuneUp' },
    { name: 'Week 1', path: 'TTTuneUp/Week 1' },
    { name: 'Day 1', path: 'TTTuneUp/Week 1/Day 1' },
  ]);
  assert.equal(getParentFolderPath('TTTuneUp/Week 1/Day 1'), 'TTTuneUp/Week 1');
  assert.equal(getParentFolderPath('TTTuneUp'), '');

  // Search inside a folder finds nested workouts while normal browse keeps folder isolation
  const searchInTt = filterWorkoutsForLibrary([...allLibrary, nestedWorkout], {
    currentFolderPath: 'TTTuneUp',
    query: 'HIIT30/15',
    selectedTag: 'All',
  });
  assert.equal(searchInTt.isSearching, true);
  assert.equal(searchInTt.workouts.some((w) => w.id === 'custom-nested-1'), true);

  // 5) Previous workout started resolves as the Home Screen active workout
  const gorby = repoWorkouts.find((w) => w.name.toLowerCase().includes('gorby'))!;
  assert.ok(gorby);
  assert.equal(resolveInitialActiveWorkout(allLibrary, gorby.id).id, gorby.id);
  assert.equal(resolveInitialActiveWorkout(allLibrary, 'non-existent-id').id, allLibrary[0].id);

  // 6) Last Ridden: DD-MM-YYYY formatting & backfill from SavedRide history
  const sampleDate = new Date(2026, 10, 5, 14, 30, 0).getTime(); // 05 Nov 2026
  assert.equal(formatLastRiddenDate(sampleDate), '05-11-2026');
  assert.equal(formatLastRiddenLabel(sampleDate), 'Last Ridden: 05-11-2026');
  assert.equal(formatLastRiddenLabel(null), 'Last Ridden: Never');

  const olderTs = new Date(2026, 9, 12, 8, 0, 0).getTime();
  const newerTs = new Date(2026, 10, 28, 9, 15, 0).getTime();
  const merged = mergeLastRiddenFromSavedRides(
    { [gorby.id]: olderTs },
    [
      { workoutId: gorby.id, workoutName: gorby.name, startTimeMs: newerTs },
      { workoutId: 'freeride-session', workoutName: 'Free Ride', startTimeMs: newerTs },
    ],
    allLibrary
  );
  assert.equal(merged[gorby.id], newerTs);
  assert.equal(formatLastRiddenLabel(merged[gorby.id]), 'Last Ridden: 28-11-2026');
  assert.equal(merged['freeride-session'], undefined);
});

test('Tight Fairmont hairpins reach 30-degree road banking with correct sign and packed shader uniforms', () => {
  // Exact 30° banking constant
  assert.ok(Math.abs(MAX_BANK_ANGLE_RAD - Math.PI / 6) < 1e-6);

  // Straight road -> 0° bank
  assert.equal(computeRoadBankAngle(0), 0);

  // Right turn (curvature > 0) -> negative Z roll (outer left edge rises, inner right edge dips)
  const rightHairpinBank = computeRoadBankAngle(MAX_IN_GAME_CURVATURE);
  assert.ok(
    Math.abs(rightHairpinBank + MAX_BANK_ANGLE_RAD) < 1e-4,
    `Expected -30° (-${MAX_BANK_ANGLE_RAD.toFixed(4)} rad) on tight right hairpin, got ${rightHairpinBank.toFixed(4)}`
  );

  // Left turn (curvature < 0) -> positive Z roll (outer right edge rises, inner left edge dips)
  const leftHairpinBank = computeRoadBankAngle(-MAX_IN_GAME_CURVATURE);
  assert.ok(
    Math.abs(leftHairpinBank - MAX_BANK_ANGLE_RAD) < 1e-4,
    `Expected +30° (+${MAX_BANK_ANGLE_RAD.toFixed(4)} rad) on tight left hairpin, got ${leftHairpinBank.toFixed(4)}`
  );

  // Circuit de Monaco includes the Fairmont Hairpin -> verify tight curvature and strong banking in curve LUT
  const monaco = buildActiveGpsRoute({ presetId: 'f1-monaco', targetDistanceKm: 15 });
  assert.ok(monaco);
  assert.equal(monaco.closedLoop, true);
  assert.ok(Math.abs(monaco.totalLengthM - 3337) < 2, `Expected 3337 m Monaco lap, got ${monaco.totalLengthM}`);

  let peakAbsK = 0;
  let peakDist = 0;
  for (let d = 0; d < monaco.totalLengthM; d += 5) {
    const absK = Math.abs(sampleCompiledRouteCurvature(monaco, d));
    if (absK > peakAbsK) {
      peakAbsK = absK;
      peakDist = d;
    }
  }
  assert.ok(
    peakAbsK >= 0.055,
    `Expected Monaco Fairmont Hairpin peak curvature >= 0.055 rad/m, got ${peakAbsK.toFixed(4)}`
  );

  const rt = createWorldRuntime();
  rt.gpsRoute = monaco;
  rt.distance = peakDist;
  updateRoadCurveLut(rt);
  assert.equal(rt.curveLutReady, true);

  const bankAtApex = sampleRoadBankAtZ(rt.distance, 0, rt);
  assert.ok(
    Math.abs(bankAtApex) >= (20 * Math.PI) / 180 && Math.abs(bankAtApex) <= MAX_BANK_ANGLE_RAD + 1e-4,
    `Expected strong 20°–30° banking at Fairmont Hairpin apex, got ${(Math.abs(bankAtApex) * 180 / Math.PI).toFixed(1)}°`
  );

  const bankUniforms = createRoadBankUniformArray();
  packRoadBankUniforms(rt, bankUniforms, ROAD_SEGMENT_Z);
  assert.equal(bankUniforms.length, ROAD_PROFILE_COUNT);
  for (let i = 0; i < bankUniforms.length; i++) {
    assert.ok(Number.isFinite(bankUniforms[i]));
    assert.ok(Math.abs(bankUniforms[i]) <= MAX_BANK_ANGLE_RAD + 1e-4);
  }

  // Verify smoothed bank LUT has low curvature/second-difference (no wavy road ribbon oscillation)
  let maxSecondDiff = 0;
  for (let i = 1; i < rt.curveLutBank.length - 1; i++) {
    const d2 = Math.abs(
      rt.curveLutBank[i - 1] - 2 * rt.curveLutBank[i] + rt.curveLutBank[i + 1]
    );
    if (d2 > maxSecondDiff) maxSecondDiff = d2;
  }
  assert.ok(
    maxSecondDiff < (2.5 * Math.PI) / 180,
    `Expected smooth non-wavy bank LUT (max second-diff < 2.5°), got ${(maxSecondDiff * 180 / Math.PI).toFixed(2)}°`
  );
});

test('GPS Art routes are organized into 3 categories (Real World, GPS Line Art with 12 new drawings, F1 Tracks) and compile 1:1', () => {
  assert.deepEqual(
    GPS_ROUTE_CATEGORIES.map((c) => c.id),
    ['real-world', 'gps-line-art', 'f1-tracks']
  );

  // Real World Routes: Ura-shima Loop + 3 Iconic Real-World Climbs + Imported GPX/TCX Route
  const realWorld = getGpsRoutePresetsByCategory('real-world');
  assert.deepEqual(realWorld.map((r) => r.id), [
    'urashima-loop',
    'box-hill-climb',
    'alpe-dhuez',
    'mont-ventoux',
    'custom-gpx',
  ]);
  assert.equal(getGpsRouteCategory('urashima-loop'), 'real-world');
  assert.equal(getGpsRouteCategory('custom-gpx'), 'real-world');
  assert.equal(buildActiveGpsRoute({ presetId: 'urashima-loop', targetDistanceKm: 15 }), null);
  assert.equal(buildActiveGpsRoute({ presetId: 'custom-gpx', targetDistanceKm: 15 }), null);

  // GPS Line Art: Original Single-Line Bike + all 12 attached line drawings + Custom upload
  assert.equal(BUILT_IN_LINE_ART_ROUTES.length, 13);
  const lineArtPresets = getGpsRoutePresetsByCategory('gps-line-art');
  assert.equal(lineArtPresets.length, 14); // 13 built-in + custom-drawing
  assert.equal(lineArtPresets[0].id, 'bike-line-art');
  assert.equal(lineArtPresets[lineArtPresets.length - 1].id, 'custom-drawing');

  for (const art of BUILT_IN_LINE_ART_ROUTES) {
    assert.equal(isValidGpsRoutePresetId(art.id), true);
    assert.equal(getGpsRouteCategory(art.id), 'gps-line-art');
    const preview = getGpsRoutePreviewPoints(art.id, []);
    assert.ok(preview && preview.length >= 40, `Expected dense preview points for ${art.id}`);
    const compiled = buildActiveGpsRoute({ presetId: art.id, targetDistanceKm: 12 });
    assert.ok(compiled, `Expected compiled route for ${art.id}`);
    assert.ok(Math.abs(compiled.totalLengthM - 12000) < 5);
    const startGps = sampleCompiledRouteGps(compiled, 0);
    const midGps = sampleCompiledRouteGps(compiled, 6000);
    const endGps = sampleCompiledRouteGps(compiled, 12000);
    assert.ok(Number.isFinite(startGps.latDeg) && Number.isFinite(startGps.lonDeg));
    assert.ok(Number.isFinite(midGps.latDeg) && Number.isFinite(midGps.lonDeg));
    assert.ok(Number.isFinite(endGps.latDeg) && Number.isFinite(endGps.lonDeg));
  }

  // F1 Tracks: Monaco, Spa, Suzuka, Silverstone, Monza
  assert.equal(F1_TRACK_ROUTES.length, 5);
  const f1Presets = getGpsRoutePresetsByCategory('f1-tracks');
  assert.deepEqual(
    f1Presets.map((r) => r.id),
    ['f1-monaco', 'f1-spa', 'f1-suzuka', 'f1-silverstone', 'f1-monza']
  );

  for (const track of F1_TRACK_ROUTES) {
    assert.equal(isValidGpsRoutePresetId(track.id), true);
    assert.equal(getGpsRouteCategory(track.id), 'f1-tracks');
    const compiled = buildActiveGpsRoute({ presetId: track.id, targetDistanceKm: 15 });
    assert.ok(compiled);
    assert.equal(compiled.closedLoop, true);
    assert.ok(Math.abs(compiled.totalLengthM - track.lapDistanceKm * 1000) < 2);
    // Closed loop wraps seamlessly past 1 full lap
    const lap0 = sampleCompiledRouteGps(compiled, 250);
    const lap1 = sampleCompiledRouteGps(compiled, compiled.totalLengthM + 250);
    assert.ok(Math.abs(lap0.latDeg - lap1.latDeg) < 1e-6);
    assert.ok(Math.abs(lap0.lonDeg - lap1.lonDeg) < 1e-6);
  }

  assert.equal(isValidGpsRoutePresetId('invalid-route-xyz'), false);
});

test('In-game weather cycle transitions smoothly through Clear -> Fog -> Rain -> Storm -> Clear with waves & lightning', () => {
  assert.equal(WEATHER_MODE_OPTIONS.length, 5);
  assert.equal(WEATHER_CYCLE_SCHEDULE.length, 4);

  // Verify deterministic phase schedule resolution
  assert.equal(resolveWeatherPhaseAtTime('cycle', 0), 'clear');
  assert.equal(resolveWeatherPhaseAtTime('cycle', 60), 'fog');
  assert.equal(resolveWeatherPhaseAtTime('cycle', 110), 'rain');
  assert.equal(resolveWeatherPhaseAtTime('cycle', 170), 'storm');
  assert.equal(resolveWeatherPhaseAtTime('cycle', 210), 'clear'); // wraps cleanly after 205s cycle

  // Step through a full weather cycle and verify smooth transitions + storm lightning flashes
  const weather = createWeatherRuntimeState();
  const seenPhases = new Set<string>();
  let maxFog = 0;
  let maxRain = 0;
  let maxWave = 0;
  let maxLightning = 0;
  let maxClouds = 0;

  for (let i = 0; i < 2300; i++) {
    stepWeatherRuntime(weather, 'cycle', 0.1);
    seenPhases.add(weather.current.phase);
    if (weather.current.fogFactor > maxFog) maxFog = weather.current.fogFactor;
    if (weather.current.rainIntensity > maxRain) maxRain = weather.current.rainIntensity;
    if (weather.current.waveAmplitude > maxWave) maxWave = weather.current.waveAmplitude;
    if (weather.current.lightningFlash > maxLightning) maxLightning = weather.current.lightningFlash;
    if (weather.current.cloudCover > maxClouds) maxClouds = weather.current.cloudCover;
  }

  assert.deepEqual([...seenPhases].sort(), ['clear', 'fog', 'rain', 'storm']);
  assert.ok(maxFog > 0.75, `Expected strong coastal fog, got ${maxFog}`);
  assert.ok(maxRain > 0.85, `Expected heavy storm rain, got ${maxRain}`);
  assert.ok(maxWave > 0.75, `Expected high wind-driven waves, got ${maxWave}`);
  assert.ok(maxClouds > 0.85, `Expected dense storm clouds, got ${maxClouds}`);
  assert.ok(maxLightning > 0.5, `Expected lightning flash trigger during storm, got ${maxLightning}`);

  // Manual override to 'clear' smoothly clears all storm effects
  for (let i = 0; i < 80; i++) {
    stepWeatherRuntime(weather, 'clear', 0.1);
  }
  assert.equal(weather.current.phase, 'clear');
  assert.ok(weather.current.rainIntensity < 0.05);
  assert.ok(weather.current.fogFactor < 0.05);
  assert.ok(weather.current.stormDarkness < 0.05);
});

test('Settings Weather Control Panel toggles Clear, Fog, Rain, Wind, Lightning, and Storm Clouds independently and in layers', () => {
  // All 6 requested controls exist in exact order
  assert.deepEqual(
    WEATHER_OVERLAY_CONTROLS.map((c) => c.id),
    ['clear', 'fog', 'rain', 'wind', 'lightning', 'stormClouds']
  );

  // Default overlays are all off -> Clear
  assert.equal(hasAnyWeatherOverlay(DEFAULT_WEATHER_OVERLAYS), false);
  assert.equal(formatActiveWeatherSummary('clear', DEFAULT_WEATHER_OVERLAYS), 'Clear');
  assert.ok(formatActiveWeatherSummary('cycle', DEFAULT_WEATHER_OVERLAYS).startsWith('Auto Cycle'));

  // Pure Fog overlay raises fog without activating rain or lightning
  const fogOnly: WeatherOverlays = { ...DEFAULT_WEATHER_OVERLAYS, fog: true };
  const fogTarget = computeOverlayWeatherTargets(fogOnly);
  assert.ok(fogTarget.fogFactor > 0.8);
  assert.equal(fogTarget.rainIntensity, 0);
  assert.equal(fogTarget.lightningEnabled, false);

  // Pure Wind overlay drives high wind & waves without rain
  const windOnly: WeatherOverlays = { ...DEFAULT_WEATHER_OVERLAYS, wind: true };
  const windTarget = computeOverlayWeatherTargets(windOnly);
  assert.ok(windTarget.windStrength > 0.8);
  assert.ok(windTarget.waveAmplitude > 0.7);
  assert.equal(windTarget.rainIntensity, 0);

  // Combined Rain + Lightning + Storm Clouds activates all layers and triggers lightning bolts
  const combo: WeatherOverlays = {
    fog: false,
    rain: true,
    wind: false,
    lightning: true,
    stormClouds: true,
  };
  assert.equal(hasAnyWeatherOverlay(combo), true);
  assert.equal(formatActiveWeatherSummary('custom', combo), 'Rain + Lightning + Storm Clouds');

  const rt = createWeatherRuntimeState();
  snapWeatherToMode(rt, 'custom', combo);
  assert.ok(rt.current.rainIntensity > 0.8);
  assert.ok(rt.current.cloudCover > 0.85);

  let maxLightning = 0;
  for (let i = 0; i < 120; i++) {
    stepWeatherRuntime(rt, 'custom', 0.1, combo);
    if (rt.current.lightningFlash > maxLightning) maxLightning = rt.current.lightningFlash;
  }
  assert.ok(maxLightning > 0.5, `Expected custom Lightning overlay to strike, got maxFlash=${maxLightning}`);

  // Toggling Clear resets all overlays cleanly
  snapWeatherToMode(rt, 'clear', DEFAULT_WEATHER_OVERLAYS);
  assert.equal(rt.current.phase, 'clear');
  assert.equal(rt.current.rainIntensity, 0);
  assert.equal(rt.current.fogFactor, 0);
  assert.equal(rt.current.cloudCover, 0);
  assert.equal(rt.current.lightningFlash, 0);
});

test('Banked roads keep the low side at ground height (y=0) and raise only the high side', () => {
  // Flat road: zero lift, both edges at y=0
  assert.equal(computeRoadBankLift(0), 0);
  assert.equal(computeBankedEdgeY(-1, 0), 0);
  assert.equal(computeBankedEdgeY(1, 0), 0);

  // Right turn 30 deg banking (bankRad < 0): right edge (+1) is low side at y=0, left edge (-1) rises
  const rightBank = -MAX_BANK_ANGLE_RAD;
  const expectedLift = ROAD_HALF_WIDTH * Math.sin(MAX_BANK_ANGLE_RAD);
  assert.ok(Math.abs(computeRoadBankLift(rightBank) - expectedLift) < 1e-6);
  assert.ok(Math.abs(computeBankedEdgeY(1, rightBank)) < 1e-6, 'Low right edge must stay at y=0');
  assert.ok(
    Math.abs(computeBankedEdgeY(-1, rightBank) - 2 * expectedLift) < 1e-6,
    'High left edge must rise by full width * sin(bank)'
  );

  // Left turn 30 deg banking (bankRad > 0): left edge (-1) is low side at y=0, right edge (+1) rises
  const leftBank = MAX_BANK_ANGLE_RAD;
  assert.ok(Math.abs(computeBankedEdgeY(-1, leftBank)) < 1e-6, 'Low left edge must stay at y=0');
  assert.ok(
    Math.abs(computeBankedEdgeY(1, leftBank) - 2 * expectedLift) < 1e-6,
    'High right edge must rise by full width * sin(bank)'
  );
});

test('Line routes reverse direction at the end without clearing traced track; Circuit routes loop continuously', () => {
  // 1) Open Line route (Single-Line Bike)
  const lineRoute = buildActiveGpsRoute({ presetId: 'bike-line-art', targetDistanceKm: 10 });
  assert.ok(lineRoute);
  assert.equal(lineRoute.closedLoop, false);
  const L = lineRoute.totalLengthM;

  // Mid-first pass: forward direction, partial trace
  const tHalf = sampleRouteTraversal(lineRoute, L * 0.4);
  assert.equal(tHalf.direction, 1);
  assert.ok(Math.abs(tHalf.traced01 - 0.4) < 1e-4);
  assert.ok(Math.abs(tHalf.riderPos01 - 0.4) < 1e-4);

  // Past the end (1.3 * L): reverses back to 0.7 * L, direction = -1, traced track stays 100% (NEVER cleared)
  const tReverse = sampleRouteTraversal(lineRoute, L * 1.3);
  assert.equal(tReverse.direction, -1);
  assert.equal(tReverse.traced01, 1);
  assert.ok(Math.abs(tReverse.riderPos01 - 0.7) < 1e-4);
  assert.equal(sampleCompiledRouteProgress(lineRoute, L * 1.3), 1);

  // GPS position at 1.3 * L matches 0.7 * L identically, and curvature is negated in reverse
  const fwdGps = sampleCompiledRouteGps(lineRoute, L * 0.7);
  const revGps = sampleCompiledRouteGps(lineRoute, L * 1.3);
  assert.ok(Math.abs(fwdGps.latDeg - revGps.latDeg) < 1e-6);
  assert.ok(Math.abs(fwdGps.lonDeg - revGps.lonDeg) < 1e-6);

  const fwdK = sampleCompiledRouteCurvature(lineRoute, L * 0.7);
  const revK = sampleCompiledRouteCurvature(lineRoute, L * 1.3);
  assert.ok(Math.abs(fwdK + revK) < 1e-6, `Expected reverse curvature (${revK}) to negate forward (${fwdK})`);

  // After returning to start (2.25 * L): goes forward again, traced track remains 100%
  const tThird = sampleRouteTraversal(lineRoute, L * 2.25);
  assert.equal(tThird.direction, 1);
  assert.equal(tThird.traced01, 1);
  assert.ok(Math.abs(tThird.riderPos01 - 0.25) < 1e-4);

  // 2) Closed Circuit route (Monaco GP)
  const circuit = buildActiveGpsRoute({ presetId: 'f1-monaco', targetDistanceKm: 10 });
  assert.ok(circuit);
  assert.equal(circuit.closedLoop, true);
  const cLap2 = sampleRouteTraversal(circuit, circuit.totalLengthM * 1.4);
  assert.equal(cLap2.direction, 1);
  assert.equal(cLap2.traced01, 1);
  assert.ok(Math.abs(cLap2.riderPos01 - 0.4) < 1e-4);
});

test('Distance-graded fog keeps close range clear while making far range densely opaque', () => {
  const clear = computeDistanceFogRange(28, 275, 0, 0, 0, 0);
  const denseFog = computeDistanceFogRange(28, 275, 1, 0, 0, 0);

  // Close range remains clear (>= 22m) even at 100% fog
  assert.ok(denseFog.near >= 22, `Expected clear close range >= 22m, got ${denseFog.near}`);
  // Far range drops dramatically into thick opaque fog (<= 110m vs ~275m clear)
  assert.ok(denseFog.far <= 110, `Expected dense far fog <= 110m, got ${denseFog.far}`);
  assert.ok(denseFog.far < clear.far * 0.42, `Expected far fog much denser than clear (${denseFog.far} vs ${clear.far})`);
  assert.ok(denseFog.far > denseFog.near + 40);
});

test('Workout step gates appear at every workout step change boundary and align at z=0 on transition', () => {
  const hiit = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'hiit.zwo');
  const boundaries = extractWorkoutStepBoundaryTimes(hiit.timeline, hiit.totalDuration);

  // Every step after step 0 (strictly inside (0, totalDuration)) gets a gate
  assert.equal(boundaries.length, hiit.timeline.length - 1);
  assert.ok(boundaries[0] > 0 && boundaries[boundaries.length - 1] < hiit.totalDuration);
  for (let i = 1; i < boundaries.length; i++) {
    assert.ok(boundaries[i] > boundaries[i - 1], 'Boundaries must be strictly ascending');
  }

  // Test exact crossing (z === 0) and approaching (z < 0) at first step change
  const buf = createVisibleStepGateBuffer(MAX_VISIBLE_STEP_GATES);
  const speedMps = 14;
  const b0 = boundaries[0];

  // Far away (120s before first step change -> 1680m ahead): no visible gates
  assert.equal(computeVisibleStepGates(boundaries, b0 - 120, speedMps, buf), 0);
  assert.equal(buf[0].strength, 0);

  // 5 seconds before boundary -> gate is exactly at z = -70m with full strength
  const countApproach = computeVisibleStepGates(boundaries, b0 - 5, speedMps, buf);
  assert.ok(countApproach >= 1);
  assert.ok(Math.abs(buf[0].z - -70) < 1e-6, `Expected z=-70, got ${buf[0].z}`);
  assert.ok(buf[0].strength > 0.9);

  // At exact step transition (elapsed === b0) -> gate is directly at z = 0 with crossing surge > 1
  const countCross = computeVisibleStepGates(boundaries, b0, speedMps, buf);
  assert.ok(countCross >= 1);
  assert.ok(Math.abs(buf[0].z) < 1e-6);
  assert.ok(buf[0].strength > 1.2);

  // Closely-spaced short intervals (every 4s -> 56m apart) cap cleanly at MAX_VISIBLE_STEP_GATES (4)
  const rapidBoundaries = [10, 14, 18, 22, 26, 30, 34];
  const rapidCount = computeVisibleStepGates(rapidBoundaries, 8, speedMps, buf);
  assert.equal(rapidCount, MAX_VISIBLE_STEP_GATES);
  assert.equal(buf[0].boundaryTimeSec, 10);
  assert.equal(buf[3].boundaryTimeSec, 22);
});

test('Neon Skyline and Morning City worlds clone Neon City with valid 360-degree skybox assets', () => {
  const nightSky = getUnifiedSkyThemeParams('neon-city-night');
  const morningSky = getUnifiedSkyThemeParams('neon-city-morning');

  assert.equal(nightSky.shaderIndex, 4);
  assert.equal(morningSky.shaderIndex, 5);
  assert.equal(nightSky.skyboxAssetPath, NEON_NIGHT_SKYBOX_PATH);
  assert.equal(morningSky.skyboxAssetPath, MORNING_CITY_SKYBOX_PATH);
  assert.ok(nightSky.skyboxGain > 1.0 && morningSky.skyboxGain > 1.0);

  // Verify both local .webp skybox assets exist in public/assets/aistudio/
  const nightDiskPath = path.resolve(process.cwd(), 'public', NEON_NIGHT_SKYBOX_PATH.replace(/^\/+/, ''));
  const morningDiskPath = path.resolve(process.cwd(), 'public', MORNING_CITY_SKYBOX_PATH.replace(/^\/+/, ''));
  assert.ok(fs.existsSync(nightDiskPath), `Missing skybox asset: ${nightDiskPath}`);
  assert.ok(fs.existsSync(morningDiskPath), `Missing skybox asset: ${morningDiskPath}`);

  // Display names, Neon City gradient parity, and distinct harmonic offsets
  assert.equal(getSceneryDisplayName('neon-city-night'), 'Neon Skyline');
  assert.equal(getSceneryDisplayName('neon-city-morning'), 'Morning City');
  assert.equal(getZoneGradient(6, 'neon-city-night'), 0.32);
  assert.equal(getZoneGradient(6, 'neon-city-morning'), 0.32);
  assert.equal(typeof getThemeRootOffset('neon-city-night'), 'number');
  assert.equal(typeof getThemeRootOffset('neon-city-morning'), 'number');
});

test('Circuit de Monaco and F1 tracks eliminate background left-right wobble via smooth curvature, temporal horizon damping, and smooth skybox yaw', () => {
  const monaco = buildActiveGpsRoute({ presetId: 'f1-monaco', targetDistanceKm: 15 });
  assert.ok(monaco);

  // 1) Curvature LUT is smooth (low second-difference roughness, zero vertex-comb pulsation)
  let sumAbsD2k = 0;
  for (let i = 1; i < monaco.curvatureLut.length - 1; i++) {
    sumAbsD2k += Math.abs(
      monaco.curvatureLut[i + 1] - 2 * monaco.curvatureLut[i] + monaco.curvatureLut[i - 1]
    );
  }
  assert.ok(
    sumAbsD2k < 0.6,
    `Expected smooth Monaco curvature LUT (sum |d²k| < 0.6), got ${sumAbsD2k.toFixed(3)}`
  );

  // 2) Far-horizon road offset x(-220) has minimal left-right direction reversals over 1.5 km
  const rt = createWorldRuntime();
  rt.gpsRoute = monaco;
  const sample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };
  let prevX = 0;
  let prevDir = 0;
  let reversals = 0;
  for (let d = 0; d < 1500; d += 5) {
    rt.distance = d;
    updateRoadCurveLut(rt, d === 0 ? 0 : 0.5);
    sampleRoadAtZ(d, -220, sample, null, 0, null, rt);
    if (d > 0) {
      const dx = sample.x - prevX;
      if (Math.abs(dx) > 0.5) {
        const dir = Math.sign(dx);
        if (prevDir !== 0 && dir !== prevDir) reversals++;
        prevDir = dir;
      }
    }
    prevX = sample.x;
  }
  assert.ok(
    reversals <= 10,
    `Expected <= 10 far-horizon lateral reversals on Monaco over 1.5 km, got ${reversals}`
  );

  // 3) Smooth 360° world heading damps abrupt turn-rate flips without instant yaw-whip
  const rtYaw = createWorldRuntime();
  stepSmoothWorldHeading(rtYaw, 0.08, true, 10, 0.016);
  const firstStepRate = rtYaw.smoothedTurnRate;
  assert.ok(firstStepRate > 0 && firstStepRate < 0.01, `Expected damped turn rate onset, got ${firstStepRate}`);
  // Abrupt sign flip does not instantaneously reverse smoothedTurnRate in a single 16ms frame
  for (let i = 0; i < 60; i++) {
    stepSmoothWorldHeading(rtYaw, 0.08, true, 10, 0.016);
  }
  const steadyRightRate = rtYaw.smoothedTurnRate;
  stepSmoothWorldHeading(rtYaw, -0.08, true, 10, 0.016);
  assert.ok(
    rtYaw.smoothedTurnRate > 0 && rtYaw.smoothedTurnRate < steadyRightRate,
    `Expected smooth turn-rate transition on reversal, got ${rtYaw.smoothedTurnRate}`
  );
});

test('Neon Skyline uses 6-face cubemap, Neon Skyline & Morning City apply sparse/shorter buildings, and buildings stay road-aligned on curves', () => {
  // 1) Neon Skyline 6-face OpenGL cubemap faces all exist on disk and are configured on the sky theme
  const nightSky = getUnifiedSkyThemeParams('neon-city-night');
  assert.ok(nightSky.skyboxCubeFaces, 'Expected skyboxCubeFaces on neon-city-night');
  assert.equal(nightSky.skyboxCubeFaces.length, 6);
  assert.deepEqual(nightSky.skyboxCubeFaces, NEON_NIGHT_CUBEMAP_FACES);
  assert.ok(Math.abs((nightSky.skyboxYawOffset ?? 0) - Math.PI * 0.5) < 1e-6);
  for (const facePath of NEON_NIGHT_CUBEMAP_FACES) {
    const diskPath = path.resolve(process.cwd(), 'public', facePath.replace(/^\/+/, ''));
    assert.ok(fs.existsSync(diskPath), `Missing cubemap face asset: ${diskPath}`);
  }

  // Morning City continues using its equirectangular pre-sunrise panorama
  const morningSky = getUnifiedSkyThemeParams('neon-city-morning');
  assert.equal(morningSky.skyboxCubeFaces, null);
  assert.equal(morningSky.skyboxAssetPath, MORNING_CITY_SKYBOX_PATH);

  // 2) Building sparsity & height distribution
  const classic = getNeonCityBuildingLayout('classic');
  const night = getNeonCityBuildingLayout('night-skyline');
  const morning = getNeonCityBuildingLayout('morning-city');

  assert.equal(classic.count, 86);
  assert.equal(classic.seeds.length, 86);
  assert.ok(classic.seeds.every((s) => s.heightScale === 1));

  // Neon Skyline: ~half as many buildings (~2x gaps), and 50% of buildings half as tall
  assert.equal(night.count, 44);
  assert.ok(night.laneStep > classic.laneStep * 1.8, `Expected wider building gaps on Neon Skyline`);
  const nightHalfTall = night.seeds.filter((s) => Math.abs(s.heightScale - 0.5) < 1e-6).length;
  const nightFullTall = night.seeds.filter((s) => Math.abs(s.heightScale - 1.0) < 1e-6).length;
  assert.equal(nightHalfTall, 22, 'Expected exactly 50% of Neon Skyline buildings at 0.5 height');
  assert.equal(nightFullTall, 22, 'Expected remaining 50% of Neon Skyline buildings at 1.0 height');

  // Morning City: ~25% as many buildings (~4x gaps), all 25%-50% of classic height
  assert.equal(morning.count, 22);
  assert.ok(morning.laneStep > classic.laneStep * 3.5, `Expected ~4x wider building gaps on Morning City`);
  for (const s of morning.seeds) {
    assert.ok(
      s.heightScale >= 0.25 && s.heightScale <= 0.5,
      `Expected Morning City heightScale in [0.25, 0.50], got ${s.heightScale}`
    );
  }

  // 3) Road-perpendicular building pose on curves (tangent-aligned yaw, exact perpendicular clearance, zero lateral sliding)
  const straightPose = computeFixedBuildingPose(2.0, 0, 1, 18, 12, -40);
  assert.equal(straightPose.x, 20.0);
  assert.equal(straightPose.z, -40.0);
  assert.equal(straightPose.yaw, 0);

  const curveRightPose = computeFixedBuildingPose(10.0, 0.5, 1, 18, 12, -80);
  const alphaRight = Math.atan(0.5);
  assert.ok(
    Math.abs(curveRightPose.yaw - -alphaRight) < 1e-6,
    `Expected tangent-aligned yaw=${(-alphaRight).toFixed(4)} on right curve, got ${curveRightPose.yaw}`
  );
  const perpDistRight = Math.hypot(curveRightPose.x - 10.0, curveRightPose.z - -80);
  assert.ok(
    Math.abs(perpDistRight - 18.0) < 1e-6,
    `Expected exact 18m perpendicular clearance on right curve, got ${perpDistRight}`
  );

  const curveLeftPose = computeFixedBuildingPose(10.0, -0.5, -1, 18, 12, -120);
  const alphaLeft = Math.atan(-0.5);
  assert.ok(
    Math.abs(curveLeftPose.yaw - -alphaLeft) < 1e-6,
    `Expected tangent-aligned yaw=${(-alphaLeft).toFixed(4)} on left curve, got ${curveLeftPose.yaw}`
  );
  const perpDistLeft = Math.hypot(curveLeftPose.x - 10.0, curveLeftPose.z - -120);
  assert.ok(
    Math.abs(perpDistLeft - 18.0) < 1e-6,
    `Expected exact 18m perpendicular clearance on left curve, got ${perpDistLeft}`
  );
});

test('parseZwoWorkout parses the attached Test ZWO file (CRLF, empty metadata, optional UTF-8 BOM)', () => {
  const diskPath = path.resolve(process.cwd(), 'src/core/fixtures/Test_ZWO.zwo.txt');
  assert.ok(fs.existsSync(diskPath), `Missing attached Test ZWO fixture: ${diskPath}`);
  const rawXml = fs.readFileSync(diskPath, 'utf8');

  const parsed = parseZwoWorkout(rawXml, 'custom-test-zwo', {
    fallbackName: 'Test ZWO',
    isCustom: true,
  });
  assert.equal(parsed.name, 'Test ZWO');
  assert.equal(parsed.timeline.length, 4);
  assert.equal(parsed.totalDuration, 4200);
  assert.equal(parsed.timeline[0].kind, 'warmup');
  assert.equal(parsed.timeline[0].duration, 600);
  assert.equal(parsed.timeline[0].powerLow, 0.25);
  assert.equal(parsed.timeline[0].powerHigh, 0.75);
  assert.equal(parsed.timeline[1].duration, 300);
  assert.equal(parsed.timeline[1].powerLow, 0.65);
  assert.equal(parsed.timeline[2].duration, 3000);
  assert.equal(parsed.timeline[2].powerLow, 0.84);
  assert.equal(parsed.timeline[3].duration, 300);
  assert.equal(parsed.timeline[3].powerLow, 0.65);

  // Also verify UTF-8 BOM prefix is stripped cleanly
  const withBom = `\uFEFF${rawXml}`;
  const parsedBom = parseZwoWorkout(withBom, 'custom-test-zwo-bom', { isCustom: true });
  assert.equal(parsedBom.name, 'Test ZWO');
  assert.equal(parsedBom.totalDuration, 4200);
});

test('parseGpsTrackXml imports .gpx and .tcx routes with authentic distance, closed-loop detection, and real-world GPS sampling', () => {
  // 1) Closed-loop GPX track around Central Park (~2.5 km rectangle) with UTF-8 BOM & elevation
  const gpxLoopXml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="EndlessHorizonTest" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Central Park Sprint Loop</name>
    <trkseg>
      <trkpt lat="40.7680" lon="-73.9810"><ele>25</ele></trkpt>
      <trkpt lat="40.7740" lon="-73.9810"><ele>40</ele></trkpt>
      <trkpt lat="40.7740" lon="-73.9730"><ele>35</ele></trkpt>
      <trkpt lat="40.7680" lon="-73.9730"><ele>55</ele></trkpt>
      <trkpt lat="40.7681" lon="-73.9809"><ele>25</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

  const gpxParsed = parseGpsTrackXml(gpxLoopXml, 'central_park.gpx');
  assert.equal(gpxParsed.format, 'gpx');
  assert.equal(gpxParsed.name, 'Central Park Sprint Loop');
  assert.equal(gpxParsed.closedLoop, true);
  assert.ok(gpxParsed.distanceKm > 2.4 && gpxParsed.distanceKm < 3.0, `Unexpected GPX distance: ${gpxParsed.distanceKm}`);
  assert.equal(gpxParsed.elevationGainM, 35);
  assert.ok(gpxParsed.points.length >= 4);
  assert.ok(Math.abs(gpxParsed.originLat - 40.771) < 0.01);
  assert.ok(Math.abs(gpxParsed.originLon - -73.977) < 0.01);

  const compiledGpx = buildActiveGpsRoute({
    presetId: 'custom-gpx',
    targetDistanceKm: 15,
    customGpxName: gpxParsed.name,
    customGpxPoints: gpxParsed.points,
    customGpxDistanceKm: gpxParsed.distanceKm,
    customGpxClosedLoop: gpxParsed.closedLoop,
    customGpxOriginLat: gpxParsed.originLat,
    customGpxOriginLon: gpxParsed.originLon,
  });
  assert.ok(compiledGpx, 'Expected compiled GPX route');
  assert.equal(compiledGpx.id, 'custom-gpx');
  assert.equal(compiledGpx.closedLoop, true);
  assert.ok(Math.abs(compiledGpx.totalLengthM - gpxParsed.distanceKm * 1000) < 5);

  // Sampled GPS coordinates stay near Central Park (not Ura-shima!)
  const sampleStart = sampleCompiledRouteGps(compiledGpx, 0);
  const sampleQuarter = sampleCompiledRouteGps(compiledGpx, compiledGpx.totalLengthM * 0.25);
  assert.ok(Math.abs(sampleStart.latDeg - 40.77) < 0.02, `Expected NYC lat, got ${sampleStart.latDeg}`);
  assert.ok(Math.abs(sampleStart.lonDeg - -73.98) < 0.02, `Expected NYC lon, got ${sampleStart.lonDeg}`);
  assert.ok(Math.abs(sampleQuarter.latDeg - 40.77) < 0.02);

  // 2) Out-and-back TCX Course (Alpe climb segment, open path)
  const tcxXml = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Courses>
    <Course>
      <Name>Alpine Switchback Climb</Name>
      <Track>
        <Trackpoint><Position><LatitudeDegrees>45.0600</LatitudeDegrees><LongitudeDegrees>6.0400</LongitudeDegrees></Position><AltitudeMeters>750</AltitudeMeters></Trackpoint>
        <Trackpoint><Position><LatitudeDegrees>45.0660</LatitudeDegrees><LongitudeDegrees>6.0450</LongitudeDegrees></Position><AltitudeMeters>820</AltitudeMeters></Trackpoint>
        <Trackpoint><Position><LatitudeDegrees>45.0690</LatitudeDegrees><LongitudeDegrees>6.0380</LongitudeDegrees></Position><AltitudeMeters>895</AltitudeMeters></Trackpoint>
        <Trackpoint><Position><LatitudeDegrees>45.0750</LatitudeDegrees><LongitudeDegrees>6.0480</LongitudeDegrees></Position><AltitudeMeters>980</AltitudeMeters></Trackpoint>
      </Track>
    </Course>
  </Courses>
</TrainingCenterDatabase>`;

  const tcxParsed = parseGpsTrackXml(tcxXml, 'alpine_climb.tcx');
  assert.equal(tcxParsed.format, 'tcx');
  assert.equal(tcxParsed.name, 'Alpine Switchback Climb');
  assert.equal(tcxParsed.closedLoop, false);
  assert.ok(tcxParsed.distanceKm > 2.0 && tcxParsed.distanceKm < 3.5, `Unexpected TCX distance: ${tcxParsed.distanceKm}`);
  assert.equal(tcxParsed.elevationGainM, 230);

  const preview = getGpsRoutePreviewPoints('custom-gpx', [], tcxParsed.points);
  assert.ok(preview && preview.length === tcxParsed.points.length);

  // 3) GPX <rtept> fallback when no <trkpt> is present
  const gpxRouteFallback = `<?xml version="1.0"?><gpx><rte><name>Coast Route</name><rtept lat="51.500" lon="-0.120"/><rtept lat="51.510" lon="-0.110"/><rtept lat="51.515" lon="-0.095"/></rte></gpx>`;
  const rteParsed = parseGpsTrackXml(gpxRouteFallback, 'coast.gpx');
  assert.equal(rteParsed.format, 'gpx');
  assert.equal(rteParsed.name, 'Coast Route');
  assert.ok(rteParsed.distanceKm > 2.0);
});

test('Real GPX elevation profiles, summit arch detection, 3D climb geometry, and Free Ride Grade Sim work end-to-end', () => {
  // 1) Built-in Real World climbs compile with real elevation LUTs, positive climbing grade, and KOM summits
  assert.ok(REAL_WORLD_CLIMB_ROUTES.length >= 3);
  const alpe = buildActiveGpsRoute({ presetId: 'alpe-dhuez', targetDistanceKm: 15 });
  assert.ok(alpe, 'Expected Alpe d Huez compiled route');
  assert.equal(alpe.hasElevation, true);
  assert.ok(alpe.elevationGainM > 900, `Expected >900m gain on Alpe d'Huez, got ${alpe.elevationGainM}`);
  assert.ok(alpe.summits.length >= 1, 'Expected at least 1 summit arch on Alpe d Huez');

  const baseEle = sampleCompiledRouteElevation(alpe, 0);
  const midEle = sampleCompiledRouteElevation(alpe, alpe.totalLengthM * 0.5);
  const topEle = sampleCompiledRouteElevation(alpe, alpe.totalLengthM * 0.98);
  assert.ok(midEle > baseEle + 350, `Expected mid elevation (${midEle}) > base (${baseEle}) + 350m`);
  assert.ok(topEle > midEle + 350, `Expected summit elevation (${topEle}) > mid (${midEle}) + 350m`);

  const midGrade = sampleCompiledRouteGrade(alpe, alpe.totalLengthM * 0.5);
  assert.ok(midGrade > 0.04 && midGrade < 0.16, `Expected realistic Alpine grade, got ${(midGrade * 100).toFixed(1)}%`);

  // Upcoming summit detection finds a summit ahead of rider
  const nextSummit = findNextRouteSummit(alpe, alpe.totalLengthM - 450);
  assert.ok(nextSummit, 'Expected approaching summit ahead');
  assert.ok(nextSummit.distanceAheadM > 0 && nextSummit.distanceAheadM <= 800);

  // 2) sampleRoadAtZ rises visibly ahead when riding a real-elevation GPX climb
  const rt = createWorldRuntime();
  rt.gpsRoute = alpe;
  rt.distance = alpe.totalLengthM * 0.4;
  updateRoadCurveLut(rt);
  const nearRoad = sampleRoadAtZ(rt.distance, 0, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, null, 0, null, rt);
  const farRoad = sampleRoadAtZ(rt.distance, -100, { x: 0, y: 0, slopeX: 0, slopeY: 0 }, null, 0, null, rt);
  assert.ok(
    farRoad.y > nearRoad.y + 3,
    `Expected visible 3D road climb ahead on Alpe d'Huez (farY=${farRoad.y.toFixed(2)}, nearY=${nearRoad.y.toFixed(2)})`
  );

  // 3) Imported GPX track preserves aligned elevationsM array and detects a summit peak
  const climbGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk><name>Summit Ridge</name><trkseg>
    <trkpt lat="45.0000" lon="6.0000"><ele>100</ele></trkpt>
    <trkpt lat="45.0050" lon="6.0000"><ele>160</ele></trkpt>
    <trkpt lat="45.0100" lon="6.0000"><ele>245</ele></trkpt>
    <trkpt lat="45.0150" lon="6.0000"><ele>180</ele></trkpt>
    <trkpt lat="45.0200" lon="6.0000"><ele>110</ele></trkpt>
  </trkseg></trk>
</gpx>`;
  const parsed = parseGpsTrackXml(climbGpx, 'summit_ridge.gpx');
  assert.ok(parsed.elevationsM && parsed.elevationsM.length === parsed.points.length);
  const compiledRidge = buildActiveGpsRoute({
    presetId: 'custom-gpx',
    targetDistanceKm: 15,
    customGpxName: parsed.name,
    customGpxPoints: parsed.points,
    customGpxElevationsM: parsed.elevationsM,
    customGpxDistanceKm: parsed.distanceKm,
    customGpxClosedLoop: parsed.closedLoop,
    customGpxOriginLat: parsed.originLat,
    customGpxOriginLon: parsed.originLon,
  });
  assert.ok(compiledRidge && compiledRidge.hasElevation);
  assert.ok(compiledRidge.summits.length >= 1, 'Expected summit crest detected on imported GPX ridge');

  // 4) Free Ride Grade Sim scales watts up on climbs and eases off on descents
  const ftp = 280;
  const flatW = computeGradeSimTargetWatts(0, ftp, 0);
  const climbW = computeGradeSimTargetWatts(0.08, ftp, 0);
  const steepClimbW = computeGradeSimTargetWatts(0.14, ftp, 0);
  const descentW = computeGradeSimTargetWatts(-0.06, ftp, 0);
  assert.ok(descentW < flatW && flatW < climbW && climbW < steepClimbW);
  assert.equal(computeGradeSimTargetWatts(0, ftp, 25), flatW + 25);
});

test('Dedicated FTP Ramp Test calibrates exact +20W/min steps and computes 75% of best 1-minute power as FTP', () => {
  // Exact wattage calibration across arbitrary current FTPs (e.g. 215W, 315W)
  for (const ftp of [215, 315]) {
    const workout = buildFtpRampTestWorkout(ftp);
    assert.equal(workout.id, FTP_RAMP_TEST_ID);
    assert.equal(isFtpRampTestWorkout(workout.id), true);
    assert.equal(workout.timeline[0].duration, 300); // 5 min warmup
    assert.equal(getTargetWatts(workout.timeline[0].powerLow, ftp, 0), 100);
    // Step 1 = 100W, Step 2 = 120W, Step 3 = 140W, Step 11 = 300W
    assert.equal(getTargetWatts(workout.timeline[1].powerLow, ftp, 0), 100);
    assert.equal(getTargetWatts(workout.timeline[2].powerLow, ftp, 0), 120);
    assert.equal(getTargetWatts(workout.timeline[3].powerLow, ftp, 0), 140);
    assert.equal(getTargetWatts(workout.timeline[11].powerLow, ftp, 0), 300);
  }

  // Simulate riding warmup + ramp steps peaking at 360W for 60s -> 75% of 360W = 270W FTP
  const samples: Array<{ elapsedSec: number; power: number }> = [];
  let sec = 1;
  for (let stepWatts = 100; stepWatts <= 360; stepWatts += 20) {
    for (let s = 0; s < 60; s++) {
      samples.push({ elapsedSec: sec++, power: stepWatts });
    }
  }
  const result = calculateRampTestFtp(samples, 250);
  assert.equal(result.validTest, true);
  assert.equal(result.best1MinPower, 360);
  assert.equal(result.estimatedFtp, 270);
  assert.equal(result.deltaWatts, 20);

  // Too short (< 60s) returns validTest: false
  const shortResult = calculateRampTestFtp(samples.slice(0, 30), 250);
  assert.equal(shortResult.validTest, false);
  assert.equal(shortResult.hasFullMinute, false);
});

test('Visual Workout Builder serializes valid .ZWO XML and round-trips all 6 block types losslessly', () => {
  const draft = createDefaultBuilderDraft('Custom/Builder');
  draft.name = 'Synthwave Mixed Session';
  draft.blocks = [
    createBuilderBlock('warmup'),
    createBuilderBlock('steady'),
    createBuilderBlock('intervals'),
    createBuilderBlock('ramp'),
    createBuilderBlock('freeride'),
    createBuilderBlock('cooldown'),
  ];
  draft.blocks[1].cadence = 92;

  const xml = serializeBuilderDraftToZwo(draft);
  assert.ok(xml.includes('<Warmup '));
  assert.ok(xml.includes('<SteadyState '));
  assert.ok(xml.includes('Cadence="92"'));
  assert.ok(xml.includes('<IntervalsT '));
  assert.ok(xml.includes('<Ramp '));
  assert.ok(xml.includes('<FreeRide '));
  assert.ok(xml.includes('<Cooldown '));

  const compiled = compileBuilderDraftToWorkout(draft, 'custom-roundtrip-test');
  assert.equal(compiled.id, 'custom-roundtrip-test');
  assert.equal(compiled.name, 'Synthwave Mixed Session');
  assert.equal(compiled.folderPath, 'Custom/Builder');
  assert.equal(compiled.isCustom, true);
  assert.equal(compiled.tree.length, 6);
  assert.ok(compiled.totalDuration > 2000);
  assert.ok(compiled.estimatedTss > 0);

  // Round-trip back into editable draft (preserving ID for custom edits, dropping ID when cloning)
  const editDraft = workoutToBuilderDraft(compiled, false);
  assert.equal(editDraft.id, 'custom-roundtrip-test');
  assert.equal(editDraft.blocks.length, 6);
  assert.equal(editDraft.blocks[0].type, 'warmup');
  assert.equal(editDraft.blocks[1].type, 'steady');
  assert.equal(editDraft.blocks[1].cadence, 92);
  assert.equal(editDraft.blocks[2].type, 'intervals');
  assert.equal(editDraft.blocks[3].type, 'ramp');
  assert.equal(editDraft.blocks[4].type, 'freeride');
  assert.equal(editDraft.blocks[5].type, 'cooldown');

  const clonedDraft = workoutToBuilderDraft(compiled, true);
  assert.equal(clonedDraft.id, undefined);
  assert.equal(clonedDraft.name, 'Synthwave Mixed Session (Custom)');
});

test('FTMS 0x04 Resistance & 0x11 Grade Simulation encoders produce spec-compliant little-endian payloads', () => {
  const r50 = encodeFtmsTargetResistance(50);
  assert.equal(r50.byteLength, 2);
  assert.equal(r50[0], FTMS_OP_SET_TARGET_RESISTANCE);
  assert.equal(r50[1], 50);

  const rClampHi = encodeFtmsTargetResistance(140);
  assert.equal(rClampHi[1], 100);
  const rClampLo = encodeFtmsTargetResistance(-10);
  assert.equal(rClampLo[1], 0);

  const simUp = encodeFtmsSimulationParameters(6.5);
  assert.equal(simUp.byteLength, 7);
  assert.equal(simUp[0], FTMS_OP_SET_INDOOR_BIKE_SIM);
  const upView = new DataView(simUp.buffer);
  assert.equal(upView.getInt16(1, true), 0);
  assert.equal(upView.getInt16(3, true), 650);
  assert.equal(upView.getUint8(5), 40);
  assert.equal(upView.getUint8(6), 51);

  const simDown = encodeFtmsSimulationParameters(-4.25);
  assert.equal(new DataView(simDown.buffer).getInt16(3, true), -425);

  assert.equal(scaleGradeByTrainerDifficulty(8, 50), 4);
  assert.equal(scaleGradeByTrainerDifficulty(8, 100), 8);
  assert.equal(scaleGradeByTrainerDifficulty(8, 0), 0);
  assert.equal(scaleGradeByTrainerDifficulty(-8, 50), -2);
  assert.equal(scaleGradeByTrainerDifficulty(-8, 100), -4);
});

test('ErgSpiralAndRampController eases resistance on low-cadence stalls and softly ramps large upward jumps', () => {
  const ctrl = new ErgSpiralAndRampController();
  ctrl.reset(120);

  const r1 = ctrl.step({
    desiredTargetWatts: 250,
    cadenceRpm: 88,
    dtSec: 0.5,
    spiralProtectionEnabled: true,
    softRampEnabled: true,
  });
  assert.equal(r1.softRampActive, true);
  assert.equal(r1.spiralEasingActive, false);
  assert.ok(r1.commandedWatts > 120 && r1.commandedWatts < 250);

  const rDone = ctrl.step({
    desiredTargetWatts: 250,
    cadenceRpm: 88,
    dtSec: 2.0,
    spiralProtectionEnabled: true,
    softRampEnabled: true,
  });
  assert.equal(rDone.softRampActive, false);
  assert.equal(rDone.commandedWatts, 250);

  for (let i = 0; i < 2; i++) {
    const pre = ctrl.step({
      desiredTargetWatts: 250,
      cadenceRpm: 38,
      dtSec: 1.0,
      spiralProtectionEnabled: true,
      softRampEnabled: true,
    });
    assert.equal(pre.spiralEasingActive, false);
  }
  const eased = ctrl.step({
    desiredTargetWatts: 250,
    cadenceRpm: 38,
    dtSec: 1.0,
    spiralProtectionEnabled: true,
    softRampEnabled: true,
  });
  assert.equal(eased.spiralEasingActive, true);
  assert.equal(eased.commandedWatts, 138);

  const rec1 = ctrl.step({
    desiredTargetWatts: 250,
    cadenceRpm: 62,
    dtSec: 1.0,
    spiralProtectionEnabled: true,
    softRampEnabled: true,
  });
  assert.equal(rec1.spiralEasingActive, false);
  assert.equal(rec1.softRampActive, true);
  assert.ok(rec1.commandedWatts > 138 && rec1.commandedWatts < 250);

  const drop = ctrl.step({
    desiredTargetWatts: 110,
    cadenceRpm: 85,
    dtSec: 0.5,
    spiralProtectionEnabled: true,
    softRampEnabled: true,
  });
  assert.equal(drop.softRampActive, false);
  assert.equal(drop.commandedWatts, 110);
});

test('PowerMatchController converges closed-loop ERG offset, respects deadband/clamp, and freezes on low cadence', () => {
  const pm = new PowerMatchController();

  let offset = 0;
  for (let i = 0; i < 25; i++) {
    offset = pm.update({
      enabled: true,
      externalConnected: true,
      externalPowerW: 200,
      trainerPowerW: 220,
      cadenceRpm: 88,
    });
  }
  assert.ok(offset >= 18 && offset <= 21, `Expected offset ~+20W, got ${offset}`);
  assert.equal(pm.applyToTarget(200), 200 + offset);

  const frozenDeadband = pm.update({
    enabled: true,
    externalConnected: true,
    externalPowerW: 200,
    trainerPowerW: 202,
    cadenceRpm: 88,
  });
  assert.equal(frozenDeadband, offset);

  const frozenCadence = pm.update({
    enabled: true,
    externalConnected: true,
    externalPowerW: 100,
    trainerPowerW: 180,
    cadenceRpm: 25,
  });
  assert.equal(frozenCadence, offset);

  let clampedNeg = 0;
  for (let i = 0; i < 40; i++) {
    clampedNeg = pm.update({
      enabled: true,
      externalConnected: true,
      externalPowerW: 350,
      trainerPowerW: 150,
      cadenceRpm: 90,
    });
  }
  assert.equal(clampedNeg, -60);
});

test('extendWorkoutStep & WorkoutEngine.extendCurrentStep extend active step live without resetting elapsed time', () => {
  const workout = parseZwoWorkout(BUILT_IN_HIIT_ZWO, 'extend-live-test');
  const origDur = workout.totalDuration;
  const step0Orig = workout.timeline[0].duration;
  const step1OrigStart = workout.timeline[1].startTime;

  const extended = extendWorkoutStep(workout, 0, 300);
  assert.equal(extended.totalDuration, origDur + 300);
  assert.equal(extended.timeline[0].duration, step0Orig + 300);
  assert.equal(extended.timeline[0].endTime, step0Orig + 300);
  assert.equal(extended.timeline[1].startTime, step1OrigStart + 300);
  if (extended.tree[0].type === 'step') {
    assert.equal(extended.tree[0].duration, step0Orig + 300);
  }

  const engine = new WorkoutEngine(workout, { ftp: 250, useWorker: false });
  engine.seek(60);
  const before = engine.getSnapshot();
  assert.ok(before);
  const res = engine.extendCurrentStep(300);
  assert.ok(res && res.snapshot);
  assert.equal(engine.getElapsedSec(), 60);
  assert.equal(res.workout.totalDuration, origDur + 300);
  assert.equal(res.snapshot.stepRemainingSec, before.stepRemainingSec + 300);
});

test('Landmark Tower approaches smoothly with workout progress, buildings feature stepped roofs/antennas/neon signs, monorail clears signs, and matte/mute fixes apply', () => {
  // 1) Landmark Tower approaches monotonically from far horizon (-224m) to close (-28m)
  const startPose = computeLandmarkTowerPose(0, 2, 0);
  const midPose = computeLandmarkTowerPose(0.5, 2, 0);
  const endPose = computeLandmarkTowerPose(1.0, 2, 0);
  const postFinishPose = computeLandmarkTowerPose(1.0, 2, 0, 12);

  assert.equal(startPose.z, -224);
  assert.ok(midPose.z > startPose.z && midPose.z < endPose.z, 'Tower should steadily approach mid-workout');
  assert.equal(endPose.z, -28);
  assert.equal(postFinishPose.z, -16);
  assert.ok(startPose.lateralOffset >= 28 && endPose.lateralOffset >= 35, 'Tower stays clear of buildings & road');

  // 2) Varied building architecture breaks up repeating box walls
  const classic = getNeonCityBuildingLayout('classic');
  const archList = classic.seeds.map((seed, i) => ({ seed, arch: resolveBuildingArchitecture(i, seed) }));
  const steppedCount = archList.filter((a) => a.arch.step1 !== null).length;
  const doubleSteppedCount = archList.filter((a) => a.arch.step2 !== null).length;
  const slantedCount = archList.filter((a) => a.arch.slant !== null).length;
  const antennaCount = archList.filter((a) => a.arch.hasAntenna).length;
  const beaconCount = archList.filter((a) => a.arch.hasBeacon).length;
  const signCount = archList.filter((a) => a.arch.sign !== null).length;
  const bladeCount = archList.filter((a) => a.arch.sign?.placement === 'blade').length;
  const rooftopSignCount = archList.filter((a) => a.arch.sign?.placement === 'rooftop').length;

  assert.ok(steppedCount >= 35, `Expected many stepped rooftops, got ${steppedCount}`);
  assert.ok(doubleSteppedCount >= 12, `Expected multi-tier stepped crowns, got ${doubleSteppedCount}`);
  assert.ok(slantedCount >= 10, `Expected slanted crowns, got ${slantedCount}`);
  assert.ok(antennaCount >= 25 && beaconCount >= 15, 'Expected rooftop antennas & aviation beacons');
  assert.ok(signCount >= 16 && bladeCount >= 4 && rooftopSignCount >= 6, 'Expected blade & rooftop neon signs');

  // Left-side blade signs must stay clear above the parallel monorail envelope (y >= 16.5m bottom)
  for (const { seed, arch } of archList) {
    if (seed.side === -1 && arch.sign?.placement === 'blade') {
      const bottomY = arch.sign.mountY - arch.sign.height * 0.5;
      assert.ok(bottomY >= 16.0, `Left-side blade sign bottom (${bottomY}) should clear monorail`);
    }
  }

  // 3) Overhead monorail clears Finish Sign (~8.4m) & animates smoothly
  assert.ok(MONORAIL_PARALLEL_Y >= 11.0, 'Parallel monorail must clear Finish Sign & gates');
  assert.ok(MONORAIL_CROSS_VIADUCT_Y >= 13.0, 'Cross-avenue skybridge must clear Finish Sign & gates');
  const z0 = computeParallelMonorailTrainZ(0, 0);
  const z1 = computeParallelMonorailTrainZ(2, 20);
  assert.notEqual(z0, z1, 'Parallel monorail train advances over time');
  const cx0 = computeCrossMonorailTrainX(0, 0);
  const cx1 = computeCrossMonorailTrainX(1.5, 0);
  assert.notEqual(cx0, cx1, 'Cross-avenue monorail train glides across skybridge');

  // 4) Matte buildings (roughness=1, metalness=0) & mute button muting countdown pips
  const scenerySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/world/SceneryThemes.tsx'), 'utf8');
  assert.ok(
    scenerySrc.includes('roughness={1}') && scenerySrc.includes('metalness={0}'),
    'Neon City buildings must use matte roughness={1} and metalness={0}'
  );
  const audioSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/audio/SynthwaveAudioBridge.tsx'), 'utf8');
  assert.ok(
    audioSrc.includes('!audioMuted &&') && audioSrc.includes('!s.audioMuted && s.intervalBeepsEnabled'),
    'Global Mute button must silence both 3-2-1 countdown pips and GO tone'
  );
});




