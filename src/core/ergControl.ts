/**
 * Live Smart Trainer ERG control intelligence:
 * - Spiral-of-Death low-cadence protection (eases ERG torque when cadence stalls < 45 RPM)
 * - Soft Step Power Ramp (smooth 2.5 s upward ramp on large step jumps >= 35 W)
 * - Closed-loop PowerMatch (syncs trainer ERG target to an external BLE power meter)
 * - Trainer Difficulty % scaling for native FTMS Grade Simulation (0x11)
 * - Live Workout Step Extension (+1 min / +5 min warmup, cooldown, or active interval)
 */

import { FlattenedStep, ParsedWorkout, WorkoutTreeNode } from './zwoParser';

export const SPIRAL_LOW_CADENCE_RPM = 45;
export const SPIRAL_RECOVER_CADENCE_RPM = 58;
export const SPIRAL_TRIGGER_SEC = 3.0;
export const SPIRAL_MIN_TARGET_WATTS = 120;
export const SPIRAL_EASE_FACTOR = 0.55;
export const SPIRAL_FLOOR_WATTS = 85;

export const SOFT_RAMP_THRESHOLD_WATTS = 35;
export const SOFT_RAMP_DURATION_SEC = 2.5;

export const POWERMATCH_MIN_WATTS = 40;
export const POWERMATCH_MIN_CADENCE_RPM = 40;
export const POWERMATCH_DEADBAND_WATTS = 3;
export const POWERMATCH_MAX_OFFSET_WATTS = 60;
export const POWERMATCH_EMA_ALPHA = 0.22;

export interface ErgControlStepInput {
  desiredTargetWatts: number;
  cadenceRpm: number;
  dtSec: number;
  spiralProtectionEnabled: boolean;
  softRampEnabled: boolean;
}

export interface ErgControlStepResult {
  commandedWatts: number;
  spiralEasingActive: boolean;
  softRampActive: boolean;
}

export class ErgSpiralAndRampController {
  private lowCadenceSec = 0;
  private spiralActive = false;
  private lastDesiredTarget = 0;
  private rampStartWatts = 0;
  private rampEndWatts = 0;
  private rampElapsedSec = 0;
  private rampDurationSec = 0;
  private lastCommandedWatts = 0;

  reset(initialTargetWatts = 0): void {
    const safe = Math.max(0, Math.round(initialTargetWatts));
    this.lowCadenceSec = 0;
    this.spiralActive = false;
    this.lastDesiredTarget = safe;
    this.rampStartWatts = safe;
    this.rampEndWatts = safe;
    this.rampElapsedSec = 0;
    this.rampDurationSec = 0;
    this.lastCommandedWatts = safe;
  }

  isSpiralEasingActive(): boolean {
    return this.spiralActive;
  }

  step(input: ErgControlStepInput): ErgControlStepResult {
    const dt = Number.isFinite(input.dtSec) ? Math.max(0, Math.min(5, input.dtSec)) : 0;
    const desired = Math.max(0, Math.round(input.desiredTargetWatts));
    const cadence = Number.isFinite(input.cadenceRpm) ? Math.max(0, input.cadenceRpm) : 0;

    // 1) Evaluate Spiral-of-Death low-cadence protection
    if (!input.spiralProtectionEnabled || desired < SPIRAL_MIN_TARGET_WATTS) {
      if (this.spiralActive) {
        this.spiralActive = false;
        this.lowCadenceSec = 0;
      } else {
        this.lowCadenceSec = 0;
      }
    } else if (!this.spiralActive) {
      if (cadence > 0 && cadence < SPIRAL_LOW_CADENCE_RPM) {
        this.lowCadenceSec += dt;
        if (this.lowCadenceSec >= SPIRAL_TRIGGER_SEC) {
          this.spiralActive = true;
          this.rampDurationSec = 0;
        }
      } else {
        this.lowCadenceSec = Math.max(0, this.lowCadenceSec - dt * 2);
      }
    } else {
      // Currently easing resistance until rider spins back up >= 58 RPM
      if (cadence >= SPIRAL_RECOVER_CADENCE_RPM) {
        this.spiralActive = false;
        this.lowCadenceSec = 0;
        // Smooth 3-second recovery ramp back to full target power
        const fromWatts = Math.max(SPIRAL_FLOOR_WATTS, this.lastCommandedWatts);
        if (desired - fromWatts >= 15) {
          this.rampStartWatts = fromWatts;
          this.rampEndWatts = desired;
          this.rampElapsedSec = 0;
          this.rampDurationSec = 3.0;
        }
      }
    }

    if (this.spiralActive) {
      const easedWatts = Math.max(
        SPIRAL_FLOOR_WATTS,
        Math.min(desired, Math.round(desired * SPIRAL_EASE_FACTOR))
      );
      this.lastDesiredTarget = desired;
      this.lastCommandedWatts = easedWatts;
      return {
        commandedWatts: easedWatts,
        spiralEasingActive: true,
        softRampActive: false,
      };
    }

    // 2) Evaluate Soft Step Power Ramp on big upward jumps (>= 35 W)
    if (input.softRampEnabled) {
      const jumpUp = desired - this.lastDesiredTarget;
      if (this.lastDesiredTarget > 0 && jumpUp >= SOFT_RAMP_THRESHOLD_WATTS) {
        this.rampStartWatts =
          this.lastCommandedWatts > 0 ? this.lastCommandedWatts : this.lastDesiredTarget;
        this.rampEndWatts = desired;
        this.rampElapsedSec = 0;
        this.rampDurationSec = SOFT_RAMP_DURATION_SEC;
      } else if (this.rampDurationSec > 0 && desired < this.rampEndWatts) {
        // Step dropped down mid-ramp -> cancel ramp immediately so recovery feels instant
        this.rampDurationSec = 0;
      } else if (this.rampDurationSec > 0 && desired > this.rampEndWatts) {
        this.rampEndWatts = desired;
      }
    } else {
      this.rampDurationSec = 0;
    }

    this.lastDesiredTarget = desired;

    if (this.rampDurationSec > 0) {
      this.rampElapsedSec += dt;
      const t = Math.max(0, Math.min(1, this.rampElapsedSec / this.rampDurationSec));
      const ramped = Math.round(
        this.rampStartWatts + (this.rampEndWatts - this.rampStartWatts) * t
      );
      const stillRamping = t < 1;
      if (!stillRamping) {
        this.rampDurationSec = 0;
      }
      this.lastCommandedWatts = ramped;
      return {
        commandedWatts: ramped,
        spiralEasingActive: false,
        softRampActive: stillRamping,
      };
    }

    this.lastCommandedWatts = desired;
    return {
      commandedWatts: desired,
      spiralEasingActive: false,
      softRampActive: false,
    };
  }
}

export class PowerMatchController {
  private offsetWatts = 0;
  private active = false;

  reset(): void {
    this.offsetWatts = 0;
    this.active = false;
  }

  getOffsetWatts(): number {
    return Math.round(this.offsetWatts);
  }

  isActive(): boolean {
    return this.active;
  }

  /**
   * Update closed-loop PowerMatch offset from live smart trainer vs external power meter readings.
   * Positive offset means trainer over-reports power relative to external power meter, so
   * we command the trainer slightly higher to hit exact power on the external power meter.
   */
  update(params: {
    enabled: boolean;
    externalConnected: boolean;
    externalPowerW: number;
    trainerPowerW: number;
    cadenceRpm: number;
  }): number {
    if (!params.enabled || !params.externalConnected) {
      this.offsetWatts = 0;
      this.active = false;
      return 0;
    }

    this.active = true;
    if (
      params.externalPowerW < POWERMATCH_MIN_WATTS ||
      params.trainerPowerW < POWERMATCH_MIN_WATTS ||
      params.cadenceRpm < POWERMATCH_MIN_CADENCE_RPM
    ) {
      return Math.round(this.offsetWatts);
    }

    const rawError = params.trainerPowerW - params.externalPowerW;
    if (Math.abs(rawError) <= POWERMATCH_DEADBAND_WATTS) {
      return Math.round(this.offsetWatts);
    }

    const clampedSample = Math.max(
      -POWERMATCH_MAX_OFFSET_WATTS,
      Math.min(POWERMATCH_MAX_OFFSET_WATTS, rawError)
    );
    this.offsetWatts += (clampedSample - this.offsetWatts) * POWERMATCH_EMA_ALPHA;
    this.offsetWatts = Math.max(
      -POWERMATCH_MAX_OFFSET_WATTS,
      Math.min(POWERMATCH_MAX_OFFSET_WATTS, this.offsetWatts)
    );
    return Math.round(this.offsetWatts);
  }

  applyToTarget(targetWatts: number): number {
    if (!this.active) return Math.max(0, Math.round(targetWatts));
    return Math.max(30, Math.min(2000, Math.round(targetWatts + this.offsetWatts)));
  }
}

/**
 * Scale virtual road grade (%) by the rider's Trainer Difficulty setting (0..100%).
 * Follows standard indoor cycling convention: uphill scales linearly with difficulty;
 * downhill scales at 50% of difficulty so riders don't spin out on fast descents.
 */
export function scaleGradeByTrainerDifficulty(
  gradePct: number,
  trainerDifficultyPct: number
): number {
  const safeGrade = Number.isFinite(gradePct) ? Math.max(-25, Math.min(25, gradePct)) : 0;
  const diff = Number.isFinite(trainerDifficultyPct)
    ? Math.max(0, Math.min(100, trainerDifficultyPct)) / 100
    : 0.5;
  const scaled = safeGrade >= 0 ? safeGrade * diff : safeGrade * diff * 0.5;
  return Math.round(scaled * 100) / 100;
}

/**
 * Immutably extend a single step in a ParsedWorkout by `extraSec` seconds, shifting all
 * downstream step start/end timestamps, totalDuration, and matching tree node durations.
 */
export function extendWorkoutStep(
  workout: ParsedWorkout,
  stepIndex: number,
  extraSec: number
): ParsedWorkout {
  const delta = Math.max(15, Math.min(1800, Math.round(extraSec)));
  if (stepIndex < 0 || stepIndex >= workout.timeline.length) {
    return workout;
  }

  const nextTimeline: FlattenedStep[] = workout.timeline.map((step, idx) => {
    if (idx < stepIndex) return step;
    if (idx === stepIndex) {
      return {
        ...step,
        duration: step.duration + delta,
        endTime: step.endTime + delta,
      };
    }
    return {
      ...step,
      startTime: step.startTime + delta,
      endTime: step.endTime + delta,
    };
  });

  const nextTree: WorkoutTreeNode[] = workout.tree.map((node) => {
    if (node.type === 'step') {
      if (node.stepIndex !== stepIndex) return node;
      return {
        ...node,
        duration: node.duration + delta,
      };
    }
    if (stepIndex >= node.firstStepIndex && stepIndex <= node.lastStepIndex) {
      return {
        ...node,
        totalDuration: node.totalDuration + delta,
      };
    }
    return node;
  });

  return {
    ...workout,
    totalDuration: workout.totalDuration + delta,
    timeline: nextTimeline,
    tree: nextTree,
  };
}
