import { BUILT_IN_WORKOUTS } from './builtInWorkouts';
import { parseWorkoutFilesMap } from './workoutLibrary';
import { ParsedWorkout } from './zwoParser';

/**
 * Automatically bundles every .zwo workout file inside `/workouts/` and any nested
 * sub-folders (e.g. `/workouts/TTTuneUp/*.zwo`, `/workouts/vo2/*.zwo`) at build time.
 * Adding more `.zwo` files or folders under `/workouts/` in GitHub is picked up automatically.
 */
let rawRepoZwoFiles: Record<string, string> = {};
try {
  rawRepoZwoFiles = import.meta.glob('/workouts/**/*.zwo', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
} catch {
  // Running outside Vite (e.g. Node unit test runner via tsx)
  rawRepoZwoFiles = {};
}

export const REPO_WORKOUTS: ParsedWorkout[] = parseWorkoutFilesMap(rawRepoZwoFiles, 'repo');

export const DEFAULT_LIBRARY_WORKOUTS: ParsedWorkout[] = [
  ...BUILT_IN_WORKOUTS,
  ...REPO_WORKOUTS,
];
