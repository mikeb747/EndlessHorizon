import { clampFreeRideCenterWatts } from '../core/freeRide';
import { isFtpRampTestWorkout } from '../core/ftpRampTest';
import { formatClock, formatShortDuration } from '../core/zones';
import { getActiveZone, useAppStore } from '../store/useAppStore';

export function TopHud() {
  const heartRate = useAppStore((s) => s.heartRate);
  const power3sAvg = useAppStore((s) => s.power3sAvg);
  const cadence = useAppStore((s) => s.cadence);
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const activeSnapshot = useAppStore((s) => s.activeSnapshot);
  const trainerStatus = useAppStore((s) => s.trainerStatus);
  const hrStatus = useAppStore((s) => s.hrStatus);
  const rideMode = useAppStore((s) => s.rideMode);
  const elapsedSec = useAppStore((s) => s.elapsedSec);
  const ftp = useAppStore((s) => s.ftp);
  const freeRideZone = useAppStore((s) => s.freeRideZone);
  const freeRideOffsetWatts = useAppStore((s) => s.freeRideOffsetWatts);
  const freeRideGrade = useAppStore((s) => s.freeRideGrade);
  const freeRideTargetWatts = useAppStore((s) => s.freeRideTargetWatts);
  const freeRideGradeSimEnabled = useAppStore((s) => s.freeRideGradeSimEnabled);
  const trainerDifficultyPct = useAppStore((s) => s.trainerDifficultyPct);
  const trainerControlMode = useAppStore((s) => s.trainerControlMode);
  const resistanceLevelPct = useAppStore((s) => s.resistanceLevelPct);
  const ergSpiralEasingActive = useAppStore((s) => s.ergSpiralEasingActive);
  const powerMatchEnabled = useAppStore((s) => s.powerMatchEnabled);
  const powerMatchOffsetWatts = useAppStore((s) => s.powerMatchOffsetWatts);
  const powerMeterStatus = useAppStore((s) => s.powerMeterStatus);
  const zone = useAppStore(getActiveZone);

  const isFreeRide = rideMode === 'freeride';
  const isResistanceMode = !isFreeRide && trainerControlMode === 'resistance';
  const isPowerMatchLive = powerMatchEnabled && powerMeterStatus.status === 'connected';
  const isRampTest = !isFreeRide && isFtpRampTestWorkout(activeWorkout.id);
  const stepElapsed = activeSnapshot?.stepElapsedSec ?? 0;
  const stepRemaining = activeSnapshot?.stepRemainingSec ?? 0;
  const stepProgress = activeSnapshot?.stepProgress ?? 0;
  const targetWatts = isFreeRide ? freeRideTargetWatts : activeSnapshot?.targetWatts ?? 0;
  const stepDurationLabel = activeSnapshot ? formatShortDuration(activeSnapshot.step.duration) : '0s';
  const compactDurationLabel = stepDurationLabel.replace(/\s+/g, '');
  const ergLabel = isFreeRide && freeRideGradeSimEnabled
    ? `GRADE SIM ${trainerDifficultyPct}%`
    : isResistanceMode
      ? `RES ${resistanceLevelPct}%`
      : trainerStatus.ergControlActive
        ? 'ERG ACTIVE'
        : 'ERG STANDBY';

  const freeRideRange = clampFreeRideCenterWatts(freeRideZone, ftp, freeRideOffsetWatts);
  const zoneSpan = Math.max(1, freeRideRange.maxWatts - freeRideRange.minWatts);
  const freeRideBarPct = Math.max(
    0,
    Math.min(100, ((freeRideTargetWatts - freeRideRange.minWatts) / zoneSpan) * 100)
  );
  const freeRideCenterPct = Math.max(
    0,
    Math.min(100, ((freeRideRange.centerWatts - freeRideRange.minWatts) / zoneSpan) * 100)
  );
  const gradePctVal = freeRideGrade * 100;
  const gradeText =
    Math.abs(gradePctVal) < 0.05
      ? '0.0%'
      : `${gradePctVal > 0 ? '+' : ''}${gradePctVal.toFixed(1)}%`;

  return (
    <header
      className="hud-container neon-frame-hud rounded-lg px-1.5 sm:px-2.5 py-1 shrink-0"
      aria-label="Live Ride Telemetry HUD"
    >
      {/* Row 1: Three big readouts — HEART RATE (left), POWER 3s AVG (center largest), CADENCE (right) */}
      <div className="grid grid-cols-3 items-end gap-1.5 pb-1 pr-8 sm:pr-6">
        {/* Heart Rate when connected, otherwise % FTP */}
        <div className="flex flex-col items-start justify-end min-w-0">
          {hrStatus.status === 'connected' ? (
            <>
              <span className="hud-label-md font-semibold tracking-[0.07em] text-pink-200 uppercase whitespace-nowrap">
                Heart Rate
              </span>
              <div className="flex items-baseline gap-1.5">
                <span
                  className="font-display font-extrabold tabular-nums leading-none text-pink-300 text-glow-magenta"
                  style={{ fontSize: 'clamp(1.7rem, 4.1cqi, 3.0rem)' }}
                  data-testid="hud-hr"
                >
                  {heartRate}
                </span>
                <span className="hud-unit font-semibold text-pink-100/90 lowercase">bpm</span>
              </div>
            </>
          ) : (
            <>
              <span className="hud-label-md font-semibold tracking-[0.07em] text-pink-200 uppercase whitespace-nowrap">
                % FTP
              </span>
              <div className="flex items-baseline gap-1.5">
                <span
                  className="font-display font-extrabold tabular-nums leading-none text-pink-300 text-glow-magenta"
                  style={{ fontSize: 'clamp(1.7rem, 4.1cqi, 3.0rem)' }}
                  data-testid="hud-ftp-pct"
                >
                  {ftp > 0 ? Math.round((power3sAvg / ftp) * 100) : 0}
                </span>
                <span className="hud-unit font-semibold text-pink-100/90">%</span>
              </div>
            </>
          )}
        </div>

        {/* Power 3s Average (Center — largest focal readout) */}
        <div className="flex flex-col items-center justify-end min-w-0">
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span
              className="font-display font-extrabold tabular-nums leading-none text-white text-glow-cyan"
              style={{ fontSize: 'clamp(2.25rem, 5.6cqi, 3.9rem)' }}
              data-testid="hud-power"
            >
              {power3sAvg}
            </span>
            <span className="hud-unit-power font-bold text-cyan-200">w</span>
            <span className="hud-label-sm font-semibold tracking-[0.06em] text-cyan-200 whitespace-nowrap">
              · 3s Avg
            </span>
          </div>
        </div>

        {/* Cadence (Right) */}
        <div className="flex flex-col items-end justify-end min-w-0">
          <span className="hud-label-md font-semibold tracking-[0.07em] text-cyan-200 uppercase whitespace-nowrap">
            Cadence
          </span>
          <div className="flex items-baseline gap-1.5">
            <span
              className="font-display font-extrabold tabular-nums leading-none text-cyan-200 text-glow-cyan"
              style={{ fontSize: 'clamp(1.7rem, 4.1cqi, 3.0rem)' }}
              data-testid="hud-cadence"
            >
              {cadence}
            </span>
            <span className="hud-unit font-semibold text-cyan-100/90 lowercase">rpm</span>
          </div>
        </div>
      </div>

      {/* Glowing Divider Line */}
      <div
        className="h-[2px] w-full my-1"
        style={{
          background:
            'linear-gradient(90deg, rgba(255,42,157,0.8) 0%, rgba(0,240,255,0.9) 50%, rgba(255,42,157,0.8) 100%)',
          boxShadow: '0 0 8px rgba(0,240,255,0.35)',
        }}
      />

      {/* Row 2: Status Strip — Workout Step Progress OR Free Ride Zone & Grade Strip */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 sm:gap-1.5 pt-0.5">
        {/* Left Metric */}
        <div className="flex flex-col items-start min-w-0">
          <span className="hud-label-sm font-semibold tracking-[0.04em] text-slate-200 leading-tight whitespace-nowrap">
            {isFreeRide ? 'Ride Time' : 'Step Elapsed'}
          </span>
          <span
            className="hud-timer font-extrabold tabular-nums text-cyan-200 leading-tight mt-0.5"
            data-testid="hud-step-elapsed"
          >
            {formatClock(isFreeRide ? elapsedSec : stepElapsed)}
          </span>
        </div>

        {/* Center Details + Progress / Zone-Range Bar */}
        <div className="flex flex-col items-center min-w-0 w-full">
          {isFreeRide ? (
            <>
              <div
                className="hud-detail w-full text-center font-semibold tracking-[0.01em] truncate"
                data-testid="hud-step-details"
              >
                <span className="font-bold" style={{ color: zone.glowHex }}>
                  {freeRideGradeSimEnabled ? `Slope ${gradeText}` : `${zone.code} ${zone.shortName}`}
                </span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span
                  className={
                    freeRideGradeSimEnabled
                      ? 'text-amber-300 font-bold'
                      : trainerStatus.ergControlActive
                        ? 'text-cyan-200 font-bold'
                        : 'text-amber-200 font-bold'
                  }
                >
                  {ergLabel}
                </span>
              </div>

              {/* Zone Range Position Bar with user mid-range marker */}
              <div
                className="neon-progress-outline hud-progress-track relative w-full rounded bg-[#070516] overflow-hidden mt-1"
                role="progressbar"
                aria-label="Free ride ERG target within zone range"
                aria-valuemin={freeRideRange.minWatts}
                aria-valuemax={freeRideRange.maxWatts}
                aria-valuenow={targetWatts}
                data-testid="hud-freeride-range-bar"
              >
                <div
                  className="h-full transition-[width] duration-300 ease-linear"
                  style={{
                    width: `${
                      freeRideGradeSimEnabled
                        ? Math.max(8, Math.min(100, (targetWatts / Math.max(1, ftp * 1.5)) * 100))
                        : freeRideBarPct
                    }%`,
                    backgroundColor: freeRideGradeSimEnabled ? '#f59e0b' : zone.hex,
                    boxShadow: `0 0 10px ${freeRideGradeSimEnabled ? '#f59e0b' : zone.hex}`,
                  }}
                />
                {!freeRideGradeSimEnabled && (
                  <div
                    className="absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_5px_#ffffff]"
                    style={{ left: `${freeRideCenterPct}%` }}
                    aria-hidden="true"
                  />
                )}
                <span className="hud-bar-text hud-bar-stroke absolute inset-0 flex items-center justify-between px-1.5 font-bold tabular-nums tracking-[0.03em] text-white">
                  {freeRideGradeSimEnabled ? (
                    <>
                      <span>SIM · {trainerDifficultyPct}%</span>
                      <span>Target {targetWatts}W</span>
                      <span>{gradeText}</span>
                    </>
                  ) : (
                    <>
                      <span>{freeRideRange.minWatts}W</span>
                      <span>Target {freeRideRange.centerWatts}W</span>
                      <span>{freeRideRange.maxWatts}W</span>
                    </>
                  )}
                </span>
              </div>
            </>
          ) : (
            /* Progress Bar with orange neon outline filling in zone color */
            <div className="w-full flex flex-col items-center">
              {(isRampTest || ergSpiralEasingActive || isResistanceMode || isPowerMatchLive) && (
                <div className="flex flex-wrap items-center justify-center gap-2 mb-0.5 max-w-full">
                  {isRampTest && (
                    <span
                      className="text-[10px] sm:text-xs font-display font-bold uppercase tracking-wider text-amber-300 truncate"
                      data-testid="hud-ramp-test-cue"
                    >
                      FTP Ramp Test (+20W/min) · Ride to exhaustion, press End for FTP
                    </span>
                  )}
                  {ergSpiralEasingActive && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400 text-[10px] font-display font-extrabold uppercase tracking-wider text-amber-200 animate-pulse"
                      data-testid="hud-spiral-easing-badge"
                    >
                      ERG EASING · SPIN UP
                    </span>
                  )}
                  {isResistanceMode && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/75 text-[10px] font-display font-extrabold uppercase tracking-wider text-amber-200"
                      data-testid="hud-resistance-badge"
                    >
                      RES {resistanceLevelPct}%
                    </span>
                  )}
                  {isPowerMatchLive && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/75 text-[10px] font-display font-bold uppercase tracking-wider text-cyan-200 tabular-nums"
                      data-testid="hud-powermatch-badge"
                    >
                      PM {powerMatchOffsetWatts >= 0 ? '+' : ''}
                      {powerMatchOffsetWatts}W
                    </span>
                  )}
                </div>
              )}
              <div
                className="neon-progress-outline hud-progress-track relative w-full rounded bg-[#070516] overflow-hidden"
                role="progressbar"
                aria-label="Current step progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(stepProgress * 100)}
              >
                <div
                  className="h-full transition-[width] duration-300 ease-linear"
                  style={{
                    width: `${Math.max(0, Math.min(100, stepProgress * 100))}%`,
                    backgroundColor: zone.hex,
                    boxShadow: `0 0 10px ${zone.hex}`,
                  }}
                />
                <span
                  className="hud-detail hud-bar-stroke absolute inset-0 flex items-center justify-center px-2 font-bold tabular-nums tracking-[0.02em] text-white whitespace-nowrap"
                  data-testid="hud-step-details"
                >
                  {isResistanceMode
                    ? `${compactDurationLabel} · RES ${resistanceLevelPct}% (${Math.round(stepProgress * 100)}%)`
                    : `${compactDurationLabel} @ ${targetWatts}W ${Math.round(stepProgress * 100)}%`}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right Metric */}
        <div className="flex flex-col items-end min-w-0">
          <span className="hud-label-sm font-semibold tracking-[0.04em] text-slate-200 leading-tight text-right whitespace-nowrap">
            {isFreeRide ? 'Road Grade' : 'Step Remaining'}
          </span>
          <span
            className="hud-timer font-extrabold tabular-nums text-amber-200 leading-tight mt-0.5"
            data-testid={isFreeRide ? 'hud-freeride-grade' : 'hud-step-remaining'}
          >
            {isFreeRide ? gradeText : formatClock(stepRemaining)}
          </span>
        </div>
      </div>
    </header>
  );
}
