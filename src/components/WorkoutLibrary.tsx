import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Mountain,
  Pencil,
  Play,
  PlusCircle,
  Search,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { createDefaultBuilderDraft, workoutToBuilderDraft } from '../core/workoutBuilder';
import {
  filterWorkoutsForLibrary,
  formatLastRiddenLabel,
  getFolderBreadcrumbs,
  getParentFolderPath,
  normalizeFolderPath,
} from '../core/workoutLibrary';
import { formatClock, formatShortDuration, getTargetWatts } from '../core/zones';
import { WorkoutTreeNode } from '../core/zwoParser';
import { useAppStore } from '../store/useAppStore';
import { MiniProfileChart } from './MiniProfileChart';

export function WorkoutLibrary() {
  const workouts = useAppStore((s) => s.workouts);
  const customFolders = useAppStore((s) => s.customFolders);
  const workoutLastRidden = useAppStore((s) => s.workoutLastRidden);
  const activeWorkout = useAppStore((s) => s.activeWorkout);
  const ftp = useAppStore((s) => s.ftp);
  const selectWorkout = useAppStore((s) => s.selectWorkout);
  const startFtpRampTest = useAppStore((s) => s.startFtpRampTest);
  const openWorkoutBuilder = useAppStore((s) => s.openWorkoutBuilder);
  const importWorkoutFiles = useAppStore((s) => s.importWorkoutFiles);
  const createWorkoutFolder = useAppStore((s) => s.createWorkoutFolder);
  const deleteCustomWorkout = useAppStore((s) => s.deleteCustomWorkout);
  const deleteCustomFolder = useAppStore((s) => s.deleteCustomFolder);
  const startFreeRide = useAppStore((s) => s.startFreeRide);
  const setScreen = useAppStore((s) => s.setScreen);
  const libraryReturnScreen = useAppStore((s) => s.libraryReturnScreen);

  const [currentFolder, setCurrentFolder] = useState<string>('');
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('All');
  const [previewId, setPreviewId] = useState<string>(activeWorkout.id);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [importBanner, setImportBanner] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Enable directory picking (with nested sub-folders) on the hidden folder input
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, []);

  const breadcrumbs = useMemo(() => getFolderBreadcrumbs(currentFolder), [currentFolder]);

  // Tags derived from workouts within the current folder scope
  const availableTags = useMemo(() => {
    const current = normalizeFolderPath(currentFolder);
    const prefix = current ? `${current}/` : '';
    const tagSet = new Set<string>();
    workouts.forEach((w) => {
      const wf = normalizeFolderPath(w.folderPath);
      const inCurrent = query.trim()
        ? current === '' || wf === current || wf.startsWith(prefix)
        : wf === current;
      if (inCurrent) {
        w.tags.forEach((t) => tagSet.add(t));
      }
    });
    return ['All', ...Array.from(tagSet).sort()];
  }, [workouts, currentFolder, query]);

  const effectiveTag = availableTags.includes(selectedTag) ? selectedTag : 'All';

  const libraryView = useMemo(
    () =>
      filterWorkoutsForLibrary(workouts, {
        currentFolderPath: currentFolder,
        query,
        selectedTag: effectiveTag,
        extraFolders: customFolders,
      }),
    [workouts, currentFolder, query, effectiveTag, customFolders]
  );

  const previewWorkout =
    libraryView.workouts.find((w) => w.id === previewId) ??
    workouts.find((w) => w.id === previewId) ??
    libraryView.workouts[0] ??
    activeWorkout;

  const openFolder = (folderPath: string) => {
    const clean = normalizeFolderPath(folderPath);
    setCurrentFolder(clean);
    setSelectedTag('All');
    setCreatingFolder(false);
    setNewFolderName('');
  };

  const handleImportFiles = async (
    e: ChangeEvent<HTMLInputElement>,
    preserveRelativeSubfolders: boolean
  ) => {
    // Snapshot the live FileList BEFORE resetting input.value, otherwise browsers empty it.
    const selectedFiles = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selectedFiles.length === 0) return;

    const payloads: Array<{ relativePath: string; xml: string }> = [];
    let readErrors = 0;
    for (const file of selectedFiles) {
      const hasZwoExt = /\.(zwo|xml)$/i.test(file.name);
      if (preserveRelativeSubfolders && !hasZwoExt) continue;
      let xml = '';
      try {
        xml = await file.text();
      } catch {
        readErrors += 1;
        continue;
      }
      if (!hasZwoExt && !/<workout_file\b|<workout\b/i.test(xml)) continue;
      const rel =
        preserveRelativeSubfolders &&
        'webkitRelativePath' in file &&
        typeof file.webkitRelativePath === 'string' &&
        file.webkitRelativePath.trim()
          ? file.webkitRelativePath
          : file.name;
      payloads.push({ relativePath: rel, xml });
    }

    if (payloads.length === 0) {
      setImportBanner(
        readErrors > 0
          ? 'Could not read the selected workout file(s).'
          : 'No .zwo workout files were found in the selected items.'
      );
      return;
    }

    const res = importWorkoutFiles(payloads, currentFolder);
    if (res.importedCount > 0) {
      if (res.firstImportedId) setPreviewId(res.firstImportedId);
      setSelectedTag('All');
      setQuery('');
      const totalSkipped = res.skippedCount + readErrors;
      setImportBanner(
        `Imported ${res.importedCount} workout${res.importedCount === 1 ? '' : 's'}${
          currentFolder ? ` into ${currentFolder}` : ''
        }${totalSkipped > 0 ? ` (${totalSkipped} skipped)` : ''}.`
      );
    } else {
      setImportBanner('Could not parse the selected .zwo files.');
    }
  };

  const handleCreateFolderSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanedSegment = normalizeFolderPath(newFolderName);
    if (!cleanedSegment) return;
    const fullPath = currentFolder ? `${currentFolder}/${cleanedSegment}` : cleanedSegment;
    createWorkoutFolder(fullPath);
    setNewFolderName('');
    setCreatingFolder(false);
    openFolder(fullPath);
  };

  const isFolderDeletable = (folderPath: string): boolean => {
    const prefix = `${folderPath}/`;
    const hasBuiltInInside = workouts.some((w) => {
      if (w.isCustom) return false;
      const wf = normalizeFolderPath(w.folderPath);
      return wf === folderPath || wf.startsWith(prefix);
    });
    return !hasBuiltInInside;
  };

  const formatNodeSummary = (node: WorkoutTreeNode) => {
    if (node.type === 'step') {
      const lowW = getTargetWatts(node.powerLow, ftp, 0);
      const highW = getTargetWatts(node.powerHigh, ftp, 0);
      const wattsLabel = Math.abs(lowW - highW) <= 1 ? `${lowW} W` : `${lowW}–${highW} W`;
      return `${formatShortDuration(node.duration)} ${node.label} @ ${wattsLabel}`;
    }
    const parts = node.childrenTemplate.map(
      (c) => `${formatShortDuration(c.duration)} @ ${getTargetWatts(c.powerLow, ftp, 0)} W`
    );
    return `${node.repeat}× { ${parts.join(', ')} }`;
  };

  const previewLastRiddenTs = workoutLastRidden[previewWorkout.id];

  return (
    <div
      className="h-screen w-screen overflow-hidden bg-[#060412] flex flex-col"
      data-testid="workout-library"
    >
      {/* Hidden file/folder inputs */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={(e) => void handleImportFiles(e, true)}
        className="hidden"
        data-testid="input-import-folder"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".zwo,.xml,application/xml,text/xml"
        multiple
        onChange={(e) => void handleImportFiles(e, false)}
        className="hidden"
        data-testid="input-import-zwo"
      />

      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-4 sm:px-6 py-3 border-b border-cyan-500/30 bg-[#08061a] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setScreen(libraryReturnScreen)}
            className="min-h-[42px] min-w-[42px] rounded-md bg-[#110e2d] border border-cyan-500/45 text-cyan-200 hover:bg-cyan-500/20 flex items-center justify-center shrink-0"
            aria-label={libraryReturnScreen === 'ride' ? 'Back to ride' : 'Back to main menu'}
            title={libraryReturnScreen === 'ride' ? 'Back to ride' : 'Back to main menu'}
            data-testid="btn-library-back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-xl font-extrabold tracking-wider text-white uppercase truncate">
              Workout Library
            </h1>
            <p className="text-[11px] sm:text-xs text-slate-400 truncate">
              {workouts.length} structured workouts · Build, import .zwo, or test FTP
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => openWorkoutBuilder(createDefaultBuilderDraft(currentFolder))}
            className="min-h-[40px] px-3 rounded-md bg-emerald-500/20 border border-emerald-400/75 text-emerald-100 hover:bg-emerald-500/30 text-xs font-display font-bold uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap"
            data-testid="btn-open-builder"
            title="Open Visual Workout Builder"
          >
            <PlusCircle className="w-4 h-4 text-emerald-300" />
            Build Workout
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="hidden md:flex min-h-[40px] px-3 rounded-md bg-[#110e2d] border border-cyan-500/50 text-cyan-100 hover:bg-cyan-500/20 text-xs font-display font-bold uppercase tracking-wider items-center gap-1.5 whitespace-nowrap"
            data-testid="btn-import-folder"
            title="Import a local folder containing sub-folders and .zwo workouts"
          >
            <FolderOpen className="w-4 h-4 text-cyan-300" />
            Import Folder
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[40px] px-2.5 sm:px-3 rounded-md bg-[#110e2d] border border-cyan-500/40 text-slate-200 hover:bg-cyan-500/20 text-xs font-display font-bold uppercase tracking-wider items-center gap-1.5 whitespace-nowrap"
            data-testid="btn-import-zwo"
            title="Import .zwo files into the current folder"
          >
            <Upload className="w-4 h-4 text-cyan-300" />
            <span className="hidden sm:inline">Add </span>.ZWO
          </button>
          <button
            type="button"
            onClick={() => startFreeRide(2, false)}
            className="min-h-[40px] px-3 rounded-md bg-pink-500/20 border border-pink-400 text-pink-100 font-display text-xs font-bold uppercase tracking-wider hover:bg-pink-500/35 flex items-center gap-1.5 whitespace-nowrap"
            data-testid="library-start-freeride"
          >
            <Mountain className="w-4 h-4" />
            Free Ride
          </button>
          <button
            type="button"
            onClick={() => setScreen('ride')}
            className="min-h-[40px] px-3 rounded-md bg-cyan-500/20 border border-cyan-400 text-cyan-100 font-display text-xs font-bold uppercase tracking-wider hover:bg-cyan-500/35 whitespace-nowrap"
          >
            Ride
          </button>
        </div>
      </header>

      {/* Main Split Content */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 p-3 sm:p-5 overflow-y-auto lg:overflow-hidden synth-scroll">
        {/* Left Folder Browser + Search & Tag Filter */}
        <section className="lg:col-span-5 flex flex-col gap-2.5 min-h-0 max-h-[52vh] lg:max-h-none">
          <div className="relative shrink-0">
            <Search
              className="w-4 h-4 text-cyan-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                currentFolder
                  ? `Search inside ${currentFolder}...`
                  : 'Search workouts, folders, author, or tags...'
              }
              aria-label="Search workouts"
              className="w-full min-h-[48px] pl-10 pr-4 rounded-lg bg-[#0b0920] border border-cyan-500/45 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-cyan-300"
            />
          </div>

          {/* Folder Breadcrumbs + New Folder Control */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#09071d] border border-cyan-500/30 px-3 py-2 shrink-0"
            data-testid="folder-breadcrumbs"
          >
            <nav className="flex flex-wrap items-center gap-1 text-xs min-w-0" aria-label="Workout folder path">
              {currentFolder && (
                <button
                  type="button"
                  onClick={() => openFolder(getParentFolderPath(currentFolder))}
                  className="mr-1 px-2 py-1 rounded bg-[#141034] border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/20 font-display font-bold flex items-center gap-1"
                  data-testid="btn-folder-up"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Up
                </button>
              )}
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <span key={crumb.path || 'root'} className="inline-flex items-center gap-1">
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-500" />}
                    <button
                      type="button"
                      onClick={() => openFolder(crumb.path)}
                      className={`px-2 py-1 rounded font-display font-bold transition-colors ${
                        isLast
                          ? 'text-cyan-200 bg-cyan-500/15 border border-cyan-400/45'
                          : 'text-slate-300 hover:text-white hover:bg-white/5'
                      }`}
                      data-testid={`breadcrumb-${crumb.path || 'root'}`}
                    >
                      {crumb.name}
                    </button>
                  </span>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => setCreatingFolder((v) => !v)}
              className="px-2.5 py-1 rounded bg-[#120e30] border border-pink-400/45 text-pink-200 hover:bg-pink-500/20 text-[11px] font-display font-bold uppercase tracking-wider flex items-center gap-1 shrink-0"
              data-testid="btn-new-folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Folder
            </button>
          </div>

          {creatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="flex items-center gap-2 shrink-0"
              data-testid="new-folder-form"
            >
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={
                  currentFolder
                    ? `Sub-folder name inside ${currentFolder}...`
                    : 'New folder name (e.g. Base/Week 1)...'
                }
                autoFocus
                className="flex-1 min-h-[40px] px-3 rounded-md bg-[#0b0920] border border-pink-400/60 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-pink-300"
                data-testid="input-new-folder-name"
              />
              <button
                type="submit"
                className="min-h-[40px] px-3 rounded-md bg-pink-500/25 border border-pink-400 text-pink-100 font-display text-xs font-bold uppercase"
              >
                Create
              </button>
            </form>
          )}

          {importBanner && (
            <div
              className="rounded-lg bg-cyan-950/50 border border-cyan-400/50 px-3 py-2 text-xs text-cyan-100 flex items-center justify-between gap-2 shrink-0"
              data-testid="import-status-banner"
            >
              <span>{importBanner}</span>
              <button
                type="button"
                onClick={() => setImportBanner(null)}
                className="text-cyan-300 hover:text-white font-bold"
              >
                ×
              </button>
            </div>
          )}

          {/* Interactive Tag Filter Controls (only when current scope has tags) */}
          {availableTags.length > 1 && (
            <div className="flex flex-wrap gap-1.5 shrink-0" role="group" aria-label="Filter by tag">
              {availableTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(tag)}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-bold tracking-wide transition-colors border whitespace-nowrap ${
                    effectiveTag === tag
                      ? 'bg-pink-500/25 border-pink-400 text-white'
                      : 'bg-[#0b0920] border-slate-700/80 text-slate-300 hover:border-cyan-400/50'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {/* Folders & Workout Cards List */}
          <div className="synth-scroll flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
            {/* Dedicated FTP Ramp Test Quick-Launch Card */}
            {((!currentFolder && !query.trim()) || /ftp|ramp|test/i.test(query)) && (
              <div
                className="rounded-xl p-3.5 bg-gradient-to-r from-amber-950/55 via-[#130b2b] to-pink-950/45 border-2 border-amber-400/60 flex items-center justify-between gap-3"
                data-testid="card-ftp-ramp-test"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-amber-400/20 border border-amber-400/60 flex items-center justify-center shrink-0">
                    <Zap className="w-5 h-5 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-extrabold text-white truncate">
                      FTP Ramp Test (+20W/min)
                    </div>
                    <div className="text-[11px] text-amber-200/85 truncate">
                      5m warmup @ 100W · Ride to exhaustion · 75% best 1m = FTP
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startFtpRampTest()}
                  data-testid="btn-start-ftp-ramp-test"
                  className="min-h-[38px] px-3 rounded-md bg-gradient-to-r from-amber-400 to-pink-500 text-slate-950 font-display text-[11px] font-extrabold uppercase tracking-wider hover:brightness-110 flex items-center gap-1 shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Start
                </button>
              </div>
            )}

            {/* Immediate Child Folders */}
            {libraryView.subfolders.map((folder) => {
              const deletable = isFolderDeletable(folder.path);
              return (
                <div
                  key={folder.path}
                  className="flex items-stretch gap-1.5"
                  data-testid={`folder-card-${folder.path}`}
                >
                  <button
                    type="button"
                    onClick={() => openFolder(folder.path)}
                    className="flex-1 text-left rounded-xl px-4 py-3.5 bg-[#0d0a26] border-2 border-cyan-500/40 hover:border-cyan-300 hover:bg-cyan-500/10 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-cyan-500/15 border border-cyan-400/50 flex items-center justify-center shrink-0">
                        <Folder className="w-5 h-5 text-cyan-300" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-sm sm:text-base font-bold text-white truncate">
                          {folder.name}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                          {folder.workoutCount} {folder.workoutCount === 1 ? 'workout' : 'workouts'}
                          {folder.subfolderCount > 0
                            ? ` · ${folder.subfolderCount} ${
                                folder.subfolderCount === 1 ? 'sub-folder' : 'sub-folders'
                              }`
                            : ''}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-cyan-300 shrink-0" />
                  </button>
                  {deletable && (
                    <button
                      type="button"
                      onClick={() => deleteCustomFolder(folder.path)}
                      aria-label={`Delete folder ${folder.name}`}
                      className="px-3 rounded-xl bg-[#160b26] border border-pink-500/40 text-pink-300 hover:bg-pink-500/20 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}

            {/* Direct Workouts in Current Folder (or Search Matches) */}
            {libraryView.subfolders.length === 0 && libraryView.workouts.length === 0 ? (
              <div className="neon-frame-cyan rounded-lg p-6 text-center text-slate-300">
                <p className="font-display text-sm font-bold text-cyan-200">
                  {libraryView.isSearching ? 'No matching workouts' : 'This folder is empty'}
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  {libraryView.isSearching
                    ? 'Try clearing the search query or selecting All tags.'
                    : 'Use "Import Folder" or "Add .ZWO" above to add workouts into this folder.'}
                </p>
              </div>
            ) : (
              libraryView.workouts.map((w) => {
                const isSelected = w.id === previewWorkout.id;
                const lastRiddenTs = workoutLastRidden[w.id];
                const lastRiddenLabel = formatLastRiddenLabel(lastRiddenTs);
                return (
                  <div key={w.id} className="relative">
                    <button
                      type="button"
                      onClick={() => setPreviewId(w.id)}
                      className={`w-full text-left rounded-xl p-4 transition-colors border-2 ${
                        isSelected
                          ? 'neon-frame-hud'
                          : 'bg-[#0b0920] border-slate-700/70 hover:border-cyan-500/55'
                      }`}
                      data-testid={`workout-card-${w.id}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="font-display text-base font-bold text-white leading-snug">
                          {w.name}
                        </h2>
                        {libraryView.isSearching && w.folderPath && (
                          <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-display font-bold text-cyan-200 shrink-0">
                            {w.folderPath}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 mt-1">
                        <span>by {w.author}</span>
                        <span className="mx-1.5">·</span>
                        <span className="tabular-nums text-cyan-200 font-semibold">
                          {formatClock(w.totalDuration)}
                        </span>
                        <span className="mx-1.5">·</span>
                        <span className="tabular-nums text-pink-300 font-semibold">
                          {w.estimatedTss} TSS
                        </span>
                        <span className="mx-1.5">·</span>
                        <span>IF {w.intensityFactor.toFixed(2)}</span>
                      </div>
                      <div
                        className={`mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold tabular-nums ${
                          lastRiddenTs ? 'text-emerald-300' : 'text-slate-500'
                        }`}
                        data-testid={`workout-last-ridden-${w.id}`}
                      >
                        <Calendar className="w-3 h-3 shrink-0" />
                        <span>{lastRiddenLabel}</span>
                      </div>
                      <div className="mt-2.5">
                        <MiniProfileChart workout={w} ftp={ftp} height={60} />
                      </div>
                    </button>
                    {w.isCustom && (
                      <button
                        type="button"
                        onClick={() => deleteCustomWorkout(w.id)}
                        aria-label={`Delete custom workout ${w.name}`}
                        className="absolute top-3 right-3 w-8 h-8 rounded-md bg-[#160b26]/90 border border-pink-500/40 text-pink-300 hover:bg-pink-500/25 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Detailed Workout Preview Pane */}
        <section className="lg:col-span-7 neon-frame-cyan rounded-xl p-5 flex flex-col gap-4 min-h-0 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-4 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-cyan-300 font-semibold tracking-wider uppercase">
                <span>Workout Preview · FTP {ftp} W</span>
                {previewWorkout.folderPath && (
                  <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 text-[11px] text-cyan-200 normal-case">
                    {previewWorkout.folderPath}
                  </span>
                )}
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white mt-1">
                {previewWorkout.name}
              </h2>
              <p className="text-sm text-slate-400 mt-0.5">
                {previewWorkout.author} · {formatClock(previewWorkout.totalDuration)} ·{' '}
                {previewWorkout.estimatedTss} TSS
                {previewWorkout.tags.length > 0 ? ` · ${previewWorkout.tags.join(' / ')}` : ''}
              </p>
              <p
                className={`text-xs font-semibold mt-1 inline-flex items-center gap-1.5 tabular-nums ${
                  previewLastRiddenTs ? 'text-emerald-300' : 'text-slate-400'
                }`}
                data-testid="preview-last-ridden"
              >
                <Calendar className="w-3.5 h-3.5" />
                {formatLastRiddenLabel(previewLastRiddenTs)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openWorkoutBuilder(workoutToBuilderDraft(previewWorkout, !previewWorkout.isCustom))
                }
                className="min-h-[44px] sm:min-h-[52px] px-4 rounded-lg bg-[#110e2d] border border-cyan-400/65 text-cyan-100 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 hover:bg-cyan-500/20 transition-colors whitespace-nowrap"
                data-testid="btn-edit-workout"
                title={
                  previewWorkout.isCustom
                    ? 'Edit this custom workout in the visual builder'
                    : 'Clone and customize this workout in the visual builder'
                }
              >
                <Pencil className="w-4 h-4 text-cyan-300" />
                {previewWorkout.isCustom ? 'Edit' : 'Customize'}
              </button>
              <button
                type="button"
                onClick={() => selectWorkout(previewWorkout.id, true)}
                className="min-h-[44px] sm:min-h-[52px] px-5 sm:px-6 rounded-lg bg-gradient-to-r from-cyan-500 to-pink-500 text-slate-950 font-display text-xs sm:text-sm font-extrabold uppercase tracking-wider flex items-center gap-2 hover:brightness-110 transition-all whitespace-nowrap shrink-0"
                data-testid="btn-load-and-ride"
              >
                <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                Load &amp; Start Ride
              </button>
            </div>
          </div>

          {previewWorkout.description && (
            <p className="text-sm text-slate-300 leading-relaxed shrink-0 whitespace-pre-line max-h-28 overflow-y-auto synth-scroll pr-1">
              {previewWorkout.description}
            </p>
          )}

          <div className="shrink-0">
            <MiniProfileChart workout={previewWorkout} ftp={ftp} height={110} />
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            <h3 className="font-display text-xs font-bold tracking-[0.16em] text-pink-300 uppercase mb-2 shrink-0">
              Structured Intervals ({previewWorkout.timeline.length} flattened steps)
            </h3>
            <ul className="synth-scroll flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
              {previewWorkout.tree.map((node) => (
                <li
                  key={node.id}
                  className="px-3 py-2 rounded-md bg-[#09071c] border border-cyan-500/25 text-sm text-slate-200 font-medium"
                >
                  {formatNodeSummary(node)}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
