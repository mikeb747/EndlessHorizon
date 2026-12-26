import { ChangeEvent, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudRain,
  Gauge,
  Keyboard,
  Layers,
  Monitor,
  Music2,
  RefreshCw,
  Route,
  Sliders,
  Square,
  Sun,
  Upload,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { MusicZone, ZONE_BPM } from '../audio/musicEngineLogic';
import {
  GPS_ROUTE_CATEGORIES,
  GpsRouteCategory,
  GpsRoutePresetId,
  getGpsRouteCategory,
  getGpsRoutePresetsByCategory,
  getGpsRoutePreviewPoints,
} from '../recording/gpsRoutes';
import { parseGpsTrackXml } from '../recording/gpsTrackParser';
import { traceImageFileToNormalizedPath } from '../recording/lineArtTracer';
import {
  formatActiveWeatherSummary,
  WEATHER_OVERLAY_CONTROLS,
  WeatherOverlayKey,
} from '../world/weatherSystem';
import {
  FrameRateCap,
  QualityLevel,
  SceneryCycleMinutes,
  SceneryTheme,
  useAppStore,
} from '../store/useAppStore';
import { FtpInput } from './FtpInput';
import { GpsRoutePreviewSvg } from './GpsRoutePreviewSvg';
import { PWAInstallButton } from './PWAInstallButton';

const SCENERY_OPTIONS: Array<{ id: SceneryTheme; title: string; subtitle: string }> = [
  {
    id: 'neon-city',
    title: 'Neon City',
    subtitle: 'Striped pink/orange sun, lit skyscrapers, wide sidewalks, purple ground mist',
  },
  {
    id: 'neon-city-night',
    title: 'Neon Skyline',
    subtitle: 'Brighter Neon City boulevard framed by a 360° midnight neon skyline skybox',
  },
  {
    id: 'neon-city-morning',
    title: 'Morning City',
    subtitle: 'Brighter Neon City bathed in soft yellow pre-sunrise light with a 360° dawn skyline skybox',
  },
  {
    id: 'palm-grove',
    title: 'Palm Grove',
    subtitle: 'Giant double cosmic moon, blazing sunset clouds, silhouetted palms & wet neon highway',
  },
  {
    id: 'cloud-horizon',
    title: 'Cloud Horizon',
    subtitle: 'White-cyan sun orb, digital rain streaks, 2D sunset cloud sprites, blue horizon grid',
  },
  {
    id: 'branch-a-countryside',
    title: 'Branch A Countryside',
    subtitle: 'Painted green valley backdrop, dry-stone walls, field gates, rounded trees & sheep',
  },
  {
    id: 'causeway-embankment',
    title: 'Island Causeway',
    subtitle: 'Raised stone sea embankment inspired by Lüttmoorsiel–Nordstrandischmoor, tidal water & timber groynes',
  },
];

const QUALITY_OPTIONS: Array<{ id: QualityLevel; label: string; desc: string }> = [
  { id: 'low', label: 'Low', desc: 'Max FPS · No bloom, streaks, or glossy reflections' },
  { id: 'medium', label: 'Medium', desc: 'Balanced · Bloom + streaks, reduced density' },
  { id: 'high', label: 'High', desc: 'Full Synthwave · Reflections, bloom, aberration & streaks' },
];

const SCENERY_CYCLE_OPTIONS: Array<{ value: SceneryCycleMinutes; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
];

const FRAME_RATE_CAP_OPTIONS: Array<{ value: FrameRateCap; label: string; desc: string }> = [
  { value: 0, label: 'Uncapped', desc: 'Native refresh (Default)' },
  { value: 30, label: '30 FPS', desc: 'Battery & low-power cap' },
  { value: 60, label: '60 FPS', desc: 'Standard smooth cap' },
  { value: 144, label: '144 FPS', desc: 'High-refresh gaming cap' },
];

const GPS_DISTANCE_OPTIONS: Array<{ km: number; label: string }> = [
  { km: 0, label: 'Auto Fit' },
  { km: 5, label: '5 km' },
  { km: 10, label: '10 km' },
  { km: 15, label: '15 km' },
  { km: 20, label: '20 km' },
  { km: 30, label: '30 km' },
];

const MUSIC_TEST_ZONES: Array<{ zone: MusicZone; label: string; desc: string }> = [
  { zone: 1, label: 'Z1', desc: 'Warm detuned pad, sparse soft arp, closed filter & large reverb' },
  { zone: 2, label: 'Z2', desc: 'Adds root-note bass, soft kick & filtered shaker' },
  { zone: 3, label: 'Z3', desc: 'Adds 4-on-floor kick, beats 2/4 claps, off-beat hats & 16th pluck arp' },
  { zone: 4, label: 'Z4', desc: 'Adds driving 8th bass, open hats, lead melody, open filter & sidechain pump' },
  { zone: 5, label: 'Z5', desc: 'Adds 16th bass, snare rolls, bright supersaw lead, high arp & saturation' },
];

const JERSEY_COLOR_PRESETS: Array<{ hex: string; label: string }> = [
  { hex: '#f4500f', label: 'Orange' },
  { hex: '#00b8e6', label: 'Cyan' },
  { hex: '#e62a8a', label: 'Magenta' },
  { hex: '#96d614', label: 'Volt' },
  { hex: '#2563eb', label: 'Cobalt' },
  { hex: '#dc2626', label: 'Crimson' },
  { hex: '#475569', label: 'Slate' },
  { hex: '#cfd2ce', label: 'White' },
];

export function SettingsModal() {
  const activeModal = useAppStore((s) => s.activeModal);
  const setActiveModal = useAppStore((s) => s.setActiveModal);
  const activeTab: 'settings' | 'routes' = activeModal === 'routes' ? 'routes' : 'settings';
  const ftp = useAppStore((s) => s.ftp);
  const setFtp = useAppStore((s) => s.setFtp);
  const sceneryTheme = useAppStore((s) => s.sceneryTheme);
  const setSceneryTheme = useAppStore((s) => s.setSceneryTheme);
  const sceneryCycleMinutes = useAppStore((s) => s.sceneryCycleMinutes);
  const setSceneryCycleMinutes = useAppStore((s) => s.setSceneryCycleMinutes);
  const weatherMode = useAppStore((s) => s.weatherMode);
  const weatherOverlays = useAppStore((s) => s.weatherOverlays);
  const setWeatherMode = useAppStore((s) => s.setWeatherMode);
  const toggleWeatherOverlay = useAppStore((s) => s.toggleWeatherOverlay);
  const setWeatherClear = useAppStore((s) => s.setWeatherClear);
  const gpsRoutePreset = useAppStore((s) => s.gpsRoutePreset);
  const setGpsRoutePreset = useAppStore((s) => s.setGpsRoutePreset);
  const gpsRouteTargetKm = useAppStore((s) => s.gpsRouteTargetKm);
  const setGpsRouteTargetKm = useAppStore((s) => s.setGpsRouteTargetKm);
  const customGpsRouteName = useAppStore((s) => s.customGpsRouteName);
  const customGpsRoutePoints = useAppStore((s) => s.customGpsRoutePoints);
  const setCustomGpsRoute = useAppStore((s) => s.setCustomGpsRoute);
  const importedGpxName = useAppStore((s) => s.importedGpxName);
  const importedGpxPoints = useAppStore((s) => s.importedGpxPoints);
  const importedGpxDistanceKm = useAppStore((s) => s.importedGpxDistanceKm);
  const setImportedGpxRoute = useAppStore((s) => s.setImportedGpxRoute);
  const activeGpsRoute = useAppStore((s) => s.activeGpsRoute);
  const quality = useAppStore((s) => s.quality);
  const qualityOverride = useAppStore((s) => s.qualityOverride);
  const autoDetectedQuality = useAppStore((s) => s.autoDetectedQuality);
  const autoQualityReason = useAppStore((s) => s.autoQualityReason);
  const setQuality = useAppStore((s) => s.setQuality);
  const setQualityAuto = useAppStore((s) => s.setQualityAuto);
  const frameRateCap = useAppStore((s) => s.frameRateCap);
  const setFrameRateCap = useAppStore((s) => s.setFrameRateCap);
  const particlesEnabled = useAppStore((s) => s.particlesEnabled);
  const setParticlesEnabled = useAppStore((s) => s.setParticlesEnabled);
  const neonEmissionScale = useAppStore((s) => s.neonEmissionScale);
  const setNeonEmissionScale = useAppStore((s) => s.setNeonEmissionScale);
  const bloomFactor = useAppStore((s) => s.bloomFactor);
  const setBloomFactor = useAppStore((s) => s.setBloomFactor);
  const jerseyColor = useAppStore((s) => s.jerseyColor);
  const setJerseyColor = useAppStore((s) => s.setJerseyColor);
  const textScale = useAppStore((s) => s.textScale);
  const setTextScale = useAppStore((s) => s.setTextScale);
  const minimalMode = useAppStore((s) => s.minimalMode);
  const setMinimalMode = useAppStore((s) => s.setMinimalMode);
  const showDiagnostics = useAppStore((s) => s.showDiagnostics);
  const setShowDiagnostics = useAppStore((s) => s.setShowDiagnostics);
  const showHoloCards = useAppStore((s) => s.showHoloCards);
  const setShowHoloCards = useAppStore((s) => s.setShowHoloCards);
  const showGraph = useAppStore((s) => s.showGraph);
  const setShowGraph = useAppStore((s) => s.setShowGraph);
  const autoPauseEnabled = useAppStore((s) => s.autoPauseEnabled);
  const setAutoPauseEnabled = useAppStore((s) => s.setAutoPauseEnabled);
  const cadenceMatchingEnabled = useAppStore((s) => s.cadenceMatchingEnabled);
  const setCadenceMatchingEnabled = useAppStore((s) => s.setCadenceMatchingEnabled);
  const trainerDifficultyPct = useAppStore((s) => s.trainerDifficultyPct);
  const setTrainerDifficultyPct = useAppStore((s) => s.setTrainerDifficultyPct);
  const ergSpiralProtectionEnabled = useAppStore((s) => s.ergSpiralProtectionEnabled);
  const setErgSpiralProtectionEnabled = useAppStore((s) => s.setErgSpiralProtectionEnabled);
  const ergSoftRampEnabled = useAppStore((s) => s.ergSoftRampEnabled);
  const setErgSoftRampEnabled = useAppStore((s) => s.setErgSoftRampEnabled);
  const powerMatchEnabled = useAppStore((s) => s.powerMatchEnabled);
  const setPowerMatchEnabled = useAppStore((s) => s.setPowerMatchEnabled);
  const intervalBeepsEnabled = useAppStore((s) => s.intervalBeepsEnabled);
  const setIntervalBeepsEnabled = useAppStore((s) => s.setIntervalBeepsEnabled);
  const audioEnabled = useAppStore((s) => s.audioEnabled);
  const setAudioEnabled = useAppStore((s) => s.setAudioEnabled);
  const audioMuted = useAppStore((s) => s.audioMuted);
  const toggleAudioMute = useAppStore((s) => s.toggleAudioMute);
  const audioMasterVolume = useAppStore((s) => s.audioMasterVolume);
  const setAudioMasterVolume = useAppStore((s) => s.setAudioMasterVolume);
  const audioMenuVolume = useAppStore((s) => s.audioMenuVolume);
  const setAudioMenuVolume = useAppStore((s) => s.setAudioMenuVolume);
  const audioRideVolume = useAppStore((s) => s.audioRideVolume);
  const setAudioRideVolume = useAppStore((s) => s.setAudioRideVolume);
  const musicFollowMode = useAppStore((s) => s.musicFollowMode);
  const setMusicFollowMode = useAppStore((s) => s.setMusicFollowMode);
  const musicTestZone = useAppStore((s) => s.musicTestZone);
  const setMusicTestZone = useAppStore((s) => s.setMusicTestZone);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const gpxFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [activeRouteCategory, setActiveRouteCategory] = useState<GpsRouteCategory>(() =>
    getGpsRouteCategory(gpsRoutePreset)
  );

  const handleLineArtUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadStatus('Tracing line drawing into 1:1 GPS route...');
    try {
      const traced = await traceImageFileToNormalizedPath(file);
      const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'Custom Drawing';
      setCustomGpsRoute(baseName, traced.points, traced.closedLoop);
      setActiveRouteCategory('gps-line-art');
      setUploadStatus(
        `Traced "${baseName}" (${traced.points.length} GPS waypoints, ${Math.round(traced.edgeCoverage * 100)}% stroke coverage)`
      );
    } catch (err) {
      setUploadStatus(null);
      setUploadError(
        err instanceof Error ? err.message : 'Could not trace drawing. Try a crisp dark-on-light line image.'
      );
    }
  };

  const handleGpsTrackUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadStatus('Parsing GPS route track...');
    try {
      const xml = await file.text();
      const parsed = parseGpsTrackXml(xml, file.name);
      setImportedGpxRoute({
        name: parsed.name,
        points: parsed.points,
        elevationsM: parsed.elevationsM,
        distanceKm: parsed.distanceKm,
        closedLoop: parsed.closedLoop,
        originLat: parsed.originLat,
        originLon: parsed.originLon,
      });
      setActiveRouteCategory('real-world');
      const loopLabel = parsed.closedLoop ? 'Closed Loop' : 'Out & Back';
      const elevLabel = parsed.elevationGainM > 0 ? ` · +${parsed.elevationGainM} m climbs` : '';
      setUploadStatus(
        `Imported ${parsed.format.toUpperCase()} "${parsed.name}" (${parsed.distanceKm.toFixed(2)} km · ${loopLabel}${elevLabel} · ${parsed.points.length} waypoints)`
      );
    } catch (err) {
      setUploadStatus(null);
      setUploadError(
        err instanceof Error ? err.message : 'Could not parse route file. Please select a valid .gpx or .tcx file.'
      );
    }
  };

  const handleSelectCategory = (category: GpsRouteCategory) => {
    setActiveRouteCategory(category);
    if (getGpsRouteCategory(gpsRoutePreset) !== category) {
      const firstInCategory = getGpsRoutePresetsByCategory(category)[0];
      if (firstInCategory) {
        setGpsRoutePreset(firstInCategory.id);
      }
    }
  };

  const categoryPresets = getGpsRoutePresetsByCategory(activeRouteCategory);
  const previewPoints = getGpsRoutePreviewPoints(
    gpsRoutePreset,
    customGpsRoutePoints,
    importedGpxPoints
  );
  const activeWeatherSummary = formatActiveWeatherSummary(weatherMode, weatherOverlays);

  const isAudioAudible = audioEnabled && !audioMuted && audioMasterVolume > 0;
  const masterPct = Math.round(audioMasterVolume * 100);
  const menuPct = Math.round(audioMenuVolume * 100);
  const ridePct = Math.round(audioRideVolume * 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      data-testid="settings-modal"
    >
      <div className="neon-frame-hud rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-cyan-500/30 shrink-0 gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {activeTab === 'routes' ? (
              <Route className="w-5 h-5 text-pink-300 shrink-0" />
            ) : (
              <Sliders className="w-5 h-5 text-cyan-300 shrink-0" />
            )}
            <h2 id="settings-modal-title" className="font-display text-lg font-bold text-white uppercase tracking-wider truncate">
              {activeTab === 'routes' ? 'Routes' : 'Settings'}
            </h2>
          </div>

          {/* Modal Tabs: Settings | Routes */}
          <div
            role="tablist"
            aria-label="Settings sections"
            className="flex items-center gap-1 rounded-lg bg-[#070516] border border-cyan-500/30 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'settings'}
              onClick={() => setActiveModal('settings')}
              data-testid="settings-tab-general"
              className={`min-h-[36px] px-3.5 rounded-md font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                activeTab === 'settings'
                  ? 'bg-cyan-500/25 border border-cyan-400 text-white shadow-[0_0_12px_rgba(0,240,255,0.22)]'
                  : 'border border-transparent text-slate-300 hover:text-white hover:bg-cyan-500/10'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              Settings
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'routes'}
              onClick={() => {
                setMusicTestZone(null);
                setActiveModal('routes');
              }}
              data-testid="settings-tab-routes"
              className={`min-h-[36px] px-3.5 rounded-md font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                activeTab === 'routes'
                  ? 'bg-pink-500/25 border border-pink-400 text-white shadow-[0_0_12px_rgba(255,42,157,0.25)]'
                  : 'border border-transparent text-slate-300 hover:text-white hover:bg-pink-500/10'
              }`}
            >
              <Route className="w-3.5 h-3.5" />
              Routes
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setMusicTestZone(null);
              setActiveModal(null);
            }}
            className="w-11 h-11 rounded-md border border-cyan-500/40 text-slate-200 hover:bg-cyan-500/20 flex items-center justify-center shrink-0"
            aria-label="Close settings dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="synth-scroll flex-1 overflow-y-auto p-5 space-y-6">
          {activeTab === 'settings' && (
            <>
          {/* Rider FTP */}
          <section className="space-y-2">
            <label htmlFor="settings-ftp-input" className="font-display text-xs font-bold tracking-[0.16em] text-cyan-300 uppercase flex items-center gap-2">
              <Gauge className="w-4 h-4" />
              Functional Threshold Power (FTP)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFtp(ftp - 5)}
                className="min-h-[48px] min-w-[52px] rounded-md bg-[#110e2d] border border-cyan-500/45 font-display text-sm font-bold text-cyan-200 hover:bg-cyan-500/20"
              >
                −5
              </button>
              <FtpInput
                id="settings-ftp-input"
                value={ftp}
                onChange={setFtp}
                className="min-h-[48px] w-28 rounded-md bg-[#070516] border-2 border-cyan-400/70 text-center font-display text-lg font-bold tabular-nums text-white focus:outline-none focus:border-cyan-300"
                data-testid="settings-ftp-input"
              />
              <button
                type="button"
                onClick={() => setFtp(ftp + 5)}
                className="min-h-[48px] min-w-[52px] rounded-md bg-[#110e2d] border border-cyan-500/45 font-display text-sm font-bold text-cyan-200 hover:bg-cyan-500/20"
              >
                +5
              </button>
              <span className="text-sm text-slate-300 ml-1">
                Watts (persisted locally · updates all step targets immediately)
              </span>
            </div>
          </section>

          {/* Live Smart Trainer Control */}
          <section className="space-y-2.5" data-testid="settings-trainer-control-section">
            <h3 className="font-display text-xs font-bold tracking-[0.16em] text-amber-300 uppercase flex items-center gap-2">
              <Zap className="w-4 h-4" />
              Live Smart Trainer Control
            </h3>

            <div className="rounded-lg bg-[#0a0820] border border-amber-400/35 p-3.5 space-y-3">
              {/* Trainer Difficulty Slider (0-100%) for FTMS Grade Sim (0x11) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-trainer-difficulty" className="font-semibold text-white">
                    Trainer Difficulty (Free Ride Grade Sim · FTMS 0x11)
                  </label>
                  <span
                    className="font-display font-bold tabular-nums text-amber-300"
                    data-testid="readout-trainer-difficulty"
                  >
                    {trainerDifficultyPct}%
                  </span>
                </div>
                <input
                  id="slider-trainer-difficulty"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={trainerDifficultyPct}
                  onChange={(e) => setTrainerDifficultyPct(Number(e.target.value))}
                  aria-label="Trainer difficulty percentage"
                  data-testid="slider-trainer-difficulty"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-amber-400 cursor-pointer"
                />
                <p className="text-[11px] text-slate-400 leading-snug">
                  Scales virtual climb grades sent via native FTMS Simulation Parameters (50% = realistic indoor feel; descents scale at half rate).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-amber-400/20">
                {/* ERG Spiral-of-Death Protection */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#070516] border border-cyan-500/25">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">ERG Spiral Protection</div>
                    <div className="text-[11px] text-slate-400 leading-tight">
                      Eases torque if cadence stalls &lt;45 rpm, ramps back smoothly
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ergSpiralProtectionEnabled}
                    onClick={() => setErgSpiralProtectionEnabled(!ergSpiralProtectionEnabled)}
                    data-testid="toggle-erg-spiral"
                    className={`min-h-[38px] min-w-[60px] px-2.5 rounded-md font-display text-xs font-bold border shrink-0 ${
                      ergSpiralProtectionEnabled
                        ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                        : 'bg-[#0a0820] border-slate-600 text-slate-400'
                    }`}
                  >
                    {ergSpiralProtectionEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Soft Step Power Ramp */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#070516] border border-cyan-500/25">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">Soft Step Power Ramp</div>
                    <div className="text-[11px] text-slate-400 leading-tight">
                      Smooth 2.5s ramp on jumps &ge;35W; instant drop on recovery
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ergSoftRampEnabled}
                    onClick={() => setErgSoftRampEnabled(!ergSoftRampEnabled)}
                    data-testid="toggle-erg-soft-ramp"
                    className={`min-h-[38px] min-w-[60px] px-2.5 rounded-md font-display text-xs font-bold border shrink-0 ${
                      ergSoftRampEnabled
                        ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                        : 'bg-[#0a0820] border-slate-600 text-slate-400'
                    }`}
                  >
                    {ergSoftRampEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* PowerMatch ERG Sync */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#070516] border border-amber-400/25">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">PowerMatch (External PM)</div>
                    <div className="text-[11px] text-slate-400 leading-tight">
                      Closed-loop ERG sync when a BLE power meter is paired
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={powerMatchEnabled}
                    onClick={() => setPowerMatchEnabled(!powerMatchEnabled)}
                    data-testid="toggle-powermatch"
                    className={`min-h-[38px] min-w-[60px] px-2.5 rounded-md font-display text-xs font-bold border shrink-0 ${
                      powerMatchEnabled
                        ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                        : 'bg-[#0a0820] border-slate-600 text-slate-400'
                    }`}
                  >
                    {powerMatchEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* 3-2-1 Interval Countdown Beeps */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#070516] border border-pink-400/25">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">3-2-1 Interval Beeps</div>
                    <div className="text-[11px] text-slate-400 leading-tight">
                      Crisp 3-2-1-GO countdown pips (silenced by the Mute button)
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={intervalBeepsEnabled}
                    onClick={() => setIntervalBeepsEnabled(!intervalBeepsEnabled)}
                    data-testid="toggle-interval-beeps"
                    className={`min-h-[38px] min-w-[60px] px-2.5 rounded-md font-display text-xs font-bold border shrink-0 ${
                      intervalBeepsEnabled
                        ? 'bg-pink-500/25 border-pink-400 text-pink-100'
                        : 'bg-[#0a0820] border-slate-600 text-slate-400'
                    }`}
                  >
                    {intervalBeepsEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Synthwave Ambient Audio */}
          <section className="space-y-3" data-testid="settings-audio-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold tracking-[0.16em] text-cyan-300 uppercase flex items-center gap-2">
                {isAudioAudible ? <Volume2 className="w-4 h-4 text-cyan-300" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
                Synthwave Ambient Audio
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAudioMute}
                  className={`min-h-[40px] px-3 rounded-md font-display text-xs font-bold border flex items-center gap-1.5 transition-colors ${
                    audioMuted || !audioEnabled
                      ? 'bg-[#070516] border-slate-600 text-slate-300 hover:border-cyan-400/50'
                      : 'bg-pink-500/20 border-pink-400/75 text-pink-100 hover:bg-pink-500/30'
                  }`}
                  data-testid="settings-audio-mute"
                >
                  {audioMuted || !audioEnabled ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {audioMuted ? 'Unmute' : 'Mute'}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={audioEnabled}
                  onClick={() => setAudioEnabled(!audioEnabled)}
                  className={`min-h-[40px] min-w-[74px] px-3 rounded-md font-display text-xs font-bold border transition-colors ${
                    audioEnabled
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                      : 'bg-[#070516] border-slate-600 text-slate-400'
                  }`}
                  data-testid="toggle-audio-enabled"
                >
                  {audioEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className={`rounded-lg bg-[#0a0820] border border-cyan-500/30 p-4 space-y-3.5 transition-opacity ${audioEnabled ? 'opacity-100' : 'opacity-55'}`}>
              {/* Master Volume */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-master-volume" className="font-semibold text-white">
                    Master Volume
                  </label>
                  <span className="font-display font-bold tabular-nums text-cyan-300" data-testid="readout-master-volume">
                    {masterPct}%
                  </span>
                </div>
                <input
                  id="slider-master-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={masterPct}
                  disabled={!audioEnabled}
                  onChange={(e) => setAudioMasterVolume(Number(e.target.value) / 100)}
                  aria-label="Master volume"
                  data-testid="slider-master-volume"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-cyan-400 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              {/* Main Menu Volume */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-menu-volume" className="font-semibold text-slate-200">
                    Main Menu Volume
                  </label>
                  <span className="font-display font-bold tabular-nums text-pink-300" data-testid="readout-menu-volume">
                    {menuPct}%
                  </span>
                </div>
                <input
                  id="slider-menu-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={menuPct}
                  disabled={!audioEnabled}
                  onChange={(e) => setAudioMenuVolume(Number(e.target.value) / 100)}
                  aria-label="Main menu volume"
                  data-testid="slider-menu-volume"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-pink-400 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              {/* Ride Volume */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-ride-volume" className="font-semibold text-slate-200">
                    Ride Volume
                  </label>
                  <span className="font-display font-bold tabular-nums text-cyan-300" data-testid="readout-ride-volume">
                    {ridePct}%
                  </span>
                </div>
                <input
                  id="slider-ride-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={ridePct}
                  disabled={!audioEnabled}
                  onChange={(e) => setAudioRideVolume(Number(e.target.value) / 100)}
                  aria-label="Ride volume"
                  data-testid="slider-ride-volume"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-cyan-400 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              {/* Music Follows: Target Power vs Actual Power (3s avg) */}
              <div className="pt-2 border-t border-cyan-500/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Music Follows</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!audioEnabled}
                      onClick={() => setMusicFollowMode('target')}
                      data-testid="music-follow-target"
                      className={`min-h-[36px] px-3 rounded-md font-display text-xs font-bold border transition-colors disabled:cursor-not-allowed ${
                        musicFollowMode === 'target'
                          ? 'bg-cyan-500/25 border-cyan-400 text-white'
                          : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/50'
                      }`}
                    >
                      Target Power
                    </button>
                    <button
                      type="button"
                      disabled={!audioEnabled}
                      onClick={() => setMusicFollowMode('actual')}
                      data-testid="music-follow-actual"
                      className={`min-h-[36px] px-3 rounded-md font-display text-xs font-bold border transition-colors disabled:cursor-not-allowed ${
                        musicFollowMode === 'actual'
                          ? 'bg-pink-500/25 border-pink-400 text-white'
                          : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-pink-400/50'
                      }`}
                    >
                      Actual Power (3s Avg)
                    </button>
                  </div>
                </div>
              </div>

              {/* Adaptive Music Zone Test Panel (Z1..Z5) */}
              <div className="pt-2 border-t border-cyan-500/20 space-y-2" data-testid="music-test-panel">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Music2 className="w-3.5 h-3.5 text-pink-300" />
                    Test Adaptive Music Zones (A Minor · Tone.js)
                  </span>
                  {musicTestZone !== null && (
                    <button
                      type="button"
                      onClick={() => setMusicTestZone(null)}
                      data-testid="music-test-stop"
                      className="min-h-[30px] px-2.5 rounded bg-pink-500/20 border border-pink-400/70 text-pink-100 hover:bg-pink-500/35 font-display text-[11px] font-bold flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Stop Test
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  {MUSIC_TEST_ZONES.map((item) => {
                    const active = musicTestZone === item.zone;
                    return (
                      <button
                        key={item.zone}
                        type="button"
                        disabled={!audioEnabled}
                        onClick={() => setMusicTestZone(active ? null : item.zone)}
                        data-testid={`music-test-z${item.zone}`}
                        className={`min-h-[44px] py-1.5 px-1 rounded-md border font-display text-center transition-colors disabled:cursor-not-allowed ${
                          active
                            ? 'bg-pink-500/30 border-pink-400 text-white shadow-[0_0_12px_rgba(255,42,157,0.35)]'
                            : 'bg-[#070516] border-slate-700 text-slate-200 hover:border-cyan-400/60'
                        }`}
                      >
                        <div className="text-xs font-extrabold">{item.label}</div>
                        <div className="text-[10px] tabular-nums text-cyan-300/90">
                          {ZONE_BPM[item.zone]} BPM
                        </div>
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] text-slate-300/90 leading-snug" data-testid="music-test-description">
                  {musicTestZone !== null
                    ? `Auditioning Z${musicTestZone} (${ZONE_BPM[musicTestZone]} BPM): ${MUSIC_TEST_ZONES[musicTestZone - 1].desc}`
                    : 'Click Z1–Z5 to preview each procedural synthwave layer without riding. Menu music crossfades into adaptive ride music automatically; press M to mute.'}
                </p>
              </div>
            </div>
          </section>

          {/* 3D World Weather Control Panel */}
          <section className="space-y-2.5">
            <div
              className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3.5 space-y-3"
              data-testid="settings-weather-section"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider font-display">
                    <CloudRain className="w-4 h-4 text-cyan-300" />
                    3D World Weather Control Panel
                  </div>
                  <p
                    className="text-[11px] text-cyan-200/85 mt-0.5"
                    data-testid="weather-active-summary"
                  >
                    Active: <strong className="text-white">{activeWeatherSummary}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={weatherMode === 'cycle'}
                  onClick={() =>
                    setWeatherMode(weatherMode === 'cycle' ? 'clear' : 'cycle')
                  }
                  data-testid="weather-mode-cycle"
                  className={`min-h-[34px] px-3 rounded-md font-display text-[11px] font-bold border flex items-center gap-1.5 transition-colors ${
                    weatherMode === 'cycle'
                      ? 'bg-pink-500/25 border-pink-400 text-white shadow-[0_0_12px_rgba(255,42,157,0.28)]'
                      : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/60'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Auto Cycle: {weatherMode === 'cycle' ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {WEATHER_OVERLAY_CONTROLS.map((ctrl) => {
                  const isClearBtn = ctrl.id === 'clear';
                  const isActive = isClearBtn
                    ? weatherMode === 'clear'
                    : weatherMode === 'custom'
                      ? weatherOverlays[ctrl.id as WeatherOverlayKey]
                      : (weatherMode === 'fog' && ctrl.id === 'fog') ||
                        (weatherMode === 'rain' && (ctrl.id === 'rain' || ctrl.id === 'wind')) ||
                        (weatherMode === 'storm' &&
                          (ctrl.id === 'rain' ||
                            ctrl.id === 'wind' ||
                            ctrl.id === 'lightning' ||
                            ctrl.id === 'stormClouds'));

                  const IconComp =
                    ctrl.id === 'clear'
                      ? Sun
                      : ctrl.id === 'fog'
                        ? CloudFog
                        : ctrl.id === 'rain'
                          ? CloudRain
                          : ctrl.id === 'wind'
                            ? Wind
                            : ctrl.id === 'lightning'
                              ? Zap
                              : Cloud;

                  return (
                    <button
                      key={ctrl.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        if (isClearBtn) {
                          setWeatherClear();
                        } else {
                          toggleWeatherOverlay(ctrl.id as WeatherOverlayKey);
                        }
                      }}
                      data-testid={
                        isClearBtn ? 'weather-mode-clear' : `weather-overlay-${ctrl.id}`
                      }
                      className={`min-h-[68px] p-2.5 rounded-lg border-2 text-left transition-colors flex flex-col justify-between gap-1 ${
                        isActive
                          ? isClearBtn
                            ? 'bg-amber-500/20 border-amber-400 text-white shadow-[0_0_12px_rgba(251,191,36,0.25)]'
                            : 'bg-cyan-500/22 border-cyan-400 text-white shadow-[0_0_12px_rgba(0,240,255,0.24)]'
                          : 'bg-[#070516] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 font-display text-xs font-bold">
                          <IconComp className="w-3.5 h-3.5 shrink-0" />
                          {ctrl.label}
                        </span>
                        <span
                          className={`text-[10px] font-display font-bold px-1.5 py-0.5 rounded uppercase ${
                            isActive
                              ? isClearBtn
                                ? 'bg-amber-400/25 text-amber-200'
                                : 'bg-cyan-400/25 text-cyan-200'
                              : 'bg-slate-800/80 text-slate-500'
                          }`}
                        >
                          {isActive ? 'ON' : 'OFF'}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-300/80 leading-tight">
                        {ctrl.subtitle}
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400 leading-snug">
                Layer Fog, Rain, Wind, Lightning, and Storm Clouds individually in real time, tap Clear to reset, or turn on Auto Cycle.
              </p>
            </div>
          </section>
            </>
          )}

          {/* Dedicated Routes Tab: GPS Art Line-Drawing Route, GPX/TCX, In-Game Corners & Scenery World */}
          {activeTab === 'routes' && (
          <>
          <section className="space-y-3" data-testid="settings-gps-route-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold tracking-[0.16em] text-cyan-300 uppercase flex items-center gap-2">
                <Route className="w-4 h-4" />
                GPS Art Route &amp; In-Game Corners
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={gpxFileInputRef}
                  type="file"
                  accept=".gpx,.tcx,application/gpx+xml,application/xml,text/xml"
                  onChange={handleGpsTrackUpload}
                  className="hidden"
                  data-testid="gps-track-file-input"
                />
                <button
                  type="button"
                  onClick={() => gpxFileInputRef.current?.click()}
                  data-testid="btn-upload-gpx-tcx"
                  className="min-h-[38px] px-3 rounded-md bg-pink-500/20 border border-pink-400/75 text-pink-100 hover:bg-pink-500/30 font-display text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import .GPX / .TCX
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.svg,.webp,image/*"
                  onChange={handleLineArtUpload}
                  className="hidden"
                  data-testid="gps-route-file-input"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="btn-upload-line-drawing"
                  className="min-h-[38px] px-3 rounded-md bg-cyan-500/20 border border-cyan-400/75 text-cyan-100 hover:bg-cyan-500/30 font-display text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Line Drawing
                </button>
              </div>
            </div>

            {/* 3 Route Categories: Real World Routes / GPS Line Art / F1 Tracks */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {GPS_ROUTE_CATEGORIES.map((cat) => {
                const isSelectedCategory = activeRouteCategory === cat.id;
                const isActiveRouteInCat = getGpsRouteCategory(gpsRoutePreset) === cat.id;
                const count = getGpsRoutePresetsByCategory(cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleSelectCategory(cat.id)}
                    data-testid={`gps-category-${cat.id}`}
                    className={`min-h-[68px] p-3 rounded-lg border-2 text-left transition-colors ${
                      isSelectedCategory
                        ? 'bg-pink-500/20 border-pink-400 text-white shadow-[0_0_14px_rgba(255,42,157,0.24)]'
                        : 'bg-[#0a0820] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display text-xs font-bold">{cat.name}</span>
                      <span
                        className={`text-[10px] font-display font-bold tabular-nums px-1.5 py-0.5 rounded ${
                          isActiveRouteInCat
                            ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                            : 'bg-[#120e2e] text-slate-400'
                        }`}
                      >
                        {count}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300/80 mt-1 leading-tight">
                      {cat.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Routes inside the selected category */}
            <div
              className={
                activeRouteCategory === 'gps-line-art'
                  ? 'max-h-[264px] overflow-y-auto synth-scroll pr-1 grid grid-cols-2 sm:grid-cols-3 gap-2'
                  : activeRouteCategory === 'f1-tracks'
                    ? 'grid grid-cols-1 sm:grid-cols-3 gap-2'
                    : 'grid grid-cols-1 sm:grid-cols-2 gap-2'
              }
              data-testid={`gps-route-list-${activeRouteCategory}`}
            >
              {categoryPresets.map((preset) => {
                const active = gpsRoutePreset === preset.id;
                const isCustomDrawingEmpty =
                  preset.id === 'custom-drawing' && customGpsRoutePoints.length < 2;
                const isCustomGpxEmpty =
                  preset.id === 'custom-gpx' && importedGpxPoints.length < 2;
                const thumbPoints = getGpsRoutePreviewPoints(
                  preset.id,
                  customGpsRoutePoints,
                  importedGpxPoints
                );
                const displayName =
                  preset.id === 'custom-drawing' && customGpsRouteName
                    ? customGpsRouteName
                    : preset.id === 'custom-gpx' && importedGpxName
                      ? importedGpxName
                      : preset.name;
                const badgeKm =
                  preset.id === 'custom-gpx' && importedGpxPoints.length >= 2 && importedGpxDistanceKm > 0
                    ? importedGpxDistanceKm
                    : preset.defaultLapKm;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (isCustomDrawingEmpty) {
                        fileInputRef.current?.click();
                      } else if (isCustomGpxEmpty) {
                        gpxFileInputRef.current?.click();
                      } else {
                        setGpsRoutePreset(preset.id as GpsRoutePresetId);
                      }
                    }}
                    data-testid={`gps-preset-${preset.id}`}
                    className={`p-2.5 rounded-lg border-2 text-left transition-colors flex flex-col justify-between gap-1.5 ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400 text-white shadow-[0_0_14px_rgba(0,240,255,0.25)]'
                        : 'bg-[#0a0820] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                    }`}
                  >
                    {thumbPoints && (
                      <div className="rounded bg-[#060414]/90 border border-cyan-500/20 px-1 py-0.5">
                        <GpsRoutePreviewSvg
                          points={thumbPoints}
                          height={42}
                          strokeColor={active ? '#00f0ff' : '#7dd3fc'}
                          label={`${displayName} preview`}
                        />
                      </div>
                    )}
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-display text-xs font-bold leading-tight truncate">
                          {displayName}
                        </span>
                        {badgeKm ? (
                          <span className="text-[10px] font-display tabular-nums text-cyan-300 shrink-0">
                            {badgeKm.toFixed(2)} km
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[10px] text-slate-300/80 mt-0.5 leading-tight line-clamp-2">
                        {preset.id === 'custom-gpx' && importedGpxPoints.length >= 2
                          ? 'Imported real-world GPS track · authentic distance, corners & .FIT coordinates'
                          : preset.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Distance scale + Live 1:1 GPS Plot Preview */}
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/30 p-3.5 space-y-3">
              {activeRouteCategory === 'gps-line-art' ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Drawing Scale Distance
                    {activeGpsRoute ? (
                      <span className="text-cyan-300 font-display ml-1.5 tabular-nums">
                        ({(activeGpsRoute.totalLengthM / 1000).toFixed(1)} km)
                      </span>
                    ) : null}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {GPS_DISTANCE_OPTIONS.map((opt) => (
                      <button
                        key={opt.km}
                        type="button"
                        onClick={() => setGpsRouteTargetKm(opt.km)}
                        data-testid={`gps-dist-${opt.km}`}
                        className={`min-h-[34px] px-2.5 rounded font-display text-[11px] font-bold border transition-colors ${
                          gpsRouteTargetKm === opt.km
                            ? 'bg-cyan-500/25 border-cyan-400 text-white'
                            : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : activeRouteCategory === 'f1-tracks' && activeGpsRoute ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">
                    {activeGpsRoute.name}
                  </span>
                  <span className="font-display text-[11px] font-bold text-cyan-300 tabular-nums">
                    {(activeGpsRoute.totalLengthM / 1000).toFixed(2)} km Official Lap · Repeating Circuit · 30° Banked Hairpins
                  </span>
                </div>
              ) : activeRouteCategory === 'real-world' && activeGpsRoute ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid="settings-gpx-summary">
                  <span className="font-semibold text-white">
                    {activeGpsRoute.name}
                  </span>
                  <span className="font-display text-[11px] font-bold text-pink-300 tabular-nums">
                    {(activeGpsRoute.totalLengthM / 1000).toFixed(2)} km ·{' '}
                    {activeGpsRoute.closedLoop ? 'Closed Loop' : 'Out & Back'}
                    {activeGpsRoute.hasElevation
                      ? ` · +${activeGpsRoute.elevationGainM} m · ${activeGpsRoute.summits.length} Summit ${
                          activeGpsRoute.summits.length === 1 ? 'Arch' : 'Arches'
                        }`
                      : ' · Authentic GPS Coordinates'}
                  </span>
                </div>
              ) : null}

              {previewPoints ? (
                <div
                  className="rounded-md border border-cyan-500/25 bg-[#060414] p-2"
                  data-testid="settings-gps-preview"
                >
                  <GpsRoutePreviewSvg
                    points={previewPoints}
                    height={144}
                    label="1:1 GPS Art route preview"
                  />
                </div>
              ) : (
                <div className="rounded-md border border-cyan-500/20 bg-[#060414] px-3 py-3 text-xs text-slate-400 text-center">
                  Classic Ura-shima coastal GPS loop active (~4.4 km repeating laps with gentle road sweep).
                </div>
              )}

              {uploadStatus && (
                <p className="text-xs text-emerald-300 font-medium">{uploadStatus}</p>
              )}
              {uploadError && (
                <p className="text-xs text-pink-300 font-medium">{uploadError}</p>
              )}
              <p className="text-[11px] text-slate-400 leading-snug">
                {activeGpsRoute?.closedLoop
                  ? 'Circuit / Loop route: repeats lap-by-lap continuously without clearing your recorded GPS track.'
                  : activeGpsRoute
                    ? 'Line route: reaching the end reverses smoothly back over the exact same path without clearing your recorded GPS track.'
                    : 'Recorded .FIT GPS coordinates match the route or drawing 1:1 on Strava. In-game 3D corners trace tight Fairmont-style hairpins with up to 30° road banking.'}
              </p>
            </div>
          </section>

          {/* 3D Scenery World Selection & Auto-Cycle */}
          <section className="space-y-2.5 pt-2 border-t border-cyan-500/25" data-testid="routes-scenery-section">
            <h3 className="font-display text-xs font-bold tracking-[0.16em] text-pink-300 uppercase flex items-center gap-2">
              <Layers className="w-4 h-4" />
              3D Scenery World
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SCENERY_OPTIONS.map((opt) => {
                const active = sceneryTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSceneryTheme(opt.id)}
                    className={`min-h-[92px] p-3.5 rounded-lg border-2 text-left transition-colors ${
                      active
                        ? 'bg-pink-500/20 border-pink-400 text-white shadow-[0_0_16px_rgba(255,42,157,0.28)]'
                        : 'bg-[#0a0820] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                    }`}
                    data-testid={`theme-btn-${opt.id}`}
                  >
                    <div className="font-display text-sm font-bold">{opt.title}</div>
                    <p className="text-xs text-slate-300/85 mt-1 leading-snug">{opt.subtitle}</p>
                  </button>
                );
              })}
            </div>
            {/* Seamless Mid-Ride Scenery Auto-Cycle */}
            <div className="rounded-lg bg-[#0a0820] border border-pink-500/30 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-white">
                  <RefreshCw className="w-3.5 h-3.5 text-pink-300" />
                  Auto-Switch Scenery Mid-Ride
                </div>
                <div className="flex items-center gap-1.5">
                  {SCENERY_CYCLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSceneryCycleMinutes(opt.value)}
                      data-testid={`scenery-cycle-${opt.value}`}
                      className={`min-h-[36px] px-2.5 rounded-md font-display text-xs font-bold border transition-colors ${
                        sceneryCycleMinutes === opt.value
                          ? 'bg-pink-500/25 border-pink-400 text-white'
                          : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                Seamlessly transitions to the next 3D world through a horizon mist veil without dropping frames.
              </p>
            </div>
          </section>
          </>
          )}

          {activeTab === 'settings' && (
            <>
          {/* Graphics Quality, Frame Rate Limit & Particle Effects */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold tracking-[0.16em] text-cyan-300 uppercase flex items-center gap-2">
                <Monitor className="w-4 h-4" />
                Graphics Quality
              </h3>
              <span className="text-[11px] text-slate-400">
                {qualityOverride === null
                  ? `Auto (${autoDetectedQuality.toUpperCase()}) · ${autoQualityReason}`
                  : `Manual override · Adaptive governor active`}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={setQualityAuto}
                className={`min-h-[68px] p-3 rounded-lg border text-left transition-colors ${
                  qualityOverride === null
                    ? 'bg-emerald-500/20 border-emerald-400 text-white'
                    : 'bg-[#0a0820] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                }`}
                data-testid="quality-btn-auto"
              >
                <div className="font-display text-sm font-bold">
                  Auto ({autoDetectedQuality[0].toUpperCase() + autoDetectedQuality.slice(1)})
                </div>
                <div className="text-[11px] text-slate-300/80 mt-0.5 leading-tight">
                  Hardware + benchmark detected, degrades automatically if slow
                </div>
              </button>
              {QUALITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setQuality(opt.id)}
                  className={`min-h-[68px] p-3 rounded-lg border text-left transition-colors ${
                    qualityOverride === opt.id
                      ? 'bg-cyan-500/20 border-cyan-400 text-white'
                      : 'bg-[#0a0820] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                  }`}
                  data-testid={`quality-btn-${opt.id}`}
                >
                  <div className="font-display text-sm font-bold">{opt.label}</div>
                  <div className="text-[11px] text-slate-300/80 mt-0.5 leading-tight">{opt.desc}</div>
                </button>
              ))}
            </div>

            {/* Frame Rate Cap selector (Uncapped by default, optional 30 / 60 / 144 FPS cap) */}
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/25 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-white">Frame Rate Cap</div>
                  <div className="text-xs text-slate-400">
                    Uncapped by default for native display refresh, or lock to 30, 60, or 144 FPS
                  </div>
                </div>
                <span className="text-[11px] font-display font-bold text-cyan-300 uppercase">
                  {frameRateCap === 0 ? 'Uncapped' : `${frameRateCap} FPS`}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FRAME_RATE_CAP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFrameRateCap(opt.value)}
                    data-testid={`fps-cap-btn-${opt.value === 0 ? 'uncapped' : opt.value}`}
                    className={`min-h-[48px] px-3 py-2 rounded-md border text-left transition-colors ${
                      frameRateCap === opt.value
                        ? 'bg-cyan-500/25 border-cyan-400 text-white'
                        : 'bg-[#070516] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                    }`}
                  >
                    <div className="font-display text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] text-slate-400 leading-tight mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Neon World Emission Intensity & Bloom Factor sliders */}
            <div
              className="rounded-lg bg-[#0a0820] border border-cyan-500/30 p-3.5 space-y-3.5"
              data-testid="settings-neon-bloom-section"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-white">Neon Glow &amp; Bloom</div>
                  <div className="text-xs text-slate-400">
                    Tune world neon emission intensity and post-processing bloom strength
                  </div>
                </div>
                {(Math.abs(neonEmissionScale - 1) > 0.001 || Math.abs(bloomFactor - 1) > 0.001) && (
                  <button
                    type="button"
                    onClick={() => {
                      setNeonEmissionScale(1.0);
                      setBloomFactor(1.0);
                    }}
                    className="min-h-[30px] px-2.5 rounded-md border border-cyan-400/55 bg-[#070516] text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/20"
                  >
                    Reset 100%
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-neon-emission" className="font-semibold text-white">
                    Neon Emission Intensity
                  </label>
                  <span
                    className="font-bold tabular-nums text-cyan-300"
                    data-testid="readout-neon-emission"
                  >
                    {Math.round(neonEmissionScale * 100)}%
                  </span>
                </div>
                <input
                  id="slider-neon-emission"
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={Math.round(neonEmissionScale * 100)}
                  onChange={(e) => setNeonEmissionScale(Number(e.target.value) / 100)}
                  aria-label="Neon world emission intensity"
                  data-testid="slider-neon-emission"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-cyan-400 cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="slider-bloom-factor" className="font-semibold text-slate-200">
                    Bloom Factor
                  </label>
                  <span
                    className="font-bold tabular-nums text-pink-300"
                    data-testid="readout-bloom-factor"
                  >
                    {Math.round(bloomFactor * 100)}%
                  </span>
                </div>
                <input
                  id="slider-bloom-factor"
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={Math.round(bloomFactor * 100)}
                  onChange={(e) => setBloomFactor(Number(e.target.value) / 100)}
                  aria-label="Bloom factor"
                  data-testid="slider-bloom-factor"
                  className="w-full h-2.5 rounded-lg bg-[#161238] accent-pink-400 cursor-pointer"
                />
              </div>
            </div>

            {/* Speed Lines & Particle Effects toggle directly below Graphics options */}
            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-cyan-500/25">
              <div>
                <div className="text-sm font-bold text-white">Speed Lines &amp; Particle Effects (Zone 3+)</div>
                <div className="text-xs text-slate-400">
                  Neon speed streaks and particles rushing toward the rider from Zone 3 and above
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={particlesEnabled}
                onClick={() => setParticlesEnabled(!particlesEnabled)}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  particlesEnabled
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-particles"
              >
                {particlesEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Ride & Display Toggles */}
          <section className="space-y-2">
            <div className="rounded-lg bg-[#0a0820] border border-cyan-400/45 p-3.5 space-y-2.5" data-testid="settings-text-size">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-white">Display Text Size</div>
                  <div className="text-xs text-slate-300">
                    Larger, cleaner text across Session Stats, Workout Steps, and the Top Bar
                  </div>
                </div>
                <div className="flex items-center gap-1.5" role="group" aria-label="Display text size">
                  <button
                    type="button"
                    aria-pressed={textScale === 'standard'}
                    onClick={() => setTextScale('standard')}
                    data-testid="text-scale-standard"
                    className={`min-h-[44px] min-w-[92px] px-3 rounded-md text-xs font-bold border transition-colors ${
                      textScale === 'standard'
                        ? 'bg-cyan-500/25 border-cyan-300 text-white'
                        : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/60'
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    aria-pressed={textScale === 'large'}
                    onClick={() => setTextScale('large')}
                    data-testid="text-scale-large"
                    className={`min-h-[44px] min-w-[92px] px-3 rounded-md text-xs font-bold border transition-colors ${
                      textScale === 'large'
                        ? 'bg-pink-500/25 border-pink-300 text-white'
                        : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-pink-400/60'
                    }`}
                  >
                    Large
                  </button>
                </div>
              </div>
              <p className="text-xs text-cyan-200/90">
                {textScale === 'large'
                  ? 'Large mode active — boosted for TVs and sitting further back from your screen.'
                  : 'Standard mode active — upgraded larger default tuned for crisp desktop viewing.'}
              </p>
            </div>

            {/* Cyclist Jersey Color picker */}
            <div
              className="rounded-lg bg-[#0a0820] border border-cyan-500/30 p-3.5 space-y-2.5"
              data-testid="settings-jersey-color"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-white">Jersey Color</div>
                  <div className="text-xs text-slate-400">
                    Customize the rider jersey, sleeves, helmet stripe, and sock cuff accents
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="jersey-color-picker"
                    className="flex items-center gap-2 px-2.5 min-h-[36px] rounded-md bg-[#070516] border border-slate-600 hover:border-cyan-400/60 cursor-pointer text-xs font-bold text-slate-200 tabular-nums uppercase"
                  >
                    <input
                      id="jersey-color-picker"
                      type="color"
                      value={jerseyColor}
                      onChange={(e) => setJerseyColor(e.target.value)}
                      aria-label="Custom jersey color"
                      data-testid="input-jersey-color"
                      className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer p-0"
                    />
                    {jerseyColor}
                  </label>
                  {jerseyColor !== '#f4500f' && (
                    <button
                      type="button"
                      onClick={() => setJerseyColor('#f4500f')}
                      className="min-h-[36px] px-2.5 rounded-md border border-slate-600 bg-[#070516] text-xs font-bold text-slate-200 hover:border-cyan-400/60"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Jersey color presets">
                {JERSEY_COLOR_PRESETS.map((preset) => {
                  const active = jerseyColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      onClick={() => setJerseyColor(preset.hex)}
                      aria-pressed={active}
                      aria-label={`${preset.label} jersey`}
                      data-testid={`jersey-swatch-${preset.label.toLowerCase()}`}
                      className={`min-h-[36px] px-2.5 rounded-md border text-xs font-bold flex items-center gap-2 transition-colors ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-300 text-white'
                          : 'bg-[#070516] border-slate-700 text-slate-300 hover:border-cyan-400/50'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/30 shrink-0"
                        style={{ backgroundColor: preset.hex }}
                      />
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-emerald-400/35">
              <div>
                <div className="text-sm font-bold text-white">Cadence Matching (3D Cyclist RPM)</div>
                <div className="text-xs text-slate-400">
                  Matches the 3D cyclist crank and leg speed 1:1 to your connected Bluetooth cadence sensor
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={cadenceMatchingEnabled}
                onClick={() => setCadenceMatchingEnabled(!cadenceMatchingEnabled)}
                className={`min-h-[48px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  cadenceMatchingEnabled
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-cadence-matching"
              >
                {cadenceMatchingEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-pink-500/35">
              <div>
                <div className="text-sm font-bold text-white">Auto-Pause When Pedalling Stops (5s)</div>
                <div className="text-xs text-slate-400">
                  Automatically pauses after 5 seconds at 0 W and 0 rpm, and resumes when you pedal again
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoPauseEnabled}
                onClick={() => setAutoPauseEnabled(!autoPauseEnabled)}
                className={`min-h-[48px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  autoPauseEnabled
                    ? 'bg-pink-500/25 border-pink-400 text-pink-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-auto-pause"
              >
                {autoPauseEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-cyan-500/25">
              <div>
                <div className="text-sm font-bold text-white">In-World Holographic Data Cards</div>
                <div className="text-xs text-slate-400">
                  Floating CADENCE, SPEED, % FTP, and TARGET cards beside the cyclist
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showHoloCards}
                onClick={() => setShowHoloCards(!showHoloCards)}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  showHoloCards
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-holo-cards"
              >
                {showHoloCards ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-cyan-500/25">
              <div>
                <div className="text-sm font-bold text-white">HUD-Only Minimal Mode (Phones)</div>
                <div className="text-xs text-slate-400">
                  Unmounts the 3D WebGL world for maximum battery life while keeping ERG, graph, and FIT recording
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={minimalMode}
                onClick={() => setMinimalMode(!minimalMode)}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  minimalMode
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-minimal-mode"
              >
                {minimalMode ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-cyan-500/25">
              <div>
                <div className="text-sm font-bold text-white">Performance Diagnostics Overlay</div>
                <div className="text-xs text-slate-400">
                  Shows live FPS, frame time, long-task count, max sample gap, and step-to-ERG write latency
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showDiagnostics}
                onClick={() => setShowDiagnostics(!showDiagnostics)}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  showDiagnostics
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
                data-testid="toggle-diagnostics"
              >
                {showDiagnostics ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#0a0820] border border-cyan-500/25">
              <div>
                <div className="text-sm font-bold text-white">Power &amp; Heart Rate History Graph</div>
                <div className="text-xs text-slate-400">
                  Show scrolling dual-axis telemetry graph below the 3D world
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showGraph}
                onClick={() => setShowGraph(!showGraph)}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-md font-display text-xs font-bold border ${
                  showGraph
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#070516] border-slate-600 text-slate-400'
                }`}
              >
                {showGraph ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Installable Offline App (PWA) */}
          <section className="rounded-lg bg-[#09071a] border border-cyan-500/30 p-3.5 space-y-2.5" data-testid="settings-pwa-section">
            <div className="flex items-center justify-between gap-2">
              <div className="font-display text-xs font-bold tracking-[0.14em] text-cyan-300 uppercase">
                Offline App (PWA)
              </div>
              <span className="text-[11px] text-slate-400">
                Cached for offline rides &amp; local FIT export
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Install Endless Horizon Cycling as a standalone app on desktop, Android, or iOS so
              workouts, Bluetooth ERG control, and local .FIT recording keep working without an
              internet connection.
            </p>
            <PWAInstallButton />
          </section>

          {/* Keyboard Shortcuts Reference */}
          <section className="rounded-lg bg-[#09071a] border border-slate-700/80 p-3.5">
            <div className="font-display text-xs font-bold tracking-[0.14em] text-slate-300 uppercase flex items-center gap-1.5 mb-2">
              <Keyboard className="w-4 h-4 text-cyan-300" />
              Ride Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-xs text-slate-300">
              <div><strong className="text-cyan-300">Space</strong> · Start / Pause</div>
              <div><strong className="text-cyan-300">↑ / ↓</strong> · ±1% / ±5W / ±5% RES</div>
              <div><strong className="text-cyan-300">Shift + ↑/↓</strong> · ±5% / ±20W / ±10%</div>
              <div><strong className="text-cyan-300">→ / ←</strong> · Skip / Prev Step</div>
              <div><strong className="text-cyan-300">E</strong> · ERG↔RES / Grade Sim</div>
              <div><strong className="text-cyan-300">X</strong> · Extend Step (+1m / +5m)</div>
              <div><strong className="text-cyan-300">1–7</strong> · Free Ride Zones</div>
              <div><strong className="text-cyan-300">B</strong> · Toggle 3-2-1 Beeps</div>
              <div><strong className="text-cyan-300">G</strong> · Toggle Graph</div>
              <div><strong className="text-cyan-300">H</strong> · Toggle Holo Cards</div>
              <div><strong className="text-cyan-300">M</strong> · Mute / Unmute Music</div>
              <div><strong className="text-cyan-300">F</strong> · Fullscreen</div>
            </div>
          </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
