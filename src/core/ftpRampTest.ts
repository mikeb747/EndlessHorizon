/**
 * Dedicated Standard FTP Ramp Test workout builder & Auto-FTP calculator.
 *
 * Protocol:
 * - 5 min warmup at 100 W
 * - 1-minute steps starting at 100 W, increasing by exact +20 W every minute
 *   (100, 120, 140, ..., 600 W) until rider exhaustion
 * - 5 min easy cooldown at 100 W (if reached)
 * - Auto-FTP formula: 75% of the rider's highest 60-second rolling average power
 */

import { ParsedWorkout, parseZwoWorkout } from './zwoParser';

export const FTP_RAMP_TEST_ID = 'ftp-ramp-test';
export const RAMP_START_WATTS = 100;
export const RAMP_STEP_WATTS = 20;
export const RAMP_STEP_DURATION_SEC = 60;
export const RAMP_WARMUP_DURATION_SEC = 300;
export const RAMP_COOLDOWN_DURATION_SEC = 300;
export const RAMP_STEP_COUNT = 26; // 100 W -> 600 W in +20 W steps

export interface RampTestResult {
  validTest: boolean;
  hasFullMinute: boolean;
  best1MinPower: number;
  estimatedFtp: number;
  currentFtp: number;
  deltaWatts: number;
  peakInstantPower: number;
  highestStepWatts: number;
  riddenDurationSec: number;
}

export function isFtpRampTestWorkout(workoutId: string | null | undefined): boolean {
  return workoutId === FTP_RAMP_TEST_ID;
}

/**
 * Build a first-class ParsedWorkout for the Standard FTP Ramp Test (+20 W / min)
 * calibrated against the rider's current FTP so every step hits exact absolute wattages
 * (100 W, 120 W, 140 W, ..., 600 W).
 */
export function buildFtpRampTestWorkout(currentFtp: number): ParsedWorkout {
  const safeFtp = Math.max(80, Math.min(600, Math.round(currentFtp || 250)));
  const frac = (watts: number) => (watts / safeFtp).toFixed(5);

  const stepLines: string[] = [
    `    <SteadyState Duration="${RAMP_WARMUP_DURATION_SEC}" Power="${frac(RAMP_START_WATTS)}" Name="Warmup · 100 W" />`,
  ];

  for (let i = 0; i < RAMP_STEP_COUNT; i++) {
    const stepWatts = RAMP_START_WATTS + i * RAMP_STEP_WATTS;
    stepLines.push(
      `    <SteadyState Duration="${RAMP_STEP_DURATION_SEC}" Power="${frac(stepWatts)}" Name="Ramp Step ${i + 1} · ${stepWatts} W" />`
    );
  }

  stepLines.push(
    `    <Cooldown Duration="${RAMP_COOLDOWN_DURATION_SEC}" PowerLow="${frac(RAMP_START_WATTS)}" PowerHigh="${frac(80)}" Name="Cooldown" />`
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>Endless Cycling</author>
  <name>FTP Ramp Test (+20W/min)</name>
  <description>Standard indoor FTP Ramp Test: 5 min warmup at 100 W, then +20 W every minute until exhaustion. Press End when you can no longer hold the target power to calculate your FTP (75% of your best 1-minute power).</description>
  <sportType>bike</sportType>
  <tags>
    <tag name="FTP Test" />
    <tag name="Ramp Test" />
  </tags>
  <workout>
${stepLines.join('\n')}
  </workout>
</workout_file>`;

  return parseZwoWorkout(xml, FTP_RAMP_TEST_ID, {
    folderPath: '',
    isCustom: false,
    fallbackName: 'FTP Ramp Test (+20W/min)',
  });
}

/**
 * Calculate FTP from a completed or rider-stopped FTP Ramp Test session using
 * the standard 75% of peak 60-second average power formula.
 */
export function calculateRampTestFtp(
  samples: readonly { elapsedSec?: number; power: number }[],
  currentFtp: number
): RampTestResult {
  const safeCurrentFtp = Math.max(80, Math.min(600, Math.round(currentFtp || 250)));
  const n = samples.length;

  if (n === 0) {
    return {
      validTest: false,
      hasFullMinute: false,
      best1MinPower: 0,
      estimatedFtp: safeCurrentFtp,
      currentFtp: safeCurrentFtp,
      deltaWatts: 0,
      peakInstantPower: 0,
      highestStepWatts: RAMP_START_WATTS,
      riddenDurationSec: 0,
    };
  }

  let peakInstantPower = 0;
  const powers = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = Number.isFinite(samples[i].power) ? Math.max(0, samples[i].power) : 0;
    powers[i] = p;
    if (p > peakInstantPower) peakInstantPower = p;
  }

  const windowSize = 60;
  const hasFullMinute = n >= windowSize;
  let bestWindowAvg = 0;

  if (hasFullMinute) {
    let runningSum = 0;
    for (let i = 0; i < windowSize; i++) {
      runningSum += powers[i];
    }
    bestWindowAvg = runningSum / windowSize;
    for (let i = windowSize; i < n; i++) {
      runningSum += powers[i] - powers[i - windowSize];
      const avg = runningSum / windowSize;
      if (avg > bestWindowAvg) bestWindowAvg = avg;
    }
  } else {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += powers[i];
    bestWindowAvg = sum / n;
  }

  const best1MinPower = Math.round(bestWindowAvg);
  const rawEstimatedFtp = Math.round(bestWindowAvg * 0.75);
  const estimatedFtp = Math.max(80, Math.min(600, rawEstimatedFtp));
  const highestStepWatts = Math.max(
    RAMP_START_WATTS,
    Math.floor(best1MinPower / RAMP_STEP_WATTS) * RAMP_STEP_WATTS
  );
  const validTest = hasFullMinute && best1MinPower >= 80;

  return {
    validTest,
    hasFullMinute,
    best1MinPower,
    estimatedFtp: validTest ? estimatedFtp : safeCurrentFtp,
    currentFtp: safeCurrentFtp,
    deltaWatts: validTest ? estimatedFtp - safeCurrentFtp : 0,
    peakInstantPower: Math.round(peakInstantPower),
    highestStepWatts,
    riddenDurationSec: n,
  };
}
