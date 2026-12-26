import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, ChromaticAberration, EffectComposer } from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GpsRoutePreviewSvg } from '../components/GpsRoutePreviewSvg';
import { sampleFreeRideGrade } from '../core/freeRide';
import {
  findNextRouteSummit,
  sampleCompiledRouteGrade,
  sampleRouteTraversal,
} from '../recording/gpsRoutes';
import { liveTelemetryBuffer } from '../recording/telemetryBuffer';
import { getSceneryDisplayName } from '../recording/types';
import {
  FrameRateCap,
  getActiveZone,
  QualityLevel,
  SceneryTheme,
  useAppStore,
} from '../store/useAppStore';
import { isSoftwareWebGl, SoftwareGlPacer } from './detectSoftwareGl';
import { stepCadenceMatcher } from './cadenceMatcher';
import { FinishSign } from './FinishSign';
import { computeAdaptiveCameraFraming, extractFrustumPlanes } from './frustumCuller';
import { EffectiveRenderConfig, graphicsGovernor } from './graphicsGovernor';
import { HoloDataCards } from './HoloDataCards';
import { LandmarkTower } from './LandmarkTower';
import { NeonCyclist } from './NeonCyclist';
import { NeonRoad } from './NeonRoad';
import {
  buildWorkoutElevationProfile,
  CAUSEWAY_EMBANKMENT_DROP_M,
  computeCornerLeanAngle,
  computeRoadBankLift,
  createWorldRuntime,
  getRoadCurvatureAt,
  getZoneGradient,
  REF_ROAD_SPEED_MPS,
  ROAD_Z_FAR,
  ROAD_Z_SPAN,
  RoadSample,
  sampleGradeAtTime,
  sampleRoadAtZ,
  sampleRoadBankAtZ,
  setActiveRoadCurveSource,
  stepSmoothWorldHeading,
  updateRoadCurveLut,
  WORLD_CAMERA_FAR,
  WORLD_CAMERA_NEAR,
  WorkoutElevationProfile,
  WorldRuntimeState,
} from './roadMath';
import { SceneryThemes } from './SceneryThemes';
import { SpeedEffects } from './SpeedEffects';
import { WeatherEffects } from './WeatherEffects';
import {
  computeDistanceFogRange,
  snapWeatherToMode,
  stepWeatherRuntime,
} from './weatherSystem';
import { SummitArches } from './SummitArches';
import { WorkoutStepGates } from './WorkoutStepGates';

const THEME_PALETTE: Record<
  SceneryTheme,
  {
    bg: string;
    fog: string;
    fogNear: number;
    fogFar: number;
    key: string;
    keyIntensity: number;
    fillSky: string;
    fillGround: string;
    hemiIntensity: number;
    rim: string;
    rimIntensity: number;
  }
> = {
  'neon-city': {
    bg: '#090418',
    fog: '#190a36',
    fogNear: 26,
    fogFar: 255,
    key: '#ff8a4c',
    keyIntensity: 1.55,
    fillSky: '#4f38a8',
    fillGround: '#1a0a36',
    hemiIntensity: 1.15,
    rim: '#00f0ff',
    rimIntensity: 1.1,
  },
  'neon-city-night': {
    // Brighter cool midnight-blue city lighting complementing the 360° Neon City Night Skyline skybox
    bg: '#132444',
    fog: '#1d3763',
    fogNear: 40,
    fogFar: 295,
    key: '#c8e4ff',
    keyIntensity: 2.55,
    fillSky: '#74b2ff',
    fillGround: '#294472',
    hemiIntensity: 1.85,
    rim: '#62f0ff',
    rimIntensity: 1.45,
  },
  'neon-city-morning': {
    // Brighter, slightly yellow just-before-sunrise illumination matching the 360° Morning City Skyline skybox
    bg: '#1e2c4c',
    fog: '#544a5c',
    fogNear: 42,
    fogFar: 300,
    key: '#ffea9c',
    keyIntensity: 2.75,
    fillSky: '#ffe3a6',
    fillGround: '#544b5a',
    hemiIntensity: 1.95,
    rim: '#ffd670',
    rimIntensity: 1.55,
  },
  'palm-grove': {
    // Day-for-night blue moonlit lighting: cool blue directional key + twilight blue hemisphere
    // fill so coastal terrain on either side of the road stays clearly readable at night,
    // paired with a localized warm magenta-coral rim glow from the horizon.
    bg: '#101d42',
    fog: '#1d3266',
    fogNear: 28,
    fogFar: 275,
    key: '#78beff',
    keyIntensity: 2.15,
    fillSky: '#4888f0',
    fillGround: '#203c72',
    hemiIntensity: 1.55,
    rim: '#ff66a8',
    rimIntensity: 1.35,
  },
  'cloud-horizon': {
    bg: '#190a36',
    fog: '#3a165e',
    fogNear: 26,
    fogFar: 265,
    key: '#8ceeff',
    keyIntensity: 1.55,
    fillSky: '#c458c8',
    fillGround: '#101c48',
    hemiIntensity: 1.15,
    rim: '#00f0ff',
    rimIntensity: 1.1,
  },
  'branch-a-countryside': {
    // Bright painted-valley daylight: warm sun key, cool sky fill, pale
    // green-blue distance fog that blends into the backdrop hills.
    bg: '#7ec8f2',
    fog: '#b8dcc8',
    fogNear: 55,
    fogFar: 330,
    key: '#fff1d6',
    keyIntensity: 2.6,
    fillSky: '#bfe3ff',
    fillGround: '#5f9e46',
    hemiIntensity: 1.9,
    rim: '#ffe9b8',
    rimIntensity: 0.7,
  },
  'causeway-embankment': {
    bg: '#081326',
    fog: '#162744',
    fogNear: 28,
    fogFar: 268,
    key: '#ff9c6e',
    keyIntensity: 1.55,
    fillSky: '#46a8c8',
    fillGround: '#0a1c30',
    hemiIntensity: 1.15,
    rim: '#00f0ff',
    rimIntensity: 1.1,
  },
};

const _aberrationVec = new THREE.Vector2(0, 0);
const _projScreenMatrix = new THREE.Matrix4();
const _targetBgColor = new THREE.Color();
const _targetFogColor = new THREE.Color();
const _targetKeyColor = new THREE.Color();
const _targetSkyColor = new THREE.Color();
const _targetGroundColor = new THREE.Color();
const _targetRimColor = new THREE.Color();
const _weatherFogTint = new THREE.Color('#2d3c5c');
const _weatherStormTint = new THREE.Color('#0a0e1f');
const _weatherFlashTint = new THREE.Color('#d6eeff');
const _farRoadSample: RoadSample = { x: 0, y: 0, slopeX: 0, slopeY: 0 };

/**
 * Seamless horizon-mist crossfade rig for mid-ride scenery switching & distance-graded fog:
 * - Linear distance fog keeps close range crystal clear, mid range atmospheric, and far range dense
 * - Swells horizon veil (~0.8s) to swap renderedTheme cleanly with zero pop-in
 * - Drives theme-specific lighting (including Palm Grove day-for-night blue moonlight)
 */
function SceneryTransitionRig({
  runtimeRef,
  targetTheme,
  renderedTheme,
  onSwapTheme,
  instant,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  targetTheme: SceneryTheme;
  renderedTheme: SceneryTheme;
  onSwapTheme: (next: SceneryTheme) => void;
  instant: boolean;
}) {
  const scene = useThree((s) => s.scene);
  const fogRef = useRef<THREE.Fog>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const keyRef = useRef<THREE.DirectionalLight>(null);
  const rimRef = useRef<THREE.DirectionalLight>(null);

  const phaseRef = useRef<'idle' | 'in' | 'out'>('idle');
  const progressRef = useRef(0);
  const pendingThemeRef = useRef<SceneryTheme>(targetTheme);
  const initialPalette = THEME_PALETTE[renderedTheme];

  useEffect(() => {
    if (targetTheme === renderedTheme) return;
    if (instant) {
      pendingThemeRef.current = targetTheme;
      phaseRef.current = 'idle';
      progressRef.current = 0;
      onSwapTheme(targetTheme);
      return;
    }
    pendingThemeRef.current = targetTheme;
    phaseRef.current = 'in';
    progressRef.current = 0;
  }, [targetTheme, renderedTheme, instant, onSwapTheme]);

  useFrame((_, delta) => {
    const dt = Math.min(0.1, delta);
    const activePal = THEME_PALETTE[renderedTheme];
    const destPal = THEME_PALETTE[pendingThemeRef.current];
    const w = runtimeRef.current.weather.current;

    let transitionVeil = 0;
    if (phaseRef.current === 'in') {
      progressRef.current = Math.min(1, progressRef.current + dt / 0.8);
      transitionVeil = progressRef.current * progressRef.current;
      if (progressRef.current >= 1) {
        phaseRef.current = 'out';
        progressRef.current = 0;
        onSwapTheme(pendingThemeRef.current);
      }
    } else if (phaseRef.current === 'out') {
      progressRef.current = Math.min(1, progressRef.current + dt / 1.05);
      transitionVeil = Math.pow(1 - progressRef.current, 2);
      if (progressRef.current >= 1) {
        phaseRef.current = 'idle';
        progressRef.current = 0;
      }
    }

    const fogRange = computeDistanceFogRange(
      activePal.fogNear,
      activePal.fogFar,
      w.fogFactor,
      w.rainIntensity,
      w.stormDarkness,
      transitionVeil
    );

    const colorPal = phaseRef.current === 'in' ? destPal : activePal;
    const damp = 1 - Math.exp(-3.8 * dt);

    _targetBgColor.set(colorPal.bg);
    _targetFogColor.set(colorPal.fog);
    _targetKeyColor.set(colorPal.key);
    _targetSkyColor.set(colorPal.fillSky);
    _targetGroundColor.set(colorPal.fillGround);
    _targetRimColor.set(colorPal.rim);

    // Blend atmosphere colors smoothly with fog, storm overcast, and lightning sheet flash
    if (w.fogFactor > 0.01) {
      _targetFogColor.lerp(_weatherFogTint, w.fogFactor * 0.62);
      _targetBgColor.lerp(_weatherFogTint, w.fogFactor * 0.42);
    }
    if (w.stormDarkness > 0.01) {
      _targetBgColor.lerp(_weatherStormTint, w.stormDarkness * 0.52);
      _targetFogColor.lerp(_weatherStormTint, w.stormDarkness * 0.45);
      _targetSkyColor.lerp(_weatherStormTint, w.stormDarkness * 0.35);
    }
    if (w.lightningFlash > 0.01) {
      _targetBgColor.lerp(_weatherFlashTint, w.lightningFlash * 0.38);
      _targetFogColor.lerp(_weatherFlashTint, w.lightningFlash * 0.58);
      _targetKeyColor.lerp(_weatherFlashTint, w.lightningFlash * 0.8);
    }

    const flashDamp = instant ? 1 : w.lightningFlash > 0.08 ? 1 - Math.exp(-24 * dt) : damp;

    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(_targetBgColor, flashDamp);
    }
    if (fogRef.current) {
      fogRef.current.color.lerp(_targetFogColor, flashDamp);
      const fogStep = instant ? 1 : 1 - Math.exp(-8 * dt);
      fogRef.current.near += (fogRange.near - fogRef.current.near) * fogStep;
      fogRef.current.far += (fogRange.far - fogRef.current.far) * fogStep;
    }
    if (keyRef.current) {
      keyRef.current.color.lerp(_targetKeyColor, flashDamp);
      const targetKeyIntensity =
        colorPal.keyIntensity * (1 - w.stormDarkness * 0.42 - w.fogFactor * 0.16) +
        w.lightningFlash * 2.5;
      keyRef.current.intensity += (targetKeyIntensity - keyRef.current.intensity) * flashDamp;
    }
    if (hemiRef.current) {
      hemiRef.current.color.lerp(_targetSkyColor, damp);
      hemiRef.current.groundColor.lerp(_targetGroundColor, damp);
      const targetHemiIntensity =
        colorPal.hemiIntensity * (1 - w.stormDarkness * 0.28) + w.lightningFlash * 1.1;
      hemiRef.current.intensity += (targetHemiIntensity - hemiRef.current.intensity) * flashDamp;
    }
    if (rimRef.current) {
      rimRef.current.color.lerp(_targetRimColor, damp);
      rimRef.current.intensity += (colorPal.rimIntensity - rimRef.current.intensity) * damp;
    }
  });

  return (
    <>
      <color attach="background" args={[initialPalette.bg]} />
      <fog
        ref={fogRef}
        attach="fog"
        args={[initialPalette.fog, initialPalette.fogNear, initialPalette.fogFar]}
      />
      <hemisphereLight
        ref={hemiRef}
        args={[initialPalette.fillSky, initialPalette.fillGround, initialPalette.hemiIntensity]}
      />
      <directionalLight
        ref={keyRef}
        position={[14, 24, 16]}
        intensity={initialPalette.keyIntensity}
        color={initialPalette.key}
      />
      <directionalLight
        ref={rimRef}
        position={[-10, 10, -24]}
        intensity={initialPalette.rimIntensity}
        color={initialPalette.rim}
      />
    </>
  );
}

function StudioEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();
    return () => {
      scene.environment = null;
      envTex.dispose();
    };
  }, [gl, scene]);

  return null;
}

/**
 * Precompile all active Three.js shaders asynchronously during the Main Menu (and on scenery
 * switch) using renderer.compileAsync so entering a ride incurs zero shader compile hitches.
 */
function ShaderPrecompiler({
  enabled,
  sceneryTheme,
}: {
  enabled: boolean;
  sceneryTheme: SceneryTheme;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const compiledThemesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return;
    if (compiledThemesRef.current.has(sceneryTheme)) return;
    compiledThemesRef.current.add(sceneryTheme);

    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      try {
        const asyncCompiler = gl as THREE.WebGLRenderer & {
          compileAsync?: (s: THREE.Object3D, c: THREE.Camera) => Promise<THREE.Object3D>;
        };
        if (typeof asyncCompiler.compileAsync === 'function') {
          void asyncCompiler.compileAsync(scene, camera).catch(() => undefined);
        } else {
          gl.compile(scene, camera);
        }
      } catch {
        // Ignore shader precompile errors on constrained/lost contexts
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [enabled, sceneryTheme, gl, scene, camera]);

  return null;
}

function FpsCapPacer({
  enabled,
  fpsCap,
}: {
  enabled: boolean;
  fpsCap: 30 | 60 | 144;
}) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    if (!enabled) return;
    let rafId = 0;
    let lastDrawMs = 0;
    const minIntervalMs = 1000 / Math.max(15, fpsCap);

    const tick = (now: number) => {
      if (lastDrawMs === 0 || now - lastDrawMs >= minIntervalMs - 1.5) {
        lastDrawMs = now;
        invalidate();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    invalidate();
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [enabled, fpsCap, invalidate]);

  return null;
}

/**
 * Adapts camera FOV & follow distance to container aspect ratio (tall 1146x1392,
 * tablet 1280x800, or ultrawide) so both road edges and the bike stay framed.
 * Also advances the shared WorldRuntimeState cleanly inside useFrame and feeds
 * frame timings to the adaptive GraphicsGovernor.
 */
function SceneDriver({
  runtimeRef,
  viewportRef,
  renderConfigRef,
  elevationProfile,
  renderedTheme,
  demoMode,
  softwareGl,
  measureFps,
  onFpsSample,
}: {
  runtimeRef: React.MutableRefObject<WorldRuntimeState>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  renderConfigRef: React.MutableRefObject<EffectiveRenderConfig>;
  elevationProfile: WorkoutElevationProfile | null;
  renderedTheme: SceneryTheme;
  demoMode: boolean;
  softwareGl: boolean;
  measureFps: boolean;
  onFpsSample: (fps: number) => void;
}) {
  const camera = useThree((s) => s.camera as THREE.PerspectiveCamera);
  const size = useThree((s) => s.size);

  const fpsCounterRef = useRef({ frames: 0, elapsed: 0 });
  const domSyncAccumRef = useRef(0.25);
  const lastFramePerfRef = useRef<number>(0);
  const cameraBankRef = useRef(0);

  useEffect(() => {
    const { weatherMode, weatherOverlays } = useAppStore.getState();
    snapWeatherToMode(runtimeRef.current.weather, weatherMode, weatherOverlays);
    return () => {
      setActiveRoadCurveSource(null);
    };
  }, [runtimeRef]);

  useFrame((_, delta) => {
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawFrameMs = lastFramePerfRef.current > 0 ? nowPerf - lastFramePerfRef.current : delta * 1000;
    lastFramePerfRef.current = nowPerf;

    const dt = Math.min(0.1, delta);
    const state = useAppStore.getState();
    const rt = runtimeRef.current;

    // Apply current governor scenery budget & user neon emission scale without React re-renders
    rt.sceneryScale = renderConfigRef.current.sceneryScale;
    rt.neonEmissionScale = state.neonEmissionScale;

    // Bind active elevation source (Free Ride undulating terrain vs structured workout profile)
    const isFreeRide = !demoMode && state.rideMode === 'freeride';
    rt.freeRideTerrain = isFreeRide ? state.freeRideTerrain : null;
    rt.elevationProfile = demoMode || isFreeRide ? null : elevationProfile;
    rt.workoutDurationSec = state.activeWorkout.totalDuration;
    rt.gpsRoute = demoMode ? null : state.activeGpsRoute;
    if (demoMode || isFreeRide) {
      rt.stepGateStrength.fill(0);
      rt.stepGateZ.fill(-9999);
      rt.visibleStepGateCount = 0;
    }

    // Smoothly advance workoutElapsedSec between 1 Hz engine ticks with zero lag at any FPS
    if (!demoMode) {
      const storeElapsed = state.elapsedSec;
      if (state.runState === 'running') {
        if (storeElapsed !== rt.lastStoreElapsed) {
          rt.lastStoreElapsed = storeElapsed;
          rt.subSecAccum = 0;
        } else {
          rt.subSecAccum = Math.min(0.98, rt.subSecAccum + dt);
        }
        rt.workoutElapsedSec = isFreeRide
          ? storeElapsed + rt.subSecAccum
          : Math.min(state.activeWorkout.totalDuration, storeElapsed + rt.subSecAccum);
        rt.finishPassDist = 0;
      } else if (state.runState === 'completed' && !isFreeRide) {
        rt.lastStoreElapsed = state.activeWorkout.totalDuration;
        rt.subSecAccum = 0;
        rt.workoutElapsedSec = state.activeWorkout.totalDuration;
        // Glide past the floating Finish Sign after crossing the line
        rt.finishPassDist = Math.min(18, rt.finishPassDist + REF_ROAD_SPEED_MPS * dt);
      } else {
        rt.lastStoreElapsed = storeElapsed;
        rt.subSecAccum = 0;
        rt.workoutElapsedSec = storeElapsed;
        rt.finishPassDist = 0;
      }
    }

    // Detect step-start interval pulse for road edge flash & ring shockwave
    if (state.intervalPulseCount !== rt.lastPulseCount) {
      rt.lastPulseCount = state.intervalPulseCount;
      rt.intervalBurst = 1.0;
      rt.edgeFlash = 1.0;
    }

    rt.intervalBurst = Math.max(0, rt.intervalBurst - dt * 1.15);
    rt.edgeFlash = Math.max(0, rt.edgeFlash - dt * 1.7);

    // Read live power, cadence & speed directly from the zero-allocation ring buffer
    const livePower = liveTelemetryBuffer.instantPower;
    const livePower3s = liveTelemetryBuffer.power3sAvg;
    const liveCadence = liveTelemetryBuffer.cadence;
    const liveSpeedKmh = liveTelemetryBuffer.speedKmh;
    const activeZone = getActiveZone(state);

    rt.livePower = livePower;
    rt.livePower3s = livePower3s;
    rt.liveCadence = liveCadence;
    rt.liveSpeedKmh = liveSpeedKmh;
    rt.liveFtpPct = state.ftp > 0 ? Math.round((livePower3s / state.ftp) * 100) : 0;
    rt.liveHeartRate = liveTelemetryBuffer.heartRate;
    rt.liveHrConnected = state.hrStatus.status === 'connected';
    rt.liveTargetWatts = isFreeRide
      ? state.freeRideTargetWatts
      : state.activeSnapshot?.targetWatts ?? Math.round(state.ftp * 0.68);
    rt.liveTss = state.liveTss;
    rt.liveZoneHex = activeZone.hex;

    // Compute forward motion speed:
    // - In demoMode (Main Menu background): gentle cruise speed
    // - In ride screen: proportional to trainer virtual speed (keeps coasting briefly at finish)
    const isFinishCoast = !demoMode && state.runState === 'completed' && rt.finishPassDist < 16;
    const targetSpeedKmh = demoMode
      ? 34
      : isFinishCoast
        ? 30
        : state.runState === 'running' && livePower > 2
          ? Math.max(liveSpeedKmh, 14)
          : 0;
    const targetSpeedMps = targetSpeedKmh / 3.6;

    const damp = 1 - Math.exp(-3.6 * dt);
    rt.speedMps += (targetSpeedMps - rt.speedMps) * damp;
    rt.distance += rt.speedMps * dt;

    // Wheel rotation (700c wheel radius ~0.35m)
    rt.wheelRad += (rt.speedMps / 0.35) * dt;

    // 1:1 Bluetooth Cadence Matching: sync 3D cyclist crank & leg RPM directly to sensor RPM
    // (tracks live Bluetooth cadence even while warming up in idle/paused, and coasts smoothly to 0)
    const fallbackRpm = demoMode
      ? 86
      : isFinishCoast
        ? 70
        : state.runState === 'running' && livePower > 2
          ? 88
          : 0;
    const sensorRpm = demoMode
      ? 86
      : isFinishCoast
        ? Math.max(liveCadence, 68)
        : liveCadence;
    const matched = stepCadenceMatcher(
      rt.cadenceMatcher,
      {
        sensorRpm,
        lastPacketMs: demoMode ? 0 : liveTelemetryBuffer.cadenceTimestampMs,
        nowMs: Date.now(),
        enabled: !demoMode && state.cadenceMatchingEnabled,
        fallbackRpm,
      },
      dt
    );
    rt.cadenceRad = matched.crankRad;
    rt.modelCadenceRpm = matched.currentRpm;

    // Sync live model RPM, sensor attributes, camera FOV, and frustum culling counts to DOM at ~4 Hz (zero React re-renders)
    domSyncAccumRef.current += dt;
    if (domSyncAccumRef.current >= 0.25) {
      domSyncAccumRef.current = 0;
      if (viewportRef.current) {
        viewportRef.current.setAttribute('data-model-rpm', String(Math.round(rt.modelCadenceRpm)));
        viewportRef.current.setAttribute('data-sensor-rpm', String(Math.round(liveCadence)));
        viewportRef.current.setAttribute('data-cadence-matching', state.cadenceMatchingEnabled ? 'on' : 'off');
        viewportRef.current.setAttribute('data-cadence-source', liveTelemetryBuffer.cadenceSource);
        viewportRef.current.setAttribute('data-gps-route', state.activeGpsRoute?.id ?? 'urashima-loop');
        viewportRef.current.setAttribute('data-weather-mode', state.weatherMode);
        viewportRef.current.setAttribute('data-weather-phase', rt.weather.current.phase);
        const activeOverlays = [
          state.weatherOverlays.fog ? 'fog' : '',
          state.weatherOverlays.rain ? 'rain' : '',
          state.weatherOverlays.wind ? 'wind' : '',
          state.weatherOverlays.lightning ? 'lightning' : '',
          state.weatherOverlays.stormClouds ? 'stormClouds' : '',
        ]
          .filter(Boolean)
          .join(',');
        viewportRef.current.setAttribute('data-weather-overlays', activeOverlays || 'none');
        viewportRef.current.setAttribute(
          'data-road-bank-deg',
          THREE.MathUtils.radToDeg(rt.currentBankAngle).toFixed(1)
        );
        viewportRef.current.setAttribute('data-fov', camera.fov.toFixed(1));
        viewportRef.current.setAttribute('data-drawn-instances', String(rt.drawnInstances));
        viewportRef.current.setAttribute('data-culled-instances', String(rt.culledInstances));
        viewportRef.current.setAttribute('data-visible-step-gates', String(rt.visibleStepGateCount));
      }
    }

    // Double-peak pedal pulse (left & right power strokes)
    const rawPulse = Math.pow(Math.abs(Math.sin(rt.cadenceRad)), 3);
    rt.pedalPulse = rt.modelCadenceRpm > 5 ? rawPulse : 0;

    // Intensity scalar & active zone number (speed streaks hidden in Z1/Z2, active & faster in Z3+)
    const zoneNum = isFreeRide ? state.freeRideZone : state.activeSnapshot?.zone.zone ?? 2;
    rt.zoneNumber = demoMode ? 3 : zoneNum;
    const targetIntensity = demoMode
      ? 0.35
      : THREE.MathUtils.clamp((zoneNum - 1) / 5.5, 0.08, 1.0);
    rt.intensityNorm += (targetIntensity - rt.intensityNorm) * (1 - Math.exp(-2.5 * dt));

    // Smooth current road gradient (real GPX climb grade -> Free Ride terrain -> workout zone grade)
    const targetGrade = !demoMode
      ? rt.gpsRoute?.hasElevation
        ? sampleCompiledRouteGrade(rt.gpsRoute, rt.distance)
        : rt.freeRideTerrain
          ? sampleFreeRideGrade(rt.freeRideTerrain, rt.distance)
          : rt.elevationProfile
            ? sampleGradeAtTime(rt.elevationProfile, rt.workoutElapsedSec)
            : 0
      : 0;
    rt.currentGrade += (targetGrade - rt.currentGrade) * (1 - Math.exp(-14.0 * dt));
    rt.pitchAngle = Math.atan(rt.currentGrade);

    // Advance dynamic in-game weather cycle or layered manual weather overlays
    if (softwareGl && state.weatherMode !== 'cycle') {
      snapWeatherToMode(rt.weather, state.weatherMode, state.weatherOverlays);
    } else {
      stepWeatherRuntime(rt.weather, state.weatherMode, dt, state.weatherOverlays);
    }

    // Update GPS Art road curve & 30° banking LUT once per frame with far-horizon temporal smoothing
    updateRoadCurveLut(rt, dt);
    setActiveRoadCurveSource(rt.curveLutReady ? rt : null);

    // Lock cyclist & ground-ring bank angle 1:1 with the smoothed road deck at z=0 (zero lag = zero clipping)
    const targetBank = rt.curveLutReady ? sampleRoadBankAtZ(rt.distance, 0, rt) : 0;
    rt.currentBankAngle = targetBank;
    cameraBankRef.current += (targetBank - cameraBankRef.current) * (1 - Math.exp(-4.2 * dt));

    // Smooth banking lean INTO upcoming road curves (right turn -> tilts right, left turn -> tilts left)
    const activeCurvature = rt.curveLutReady
      ? rt.currentCurvature
      : getRoadCurvatureAt(rt.distance);
    const targetLean = computeCornerLeanAngle(activeCurvature, rt.curveLutReady, rt.speedMps);
    rt.leanAngle += (targetLean - rt.leanAngle) * (1 - Math.exp(-2.8 * dt));

    // Smoothly integrate 360° world-anchored skybox yaw as the rider turns through corners
    stepSmoothWorldHeading(rt, activeCurvature, rt.curveLutReady, rt.speedMps, dt);

    // Bounded adaptive forward FOV (46°..66°) limits peripheral overdraw while preserving road framing
    const aspect = Math.max(0.45, size.width / Math.max(1, size.height));
    const speedFovKick = rt.intensityNorm * Math.min(1, rt.speedMps / 11) * 3.8;
    const framing = computeAdaptiveCameraFraming(aspect, speedFovKick);

    // Dynamic climbing & banked-road camera elevation so the lifted deck stays centered cleanly
    const camBankLift = computeRoadBankLift(cameraBankRef.current) * 0.85;
    const climbCamY = framing.camY + camBankLift - rt.currentGrade * 1.1;
    const climbLookY = 1.38 + camBankLift + rt.currentGrade * 9.0;

    const nextFov = camera.fov + (framing.fov - camera.fov) * (1 - Math.exp(-5 * dt));
    const fovChanged = Math.abs(nextFov - camera.fov) > 0.002;
    if (fovChanged) {
      camera.fov = nextFov;
    }
    camera.position.x += (-rt.leanAngle * 0.72 - camera.position.x) * (1 - Math.exp(-2.8 * dt));
    camera.position.y += (climbCamY - camera.position.y) * (1 - Math.exp(-5 * dt));
    camera.position.z += (framing.camZ - camera.position.z) * (1 - Math.exp(-5 * dt));
    // Track lookAt.x alongside camera.position.x so rider lean never yaws the distant skybox back and forth
    camera.lookAt(camera.position.x * 0.92, climbLookY, -14);
    if (Math.abs(cameraBankRef.current) > 0.001) {
      camera.rotateZ(cameraBankRef.current * 0.26);
    }
    if (fovChanged) {
      camera.updateProjectionMatrix();
    }

    // Compute exact normalized rayDir.y of the minimum visible terrain edge at ROAD_Z_FAR
    // so 360° skybox skyline & distant horizon silhouettes align flush with zero gap underneath
    sampleRoadAtZ(
      rt.distance,
      ROAD_Z_FAR,
      _farRoadSample,
      rt.elevationProfile,
      rt.workoutElapsedSec,
      rt.freeRideTerrain
    );
    const terrainDrop =
      renderedTheme === 'causeway-embankment'
        ? CAUSEWAY_EMBANKMENT_DROP_M
        : renderedTheme === 'palm-grove'
          ? 0.08
          : 0;
    const farTerrainY = _farRoadSample.y - terrainDrop;
    const dyFar = farTerrainY - camera.position.y;
    const dzFar = ROAD_Z_FAR - camera.position.z;
    const targetHorizonRayY = dyFar / Math.max(1, Math.hypot(dzFar, dyFar));
    rt.horizonElevRad += (targetHorizonRayY - rt.horizonElevRad) * (1 - Math.exp(-8 * dt));

    // Extract normalized 6-plane camera frustum ONCE per frame for all instanced scenery culling
    camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    extractFrustumPlanes(_projScreenMatrix.elements, rt.frustumPlanes);
    rt.frustumReady = true;
    rt.cameraZ = camera.position.z;
    rt.drawnInstances = 0;
    rt.culledInstances = 0;

    // Report frame time to adaptive GraphicsGovernor (ignore giant spikes right after tab unhide)
    if (!demoMode && rawFrameMs > 1 && rawFrameMs < 240) {
      const isMidInterval = state.runState === 'running' && activeZone.zone >= 2;
      graphicsGovernor.recordFrame(rawFrameMs, Date.now(), {
        isMidInterval,
        softwareGl,
      });
    }

    // Measure live FPS (~2 Hz) whenever Diagnostics overlay is active
    if (measureFps) {
      fpsCounterRef.current.frames += 1;
      fpsCounterRef.current.elapsed += delta;
      if (fpsCounterRef.current.elapsed >= 0.5) {
        const measured = Math.round(
          fpsCounterRef.current.frames / fpsCounterRef.current.elapsed
        );
        onFpsSample(measured);
        fpsCounterRef.current.frames = 0;
        fpsCounterRef.current.elapsed = 0;
      }
    }
  });

  return null;
}

function PostEffects({
  bloom,
  chromaticAberration,
  quality,
  intensityNorm,
  bloomFactor,
}: {
  bloom: boolean;
  chromaticAberration: boolean;
  quality: QualityLevel;
  intensityNorm: number;
  bloomFactor: number;
}) {
  const bloomActive = bloom && bloomFactor > 0.001;
  if (!bloomActive && !chromaticAberration) return null;

  const baseBloom =
    quality === 'high' ? 0.95 + intensityNorm * 0.55 : 0.72 + intensityNorm * 0.3;
  const bloomIntensity = baseBloom * bloomFactor;
  const aberrAmount = chromaticAberration ? 0.0005 + intensityNorm * 0.0022 : 0;
  _aberrationVec.set(aberrAmount, aberrAmount * 0.65);

  return (
    <EffectComposer multisampling={0}>
      {bloomActive ? (
        <Bloom
          mipmapBlur
          // Threshold above 1.0 keeps non-emissive white helmet/frame/socks/shoes crisp with no glow halo
          luminanceThreshold={1.06}
          intensity={bloomIntensity}
          radius={0.62}
        />
      ) : (
        <></>
      )}
      {chromaticAberration ? (
        <ChromaticAberration
          blendFunction={BlendFunction.NORMAL}
          offset={_aberrationVec}
          radialModulation={false}
          modulationOffset={0.15}
        />
      ) : (
        <></>
      )}
    </EffectComposer>
  );
}

/**
 * Isolated 2D viewport HUD overlays (Zone/Grade banner, top-right Navigation map, 5s step
 * countdown, scenery transition toast, and Paused overlay). Keeping these in a sibling
 * component ensures the 3D <Canvas> never re-renders on live telemetry updates.
 */
function ViewportHudOverlays({
  transitionBanner,
}: {
  transitionBanner: string | null;
}) {
  const sceneryTheme = useAppStore((s) => s.sceneryTheme);
  const ftp = useAppStore((s) => s.ftp);
  const intensityOffsetPct = useAppStore((s) => s.intensityOffsetPct);
  const activeSnapshot = useAppStore((s) => s.activeSnapshot);
  const runState = useAppStore((s) => s.runState);
  const rideMode = useAppStore((s) => s.rideMode);
  const freeRideGrade = useAppStore((s) => s.freeRideGrade);
  const autoPaused = useAppStore((s) => s.autoPaused);
  const activeGpsRoute = useAppStore((s) => s.activeGpsRoute);
  const rideDistanceM = useAppStore((s) => s.rideDistanceM);
  const zone = useAppStore(getActiveZone);

  const gpsTraversal = useMemo(
    () => sampleRouteTraversal(activeGpsRoute, rideDistanceM),
    [activeGpsRoute, rideDistanceM]
  );

  const nextSummitInfo = useMemo(
    () => findNextRouteSummit(activeGpsRoute, rideDistanceM),
    [activeGpsRoute, rideDistanceM]
  );

  const countdownSec =
    rideMode === 'workout' && runState === 'running'
      ? activeSnapshot?.countdownSec ?? null
      : null;
  const nextStep = activeSnapshot?.nextStep ?? null;
  const hasRealGpxElevation = Boolean(activeGpsRoute?.hasElevation);
  const gradePct = hasRealGpxElevation
    ? Math.round(sampleCompiledRouteGrade(activeGpsRoute, rideDistanceM) * 1000) / 10
    : rideMode === 'freeride'
      ? Math.round(freeRideGrade * 1000) / 10
      : Math.round(getZoneGradient(zone.zone, sceneryTheme) * 100);
  const showDecimalGrade = hasRealGpxElevation || rideMode === 'freeride';
  const gradeLabel =
    Math.abs(gradePct) < 0.2
      ? 'FLAT 0%'
      : gradePct > 0
        ? `+${gradePct.toFixed(showDecimalGrade ? 1 : 0)}% GRADE`
        : `${gradePct.toFixed(1)}% DESCENT`;

  const summitDistLabel = nextSummitInfo
    ? nextSummitInfo.distanceAheadM >= 1000
      ? `${(nextSummitInfo.distanceAheadM / 1000).toFixed(2)} km`
      : `${Math.round(nextSummitInfo.distanceAheadM)} m`
    : null;
  const summitClose = Boolean(nextSummitInfo && nextSummitInfo.distanceAheadM <= 500);

  return (
    <>
      <div
        className={`pointer-events-none absolute top-2.5 left-2.5 z-10 flex flex-col items-start gap-1.5 ${
          activeGpsRoute ? 'right-[10.5rem] sm:right-[11.5rem]' : 'right-2.5'
        }`}
      >
        <div
          className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1 rounded border text-xs font-display tracking-wider uppercase leading-snug"
          style={{
            backgroundColor: 'rgba(8, 7, 24, 0.84)',
            borderColor: zone.borderHex,
            color: zone.glowHex,
            boxShadow: `0 0 12px ${zone.bgTint}`,
          }}
          data-testid="zone-grade-banner"
        >
          <span className="min-w-0">
            {rideMode === 'freeride' ? 'FREE RIDE · ' : ''}
            {zone.code} {zone.name}
          </span>
          <span className="tabular-nums text-cyan-200 whitespace-nowrap">
            {gradeLabel}
          </span>
        </div>

        {nextSummitInfo && summitDistLabel && (
          <div
            className={`inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1 rounded border text-[11px] font-display font-bold tracking-wider uppercase leading-snug ${
              summitClose
                ? 'border-amber-300/90 text-amber-200 bg-[#1a0d2a]/90 shadow-[0_0_14px_rgba(255,196,61,0.35)]'
                : 'border-amber-400/55 text-amber-200/95 bg-[#0a071d]/85'
            }`}
            data-testid="summit-approach-banner"
          >
            <span className="truncate">{nextSummitInfo.summit.label}</span>
            <span className="tabular-nums text-cyan-200 whitespace-nowrap">
              {summitDistLabel}
            </span>
            <span className="tabular-nums text-pink-300 whitespace-nowrap">
              {nextSummitInfo.summit.elevationM}m
            </span>
          </div>
        )}
      </div>

      {activeGpsRoute && (
        <div
          className="pointer-events-none absolute top-0 right-0 z-10 w-40 sm:w-44 rounded-bl-lg border-l border-b border-cyan-500/22 bg-[#08061a]/44 px-1.5 pt-1 pb-0.5 shadow-[0_0_12px_rgba(0,240,255,0.1)] backdrop-blur-[2px]"
          data-testid="gps-route-minimap"
        >
          <div className="flex items-center justify-between gap-1.5 text-xs font-sans font-bold uppercase tracking-[0.06em] text-cyan-100 leading-none mb-1">
            <span>Map</span>
            <span className="flex items-center gap-1">
              {!gpsTraversal.isCircuit && gpsTraversal.direction === -1 && (
                <span className="text-[10px] font-bold text-amber-300 tracking-wider">REV</span>
              )}
              <span
                className="text-sm font-extrabold tabular-nums text-pink-200 leading-none"
                data-testid="gps-route-pct"
              >
                {Math.round(gpsTraversal.traced01 * 100)}%
              </span>
            </span>
          </div>
          <GpsRoutePreviewSvg
            points={activeGpsRoute.previewPoints}
            tracedProgress01={gpsTraversal.traced01}
            riderProgress01={gpsTraversal.riderPos01}
            matchAspectRatio
            targetWidth={164}
            minHeight={36}
            maxHeight={148}
            padding={3}
            label="GPS route map"
          />
        </div>
      )}

      {countdownSec !== null && (
        <div
          className="pointer-events-none absolute inset-x-0 top-12 flex flex-col items-center z-20"
          data-testid="step-countdown-cue"
        >
          <div
            className="px-5 py-2.5 rounded-lg border-2 text-center"
            style={{
              backgroundColor: 'rgba(8, 6, 22, 0.9)',
              borderColor: '#ff8c1a',
              boxShadow: '0 0 24px rgba(255, 140, 26, 0.55)',
            }}
          >
            <div className="font-display text-3xl sm:text-4xl font-extrabold tabular-nums text-amber-300 text-glow-amber">
              {countdownSec}
            </div>
            {nextStep && (
              <div className="text-xs sm:text-sm font-semibold tracking-wide text-slate-200 mt-0.5">
                Next: {nextStep.label} ·{' '}
                {Math.round(nextStep.powerLow * ftp * (1 + intensityOffsetPct / 100))} W
              </div>
            )}
          </div>
        </div>
      )}

      {transitionBanner && (
        <div
          className="pointer-events-none absolute inset-x-0 top-12 flex justify-center z-20"
          data-testid="scenery-transition-banner"
        >
          <div className="px-4 py-1.5 rounded-md border border-pink-400/75 bg-[#09051c]/90 text-xs font-display font-bold tracking-[0.18em] text-pink-200 uppercase shadow-[0_0_18px_rgba(255,42,157,0.35)]">
            Entering {transitionBanner}
          </div>
        </div>
      )}

      {runState === 'paused' && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#060412]/45 z-10"
          data-testid="paused-overlay"
        >
          <div className="neon-frame-magenta rounded-xl px-7 py-4 text-center">
            <div className="font-display text-2xl font-bold tracking-widest text-pink-300 text-glow-magenta">
              {autoPaused ? 'AUTO-PAUSED' : 'PAUSED'}
            </div>
            <div className="text-sm text-slate-300 mt-1">
              {autoPaused
                ? 'Pedalling stopped for 5s · Start pedalling or press Resume to continue'
                : 'Press Space or Resume to continue · ERG set to safe standby (50 W)'}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

interface NeonWorldCanvasProps {
  demoMode?: boolean;
}

export function NeonWorldCanvas({ demoMode = false }: NeonWorldCanvasProps) {
  // Coarse structural settings only — live power, cadence, speed, HR, and history are read
  // directly inside useFrame via liveTelemetryBuffer & runtimeRef with zero React re-renders.
  const sceneryTheme = useAppStore((s) => s.sceneryTheme);
  const weatherMode = useAppStore((s) => s.weatherMode);
  const quality = useAppStore((s) => s.quality);
  const frameRateCap = useAppStore((s) => s.frameRateCap);
  const particlesEnabled = useAppStore((s) => s.particlesEnabled);
  const neonEmissionScale = useAppStore((s) => s.neonEmissionScale);
  const bloomFactor = useAppStore((s) => s.bloomFactor);
  const jerseyColor = useAppStore((s) => s.jerseyColor);
  const showHoloCards = useAppStore((s) => s.showHoloCards);
  const showDiagnostics = useAppStore((s) => s.showDiagnostics);
  const setFps = useAppStore((s) => s.setFps);
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const rideMode = useAppStore((s) => s.rideMode);
  const zoneHex = useAppStore((s) => getActiveZone(s).hex);
  const zoneCode = useAppStore((s) => getActiveZone(s).code);
  const zoneNumber = useAppStore((s) => getActiveZone(s).zone);

  const [contextLost, setContextLost] = useState(false);
  const [isDocumentHidden, setIsDocumentHidden] = useState<boolean>(
    () => typeof document !== 'undefined' && document.hidden
  );
  const [renderedTheme, setRenderedTheme] = useState<SceneryTheme>(sceneryTheme);
  const [transitionBanner, setTransitionBanner] = useState<string | null>(null);
  const prevThemeRef = useRef<SceneryTheme>(sceneryTheme);
  const softwareGl = useMemo(() => isSoftwareWebGl(), []);
  const [renderConfig, setRenderConfig] = useState<EffectiveRenderConfig>(() =>
    graphicsGovernor.getConfig(softwareGl)
  );
  const renderConfigRef = useRef<EffectiveRenderConfig>(renderConfig);
  renderConfigRef.current = renderConfig;

  const runtimeRef = useRef<WorldRuntimeState>(createWorldRuntime());
  const viewportRef = useRef<HTMLDivElement>(null);
  const elevationProfile = useMemo(
    () => (demoMode ? null : buildWorkoutElevationProfile(activeWorkout, sceneryTheme)),
    [activeWorkout, demoMode, sceneryTheme]
  );

  // Pause 3D rendering cleanly when tab/app is hidden (workout worker, BLE & recorder continue)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setIsDocumentHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Subscribe to adaptive GraphicsGovernor transitions & base quality updates
  useEffect(() => {
    graphicsGovernor.setBaseQuality(quality);
    setRenderConfig(graphicsGovernor.getConfig(softwareGl));
    return graphicsGovernor.subscribe(() => {
      setRenderConfig(graphicsGovernor.getConfig(softwareGl));
    });
  }, [quality, softwareGl]);

  // Show a brief non-blocking horizon banner when scenery transitions mid-ride
  useEffect(() => {
    if (prevThemeRef.current === sceneryTheme) return;
    prevThemeRef.current = sceneryTheme;
    if (demoMode) return;
    setTransitionBanner(getSceneryDisplayName(sceneryTheme));
    const timer = window.setTimeout(() => setTransitionBanner(null), 3400);
    return () => window.clearTimeout(timer);
  }, [sceneryTheme, demoMode]);

  // Uncapped by default (frameRateCap === 0); pace only when the user explicitly selects 30/60/144 FPS
  const activeFpsCap: FrameRateCap = frameRateCap;
  const useFpsCapPacer = !isDocumentHidden && !softwareGl && activeFpsCap > 0;
  const canvasFrameloop: 'always' | 'demand' | 'never' = isDocumentHidden
    ? 'never'
    : softwareGl || useFpsCapPacer
      ? 'demand'
      : 'always';

  return (
    <div
      ref={viewportRef}
      className="relative w-full h-full overflow-hidden bg-[#070414]"
      data-testid="neon-world-viewport"
      data-theme={sceneryTheme}
      data-rendered-theme={renderedTheme}
      data-weather-mode={weatherMode}
      data-zone={zoneCode}
      data-speed-streaks={particlesEnabled && zoneNumber >= 3 && quality !== 'low' ? 'active' : 'hidden'}
      data-particles={particlesEnabled ? 'on' : 'off'}
      data-draw-distance={ROAD_Z_SPAN}
      data-fps-cap={activeFpsCap === 0 ? 'uncapped' : String(activeFpsCap)}
      data-gov-stage={renderConfig.degradationStage}
    >
      {contextLost ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#09051a] text-cyan-200 p-6 text-center">
          <div>
            <p className="font-display text-lg text-cyan-300">WebGL Context Interrupted</p>
            <p className="text-sm text-slate-300 mt-1">
              Restoring 3D synthwave renderer automatically...
            </p>
          </div>
        </div>
      ) : (
        <Canvas
          frameloop={canvasFrameloop}
          dpr={[1, renderConfig.dprMax]}
          camera={{
            fov: 60,
            near: WORLD_CAMERA_NEAR,
            far: WORLD_CAMERA_FAR,
            position: [0, 2.25, 4.7],
          }}
          gl={{
            antialias: !softwareGl && quality !== 'low',
            powerPreference: 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.12,
          }}
          onCreated={({ gl }) => {
            const canvas = gl.domElement;
            const handleLost = (e: Event) => {
              e.preventDefault();
              setContextLost(true);
            };
            const handleRestored = () => setContextLost(false);
            canvas.addEventListener('webglcontextlost', handleLost, false);
            canvas.addEventListener('webglcontextrestored', handleRestored, false);
          }}
        >
          <SceneryTransitionRig
            runtimeRef={runtimeRef}
            targetTheme={sceneryTheme}
            renderedTheme={renderedTheme}
            onSwapTheme={setRenderedTheme}
            instant={demoMode || softwareGl}
          />

          <StudioEnvironment />
          <ShaderPrecompiler enabled={!softwareGl} sceneryTheme={renderedTheme} />

          <SceneDriver
            runtimeRef={runtimeRef}
            viewportRef={viewportRef}
            renderConfigRef={renderConfigRef}
            elevationProfile={elevationProfile}
            renderedTheme={renderedTheme}
            demoMode={demoMode}
            softwareGl={softwareGl}
            measureFps={showDiagnostics && !demoMode}
            onFpsSample={setFps}
          />
          <SoftwareGlPacer enabled={softwareGl && !isDocumentHidden} />
          <FpsCapPacer
            enabled={useFpsCapPacer}
            fpsCap={activeFpsCap === 0 ? 60 : activeFpsCap}
          />

          <SceneryThemes
            runtimeRef={runtimeRef}
            sceneryTheme={renderedTheme}
            quality={quality}
            neonEmissionScale={neonEmissionScale}
          />
          <LandmarkTower
            runtimeRef={runtimeRef}
            sceneryTheme={renderedTheme}
            rideMode={rideMode}
            demoMode={demoMode}
            neonEmissionScale={neonEmissionScale}
          />
          {!demoMode && rideMode === 'workout' && (
            <WorkoutStepGates
              runtimeRef={runtimeRef}
              steps={activeWorkout.timeline}
              totalDurationSec={activeWorkout.totalDuration}
            />
          )}
          <NeonRoad
            runtimeRef={runtimeRef}
            zoneHex={zoneHex}
            sceneryTheme={renderedTheme}
            quality={quality}
          />
          {!demoMode && <SummitArches runtimeRef={runtimeRef} />}
          {!demoMode && rideMode === 'workout' && (
            <FinishSign
              runtimeRef={runtimeRef}
              totalDurationSec={activeWorkout.totalDuration}
              estimatedTss={activeWorkout.estimatedTss}
            />
          )}
          <NeonCyclist
            runtimeRef={runtimeRef}
            zoneHex={zoneHex}
            jerseyColor={jerseyColor}
          />
          <SpeedEffects
            runtimeRef={runtimeRef}
            quality={quality}
            enabled={particlesEnabled}
          />
          <WeatherEffects
            runtimeRef={runtimeRef}
            sceneryTheme={renderedTheme}
            quality={quality}
          />

          {!demoMode && <HoloDataCards visible={showHoloCards} runtimeRef={runtimeRef} />}

          {!softwareGl && (
            <PostEffects
              bloom={renderConfig.bloom}
              chromaticAberration={renderConfig.chromaticAberration}
              quality={quality}
              intensityNorm={Math.min(1, Math.max(0, (zoneNumber - 1) / 5.5))}
              bloomFactor={renderedTheme === 'branch-a-countryside' ? bloomFactor * 0.22 : bloomFactor}
            />
          )}
        </Canvas>
      )}

      {!demoMode && <ViewportHudOverlays transitionBanner={transitionBanner} />}
    </div>
  );
}
