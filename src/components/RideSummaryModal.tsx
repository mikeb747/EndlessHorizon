import { useMemo, useState } from 'react';
import {
  Award,
  Check,
  Clock,
  Download,
  Flag,
  FolderArchive,
  Home,
  Mountain,
  RotateCcw,
  Route,
  Zap,
} from 'lucide-react';
import { calculateRampTestFtp, isFtpRampTestWorkout } from '../core/ftpRampTest';
import { formatClock } from '../core/zones';
import { downloadRideFitFile } from '../recording/rideStorage';
import { rideHistoryBuffer } from '../recording/telemetryBuffer';
import { useAppStore } from '../store/useAppStore';
import { GpsRoutePreviewSvg } from './GpsRoutePreviewSvg';

function formatStartTime(ms: number | null): string {
  if (!ms) return '--';
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RideSummaryModal() {
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const ftp = useAppStore((s) => s.ftp);
  const setFtp = useAppStore((s) => s.setFtp);
  const elapsedSec = useAppStore((s) => s.elapsedSec);
  const liveTss = useAppStore((s) => s.liveTss);
  const calories = useAppStore((s) => s.calories);
  const totalWorkKj = useAppStore((s) => s.totalWorkKj);
  const lastCompletedRide = useAppStore((s) => s.lastCompletedRide);
  const resetWorkout = useAppStore((s) => s.resetWorkout);
  const setScreen = useAppStore((s) => s.setScreen);
  const setActiveModal = useAppStore((s) => s.setActiveModal);

  const [savedFileName, setSavedFileName] = useState<string | null>(null);
  const [appliedFtp, setAppliedFtp] = useState<number | null>(null);

  const isRampTest = isFtpRampTestWorkout(lastCompletedRide?.workoutId ?? activeWorkout.id);
  const rampResult = useMemo(() => {
    if (!isRampTest) return null;
    const baseFtp = lastCompletedRide?.ftp ?? ftp;
    return calculateRampTestFtp(lastCompletedRide?.records ?? [], baseFtp);
  }, [isRampTest, lastCompletedRide, ftp]);

  const durationSec = lastCompletedRide?.totalTimerSec ?? Math.round(elapsedSec);
  const distanceKm = ((lastCompletedRide?.totalDistanceM ?? 0) / 1000).toFixed(2);
  const avgSpeedKmh = (lastCompletedRide?.avgSpeedKmh ?? 0).toFixed(1);
  const ascentM = lastCompletedRide?.totalAscentM ?? 0;
  const avgPower = lastCompletedRide?.avgPower ?? rideHistoryBuffer.getAvgPower();
  const maxPower = lastCompletedRide?.maxPower ?? 0;
  const avgHr = lastCompletedRide?.avgHeartRate ?? rideHistoryBuffer.getAvgHeartRate();
  const maxHr = lastCompletedRide?.maxHeartRate ?? 0;
  const avgCadence = lastCompletedRide?.avgCadence ?? 0;
  const tss = lastCompletedRide?.tss ?? liveTss;
  const workKj = Math.round(lastCompletedRide?.totalWorkKj ?? totalWorkKj);
  const totalCalories = lastCompletedRide?.calories ?? calories;
  const laps = lastCompletedRide?.laps ?? [];
  const startTimeLabel = formatStartTime(lastCompletedRide?.startTimeMs ?? null);

  const handleSaveFit = () => {
    if (!lastCompletedRide) return;
    const fileName = downloadRideFitFile(lastCompletedRide);
    setSavedFileName(fileName);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="summary-modal-title"
      data-testid="ride-summary-modal"
    >
      <div className="neon-frame-hud rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-cyan-500/25 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Award className="w-8 h-8 text-cyan-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold tracking-[0.16em] text-pink-300 uppercase">
                Ride Summary · Virtual Cycling (FIT)
              </div>
              <h2
                id="summary-modal-title"
                className="font-display text-lg sm:text-xl font-extrabold text-white truncate"
                data-testid="summary-activity-name"
              >
                {lastCompletedRide?.activityName ?? lastCompletedRide?.workoutName ?? activeWorkout.name}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-400 mt-0.5">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-cyan-300" />
                  Started {startTimeLabel}
                </span>
                <span>·</span>
                <span>{lastCompletedRide?.gpsRouteName ?? 'Ura-shima Virtual GPS'}</span>
                <span>·</span>
                <span>{laps.length} {laps.length === 1 ? 'Lap' : 'Laps'}</span>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-emerald-400/50 bg-emerald-950/50 px-3 py-1.5 text-xs font-semibold text-emerald-200 flex items-center gap-1.5 shrink-0">
            <Check className="w-3.5 h-3.5 text-emerald-300" />
            Saved for Later Upload
          </div>
        </div>

        {/* Scrollable body */}
        <div className="px-6 py-4 space-y-4 overflow-y-auto synth-scroll">
          {/* Dedicated FTP Ramp Test Auto-FTP Result */}
          {rampResult && (
            <div
              className="rounded-xl border-2 border-amber-400/70 bg-gradient-to-r from-amber-950/50 via-[#150d2e] to-pink-950/45 p-4 space-y-3"
              data-testid="ramp-test-result-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-amber-400/20 border border-amber-400/60 flex items-center justify-center shrink-0">
                    <Zap className="w-5 h-5 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-display font-bold uppercase tracking-[0.14em] text-amber-300">
                      FTP Ramp Test Result · 75% Best 1-Min
                    </div>
                    {rampResult.validTest ? (
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 mt-0.5">
                        <span
                          className="font-display text-2xl font-extrabold tabular-nums text-white"
                          data-testid="ramp-estimated-ftp"
                        >
                          {rampResult.estimatedFtp} W
                        </span>
                        <span
                          className={`text-xs font-bold tabular-nums ${
                            rampResult.deltaWatts > 0
                              ? 'text-emerald-300'
                              : rampResult.deltaWatts < 0
                                ? 'text-pink-300'
                                : 'text-slate-300'
                          }`}
                        >
                          {rampResult.deltaWatts > 0
                            ? `+${rampResult.deltaWatts} W`
                            : rampResult.deltaWatts < 0
                              ? `${rampResult.deltaWatts} W`
                              : 'No change'}{' '}
                          vs {rampResult.currentFtp} W
                        </span>
                        <span className="text-xs text-slate-300 tabular-nums">
                          · Best 1m: <strong className="text-cyan-200">{rampResult.best1MinPower} W</strong>
                        </span>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-300 mt-0.5">
                        Ride at least 60 seconds during the Ramp Test to calculate a valid 1-minute peak power.
                      </p>
                    )}
                  </div>
                </div>

                {rampResult.validTest && (
                  <button
                    type="button"
                    onClick={() => {
                      setFtp(rampResult.estimatedFtp);
                      setAppliedFtp(rampResult.estimatedFtp);
                    }}
                    disabled={appliedFtp === rampResult.estimatedFtp}
                    data-testid="btn-apply-ramp-ftp"
                    className={`min-h-[44px] px-4 rounded-lg font-display text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-all shrink-0 ${
                      appliedFtp === rampResult.estimatedFtp
                        ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200 cursor-default'
                        : 'bg-gradient-to-r from-amber-400 to-pink-500 text-slate-950 hover:brightness-110 shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                    }`}
                  >
                    {appliedFtp === rampResult.estimatedFtp ? (
                      <>
                        <Check className="w-4 h-4" />
                        FTP Set to {appliedFtp} W
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4" />
                        Apply {rampResult.estimatedFtp} W FTP
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Primary Metric Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Duration</div>
              <div className="font-display text-lg font-bold tabular-nums text-white mt-0.5">
                {formatClock(durationSec)}
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Distance</div>
              <div className="font-display text-lg font-bold tabular-nums text-cyan-300 mt-0.5">
                {distanceKm} km
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Avg Speed</div>
              <div className="font-display text-lg font-bold tabular-nums text-white mt-0.5">
                {avgSpeedKmh} km/h
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-pink-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold flex items-center gap-1">
                <Mountain className="w-3 h-3 text-pink-300" />
                Elevation
              </div>
              <div className="font-display text-lg font-bold tabular-nums text-pink-300 mt-0.5">
                +{ascentM} m
              </div>
            </div>

            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Avg / Max Power</div>
              <div className="font-display text-lg font-bold tabular-nums text-cyan-300 mt-0.5">
                {avgPower} W
                {maxPower > 0 && (
                  <span className="text-xs text-slate-400 font-sans ml-1">/ {maxPower}</span>
                )}
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-pink-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Avg / Max HR</div>
              <div className="font-display text-lg font-bold tabular-nums text-pink-300 mt-0.5">
                {avgHr > 0 ? `${avgHr} bpm` : '--'}
                {maxHr > 0 && (
                  <span className="text-xs text-slate-400 font-sans ml-1">/ {maxHr}</span>
                )}
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">Avg Cadence</div>
              <div className="font-display text-lg font-bold tabular-nums text-white mt-0.5">
                {avgCadence > 0 ? `${avgCadence} rpm` : '--'}
              </div>
            </div>
            <div className="rounded-lg bg-[#0a0820] border border-cyan-500/35 p-3">
              <div className="text-[11px] uppercase text-slate-400 font-bold">TSS / Work</div>
              <div className="font-display text-lg font-bold tabular-nums text-amber-300 mt-0.5">
                {tss.toFixed(1)}
                <span className="text-xs text-slate-400 font-sans ml-1.5">
                  {workKj} kJ · {totalCalories} kcal
                </span>
              </div>
            </div>
          </div>

          {/* Recorded 1:1 GPS Track Preview */}
          {lastCompletedRide && lastCompletedRide.records.length >= 2 && (
            <div
              className="rounded-lg bg-[#08061a] border border-cyan-500/30 p-3 space-y-1.5"
              data-testid="summary-gps-plot"
            >
              <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Route className="w-3.5 h-3.5 text-cyan-300" />
                  Recorded GPS Track ({lastCompletedRide.gpsRouteName ?? 'Ura-shima Loop'})
                </span>
                <span className="text-[11px] font-normal text-slate-400 normal-case">
                  1:1 Conformal GPS Plot
                </span>
              </div>
              <div className="rounded bg-[#050312] border border-cyan-500/20 p-1.5">
                <GpsRoutePreviewSvg
                  gpsRecords={lastCompletedRide.records}
                  height={92}
                  label="Recorded 1:1 GPS track plot"
                />
              </div>
            </div>
          )}

          {/* Recorded Laps Table (split at each workout step change) */}
          {laps.length > 0 && (
            <div className="rounded-lg bg-[#08061a] border border-cyan-500/25 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-cyan-500/20 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5 text-cyan-300" />
                  Recorded Laps ({laps.length})
                </span>
                <span className="text-[11px] font-normal text-slate-400 normal-case">
                  Auto-split on workout step changes
                </span>
              </div>
              <div className="max-h-40 overflow-y-auto synth-scroll">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="bg-[#0d0a26] text-[10px] uppercase tracking-wider text-slate-400 sticky top-0">
                    <tr>
                      <th className="px-3 py-1.5">#</th>
                      <th className="px-3 py-1.5">Step</th>
                      <th className="px-3 py-1.5 text-right">Time</th>
                      <th className="px-3 py-1.5 text-right">Dist</th>
                      <th className="px-3 py-1.5 text-right">Avg W</th>
                      <th className="px-3 py-1.5 text-right">Avg HR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cyan-500/15 text-slate-200">
                    {laps.map((lap) => (
                      <tr key={lap.lapIndex}>
                        <td className="px-3 py-1.5 text-slate-400 font-semibold">
                          {lap.lapIndex + 1}
                        </td>
                        <td className="px-3 py-1.5 truncate max-w-[180px]">{lap.stepLabel}</td>
                        <td className="px-3 py-1.5 text-right">
                          {formatClock(lap.totalTimerSec)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {(lap.totalDistanceM / 1000).toFixed(2)} km
                        </td>
                        <td className="px-3 py-1.5 text-right text-cyan-300 font-semibold">
                          {lap.avgPower} W
                        </td>
                        <td className="px-3 py-1.5 text-right text-pink-300">
                          {lap.avgHeartRate > 0 ? `${lap.avgHeartRate}` : '--'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {savedFileName && (
            <div
              className="rounded-lg border border-cyan-400/50 bg-cyan-950/40 px-3.5 py-2 text-xs text-cyan-200 flex items-center gap-2"
              data-testid="fit-download-confirmation"
            >
              <Check className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>
                Exported <strong className="text-white">{savedFileName}</strong> (Cycling · Virtual
                Activity, ready for Strava).
              </span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-cyan-500/25 bg-[#08061a]/90 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveFit}
              disabled={!lastCompletedRide}
              data-testid="btn-save-fit"
              className="min-h-[48px] px-5 rounded-md bg-gradient-to-r from-cyan-500 to-pink-500 text-slate-950 hover:brightness-110 disabled:opacity-50 font-display text-xs font-extrabold uppercase tracking-wider flex items-center gap-2 shadow-[0_0_20px_rgba(0,240,255,0.35)]"
            >
              <Download className="w-4 h-4" />
              Save FIT (.fit)
            </button>

            <button
              type="button"
              onClick={() => setActiveModal('rides')}
              data-testid="btn-open-saved-rides"
              className="min-h-[48px] px-4 rounded-md bg-[#110e2d] border border-pink-500/45 text-pink-200 hover:bg-pink-500/15 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-2"
            >
              <FolderArchive className="w-4 h-4" />
              Saved Rides
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                resetWorkout();
                setScreen('menu');
              }}
              className="min-h-[48px] px-4 rounded-md bg-[#110e2d] border border-cyan-500/45 text-slate-200 hover:bg-cyan-500/15 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-2"
            >
              <Home className="w-4 h-4" />
              Main Menu
            </button>
            <button
              type="button"
              onClick={() => {
                resetWorkout();
                setActiveModal(null);
              }}
              className="min-h-[48px] px-4 rounded-md bg-cyan-500/20 border border-cyan-400/75 text-white hover:bg-cyan-500/35 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              Ride Again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
