/**
 * Pure deterministic in-game weather cycle & environmental parameters engine.
 *
 * Drives smooth transitions across Clear -> Fog -> Rain -> Storm (or locked user preset):
 * - Fog density & horizon mist tint
 * - Wind-slanted rain streaks & wet asphalt reflection boost
 * - Island Causeway wind gusts, rolling wave amplitude & whitecap foam
 * - Storm cloud deck darkening in UnifiedSynthwaveSky & overhead storm clouds
 * - Periodic procedural lightning flashes & bolt strike seeds during Storm phase
 *
 * Zero React or Three.js dependencies so it can be unit-tested deterministically and
 * stepped inside useFrame with zero per-frame heap allocations.
 */

export type WeatherPhase = 'clear' | 'fog' | 'rain' | 'storm';
export type WeatherMode = 'cycle' | WeatherPhase | 'custom';
export type WeatherOverlayKey = 'fog' | 'rain' | 'wind' | 'lightning' | 'stormClouds';

export interface WeatherOverlays {
  fog: boolean;
  rain: boolean;
  wind: boolean;
  lightning: boolean;
  stormClouds: boolean;
}

export const DEFAULT_WEATHER_OVERLAYS: WeatherOverlays = {
  fog: false,
  rain: false,
  wind: false,
  lightning: false,
  stormClouds: false,
};

export interface WeatherOverlayControlMeta {
  id: 'clear' | WeatherOverlayKey;
  label: string;
  subtitle: string;
}

export const WEATHER_OVERLAY_CONTROLS: readonly WeatherOverlayControlMeta[] = [
  {
    id: 'clear',
    label: 'Clear',
    subtitle: 'Disable all weather overlays for crisp skies',
  },
  {
    id: 'fog',
    label: 'Fog',
    subtitle: 'Atmospheric coastal horizon mist veil',
  },
  {
    id: 'rain',
    label: 'Rain',
    subtitle: 'Falling neon rain streaks & wet mirror road',
  },
  {
    id: 'wind',
    label: 'Wind',
    subtitle: 'Crosswind streaks, swaying palms & ocean swells',
  },
  {
    id: 'lightning',
    label: 'Lightning',
    subtitle: 'Jagged 3D sky bolts & horizon sheet flashes',
  },
  {
    id: 'stormClouds',
    label: 'Storm Clouds',
    subtitle: 'Brooding dark overhead storm cloud canopy',
  },
];

export interface WeatherOptionMeta {
  id: WeatherMode;
  label: string;
  subtitle: string;
}

export const WEATHER_MODE_OPTIONS: readonly WeatherOptionMeta[] = [
  {
    id: 'cycle',
    label: 'Auto Cycle',
    subtitle: 'Smoothly cycles Clear → Fog → Rain → Storm with wind, waves & lightning',
  },
  {
    id: 'clear',
    label: 'Clear',
    subtitle: 'Crisp neon skyline with gentle twilight breeze & calm tides',
  },
  {
    id: 'fog',
    label: 'Coastal Fog',
    subtitle: 'Thick atmospheric horizon mist rolling across the road',
  },
  {
    id: 'rain',
    label: 'Neon Rain',
    subtitle: 'Wind-swept downpour, wet-asphalt reflections & choppy waves',
  },
  {
    id: 'storm',
    label: 'Thunderstorm',
    subtitle: 'Dark storm clouds, gale gusts, crashing causeway waves & lightning',
  },
];

export interface WeatherSnapshot {
  phase: WeatherPhase;
  label: string;
  /** 0..1 atmospheric fog intensity */
  fogFactor: number;
  /** 0..1 precipitation rate */
  rainIntensity: number;
  /** 0..1 lateral wind gust strength */
  windStrength: number;
  /** -1..+1 horizontal wind direction vector */
  windDirX: number;
  /** 0.12..1.0 rolling wave height scalar (used heavily on Island Causeway) */
  waveAmplitude: number;
  /** 0..1 storm/overcast cloud deck opacity */
  cloudCover: number;
  /** 0..1 sky & key light darkening during heavy overcast/storm */
  stormDarkness: number;
  /** 0..1 instantaneous lightning flash luminance */
  lightningFlash: number;
  /** Monotonic counter incremented on each fresh lightning bolt strike */
  lightningBoltSeed: number;
  /** 0..0.7 extra wet-asphalt specular/Fresnel boost */
  wetnessBoost: number;
}

export interface WeatherRuntimeState {
  elapsedSec: number;
  lightningFlash: number;
  nextLightningAtSec: number;
  doubleFlashPendingAtSec: number;
  lightningBoltSeed: number;
  current: WeatherSnapshot;
}

interface PhaseTargets {
  label: string;
  phase: WeatherPhase;
  fogFactor: number;
  rainIntensity: number;
  windStrength: number;
  waveAmplitude: number;
  cloudCover: number;
  stormDarkness: number;
  wetnessBoost: number;
  lightningEnabled: boolean;
}

const PHASE_TARGETS: Record<WeatherPhase, PhaseTargets> = {
  clear: {
    label: 'Clear',
    phase: 'clear',
    fogFactor: 0.0,
    rainIntensity: 0.0,
    windStrength: 0.12,
    waveAmplitude: 0.14,
    cloudCover: 0.0,
    stormDarkness: 0.0,
    wetnessBoost: 0.0,
    lightningEnabled: false,
  },
  fog: {
    label: 'Fog',
    phase: 'fog',
    fogFactor: 0.92,
    rainIntensity: 0.08,
    windStrength: 0.24,
    waveAmplitude: 0.28,
    cloudCover: 0.42,
    stormDarkness: 0.24,
    wetnessBoost: 0.16,
    lightningEnabled: false,
  },
  rain: {
    label: 'Rain',
    phase: 'rain',
    fogFactor: 0.48,
    rainIntensity: 0.74,
    windStrength: 0.62,
    waveAmplitude: 0.64,
    cloudCover: 0.72,
    stormDarkness: 0.45,
    wetnessBoost: 0.48,
    lightningEnabled: false,
  },
  storm: {
    label: 'Storm',
    phase: 'storm',
    fogFactor: 0.66,
    rainIntensity: 1.0,
    windStrength: 1.0,
    waveAmplitude: 1.0,
    cloudCover: 1.0,
    stormDarkness: 0.74,
    wetnessBoost: 0.65,
    lightningEnabled: true,
  },
};

// Reusable scratch target for zero-allocation custom overlay stepping in useFrame
const _customTargets: PhaseTargets = {
  label: 'Clear',
  phase: 'clear',
  fogFactor: 0,
  rainIntensity: 0,
  windStrength: 0.12,
  waveAmplitude: 0.14,
  cloudCover: 0,
  stormDarkness: 0,
  wetnessBoost: 0,
  lightningEnabled: false,
};

export function hasAnyWeatherOverlay(overlays: WeatherOverlays): boolean {
  return (
    overlays.fog ||
    overlays.rain ||
    overlays.wind ||
    overlays.lightning ||
    overlays.stormClouds
  );
}

export function formatActiveWeatherSummary(
  mode: WeatherMode,
  overlays: WeatherOverlays
): string {
  if (mode === 'cycle') return 'Auto Cycle (Clear → Fog → Rain → Storm)';
  if (mode === 'custom') {
    const active: string[] = [];
    if (overlays.fog) active.push('Fog');
    if (overlays.rain) active.push('Rain');
    if (overlays.wind) active.push('Wind');
    if (overlays.lightning) active.push('Lightning');
    if (overlays.stormClouds) active.push('Storm Clouds');
    return active.length > 0 ? active.join(' + ') : 'Clear';
  }
  const found = WEATHER_MODE_OPTIONS.find((o) => o.id === mode);
  return found ? found.label : 'Clear';
}

/**
 * Fill a target PhaseTargets struct from layered user WeatherOverlays (zero allocations).
 */
export function computeOverlayWeatherTargets(
  overlays: WeatherOverlays,
  out: PhaseTargets = _customTargets
): PhaseTargets {
  if (!hasAnyWeatherOverlay(overlays)) {
    out.label = 'Clear';
    out.phase = 'clear';
    out.fogFactor = 0;
    out.rainIntensity = 0;
    out.windStrength = 0.12;
    out.waveAmplitude = 0.14;
    out.cloudCover = 0;
    out.stormDarkness = 0;
    out.wetnessBoost = 0;
    out.lightningEnabled = false;
    return out;
  }

  let fogFactor = 0;
  let rainIntensity = 0;
  let windStrength = 0.14;
  let waveAmplitude = 0.16;
  let cloudCover = 0;
  let stormDarkness = 0;
  let wetnessBoost = 0;

  if (overlays.fog) {
    fogFactor = Math.max(fogFactor, 1.0);
    stormDarkness += 0.16;
    wetnessBoost = Math.max(wetnessBoost, 0.16);
  }
  if (overlays.rain) {
    rainIntensity = 0.88;
    wetnessBoost = Math.max(wetnessBoost, 0.62);
    fogFactor = Math.max(fogFactor, 0.3);
    windStrength = Math.max(windStrength, 0.36);
    waveAmplitude = Math.max(waveAmplitude, 0.42);
    stormDarkness += 0.22;
  }
  if (overlays.wind) {
    windStrength = 1.0;
    waveAmplitude = 0.98;
  }
  if (overlays.stormClouds) {
    cloudCover = 0.98;
    stormDarkness += 0.48;
  }
  if (overlays.lightning) {
    stormDarkness = Math.max(stormDarkness, 0.22);
  }

  out.fogFactor = Math.min(1, fogFactor);
  out.rainIntensity = Math.min(1, rainIntensity);
  out.windStrength = Math.min(1, windStrength);
  out.waveAmplitude = Math.min(1, waveAmplitude);
  out.cloudCover = Math.min(1, cloudCover);
  out.stormDarkness = Math.min(0.82, stormDarkness);
  out.wetnessBoost = Math.min(0.7, wetnessBoost);
  out.lightningEnabled = overlays.lightning;

  if (overlays.lightning || overlays.stormClouds) {
    out.phase = 'storm';
    out.label = 'Storm';
  } else if (overlays.rain) {
    out.phase = 'rain';
    out.label = 'Rain';
  } else if (overlays.fog) {
    out.phase = 'fog';
    out.label = 'Fog';
  } else {
    out.phase = 'clear';
    out.label = 'Wind';
  }
  return out;
}

/** Full auto-cycle schedule (205 seconds total: Clear -> Fog -> Rain -> Storm -> Clear) */
export const WEATHER_CYCLE_SCHEDULE: ReadonlyArray<{ phase: WeatherPhase; durationSec: number }> = [
  { phase: 'clear', durationSec: 55 },
  { phase: 'fog', durationSec: 45 },
  { phase: 'rain', durationSec: 50 },
  { phase: 'storm', durationSec: 55 },
];

export const WEATHER_CYCLE_TOTAL_SEC = WEATHER_CYCLE_SCHEDULE.reduce(
  (sum, seg) => sum + seg.durationSec,
  0
);

export function createWeatherRuntimeState(): WeatherRuntimeState {
  return {
    elapsedSec: 0,
    lightningFlash: 0,
    nextLightningAtSec: 3.2,
    doubleFlashPendingAtSec: -1,
    lightningBoltSeed: 1,
    current: {
      phase: 'clear',
      label: 'Clear',
      fogFactor: 0,
      rainIntensity: 0,
      windStrength: 0.12,
      windDirX: 0.35,
      waveAmplitude: 0.14,
      cloudCover: 0,
      stormDarkness: 0,
      lightningFlash: 0,
      lightningBoltSeed: 1,
      wetnessBoost: 0,
    },
  };
}

/**
 * Snap runtime weather immediately to a locked manual WeatherMode or custom overlays.
 */
export function snapWeatherToMode(
  state: WeatherRuntimeState,
  mode: WeatherMode,
  overlays: WeatherOverlays = DEFAULT_WEATHER_OVERLAYS
): void {
  if (mode === 'cycle') return;
  const tgt =
    mode === 'custom' ? computeOverlayWeatherTargets(overlays) : PHASE_TARGETS[mode];
  const cur = state.current;
  cur.phase = tgt.phase;
  cur.label = tgt.label;
  cur.fogFactor = tgt.fogFactor;
  cur.rainIntensity = tgt.rainIntensity;
  cur.windStrength = tgt.windStrength;
  cur.waveAmplitude = tgt.waveAmplitude;
  cur.cloudCover = tgt.cloudCover;
  cur.stormDarkness = tgt.stormDarkness;
  cur.wetnessBoost = tgt.wetnessBoost;
  if (tgt.lightningEnabled) {
    state.nextLightningAtSec = state.elapsedSec + 0.6;
  }
}

/**
 * Determine which WeatherPhase is active at `elapsedSec` in `'cycle'` mode.
 */
export function resolveWeatherPhaseAtTime(mode: WeatherMode, elapsedSec: number): WeatherPhase {
  if (mode === 'custom') return 'clear';
  if (mode !== 'cycle') return mode;
  const wrapped = ((elapsedSec % WEATHER_CYCLE_TOTAL_SEC) + WEATHER_CYCLE_TOTAL_SEC) % WEATHER_CYCLE_TOTAL_SEC;
  let acc = 0;
  for (let i = 0; i < WEATHER_CYCLE_SCHEDULE.length; i++) {
    acc += WEATHER_CYCLE_SCHEDULE[i].durationSec;
    if (wrapped < acc) {
      return WEATHER_CYCLE_SCHEDULE[i].phase;
    }
  }
  return 'clear';
}

function deterministicIntervalSec(seed: number): number {
  const h = Math.sin(seed * 91.73 + 13.37) * 43758.5453;
  const f = h - Math.floor(h);
  return 3.4 + f * 4.4; // 3.4s .. 7.8s between lightning bolts during active Lightning/Storm
}

/**
 * Step the weather simulation forward by `dtSec` in-place (ZERO heap allocations).
 * Smoothly cross-fades all environmental parameters and triggers deterministic lightning
 * strikes during Storm mode or when the Lightning overlay is toggled on.
 */
export function stepWeatherRuntime(
  state: WeatherRuntimeState,
  mode: WeatherMode,
  dtSec: number,
  overlays: WeatherOverlays = DEFAULT_WEATHER_OVERLAYS
): WeatherSnapshot {
  const dt = Math.max(0, Math.min(0.25, dtSec));
  state.elapsedSec += dt;

  const tgt =
    mode === 'custom'
      ? computeOverlayWeatherTargets(overlays)
      : PHASE_TARGETS[resolveWeatherPhaseAtTime(mode, state.elapsedSec)];
  const cur = state.current;

  // Smooth exponential cross-fade (~3.5s in cycle mode, ~0.75s when user toggles manual overlays)
  const rate = mode === 'cycle' ? 0.38 : 2.2;
  const blend = 1 - Math.exp(-rate * dt);

  cur.phase = tgt.phase;
  cur.label = tgt.label;
  cur.fogFactor += (tgt.fogFactor - cur.fogFactor) * blend;
  cur.rainIntensity += (tgt.rainIntensity - cur.rainIntensity) * blend;
  cur.windStrength += (tgt.windStrength - cur.windStrength) * blend;
  cur.waveAmplitude += (tgt.waveAmplitude - cur.waveAmplitude) * blend;
  cur.cloudCover += (tgt.cloudCover - cur.cloudCover) * blend;
  cur.stormDarkness += (tgt.stormDarkness - cur.stormDarkness) * blend;
  cur.wetnessBoost += (tgt.wetnessBoost - cur.wetnessBoost) * blend;

  // Shifting lateral coastal wind gusts
  const gustWave =
    Math.sin(state.elapsedSec * 0.27) * 0.65 + Math.sin(state.elapsedSec * 0.83 + 1.4) * 0.35;
  cur.windDirX = Math.max(-1, Math.min(1, gustWave));

  // Lightning flash decay & strike scheduling
  state.lightningFlash = Math.max(0, state.lightningFlash * Math.exp(-7.5 * dt) - 0.02 * dt);

  const lightningActive =
    mode === 'custom'
      ? tgt.lightningEnabled
      : cur.cloudCover > 0.78 && cur.rainIntensity > 0.72;

  if (lightningActive) {
    if (
      state.doubleFlashPendingAtSec > 0 &&
      state.elapsedSec >= state.doubleFlashPendingAtSec
    ) {
      state.lightningFlash = 0.82;
      state.doubleFlashPendingAtSec = -1;
    } else if (state.elapsedSec >= state.nextLightningAtSec) {
      state.lightningBoltSeed += 1;
      state.lightningFlash = 1.0;
      const interval = deterministicIntervalSec(state.lightningBoltSeed);
      state.nextLightningAtSec = state.elapsedSec + interval;
      // Occasional natural double-flicker 180ms after primary strike
      state.doubleFlashPendingAtSec =
        state.lightningBoltSeed % 2 === 0 ? state.elapsedSec + 0.18 : -1;
    }
  } else {
    state.doubleFlashPendingAtSec = -1;
    // Keep next strike ready shortly after lightning/storm is toggled on
    const readyLead = mode === 'custom' ? 0.55 : 2.2;
    if (state.nextLightningAtSec < state.elapsedSec + 0.4 || state.nextLightningAtSec > state.elapsedSec + 3.0) {
      state.nextLightningAtSec = state.elapsedSec + readyLead;
    }
  }

  cur.lightningFlash = state.lightningFlash;
  cur.lightningBoltSeed = state.lightningBoltSeed;
  return cur;
}

export interface DistanceFogRange {
  near: number;
  far: number;
}

/**
 * Compute linear distance fog (near, far) in meters so:
 * - Close range (0..~22m) stays crystal clear (0% fog around cyclist & near road)
 * - Mid range builds natural atmospheric depth
 * - Far range becomes dramatically denser when Fog / Rain / Storm or scenery crossfade is active
 */
export function computeDistanceFogRange(
  baseNear: number,
  baseFar: number,
  fogFactor: number,
  rainIntensity: number,
  stormDarkness: number,
  transitionVeil = 0
): DistanceFogRange {
  const f = Math.max(0, Math.min(1, fogFactor));
  const r = Math.max(0, Math.min(1, rainIntensity));
  const s = Math.max(0, Math.min(1, stormDarkness));
  const v = Math.max(0, Math.min(1, transitionVeil));

  // Keep near distance clear close to the rider (~22m in dense fog, ~28m in clear weather),
  // tightening only during mid-ride scenery crossfade veil
  const weatherNear = baseNear - f * 5.0 - r * 2.5 - s * 2.0;
  const near = Math.max(6, weatherNear * (1 - v) + 8 * v);

  // Pull far plane sharply inward when Fog is active so mid-range builds smoothly
  // and distant objects dissolve into thick opaque fog (~82m)
  const fogFarTarget = 82;
  const weatherFarFromFog = baseFar + (fogFarTarget - baseFar) * f;
  const weatherFar = Math.max(68, weatherFarFromFog - r * 32 - s * 24);
  const far = Math.max(near + 28, weatherFar * (1 - v) + 46 * v);

  return { near, far };
}
