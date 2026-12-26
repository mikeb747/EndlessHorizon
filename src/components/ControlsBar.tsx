import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bluetooth,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Minus,
  Pause,
  Play,
  Plus,
  Settings,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { clampFreeRideCenterWatts, FREE_RIDE_WATT_STEP } from '../core/freeRide';
import { COGGAN_ZONES } from '../core/zones';
import { getEffectiveFtpFromState, useAppStore } from '../store/useAppStore';

const HOLD_DELAY_MS = 350;
const HOLD_REPEAT_MS = 120;
const END_CONFIRM_TIMEOUT_MS = 3500;

function useHoldRepeat(onStep: (shiftKey: boolean) => void) {
  const delayRef = useRef<number | null>(null);
  const repeatRef = useRef<number | null>(null);
  const didRepeatRef = useRef(false);
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;

  const stop = () => {
    if (delayRef.current !== null) {
      window.clearTimeout(delayRef.current);
      delayRef.current = null;
    }
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  };

  useEffect(() => stop, []);

  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      stop();
      didRepeatRef.current = false;
      const shift = e.shiftKey;
      delayRef.current = window.setTimeout(() => {
        didRepeatRef.current = true;
        onStepRef.current(shift);
        repeatRef.current = window.setInterval(() => {
          onStepRef.current(shift);
        }, HOLD_REPEAT_MS);
      }, HOLD_DELAY_MS);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      stop();
      if (didRepeatRef.current) {
        didRepeatRef.current = false;
        return;
      }
      onStepRef.current(e.shiftKey);
    },
  };
}

export function ControlsBar() {
  const runState = useAppStore((s) => s.runState);
  const elapsedSec = useAppStore((s) => s.elapsedSec);
  const rideMode = useAppStore((s) => s.rideMode);
  const ftp = useAppStore((s) => s.ftp);
  const freeRideZone = useAppStore((s) => s.freeRideZone);
  const freeRideOffsetWatts = useAppStore((s) => s.freeRideOffsetWatts);
  const intensityOffsetPct = useAppStore((s) => s.intensityOffsetPct);
  const trainerControlMode = useAppStore((s) => s.trainerControlMode);
  const resistanceLevelPct = useAppStore((s) => s.resistanceLevelPct);
  const effectiveFtp = useAppStore(getEffectiveFtpFromState);
  const showGraph = useAppStore((s) => s.showGraph);
  const trainerStatus = useAppStore((s) => s.trainerStatus);
  const audioEnabled = useAppStore((s) => s.audioEnabled);
  const audioMuted = useAppStore((s) => s.audioMuted);
  const audioMasterVolume = useAppStore((s) => s.audioMasterVolume);
  const audioRideVolume = useAppStore((s) => s.audioRideVolume);

  const togglePlayPause = useAppStore((s) => s.togglePlayPause);
  const previousStep = useAppStore((s) => s.previousStep);
  const skipStep = useAppStore((s) => s.skipStep);
  const endWorkout = useAppStore((s) => s.endWorkout);
  const adjustIntensity = useAppStore((s) => s.adjustIntensity);
  const resetIntensityOffset = useAppStore((s) => s.resetIntensityOffset);
  const toggleTrainerControlMode = useAppStore((s) => s.toggleTrainerControlMode);
  const adjustResistanceLevel = useAppStore((s) => s.adjustResistanceLevel);
  const setResistanceLevel = useAppStore((s) => s.setResistanceLevel);
  const adjustFreeRideWatts = useAppStore((s) => s.adjustFreeRideWatts);
  const resetFreeRideOffset = useAppStore((s) => s.resetFreeRideOffset);
  const toggleGraph = useAppStore((s) => s.toggleGraph);
  const toggleAudioMute = useAppStore((s) => s.toggleAudioMute);
  const controlsBarMinimized = useAppStore((s) => s.controlsBarMinimized);
  const toggleControlsBarMinimized = useAppStore((s) => s.toggleControlsBarMinimized);
  const setActiveModal = useAppStore((s) => s.setActiveModal);
  const setScreen = useAppStore((s) => s.setScreen);

  const [confirmEndArmed, setConfirmEndArmed] = useState(false);
  const confirmEndTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmEndTimerRef.current !== null) {
        window.clearTimeout(confirmEndTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (runState === 'idle' && elapsedSec === 0) {
      setConfirmEndArmed(false);
    }
  }, [runState, elapsedSec]);

  const handleEndClick = () => {
    const needsGuard = elapsedSec > 0 || runState !== 'idle';
    if (!needsGuard || confirmEndArmed) {
      if (confirmEndTimerRef.current !== null) {
        window.clearTimeout(confirmEndTimerRef.current);
        confirmEndTimerRef.current = null;
      }
      setConfirmEndArmed(false);
      endWorkout();
      return;
    }
    setConfirmEndArmed(true);
    if (confirmEndTimerRef.current !== null) {
      window.clearTimeout(confirmEndTimerRef.current);
    }
    confirmEndTimerRef.current = window.setTimeout(() => {
      confirmEndTimerRef.current = null;
      setConfirmEndArmed(false);
    }, END_CONFIRM_TIMEOUT_MS);
  };

  const holdFreeRideDown = useHoldRepeat((shift) =>
    adjustFreeRideWatts(shift ? -20 : -FREE_RIDE_WATT_STEP)
  );
  const holdFreeRideUp = useHoldRepeat((shift) =>
    adjustFreeRideWatts(shift ? 20 : FREE_RIDE_WATT_STEP)
  );
  const holdIntensityDown = useHoldRepeat((shift) => adjustIntensity(shift ? -5 : -1));
  const holdIntensityUp = useHoldRepeat((shift) => adjustIntensity(shift ? 5 : 1));
  const holdResistanceDown = useHoldRepeat((shift) => adjustResistanceLevel(shift ? -10 : -5));
  const holdResistanceUp = useHoldRepeat((shift) => adjustResistanceLevel(shift ? 10 : 5));

  const isAudioAudible =
    audioEnabled && !audioMuted && audioMasterVolume > 0 && audioRideVolume > 0;

  const isFreeRide = rideMode === 'freeride';
  const isResistanceMode = !isFreeRide && trainerControlMode === 'resistance';
  const freeRideRange = clampFreeRideCenterWatts(freeRideZone, ftp, freeRideOffsetWatts);
  const freeRideZoneInfo = COGGAN_ZONES[freeRideZone];

  const offsetText = `${intensityOffsetPct >= 0 ? '+' : ''}${intensityOffsetPct}%`;

  if (controlsBarMinimized) {
    return (
      <footer
        className="controls-bar-container neon-frame-cyan rounded-lg px-1 py-0.5 shrink-0 flex items-center justify-center"
        aria-label="Workout Controls (Minimized)"
      >
        <button
          type="button"
          onClick={toggleControlsBarMinimized}
          className="w-full py-0.5 px-2 rounded flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-200 hover:bg-cyan-500/15 hover:text-white transition-colors"
          aria-label="Show controls bar"
          title="Show controls"
          data-testid="btn-restore-controls"
        >
          <ChevronUp className="w-4 h-4 shrink-0" />
          <span>Controls</span>
        </button>
      </footer>
    );
  }

  return (
    <footer
      className="controls-bar-container neon-frame-cyan rounded-lg px-1 py-1 shrink-0 flex flex-nowrap items-center justify-between gap-1 overflow-x-auto synth-scroll"
      aria-label="Workout Controls"
    >
      {/* Left: Transport Controls */}
      <div className="cb-group flex items-center gap-[3px] shrink-0">
        <button
          type="button"
          onClick={togglePlayPause}
          className={`cb-btn min-h-[48px] min-w-[48px] px-3 rounded-md text-xs sm:text-sm font-extrabold tracking-wider uppercase flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
            runState === 'running'
              ? 'bg-amber-500/20 border-2 border-amber-400 text-amber-100 hover:bg-amber-500/30'
              : 'bg-cyan-500/20 border-2 border-cyan-400 text-cyan-100 hover:bg-cyan-500/35'
          }`}
          aria-label={runState === 'running' ? 'Pause workout' : runState === 'paused' ? 'Resume workout' : 'Start workout'}
          title={runState === 'running' ? 'Pause (Space)' : runState === 'paused' ? 'Resume (Space)' : 'Start (Space)'}
          data-testid="btn-play-pause"
        >
          {runState === 'running' ? (
            <>
              <Pause className="w-4 h-4 shrink-0" />
              <span className="cb-transport-label">Pause</span>
            </>
          ) : (
            <>
              <Play className="w-4 h-4 shrink-0" />
              <span className="cb-transport-label">
                {runState === 'paused' ? 'Resume' : 'Start'}
              </span>
            </>
          )}
        </button>

        {!isFreeRide && (
          <>
            <button
              type="button"
              onClick={previousStep}
              className="cb-btn min-h-[48px] min-w-[44px] px-2 rounded-md bg-[#110e2d] border border-cyan-500/45 text-cyan-200 hover:bg-cyan-500/20 flex items-center justify-center transition-colors shrink-0"
              aria-label="Previous step"
              title="Previous step (Left Arrow)"
              data-testid="btn-prev-step"
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={skipStep}
              className="cb-btn min-h-[48px] min-w-[44px] px-2 rounded-md bg-[#110e2d] border border-cyan-500/45 text-cyan-200 hover:bg-cyan-500/20 flex items-center justify-center transition-colors shrink-0"
              aria-label="Skip step"
              title="Skip step (Right Arrow)"
              data-testid="btn-skip-step"
            >
              <SkipForward className="w-5 h-5" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={handleEndClick}
          className={`cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md border flex items-center justify-center gap-1.5 text-xs font-extrabold uppercase tracking-wider transition-colors whitespace-nowrap shrink-0 ${
            confirmEndArmed
              ? 'bg-rose-500 border-rose-200 text-white shadow-[0_0_16px_rgba(244,63,94,0.65)] animate-pulse'
              : 'bg-rose-500/15 border-rose-400/65 text-rose-100 hover:bg-rose-500/25'
          }`}
          aria-label={confirmEndArmed ? 'Confirm end workout' : 'End workout'}
          title={confirmEndArmed ? 'Tap again to confirm ending ride' : 'End workout (tap twice while active)'}
          data-testid="btn-end-workout"
          data-confirm-armed={confirmEndArmed ? 'true' : 'false'}
        >
          <Square className="w-4 h-4 shrink-0" />
          <span className="cb-transport-label">{confirmEndArmed ? 'Confirm?' : 'End'}</span>
        </button>
      </div>

      {/* Center: Free Ride ±5W Adjuster OR Workout ERG/RES Mode Toggle + Adjuster */}
      {isFreeRide ? (
        <div className="flex items-center gap-[3px] bg-[#0a0820] border border-pink-500/50 rounded-md p-0.5 shrink-0">
          <button
            type="button"
            {...holdFreeRideDown}
            className="min-h-[42px] min-w-[54px] px-2.5 rounded bg-pink-500/20 border border-pink-300/65 text-pink-100 hover:bg-pink-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
            aria-label="Decrease Free Ride center by 5 watts"
            title="Decrease −5 W (Hold to repeat · Shift for −20 W)"
            data-testid="btn-freeride-watts-down"
          >
            <Minus className="w-3.5 h-3.5" />
            5W
          </button>

          <button
            type="button"
            onClick={resetFreeRideOffset}
            className="min-h-[42px] px-2.5 rounded hover:bg-white/5 flex flex-col items-center justify-center leading-tight"
            title="Click to reset Free Ride mid-range offset to 0 W"
            aria-label={`Free Ride ${freeRideZoneInfo.code} center ${freeRideRange.centerWatts} watts`}
            data-testid="freeride-watts-readout"
          >
            <span className="text-sm font-extrabold tabular-nums text-pink-200 whitespace-nowrap">
              {freeRideZoneInfo.code} · {freeRideRange.centerWatts} W
            </span>
            <span className="text-xs font-semibold tabular-nums text-slate-100 whitespace-nowrap">
              {freeRideRange.clampedOffsetWatts >= 0 ? '+' : ''}
              {freeRideRange.clampedOffsetWatts} W ({freeRideRange.minWatts}–{freeRideRange.maxWatts}W)
            </span>
          </button>

          <button
            type="button"
            {...holdFreeRideUp}
            className="min-h-[42px] min-w-[54px] px-2.5 rounded bg-cyan-500/20 border border-cyan-300/65 text-cyan-100 hover:bg-cyan-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
            aria-label="Increase Free Ride center by 5 watts"
            title="Increase +5 W (Hold to repeat · Shift for +20 W)"
            data-testid="btn-freeride-watts-up"
          >
            <Plus className="w-3.5 h-3.5" />
            5W
          </button>
        </div>
      ) : (
        <div className="cb-group flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleTrainerControlMode}
            className={`min-h-[46px] px-2.5 rounded-md border font-display text-xs font-extrabold uppercase tracking-wider transition-colors whitespace-nowrap shrink-0 ${
              isResistanceMode
                ? 'bg-amber-500/25 border-amber-400 text-amber-100 shadow-[0_0_10px_rgba(245,158,11,0.28)]'
                : 'bg-cyan-500/18 border-cyan-400/70 text-cyan-100 hover:bg-cyan-500/28'
            }`}
            aria-pressed={isResistanceMode}
            aria-label={isResistanceMode ? 'Switch to ERG mode' : 'Switch to Resistance mode'}
            title="Toggle ERG / Resistance Mode (E)"
            data-testid="btn-toggle-erg-mode"
          >
            {isResistanceMode ? 'RES' : 'ERG'}
          </button>

          {isResistanceMode ? (
            <div className="cb-group flex items-center gap-[3px] bg-[#0a0820] border border-amber-400/65 rounded-md p-0.5 shrink-0">
              <button
                type="button"
                {...holdResistanceDown}
                className="cb-pct-btn min-h-[42px] min-w-[52px] px-2.5 rounded bg-amber-500/20 border border-amber-300/65 text-amber-100 hover:bg-amber-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
                aria-label="Decrease resistance by 5 percent"
                title="Decrease resistance −5% (Hold to repeat · Shift for −10%)"
                data-testid="btn-resistance-down"
              >
                <Minus className="w-3.5 h-3.5" />
                5%
              </button>

              <button
                type="button"
                onClick={() => setResistanceLevel(30)}
                className="cb-pct-readout min-h-[42px] px-3 rounded hover:bg-white/5 flex flex-col items-center justify-center leading-tight"
                title="Click to reset resistance level to 30%"
                aria-label={`Resistance level ${resistanceLevelPct} percent`}
                data-testid="resistance-readout"
              >
                <span className="text-sm sm:text-base font-extrabold tabular-nums text-amber-200 leading-none">
                  {resistanceLevelPct}%
                </span>
                <span className="text-xs font-semibold text-amber-100/90 whitespace-nowrap mt-0.5">
                  RESISTANCE
                </span>
              </button>

              <button
                type="button"
                {...holdResistanceUp}
                className="cb-pct-btn min-h-[42px] min-w-[52px] px-2.5 rounded bg-amber-500/20 border border-amber-300/65 text-amber-100 hover:bg-amber-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
                aria-label="Increase resistance by 5 percent"
                title="Increase resistance +5% (Hold to repeat · Shift for +10%)"
                data-testid="btn-resistance-up"
              >
                <Plus className="w-3.5 h-3.5" />
                5%
              </button>
            </div>
          ) : (
            <div className="cb-group flex items-center gap-[3px] bg-[#0a0820] border border-pink-500/50 rounded-md p-0.5 shrink-0">
              <button
                type="button"
                {...holdIntensityDown}
                className="cb-pct-btn min-h-[42px] min-w-[52px] px-2.5 rounded bg-pink-500/20 border border-pink-300/65 text-pink-100 hover:bg-pink-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
                aria-label="Decrease intensity by 1 percent"
                title="Decrease intensity −1% (Hold to repeat · Shift for −5%)"
                data-testid="btn-intensity-down"
              >
                <Minus className="w-3.5 h-3.5" />
                1%
              </button>

              <button
                type="button"
                onClick={resetIntensityOffset}
                className="cb-pct-readout min-h-[42px] px-3 rounded hover:bg-white/5 flex flex-col items-center justify-center leading-tight"
                title="Click to reset intensity offset to 0%"
                aria-label={`Intensity offset ${offsetText}, effective FTP ${effectiveFtp} watts`}
                data-testid="intensity-readout"
              >
                <span className="text-sm sm:text-base font-extrabold tabular-nums text-pink-200 leading-none">
                  {offsetText}
                </span>
                <span className="text-xs font-semibold tabular-nums text-slate-100 whitespace-nowrap mt-0.5">
                  FTP {effectiveFtp} W
                </span>
              </button>

              <button
                type="button"
                {...holdIntensityUp}
                className="cb-pct-btn min-h-[42px] min-w-[52px] px-2.5 rounded bg-cyan-500/20 border border-cyan-300/65 text-cyan-100 hover:bg-cyan-500/30 text-sm font-bold tabular-nums flex items-center justify-center gap-0.5 transition-colors whitespace-nowrap shrink-0 select-none"
                aria-label="Increase intensity by 1 percent"
                title="Increase intensity +1% (Hold to repeat · Shift for +5%)"
                data-testid="btn-intensity-up"
              >
                <Plus className="w-3.5 h-3.5" />
                1%
              </button>
            </div>
          )}
        </div>
      )}

      {/* Right: Utility & Navigation Buttons (icon-only automatically if bar gets narrow) */}
      <div className="cb-group flex items-center gap-[3px] shrink-0">
        <button
          type="button"
          onClick={toggleGraph}
          className={`cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
            showGraph
              ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100'
              : 'bg-[#110e2d] border-slate-700 text-slate-200 hover:border-cyan-500/50'
          }`}
          aria-label={showGraph ? 'Hide history graph' : 'Show history graph'}
          title={showGraph ? 'Hide graph (G)' : 'Show graph (G)'}
          data-testid="btn-toggle-graph"
        >
          <Activity className="w-4 h-4 shrink-0" />
          <span className="cb-label">Graph</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('devices')}
          className={`cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
            trainerStatus.status === 'connected'
              ? 'bg-emerald-500/15 border-emerald-400/55 text-emerald-200 hover:bg-emerald-500/25'
              : 'bg-[#110e2d] border-slate-700 text-slate-200 hover:border-cyan-500/50'
          }`}
          aria-label="Open devices"
          title="Devices (D)"
          data-testid="btn-open-devices"
        >
          <Bluetooth className="w-4 h-4 shrink-0" />
          <span className="cb-label">Devices</span>
        </button>

        <button
          type="button"
          onClick={() => setScreen('library')}
          className="cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md bg-[#110e2d] border border-cyan-500/40 text-slate-100 hover:bg-cyan-500/15 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          aria-label="Open workout library"
          title="Workout Library"
          data-testid="btn-open-library"
        >
          <BookOpen className="w-4 h-4 shrink-0" />
          <span className="cb-label">Library</span>
        </button>

        <button
          type="button"
          onClick={toggleAudioMute}
          className={`cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
            isAudioAudible
              ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-100 hover:bg-cyan-500/30'
              : 'bg-[#110e2d] border-slate-700 text-slate-300 hover:border-cyan-500/50 hover:text-slate-100'
          }`}
          aria-label={isAudioAudible ? 'Mute ambient audio' : 'Unmute ambient audio'}
          title="Toggle Ambient Audio (M)"
          data-testid="btn-toggle-audio"
        >
          {isAudioAudible ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          className="cb-btn min-h-[48px] min-w-[44px] px-2.5 rounded-md bg-[#110e2d] border border-cyan-500/40 text-slate-100 hover:bg-cyan-500/15 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          aria-label="Open settings"
          title="Settings (S)"
          data-testid="btn-open-settings"
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span className="cb-label">Settings</span>
        </button>

        <button
          type="button"
          onClick={toggleControlsBarMinimized}
          className="cb-btn min-h-[48px] min-w-[36px] px-1.5 rounded-md bg-[#110e2d] border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/15 hover:text-white flex items-center justify-center transition-colors shrink-0"
          aria-label="Minimize controls bar"
          title="Minimize controls"
          data-testid="btn-minimize-controls"
        >
          <ChevronDown className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </footer>
  );
}
