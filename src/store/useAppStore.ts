import { create } from 'zustand';
import { MusicFollowMode, MusicZone } from '../audio/musicEngineLogic';
import {
  clampAudioVolume,
  DEFAULT_AUDIO_MASTER_VOLUME,
  DEFAULT_AUDIO_MENU_VOLUME,
  DEFAULT_AUDIO_RIDE_VOLUME,
} from '../audio/synthwaveMath';
import { evaluateAutoPause } from '../core/autoPause';
import { FREE_RIDE_SESSION_WORKOUT } from '../core/builtInWorkouts';
import { DEFAULT_LIBRARY_WORKOUTS } from '../core/repoWorkouts';
import {
  deriveWorkoutMetaFromRelativePath,
  mergeLastRiddenFromSavedRides,
  normalizeFolderPath,
  resolveInitialActiveWorkout,
} from '../core/workoutLibrary';
import {
  clampFreeRideCenterWatts,
  computeFreeRideTargetWatts,
  computeGradeSimTargetWatts,
  createFreeRideTerrain,
  FreeRideTerrainProfile,
  sampleFreeRideGrade,
  stepFreeRideWatts,
} from '../core/freeRide';
import { buildFtpRampTestWorkout, isFtpRampTestWorkout } from '../core/ftpRampTest';
import type { WorkoutBuilderDraft } from '../core/workoutBuilder';
import {
  ActiveStepSnapshot,
  calculateCaloriesFromKj,
} from '../core/workoutEngine';
import { COGGAN_ZONES, getEffectiveFtp, PowerZoneInfo, ZoneNumber } from '../core/zones';
import { ParsedWorkout, parseZwoWorkout } from '../core/zwoParser';
import { DeviceManager } from '../devices/deviceManager';
import {
  ErgSpiralAndRampController,
  PowerMatchController,
  scaleGradeByTrainerDifficulty,
} from '../core/ergControl';
import {
  CadenceSource,
  CadenceStatusSnapshot,
  HeartRateStatusSnapshot,
  PowerMeterStatusSnapshot,
  PowerSource,
  SavedDeviceRecord,
  TrainerStatusSnapshot,
} from '../devices/types';
import { WorkoutEngine, WorkoutTickEvent } from '../logic/WorkoutEngine';
import {
  buildActiveGpsRoute,
  CompiledGpsRoute,
  GpsRoutePresetId,
  isValidGpsRoutePresetId,
  sampleCompiledRouteGrade,
} from '../recording/gpsRoutes';
import type { NormalizedPoint } from '../recording/lineArtTracer';
import { finalizeRecoveryToSavedRide, RideRecorder } from '../recording/rideRecorder';
import {
  appendActiveRideCheckpoint,
  clearActiveRideCheckpoint,
  deleteSavedRide,
  listSavedRides,
  loadUnfinishedRide,
  saveCompletedRide,
} from '../recording/rideStorage';
import {
  liveTelemetryBuffer,
  liveTssTracker,
  rideHistoryBuffer,
} from '../recording/telemetryBuffer';
import {
  formatFitActivityName,
  getSceneryDisplayName,
  SavedRide,
  UnfinishedRideRecovery,
} from '../recording/types';
import { VIRTUAL_START_ALTITUDE_M } from '../recording/virtualGps';
import { getBrowserCompatibility } from '../utils/browserCheck';
import { wakeLockController } from '../utils/wakeLock';
import {
  detectRecommendedQuality,
  graphicsGovernor,
} from '../world/graphicsGovernor';
import { getZoneGradient } from '../world/roadMath';
import {
  DEFAULT_WEATHER_OVERLAYS,
  hasAnyWeatherOverlay,
  WeatherMode,
  WeatherOverlayKey,
  WeatherOverlays,
} from '../world/weatherSystem';

export type AppScreen = 'menu' | 'library' | 'ride';
export type ModalType = 'devices' | 'settings' | 'routes' | 'summary' | 'rides' | 'builder' | null;
export type SceneryTheme =
  | 'neon-city'
  | 'neon-city-night'
  | 'neon-city-morning'
  | 'palm-grove'
  | 'cloud-horizon'
  | 'causeway-embankment'
  | 'branch-a-countryside';
export type SceneryCycleMinutes = 0 | 5 | 10 | 15;
export type QualityLevel = 'low' | 'medium' | 'high';
export type FrameRateCap = 0 | 30 | 60 | 144;
export type TextScale = 'standard' | 'large';
export type WorkoutRunState = 'idle' | 'running' | 'paused' | 'completed';
export type RideMode = 'workout' | 'freeride';
export type TrainerControlMode = 'erg' | 'resistance';

export const SCENERY_CYCLE_ORDER: readonly SceneryTheme[] = [
  'neon-city',
  'neon-city-night',
  'neon-city-morning',
  'palm-grove',
  'cloud-horizon',
  'causeway-embankment',
  'branch-a-countryside',
];

export interface RideHistorySample {
  timeSec: number;
  power: number;
  heartRate: number;
  targetWatts: number;
  cadence: number;
}

interface PersistedSettings {
  ftp: number;
  sceneryTheme: SceneryTheme;
  sceneryCycleMinutes: SceneryCycleMinutes;
  weatherMode: WeatherMode;
  weatherOverlays: WeatherOverlays;
  gpsRoutePreset: GpsRoutePresetId;
  gpsRouteTargetKm: number;
  customGpsRouteName: string;
  customGpsRoutePoints: NormalizedPoint[];
  customGpsRouteClosed: boolean;
  importedGpxName: string;
  importedGpxPoints: NormalizedPoint[];
  importedGpxElevationsM: number[] | null;
  importedGpxDistanceKm: number;
  importedGpxClosed: boolean;
  importedGpxOriginLat: number | null;
  importedGpxOriginLon: number | null;
  freeRideGradeSimEnabled: boolean;
  trainerDifficultyPct: number;
  ergSpiralProtectionEnabled: boolean;
  ergSoftRampEnabled: boolean;
  powerMatchEnabled: boolean;
  intervalBeepsEnabled: boolean;
  quality: QualityLevel;
  qualityOverride: QualityLevel | null;
  frameRateCap: FrameRateCap;
  particlesEnabled: boolean;
  neonEmissionScale: number;
  bloomFactor: number;
  jerseyColor: string;
  textScale: TextScale;
  minimalMode: boolean;
  showDiagnostics: boolean;
  showHoloCards: boolean;
  showFps: boolean;
  showGraph: boolean;
  simulationEnabled: boolean;
  autoPauseEnabled: boolean;
  cadenceMatchingEnabled: boolean;
  audioEnabled: boolean;
  audioMuted: boolean;
  audioMasterVolume: number;
  audioMenuVolume: number;
  audioRideVolume: number;
  musicFollowMode: MusicFollowMode;
  lastStartedWorkoutId: string | null;
  workoutLastRidden: Record<string, number>;
  customFolders: string[];
}

interface StoredCustomWorkout {
  id: string;
  folderPath: string;
  fallbackName: string;
  xml: string;
}

const STORAGE_KEY = 'neonvelo_settings_v1';
const CUSTOM_WORKOUTS_STORAGE_KEY = 'neonvelo_custom_workouts_v1';
const initialAutoQuality = detectRecommendedQuality();

function loadPersistedSettings(): PersistedSettings {
  const defaults: PersistedSettings = {
    ftp: 315,
    sceneryTheme: 'neon-city',
    sceneryCycleMinutes: 5,
    weatherMode: 'cycle',
    weatherOverlays: { ...DEFAULT_WEATHER_OVERLAYS },
    gpsRoutePreset: 'bike-line-art',
    gpsRouteTargetKm: 15,
    customGpsRouteName: '',
    customGpsRoutePoints: [],
    customGpsRouteClosed: false,
    importedGpxName: '',
    importedGpxPoints: [],
    importedGpxElevationsM: null,
    importedGpxDistanceKm: 0,
    importedGpxClosed: false,
    importedGpxOriginLat: null,
    importedGpxOriginLon: null,
    freeRideGradeSimEnabled: false,
    trainerDifficultyPct: 50,
    ergSpiralProtectionEnabled: true,
    ergSoftRampEnabled: true,
    powerMatchEnabled: false,
    intervalBeepsEnabled: true,
    quality: initialAutoQuality.quality,
    qualityOverride: null,
    frameRateCap: 0,
    particlesEnabled: true,
    neonEmissionScale: 1.0,
    bloomFactor: 1.0,
    jerseyColor: '#f4500f',
    textScale: 'standard',
    minimalMode: false,
    showDiagnostics: false,
    showHoloCards: true,
    showFps: false,
    showGraph: true,
    simulationEnabled: true,
    autoPauseEnabled: true,
    cadenceMatchingEnabled: true,
    audioEnabled: true,
    audioMuted: false,
    audioMasterVolume: DEFAULT_AUDIO_MASTER_VOLUME,
    audioMenuVolume: DEFAULT_AUDIO_MENU_VOLUME,
    audioRideVolume: DEFAULT_AUDIO_RIDE_VOLUME,
    musicFollowMode: 'target',
    lastStartedWorkoutId: null,
    workoutLastRidden: {},
    customFolders: [],
  };

  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return {
      ftp:
        typeof parsed.ftp === 'number' && parsed.ftp >= 80 && parsed.ftp <= 600
          ? Math.round(parsed.ftp)
          : defaults.ftp,
      sceneryTheme:
        parsed.sceneryTheme === 'neon-city' ||
        parsed.sceneryTheme === 'neon-city-night' ||
        parsed.sceneryTheme === 'neon-city-morning' ||
        parsed.sceneryTheme === 'palm-grove' ||
        parsed.sceneryTheme === 'cloud-horizon' ||
        parsed.sceneryTheme === 'causeway-embankment' ||
        parsed.sceneryTheme === 'branch-a-countryside'
          ? parsed.sceneryTheme
          : defaults.sceneryTheme,
      sceneryCycleMinutes:
        parsed.sceneryCycleMinutes === 0 ||
        parsed.sceneryCycleMinutes === 5 ||
        parsed.sceneryCycleMinutes === 10 ||
        parsed.sceneryCycleMinutes === 15
          ? parsed.sceneryCycleMinutes
          : defaults.sceneryCycleMinutes,
      weatherMode:
        parsed.weatherMode === 'cycle' ||
        parsed.weatherMode === 'clear' ||
        parsed.weatherMode === 'fog' ||
        parsed.weatherMode === 'rain' ||
        parsed.weatherMode === 'storm' ||
        parsed.weatherMode === 'custom'
          ? parsed.weatherMode
          : defaults.weatherMode,
      weatherOverlays: {
        fog: Boolean(parsed.weatherOverlays?.fog),
        rain: Boolean(parsed.weatherOverlays?.rain),
        wind: Boolean(parsed.weatherOverlays?.wind),
        lightning: Boolean(parsed.weatherOverlays?.lightning),
        stormClouds: Boolean(parsed.weatherOverlays?.stormClouds),
      },
      gpsRoutePreset: isValidGpsRoutePresetId(parsed.gpsRoutePreset)
        ? parsed.gpsRoutePreset
        : defaults.gpsRoutePreset,
      gpsRouteTargetKm:
        typeof parsed.gpsRouteTargetKm === 'number' &&
        Number.isFinite(parsed.gpsRouteTargetKm) &&
        parsed.gpsRouteTargetKm >= 0 &&
        parsed.gpsRouteTargetKm <= 120
          ? Math.round(parsed.gpsRouteTargetKm)
          : defaults.gpsRouteTargetKm,
      customGpsRouteName:
        typeof parsed.customGpsRouteName === 'string'
          ? parsed.customGpsRouteName.slice(0, 64)
          : defaults.customGpsRouteName,
      customGpsRoutePoints: Array.isArray(parsed.customGpsRoutePoints)
        ? parsed.customGpsRoutePoints
            .filter(
              (p): p is NormalizedPoint =>
                Boolean(p) &&
                typeof p.x === 'number' &&
                typeof p.y === 'number' &&
                Number.isFinite(p.x) &&
                Number.isFinite(p.y)
            )
            .slice(0, 600)
        : defaults.customGpsRoutePoints,
      customGpsRouteClosed:
        typeof parsed.customGpsRouteClosed === 'boolean'
          ? parsed.customGpsRouteClosed
          : defaults.customGpsRouteClosed,
      importedGpxName:
        typeof parsed.importedGpxName === 'string'
          ? parsed.importedGpxName.slice(0, 80)
          : defaults.importedGpxName,
      importedGpxPoints: Array.isArray(parsed.importedGpxPoints)
        ? parsed.importedGpxPoints
            .filter(
              (p): p is NormalizedPoint =>
                Boolean(p) &&
                typeof p.x === 'number' &&
                typeof p.y === 'number' &&
                Number.isFinite(p.x) &&
                Number.isFinite(p.y)
            )
            .slice(0, 600)
        : defaults.importedGpxPoints,
      importedGpxElevationsM: Array.isArray(parsed.importedGpxElevationsM)
        ? parsed.importedGpxElevationsM
            .filter((e): e is number => typeof e === 'number' && Number.isFinite(e))
            .slice(0, 600)
        : defaults.importedGpxElevationsM,
      importedGpxDistanceKm:
        typeof parsed.importedGpxDistanceKm === 'number' &&
        Number.isFinite(parsed.importedGpxDistanceKm) &&
        parsed.importedGpxDistanceKm >= 0 &&
        parsed.importedGpxDistanceKm <= 1000
          ? parsed.importedGpxDistanceKm
          : defaults.importedGpxDistanceKm,
      importedGpxClosed:
        typeof parsed.importedGpxClosed === 'boolean'
          ? parsed.importedGpxClosed
          : defaults.importedGpxClosed,
      importedGpxOriginLat:
        typeof parsed.importedGpxOriginLat === 'number' &&
        Number.isFinite(parsed.importedGpxOriginLat) &&
        parsed.importedGpxOriginLat >= -90 &&
        parsed.importedGpxOriginLat <= 90
          ? parsed.importedGpxOriginLat
          : defaults.importedGpxOriginLat,
      importedGpxOriginLon:
        typeof parsed.importedGpxOriginLon === 'number' &&
        Number.isFinite(parsed.importedGpxOriginLon) &&
        parsed.importedGpxOriginLon >= -180 &&
        parsed.importedGpxOriginLon <= 180
          ? parsed.importedGpxOriginLon
          : defaults.importedGpxOriginLon,
      freeRideGradeSimEnabled:
        typeof parsed.freeRideGradeSimEnabled === 'boolean'
          ? parsed.freeRideGradeSimEnabled
          : defaults.freeRideGradeSimEnabled,
      trainerDifficultyPct:
        typeof parsed.trainerDifficultyPct === 'number' &&
        Number.isFinite(parsed.trainerDifficultyPct)
          ? Math.max(0, Math.min(100, Math.round(parsed.trainerDifficultyPct)))
          : defaults.trainerDifficultyPct,
      ergSpiralProtectionEnabled:
        typeof parsed.ergSpiralProtectionEnabled === 'boolean'
          ? parsed.ergSpiralProtectionEnabled
          : defaults.ergSpiralProtectionEnabled,
      ergSoftRampEnabled:
        typeof parsed.ergSoftRampEnabled === 'boolean'
          ? parsed.ergSoftRampEnabled
          : defaults.ergSoftRampEnabled,
      powerMatchEnabled:
        typeof parsed.powerMatchEnabled === 'boolean'
          ? parsed.powerMatchEnabled
          : defaults.powerMatchEnabled,
      intervalBeepsEnabled:
        typeof parsed.intervalBeepsEnabled === 'boolean'
          ? parsed.intervalBeepsEnabled
          : defaults.intervalBeepsEnabled,
      qualityOverride:
        parsed.qualityOverride === 'low' ||
        parsed.qualityOverride === 'medium' ||
        parsed.qualityOverride === 'high'
          ? parsed.qualityOverride
          : null,
      quality:
        parsed.qualityOverride === 'low' ||
        parsed.qualityOverride === 'medium' ||
        parsed.qualityOverride === 'high'
          ? parsed.qualityOverride
          : defaults.quality,
      frameRateCap:
        parsed.frameRateCap === 0 ||
        parsed.frameRateCap === 30 ||
        parsed.frameRateCap === 60 ||
        parsed.frameRateCap === 144
          ? parsed.frameRateCap
          : defaults.frameRateCap,
      particlesEnabled:
        typeof parsed.particlesEnabled === 'boolean'
          ? parsed.particlesEnabled
          : defaults.particlesEnabled,
      neonEmissionScale:
        typeof parsed.neonEmissionScale === 'number' && Number.isFinite(parsed.neonEmissionScale)
          ? Math.max(0, Math.min(2, parsed.neonEmissionScale))
          : defaults.neonEmissionScale,
      bloomFactor:
        typeof parsed.bloomFactor === 'number' && Number.isFinite(parsed.bloomFactor)
          ? Math.max(0, Math.min(2, parsed.bloomFactor))
          : defaults.bloomFactor,
      jerseyColor:
        typeof parsed.jerseyColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.jerseyColor)
          ? parsed.jerseyColor.toLowerCase()
          : defaults.jerseyColor,
      textScale:
        parsed.textScale === 'standard' || parsed.textScale === 'large'
          ? parsed.textScale
          : defaults.textScale,
      minimalMode:
        typeof parsed.minimalMode === 'boolean' ? parsed.minimalMode : defaults.minimalMode,
      showDiagnostics:
        typeof parsed.showDiagnostics === 'boolean'
          ? parsed.showDiagnostics
          : defaults.showDiagnostics,
      showHoloCards:
        typeof parsed.showHoloCards === 'boolean'
          ? parsed.showHoloCards
          : defaults.showHoloCards,
      showFps: typeof parsed.showFps === 'boolean' ? parsed.showFps : defaults.showFps,
      showGraph: typeof parsed.showGraph === 'boolean' ? parsed.showGraph : defaults.showGraph,
      simulationEnabled:
        typeof parsed.simulationEnabled === 'boolean'
          ? parsed.simulationEnabled
          : defaults.simulationEnabled,
      autoPauseEnabled:
        typeof parsed.autoPauseEnabled === 'boolean'
          ? parsed.autoPauseEnabled
          : defaults.autoPauseEnabled,
      cadenceMatchingEnabled:
        typeof parsed.cadenceMatchingEnabled === 'boolean'
          ? parsed.cadenceMatchingEnabled
          : defaults.cadenceMatchingEnabled,
      audioEnabled:
        typeof parsed.audioEnabled === 'boolean' ? parsed.audioEnabled : defaults.audioEnabled,
      audioMuted:
        typeof parsed.audioMuted === 'boolean' ? parsed.audioMuted : defaults.audioMuted,
      audioMasterVolume: clampAudioVolume(parsed.audioMasterVolume, defaults.audioMasterVolume),
      audioMenuVolume: clampAudioVolume(parsed.audioMenuVolume, defaults.audioMenuVolume),
      audioRideVolume: clampAudioVolume(parsed.audioRideVolume, defaults.audioRideVolume),
      musicFollowMode:
        parsed.musicFollowMode === 'target' || parsed.musicFollowMode === 'actual'
          ? parsed.musicFollowMode
          : defaults.musicFollowMode,
      lastStartedWorkoutId:
        typeof parsed.lastStartedWorkoutId === 'string' && parsed.lastStartedWorkoutId.trim()
          ? parsed.lastStartedWorkoutId.trim()
          : null,
      workoutLastRidden:
        parsed.workoutLastRidden && typeof parsed.workoutLastRidden === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.workoutLastRidden as Record<string, unknown>).filter(
                (entry): entry is [string, number] =>
                  typeof entry[0] === 'string' &&
                  entry[0].length > 0 &&
                  typeof entry[1] === 'number' &&
                  Number.isFinite(entry[1]) &&
                  entry[1] > 0
              )
            )
          : defaults.workoutLastRidden,
      customFolders: Array.isArray(parsed.customFolders)
        ? Array.from(
            new Set(
              parsed.customFolders
                .filter((f): f is string => typeof f === 'string')
                .map((f) => normalizeFolderPath(f))
                .filter(Boolean)
            )
          )
        : defaults.customFolders,
    };
  } catch {
    return defaults;
  }
}

function savePersistedSettings(settings: PersistedSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCustomWorkouts(): ParsedWorkout[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_WORKOUTS_STORAGE_KEY);
    if (!raw) return [];
    const items = JSON.parse(raw) as unknown;
    if (!Array.isArray(items)) return [];
    const parsed: ParsedWorkout[] = [];
    for (const item of items as Partial<StoredCustomWorkout>[]) {
      if (!item || typeof item.id !== 'string' || typeof item.xml !== 'string') continue;
      try {
        const w = parseZwoWorkout(item.xml, item.id, {
          folderPath: typeof item.folderPath === 'string' ? item.folderPath : '',
          fallbackName: typeof item.fallbackName === 'string' ? item.fallbackName : undefined,
          isCustom: true,
        });
        if (w.timeline.length > 0 && w.totalDuration > 0) {
          parsed.push(w);
        }
      } catch {
        // Ignore corrupted entry
      }
    }
    return parsed;
  } catch {
    return [];
  }
}

function saveCustomWorkouts(workouts: readonly ParsedWorkout[]): void {
  if (typeof window === 'undefined') return;
  try {
    const custom: StoredCustomWorkout[] = workouts
      .filter((w) => w.isCustom)
      .map((w) => ({
        id: w.id,
        folderPath: normalizeFolderPath(w.folderPath),
        fallbackName: w.name,
        xml: w.rawXml,
      }));
    window.localStorage.setItem(CUSTOM_WORKOUTS_STORAGE_KEY, JSON.stringify(custom));
  } catch {
    // Ignore storage quota errors
  }
}

export interface AppState {
  // Navigation & modals
  screen: AppScreen;
  libraryReturnScreen: 'menu' | 'ride';
  activeModal: ModalType;
  leftDrawerOpen: boolean;

  // Persisted settings
  ftp: number;
  intensityOffsetPct: number;
  sceneryTheme: SceneryTheme;
  sceneryCycleMinutes: SceneryCycleMinutes;
  weatherMode: WeatherMode;
  weatherOverlays: WeatherOverlays;
  gpsRoutePreset: GpsRoutePresetId;
  gpsRouteTargetKm: number;
  customGpsRouteName: string;
  customGpsRoutePoints: NormalizedPoint[];
  customGpsRouteClosed: boolean;
  importedGpxName: string;
  importedGpxPoints: NormalizedPoint[];
  importedGpxElevationsM: number[] | null;
  importedGpxDistanceKm: number;
  importedGpxClosed: boolean;
  importedGpxOriginLat: number | null;
  importedGpxOriginLon: number | null;
  freeRideGradeSimEnabled: boolean;
  trainerDifficultyPct: number;
  ergSpiralProtectionEnabled: boolean;
  ergSoftRampEnabled: boolean;
  powerMatchEnabled: boolean;
  intervalBeepsEnabled: boolean;
  trainerControlMode: TrainerControlMode;
  resistanceLevelPct: number;
  ergSpiralEasingActive: boolean;
  ergSoftRampActive: boolean;
  powerMatchOffsetWatts: number;
  builderInitialDraft: WorkoutBuilderDraft | null;
  quality: QualityLevel;
  qualityOverride: QualityLevel | null;
  autoDetectedQuality: QualityLevel;
  autoQualityReason: string;
  frameRateCap: FrameRateCap;
  particlesEnabled: boolean;
  neonEmissionScale: number;
  bloomFactor: number;
  jerseyColor: string;
  textScale: TextScale;
  minimalMode: boolean;
  showDiagnostics: boolean;
  showHoloCards: boolean;
  showFps: boolean;
  showGraph: boolean;
  controlsBarMinimized: boolean;
  simulationEnabled: boolean;
  autoPauseEnabled: boolean;
  cadenceMatchingEnabled: boolean;
  audioEnabled: boolean;
  audioMuted: boolean;
  audioMasterVolume: number;
  audioMenuVolume: number;
  audioRideVolume: number;
  musicFollowMode: MusicFollowMode;
  musicTestZone: MusicZone | null;

  // Derived GPS Art route & mid-ride scenery tracking
  activeGpsRoute: CompiledGpsRoute | null;
  visitedSceneries: SceneryTheme[];
  sceneryCycleElapsedSec: number;

  // Ride mode & Free Ride state
  rideMode: RideMode;
  freeRideZone: ZoneNumber;
  freeRideOffsetWatts: number;
  freeRideTerrain: FreeRideTerrainProfile;
  freeRideGrade: number;
  freeRideTargetWatts: number;

  // Auto-pause runtime tracking
  autoPaused: boolean;
  zeroPedalSec: number;

  // Workout catalog & active workout
  workouts: ParsedWorkout[];
  customFolders: string[];
  lastStartedWorkoutId: string | null;
  workoutLastRidden: Record<string, number>;
  activeWorkout: ParsedWorkout;
  runState: WorkoutRunState;
  elapsedSec: number;
  activeSnapshot: ActiveStepSnapshot | null;
  intervalPulseCount: number;

  // Live telemetry
  instantPower: number;
  power3sAvg: number;
  powerSource: PowerSource;
  externalPowerWatts: number;
  cadence: number;
  cadenceTimestampMs: number;
  cadenceSource: CadenceSource;
  cadenceSensorRpm: number;
  speedKmh: number;
  heartRate: number;
  liveTss: number;
  totalWorkKj: number;
  calories: number;
  fps: number;

  // Device status
  trainerStatus: TrainerStatusSnapshot;
  hrStatus: HeartRateStatusSnapshot;
  cadenceStatus: CadenceStatusSnapshot;
  powerMeterStatus: PowerMeterStatusSnapshot;
  savedDevices: SavedDeviceRecord[];
  silentReconnectAvailable: boolean;
  reconnectingLastDevices: boolean;

  // Version counter for preallocated typed-array RideHistoryBuffer (avoids O(N) copies)
  historyVersion: number;
  lastResumeGapSec: number;

  // Live ride recording & persisted completed rides (for FIT export / Strava upload)
  rideStartTimeMs: number | null;
  rideDistanceM: number;
  rideAltitudeM: number;
  rideAscentM: number;
  rideLapCount: number;
  lastCompletedRide: SavedRide | null;
  savedRides: SavedRide[];
  unfinishedRide: UnfinishedRideRecovery | null;

  // Actions
  setScreen: (screen: AppScreen) => void;
  setActiveModal: (modal: ModalType) => void;
  setLeftDrawerOpen: (open: boolean) => void;

  selectWorkout: (workoutId: string, openRide?: boolean) => void;
  startFtpRampTest: () => void;
  openWorkoutBuilder: (draft?: WorkoutBuilderDraft | null) => void;
  saveBuilderWorkout: (workout: ParsedWorkout, openRide?: boolean) => void;
  importWorkoutFiles: (
    files: Array<{ relativePath: string; xml: string }>,
    targetFolderPath?: string
  ) => { importedCount: number; skippedCount: number; firstImportedId: string | null };
  createWorkoutFolder: (folderPath: string) => void;
  deleteCustomWorkout: (workoutId: string) => void;
  deleteCustomFolder: (folderPath: string) => void;
  startFreeRide: (initialZone?: ZoneNumber, autoStart?: boolean) => void;
  setFreeRideZone: (zone: ZoneNumber) => void;
  setFreeRideGradeSimEnabled: (enabled: boolean) => void;
  toggleFreeRideGradeSim: () => void;
  adjustFreeRideWatts: (deltaWatts: number) => void;
  resetFreeRideOffset: () => void;

  startWorkout: () => void;
  pauseWorkout: (isAuto?: boolean) => void;
  resumeWorkout: () => void;
  togglePlayPause: () => void;
  skipStep: () => void;
  previousStep: () => void;
  jumpToStep: (stepIndex: number) => void;
  seekToTime: (elapsedSec: number) => void;
  endWorkout: () => void;
  resetWorkout: () => void;
  extendCurrentStep: (extraSec: number) => void;

  setFtp: (ftp: number) => void;
  adjustIntensity: (deltaPct: number) => void;
  resetIntensityOffset: () => void;
  setTrainerControlMode: (mode: TrainerControlMode) => void;
  toggleTrainerControlMode: () => void;
  adjustResistanceLevel: (deltaPct: number) => void;
  setResistanceLevel: (pct: number) => void;
  setTrainerDifficultyPct: (pct: number) => void;
  setErgSpiralProtectionEnabled: (enabled: boolean) => void;
  setErgSoftRampEnabled: (enabled: boolean) => void;
  setPowerMatchEnabled: (enabled: boolean) => void;
  setIntervalBeepsEnabled: (enabled: boolean) => void;
  setSceneryTheme: (theme: SceneryTheme) => void;
  setSceneryCycleMinutes: (minutes: SceneryCycleMinutes) => void;
  setWeatherMode: (mode: WeatherMode) => void;
  toggleWeatherOverlay: (key: WeatherOverlayKey) => void;
  setWeatherClear: () => void;
  cycleNextScenery: () => void;
  setGpsRoutePreset: (preset: GpsRoutePresetId) => void;
  setGpsRouteTargetKm: (km: number) => void;
  setCustomGpsRoute: (name: string, points: NormalizedPoint[], closedLoop: boolean) => void;
  setImportedGpxRoute: (track: {
    name: string;
    points: NormalizedPoint[];
    elevationsM?: number[] | null;
    distanceKm: number;
    closedLoop: boolean;
    originLat: number;
    originLon: number;
  }) => void;
  setQuality: (quality: QualityLevel) => void;
  setQualityAuto: () => void;
  setFrameRateCap: (cap: FrameRateCap) => void;
  setParticlesEnabled: (enabled: boolean) => void;
  setNeonEmissionScale: (scale: number) => void;
  setBloomFactor: (factor: number) => void;
  setJerseyColor: (hex: string) => void;
  setTextScale: (scale: TextScale) => void;
  setMinimalMode: (enabled: boolean) => void;
  setShowDiagnostics: (show: boolean) => void;
  setShowHoloCards: (show: boolean) => void;
  setShowFps: (show: boolean) => void;
  setShowGraph: (show: boolean) => void;
  toggleGraph: () => void;
  toggleControlsBarMinimized: () => void;
  setAutoPauseEnabled: (enabled: boolean) => void;
  setCadenceMatchingEnabled: (enabled: boolean) => void;
  setAudioEnabled: (enabled: boolean) => void;
  toggleAudioMute: () => void;
  setAudioMasterVolume: (volume: number) => void;
  setAudioMenuVolume: (volume: number) => void;
  setAudioRideVolume: (volume: number) => void;
  setMusicFollowMode: (mode: MusicFollowMode) => void;
  setMusicTestZone: (zone: MusicZone | null) => void;
  setFps: (fps: number) => void;

  setSimulationEnabled: (enabled: boolean) => Promise<void>;
  connectTrainer: () => Promise<void>;
  connectBleTrainer: () => Promise<void>;
  disconnectTrainer: () => Promise<void>;
  connectHeartRate: () => Promise<void>;
  connectBleHeartRate: () => Promise<void>;
  disconnectHeartRate: () => Promise<void>;
  connectBleCadence: () => Promise<void>;
  disconnectCadence: () => Promise<void>;
  connectBlePowerMeter: () => Promise<void>;
  disconnectPowerMeter: () => Promise<void>;
  reconnectLastDevices: () => Promise<void>;
  forgetSavedDevice: (deviceId: string) => void;
  refreshSavedRides: () => Promise<void>;
  deleteSavedRideById: (rideId: string) => Promise<void>;
  markRideUploadedToStrava: (rideId: string, stravaActivityId?: number | null) => Promise<void>;
  resumeUnfinishedRide: () => void;
  saveUnfinishedRide: () => Promise<void>;
  discardUnfinishedRide: () => Promise<void>;
  initSession: () => void;
}

const initialSettings = loadPersistedSettings();
const initialCustomWorkouts = loadCustomWorkouts();
const initialWorkouts: ParsedWorkout[] = [...DEFAULT_LIBRARY_WORKOUTS, ...initialCustomWorkouts];
const initialWorkout = resolveInitialActiveWorkout(
  initialWorkouts,
  initialSettings.lastStartedWorkoutId
);

const rideRecorder = new RideRecorder();
const ergController = new ErgSpiralAndRampController();
const powerMatchController = new PowerMatchController();
let lastDispatchedErgWatts: number | null = null;
let lastDispatchedGradePct: number | null = null;
let deviceManager: DeviceManager | null = null;
let hudSyncTimer: number | null = null;
let initialized = false;

export const HUD_SYNC_INTERVAL_MS = 250; // ~4 Hz HUD state flush

export function getRecordingDiagnostics(): {
  maxSampleGapMs: number;
  filledSampleCount: number;
  lastErgWriteLatencyMs: number | null;
} {
  return {
    maxSampleGapMs: rideRecorder.getMaxSampleGapMs(),
    filledSampleCount: rideRecorder.getFilledSampleCount(),
    lastErgWriteLatencyMs: deviceManager?.getLastErgWriteLatencyMs() ?? null,
  };
}

function flushTelemetryBufferToHud(): void {
  if (!liveTelemetryBuffer.dirty) return;
  liveTelemetryBuffer.dirty = false;
  const s = useAppStore.getState();
  const nextPower = liveTelemetryBuffer.instantPower;
  const nextPower3s = liveTelemetryBuffer.power3sAvg;
  const nextPowerSrc = liveTelemetryBuffer.powerSource;
  const nextExternalPower = liveTelemetryBuffer.externalPowerWatts;
  const nextHr = liveTelemetryBuffer.heartRate;
  const nextCadence = liveTelemetryBuffer.cadence;
  const nextCadSensor = liveTelemetryBuffer.cadenceSensorRpm;
  const nextCadTs = liveTelemetryBuffer.cadenceTimestampMs;
  const nextCadSrc = liveTelemetryBuffer.cadenceSource;
  const nextSpeed = liveTelemetryBuffer.speedKmh;

  if (
    s.instantPower === nextPower &&
    s.power3sAvg === nextPower3s &&
    s.powerSource === nextPowerSrc &&
    s.externalPowerWatts === nextExternalPower &&
    s.heartRate === nextHr &&
    s.cadence === nextCadence &&
    s.cadenceSensorRpm === nextCadSensor &&
    s.cadenceTimestampMs === nextCadTs &&
    s.cadenceSource === nextCadSrc &&
    s.speedKmh === nextSpeed
  ) {
    return;
  }

  useAppStore.setState({
    instantPower: nextPower,
    power3sAvg: nextPower3s,
    powerSource: nextPowerSrc,
    externalPowerWatts: nextExternalPower,
    heartRate: nextHr,
    cadence: nextCadence,
    cadenceSensorRpm: nextCadSensor,
    cadenceTimestampMs: nextCadTs,
    cadenceSource: nextCadSrc,
    speedKmh: nextSpeed,
  });
}

function dispatchTrainerControl(opts: {
  desiredErgWatts: number;
  dtSec: number;
  stepChangedAtMs?: number;
  forceSend?: boolean;
}): void {
  const state = useAppStore.getState();
  if (state.runState !== 'running' && !opts.forceSend) return;
  const dm = ensureDeviceManager();

  // 1) Free Ride native FTMS Grade Simulation (0x11) scaled by Trainer Difficulty %
  if (state.rideMode === 'freeride' && state.freeRideGradeSimEnabled) {
    const scaledGradePct = scaleGradeByTrainerDifficulty(
      state.freeRideGrade * 100,
      state.trainerDifficultyPct
    );
    if (
      opts.forceSend ||
      lastDispatchedGradePct === null ||
      Math.abs(scaledGradePct - lastDispatchedGradePct) >= 0.05
    ) {
      lastDispatchedGradePct = scaledGradePct;
      lastDispatchedErgWatts = null;
      void dm.sendTrainerGradeSim(scaledGradePct);
    }
    if (state.ergSpiralEasingActive || state.ergSoftRampActive) {
      useAppStore.setState({ ergSpiralEasingActive: false, ergSoftRampActive: false });
    }
    return;
  }

  // 2) Workout Resistance Mode (FTMS 0x04)
  if (state.rideMode === 'workout' && state.trainerControlMode === 'resistance') {
    lastDispatchedGradePct = null;
    lastDispatchedErgWatts = null;
    if (opts.forceSend) {
      void dm.sendTrainerResistance(state.resistanceLevelPct);
    }
    if (state.ergSpiralEasingActive || state.ergSoftRampActive) {
      useAppStore.setState({ ergSpiralEasingActive: false, ergSoftRampActive: false });
    }
    return;
  }

  // 3) ERG Mode (Workout ERG or Free Ride ERG) with Spiral-of-Death protection, Soft Ramp & PowerMatch
  lastDispatchedGradePct = null;
  const ergResult = ergController.step({
    desiredTargetWatts: opts.desiredErgWatts,
    cadenceRpm: liveTelemetryBuffer.cadence,
    dtSec: opts.dtSec,
    spiralProtectionEnabled: state.ergSpiralProtectionEnabled,
    softRampEnabled: state.ergSoftRampEnabled,
  });

  const externalConnected =
    state.powerMeterStatus.status === 'connected' && liveTelemetryBuffer.lastPowerMeterMs > 0;
  const pmOffset = powerMatchController.update({
    enabled: state.powerMatchEnabled,
    externalConnected,
    externalPowerW: liveTelemetryBuffer.externalPowerWatts,
    trainerPowerW: liveTelemetryBuffer.trainerPowerWatts,
    cadenceRpm: liveTelemetryBuffer.cadence,
  });
  const finalWatts = powerMatchController.applyToTarget(ergResult.commandedWatts);

  if (
    opts.forceSend ||
    opts.stepChangedAtMs !== undefined ||
    lastDispatchedErgWatts === null ||
    Math.abs(finalWatts - lastDispatchedErgWatts) >= 1
  ) {
    lastDispatchedErgWatts = finalWatts;
    void dm.sendErgTarget(finalWatts, opts.stepChangedAtMs);
  }

  if (
    state.ergSpiralEasingActive !== ergResult.spiralEasingActive ||
    state.ergSoftRampActive !== ergResult.softRampActive ||
    state.powerMatchOffsetWatts !== pmOffset
  ) {
    useAppStore.setState({
      ergSpiralEasingActive: ergResult.spiralEasingActive,
      ergSoftRampActive: ergResult.softRampActive,
      powerMatchOffsetWatts: pmOffset,
    });
  }
}

function startHudSyncTimer(): void {
  if (hudSyncTimer !== null || typeof window === 'undefined') return;
  hudSyncTimer = window.setInterval(flushTelemetryBufferToHud, HUD_SYNC_INTERVAL_MS);
}

const workoutEngine = new WorkoutEngine(initialWorkout, {
  ftp: initialSettings.ftp,
  intensityOffsetPct: 0,
  useWorker: typeof window !== 'undefined',
});

const initialSnap = workoutEngine.getSnapshot();
const initialFreeRideTerrain = createFreeRideTerrain();
const initialFreeRideGrade = sampleFreeRideGrade(initialFreeRideTerrain, 0);
const initialFreeRideTargetWatts = computeFreeRideTargetWatts(
  2,
  initialSettings.ftp,
  0,
  initialFreeRideGrade
);

function resolveTargetDistanceKm(
  targetKm: number,
  rideMode: RideMode,
  workoutDurationSec: number
): number {
  if (targetKm > 0) return targetKm;
  // Auto-Fit (0): estimate realistic ride distance (~32 km/h) for workout duration, or 15 km for Free Ride
  if (rideMode === 'workout' && workoutDurationSec > 0) {
    return Math.max(3, Math.round(((workoutDurationSec / 3600) * 32) * 10) / 10);
  }
  return 15;
}

function compileActiveRouteFromConfig(cfg: {
  gpsRoutePreset: GpsRoutePresetId;
  gpsRouteTargetKm: number;
  customGpsRouteName: string;
  customGpsRoutePoints: NormalizedPoint[];
  customGpsRouteClosed: boolean;
  importedGpxName: string;
  importedGpxPoints: NormalizedPoint[];
  importedGpxElevationsM?: number[] | null;
  importedGpxDistanceKm: number;
  importedGpxClosed: boolean;
  importedGpxOriginLat: number | null;
  importedGpxOriginLon: number | null;
  rideMode: RideMode;
  workoutDurationSec: number;
}): CompiledGpsRoute | null {
  return buildActiveGpsRoute({
    presetId: cfg.gpsRoutePreset,
    targetDistanceKm: resolveTargetDistanceKm(
      cfg.gpsRouteTargetKm,
      cfg.rideMode,
      cfg.workoutDurationSec
    ),
    customName: cfg.customGpsRouteName,
    customPoints: cfg.customGpsRoutePoints,
    customClosedLoop: cfg.customGpsRouteClosed,
    customGpxName: cfg.importedGpxName,
    customGpxPoints: cfg.importedGpxPoints,
    customGpxElevationsM: cfg.importedGpxElevationsM ?? null,
    customGpxDistanceKm: cfg.importedGpxDistanceKm,
    customGpxClosedLoop: cfg.importedGpxClosed,
    customGpxOriginLat: cfg.importedGpxOriginLat,
    customGpxOriginLon: cfg.importedGpxOriginLon,
  });
}

function resolveFreeRideGrade(
  activeGpsRoute: CompiledGpsRoute | null,
  terrain: FreeRideTerrainProfile,
  distanceM: number
): number {
  if (activeGpsRoute && activeGpsRoute.hasElevation) {
    return sampleCompiledRouteGrade(activeGpsRoute, distanceM);
  }
  return sampleFreeRideGrade(terrain, distanceM);
}

function resolveFreeRideTargetWatts(cfg: {
  gradeSimEnabled: boolean;
  zone: ZoneNumber;
  ftp: number;
  offsetWatts: number;
  grade: number;
}): number {
  if (cfg.gradeSimEnabled) {
    return computeGradeSimTargetWatts(cfg.grade, cfg.ftp, cfg.offsetWatts);
  }
  return computeFreeRideTargetWatts(cfg.zone, cfg.ftp, cfg.offsetWatts, cfg.grade);
}

const initialActiveGpsRoute = compileActiveRouteFromConfig({
  gpsRoutePreset: initialSettings.gpsRoutePreset,
  gpsRouteTargetKm: initialSettings.gpsRouteTargetKm,
  customGpsRouteName: initialSettings.customGpsRouteName,
  customGpsRoutePoints: initialSettings.customGpsRoutePoints,
  customGpsRouteClosed: initialSettings.customGpsRouteClosed,
  importedGpxName: initialSettings.importedGpxName,
  importedGpxPoints: initialSettings.importedGpxPoints,
  importedGpxElevationsM: initialSettings.importedGpxElevationsM,
  importedGpxDistanceKm: initialSettings.importedGpxDistanceKm,
  importedGpxClosed: initialSettings.importedGpxClosed,
  importedGpxOriginLat: initialSettings.importedGpxOriginLat,
  importedGpxOriginLon: initialSettings.importedGpxOriginLon,
  rideMode: 'workout',
  workoutDurationSec: initialWorkout.totalDuration,
});

function buildCurrentActivityMeta(state: {
  rideMode: RideMode;
  activeWorkout: ParsedWorkout;
  sceneryTheme: SceneryTheme;
  visitedSceneries: SceneryTheme[];
}): { activityName: string; sceneryName: string } {
  const visited =
    state.visitedSceneries.length > 0 ? state.visitedSceneries : [state.sceneryTheme];
  const unique = Array.from(new Set(visited));
  const sceneryName =
    unique.length > 1
      ? `${getSceneryDisplayName(unique[0])} + ${unique.length - 1} Worlds`
      : getSceneryDisplayName(unique[0] ?? state.sceneryTheme);
  const activityName = formatFitActivityName({
    rideMode: state.rideMode,
    workoutName: state.activeWorkout.name,
    sceneryTheme: state.sceneryTheme,
    visitedSceneries: unique,
  });
  return { activityName, sceneryName };
}

function flushActiveRideCheckpoint(force = false): void {
  if (rideRecorder.getStartTimeMs() === null) return;
  const s = useAppStore.getState();
  const payload = rideRecorder.extractCheckpointDelta(
    {
      rideMode: s.rideMode,
      sceneryTheme: s.sceneryTheme,
      visitedSceneries: s.visitedSceneries,
      elapsedSec: s.elapsedSec,
      freeRideZone: s.freeRideZone,
      freeRideOffsetWatts: s.freeRideOffsetWatts,
      nowMs: Date.now(),
    },
    force
  );
  if (!payload) return;
  void appendActiveRideCheckpoint(payload.meta, payload.chunk);
}

function finalizeAndPersistCurrentRide(endTimeMs = Date.now()): SavedRide | null {
  const sessionId = rideRecorder.getSessionId();
  const completed = rideRecorder.finalize(endTimeMs);
  if (!completed) return null;
  const s = useAppStore.getState();
  const existing = s.savedRides.filter((r) => r.id !== completed.id);
  const nextLastRidden = mergeLastRiddenFromSavedRides(
    s.workoutLastRidden,
    [completed],
    s.workouts
  );
  useAppStore.setState({
    lastCompletedRide: completed,
    savedRides: [completed, ...existing],
    unfinishedRide: null,
    workoutLastRidden: nextLastRidden,
  });
  persistFromStore();
  void saveCompletedRide(completed);
  void clearActiveRideCheckpoint(sessionId || undefined);
  return completed;
}

function ensureDeviceManager(): DeviceManager {
  if (deviceManager) return deviceManager;
  startHudSyncTimer();
  deviceManager = new DeviceManager({
    onTrainerTelemetry: (data) => {
      // Zero-allocation write directly into module-level ring buffer (no React setState here)
      const state = useAppStore.getState();
      const dedicatedCadenceConnected = state.cadenceStatus.status === 'connected';
      const externalPowerConnected = state.powerMeterStatus.status === 'connected';
      const trainerCadenceSource: CadenceSource = state.trainerStatus.isSimulated
        ? 'simulated'
        : 'ble-trainer';

      liveTelemetryBuffer.pushTrainer(
        data.instantPower,
        data.cadence,
        data.speedKmh,
        data.timestampMs,
        trainerCadenceSource,
        dedicatedCadenceConnected,
        externalPowerConnected
      );

      // Automatically resume if the rider was auto-paused and starts pedalling again
      if (
        state.autoPauseEnabled &&
        state.runState === 'paused' &&
        state.autoPaused &&
        (liveTelemetryBuffer.instantPower > 0 || liveTelemetryBuffer.cadence > 0)
      ) {
        state.resumeWorkout();
      }
    },
    onTrainerStatus: (trainerStatus) => {
      const state = useAppStore.getState();
      const nextSource: CadenceSource =
        state.cadenceStatus.status === 'connected'
          ? 'ble-cadence'
          : trainerStatus.status === 'connected'
            ? trainerStatus.isSimulated
              ? 'simulated'
              : 'ble-trainer'
            : 'none';
      const nextPowerSource: PowerSource =
        state.powerMeterStatus.status === 'connected'
          ? 'ble-power'
          : trainerStatus.status === 'connected'
            ? trainerStatus.isSimulated
              ? 'simulated'
              : 'ble-trainer'
            : 'none';
      liveTelemetryBuffer.cadenceSource = nextSource;
      liveTelemetryBuffer.powerSource = nextPowerSource;
      useAppStore.setState({ trainerStatus, cadenceSource: nextSource, powerSource: nextPowerSource });
    },
    onHeartRateTelemetry: (data) => {
      // Zero-allocation direct write into ring buffer (flushed to HUD at ~4 Hz)
      liveTelemetryBuffer.pushHeartRate(data.heartRate, data.timestampMs);
    },
    onHeartRateStatus: (hrStatus) => {
      useAppStore.setState({ hrStatus });
    },
    onCadenceTelemetry: (data) => {
      // Zero-allocation direct write into ring buffer (flushed to HUD at ~4 Hz)
      liveTelemetryBuffer.pushCadence(data.cadenceRpm, data.timestampMs);

      const state = useAppStore.getState();
      if (
        state.autoPauseEnabled &&
        state.runState === 'paused' &&
        state.autoPaused &&
        liveTelemetryBuffer.cadence > 0
      ) {
        state.resumeWorkout();
      }
    },
    onCadenceStatus: (cadenceStatus) => {
      const state = useAppStore.getState();
      const nextSource: CadenceSource =
        cadenceStatus.status === 'connected'
          ? 'ble-cadence'
          : state.trainerStatus.status === 'connected'
            ? state.trainerStatus.isSimulated
              ? 'simulated'
              : 'ble-trainer'
            : 'none';
      liveTelemetryBuffer.cadenceSource = nextSource;
      if (cadenceStatus.status !== 'connected') {
        liveTelemetryBuffer.clearCadence(state.trainerStatus.status === 'connected');
      }
      useAppStore.setState({
        cadenceStatus,
        cadenceSource: nextSource,
        ...(cadenceStatus.status !== 'connected' ? { cadenceSensorRpm: 0 } : {}),
      });
    },
    onPowerMeterTelemetry: (data) => {
      liveTelemetryBuffer.pushExternalPower(data.instantPower, data.timestampMs);
      const state = useAppStore.getState();
      if (
        state.autoPauseEnabled &&
        state.runState === 'paused' &&
        state.autoPaused &&
        data.instantPower > 0
      ) {
        state.resumeWorkout();
      }
    },
    onPowerMeterStatus: (powerMeterStatus) => {
      const state = useAppStore.getState();
      const trainerConnected = state.trainerStatus.status === 'connected';
      const nextPowerSource: PowerSource =
        powerMeterStatus.status === 'connected'
          ? 'ble-power'
          : trainerConnected
            ? state.trainerStatus.isSimulated
              ? 'simulated'
              : 'ble-trainer'
            : 'none';
      if (powerMeterStatus.status !== 'connected') {
        liveTelemetryBuffer.clearExternalPower(
          trainerConnected,
          state.trainerStatus.isSimulated
        );
        powerMatchController.reset();
      }
      liveTelemetryBuffer.powerSource = nextPowerSource;
      useAppStore.setState({
        powerMeterStatus,
        powerSource: nextPowerSource,
        ...(powerMeterStatus.status !== 'connected'
          ? { externalPowerWatts: 0, powerMatchOffsetWatts: 0 }
          : {}),
      });
    },
    onSavedDevicesChange: (savedDevices) => {
      useAppStore.setState({ savedDevices });
    },
    getFtp: () => useAppStore.getState().ftp,
    getRecoveryErgState: () => {
      const s = useAppStore.getState();
      const targetWatts =
        s.rideMode === 'freeride'
          ? s.freeRideTargetWatts
          : s.activeSnapshot?.targetWatts ?? null;
      return {
        isRunning: s.runState === 'running',
        targetWatts,
      };
    },
  });
  return deviceManager;
}

function handleEngineStateUpdate(event: WorkoutTickEvent): void {
  const state = useAppStore.getState();
  if (state.runState !== 'running' && event.runState !== 'completed') return;
  if (!event.snapshot) return;

  const dtSec = Math.max(0, event.dtSec);
  // Sample live telemetry directly from the zero-allocation ring buffer
  const powerNow = liveTelemetryBuffer.instantPower;
  const power3sNow = liveTelemetryBuffer.power3sAvg;
  const hrNow = liveTelemetryBuffer.heartRate;
  const cadenceNow = liveTelemetryBuffer.cadence;
  const speedNow = liveTelemetryBuffer.speedKmh;

  // Evaluate 5-second zero-pedalling auto-pause while running
  const autoPauseEval = evaluateAutoPause({
    enabled: state.autoPauseEnabled,
    isRunning: state.runState === 'running',
    isAutoPaused: state.autoPaused,
    instantPower: powerNow,
    cadence: cadenceNow,
    dtSec,
    zeroPedalSec: state.zeroPedalSec,
  });

  if (autoPauseEval.shouldAutoPause) {
    useAppStore.setState({ zeroPedalSec: autoPauseEval.zeroPedalSec });
    state.pauseWorkout(true);
    return;
  }

  // Compute live target watts and road grade based on ride mode & real GPX elevation
  let targetWatts = event.snapshot.targetWatts;
  let gradePct = state.activeGpsRoute?.hasElevation
    ? sampleCompiledRouteGrade(state.activeGpsRoute, state.rideDistanceM) * 100
    : getZoneGradient(event.snapshot.zone.zone, state.sceneryTheme) * 100;
  let nextFreeRideGrade = state.freeRideGrade;
  let nextFreeRideTargetWatts = state.freeRideTargetWatts;
  let stepIndexForRecord = event.snapshot.stepIndex;
  let stepLabelForRecord = event.snapshot.step.label;

  if (state.rideMode === 'freeride') {
    nextFreeRideGrade = resolveFreeRideGrade(
      state.activeGpsRoute,
      state.freeRideTerrain,
      state.rideDistanceM
    );
    nextFreeRideTargetWatts = resolveFreeRideTargetWatts({
      gradeSimEnabled: state.freeRideGradeSimEnabled,
      zone: state.freeRideZone,
      ftp: state.ftp,
      offsetWatts: state.freeRideOffsetWatts,
      grade: nextFreeRideGrade,
    });
    targetWatts = nextFreeRideTargetWatts;
    gradePct = nextFreeRideGrade * 100;
    const zoneInfo = COGGAN_ZONES[state.freeRideZone];
    stepIndexForRecord = state.freeRideZone;
    stepLabelForRecord = state.freeRideGradeSimEnabled
      ? `Free Ride · Grade Sim (${gradePct.toFixed(1)}%)`
      : `Free Ride · ${zoneInfo.code} ${zoneInfo.name}`;
  }

  // Dispatch 1 Hz trainer control (Grade Sim 0x11, Resistance 0x04, or ERG + Spiral/SoftRamp/PowerMatch)
  dispatchTrainerControl({
    desiredErgWatts: targetWatts,
    dtSec,
    stepChangedAtMs: event.stepChanged ? event.nowMs : undefined,
  });

  // Record 1 Hz telemetry on wall-clock seconds, explicitly filling any missed seconds
  const emittedSamples = rideRecorder.recordOnWallClock({
    timestampMs: event.nowMs,
    dtSec,
    elapsedSec: event.elapsedSec,
    power: powerNow,
    heartRate: hrNow,
    cadence: cadenceNow,
    speedKmh: speedNow,
    gradePct,
    stepIndex: stepIndexForRecord,
    stepLabel: stepLabelForRecord,
  });

  // Push into preallocated typed-array history buffer & O(1) incremental TSS tracker
  for (let i = 0; i < emittedSamples.length; i++) {
    const rec = emittedSamples[i];
    if (rec.filled || dtSec >= 0.5) {
      liveTssTracker.pushPower(rec.power);
    }
    rideHistoryBuffer.push(
      Math.round(rec.elapsedSec),
      rec.filled ? rec.power : power3sNow || rec.power,
      rec.heartRate,
      targetWatts,
      rec.cadence
    );
  }

  const totalWorkKj = rideRecorder.getTotalWorkKj();
  const calories = calculateCaloriesFromKj(totalWorkKj);
  const liveTss = liveTssTracker.getLiveTss(state.ftp);

  // Optional mid-ride automatic scenery rotation (Off / 5 min / 10 min / 15 min)
  let nextSceneryTheme = state.sceneryTheme;
  let nextVisitedSceneries = state.visitedSceneries;
  let nextCycleElapsedSec = state.sceneryCycleElapsedSec;

  if (state.sceneryCycleMinutes > 0 && state.runState === 'running') {
    nextCycleElapsedSec += dtSec;
    const cyclePeriodSec = state.sceneryCycleMinutes * 60;
    if (nextCycleElapsedSec >= cyclePeriodSec) {
      nextCycleElapsedSec = 0;
      const curIdx = SCENERY_CYCLE_ORDER.indexOf(state.sceneryTheme);
      nextSceneryTheme = SCENERY_CYCLE_ORDER[(curIdx + 1) % SCENERY_CYCLE_ORDER.length];
      nextVisitedSceneries = state.visitedSceneries.includes(nextSceneryTheme)
        ? state.visitedSceneries
        : [...state.visitedSceneries, nextSceneryTheme];
      const meta = buildCurrentActivityMeta({
        rideMode: state.rideMode,
        activeWorkout: state.activeWorkout,
        sceneryTheme: nextSceneryTheme,
        visitedSceneries: nextVisitedSceneries,
      });
      rideRecorder.updateMeta(state.ftp, meta.activityName, meta.sceneryName);
    }
  }

  useAppStore.setState({
    elapsedSec: event.elapsedSec,
    activeSnapshot: event.snapshot,
    totalWorkKj,
    calories,
    liveTss,
    historyVersion: rideHistoryBuffer.version,
    lastResumeGapSec: event.resumeGapSec && event.resumeGapSec > 0 ? event.resumeGapSec : state.lastResumeGapSec,
    zeroPedalSec: autoPauseEval.zeroPedalSec,
    freeRideGrade: nextFreeRideGrade,
    freeRideTargetWatts: nextFreeRideTargetWatts,
    sceneryTheme: nextSceneryTheme,
    visitedSceneries: nextVisitedSceneries,
    sceneryCycleElapsedSec: nextCycleElapsedSec,
    rideStartTimeMs: rideRecorder.getStartTimeMs(),
    rideDistanceM: rideRecorder.getDistanceM(),
    rideAltitudeM: rideRecorder.getAltitudeM(),
    rideAscentM: rideRecorder.getTotalAscentM(),
    rideLapCount: rideRecorder.getLapCount(),
    intervalPulseCount: event.stepChanged
      ? state.intervalPulseCount + 1
      : state.intervalPulseCount,
  });

  // Append-only IndexedDB checkpoint every ~7 seconds without blocking the main thread
  if (rideRecorder.shouldCheckpoint(event.nowMs)) {
    flushActiveRideCheckpoint(false);
  }
}

let finishSummaryTimer: ReturnType<typeof setTimeout> | null = null;

function clearFinishSummaryTimer(): void {
  if (finishSummaryTimer !== null) {
    clearTimeout(finishSummaryTimer);
    finishSummaryTimer = null;
  }
}

workoutEngine.setCallbacks({
  onStateUpdate: handleEngineStateUpdate,
  onErgCommand: ({ targetWatts, reason, nowMs }) => {
    const state = useAppStore.getState();
    const resolvedTarget =
      state.rideMode === 'freeride' ? state.freeRideTargetWatts : targetWatts;
    dispatchTrainerControl({
      desiredErgWatts: resolvedTarget,
      dtSec: 0,
      stepChangedAtMs: reason === 'step-change' ? nowMs : undefined,
      forceSend: reason !== 'ramp',
    });
  },
  onComplete: ({ elapsedSec, snapshot, nowMs }) => {
    const dm = ensureDeviceManager();
    void dm.stopTrainer();
    void wakeLockController.release();
    clearFinishSummaryTimer();
    finalizeAndPersistCurrentRide(nowMs);
    const prevPulse = useAppStore.getState().intervalPulseCount;
    useAppStore.setState({
      elapsedSec,
      activeSnapshot: snapshot,
      runState: 'completed',
      intervalPulseCount: prevPulse + 1,
    });
    // Let the cyclist glide cleanly underneath the floating Finish Sign before presenting the summary
    finishSummaryTimer = setTimeout(() => {
      finishSummaryTimer = null;
      const cur = useAppStore.getState();
      if (cur.runState === 'completed' && cur.screen === 'ride' && cur.activeModal === null) {
        useAppStore.setState({ activeModal: 'summary' });
      }
    }, 2000);
  },
});

function persistFromStore(): void {
  const s = useAppStore.getState();
  savePersistedSettings({
    ftp: s.ftp,
    sceneryTheme: s.sceneryTheme,
    sceneryCycleMinutes: s.sceneryCycleMinutes,
    weatherMode: s.weatherMode,
    weatherOverlays: s.weatherOverlays,
    gpsRoutePreset: s.gpsRoutePreset,
    gpsRouteTargetKm: s.gpsRouteTargetKm,
    customGpsRouteName: s.customGpsRouteName,
    customGpsRoutePoints: s.customGpsRoutePoints,
    customGpsRouteClosed: s.customGpsRouteClosed,
    importedGpxName: s.importedGpxName,
    importedGpxPoints: s.importedGpxPoints,
    importedGpxElevationsM: s.importedGpxElevationsM,
    importedGpxDistanceKm: s.importedGpxDistanceKm,
    importedGpxClosed: s.importedGpxClosed,
    importedGpxOriginLat: s.importedGpxOriginLat,
    importedGpxOriginLon: s.importedGpxOriginLon,
    freeRideGradeSimEnabled: s.freeRideGradeSimEnabled,
    trainerDifficultyPct: s.trainerDifficultyPct,
    ergSpiralProtectionEnabled: s.ergSpiralProtectionEnabled,
    ergSoftRampEnabled: s.ergSoftRampEnabled,
    powerMatchEnabled: s.powerMatchEnabled,
    intervalBeepsEnabled: s.intervalBeepsEnabled,
    quality: s.quality,
    qualityOverride: s.qualityOverride,
    frameRateCap: s.frameRateCap,
    particlesEnabled: s.particlesEnabled,
    neonEmissionScale: s.neonEmissionScale,
    bloomFactor: s.bloomFactor,
    jerseyColor: s.jerseyColor,
    textScale: s.textScale,
    minimalMode: s.minimalMode,
    showDiagnostics: s.showDiagnostics,
    showHoloCards: s.showHoloCards,
    showFps: s.showFps,
    showGraph: s.showGraph,
    simulationEnabled: s.simulationEnabled,
    autoPauseEnabled: s.autoPauseEnabled,
    cadenceMatchingEnabled: s.cadenceMatchingEnabled,
    audioEnabled: s.audioEnabled,
    audioMuted: s.audioMuted,
    audioMasterVolume: s.audioMasterVolume,
    audioMenuVolume: s.audioMenuVolume,
    audioRideVolume: s.audioRideVolume,
    musicFollowMode: s.musicFollowMode,
    lastStartedWorkoutId: s.lastStartedWorkoutId,
    workoutLastRidden: s.workoutLastRidden,
    customFolders: s.customFolders,
  });
}

export const useAppStore = create<AppState>((set, get) => ({
  screen: 'menu',
  libraryReturnScreen: 'menu',
  activeModal: null,
  leftDrawerOpen: false,

  ftp: initialSettings.ftp,
  intensityOffsetPct: 0,
  sceneryTheme: initialSettings.sceneryTheme,
  sceneryCycleMinutes: initialSettings.sceneryCycleMinutes,
  weatherMode: initialSettings.weatherMode,
  weatherOverlays: initialSettings.weatherOverlays,
  gpsRoutePreset: initialSettings.gpsRoutePreset,
  gpsRouteTargetKm: initialSettings.gpsRouteTargetKm,
  customGpsRouteName: initialSettings.customGpsRouteName,
  customGpsRoutePoints: initialSettings.customGpsRoutePoints,
  customGpsRouteClosed: initialSettings.customGpsRouteClosed,
  importedGpxName: initialSettings.importedGpxName,
  importedGpxPoints: initialSettings.importedGpxPoints,
  importedGpxElevationsM: initialSettings.importedGpxElevationsM,
  importedGpxDistanceKm: initialSettings.importedGpxDistanceKm,
  importedGpxClosed: initialSettings.importedGpxClosed,
  importedGpxOriginLat: initialSettings.importedGpxOriginLat,
  importedGpxOriginLon: initialSettings.importedGpxOriginLon,
  freeRideGradeSimEnabled: initialSettings.freeRideGradeSimEnabled,
  trainerDifficultyPct: initialSettings.trainerDifficultyPct,
  ergSpiralProtectionEnabled: initialSettings.ergSpiralProtectionEnabled,
  ergSoftRampEnabled: initialSettings.ergSoftRampEnabled,
  powerMatchEnabled: initialSettings.powerMatchEnabled,
  intervalBeepsEnabled: initialSettings.intervalBeepsEnabled,
  trainerControlMode: 'erg',
  resistanceLevelPct: 30,
  ergSpiralEasingActive: false,
  ergSoftRampActive: false,
  powerMatchOffsetWatts: 0,
  builderInitialDraft: null,
  quality: initialSettings.quality,
  qualityOverride: initialSettings.qualityOverride,
  autoDetectedQuality: initialAutoQuality.quality,
  autoQualityReason: initialAutoQuality.reason,
  frameRateCap: initialSettings.frameRateCap,
  particlesEnabled: initialSettings.particlesEnabled,
  neonEmissionScale: initialSettings.neonEmissionScale,
  bloomFactor: initialSettings.bloomFactor,
  jerseyColor: initialSettings.jerseyColor,
  textScale: initialSettings.textScale,
  minimalMode: initialSettings.minimalMode,
  showDiagnostics: initialSettings.showDiagnostics,
  showHoloCards: initialSettings.showHoloCards,
  showFps: initialSettings.showFps,
  showGraph: initialSettings.showGraph,
  controlsBarMinimized: false,
  simulationEnabled: initialSettings.simulationEnabled,
  autoPauseEnabled: initialSettings.autoPauseEnabled,
  cadenceMatchingEnabled: initialSettings.cadenceMatchingEnabled,
  audioEnabled: initialSettings.audioEnabled,
  audioMuted: initialSettings.audioMuted,
  audioMasterVolume: initialSettings.audioMasterVolume,
  audioMenuVolume: initialSettings.audioMenuVolume,
  audioRideVolume: initialSettings.audioRideVolume,
  musicFollowMode: initialSettings.musicFollowMode,
  musicTestZone: null,

  activeGpsRoute: initialActiveGpsRoute,
  visitedSceneries: [initialSettings.sceneryTheme],
  sceneryCycleElapsedSec: 0,

  rideMode: 'workout',
  freeRideZone: 2,
  freeRideOffsetWatts: 0,
  freeRideTerrain: initialFreeRideTerrain,
  freeRideGrade: initialFreeRideGrade,
  freeRideTargetWatts: initialFreeRideTargetWatts,

  autoPaused: false,
  zeroPedalSec: 0,

  workouts: initialWorkouts,
  customFolders: initialSettings.customFolders,
  lastStartedWorkoutId: initialSettings.lastStartedWorkoutId,
  workoutLastRidden: initialSettings.workoutLastRidden,
  activeWorkout: initialWorkout,
  runState: 'idle',
  elapsedSec: 0,
  activeSnapshot: initialSnap,
  intervalPulseCount: 0,

  instantPower: 0,
  power3sAvg: 0,
  powerSource: 'none',
  externalPowerWatts: 0,
  cadence: 0,
  cadenceTimestampMs: 0,
  cadenceSource: 'none',
  cadenceSensorRpm: 0,
  speedKmh: 0,
  heartRate: 68,
  liveTss: 0,
  totalWorkKj: 0,
  calories: 0,
  fps: 60,

  trainerStatus: {
    status: 'disconnected',
    deviceId: 'sim-kickr-v4',
    deviceName: 'Simulated KICKR V4 (FTMS)',
    ergControlActive: false,
    ergControlWarning: null,
    signalStrength: 0,
    isSimulated: true,
  },
  hrStatus: {
    status: 'disconnected',
    deviceId: 'sim-hrm-chest',
    deviceName: 'Simulated HRM Strap',
    signalStrength: 0,
    isSimulated: true,
    errorMessage: null,
  },
  cadenceStatus: {
    status: 'disconnected',
    deviceId: null,
    deviceName: null,
    signalStrength: 0,
    isSimulated: false,
    errorMessage: null,
  },
  powerMeterStatus: {
    status: 'disconnected',
    deviceId: null,
    deviceName: null,
    signalStrength: 0,
    isSimulated: false,
    errorMessage: null,
  },
  savedDevices: [],
  silentReconnectAvailable: false,
  reconnectingLastDevices: false,

  historyVersion: 0,
  lastResumeGapSec: 0,

  rideStartTimeMs: null,
  rideDistanceM: 0,
  rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
  rideAscentM: 0,
  rideLapCount: 0,
  lastCompletedRide: null,
  savedRides: [],
  unfinishedRide: null,

  initSession: () => {
    if (initialized) return;
    initialized = true;
    graphicsGovernor.setBaseQuality(get().quality);
    graphicsGovernor.startLongTaskObserver();
    const dm = ensureDeviceManager();
    set({
      savedDevices: dm.getSavedDevices(),
      silentReconnectAvailable: dm.isSilentAutoReconnectAvailable(),
    });
    const { simulationEnabled } = get();
    if (simulationEnabled) {
      void dm.connectAllSimulated();
    }
    if (dm.getSavedDevices().length > 0 && dm.isSilentAutoReconnectAvailable()) {
      void dm.attemptSilentAutoReconnect().then((res) => {
        if (res.trainer) {
          set({ simulationEnabled: false });
          persistFromStore();
        }
      });
    }
    void get().refreshSavedRides();

    // Check IndexedDB for any unfinished ride from a previous crash/reload
    void loadUnfinishedRide().then((recovery) => {
      if (
        recovery &&
        (recovery.samples.length > 0 || recovery.meta.elapsedSec >= 1) &&
        rideRecorder.getStartTimeMs() === null
      ) {
        set({ unfinishedRide: recovery });
      }
    });

    // Flush any pending in-progress ride samples when the tab is backgrounded or unloaded
    if (typeof window !== 'undefined') {
      const flushIfActive = () => {
        if (rideRecorder.getStartTimeMs() !== null && get().runState !== 'completed') {
          flushActiveRideCheckpoint(true);
        }
      };
      window.addEventListener('pagehide', flushIfActive);
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) flushIfActive();
      });

      const params = new URLSearchParams(window.location.search);
      if (params.get('freeride') === '1') {
        get().startFreeRide(2, true);
      } else if (params.get('finishPreview') === '1') {
        const dur = get().activeWorkout.totalDuration;
        set({ screen: 'ride', rideMode: 'workout' });
        window.setTimeout(() => {
          get().seekToTime(Math.max(0, dur - 7));
          get().startWorkout();
        }, 250);
      } else if (params.get('autostart') === '1') {
        set({ screen: 'ride', rideMode: 'workout' });
        window.setTimeout(() => {
          get().startWorkout();
        }, 250);
      }
    }
  },

  setScreen: (screen) =>
    set((state) => ({
      screen,
      libraryReturnScreen:
        screen === 'library'
          ? state.screen === 'ride'
            ? 'ride'
            : state.screen === 'menu'
              ? 'menu'
              : state.libraryReturnScreen
          : state.libraryReturnScreen,
    })),
  setActiveModal: (activeModal) =>
    set((state) => ({
      activeModal,
      musicTestZone: activeModal === 'settings' ? state.musicTestZone : null,
    })),
  setLeftDrawerOpen: (leftDrawerOpen) => set({ leftDrawerOpen }),

  selectWorkout: (workoutId, openRide = false) => {
    const state = get();
    const found = state.workouts.find((w) => w.id === workoutId);
    if (!found) return;
    clearFinishSummaryTimer();
    liveTelemetryBuffer.resetRollingPower();
    rideHistoryBuffer.reset();
    liveTssTracker.reset();
    rideRecorder.reset();
    const snap = workoutEngine.loadWorkout(found, {
      ftp: state.ftp,
      intensityOffsetPct: state.intensityOffsetPct,
    });
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: state.gpsRoutePreset,
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: 'workout',
      workoutDurationSec: found.totalDuration,
    });
    ergController.reset(snap?.targetWatts ?? 0);
    powerMatchController.reset();
    lastDispatchedErgWatts = null;
    lastDispatchedGradePct = null;
    set({
      rideMode: 'workout',
      trainerControlMode: 'erg',
      ergSpiralEasingActive: false,
      ergSoftRampActive: false,
      powerMatchOffsetWatts: 0,
      activeWorkout: found,
      activeGpsRoute,
      visitedSceneries: [state.sceneryTheme],
      sceneryCycleElapsedSec: 0,
      runState: 'idle',
      elapsedSec: 0,
      activeSnapshot: snap,
      historyVersion: rideHistoryBuffer.version,
      lastResumeGapSec: 0,
      totalWorkKj: 0,
      calories: 0,
      liveTss: 0,
      autoPaused: false,
      zeroPedalSec: 0,
      rideStartTimeMs: null,
      rideDistanceM: 0,
      rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
      rideAscentM: 0,
      rideLapCount: 0,
      intervalPulseCount: 0,
      screen: openRide ? 'ride' : state.screen,
    });
  },

  startFtpRampTest: () => {
    const state = get();
    const rampWorkout = buildFtpRampTestWorkout(state.ftp);
    clearFinishSummaryTimer();
    liveTelemetryBuffer.resetRollingPower();
    rideHistoryBuffer.reset();
    liveTssTracker.reset();
    rideRecorder.reset();
    const snap = workoutEngine.loadWorkout(rampWorkout, {
      ftp: state.ftp,
      intensityOffsetPct: 0,
    });
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: state.gpsRoutePreset,
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: 'workout',
      workoutDurationSec: rampWorkout.totalDuration,
    });
    ergController.reset(snap?.targetWatts ?? 0);
    powerMatchController.reset();
    lastDispatchedErgWatts = null;
    lastDispatchedGradePct = null;
    set({
      rideMode: 'workout',
      trainerControlMode: 'erg',
      ergSpiralEasingActive: false,
      ergSoftRampActive: false,
      powerMatchOffsetWatts: 0,
      intensityOffsetPct: 0,
      activeWorkout: rampWorkout,
      activeGpsRoute,
      visitedSceneries: [state.sceneryTheme],
      sceneryCycleElapsedSec: 0,
      runState: 'idle',
      elapsedSec: 0,
      activeSnapshot: snap,
      historyVersion: rideHistoryBuffer.version,
      lastResumeGapSec: 0,
      totalWorkKj: 0,
      calories: 0,
      liveTss: 0,
      autoPaused: false,
      zeroPedalSec: 0,
      rideStartTimeMs: null,
      rideDistanceM: 0,
      rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
      rideAscentM: 0,
      rideLapCount: 0,
      intervalPulseCount: 0,
      activeModal: null,
      screen: 'ride',
    });
  },

  openWorkoutBuilder: (draft = null) => {
    set({
      builderInitialDraft: draft,
      activeModal: 'builder',
    });
  },

  saveBuilderWorkout: (workout, openRide = false) => {
    const state = get();
    const cleanFolder = normalizeFolderPath(workout.folderPath);
    const normalizedWorkout: ParsedWorkout = {
      ...workout,
      folderPath: cleanFolder,
      isCustom: true,
    };
    const exists = state.workouts.some((w) => w.id === normalizedWorkout.id);
    const nextWorkouts = exists
      ? state.workouts.map((w) => (w.id === normalizedWorkout.id ? normalizedWorkout : w))
      : [...state.workouts, normalizedWorkout];
    const nextFolders = cleanFolder && !state.customFolders.includes(cleanFolder)
      ? [...state.customFolders, cleanFolder].sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
        )
      : state.customFolders;

    set({
      workouts: nextWorkouts,
      customFolders: nextFolders,
      activeModal: null,
      builderInitialDraft: null,
    });
    saveCustomWorkouts(nextWorkouts);
    persistFromStore();

    if (openRide) {
      get().selectWorkout(normalizedWorkout.id, true);
    } else if (state.activeWorkout.id === normalizedWorkout.id) {
      get().selectWorkout(normalizedWorkout.id, false);
    }
  },

  importWorkoutFiles: (files, targetFolderPath = '') => {
    const state = get();
    const baseFolder = normalizeFolderPath(targetFolderPath);
    const byId = new Map<string, ParsedWorkout>(state.workouts.map((w) => [w.id, w]));
    const nextFolders = new Set<string>(state.customFolders);

    let importedCount = 0;
    let skippedCount = 0;
    let firstImportedId: string | null = null;

    for (const file of files) {
      if (!file.xml || !file.xml.trim()) {
        skippedCount += 1;
        continue;
      }
      const meta = deriveWorkoutMetaFromRelativePath(file.relativePath, 'custom');
      const combinedFolder = normalizeFolderPath(
        baseFolder && meta.folderPath
          ? `${baseFolder}/${meta.folderPath}`
          : baseFolder || meta.folderPath
      );
      const uniqueId = combinedFolder
        ? `custom-${`${combinedFolder}/${meta.fallbackName}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 96)}`
        : meta.id;
      try {
        const parsed = parseZwoWorkout(file.xml, uniqueId, {
          folderPath: combinedFolder,
          fallbackName: meta.fallbackName,
          isCustom: true,
        });
        if (parsed.timeline.length === 0 || parsed.totalDuration <= 0) {
          skippedCount += 1;
          continue;
        }
        byId.set(parsed.id, parsed);
        if (combinedFolder) {
          nextFolders.add(combinedFolder);
        }
        if (!firstImportedId) firstImportedId = parsed.id;
        importedCount += 1;
      } catch {
        skippedCount += 1;
      }
    }

    if (importedCount > 0) {
      const nextWorkouts = Array.from(byId.values());
      const nextCustomFolders = Array.from(nextFolders).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
      set({ workouts: nextWorkouts, customFolders: nextCustomFolders });
      saveCustomWorkouts(nextWorkouts);
      persistFromStore();
    }

    return { importedCount, skippedCount, firstImportedId };
  },

  createWorkoutFolder: (rawFolderPath) => {
    const clean = normalizeFolderPath(rawFolderPath);
    if (!clean) return;
    const state = get();
    if (state.customFolders.includes(clean)) return;
    const nextCustomFolders = [...state.customFolders, clean].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    set({ customFolders: nextCustomFolders });
    persistFromStore();
  },

  deleteCustomWorkout: (workoutId) => {
    const state = get();
    const target = state.workouts.find((w) => w.id === workoutId);
    if (!target || !target.isCustom) return;
    const nextWorkouts = state.workouts.filter((w) => w.id !== workoutId);
    const nextActive =
      state.activeWorkout.id === workoutId
        ? resolveInitialActiveWorkout(nextWorkouts, null)
        : state.activeWorkout;
    set({
      workouts: nextWorkouts,
      activeWorkout: nextActive,
      lastStartedWorkoutId:
        state.lastStartedWorkoutId === workoutId ? null : state.lastStartedWorkoutId,
    });
    saveCustomWorkouts(nextWorkouts);
    persistFromStore();
  },

  deleteCustomFolder: (rawFolderPath) => {
    const clean = normalizeFolderPath(rawFolderPath);
    if (!clean) return;
    const prefix = `${clean}/`;
    const state = get();
    const nextCustomFolders = state.customFolders.filter(
      (f) => f !== clean && !f.startsWith(prefix)
    );
    const nextWorkouts = state.workouts.filter((w) => {
      if (!w.isCustom) return true;
      const wf = normalizeFolderPath(w.folderPath);
      return wf !== clean && !wf.startsWith(prefix);
    });
    const activeStillExists = nextWorkouts.some((w) => w.id === state.activeWorkout.id);
    set({
      customFolders: nextCustomFolders,
      workouts: nextWorkouts,
      activeWorkout: activeStillExists
        ? state.activeWorkout
        : resolveInitialActiveWorkout(nextWorkouts, null),
    });
    saveCustomWorkouts(nextWorkouts);
    persistFromStore();
  },

  startFreeRide: (initialZone = 2, autoStart = false) => {
    clearFinishSummaryTimer();
    liveTelemetryBuffer.resetRollingPower();
    rideHistoryBuffer.reset();
    liveTssTracker.reset();
    rideRecorder.reset();
    const state = get();
    const terrain = createFreeRideTerrain();
    const ftp = state.ftp;
    const snap = workoutEngine.loadWorkout(FREE_RIDE_SESSION_WORKOUT, {
      ftp,
      intensityOffsetPct: 0,
    });
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: state.gpsRoutePreset,
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: 'freeride',
      workoutDurationSec: 0,
    });
    const grade = resolveFreeRideGrade(activeGpsRoute, terrain, 0);
    const targetWatts = resolveFreeRideTargetWatts({
      gradeSimEnabled: state.freeRideGradeSimEnabled,
      zone: initialZone,
      ftp,
      offsetWatts: 0,
      grade,
    });
    ergController.reset(targetWatts);
    powerMatchController.reset();
    lastDispatchedErgWatts = null;
    lastDispatchedGradePct = null;
    set({
      rideMode: 'freeride',
      trainerControlMode: 'erg',
      ergSpiralEasingActive: false,
      ergSoftRampActive: false,
      powerMatchOffsetWatts: 0,
      activeGpsRoute,
      visitedSceneries: [state.sceneryTheme],
      sceneryCycleElapsedSec: 0,
      freeRideZone: initialZone,
      freeRideOffsetWatts: 0,
      freeRideTerrain: terrain,
      freeRideGrade: grade,
      freeRideTargetWatts: targetWatts,
      runState: 'idle',
      elapsedSec: 0,
      activeSnapshot: snap,
      historyVersion: rideHistoryBuffer.version,
      lastResumeGapSec: 0,
      totalWorkKj: 0,
      calories: 0,
      liveTss: 0,
      autoPaused: false,
      zeroPedalSec: 0,
      rideStartTimeMs: null,
      rideDistanceM: 0,
      rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
      rideAscentM: 0,
      rideLapCount: 0,
      activeModal: null,
      intervalPulseCount: 0,
      screen: 'ride',
    });
    if (autoStart) {
      window.setTimeout(() => {
        get().startWorkout();
      }, 250);
    }
  },

  setFreeRideZone: (zone) => {
    const state = get();
    const targetWatts = resolveFreeRideTargetWatts({
      gradeSimEnabled: false,
      zone,
      ftp: state.ftp,
      offsetWatts: 0,
      grade: state.freeRideGrade,
    });
    const zoneInfo = COGGAN_ZONES[zone];
    if (rideRecorder.getStartTimeMs() !== null) {
      rideRecorder.markStepChange(zone, `Free Ride · ${zoneInfo.code} ${zoneInfo.name}`, Date.now());
    }
    set({
      freeRideZone: zone,
      freeRideGradeSimEnabled: false,
      freeRideOffsetWatts: 0,
      freeRideTargetWatts: targetWatts,
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });
    persistFromStore();
    if (state.runState === 'running') {
      dispatchTrainerControl({ desiredErgWatts: targetWatts, dtSec: 0, forceSend: true });
    }
  },

  setFreeRideGradeSimEnabled: (enabled) => {
    const state = get();
    const grade = resolveFreeRideGrade(
      state.activeGpsRoute,
      state.freeRideTerrain,
      state.rideDistanceM
    );
    const offsetWatts = enabled ? 0 : state.freeRideOffsetWatts;
    const targetWatts = resolveFreeRideTargetWatts({
      gradeSimEnabled: enabled,
      zone: state.freeRideZone,
      ftp: state.ftp,
      offsetWatts,
      grade,
    });
    set({
      freeRideGradeSimEnabled: enabled,
      freeRideOffsetWatts: offsetWatts,
      freeRideGrade: grade,
      freeRideTargetWatts: targetWatts,
    });
    persistFromStore();
    if (state.rideMode === 'freeride' && state.runState === 'running') {
      dispatchTrainerControl({ desiredErgWatts: targetWatts, dtSec: 0, forceSend: true });
    }
  },

  toggleFreeRideGradeSim: () => {
    get().setFreeRideGradeSimEnabled(!get().freeRideGradeSimEnabled);
  },

  adjustFreeRideWatts: (deltaWatts) => {
    const state = get();
    if (state.freeRideGradeSimEnabled) {
      const nextOffset = Math.max(-150, Math.min(150, state.freeRideOffsetWatts + deltaWatts));
      const targetWatts = computeGradeSimTargetWatts(state.freeRideGrade, state.ftp, nextOffset);
      set({
        freeRideOffsetWatts: nextOffset,
        freeRideTargetWatts: targetWatts,
      });
      if (state.runState === 'running') {
        dispatchTrainerControl({ desiredErgWatts: targetWatts, dtSec: 0, forceSend: true });
      }
      return;
    }
    const stepped = stepFreeRideWatts(
      state.freeRideZone,
      state.ftp,
      state.freeRideOffsetWatts,
      deltaWatts
    );
    const targetWatts = computeFreeRideTargetWatts(
      stepped.zone,
      state.ftp,
      stepped.offsetWatts,
      state.freeRideGrade
    );
    set({
      freeRideZone: stepped.zone,
      freeRideOffsetWatts: stepped.offsetWatts,
      freeRideTargetWatts: targetWatts,
    });
    if (state.runState === 'running') {
      dispatchTrainerControl({ desiredErgWatts: targetWatts, dtSec: 0, forceSend: true });
    }
  },

  resetFreeRideOffset: () => {
    const state = get();
    const targetWatts = resolveFreeRideTargetWatts({
      gradeSimEnabled: state.freeRideGradeSimEnabled,
      zone: state.freeRideZone,
      ftp: state.ftp,
      offsetWatts: 0,
      grade: state.freeRideGrade,
    });
    set({
      freeRideOffsetWatts: 0,
      freeRideTargetWatts: targetWatts,
    });
    if (state.runState === 'running') {
      dispatchTrainerControl({ desiredErgWatts: targetWatts, dtSec: 0, forceSend: true });
    }
  },

  startWorkout: () => {
    const state = get();
    const dm = ensureDeviceManager();

    // Reset if starting fresh after completion
    if (state.runState === 'completed') {
      liveTelemetryBuffer.resetRollingPower();
      rideHistoryBuffer.reset();
      liveTssTracker.reset();
      rideRecorder.reset();
      workoutEngine.reset();
      const freshTerrain =
        state.rideMode === 'freeride' ? createFreeRideTerrain() : state.freeRideTerrain;
      const freshGrade =
        state.rideMode === 'freeride' ? sampleFreeRideGrade(freshTerrain, 0) : state.freeRideGrade;
      const freshTarget =
        state.rideMode === 'freeride'
          ? computeFreeRideTargetWatts(state.freeRideZone, state.ftp, state.freeRideOffsetWatts, freshGrade)
          : state.freeRideTargetWatts;
      set({
        elapsedSec: 0,
        historyVersion: rideHistoryBuffer.version,
        lastResumeGapSec: 0,
        totalWorkKj: 0,
        calories: 0,
        liveTss: 0,
        autoPaused: false,
        zeroPedalSec: 0,
        freeRideTerrain: freshTerrain,
        freeRideGrade: freshGrade,
        freeRideTargetWatts: freshTarget,
        rideStartTimeMs: null,
        rideDistanceM: 0,
        rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
        rideAscentM: 0,
        rideLapCount: 0,
        activeModal: null,
      });
    }

    const snap = workoutEngine.start();
    const nowMs = Date.now();
    const currentState = get();
    const isFreeRide = currentState.rideMode === 'freeride';
    const zoneInfo = COGGAN_ZONES[currentState.freeRideZone];
    const isNewSession = rideRecorder.getStartTimeMs() === null;
    const visitedSceneries = isNewSession
      ? [currentState.sceneryTheme]
      : currentState.visitedSceneries;
    const activityMeta = buildCurrentActivityMeta({
      rideMode: currentState.rideMode,
      activeWorkout: currentState.activeWorkout,
      sceneryTheme: currentState.sceneryTheme,
      visitedSceneries,
    });
    rideRecorder.beginSession(
      isFreeRide ? 'freeride-session' : currentState.activeWorkout.id,
      isFreeRide ? 'Free Ride' : currentState.activeWorkout.name,
      currentState.ftp,
      nowMs,
      isFreeRide ? currentState.freeRideZone : snap?.stepIndex ?? 0,
      isFreeRide
        ? `Free Ride · ${zoneInfo.code} ${zoneInfo.name}`
        : snap?.step.label ?? 'Warmup',
      {
        activityName: activityMeta.activityName,
        sceneryName: activityMeta.sceneryName,
        gpsRoute: currentState.activeGpsRoute,
      }
    );

    const ergTarget = isFreeRide
      ? currentState.freeRideTargetWatts
      : snap?.targetWatts ?? 150;

    const nextLastStartedId = !isFreeRide
      ? currentState.activeWorkout.id
      : currentState.lastStartedWorkoutId;
    const nextLastRidden = !isFreeRide
      ? { ...currentState.workoutLastRidden, [currentState.activeWorkout.id]: nowMs }
      : currentState.workoutLastRidden;

    set({
      runState: 'running',
      musicTestZone: null,
      unfinishedRide: null,
      autoPaused: false,
      zeroPedalSec: 0,
      visitedSceneries,
      lastStartedWorkoutId: nextLastStartedId,
      workoutLastRidden: nextLastRidden,
      ...(isNewSession ? { sceneryCycleElapsedSec: 0 } : {}),
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      rideStartTimeMs: rideRecorder.getStartTimeMs(),
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });

    if (!isFreeRide) {
      persistFromStore();
    }

    if (isNewSession) {
      // Clear any previous unrelated active checkpoint and persist initial metadata
      void clearActiveRideCheckpoint().then(() => {
        flushActiveRideCheckpoint(true);
      });
    }

    const beginTrainer = async () => {
      if (state.simulationEnabled && dm.getTrainer().getStatus().status !== 'connected') {
        await dm.connectAllSimulated();
      }
      await dm.startTrainer();
      dispatchTrainerControl({ desiredErgWatts: ergTarget, dtSec: 0, forceSend: true });
    };
    void beginTrainer();
    void wakeLockController.request();
  },

  pauseWorkout: (isAuto = false) => {
    if (get().runState !== 'running') return;
    workoutEngine.pause();
    rideRecorder.notifyPaused();
    flushActiveRideCheckpoint(true);
    const dm = ensureDeviceManager();
    void dm.pauseTrainer();
    void wakeLockController.release();
    set({ runState: 'paused', autoPaused: isAuto, zeroPedalSec: 0 });
  },

  resumeWorkout: () => {
    if (get().runState !== 'paused') return;
    rideRecorder.notifyResumed();
    get().startWorkout();
  },

  togglePlayPause: () => {
    const state = get();
    if (state.runState === 'running') {
      state.pauseWorkout();
    } else {
      state.startWorkout();
    }
  },

  skipStep: () => {
    const state = get();
    const snap = workoutEngine.skipStep();
    if (snap && rideRecorder.getStartTimeMs() !== null) {
      rideRecorder.markStepChange(snap.stepIndex, snap.step.label, Date.now());
    }
    set({
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });
  },

  previousStep: () => {
    const state = get();
    const snap = workoutEngine.previousStep();
    if (!snap) return;
    if (rideRecorder.getStartTimeMs() !== null) {
      rideRecorder.markStepChange(snap.stepIndex, snap.step.label, Date.now());
    }
    set({
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });
  },

  jumpToStep: (stepIndex: number) => {
    clearFinishSummaryTimer();
    const state = get();
    const snap = workoutEngine.jumpToStep(stepIndex);
    if (snap && rideRecorder.getStartTimeMs() !== null) {
      rideRecorder.markStepChange(snap.stepIndex, snap.step.label, Date.now());
    }
    set({
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });
  },

  seekToTime: (elapsedSec: number) => {
    clearFinishSummaryTimer();
    const state = get();
    const snap = workoutEngine.seek(elapsedSec);
    if (snap && rideRecorder.getStartTimeMs() !== null) {
      rideRecorder.markStepChange(snap.stepIndex, snap.step.label, Date.now());
    }
    set({
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      rideLapCount: rideRecorder.getLapCount(),
      intervalPulseCount: state.intervalPulseCount + 1,
    });
  },

  endWorkout: () => {
    clearFinishSummaryTimer();
    const state = get();
    // Ensure even an instant-ended ride has a finalized session snapshot if started
    if (rideRecorder.getStartTimeMs() === null) {
      const nowMs = Date.now();
      const isFreeRide = state.rideMode === 'freeride';
      const zoneInfo = COGGAN_ZONES[state.freeRideZone];
      const activityMeta = buildCurrentActivityMeta({
        rideMode: state.rideMode,
        activeWorkout: state.activeWorkout,
        sceneryTheme: state.sceneryTheme,
        visitedSceneries: [state.sceneryTheme],
      });
      rideRecorder.beginSession(
        isFreeRide ? 'freeride-session' : state.activeWorkout.id,
        isFreeRide ? 'Free Ride' : state.activeWorkout.name,
        state.ftp,
        nowMs,
        isFreeRide ? state.freeRideZone : state.activeSnapshot?.stepIndex ?? 0,
        isFreeRide
          ? `Free Ride · ${zoneInfo.code} ${zoneInfo.name}`
          : state.activeSnapshot?.step.label ?? 'Warmup',
        {
          activityName: activityMeta.activityName,
          sceneryName: activityMeta.sceneryName,
          gpsRoute: state.activeGpsRoute,
        }
      );
    }
    finalizeAndPersistCurrentRide(Date.now());
    workoutEngine.stop(true);
    const dm = ensureDeviceManager();
    void dm.stopTrainer();
    void wakeLockController.release();
    set({
      runState: 'completed',
      autoPaused: false,
      zeroPedalSec: 0,
      activeModal: 'summary',
    });
  },

  resetWorkout: () => {
    clearFinishSummaryTimer();
    const oldSessionId = rideRecorder.getSessionId();
    liveTelemetryBuffer.resetRollingPower();
    rideHistoryBuffer.reset();
    liveTssTracker.reset();
    rideRecorder.reset();
    if (oldSessionId) {
      void clearActiveRideCheckpoint(oldSessionId);
    }
    const dm = ensureDeviceManager();
    void dm.stopTrainer();
    void wakeLockController.release();
    const snap = workoutEngine.reset();
    const state = get();
    const nextTerrain =
      state.rideMode === 'freeride' ? createFreeRideTerrain() : state.freeRideTerrain;
    const nextGrade =
      state.rideMode === 'freeride' ? sampleFreeRideGrade(nextTerrain, 0) : state.freeRideGrade;
    const nextTarget =
      state.rideMode === 'freeride'
        ? computeFreeRideTargetWatts(state.freeRideZone, state.ftp, 0, nextGrade)
        : state.freeRideTargetWatts;
    ergController.reset(snap?.targetWatts ?? 0);
    powerMatchController.reset();
    lastDispatchedErgWatts = null;
    lastDispatchedGradePct = null;
    set({
      runState: 'idle',
      trainerControlMode: 'erg',
      ergSpiralEasingActive: false,
      ergSoftRampActive: false,
      powerMatchOffsetWatts: 0,
      autoPaused: false,
      zeroPedalSec: 0,
      elapsedSec: 0,
      activeSnapshot: snap,
      historyVersion: rideHistoryBuffer.version,
      lastResumeGapSec: 0,
      totalWorkKj: 0,
      calories: 0,
      liveTss: 0,
      freeRideOffsetWatts: 0,
      freeRideTerrain: nextTerrain,
      freeRideGrade: nextGrade,
      freeRideTargetWatts: nextTarget,
      rideStartTimeMs: null,
      rideDistanceM: 0,
      rideAltitudeM: VIRTUAL_START_ALTITUDE_M,
      rideAscentM: 0,
      rideLapCount: 0,
      activeModal: null,
      intervalPulseCount: 0,
    });
  },

  extendCurrentStep: (extraSec) => {
    const state = get();
    if (state.rideMode !== 'workout') return;
    const res = workoutEngine.extendCurrentStep(extraSec);
    if (!res) return;
    set({
      activeWorkout: res.workout,
      activeSnapshot: res.snapshot,
    });
  },

  setFtp: (rawFtp) => {
    const state = get();
    const nextFtp = Math.max(80, Math.min(600, Math.round(rawFtp)));
    let activeWorkout = state.activeWorkout;
    let snap: ActiveStepSnapshot | null;

    // Keep FTP Ramp Test steps locked to exact 100W, 120W, 140W... if FTP changes before start
    if (isFtpRampTestWorkout(state.activeWorkout.id) && state.runState === 'idle') {
      activeWorkout = buildFtpRampTestWorkout(nextFtp);
      snap = workoutEngine.loadWorkout(activeWorkout, {
        ftp: nextFtp,
        intensityOffsetPct: 0,
      });
    } else {
      snap = workoutEngine.setFtp(nextFtp);
    }

    rideRecorder.updateMeta(nextFtp);
    const clampedFreeRide = clampFreeRideCenterWatts(
      state.freeRideZone,
      nextFtp,
      state.freeRideOffsetWatts
    );
    const nextOffset = state.freeRideGradeSimEnabled
      ? state.freeRideOffsetWatts
      : clampedFreeRide.clampedOffsetWatts;
    const nextFreeRideTarget = resolveFreeRideTargetWatts({
      gradeSimEnabled: state.freeRideGradeSimEnabled,
      zone: state.freeRideZone,
      ftp: nextFtp,
      offsetWatts: nextOffset,
      grade: state.freeRideGrade,
    });
    set({
      ftp: nextFtp,
      activeWorkout,
      activeSnapshot: snap,
      freeRideOffsetWatts: nextOffset,
      freeRideTargetWatts: nextFreeRideTarget,
    });
    if (state.rideMode === 'freeride' && state.runState === 'running') {
      dispatchTrainerControl({ desiredErgWatts: nextFreeRideTarget, dtSec: 0, forceSend: true });
    }
    persistFromStore();
  },

  adjustIntensity: (deltaPct) => {
    const snap = workoutEngine.adjustIntensity(deltaPct);
    set({
      intensityOffsetPct: workoutEngine.getIntensityOffsetPct(),
      activeSnapshot: snap,
    });
  },

  resetIntensityOffset: () => {
    const snap = workoutEngine.setIntensityOffset(0);
    set({ intensityOffsetPct: 0, activeSnapshot: snap });
  },

  setTrainerControlMode: (mode) => {
    const state = get();
    if (state.trainerControlMode === mode) return;
    set({
      trainerControlMode: mode,
      ...(mode === 'resistance' ? { ergSpiralEasingActive: false, ergSoftRampActive: false } : {}),
    });
    if (state.rideMode === 'workout' && state.runState === 'running') {
      const target = state.activeSnapshot?.targetWatts ?? 150;
      if (mode === 'erg') {
        ergController.reset(target);
      }
      dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
    }
  },

  toggleTrainerControlMode: () => {
    const next = get().trainerControlMode === 'erg' ? 'resistance' : 'erg';
    get().setTrainerControlMode(next);
  },

  setResistanceLevel: (pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const state = get();
    set({ resistanceLevelPct: clamped });
    if (
      state.rideMode === 'workout' &&
      state.trainerControlMode === 'resistance' &&
      state.runState === 'running'
    ) {
      dispatchTrainerControl({
        desiredErgWatts: state.activeSnapshot?.targetWatts ?? 150,
        dtSec: 0,
        forceSend: true,
      });
    }
  },

  adjustResistanceLevel: (deltaPct) => {
    get().setResistanceLevel(get().resistanceLevelPct + deltaPct);
  },

  setTrainerDifficultyPct: (pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const state = get();
    set({ trainerDifficultyPct: clamped });
    persistFromStore();
    if (
      state.rideMode === 'freeride' &&
      state.freeRideGradeSimEnabled &&
      state.runState === 'running'
    ) {
      dispatchTrainerControl({
        desiredErgWatts: state.freeRideTargetWatts,
        dtSec: 0,
        forceSend: true,
      });
    }
  },

  setErgSpiralProtectionEnabled: (ergSpiralProtectionEnabled) => {
    set({
      ergSpiralProtectionEnabled,
      ...(ergSpiralProtectionEnabled ? {} : { ergSpiralEasingActive: false }),
    });
    persistFromStore();
  },

  setErgSoftRampEnabled: (ergSoftRampEnabled) => {
    set({
      ergSoftRampEnabled,
      ...(ergSoftRampEnabled ? {} : { ergSoftRampActive: false }),
    });
    persistFromStore();
  },

  setPowerMatchEnabled: (powerMatchEnabled) => {
    if (!powerMatchEnabled) {
      powerMatchController.reset();
    }
    set({
      powerMatchEnabled,
      ...(powerMatchEnabled ? {} : { powerMatchOffsetWatts: 0 }),
    });
    persistFromStore();
    const state = get();
    if (state.runState === 'running') {
      const target =
        state.rideMode === 'freeride'
          ? state.freeRideTargetWatts
          : state.activeSnapshot?.targetWatts ?? 150;
      dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
    }
  },

  setIntervalBeepsEnabled: (intervalBeepsEnabled) => {
    set({ intervalBeepsEnabled });
    persistFromStore();
  },

  setSceneryTheme: (sceneryTheme) => {
    const state = get();
    const isActiveRide = rideRecorder.getStartTimeMs() !== null && state.runState !== 'completed';
    const nextVisited = isActiveRide
      ? state.visitedSceneries.includes(sceneryTheme)
        ? state.visitedSceneries
        : [...state.visitedSceneries, sceneryTheme]
      : [sceneryTheme];
    if (isActiveRide) {
      const meta = buildCurrentActivityMeta({
        rideMode: state.rideMode,
        activeWorkout: state.activeWorkout,
        sceneryTheme,
        visitedSceneries: nextVisited,
      });
      rideRecorder.updateMeta(state.ftp, meta.activityName, meta.sceneryName);
    }
    set({
      sceneryTheme,
      visitedSceneries: nextVisited,
      sceneryCycleElapsedSec: 0,
    });
    persistFromStore();
  },

  setSceneryCycleMinutes: (sceneryCycleMinutes) => {
    set({ sceneryCycleMinutes, sceneryCycleElapsedSec: 0 });
    persistFromStore();
  },

  setWeatherMode: (weatherMode) => {
    if (weatherMode === 'clear') {
      set({ weatherMode: 'clear', weatherOverlays: { ...DEFAULT_WEATHER_OVERLAYS } });
    } else {
      set({ weatherMode });
    }
    persistFromStore();
  },

  toggleWeatherOverlay: (key) => {
    const state = get();
    // If transitioning from Auto Cycle or a legacy preset, start cleanly from currently toggled overlays
    const base: WeatherOverlays =
      state.weatherMode === 'custom'
        ? { ...state.weatherOverlays }
        : { ...DEFAULT_WEATHER_OVERLAYS };
    base[key] = !base[key];
    const nextMode: WeatherMode = hasAnyWeatherOverlay(base) ? 'custom' : 'clear';
    set({ weatherMode: nextMode, weatherOverlays: base });
    persistFromStore();
  },

  setWeatherClear: () => {
    set({
      weatherMode: 'clear',
      weatherOverlays: { ...DEFAULT_WEATHER_OVERLAYS },
    });
    persistFromStore();
  },

  cycleNextScenery: () => {
    const state = get();
    const idx = SCENERY_CYCLE_ORDER.indexOf(state.sceneryTheme);
    const next = SCENERY_CYCLE_ORDER[(idx + 1) % SCENERY_CYCLE_ORDER.length];
    state.setSceneryTheme(next);
  },

  setGpsRoutePreset: (gpsRoutePreset) => {
    const state = get();
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset,
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: state.rideMode,
      workoutDurationSec: state.activeWorkout.totalDuration,
    });
    rideRecorder.setGpsRoute(activeGpsRoute);
    const nextGrade =
      state.rideMode === 'freeride'
        ? resolveFreeRideGrade(activeGpsRoute, state.freeRideTerrain, state.rideDistanceM)
        : state.freeRideGrade;
    const nextTarget =
      state.rideMode === 'freeride'
        ? resolveFreeRideTargetWatts({
            gradeSimEnabled: state.freeRideGradeSimEnabled,
            zone: state.freeRideZone,
            ftp: state.ftp,
            offsetWatts: state.freeRideOffsetWatts,
            grade: nextGrade,
          })
        : state.freeRideTargetWatts;
    set({
      gpsRoutePreset,
      activeGpsRoute,
      freeRideGrade: nextGrade,
      freeRideTargetWatts: nextTarget,
    });
    persistFromStore();
  },

  setGpsRouteTargetKm: (km) => {
    const clampedKm = Math.max(0, Math.min(120, Math.round(km)));
    const state = get();
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: state.gpsRoutePreset,
      gpsRouteTargetKm: clampedKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: state.rideMode,
      workoutDurationSec: state.activeWorkout.totalDuration,
    });
    rideRecorder.setGpsRoute(activeGpsRoute);
    set({ gpsRouteTargetKm: clampedKm, activeGpsRoute });
    persistFromStore();
  },

  setCustomGpsRoute: (name, points, closedLoop) => {
    const state = get();
    const cleanName = (name || 'Custom Line Drawing').trim().slice(0, 64);
    const cleanPoints = points.slice(0, 600);
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: 'custom-drawing',
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: cleanName,
      customGpsRoutePoints: cleanPoints,
      customGpsRouteClosed: closedLoop,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxElevationsM: state.importedGpxElevationsM,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: state.rideMode,
      workoutDurationSec: state.activeWorkout.totalDuration,
    });
    rideRecorder.setGpsRoute(activeGpsRoute);
    set({
      gpsRoutePreset: 'custom-drawing',
      customGpsRouteName: cleanName,
      customGpsRoutePoints: cleanPoints,
      customGpsRouteClosed: closedLoop,
      activeGpsRoute,
    });
    persistFromStore();
  },

  setImportedGpxRoute: (track) => {
    const state = get();
    const cleanName = (track.name || 'Imported GPX / TCX Route').trim().slice(0, 80);
    const cleanPoints = track.points.slice(0, 600);
    const cleanEles =
      Array.isArray(track.elevationsM) && track.elevationsM.length === track.points.length
        ? track.elevationsM.slice(0, 600)
        : null;
    const cleanDistanceKm = Math.max(0.5, Math.min(1000, track.distanceKm));
    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: 'custom-gpx',
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: cleanName,
      importedGpxPoints: cleanPoints,
      importedGpxElevationsM: cleanEles,
      importedGpxDistanceKm: cleanDistanceKm,
      importedGpxClosed: track.closedLoop,
      importedGpxOriginLat: track.originLat,
      importedGpxOriginLon: track.originLon,
      rideMode: state.rideMode,
      workoutDurationSec: state.activeWorkout.totalDuration,
    });
    rideRecorder.setGpsRoute(activeGpsRoute);
    set({
      gpsRoutePreset: 'custom-gpx',
      importedGpxName: cleanName,
      importedGpxPoints: cleanPoints,
      importedGpxElevationsM: cleanEles,
      importedGpxDistanceKm: cleanDistanceKm,
      importedGpxClosed: track.closedLoop,
      importedGpxOriginLat: track.originLat,
      importedGpxOriginLon: track.originLon,
      activeGpsRoute,
    });
    persistFromStore();
  },

  setQuality: (quality) => {
    graphicsGovernor.setBaseQuality(quality);
    set({ quality, qualityOverride: quality });
    persistFromStore();
  },

  setQualityAuto: () => {
    const autoQ = get().autoDetectedQuality;
    graphicsGovernor.setBaseQuality(autoQ);
    set({ quality: autoQ, qualityOverride: null });
    persistFromStore();
  },

  setFrameRateCap: (frameRateCap) => {
    set({ frameRateCap });
    persistFromStore();
  },

  setParticlesEnabled: (particlesEnabled) => {
    set({ particlesEnabled });
    persistFromStore();
  },

  setNeonEmissionScale: (scale) => {
    const clamped = Number.isFinite(scale) ? Math.max(0, Math.min(2, Math.round(scale * 20) / 20)) : 1.0;
    set({ neonEmissionScale: clamped });
    persistFromStore();
  },

  setBloomFactor: (factor) => {
    const clamped = Number.isFinite(factor) ? Math.max(0, Math.min(2, Math.round(factor * 20) / 20)) : 1.0;
    set({ bloomFactor: clamped });
    persistFromStore();
  },

  setJerseyColor: (hex) => {
    const clean = typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex.trim())
      ? hex.trim().toLowerCase()
      : '#f4500f';
    set({ jerseyColor: clean });
    persistFromStore();
  },

  setTextScale: (textScale) => {
    set({ textScale });
    persistFromStore();
  },

  setMinimalMode: (minimalMode) => {
    set({ minimalMode });
    persistFromStore();
  },

  setShowDiagnostics: (showDiagnostics) => {
    set({ showDiagnostics });
    persistFromStore();
  },

  setShowHoloCards: (showHoloCards) => {
    set({ showHoloCards });
    persistFromStore();
  },

  setShowFps: (showFps) => {
    set({ showFps });
    persistFromStore();
  },

  setShowGraph: (showGraph) => {
    set({ showGraph });
    persistFromStore();
  },

  toggleGraph: () => {
    const next = !get().showGraph;
    set({ showGraph: next });
    persistFromStore();
  },

  toggleControlsBarMinimized: () => {
    set((s) => ({ controlsBarMinimized: !s.controlsBarMinimized }));
  },

  setAutoPauseEnabled: (autoPauseEnabled) => {
    set({ autoPauseEnabled, zeroPedalSec: 0 });
    persistFromStore();
  },

  setCadenceMatchingEnabled: (cadenceMatchingEnabled) => {
    set({ cadenceMatchingEnabled });
    persistFromStore();
  },

  setAudioEnabled: (audioEnabled) => {
    set({ audioEnabled });
    persistFromStore();
  },

  toggleAudioMute: () => {
    const state = get();
    if (!state.audioEnabled) {
      set({ audioEnabled: true, audioMuted: false });
    } else {
      set({ audioMuted: !state.audioMuted });
    }
    persistFromStore();
  },

  setAudioMasterVolume: (volume) => {
    set({ audioMasterVolume: clampAudioVolume(volume, DEFAULT_AUDIO_MASTER_VOLUME) });
    persistFromStore();
  },

  setAudioMenuVolume: (volume) => {
    set({ audioMenuVolume: clampAudioVolume(volume, DEFAULT_AUDIO_MENU_VOLUME) });
    persistFromStore();
  },

  setAudioRideVolume: (volume) => {
    set({ audioRideVolume: clampAudioVolume(volume, DEFAULT_AUDIO_RIDE_VOLUME) });
    persistFromStore();
  },

  setMusicFollowMode: (musicFollowMode) => {
    set({ musicFollowMode });
    persistFromStore();
  },

  setMusicTestZone: (musicTestZone) => {
    set({ musicTestZone });
  },

  setFps: (fps) => set({ fps }),

  setSimulationEnabled: async (enabled) => {
    set({ simulationEnabled: enabled });
    persistFromStore();
    const dm = ensureDeviceManager();
    if (enabled) {
      await dm.connectAllSimulated();
      const s = get();
      if (s.runState === 'running' && s.activeSnapshot) {
        await dm.startTrainer();
        const target =
          s.rideMode === 'freeride' ? s.freeRideTargetWatts : s.activeSnapshot.targetWatts;
        dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
      }
    } else {
      await dm.disconnectAll();
      liveTelemetryBuffer.clearAll();
      powerMatchController.reset();
      set({
        instantPower: 0,
        power3sAvg: 0,
        externalPowerWatts: 0,
        powerMatchOffsetWatts: 0,
        cadence: 0,
        cadenceSensorRpm: 0,
        cadenceTimestampMs: 0,
        speedKmh: 0,
        heartRate: 0,
      });
    }
  },

  connectTrainer: async () => {
    const dm = ensureDeviceManager();
    await dm.getTrainer().connect();
    await dm.getTrainer().requestControl();
    const s = get();
    if (s.runState === 'running' && s.activeSnapshot) {
      await dm.startTrainer();
      const target =
        s.rideMode === 'freeride' ? s.freeRideTargetWatts : s.activeSnapshot.targetWatts;
      dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
    } else if (s.runState === 'paused' && s.autoPaused) {
      await dm.startTrainer();
      const target =
        s.rideMode === 'freeride' ? s.freeRideTargetWatts : s.activeSnapshot?.targetWatts ?? 150;
      dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
    }
  },

  connectBleTrainer: async () => {
    const dm = ensureDeviceManager();
    const connected = await dm.connectBleTrainer();
    if (!connected) return;
    set({ simulationEnabled: false });
    persistFromStore();
    const s = get();
    if (s.runState === 'running' && s.activeSnapshot) {
      await dm.startTrainer();
      const target =
        s.rideMode === 'freeride' ? s.freeRideTargetWatts : s.activeSnapshot.targetWatts;
      dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
    }
  },

  disconnectTrainer: async () => {
    await ensureDeviceManager().getTrainer().disconnect();
    const dedicatedCadenceConnected = get().cadenceStatus.status === 'connected';
    const externalPowerConnected = get().powerMeterStatus.status === 'connected';
    liveTelemetryBuffer.clearTrainer(dedicatedCadenceConnected, externalPowerConnected);
    set({
      ...(externalPowerConnected ? {} : { instantPower: 0, power3sAvg: 0 }),
      speedKmh: 0,
      ...(dedicatedCadenceConnected ? {} : { cadence: 0, cadenceTimestampMs: 0 }),
    });
  },

  connectHeartRate: async () => {
    await ensureDeviceManager().getHeartRateMonitor().connect();
  },

  connectBleHeartRate: async () => {
    await ensureDeviceManager().connectBleHeartRate();
  },

  disconnectHeartRate: async () => {
    await ensureDeviceManager().getHeartRateMonitor().disconnect();
    liveTelemetryBuffer.clearHeartRate();
    set({ heartRate: 0 });
  },

  connectBleCadence: async () => {
    await ensureDeviceManager().connectBleCadence();
  },

  disconnectCadence: async () => {
    await ensureDeviceManager().disconnectCadence();
    const trainerConnected = get().trainerStatus.status === 'connected';
    liveTelemetryBuffer.clearCadence(trainerConnected);
    set({
      cadenceSensorRpm: 0,
      ...(trainerConnected ? {} : { cadence: 0, cadenceTimestampMs: 0 }),
    });
  },

  connectBlePowerMeter: async () => {
    await ensureDeviceManager().connectBlePowerMeter();
  },

  disconnectPowerMeter: async () => {
    await ensureDeviceManager().disconnectPowerMeter();
    const s = get();
    const trainerConnected = s.trainerStatus.status === 'connected';
    liveTelemetryBuffer.clearExternalPower(trainerConnected, s.trainerStatus.isSimulated);
    powerMatchController.reset();
    set({
      externalPowerWatts: 0,
      powerMatchOffsetWatts: 0,
      ...(trainerConnected ? {} : { instantPower: 0, power3sAvg: 0 }),
    });
  },

  reconnectLastDevices: async () => {
    const dm = ensureDeviceManager();
    set({ reconnectingLastDevices: true });
    try {
      const res = await dm.reconnectLastDevices();
      if (res.trainer) {
        set({ simulationEnabled: false });
        persistFromStore();
        const s = get();
        if (s.runState === 'running' && s.activeSnapshot) {
          await dm.startTrainer();
          const target =
            s.rideMode === 'freeride' ? s.freeRideTargetWatts : s.activeSnapshot.targetWatts;
          dispatchTrainerControl({ desiredErgWatts: target, dtSec: 0, forceSend: true });
        }
      }
    } finally {
      set({ reconnectingLastDevices: false });
    }
  },

  forgetSavedDevice: (deviceId: string) => {
    ensureDeviceManager().forgetSavedDevice(deviceId);
  },

  refreshSavedRides: async () => {
    const rides = await listSavedRides();
    const state = get();
    const mergedLastRidden = mergeLastRiddenFromSavedRides(
      state.workoutLastRidden,
      rides,
      state.workouts
    );
    set({ savedRides: rides, workoutLastRidden: mergedLastRidden });
    persistFromStore();
  },

  deleteSavedRideById: async (rideId: string) => {
    await deleteSavedRide(rideId);
    set((state) => ({
      savedRides: state.savedRides.filter((r) => r.id !== rideId),
      lastCompletedRide:
        state.lastCompletedRide?.id === rideId ? null : state.lastCompletedRide,
    }));
  },

  markRideUploadedToStrava: async (rideId: string, stravaActivityId = null) => {
    const nowMs = Date.now();
    const state = get();
    const targetRide =
      state.savedRides.find((r) => r.id === rideId) ??
      (state.lastCompletedRide?.id === rideId ? state.lastCompletedRide : null);
    if (!targetRide) return;

    const updated: SavedRide = {
      ...targetRide,
      uploadedToStrava: true,
      uploadedAtMs: nowMs,
      stravaActivityId,
    };
    await saveCompletedRide(updated);
    set((cur) => ({
      savedRides: cur.savedRides.map((r) => (r.id === rideId ? updated : r)),
      lastCompletedRide: cur.lastCompletedRide?.id === rideId ? updated : cur.lastCompletedRide,
    }));
  },

  resumeUnfinishedRide: () => {
    const state = get();
    const recovery = state.unfinishedRide;
    if (!recovery) return;
    clearFinishSummaryTimer();
    liveTelemetryBuffer.resetRollingPower();
    rideHistoryBuffer.reset();
    liveTssTracker.reset();

    const { meta, samples } = recovery;
    const isFreeRide = meta.rideMode === 'freeride';
    const matchedWorkout = isFreeRide
      ? FREE_RIDE_SESSION_WORKOUT
      : state.workouts.find((w) => w.id === meta.workoutId) ?? state.activeWorkout;

    const activeGpsRoute = compileActiveRouteFromConfig({
      gpsRoutePreset: state.gpsRoutePreset,
      gpsRouteTargetKm: state.gpsRouteTargetKm,
      customGpsRouteName: state.customGpsRouteName,
      customGpsRoutePoints: state.customGpsRoutePoints,
      customGpsRouteClosed: state.customGpsRouteClosed,
      importedGpxName: state.importedGpxName,
      importedGpxPoints: state.importedGpxPoints,
      importedGpxDistanceKm: state.importedGpxDistanceKm,
      importedGpxClosed: state.importedGpxClosed,
      importedGpxOriginLat: state.importedGpxOriginLat,
      importedGpxOriginLon: state.importedGpxOriginLon,
      rideMode: meta.rideMode,
      workoutDurationSec: isFreeRide ? 0 : matchedWorkout.totalDuration,
    });

    rideRecorder.restoreFromRecovery(recovery, activeGpsRoute);

    workoutEngine.loadWorkout(matchedWorkout, {
      ftp: meta.ftp,
      intensityOffsetPct: state.intensityOffsetPct,
    });
    const snap = workoutEngine.seek(meta.elapsedSec);

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      liveTssTracker.pushPower(s.power);
      rideHistoryBuffer.push(
        Math.round(s.elapsedSec),
        s.power,
        s.heartRate,
        snap?.targetWatts ?? s.power,
        s.cadence
      );
    }

    const freeRideZone = (Math.max(1, Math.min(7, Math.round(meta.freeRideZone || 2))) as ZoneNumber);
    const terrain = isFreeRide ? createFreeRideTerrain() : state.freeRideTerrain;
    const grade = isFreeRide ? sampleFreeRideGrade(terrain, meta.distanceM) : state.freeRideGrade;
    const freeRideTargetWatts = isFreeRide
      ? computeFreeRideTargetWatts(freeRideZone, meta.ftp, meta.freeRideOffsetWatts || 0, grade)
      : state.freeRideTargetWatts;

    set({
      screen: 'ride',
      activeModal: null,
      unfinishedRide: null,
      rideMode: meta.rideMode,
      activeWorkout: isFreeRide ? state.activeWorkout : matchedWorkout,
      activeGpsRoute,
      ftp: meta.ftp,
      sceneryTheme: meta.sceneryTheme,
      visitedSceneries:
        meta.visitedSceneries.length > 0 ? meta.visitedSceneries : [meta.sceneryTheme],
      freeRideZone,
      freeRideOffsetWatts: meta.freeRideOffsetWatts || 0,
      freeRideTerrain: terrain,
      freeRideGrade: grade,
      freeRideTargetWatts,
      runState: 'paused',
      autoPaused: false,
      zeroPedalSec: 0,
      elapsedSec: workoutEngine.getElapsedSec(),
      activeSnapshot: snap,
      historyVersion: rideHistoryBuffer.version,
      lastResumeGapSec: 0,
      totalWorkKj: meta.totalWorkKj,
      calories: calculateCaloriesFromKj(meta.totalWorkKj),
      liveTss: liveTssTracker.getLiveTss(meta.ftp),
      rideStartTimeMs: rideRecorder.getStartTimeMs(),
      rideDistanceM: rideRecorder.getDistanceM(),
      rideAltitudeM: rideRecorder.getAltitudeM(),
      rideAscentM: rideRecorder.getTotalAscentM(),
      rideLapCount: rideRecorder.getLapCount(),
    });

    get().startWorkout();
  },

  saveUnfinishedRide: async () => {
    const state = get();
    const recovery = state.unfinishedRide;
    if (!recovery) return;
    const saved = finalizeRecoveryToSavedRide(recovery);
    await saveCompletedRide(saved);
    await clearActiveRideCheckpoint(recovery.meta.sessionId);
    const cur = get();
    const existing = cur.savedRides.filter((r) => r.id !== saved.id);
    const mergedLastRidden = mergeLastRiddenFromSavedRides(
      cur.workoutLastRidden,
      [saved],
      cur.workouts
    );
    set({
      lastCompletedRide: saved,
      savedRides: [saved, ...existing],
      workoutLastRidden: mergedLastRidden,
      unfinishedRide: null,
      activeModal: 'summary',
    });
    persistFromStore();
  },

  discardUnfinishedRide: async () => {
    const recovery = get().unfinishedRide;
    await clearActiveRideCheckpoint(recovery?.meta.sessionId);
    set({ unfinishedRide: null });
  },
}));

export function getActiveZone(state: AppState): PowerZoneInfo {
  if (state.rideMode === 'freeride') {
    return COGGAN_ZONES[state.freeRideZone];
  }
  return state.activeSnapshot?.zone ?? COGGAN_ZONES[2];
}

export function getEffectiveFtpFromState(state: AppState): number {
  return getEffectiveFtp(state.ftp, state.intensityOffsetPct);
}
