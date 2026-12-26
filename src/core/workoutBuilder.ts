/**
 * Visual Workout Builder data model, Workout -> Draft converter, and standards-compliant
 * Zwift .ZWO XML serializer that round-trips cleanly through `parseZwoWorkout`.
 */

import { ParsedWorkout, parseZwoWorkout, WorkoutTreeNode } from './zwoParser';

export type BuilderBlockType =
  | 'warmup'
  | 'steady'
  | 'ramp'
  | 'intervals'
  | 'freeride'
  | 'cooldown';

export interface BuilderBlock {
  id: string;
  type: BuilderBlockType;
  label: string;
  /** Duration in seconds (used by warmup, steady, ramp, freeride, cooldown) */
  durationSec: number;
  /** Start / steady power in % FTP (e.g. 55, 88, 105) */
  powerLowPct: number;
  /** End power in % FTP (used by warmup, ramp, cooldown) */
  powerHighPct: number;
  /** Optional target cadence (RPM) */
  cadence?: number;
  /** Repeat count (used by intervals) */
  repeat: number;
  /** Work interval duration in seconds (used by intervals) */
  onDurationSec: number;
  /** Recovery interval duration in seconds (used by intervals) */
  offDurationSec: number;
  /** Work interval power in % FTP (used by intervals) */
  onPowerPct: number;
  /** Recovery interval power in % FTP (used by intervals) */
  offPowerPct: number;
}

export interface WorkoutBuilderDraft {
  /** Existing custom workout ID when editing; undefined when creating a new workout */
  id?: string;
  name: string;
  author: string;
  description: string;
  folderPath: string;
  tags: string[];
  blocks: BuilderBlock[];
}

let blockIdCounter = 1;

export function createBlockId(): string {
  blockIdCounter += 1;
  return `blk-${Date.now().toString(36)}-${blockIdCounter}`;
}

export function createBuilderBlock(type: BuilderBlockType): BuilderBlock {
  const base: BuilderBlock = {
    id: createBlockId(),
    type,
    label: '',
    durationSec: 300,
    powerLowPct: 75,
    powerHighPct: 75,
    repeat: 4,
    onDurationSec: 180,
    offDurationSec: 120,
    onPowerPct: 105,
    offPowerPct: 55,
  };

  switch (type) {
    case 'warmup':
      return { ...base, label: 'Warmup', durationSec: 300, powerLowPct: 50, powerHighPct: 75 };
    case 'steady':
      return { ...base, label: 'Sweet Spot', durationSec: 480, powerLowPct: 90, powerHighPct: 90 };
    case 'ramp':
      return { ...base, label: 'Threshold Ramp', durationSec: 300, powerLowPct: 80, powerHighPct: 105 };
    case 'intervals':
      return {
        ...base,
        label: 'VO2 Intervals',
        repeat: 4,
        onDurationSec: 180,
        offDurationSec: 120,
        onPowerPct: 112,
        offPowerPct: 55,
      };
    case 'freeride':
      return { ...base, label: 'Free Ride', durationSec: 300, powerLowPct: 65, powerHighPct: 65 };
    case 'cooldown':
      return { ...base, label: 'Cooldown', durationSec: 300, powerLowPct: 65, powerHighPct: 45 };
  }
}

export function createDefaultBuilderDraft(folderPath = ''): WorkoutBuilderDraft {
  return {
    name: 'Custom Neon Intervals',
    author: 'Rider',
    description: 'Custom structured ERG workout created in Endless Cycling.',
    folderPath,
    tags: ['Custom'],
    blocks: [
      createBuilderBlock('warmup'),
      {
        ...createBuilderBlock('intervals'),
        label: 'Threshold Repeats',
        repeat: 3,
        onDurationSec: 240,
        offDurationSec: 120,
        onPowerPct: 96,
        offPowerPct: 55,
      },
      createBuilderBlock('steady'),
      createBuilderBlock('cooldown'),
    ],
  };
}

/**
 * Convert an existing ParsedWorkout into an editable WorkoutBuilderDraft.
 * When `cloneAsNew` is true (e.g. cloning a built-in workout), drops `id` and appends " (Custom)".
 */
export function workoutToBuilderDraft(
  workout: ParsedWorkout,
  cloneAsNew = false
): WorkoutBuilderDraft {
  const blocks: BuilderBlock[] = workout.tree.map((node: WorkoutTreeNode): BuilderBlock => {
    if (node.type === 'group') {
      const onChild = node.childrenTemplate[0];
      const offChild = node.childrenTemplate[1] ?? onChild;
      return {
        id: createBlockId(),
        type: 'intervals',
        label: node.label || 'Intervals',
        durationSec: node.totalDuration,
        powerLowPct: Math.round((onChild?.powerLow ?? 1.0) * 100),
        powerHighPct: Math.round((offChild?.powerLow ?? 0.55) * 100),
        cadence: onChild?.cadenceTarget,
        repeat: Math.max(1, node.repeat),
        onDurationSec: Math.max(10, Math.round(onChild?.duration ?? 60)),
        offDurationSec: Math.max(10, Math.round(offChild?.duration ?? 60)),
        onPowerPct: Math.max(25, Math.min(250, Math.round((onChild?.powerLow ?? 1.05) * 100))),
        offPowerPct: Math.max(25, Math.min(250, Math.round((offChild?.powerLow ?? 0.55) * 100))),
      };
    }

    const lowPct = Math.max(25, Math.min(250, Math.round(node.powerLow * 100)));
    const highPct = Math.max(25, Math.min(250, Math.round(node.powerHigh * 100)));
    const type: BuilderBlockType =
      node.kind === 'warmup'
        ? 'warmup'
        : node.kind === 'cooldown'
          ? 'cooldown'
          : node.kind === 'ramp'
            ? 'ramp'
            : node.kind === 'freeride'
              ? 'freeride'
              : 'steady';

    return {
      id: createBlockId(),
      type,
      label: node.label || node.kind,
      durationSec: Math.max(10, Math.round(node.duration)),
      powerLowPct: lowPct,
      powerHighPct: type === 'steady' || type === 'freeride' ? lowPct : highPct,
      cadence: node.cadenceTarget,
      repeat: 4,
      onDurationSec: 180,
      offDurationSec: 120,
      onPowerPct: 105,
      offPowerPct: 55,
    };
  });

  return {
    id: cloneAsNew || !workout.isCustom ? undefined : workout.id,
    name: cloneAsNew ? `${workout.name} (Custom)` : workout.name,
    author: workout.author || 'Rider',
    description: workout.description || '',
    folderPath: workout.folderPath || '',
    tags: workout.tags.length > 0 ? [...workout.tags] : ['Custom'],
    blocks: blocks.length > 0 ? blocks : [createBuilderBlock('steady')],
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pctToFrac(pct: number): string {
  const clamped = Math.max(25, Math.min(250, Number.isFinite(pct) ? pct : 65));
  return (clamped / 100).toFixed(3);
}

/**
 * Serialize a WorkoutBuilderDraft into valid Zwift .ZWO XML.
 */
export function serializeBuilderDraftToZwo(draft: WorkoutBuilderDraft): string {
  const safeName = (draft.name || 'Custom Workout').trim() || 'Custom Workout';
  const safeAuthor = (draft.author || 'Rider').trim() || 'Rider';
  const safeDesc = (draft.description || '').trim();
  const cleanTags = Array.from(
    new Set(draft.tags.map((t) => t.trim()).filter((t) => t.length > 0))
  );

  const tagBlock =
    cleanTags.length > 0
      ? `  <tags>\n${cleanTags.map((t) => `    <tag name="${escapeXml(t)}" />`).join('\n')}\n  </tags>`
      : '  <tags />';

  const blocks = draft.blocks.length > 0 ? draft.blocks : [createBuilderBlock('steady')];
  const workoutLines = blocks.map((b) => {
    const cadAttr =
      typeof b.cadence === 'number' && Number.isFinite(b.cadence) && b.cadence >= 40 && b.cadence <= 140
        ? ` Cadence="${Math.round(b.cadence)}"`
        : '';
    const nameAttr = b.label.trim() ? ` Name="${escapeXml(b.label.trim())}"` : '';

    switch (b.type) {
      case 'warmup':
        return `    <Warmup Duration="${Math.max(10, Math.round(b.durationSec))}" PowerLow="${pctToFrac(b.powerLowPct)}" PowerHigh="${pctToFrac(b.powerHighPct)}"${cadAttr}${nameAttr} />`;
      case 'cooldown':
        return `    <Cooldown Duration="${Math.max(10, Math.round(b.durationSec))}" PowerLow="${pctToFrac(b.powerLowPct)}" PowerHigh="${pctToFrac(b.powerHighPct)}"${cadAttr}${nameAttr} />`;
      case 'ramp':
        return `    <Ramp Duration="${Math.max(10, Math.round(b.durationSec))}" PowerLow="${pctToFrac(b.powerLowPct)}" PowerHigh="${pctToFrac(b.powerHighPct)}"${cadAttr}${nameAttr} />`;
      case 'freeride':
        return `    <FreeRide Duration="${Math.max(10, Math.round(b.durationSec))}" FlatRoad="1"${cadAttr}${nameAttr} />`;
      case 'intervals':
        return `    <IntervalsT Repeat="${Math.max(1, Math.min(40, Math.round(b.repeat)))}" OnDuration="${Math.max(10, Math.round(b.onDurationSec))}" OffDuration="${Math.max(10, Math.round(b.offDurationSec))}" OnPower="${pctToFrac(b.onPowerPct)}" OffPower="${pctToFrac(b.offPowerPct)}"${cadAttr}${nameAttr} />`;
      case 'steady':
      default:
        return `    <SteadyState Duration="${Math.max(10, Math.round(b.durationSec))}" Power="${pctToFrac(b.powerLowPct)}"${cadAttr}${nameAttr} />`;
    }
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>${escapeXml(safeAuthor)}</author>
  <name>${escapeXml(safeName)}</name>
  <description>${escapeXml(safeDesc)}</description>
  <sportType>bike</sportType>
${tagBlock}
  <workout>
${workoutLines.join('\n')}
  </workout>
</workout_file>`;
}

/**
 * Compile a WorkoutBuilderDraft directly into a live ParsedWorkout using `parseZwoWorkout`.
 */
export function compileBuilderDraftToWorkout(
  draft: WorkoutBuilderDraft,
  forcedId?: string
): ParsedWorkout {
  const xml = serializeBuilderDraftToZwo(draft);
  const slug = (draft.name || 'custom-workout')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const id = forcedId || draft.id || `custom-builder-${slug || 'workout'}-${Date.now().toString(36)}`;
  return parseZwoWorkout(xml, id, {
    folderPath: draft.folderPath,
    isCustom: true,
    fallbackName: draft.name || 'Custom Workout',
  });
}

export function getBlockTotalDurationSec(block: BuilderBlock): number {
  if (block.type === 'intervals') {
    return (
      Math.max(1, Math.round(block.repeat)) *
      (Math.max(10, Math.round(block.onDurationSec)) + Math.max(10, Math.round(block.offDurationSec)))
    );
  }
  return Math.max(10, Math.round(block.durationSec));
}
