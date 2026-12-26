import { useMemo } from 'react';
import { Bluetooth, BookOpen, Calendar, Download, Folder, History, Mountain, Play, RotateCcw, Route, Settings, Trash2, Volume2, VolumeX, Zap } from 'lucide-react';
import { formatLastRiddenLabel } from '../core/workoutLibrary';
import { formatClock } from '../core/zones';
import { getGpsRoutePreviewPoints } from '../recording/gpsRoutes';
import type { NormalizedPoint } from '../recording/lineArtTracer';
import { useAppStore } from '../store/useAppStore';
import { getBrowserCompatibility } from '../utils/browserCheck';
import { NeonWorldCanvas } from '../world/NeonWorldCanvas';
import { FtpInput } from './FtpInput';
import { GpsRoutePreviewSvg } from './GpsRoutePreviewSvg';
import { MiniProfileChart } from './MiniProfileChart';

const DEFAULT_LOOP_PREVIEW_POINTS: NormalizedPoint[] = Array.from({ length: 49 }, (_, i) => {
  const t = (i / 48) * Math.PI * 2;
  return {
    x: 0.5 + 0.42 * Math.cos(t) + 0.05 * Math.sin(2 * t),
    y: 0.5 + 0.3 * Math.sin(t) - 0.04 * Math.cos(3 * t),
  };
});

export function MainMenu() {
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const workoutLastRidden = useAppStore((s) => s.workoutLastRidden);
  const ftp = useAppStore((s) => s.ftp);
  const gpsRoutePreset = useAppStore((s) => s.gpsRoutePreset);
  const customGpsRoutePoints = useAppStore((s) => s.customGpsRoutePoints);
  const importedGpxPoints = useAppStore((s) => s.importedGpxPoints);
  const activeGpsRoute = useAppStore((s) => s.activeGpsRoute);
  const trainerStatus = useAppStore((s) => s.trainerStatus);
  const hrStatus = useAppStore((s) => s.hrStatus);
  const savedRidesCount = useAppStore((s) => s.savedRides.length);
  const unfinishedRide = useAppStore((s) => s.unfinishedRide);
  const audioEnabled = useAppStore((s) => s.audioEnabled);
  const audioMuted = useAppStore((s) => s.audioMuted);
  const audioMasterVolume = useAppStore((s) => s.audioMasterVolume);
  const audioMenuVolume = useAppStore((s) => s.audioMenuVolume);

  const setScreen = useAppStore((s) => s.setScreen);
  const setActiveModal = useAppStore((s) => s.setActiveModal);
  const setFtp = useAppStore((s) => s.setFtp);
  const startFreeRide = useAppStore((s) => s.startFreeRide);
  const toggleAudioMute = useAppStore((s) => s.toggleAudioMute);
  const resumeUnfinishedRide = useAppStore((s) => s.resumeUnfinishedRide);
  const saveUnfinishedRide = useAppStore((s) => s.saveUnfinishedRide);
  const discardUnfinishedRide = useAppStore((s) => s.discardUnfinishedRide);

  const isMenuAudioAudible =
    audioEnabled && !audioMuted && audioMasterVolume > 0 && audioMenuVolume > 0;

  const compat = useMemo(() => getBrowserCompatibility(), []);
  const routePreviewPoints = useMemo(
    () =>
      getGpsRoutePreviewPoints(gpsRoutePreset, customGpsRoutePoints, importedGpxPoints) ??
      DEFAULT_LOOP_PREVIEW_POINTS,
    [gpsRoutePreset, customGpsRoutePoints, importedGpxPoints]
  );
  const routeLabel = activeGpsRoute ? activeGpsRoute.name : 'Ura-shima Loop';

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-[#060412] flex flex-col"
      data-testid="main-menu"
    >
      {/* Live 3D Synthwave Backdrop */}
      <div className="absolute inset-0 pointer-events-none">
        <NeonWorldCanvas demoMode />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(6,4,18,0.84) 0%, rgba(6,4,18,0.48) 42%, rgba(6,4,18,0.92) 100%)',
          }}
        />
      </div>

      {/* Top Brand Header (25% transparent) */}
      <header className="relative z-10 flex items-center h-[40px] px-5 sm:px-8 py-[2px] border-b border-cyan-500/25 bg-[#070516]/75 shrink-0">
        <span className="font-display text-lg sm:text-xl leading-none font-extrabold tracking-widest text-white text-glow-cyan uppercase whitespace-nowrap shrink-0">
          ENDLESS CYCLING
        </span>
      </header>

      {/* Pinned Unfinished Ride Banner directly below header */}
      {unfinishedRide && (
        <div
          className="relative z-10 shrink-0 border-b border-amber-400/55 bg-[#1a1026]/92 px-5 sm:px-8 py-2 shadow-[0_4px_20px_rgba(251,191,36,0.16)]"
          data-testid="unfinished-ride-banner"
        >
          <div className="w-full max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-display font-bold uppercase tracking-[0.16em] text-amber-300">
                Unfinished Ride Recovered
              </div>
              <div className="text-sm sm:text-base font-bold text-white truncate mt-0.5">
                {unfinishedRide.meta.activityName || unfinishedRide.meta.workoutName}
              </div>
              <div className="text-xs text-slate-300 tabular-nums mt-0.5">
                {formatClock(Math.round(unfinishedRide.meta.elapsedSec))} elapsed ·{' '}
                {(unfinishedRide.meta.distanceM / 1000).toFixed(2)} km
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={resumeUnfinishedRide}
                className="min-h-[34px] px-2 py-1 rounded-lg bg-gradient-to-r from-amber-400 to-pink-500 text-slate-950 font-display text-xs font-extrabold uppercase tracking-wider flex items-center gap-1 hover:brightness-110 transition-all whitespace-nowrap"
                data-testid="resume-unfinished-ride"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Resume
              </button>
              <button
                type="button"
                onClick={() => void saveUnfinishedRide()}
                className="min-h-[34px] px-2 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/70 text-cyan-100 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1 hover:bg-cyan-500/30 transition-colors whitespace-nowrap"
                data-testid="save-unfinished-ride"
              >
                <Download className="w-3.5 h-3.5" />
                Save
              </button>
              <button
                type="button"
                onClick={() => void discardUnfinishedRide()}
                className="min-h-[34px] px-1.5 py-1 rounded-lg bg-[#0e0a22] border border-slate-600 text-slate-300 hover:text-rose-200 hover:border-rose-400/60 text-xs font-bold uppercase tracking-wider flex items-center gap-1 transition-colors whitespace-nowrap"
                data-testid="discard-unfinished-ride"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="relative z-10 flex-1 min-h-0 overflow-y-auto synth-scroll flex flex-col justify-center px-5 sm:px-8 py-4">
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Left Hero Column */}
          <div className="lg:col-span-7 order-1 flex flex-col justify-center space-y-4">
            <div>
              <h1
                className="font-display font-extrabold tracking-tight text-white text-glow-cyan leading-tight"
                style={{ fontSize: 'clamp(2rem, 4.2vw, 3.35rem)', textWrap: 'balance' }}
              >
                Indoor ERG Cycling Trainer
              </h1>
            </div>

            {/* Browser & Web Bluetooth Guidance */}
            {!compat.isChromiumDesktopOrAndroid && (
              <div className="rounded-lg border border-amber-400/60 bg-amber-950/50 px-4 py-3 text-sm text-amber-100">
                You are running {compat.browserLabel}. Endless Horizon Cycling is designed for{' '}
                <strong>Google Chrome or Microsoft Edge</strong> on Windows and Chrome on Android.
                Simulation mode works everywhere, while Web Bluetooth hardware control requires
                Chrome or Edge over HTTPS or localhost.
              </div>
            )}
          </div>

          {/* All Main Menu Actions in 1 Wrapping Row */}
          <div className="lg:col-span-12 order-2 lg:order-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setScreen('ride')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-pink-500 text-slate-950 font-display text-sm font-extrabold tracking-wider uppercase flex items-center gap-1.5 shadow-[0_0_24px_rgba(0,240,255,0.4)] hover:brightness-110 transition-all whitespace-nowrap"
              data-testid="menu-start-ride"
            >
              <Play className="w-5 h-5 fill-current" />
              Ride Workout
            </button>

            <button
              type="button"
              onClick={() => startFreeRide(2, false)}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#120b2e]/95 border-2 border-pink-400/75 font-display text-xs sm:text-sm font-bold tracking-wider uppercase text-pink-100 hover:bg-pink-500/25 flex items-center gap-1 transition-colors whitespace-nowrap"
              data-testid="menu-start-freeride"
            >
              <Mountain className="w-4 h-4 text-pink-300" />
              Free Ride
            </button>

            <button
              type="button"
              onClick={() => setScreen('library')}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg neon-frame-cyan font-display text-xs sm:text-sm font-bold tracking-wider text-cyan-100 hover:bg-cyan-500/20 flex items-center gap-1 transition-colors whitespace-nowrap"
              data-testid="menu-open-library"
            >
              <BookOpen className="w-4 h-4" />
              Workouts
            </button>

            <button
              type="button"
              onClick={() => setActiveModal('routes')}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg neon-frame-cyan font-display text-xs sm:text-sm font-bold tracking-wider text-cyan-100 hover:bg-cyan-500/20 flex items-center gap-1 transition-colors whitespace-nowrap"
              data-testid="menu-open-routes"
            >
              <Route className="w-4 h-4" />
              Routes
            </button>

            <button
              type="button"
              onClick={() => setActiveModal('rides')}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg neon-frame-cyan font-display text-xs sm:text-sm font-bold tracking-wider text-cyan-100 hover:bg-cyan-500/20 flex items-center gap-1 transition-colors whitespace-nowrap"
              data-testid="menu-open-saved-rides"
            >
              <History className="w-4 h-4" />
              <span>History</span>
              {savedRidesCount > 0 && (
                <span className="px-1 py-0.5 rounded bg-cyan-500/25 border border-cyan-400/60 font-display text-[11px] font-bold text-cyan-200 tabular-nums">
                  {savedRidesCount}
                </span>
              )}
            </button>

            <div className="min-h-[38px] px-1.5 py-1 rounded-lg bg-[#0d0a24]/90 border border-cyan-500/45 flex items-center gap-1 shrink-0">
              <label
                htmlFor="menu-ftp-input"
                className="text-[11px] font-display font-bold tracking-wider text-cyan-300 uppercase flex items-center gap-0.5 pl-0.5 whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5 text-cyan-300" />
                FTP
              </label>
              <div className="flex items-center gap-0">
                <button
                  type="button"
                  onClick={() => setFtp(ftp - 5)}
                  className="w-7 h-7 rounded-l rounded-r-none bg-[#120e30] border border-cyan-500/45 text-cyan-200 font-display font-bold hover:bg-cyan-500/20 flex items-center justify-center"
                  aria-label="Decrease FTP by 5 watts"
                >
                  −
                </button>
                <FtpInput
                  id="menu-ftp-input"
                  value={ftp}
                  onChange={setFtp}
                  data-testid="menu-ftp-input"
                  className="w-12 h-7 rounded-none bg-[#070516] border-y border-x-0 border-cyan-400/60 text-center font-display text-xs sm:text-sm font-bold tabular-nums text-white focus:outline-none focus:border-cyan-300"
                />
                <button
                  type="button"
                  onClick={() => setFtp(ftp + 5)}
                  className="w-7 h-7 rounded-r rounded-l-none bg-[#120e30] border border-cyan-500/45 text-cyan-200 font-display font-bold hover:bg-cyan-500/20 flex items-center justify-center"
                  aria-label="Increase FTP by 5 watts"
                >
                  +
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveModal('devices')}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0d0a24]/90 border border-pink-500/55 font-display text-xs sm:text-sm font-bold tracking-wider text-pink-200 hover:bg-pink-500/20 flex items-center gap-1 transition-colors whitespace-nowrap"
              data-testid="menu-open-devices"
            >
              <Bluetooth className="w-4 h-4" />
              Devices
            </button>

            <div className="flex items-center gap-0 shrink-0">
              <button
                type="button"
                onClick={toggleAudioMute}
                className={`min-h-[38px] w-[38px] p-1.5 rounded-l-lg rounded-r-none border flex items-center justify-center transition-colors shrink-0 ${
                  isMenuAudioAudible
                    ? 'bg-cyan-500/15 border-cyan-400/65 text-cyan-100 hover:bg-cyan-500/25'
                    : 'bg-[#110e2d] border-slate-700 text-slate-300 hover:border-cyan-500/45'
                }`}
                aria-label={isMenuAudioAudible ? 'Mute synthwave audio' : 'Unmute synthwave audio'}
                title={isMenuAudioAudible ? 'Mute synthwave audio' : !audioEnabled ? 'Audio OFF' : 'Unmute synthwave audio'}
                data-testid="menu-audio-toggle"
              >
                {isMenuAudioAudible ? (
                  <Volume2 className="w-5 h-5 text-cyan-300" />
                ) : (
                  <VolumeX className="w-5 h-5 text-slate-400" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveModal('settings')}
                className="min-h-[38px] w-[38px] p-1.5 rounded-r-lg rounded-l-none -ml-px bg-[#110e2d] border border-cyan-500/45 text-slate-200 hover:bg-cyan-500/15 hover:text-white flex items-center justify-center transition-colors shrink-0"
                aria-label="Open settings"
                title="Settings & Audio"
                data-testid="menu-open-settings"
              >
                <Settings className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Right Column: Selected Workout & Quick Setup Card (25% transparent) */}
          <div className="lg:col-span-5 order-3 lg:order-2 neon-frame-hud-75 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span className="font-display tracking-[0.15em] text-cyan-300 uppercase">
                  Ready Workout
                </span>
                <span>
                  {formatClock(activeWorkout.totalDuration)} · {activeWorkout.estimatedTss} TSS
                </span>
              </div>

              <h2 className="font-display text-lg font-bold text-white mt-1.5 leading-snug">
                {activeWorkout.name}
              </h2>
              <p className="text-sm text-slate-400 mt-0.5">
                by {activeWorkout.author}
                {activeWorkout.tags.length > 0 ? ` · ${activeWorkout.tags.join(' · ')}` : ''}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                {activeWorkout.folderPath && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 font-display font-bold">
                    <Folder className="w-3 h-3" />
                    {activeWorkout.folderPath}
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 font-semibold tabular-nums ${
                    workoutLastRidden[activeWorkout.id] ? 'text-emerald-300' : 'text-slate-400'
                  }`}
                  data-testid="menu-workout-last-ridden"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  {formatLastRiddenLabel(workoutLastRidden[activeWorkout.id])}
                </span>
              </div>

              <div className="mt-3">
                <MiniProfileChart workout={activeWorkout} ftp={ftp} height={86} />
              </div>
            </div>

            {/* Route Preview Image + Change */}
            <div className="border-t border-cyan-500/25 pt-2.5">
              <button
                type="button"
                onClick={() => setActiveModal('routes')}
                data-testid="menu-gps-route-summary"
                title={`Change route (${routeLabel})`}
                aria-label={`Change route: ${routeLabel}`}
                className="w-full px-2 py-1.5 rounded-md bg-[#0b0920]/75 border border-cyan-500/35 hover:border-cyan-400/70 flex items-center justify-between gap-2 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <GpsRoutePreviewSvg
                    points={routePreviewPoints}
                    height={56}
                    padding={6}
                    label={`${routeLabel} route preview`}
                  />
                </div>
                <span className="text-xs font-display font-bold text-pink-300 shrink-0 px-1">
                  Change
                </span>
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Pinned Bottom Device Status Bar (25% transparent) */}
      <footer className="relative z-10 shrink-0 border-t border-cyan-500/25 bg-[#070516]/75 px-5 sm:px-8 py-2">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-4 text-xs text-slate-300">
          <span>
            Trainer:{' '}
            <strong className={trainerStatus.status === 'connected' ? 'text-emerald-300' : 'text-amber-300'}>
              {trainerStatus.status === 'connected' ? 'Simulated ERG Ready' : 'Disconnected'}
            </strong>
          </span>
          <span>
            HRM:{' '}
            <strong className={hrStatus.status === 'connected' ? 'text-emerald-300' : 'text-amber-300'}>
              {hrStatus.status === 'connected' ? 'Connected' : 'Disconnected'}
            </strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
