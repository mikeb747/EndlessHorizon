import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Flame,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  BuilderBlock,
  BuilderBlockType,
  compileBuilderDraftToWorkout,
  createBlockId,
  createBuilderBlock,
  createDefaultBuilderDraft,
  getBlockTotalDurationSec,
  serializeBuilderDraftToZwo,
  WorkoutBuilderDraft,
} from '../core/workoutBuilder';
import { formatClock, formatShortDuration, getPowerZone } from '../core/zones';
import { useAppStore } from '../store/useAppStore';
import { MiniProfileChart } from './MiniProfileChart';

type PowerUnit = 'pct' | 'watts';

const BLOCK_TYPE_META: Record<
  BuilderBlockType,
  { label: string; shortLabel: string; accentClass: string }
> = {
  warmup: {
    label: 'Warmup',
    shortLabel: 'Warmup',
    accentClass: 'border-sky-400/60 text-sky-200 bg-sky-500/15 hover:bg-sky-500/25',
  },
  steady: {
    label: 'Steady State',
    shortLabel: 'Steady',
    accentClass: 'border-cyan-400/60 text-cyan-200 bg-cyan-500/15 hover:bg-cyan-500/25',
  },
  intervals: {
    label: 'Intervals (On/Off)',
    shortLabel: 'Intervals',
    accentClass: 'border-pink-400/60 text-pink-200 bg-pink-500/15 hover:bg-pink-500/25',
  },
  ramp: {
    label: 'Ramp',
    shortLabel: 'Ramp',
    accentClass: 'border-amber-400/60 text-amber-200 bg-amber-500/15 hover:bg-amber-500/25',
  },
  freeride: {
    label: 'Free Ride',
    shortLabel: 'Free Ride',
    accentClass: 'border-purple-400/60 text-purple-200 bg-purple-500/15 hover:bg-purple-500/25',
  },
  cooldown: {
    label: 'Cooldown',
    shortLabel: 'Cooldown',
    accentClass: 'border-emerald-400/60 text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25',
  },
};

const QUICK_DURATION_PRESETS_SEC = [60, 120, 180, 300, 600];

function clampPct(pct: number): number {
  if (!Number.isFinite(pct)) return 65;
  return Math.max(25, Math.min(250, Math.round(pct)));
}

function pctToDisplay(pct: number, unit: PowerUnit, ftp: number): number {
  if (unit === 'watts') return Math.round((pct / 100) * ftp);
  return Math.round(pct);
}

function displayToPct(value: number, unit: PowerUnit, ftp: number): number {
  if (!Number.isFinite(value)) return 65;
  if (unit === 'watts') {
    return clampPct((value / Math.max(80, ftp)) * 100);
  }
  return clampPct(value);
}

function splitMinSec(totalSec: number): { min: number; sec: number } {
  const safe = Math.max(10, Math.round(totalSec));
  return { min: Math.floor(safe / 60), sec: safe % 60 };
}

export function WorkoutBuilderModal() {
  const builderInitialDraft = useAppStore((s) => s.builderInitialDraft);
  const ftp = useAppStore((s) => s.ftp);
  const customFolders = useAppStore((s) => s.customFolders);
  const saveBuilderWorkout = useAppStore((s) => s.saveBuilderWorkout);
  const setActiveModal = useAppStore((s) => s.setActiveModal);

  const [draft, setDraft] = useState<WorkoutBuilderDraft>(() => {
    const src = builderInitialDraft ?? createDefaultBuilderDraft();
    return {
      ...src,
      tags: [...src.tags],
      blocks: src.blocks.map((b) => ({ ...b })),
    };
  });
  const [selectedBlockId, setSelectedBlockId] = useState<string>(
    () => (builderInitialDraft?.blocks[0] ?? draft.blocks[0])?.id ?? ''
  );
  const [powerUnit, setPowerUnit] = useState<PowerUnit>('pct');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const compiledWorkout = useMemo(
    () => compileBuilderDraftToWorkout(draft, draft.id ?? 'builder-preview'),
    [draft]
  );

  const selectedIndex = useMemo(() => {
    const idx = draft.blocks.findIndex((b) => b.id === selectedBlockId);
    return idx >= 0 ? idx : 0;
  }, [draft.blocks, selectedBlockId]);

  const selectedBlock = draft.blocks[selectedIndex] ?? draft.blocks[0] ?? null;

  const updateSelectedBlock = (patch: Partial<BuilderBlock>) => {
    if (!selectedBlock) return;
    setDraft((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === selectedBlock.id ? { ...b, ...patch } : b)),
    }));
  };

  const addBlock = (type: BuilderBlockType) => {
    const nextBlock = createBuilderBlock(type);
    setDraft((prev) => {
      const insertAt = Math.min(prev.blocks.length, selectedIndex + 1);
      const nextBlocks = [...prev.blocks];
      nextBlocks.splice(insertAt, 0, nextBlock);
      return { ...prev, blocks: nextBlocks };
    });
    setSelectedBlockId(nextBlock.id);
  };

  const duplicateBlock = (index: number) => {
    const target = draft.blocks[index];
    if (!target) return;
    const copy: BuilderBlock = { ...target, id: createBlockId() };
    setDraft((prev) => {
      const nextBlocks = [...prev.blocks];
      nextBlocks.splice(index + 1, 0, copy);
      return { ...prev, blocks: nextBlocks };
    });
    setSelectedBlockId(copy.id);
  };

  const removeBlock = (index: number) => {
    if (draft.blocks.length <= 1) return;
    const removing = draft.blocks[index];
    const nextBlocks = draft.blocks.filter((_, idx) => idx !== index);
    setDraft((prev) => ({ ...prev, blocks: nextBlocks }));
    if (removing && removing.id === selectedBlockId) {
      const fallback = nextBlocks[Math.max(0, index - 1)] ?? nextBlocks[0];
      if (fallback) setSelectedBlockId(fallback.id);
    }
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= draft.blocks.length) return;
    setDraft((prev) => {
      const nextBlocks = [...prev.blocks];
      const [item] = nextBlocks.splice(index, 1);
      nextBlocks.splice(targetIdx, 0, item);
      return { ...prev, blocks: nextBlocks };
    });
  };

  const handleSave = (openRide: boolean) => {
    const finalWorkout = compileBuilderDraftToWorkout(draft);
    saveBuilderWorkout(finalWorkout, openRide);
  };

  const handleExportZwo = () => {
    const xml = serializeBuilderDraftToZwo(draft);
    const slug = (draft.name || 'custom-workout')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const fileName = `${slug || 'custom_workout'}.zwo`;
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setExportNotice(`Exported ${fileName}`);
    window.setTimeout(() => setExportNotice(null), 3500);
  };

  const renderBlockPowerSummary = (block: BuilderBlock): string => {
    if (block.type === 'freeride') return 'Free Ride';
    if (block.type === 'intervals') {
      const onW = Math.round((block.onPowerPct / 100) * ftp);
      const offW = Math.round((block.offPowerPct / 100) * ftp);
      return `${block.repeat}× (${formatShortDuration(block.onDurationSec)} @ ${block.onPowerPct}% / ${onW}W · ${formatShortDuration(block.offDurationSec)} @ ${block.offPowerPct}% / ${offW}W)`;
    }
    if (block.type === 'steady') {
      const w = Math.round((block.powerLowPct / 100) * ftp);
      return `${block.powerLowPct}% FTP (${w} W)`;
    }
    const lowW = Math.round((block.powerLowPct / 100) * ftp);
    const highW = Math.round((block.powerHighPct / 100) * ftp);
    return `${block.powerLowPct}%→${block.powerHighPct}% (${lowW}–${highW} W)`;
  };

  const getBlockZoneHex = (block: BuilderBlock): string => {
    if (block.type === 'freeride') return '#a855f7';
    if (block.type === 'intervals') return getPowerZone(block.onPowerPct / 100).hex;
    const avgPct =
      block.type === 'steady' ? block.powerLowPct : (block.powerLowPct + block.powerHighPct) / 2;
    return getPowerZone(avgPct / 100).hex;
  };

  const selectedDur = selectedBlock ? splitMinSec(selectedBlock.durationSec) : { min: 5, sec: 0 };
  const selectedOnDur = selectedBlock ? splitMinSec(selectedBlock.onDurationSec) : { min: 3, sec: 0 };
  const selectedOffDur = selectedBlock ? splitMinSec(selectedBlock.offDurationSec) : { min: 2, sec: 0 };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="builder-modal-title"
      data-testid="workout-builder-modal"
    >
      <div className="neon-frame-hud rounded-xl w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-cyan-500/25 bg-[#08061a] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[10px] font-display font-bold tracking-[0.18em] text-emerald-300 uppercase">
              Visual Workout Builder · .ZWO Editor
            </div>
            <h2
              id="builder-modal-title"
              className="font-display text-base sm:text-lg font-extrabold text-white truncate"
            >
              {draft.id ? 'Edit Custom Workout' : 'Build Custom Workout'}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex rounded-md border border-cyan-500/45 bg-[#0e0b24] p-0.5 text-[11px] font-display font-bold"
              role="group"
              aria-label="Power input units"
            >
              <button
                type="button"
                onClick={() => setPowerUnit('pct')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  powerUnit === 'pct'
                    ? 'bg-cyan-500/30 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                data-testid="builder-unit-pct"
              >
                % FTP
              </button>
              <button
                type="button"
                onClick={() => setPowerUnit('watts')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  powerUnit === 'watts'
                    ? 'bg-pink-500/30 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                data-testid="builder-unit-watts"
              >
                Watts ({ftp}W)
              </button>
            </div>

            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Close workout builder"
              className="w-9 h-9 rounded-md bg-[#110e2d] border border-cyan-500/40 text-slate-300 hover:text-white hover:bg-cyan-500/20 flex items-center justify-center"
              data-testid="btn-close-builder"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto synth-scroll p-3 sm:p-5 space-y-4">
          {/* Metadata Row */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5">
              <label className="block text-[10px] font-display font-bold uppercase tracking-wider text-slate-400 mb-1">
                Workout Name
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Workout name..."
                data-testid="builder-name-input"
                className="w-full min-h-[38px] px-3 rounded-md bg-[#0a081e] border border-cyan-500/45 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[10px] font-display font-bold uppercase tracking-wider text-slate-400 mb-1">
                Folder (Optional)
              </label>
              <input
                type="text"
                list="builder-folder-suggestions"
                value={draft.folderPath}
                onChange={(e) => setDraft((prev) => ({ ...prev, folderPath: e.target.value }))}
                placeholder="e.g. Custom/Intervals"
                data-testid="builder-folder-input"
                className="w-full min-h-[38px] px-3 rounded-md bg-[#0a081e] border border-cyan-500/35 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
              <datalist id="builder-folder-suggestions">
                {customFolders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </div>

            <div className="sm:col-span-4">
              <label className="block text-[10px] font-display font-bold uppercase tracking-wider text-slate-400 mb-1">
                Notes / Description
              </label>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Short goal or pacing cue..."
                data-testid="builder-description-input"
                className="w-full min-h-[38px] px-3 rounded-md bg-[#0a081e] border border-cyan-500/35 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
          </div>

          {/* Live Profile Chart + Summary Stats */}
          <div className="rounded-xl bg-[#08061a] border border-cyan-500/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                <span className="font-display font-bold text-white">
                  {formatClock(compiledWorkout.totalDuration)}
                </span>
                <span className="text-pink-300 font-semibold" data-testid="builder-tss-readout">
                  {compiledWorkout.estimatedTss} TSS
                </span>
                <span className="text-cyan-300 font-semibold">
                  IF {compiledWorkout.intensityFactor.toFixed(2)}
                </span>
                <span className="text-slate-400">
                  {draft.blocks.length} {draft.blocks.length === 1 ? 'block' : 'blocks'}
                </span>
              </div>

              {/* Quick-add block bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(['warmup', 'steady', 'intervals', 'ramp', 'freeride', 'cooldown'] as BuilderBlockType[]).map(
                  (type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => addBlock(type)}
                      data-testid={`builder-add-${type}`}
                      className={`px-2 py-1 rounded border text-[11px] font-display font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-colors ${BLOCK_TYPE_META[type].accentClass}`}
                    >
                      <Plus className="w-3 h-3" />
                      {BLOCK_TYPE_META[type].shortLabel}
                    </button>
                  )
                )}
              </div>
            </div>

            <MiniProfileChart workout={compiledWorkout} ftp={ftp} height={86} />
          </div>

          {/* Two-column Block List + Block Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* Left: Block Timeline List */}
            <div className="lg:col-span-6 space-y-1.5">
              <div className="text-[11px] font-display font-bold uppercase tracking-[0.14em] text-cyan-300">
                Workout Blocks (Tap to Edit)
              </div>
              <div className="space-y-1.5 max-h-[280px] lg:max-h-[340px] overflow-y-auto synth-scroll pr-1">
                {draft.blocks.map((block, index) => {
                  const isSelected = selectedBlock?.id === block.id;
                  const zoneHex = getBlockZoneHex(block);
                  return (
                    <div
                      key={block.id}
                      onClick={() => setSelectedBlockId(block.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedBlockId(block.id);
                        }
                      }}
                      data-testid={`builder-block-row-${index}`}
                      className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#130f33] border-cyan-300 shadow-[0_0_12px_rgba(0,240,255,0.2)]'
                          : 'bg-[#0a081e] border-slate-700/75 hover:border-cyan-500/45'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-1.5 h-8 rounded-full shrink-0"
                          style={{ backgroundColor: zoneHex }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-display text-xs font-bold text-white truncate">
                              {index + 1}. {block.label || BLOCK_TYPE_META[block.type].label}
                            </span>
                            <span className="text-[10px] font-semibold uppercase text-slate-400 shrink-0">
                              {formatShortDuration(getBlockTotalDurationSec(block))}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-300 tabular-nums truncate">
                            {renderBlockPowerSummary(block)}
                            {block.cadence ? ` · ${block.cadence} rpm` : ''}
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => moveBlock(index, -1)}
                          disabled={index === 0}
                          aria-label="Move block up"
                          className="w-7 h-7 rounded bg-[#110e2d] border border-cyan-500/30 text-slate-300 hover:text-white disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBlock(index, 1)}
                          disabled={index === draft.blocks.length - 1}
                          aria-label="Move block down"
                          className="w-7 h-7 rounded bg-[#110e2d] border border-cyan-500/30 text-slate-300 hover:text-white disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateBlock(index)}
                          aria-label="Duplicate block"
                          className="w-7 h-7 rounded bg-[#110e2d] border border-cyan-500/30 text-cyan-200 hover:bg-cyan-500/20 flex items-center justify-center"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBlock(index)}
                          disabled={draft.blocks.length <= 1}
                          aria-label="Delete block"
                          className="w-7 h-7 rounded bg-[#190a26] border border-pink-500/35 text-pink-300 hover:bg-pink-500/20 disabled:opacity-30 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Selected Block Inspector */}
            {selectedBlock && (
              <div
                className="lg:col-span-6 rounded-xl bg-[#09071d] border border-cyan-500/35 p-3.5 space-y-3"
                data-testid="builder-block-inspector"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-display font-bold uppercase tracking-[0.14em] text-pink-300 flex items-center gap-1.5">
                    <Flame className="w-3.5 h-3.5" />
                    Block {selectedIndex + 1} Inspector
                  </div>
                  <select
                    value={selectedBlock.type}
                    onChange={(e) => {
                      const nextType = e.target.value as BuilderBlockType;
                      const defaults = createBuilderBlock(nextType);
                      updateSelectedBlock({
                        type: nextType,
                        label: selectedBlock.label || defaults.label,
                        powerLowPct:
                          nextType === 'steady'
                            ? selectedBlock.powerLowPct
                            : defaults.powerLowPct,
                        powerHighPct:
                          nextType === 'steady'
                            ? selectedBlock.powerLowPct
                            : defaults.powerHighPct,
                      });
                    }}
                    aria-label="Block type"
                    className="min-h-[34px] px-2.5 rounded bg-[#110e2d] border border-cyan-500/45 text-xs font-display font-bold text-white"
                  >
                    {(Object.keys(BLOCK_TYPE_META) as BuilderBlockType[]).map((type) => (
                      <option key={type} value={type}>
                        {BLOCK_TYPE_META[type].label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Label & Optional Cadence */}
                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-8">
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Step Label
                    </label>
                    <input
                      type="text"
                      value={selectedBlock.label}
                      onChange={(e) => updateSelectedBlock({ label: e.target.value })}
                      placeholder="e.g. Sweet Spot"
                      className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-500/35 text-xs text-white"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Cadence (RPM)
                    </label>
                    <input
                      type="number"
                      min={40}
                      max={140}
                      value={selectedBlock.cadence ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateSelectedBlock({
                          cadence: raw ? Math.max(40, Math.min(140, Number(raw))) : undefined,
                        });
                      }}
                      placeholder="Any"
                      className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-500/35 text-xs text-white tabular-nums"
                    />
                  </div>
                </div>

                {/* Intervals Block Editor */}
                {selectedBlock.type === 'intervals' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                          Repeats
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={selectedBlock.repeat}
                          onChange={(e) =>
                            updateSelectedBlock({
                              repeat: Math.max(1, Math.min(40, Number(e.target.value) || 1)),
                            })
                          }
                          className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-pink-400/45 text-xs text-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-pink-300 mb-1">
                          Work ({powerUnit === 'watts' ? 'W' : '% FTP'})
                        </label>
                        <input
                          type="number"
                          value={pctToDisplay(selectedBlock.onPowerPct, powerUnit, ftp)}
                          onChange={(e) =>
                            updateSelectedBlock({
                              onPowerPct: displayToPct(Number(e.target.value), powerUnit, ftp),
                            })
                          }
                          className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-pink-400/45 text-xs text-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-cyan-300 mb-1">
                          Rest ({powerUnit === 'watts' ? 'W' : '% FTP'})
                        </label>
                        <input
                          type="number"
                          value={pctToDisplay(selectedBlock.offPowerPct, powerUnit, ftp)}
                          onChange={(e) =>
                            updateSelectedBlock({
                              offPowerPct: displayToPct(Number(e.target.value), powerUnit, ftp),
                            })
                          }
                          className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-400/45 text-xs text-white tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-lg bg-[#0d0a24] border border-pink-500/30 p-2.5 space-y-1.5">
                        <div className="text-[10px] font-display font-bold uppercase text-pink-300">
                          Work Duration ({formatShortDuration(selectedBlock.onDurationSec)})
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10px] text-slate-400">
                            Min
                            <input
                              type="number"
                              min={0}
                              max={60}
                              value={selectedOnDur.min}
                              onChange={(e) =>
                                updateSelectedBlock({
                                  onDurationSec: Math.max(
                                    10,
                                    (Math.max(0, Number(e.target.value) || 0) * 60) + selectedOnDur.sec
                                  ),
                                })
                              }
                              className="mt-0.5 w-full min-h-[34px] px-2 rounded bg-[#060414] border border-slate-700 text-xs text-white tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-slate-400">
                            Sec
                            <input
                              type="number"
                              min={0}
                              max={59}
                              step={5}
                              value={selectedOnDur.sec}
                              onChange={(e) =>
                                updateSelectedBlock({
                                  onDurationSec: Math.max(
                                    10,
                                    selectedOnDur.min * 60 + Math.max(0, Math.min(59, Number(e.target.value) || 0))
                                  ),
                                })
                              }
                              className="mt-0.5 w-full min-h-[34px] px-2 rounded bg-[#060414] border border-slate-700 text-xs text-white tabular-nums"
                            />
                          </label>
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#0d0a24] border border-cyan-500/30 p-2.5 space-y-1.5">
                        <div className="text-[10px] font-display font-bold uppercase text-cyan-300">
                          Rest Duration ({formatShortDuration(selectedBlock.offDurationSec)})
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="text-[10px] text-slate-400">
                            Min
                            <input
                              type="number"
                              min={0}
                              max={60}
                              value={selectedOffDur.min}
                              onChange={(e) =>
                                updateSelectedBlock({
                                  offDurationSec: Math.max(
                                    10,
                                    (Math.max(0, Number(e.target.value) || 0) * 60) + selectedOffDur.sec
                                  ),
                                })
                              }
                              className="mt-0.5 w-full min-h-[34px] px-2 rounded bg-[#060414] border border-slate-700 text-xs text-white tabular-nums"
                            />
                          </label>
                          <label className="text-[10px] text-slate-400">
                            Sec
                            <input
                              type="number"
                              min={0}
                              max={59}
                              step={5}
                              value={selectedOffDur.sec}
                              onChange={(e) =>
                                updateSelectedBlock({
                                  offDurationSec: Math.max(
                                    10,
                                    selectedOffDur.min * 60 + Math.max(0, Math.min(59, Number(e.target.value) || 0))
                                  ),
                                })
                              }
                              className="mt-0.5 w-full min-h-[34px] px-2 rounded bg-[#060414] border border-slate-700 text-xs text-white tabular-nums"
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Single-Segment Block Editor */
                  <div className="space-y-3">
                    {/* Duration + Quick Presets */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase text-slate-400">
                          Duration ({formatShortDuration(selectedBlock.durationSec)})
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {QUICK_DURATION_PRESETS_SEC.map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => updateSelectedBlock({ durationSec: sec })}
                              className={`px-2 py-0.5 rounded text-[10px] font-display font-bold border ${
                                selectedBlock.durationSec === sec
                                  ? 'bg-cyan-500/25 border-cyan-300 text-white'
                                  : 'bg-[#110e2d] border-slate-700 text-slate-300 hover:border-cyan-400/50'
                              }`}
                            >
                              {sec / 60}m
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[10px] text-slate-400">
                          Minutes
                          <input
                            type="number"
                            min={0}
                            max={180}
                            value={selectedDur.min}
                            onChange={(e) =>
                              updateSelectedBlock({
                                durationSec: Math.max(
                                  10,
                                  Math.max(0, Number(e.target.value) || 0) * 60 + selectedDur.sec
                                ),
                              })
                            }
                            className="mt-0.5 w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-500/35 text-xs text-white tabular-nums"
                          />
                        </label>
                        <label className="text-[10px] text-slate-400">
                          Seconds
                          <input
                            type="number"
                            min={0}
                            max={59}
                            step={5}
                            value={selectedDur.sec}
                            onChange={(e) =>
                              updateSelectedBlock({
                                durationSec: Math.max(
                                  10,
                                  selectedDur.min * 60 + Math.max(0, Math.min(59, Number(e.target.value) || 0))
                                ),
                              })
                            }
                            className="mt-0.5 w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-500/35 text-xs text-white tabular-nums"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Power Controls */}
                    {selectedBlock.type === 'freeride' ? (
                      <div className="rounded-lg bg-purple-950/35 border border-purple-400/35 p-2.5 text-xs text-purple-200">
                        Free Ride block: ERG target releases so you can ride by feel or slope during this segment.
                      </div>
                    ) : selectedBlock.type === 'steady' ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[10px] font-bold uppercase text-slate-400">
                            Target Power ({powerUnit === 'watts' ? 'Watts' : '% FTP'})
                          </span>
                          <span className="font-display font-bold tabular-nums text-cyan-200">
                            {selectedBlock.powerLowPct}% FTP · {Math.round((selectedBlock.powerLowPct / 100) * ftp)} W (
                            {getPowerZone(selectedBlock.powerLowPct / 100).code})
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <input
                            type="range"
                            min={35}
                            max={180}
                            step={1}
                            value={selectedBlock.powerLowPct}
                            onChange={(e) => {
                              const pct = clampPct(Number(e.target.value));
                              updateSelectedBlock({ powerLowPct: pct, powerHighPct: pct });
                            }}
                            className="flex-1 accent-cyan-400"
                          />
                          <input
                            type="number"
                            value={pctToDisplay(selectedBlock.powerLowPct, powerUnit, ftp)}
                            onChange={(e) => {
                              const pct = displayToPct(Number(e.target.value), powerUnit, ftp);
                              updateSelectedBlock({ powerLowPct: pct, powerHighPct: pct });
                            }}
                            className="w-20 min-h-[36px] px-2 rounded bg-[#060414] border border-cyan-500/45 text-xs text-white tabular-nums text-right"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-cyan-300 mb-1">
                            Start ({powerUnit === 'watts' ? 'W' : '% FTP'})
                          </label>
                          <input
                            type="number"
                            value={pctToDisplay(selectedBlock.powerLowPct, powerUnit, ftp)}
                            onChange={(e) =>
                              updateSelectedBlock({
                                powerLowPct: displayToPct(Number(e.target.value), powerUnit, ftp),
                              })
                            }
                            className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-cyan-500/45 text-xs text-white tabular-nums"
                          />
                          <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                            {selectedBlock.powerLowPct}% · {Math.round((selectedBlock.powerLowPct / 100) * ftp)} W
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-pink-300 mb-1">
                            End ({powerUnit === 'watts' ? 'W' : '% FTP'})
                          </label>
                          <input
                            type="number"
                            value={pctToDisplay(selectedBlock.powerHighPct, powerUnit, ftp)}
                            onChange={(e) =>
                              updateSelectedBlock({
                                powerHighPct: displayToPct(Number(e.target.value), powerUnit, ftp),
                              })
                            }
                            className="w-full min-h-[36px] px-2.5 rounded bg-[#060414] border border-pink-500/45 text-xs text-white tabular-nums"
                          />
                          <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                            {selectedBlock.powerHighPct}% · {Math.round((selectedBlock.powerHighPct / 100) * ftp)} W
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-cyan-500/25 bg-[#08061a]/95 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportZwo}
              data-testid="btn-builder-export-zwo"
              className="min-h-[42px] px-3.5 rounded-md bg-[#110e2d] border border-cyan-500/50 text-cyan-100 hover:bg-cyan-500/20 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
            >
              <Download className="w-4 h-4 text-cyan-300" />
              Export .ZWO
            </button>
            {exportNotice && (
              <span className="text-xs text-emerald-300 font-semibold">{exportNotice}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSave(false)}
              data-testid="btn-builder-save"
              className="min-h-[42px] px-4 rounded-md bg-cyan-500/20 border border-cyan-400 text-cyan-100 hover:bg-cyan-500/35 font-display text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              Save to Library
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              data-testid="btn-builder-save-and-ride"
              className="min-h-[42px] px-5 rounded-md bg-gradient-to-r from-cyan-500 to-pink-500 text-slate-950 hover:brightness-110 font-display text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-[0_0_18px_rgba(0,240,255,0.35)]"
            >
              <Play className="w-4 h-4 fill-current" />
              Save &amp; Ride
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
