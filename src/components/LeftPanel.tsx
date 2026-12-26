import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  ListChecks,
  Minus,
  Mountain,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { clampFreeRideCenterWatts, FREE_RIDE_WATT_STEP, getZoneWattRange } from '../core/freeRide';
import {
  COGGAN_ZONES,
  formatClock,
  formatShortDuration,
  getPowerZone,
  getTargetWatts,
  ZoneNumber,
} from '../core/zones';
import { RepeatGroupNode, SingleStepNode, WorkoutTreeNode } from '../core/zwoParser';
import { useAppStore } from '../store/useAppStore';

const ALL_ZONES: ZoneNumber[] = [1, 2, 3, 4, 5, 6, 7];

function formatTimeOfDay(date: Date): string {
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function StepWattsLabel({
  powerLow,
  powerHigh,
  ftp,
  offsetPct,
}: {
  powerLow: number;
  powerHigh: number;
  ftp: number;
  offsetPct: number;
}) {
  const lowW = getTargetWatts(powerLow, ftp, offsetPct);
  const highW = getTargetWatts(powerHigh, ftp, offsetPct);
  if (Math.abs(lowW - highW) <= 1) {
    return <span className="tabular-nums font-bold text-white">{lowW} W</span>;
  }
  return (
    <span className="tabular-nums font-bold text-white">
      {lowW}–{highW} W
    </span>
  );
}

interface LeftPanelContentProps {
  onStepClick?: () => void;
}

function LeftPanelContent({ onStepClick }: LeftPanelContentProps) {
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const activeSnapshot = useAppStore((s) => s.activeSnapshot);
  const elapsedSec = useAppStore((s) => s.elapsedSec);
  const ftp = useAppStore((s) => s.ftp);
  const intensityOffsetPct = useAppStore((s) => s.intensityOffsetPct);
  const liveTss = useAppStore((s) => s.liveTss);
  const calories = useAppStore((s) => s.calories);
  const rideMode = useAppStore((s) => s.rideMode);
  const rideDistanceM = useAppStore((s) => s.rideDistanceM);
  const freeRideZone = useAppStore((s) => s.freeRideZone);
  const freeRideOffsetWatts = useAppStore((s) => s.freeRideOffsetWatts);
  const freeRideTargetWatts = useAppStore((s) => s.freeRideTargetWatts);
  const freeRideGradeSimEnabled = useAppStore((s) => s.freeRideGradeSimEnabled);
  const trainerDifficultyPct = useAppStore((s) => s.trainerDifficultyPct);
  const activeGpsRoute = useAppStore((s) => s.activeGpsRoute);
  const jumpToStep = useAppStore((s) => s.jumpToStep);
  const extendCurrentStep = useAppStore((s) => s.extendCurrentStep);
  const setFreeRideZone = useAppStore((s) => s.setFreeRideZone);
  const toggleFreeRideGradeSim = useAppStore((s) => s.toggleFreeRideGradeSim);
  const adjustFreeRideWatts = useAppStore((s) => s.adjustFreeRideWatts);
  const resetFreeRideOffset = useAppStore((s) => s.resetFreeRideOffset);

  const isFreeRide = rideMode === 'freeride';
  const freeRideRange = clampFreeRideCenterWatts(freeRideZone, ftp, freeRideOffsetWatts);
  const activeStepKind = activeSnapshot?.step.kind;
  const extendSecAmount =
    activeStepKind === 'warmup' || activeStepKind === 'cooldown' ? 300 : 60;
  const extendLabel = extendSecAmount === 300 ? '+5m' : '+1m';

  const [nowText, setNowText] = useState(() => formatTimeOfDay(new Date()));
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const stepsListRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLElement | null>(null);
  const setActiveItemRef = (el: HTMLElement | null) => {
    activeItemRef.current = el;
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowText(formatTimeOfDay(new Date())), 1000);
    return () => window.clearInterval(id);
  }, []);

  const currentStepIndex = activeSnapshot?.stepIndex ?? 0;
  const currentStepProgress = activeSnapshot?.stepProgress ?? 0;
  const remainingTotal = Math.max(0, activeWorkout.totalDuration - elapsedSec);

  // Auto-scroll the workout steps list once the active step passes halfway down the pane,
  // keeping it vertically centered until scrolled all the way to the bottom.
  useEffect(() => {
    const list = stepsListRef.current;
    const item = activeItemRef.current;
    if (!list || !item) return;

    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const itemCenterInList = list.scrollTop + (itemRect.top - listRect.top) + itemRect.height / 2;
    const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
    const targetScroll = Math.max(0, Math.min(maxScroll, itemCenterInList - list.clientHeight / 2));

    if (Math.abs(list.scrollTop - targetScroll) > 1) {
      list.scrollTo({ top: targetScroll, behavior: 'smooth' });
    }
  }, [currentStepIndex]);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const renderSingleStep = (node: SingleStepNode) => {
    const isDone = currentStepIndex > node.stepIndex;
    const isActive = currentStepIndex === node.stepIndex;
    const avgPower = (node.powerLow + node.powerHigh) / 2;
    const zone = getPowerZone(avgPower);

    return (
      <div
        key={node.id}
        ref={isActive ? setActiveItemRef : undefined}
        className={`rounded-md border transition-colors ${
          isActive
            ? 'bg-cyan-950/65 border-cyan-300/90'
            : isDone
              ? 'bg-[#09081b]/70 border-slate-700/60 opacity-80'
              : 'bg-[#0d0b26]/90 border-slate-600/60 hover:border-cyan-400/60'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            jumpToStep(node.stepIndex);
            onStepClick?.();
          }}
          className="w-full text-left px-2 py-1.5 min-h-[42px] flex flex-col gap-1 focus-visible:outline-2 focus-visible:outline-cyan-400"
        >
          <div className="flex items-center justify-between gap-2 leading-snug">
            <div className="flex items-center gap-2 min-w-0">
              {isDone ? (
                <Check className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
              ) : (
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: zone.hex }}
                  aria-hidden="true"
                />
              )}
              <span
                className={`hud-step-title font-semibold truncate ${
                  isActive ? 'text-white' : isDone ? 'text-slate-200' : 'text-slate-100'
                }`}
              >
                {formatShortDuration(node.duration)} {node.label}
              </span>
            </div>
            <span className="hud-step-watts shrink-0 font-medium text-slate-200 tabular-nums">
              <StepWattsLabel
                powerLow={node.powerLow}
                powerHigh={node.powerHigh}
                ftp={ftp}
                offsetPct={intensityOffsetPct}
              />
            </span>
          </div>

          {isActive && (
            <div className="w-full h-2 rounded-full bg-slate-900/95 overflow-hidden mt-0.5">
              <div
                className="h-full transition-[width] duration-300"
                style={{
                  width: `${Math.round(currentStepProgress * 100)}%`,
                  backgroundColor: zone.hex,
                }}
              />
            </div>
          )}
        </button>
      </div>
    );
  };

  const renderRepeatGroup = (node: RepeatGroupNode) => {
    const isGroupDone = currentStepIndex > node.lastStepIndex;
    const isGroupActive =
      currentStepIndex >= node.firstStepIndex && currentStepIndex <= node.lastStepIndex;
    const isCollapsed = !!collapsedGroups[node.id];

    const currentRepeat = isGroupActive ? activeSnapshot?.step.repeatIndex ?? 1 : null;
    const activeChildIdx = isGroupActive ? activeSnapshot?.step.stepInRepeat ?? 0 : -1;

    return (
      <div
        key={node.id}
        ref={isGroupActive && isCollapsed ? setActiveItemRef : undefined}
        className={`rounded-md border transition-colors ${
          isGroupActive
            ? 'bg-[#160f35]/90 border-pink-300/90'
            : isGroupDone
              ? 'bg-[#09081b]/70 border-slate-700/60 opacity-80'
              : 'bg-[#0d0b26]/90 border-slate-600/60'
        }`}
      >
        {/* Group Header Row */}
        <div className="flex items-center justify-between gap-1 px-1.5 py-1 min-h-[42px]">
          <button
            type="button"
            onClick={() => toggleGroup(node.id)}
            aria-expanded={!isCollapsed}
            className="flex items-center gap-1.5 text-left min-w-0 flex-1 py-1 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            {isCollapsed ? (
              <ChevronRight className="w-4 h-4 text-cyan-200 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-cyan-200 shrink-0" aria-hidden="true" />
            )}
            {isGroupDone && (
              <Check className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
            )}
            <span className="hud-step-title font-bold tabular-nums text-pink-200 shrink-0">
              {node.repeat}×
            </span>
            <span className="hud-step-title font-semibold text-white truncate">
              {node.label}
            </span>
          </button>

          {isGroupActive && currentRepeat !== null ? (
            <span className="hud-step-watts font-bold tabular-nums text-cyan-200 shrink-0 px-1.5">
              {currentRepeat}/{node.repeat}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                jumpToStep(node.firstStepIndex);
                onStepClick?.();
              }}
              className="hud-step-meta font-semibold tabular-nums text-cyan-200 hover:text-white px-1.5 py-1 shrink-0"
              aria-label={`Jump to ${node.label}`}
            >
              {formatShortDuration(node.totalDuration)}
            </button>
          )}
        </div>

        {/* Nested Child Steps inside { ... } */}
        {!isCollapsed && (
          <div className="pl-4 pr-1.5 pb-1.5 space-y-1">
            {node.childrenTemplate.map((child, idx) => {
              const childZone = getPowerZone(child.powerLow);
              const isChildActive = isGroupActive && activeChildIdx === idx;
              const targetStepIdx = isGroupActive
                ? node.firstStepIndex + ((currentRepeat ?? 1) - 1) * 2 + idx
                : node.firstStepIndex + idx;

              return (
                <button
                  key={`${node.id}-tpl-${idx}`}
                  ref={isChildActive ? setActiveItemRef : undefined}
                  type="button"
                  onClick={() => {
                    jumpToStep(targetStepIdx);
                    onStepClick?.();
                  }}
                  className={`w-full text-left rounded px-1.5 py-1.5 border transition-colors ${
                    isChildActive
                      ? 'bg-[#20164a] border-cyan-300/90'
                      : 'bg-[#09081c]/90 border-slate-700/70 hover:border-cyan-400/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 leading-snug">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: childZone.hex }}
                        aria-hidden="true"
                      />
                      <span className="hud-step-title font-semibold text-slate-100 truncate">
                        {formatShortDuration(child.duration)} {child.label}
                      </span>
                    </div>
                    <span className="hud-step-watts shrink-0 font-medium text-slate-200 tabular-nums">
                      <StepWattsLabel
                        powerLow={child.powerLow}
                        powerHigh={child.powerHigh}
                        ftp={ftp}
                        offsetPct={intensityOffsetPct}
                      />
                    </span>
                  </div>

                  {isChildActive && (
                    <div className="w-full h-2 rounded-full bg-slate-900 mt-1.5 overflow-hidden">
                      <div
                        className="h-full transition-[width] duration-300"
                        style={{
                          width: `${Math.round(currentStepProgress * 100)}%`,
                          backgroundColor: childZone.hex,
                        }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-1 h-full min-h-0">
      {/* Box 1: Top-Left Corner Session Stats Box (Time of Day, TSS, Calories, Elapsed, Remaining/Distance) */}
      <section
        className="neon-frame-cyan rounded-lg px-2 py-1.5 shrink-0 space-y-1"
        aria-label="Session Statistics"
      >
        <div className="flex items-center justify-between gap-2 pb-0.5">
          <span className="hud-stat-label font-semibold tracking-[0.05em] text-cyan-200">
            Time of Day
          </span>
          <span
            className="hud-stat-value font-extrabold tabular-nums text-white leading-none"
            data-testid="stats-clock"
          >
            {nowText}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <div
            className="hud-stat-value font-extrabold tabular-nums text-cyan-200 leading-tight whitespace-nowrap"
            data-testid="stats-tss"
          >
            {liveTss > 9.9 ? Math.ceil(liveTss) : liveTss.toFixed(1)}{' '}
            <span className="hud-step-meta font-semibold text-cyan-100/85">TSS</span>
          </div>
          <div
            className="hud-stat-value font-extrabold tabular-nums text-pink-200 leading-tight whitespace-nowrap text-right"
            data-testid="stats-calories"
          >
            {calories}
            <span className="hud-step-meta font-semibold text-pink-100/85">kcal</span>
          </div>
        </div>

        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="hud-stat-row font-semibold text-slate-200">
              Elapsed Time
            </span>
            <span
              className="hud-stat-row-val font-extrabold tabular-nums text-white"
              data-testid="stats-elapsed"
            >
              {formatClock(elapsedSec)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="hud-stat-row font-semibold text-slate-200">
              {isFreeRide ? 'Distance' : 'Remaining'}
            </span>
            <span
              className="hud-stat-row-val font-extrabold tabular-nums text-amber-200"
              data-testid="stats-remaining"
            >
              {isFreeRide ? `${(rideDistanceM / 1000).toFixed(2)} km` : formatClock(remainingTotal)}
            </span>
          </div>
        </div>
      </section>

      {/* Box 2: Free Ride Zone & ERG Control OR Scrollable Workout Steps (never shrinks when graph toggles) */}
      {isFreeRide ? (
        <section
          className="neon-frame-magenta rounded-lg p-1 flex-1 min-h-0 flex flex-col gap-1"
          aria-label="Free Ride Zone and ERG Target Control"
          data-testid="freeride-panel"
        >
          <div className="flex items-center justify-between gap-2 px-1 pb-1 border-b border-pink-500/30 shrink-0">
            <span className="hud-label-sm font-bold tracking-[0.06em] text-pink-200 uppercase">
              {freeRideGradeSimEnabled ? 'Grade Sim' : 'Free Ride Zone'}
            </span>
            <span className="hud-step-meta font-bold text-cyan-200 tabular-nums">
              {freeRideGradeSimEnabled ? 'SIM' : 'ERG'} {freeRideTargetWatts} W
            </span>
          </div>

          {/* Optional Grade Sim Toggle (follows real GPX climbs or rolling terrain slope) */}
          <button
            type="button"
            role="switch"
            aria-checked={freeRideGradeSimEnabled}
            onClick={toggleFreeRideGradeSim}
            data-testid="toggle-freeride-grade-sim"
            className={`w-full min-h-[40px] px-2 py-1.5 rounded-md border flex items-center justify-between gap-2 transition-colors shrink-0 ${
              freeRideGradeSimEnabled
                ? 'bg-amber-500/20 border-amber-300 text-amber-100 shadow-[0_0_10px_rgba(255,196,61,0.22)]'
                : 'bg-[#09071c] border-cyan-500/35 text-slate-200 hover:border-amber-300/60'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Mountain
                className={`w-3.5 h-3.5 shrink-0 ${
                  freeRideGradeSimEnabled ? 'text-amber-300' : 'text-cyan-300'
                }`}
              />
              <span className="text-left leading-tight min-w-0">
                <span className="block hud-step-meta font-bold uppercase tracking-wider truncate">
                  Grade Sim
                </span>
                <span className="block text-[10px] text-slate-300/85 truncate">
                  {activeGpsRoute?.hasElevation
                    ? `GPX slope · ${trainerDifficultyPct}% diff`
                    : `Terrain slope · ${trainerDifficultyPct}% diff`}
                </span>
              </span>
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-display font-extrabold uppercase shrink-0 ${
                freeRideGradeSimEnabled
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {freeRideGradeSimEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Mid-Range / Grade-Sim Trim ±5 W Adjuster */}
          <div className="rounded-md bg-[#09071c] border border-cyan-500/40 p-1.5 shrink-0 space-y-1">
            <div className="flex items-center justify-between hud-step-meta font-semibold text-slate-200">
              <span>
                {freeRideGradeSimEnabled
                  ? `Slope Trim (±${FREE_RIDE_WATT_STEP}W)`
                  : `Center (±${FREE_RIDE_WATT_STEP}W)`}
              </span>
              <button
                type="button"
                onClick={resetFreeRideOffset}
                className="text-cyan-200 hover:text-white flex items-center gap-1 font-semibold"
                aria-label="Reset wattage offset"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => adjustFreeRideWatts(-FREE_RIDE_WATT_STEP)}
                className="min-h-[48px] min-w-[58px] px-2 rounded-md bg-pink-500/18 border border-pink-300/70 text-pink-100 hover:bg-pink-500/30 hud-step-watts font-bold flex items-center justify-center gap-0.5 transition-colors"
                aria-label="Decrease Free Ride target by 5 watts"
                data-testid="panel-freeride-down"
              >
                <Minus className="w-3.5 h-3.5" />
                5W
              </button>

              <div className="flex flex-col items-center leading-tight min-w-0">
                <span
                  className="hud-stat-value font-extrabold tabular-nums text-white"
                  data-testid="panel-freeride-center"
                >
                  {freeRideGradeSimEnabled ? `${freeRideTargetWatts} W` : `${freeRideRange.centerWatts} W`}
                </span>
                <span className="hud-step-meta font-semibold tabular-nums text-cyan-200">
                  {(freeRideGradeSimEnabled ? freeRideOffsetWatts : freeRideRange.clampedOffsetWatts) >= 0 ? '+' : ''}
                  {freeRideGradeSimEnabled ? freeRideOffsetWatts : freeRideRange.clampedOffsetWatts} W
                </span>
              </div>

              <button
                type="button"
                onClick={() => adjustFreeRideWatts(FREE_RIDE_WATT_STEP)}
                className="min-h-[48px] min-w-[58px] px-2 rounded-md bg-cyan-500/18 border border-cyan-300/70 text-cyan-100 hover:bg-cyan-500/30 hud-step-watts font-bold flex items-center justify-center gap-0.5 transition-colors"
                aria-label="Increase Free Ride target by 5 watts"
                data-testid="panel-freeride-up"
              >
                <Plus className="w-3.5 h-3.5" />
                5W
              </button>
            </div>
          </div>

          {/* 7 Touch-Friendly Zone Selector Buttons */}
          <div className="synth-scroll flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
            {ALL_ZONES.map((z) => {
              const info = COGGAN_ZONES[z];
              const range = getZoneWattRange(z, ftp);
              const isSelected = freeRideZone === z;
              return (
                <button
                  key={z}
                  type="button"
                  onClick={() => {
                    setFreeRideZone(z);
                    onStepClick?.();
                  }}
                  className={`w-full min-h-[46px] px-1.5 py-1.5 rounded-md border text-left transition-colors flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-[#1a123d] border-2 text-white'
                      : 'bg-[#0d0b26]/90 border-slate-600/65 text-slate-100 hover:border-cyan-400/60'
                  }`}
                  style={
                    isSelected
                      ? { borderColor: info.hex, boxShadow: `0 0 10px ${info.hex}38` }
                      : undefined
                  }
                  aria-pressed={isSelected}
                  data-testid={`freeride-zone-${z}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-7 rounded-xs shrink-0"
                      style={{ backgroundColor: info.hex }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="hud-step-title font-bold leading-tight truncate">
                        {info.code} · {info.shortName}
                      </div>
                      <div className="hud-step-meta text-slate-200 leading-tight truncate">
                        {info.name}
                      </div>
                    </div>
                  </div>

                  <span className="hud-step-watts font-bold tabular-nums text-cyan-200 shrink-0">
                    {range.minWatts}–{range.maxWatts}W
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : (
        <section
          className="neon-frame-magenta rounded-lg p-1.5 flex-1 min-h-0 flex flex-col"
          aria-label="Workout Steps"
        >
          <div className="flex items-center justify-between gap-1.5 px-1 pb-1 mb-1 border-b border-pink-500/30 shrink-0">
            <span className="hud-label-sm font-bold tracking-[0.06em] text-pink-200 uppercase truncate">
              Workout Steps
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => extendCurrentStep(extendSecAmount)}
                className="min-h-[26px] px-1.5 rounded bg-cyan-500/18 border border-cyan-400/65 text-cyan-100 hover:bg-cyan-500/30 font-display text-[10px] font-bold uppercase tracking-wider transition-colors"
                aria-label={`Extend current step by ${extendSecAmount / 60} minutes`}
                title={`Extend current step ${extendLabel} (X)`}
                data-testid="btn-extend-step"
              >
                {extendLabel}
              </button>
              <span className="hud-step-meta font-semibold text-slate-200 tabular-nums">
                {currentStepIndex + 1} / {activeWorkout.timeline.length}
              </span>
            </div>
          </div>

          <div
            ref={stepsListRef}
            className="synth-scroll flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5"
            data-testid="workout-steps-list"
          >
            {activeWorkout.tree.map((node: WorkoutTreeNode) =>
              node.type === 'step' ? renderSingleStep(node) : renderRepeatGroup(node)
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export function LeftPanel() {
  const leftDrawerOpen = useAppStore((s) => s.leftDrawerOpen);
  const setLeftDrawerOpen = useAppStore((s) => s.setLeftDrawerOpen);
  const liveTss = useAppStore((s) => s.liveTss);
  const calories = useAppStore((s) => s.calories);
  const elapsedSec = useAppStore((s) => s.elapsedSec);

  return (
    <>
      {/* Desktop & 1146px Portrait Full Left Column (token-driven width for Standard / Large) */}
      <aside className="hidden md:flex flex-col hud-left-rail h-full min-h-0 shrink-0">
        <LeftPanelContent />
      </aside>

      {/* Narrow Screen 56px Collapsible Icon Rail */}
      <aside className="flex md:hidden flex-col items-center justify-between w-[56px] h-full shrink-0 neon-frame-cyan rounded-lg py-1 px-0.5">
        <button
          type="button"
          onClick={() => setLeftDrawerOpen(true)}
          className="w-11 h-11 rounded-md bg-cyan-500/15 border border-cyan-400/50 flex items-center justify-center text-cyan-300 hover:bg-cyan-500/25"
          aria-label="Open workout steps and stats drawer"
        >
          <PanelLeftOpen className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center gap-3 text-center">
          <div>
            <Clock className="w-4 h-4 mx-auto text-cyan-300" aria-hidden="true" />
            <div className="font-display text-[10px] tabular-nums text-slate-100 mt-0.5">
              {formatClock(elapsedSec)}
            </div>
          </div>
          <div>
            <Zap className="w-4 h-4 mx-auto text-amber-300" aria-hidden="true" />
            <div className="font-display text-[10px] tabular-nums text-amber-200 mt-0.5">
              {Math.round(liveTss)}
            </div>
          </div>
          <div>
            <Flame className="w-4 h-4 mx-auto text-pink-400" aria-hidden="true" />
            <div className="font-display text-[10px] tabular-nums text-pink-200 mt-0.5">
              {calories}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setLeftDrawerOpen(true)}
          className="w-11 h-11 rounded-md bg-pink-500/15 border border-pink-400/50 flex items-center justify-center text-pink-300 hover:bg-pink-500/25"
          aria-label="View workout steps"
        >
          <ListChecks className="w-5 h-5" />
        </button>
      </aside>

      {/* Narrow Screen Overlay Drawer */}
      {leftDrawerOpen && (
        <div
          className="fixed inset-0 z-40 md:hidden flex bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-label="Workout stats and steps"
        >
          <div className="w-[300px] max-w-[85vw] h-full bg-[#070516] p-3 flex flex-col gap-2 border-r border-cyan-400/60">
            <div className="flex items-center justify-between">
              <span className="font-display text-xs font-bold tracking-widest text-cyan-300 uppercase">
                Ride Panel
              </span>
              <button
                type="button"
                onClick={() => setLeftDrawerOpen(false)}
                className="w-12 h-12 rounded-md border border-cyan-400/40 flex items-center justify-center text-cyan-200"
                aria-label="Close ride panel"
              >
                <PanelLeftClose className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <LeftPanelContent onStepClick={() => setLeftDrawerOpen(false)} />
            </div>
          </div>
          <button
            type="button"
            className="flex-1 cursor-default"
            aria-label="Dismiss drawer"
            onClick={() => setLeftDrawerOpen(false)}
          />
        </div>
      )}
    </>
  );
}
