import { ParsedWorkout, parseZwoWorkout } from './zwoParser';

export interface FolderBreadcrumb {
  name: string;
  path: string;
}

export interface WorkoutFolderSummary {
  name: string;
  path: string;
  workoutCount: number;
  directWorkoutCount: number;
  subfolderCount: number;
}

export interface FolderListing {
  currentPath: string;
  subfolders: WorkoutFolderSummary[];
  workouts: ParsedWorkout[];
}

export interface LibraryFilterResult {
  currentPath: string;
  isSearching: boolean;
  subfolders: WorkoutFolderSummary[];
  workouts: ParsedWorkout[];
}

/**
 * Normalize a relative folder path (e.g. "\\TTTuneUp//Week 1/" -> "TTTuneUp/Week 1", root -> "").
 */
export function normalizeFolderPath(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

/**
 * Build clickable breadcrumb trail for a folder path.
 */
export function getFolderBreadcrumbs(folderPath: string): FolderBreadcrumb[] {
  const clean = normalizeFolderPath(folderPath);
  const crumbs: FolderBreadcrumb[] = [{ name: 'All Folders', path: '' }];
  if (!clean) return crumbs;
  const parts = clean.split('/');
  let acc = '';
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    crumbs.push({ name: part, path: acc });
  }
  return crumbs;
}

/**
 * Return parent folder path (or '' when already at root).
 */
export function getParentFolderPath(folderPath: string): string {
  const clean = normalizeFolderPath(folderPath);
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

/**
 * Derive a deterministic workout ID, normalized folderPath, and readable fallback name
 * from a repository or uploaded relative path such as "/workouts/TTTuneUp/30_30_Anaerobic__1.zwo".
 */
export function deriveWorkoutMetaFromRelativePath(
  rawPath: string,
  idPrefix: 'repo' | 'custom' = 'repo'
): { id: string; folderPath: string; fallbackName: string } {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const withoutWorkoutsPrefix = cleaned.replace(/^workouts\//i, '');
  const parts = withoutWorkoutsPrefix
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');

  const fileName = parts.pop() || 'workout.zwo';
  const folderPath = parts.join('/');
  const stem = fileName.replace(/\.zwo$/i, '').replace(/\.xml$/i, '');
  const fallbackName = stem.replace(/__+/g, ' #').replace(/[_-]+/g, ' ').trim() || 'Workout';

  const slugSource = (folderPath ? `${folderPath}/${stem}` : stem).toLowerCase();
  const slug = slugSource
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);

  return {
    id: `${idPrefix}-${slug || 'workout'}`,
    folderPath,
    fallbackName,
  };
}

/**
 * Parse a map of `{ relativePath: rawXml }` into ParsedWorkout objects with folderPath preserved.
 */
export function parseWorkoutFilesMap(
  filesMap: Record<string, string>,
  idPrefix: 'repo' | 'custom' = 'repo'
): ParsedWorkout[] {
  const parsed: ParsedWorkout[] = [];
  const entries = Object.entries(filesMap).sort(([a], [b]) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  for (const [relPath, xml] of entries) {
    if (!xml || !xml.trim()) continue;
    const meta = deriveWorkoutMetaFromRelativePath(relPath, idPrefix);
    try {
      const w = parseZwoWorkout(xml, meta.id, {
        folderPath: meta.folderPath,
        isCustom: idPrefix === 'custom',
        fallbackName: meta.fallbackName,
      });
      if (w.timeline.length > 0 && w.totalDuration > 0) {
        parsed.push(w);
      }
    } catch {
      // Skip invalid XML files safely without breaking library loading
    }
  }

  return parsed;
}

/**
 * Return ONLY immediate child sub-folders and direct workouts inside `currentFolderPath`.
 * Workouts inside sub-folders are never leaked into parent folders.
 */
export function getFolderListing(
  workouts: readonly ParsedWorkout[],
  currentFolderPath: string,
  extraFolders: readonly string[] = []
): FolderListing {
  const current = normalizeFolderPath(currentFolderPath);
  const prefix = current ? `${current}/` : '';

  const directWorkouts: ParsedWorkout[] = [];
  const childFolderMap = new Map<
    string,
    {
      name: string;
      path: string;
      workoutCount: number;
      directWorkoutCount: number;
      childSubfolders: Set<string>;
    }
  >();

  const ensureChildFolder = (childName: string) => {
    const childPath = current ? `${current}/${childName}` : childName;
    let entry = childFolderMap.get(childPath);
    if (!entry) {
      entry = {
        name: childName,
        path: childPath,
        workoutCount: 0,
        directWorkoutCount: 0,
        childSubfolders: new Set<string>(),
      };
      childFolderMap.set(childPath, entry);
    }
    return entry;
  };

  for (const w of workouts) {
    const wFolder = normalizeFolderPath(w.folderPath);
    if (wFolder === current) {
      directWorkouts.push(w);
      continue;
    }

    if (current === '' ? wFolder.length > 0 : wFolder.startsWith(prefix)) {
      const remainder = current === '' ? wFolder : wFolder.slice(prefix.length);
      const segments = remainder.split('/');
      const childName = segments[0];
      if (!childName) continue;
      const entry = ensureChildFolder(childName);
      entry.workoutCount += 1;
      if (segments.length === 1) {
        entry.directWorkoutCount += 1;
      } else {
        entry.childSubfolders.add(segments[1]);
      }
    }
  }

  for (const rawExtra of extraFolders) {
    const extra = normalizeFolderPath(rawExtra);
    if (!extra || extra === current) continue;
    if (current === '' ? extra.length > 0 : extra.startsWith(prefix)) {
      const remainder = current === '' ? extra : extra.slice(prefix.length);
      const segments = remainder.split('/');
      const childName = segments[0];
      if (!childName) continue;
      const entry = ensureChildFolder(childName);
      if (segments.length > 1) {
        entry.childSubfolders.add(segments[1]);
      }
    }
  }

  const subfolders: WorkoutFolderSummary[] = Array.from(childFolderMap.values())
    .map((e) => ({
      name: e.name,
      path: e.path,
      workoutCount: e.workoutCount,
      directWorkoutCount: e.directWorkoutCount,
      subfolderCount: e.childSubfolders.size,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  return {
    currentPath: current,
    subfolders,
    workouts: directWorkouts,
  };
}

/**
 * Filter library view for the current folder.
 * - Normal browse (no query & tag === 'All'): strict folder view (sub-folders + direct workouts only).
 * - Tag filter only: filters direct workouts in current folder (keeping folder isolation).
 * - Text search query: searches matching sub-folders and workouts within current folder subtree.
 */
export function filterWorkoutsForLibrary(
  workouts: readonly ParsedWorkout[],
  options: {
    currentFolderPath: string;
    query: string;
    selectedTag: string;
    extraFolders?: readonly string[];
  }
): LibraryFilterResult {
  const current = normalizeFolderPath(options.currentFolderPath);
  const q = options.query.trim().toLowerCase();
  const tag = options.selectedTag;
  const listing = getFolderListing(workouts, current, options.extraFolders ?? []);

  const matchesTag = (w: ParsedWorkout) => tag === 'All' || w.tags.includes(tag);
  const matchesQuery = (w: ParsedWorkout) =>
    q === '' ||
    w.name.toLowerCase().includes(q) ||
    w.author.toLowerCase().includes(q) ||
    w.description.toLowerCase().includes(q) ||
    (w.folderPath ?? '').toLowerCase().includes(q) ||
    w.tags.some((t) => t.toLowerCase().includes(q));

  if (q === '') {
    return {
      currentPath: current,
      isSearching: false,
      subfolders: listing.subfolders,
      workouts: listing.workouts.filter(matchesTag),
    };
  }

  // Active text search: search within current folder and its nested sub-folders
  const prefix = current ? `${current}/` : '';
  const scopedWorkouts = workouts.filter((w) => {
    const wf = normalizeFolderPath(w.folderPath);
    const inScope = current === '' || wf === current || wf.startsWith(prefix);
    return inScope && matchesTag(w) && matchesQuery(w);
  });

  const matchingSubfolders = listing.subfolders.filter((f) =>
    f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
  );

  return {
    currentPath: current,
    isSearching: true,
    subfolders: matchingSubfolders,
    workouts: scopedWorkouts,
  };
}

/**
 * Format a millisecond timestamp as DD-MM-YYYY (e.g. 25-12-2026) in local calendar time.
 */
export function formatLastRiddenDate(timestampMs: number | null | undefined): string | null {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return null;
  }
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Format the display label for a workout's last ridden date.
 */
export function formatLastRiddenLabel(timestampMs: number | null | undefined): string {
  const formatted = formatLastRiddenDate(timestampMs);
  return formatted ? `Last Ridden: ${formatted}` : 'Last Ridden: Never';
}

/**
 * Merge completed SavedRide history timestamps into the persisted workoutLastRidden map.
 */
export function mergeLastRiddenFromSavedRides(
  existing: Record<string, number>,
  savedRides: readonly { workoutId: string; workoutName?: string; startTimeMs: number }[],
  workouts: readonly ParsedWorkout[]
): Record<string, number> {
  const merged: Record<string, number> = { ...existing };
  const byName = new Map<string, string>();
  for (const w of workouts) {
    const key = w.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, w.id);
  }

  for (const ride of savedRides) {
    if (!ride || typeof ride.startTimeMs !== 'number' || ride.startTimeMs <= 0) continue;
    if (ride.workoutId === 'freeride-session') continue;

    let targetId = ride.workoutId;
    const hasExactId = workouts.some((w) => w.id === targetId);
    if (!hasExactId && ride.workoutName) {
      const matched = byName.get(ride.workoutName.trim().toLowerCase());
      if (matched) targetId = matched;
    }

    if (targetId && (!merged[targetId] || ride.startTimeMs > merged[targetId])) {
      merged[targetId] = ride.startTimeMs;
    }
  }

  return merged;
}

/**
 * Resolve which workout should be displayed on the Home Screen on startup:
 * the previous workout started, or the first workout in the library if none yet.
 */
export function resolveInitialActiveWorkout(
  workouts: readonly ParsedWorkout[],
  lastStartedWorkoutId: string | null | undefined
): ParsedWorkout {
  if (lastStartedWorkoutId) {
    const found = workouts.find((w) => w.id === lastStartedWorkoutId);
    if (found) return found;
  }
  return workouts[0];
}
