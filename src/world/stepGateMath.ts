export const MAX_VISIBLE_STEP_GATES = 4;
export const STEP_GATE_VISIBLE_FAR_Z = -255;
export const STEP_GATE_VISIBLE_NEAR_Z = 12;

export interface StepBoundaryLike {
  startTime: number;
}

export interface VisibleStepGate {
  boundaryIndex: number;
  boundaryTimeSec: number;
  z: number;
  timeToGateSec: number;
  strength: number;
}

/**
 * Extract sorted, deduplicated workout step-change timestamps strictly inside (0, totalDurationSec).
 * Step 0 (t = 0) is the workout start and totalDurationSec is the Finish Sign, so gates appear
 * at every intermediate transition between workout steps (including every HIIT on/off interval).
 */
export function extractWorkoutStepBoundaryTimes(
  steps: readonly StepBoundaryLike[],
  totalDurationSec: number
): number[] {
  if (!Array.isArray(steps) || steps.length <= 1 || totalDurationSec <= 0) {
    return [];
  }

  const out: number[] = [];
  for (let i = 1; i < steps.length; i++) {
    const t = steps[i].startTime;
    if (!Number.isFinite(t)) continue;
    if (t <= 0.5 || t >= totalDurationSec - 0.5) continue;
    if (out.length === 0 || Math.abs(t - out[out.length - 1]) > 0.25) {
      out.push(t);
    }
  }

  out.sort((a, b) => a - b);
  return out;
}

export function createVisibleStepGateBuffer(
  capacity: number = MAX_VISIBLE_STEP_GATES
): VisibleStepGate[] {
  const buf: VisibleStepGate[] = [];
  for (let i = 0; i < capacity; i++) {
    buf.push({
      boundaryIndex: -1,
      boundaryTimeSec: 0,
      z: -9999,
      timeToGateSec: 0,
      strength: 0,
    });
  }
  return buf;
}

/**
 * Compute up to `out.length` closest visible workout step gates along the road Z axis
 * (negative Z is ahead of cyclist, z = 0 is crossing the gate, positive Z is behind cyclist).
 * Mutates `out` in-place with zero allocations per frame.
 *
 * Returns the number of visible gates written into `out[0..count-1]`.
 */
export function computeVisibleStepGates(
  boundaryTimes: readonly number[],
  elapsedSec: number,
  speedMps: number,
  out: VisibleStepGate[],
  farZ: number = STEP_GATE_VISIBLE_FAR_Z,
  nearZ: number = STEP_GATE_VISIBLE_NEAR_Z
): number {
  const maxSlots = out.length;
  if (boundaryTimes.length === 0 || maxSlots === 0 || speedMps <= 0) {
    for (let i = 0; i < maxSlots; i++) {
      out[i].strength = 0;
      out[i].boundaryIndex = -1;
      out[i].z = -9999;
    }
    return 0;
  }

  // Binary search for first boundary whose Z is <= nearZ (i.e. timeToGateSec >= -nearZ / speedMps)
  const minTimeDelta = -nearZ / speedMps;
  const maxTimeDelta = -farZ / speedMps;
  const minBoundaryTime = elapsedSec + minTimeDelta;
  const maxBoundaryTime = elapsedSec + maxTimeDelta;

  let lo = 0;
  let hi = boundaryTimes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (boundaryTimes[mid] < minBoundaryTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  let count = 0;
  for (let idx = lo; idx < boundaryTimes.length && count < maxSlots; idx++) {
    const boundaryTime = boundaryTimes[idx];
    if (boundaryTime > maxBoundaryTime) break;

    const timeToGateSec = boundaryTime - elapsedSec;
    const z = -timeToGateSec * speedMps;
    if (z < farZ || z > nearZ) continue;

    // Smoothly fade in from far horizon and fade out gracefully behind the camera
    const farFade =
      z < farZ + 38 ? Math.max(0, Math.min(1, (z - farZ) / 38)) : 1;
    const nearFade =
      z > nearZ - 4.5 ? Math.max(0, Math.min(1, (nearZ - z) / 4.5)) : 1;
    // Slight luminous surge as the rider passes right through the gate threshold (z ~ 0)
    const crossingPulse = Math.exp(-((z * z) / 18)) * 0.35;
    const strength = Math.max(0, farFade * nearFade * (1 + crossingPulse));

    const slot = out[count];
    slot.boundaryIndex = idx;
    slot.boundaryTimeSec = boundaryTime;
    slot.z = z;
    slot.timeToGateSec = timeToGateSec;
    slot.strength = strength;
    count++;
  }

  for (let i = count; i < maxSlots; i++) {
    out[i].strength = 0;
    out[i].boundaryIndex = -1;
    out[i].z = -9999;
  }

  return count;
}
