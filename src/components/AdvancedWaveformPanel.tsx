import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Minus, MoveLeft, MoveRight, Plus, Search } from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { PortDefinition } from '../types/fpga';
import {
  createVcdDump,
  findWaveformTrigger,
  MAX_WAVEFORM_TRACKED_SIGNALS,
  WaveformTraceBuffer,
  WaveformTraceRange,
  WaveformTriggerMode,
} from '../sim/waveformTrace';
import {
  getDefaultWaveformSignals,
  groupWaveformBusSegments,
  isClockSignal,
} from '../sim/waveformDisplay';
import { UiTheme } from '../config/uiPreferences';

type RadixMode = 'hex' | 'bin' | 'dec';

interface AdvancedWaveformPanelProps {
  signalDefs: PortDefinition[];
  trace: WaveformTraceBuffer;
  traceRevision: number;
  topModule: string;
  radix: RadixMode;
  t: TranslationDict;
  theme: UiTheme;
  onTrackSignals: (names: string[]) => void;
}

interface CursorPosition {
  sequence: number;
  cycle: number;
  values: Record<string, bigint>;
}

const RANGE_OPTIONS: WaveformTraceRange[] = ['current', '1k', '10k'];
const ZOOM_OPTIONS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024] as const;
const CHART_WIDTH = 960;
const LANE_HEIGHT = 38;

const formatBusValue = (value: bigint, width: number, radix: RadixMode): string => {
  const masked = BigInt.asUintN(width, value);
  if (radix === 'hex') return `0x${masked.toString(16).toUpperCase()}`;
  if (radix === 'bin') return `0b${masked.toString(2).padStart(width, '0')}`;
  return masked.toString(10);
};

const signalPath = (values: Array<bigint | undefined>): string => {
  if (values.length === 0) return '';

  if (values.length > CHART_WIDTH) {
    const bucketCount = CHART_WIDTH;
    const bucketSize = values.length / bucketCount;
    let path = '';

    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
      const start = Math.floor(bucket * bucketSize);
      const end = Math.min(values.length, Math.ceil((bucket + 1) * bucketSize));
      let hasLow = false;
      let hasHigh = false;
      for (let index = start; index < end; index += 1) {
        const value = values[index];
        if (value === undefined) continue;
        if (value === 0n) hasLow = true;
        else hasHigh = true;
      }

      const x = (bucket / bucketCount) * CHART_WIDTH;
      const y = hasHigh ? 9 : 27;
      if (hasLow && hasHigh) path += ` M ${x} 9 V 27`;
      else if (hasLow || hasHigh) path += ` M ${x} ${y} H ${x + CHART_WIDTH / bucketCount}`;
    }

    return path;
  }

  let path = '';
  let previous: bigint | undefined;
  values.forEach((value, index) => {
    if (value === undefined) {
      previous = undefined;
      return;
    }
    const x = (index / Math.max(1, values.length - 1)) * CHART_WIDTH;
    const y = value === 0n ? 27 : 9;
    if (previous === undefined) path += `${path ? ' ' : ''}M ${x} ${y}`;
    else if ((previous === 0n) !== (value === 0n)) path += ` H ${x} V ${y}`;
    previous = value;
  });
  if (previous !== undefined) path += ` H ${CHART_WIDTH}`;
  return path;
};

export const AdvancedWaveformPanel: React.FC<AdvancedWaveformPanelProps> = ({
  signalDefs,
  trace,
  traceRevision,
  topModule,
  radix,
  t,
  theme,
  onTrackSignals,
}) => {
  const isWarm = theme === 'warm-lab';
  const availableDefs = useMemo(
    () => signalDefs.slice(0, MAX_WAVEFORM_TRACKED_SIGNALS),
    [signalDefs]
  );
  const primarySignalNames = useMemo(
    () => getDefaultWaveformSignals(availableDefs),
    [availableDefs]
  );
  const [range, setRange] = useState<WaveformTraceRange>('current');
  const [zoom, setZoom] = useState<(typeof ZOOM_OPTIONS)[number]>(1);
  const [panStart, setPanStart] = useState(0);
  const [followLatest, setFollowLatest] = useState(true);
  const [selectedNames, setSelectedNames] = useState<string[]>(() => primarySignalNames);
  const [triggerSignal, setTriggerSignal] = useState('');
  const [triggerMode, setTriggerMode] = useState<WaveformTriggerMode>('rising');
  const [triggerSequence, setTriggerSequence] = useState<number | null>(null);
  const [triggerMessage, setTriggerMessage] = useState('');
  const [cursorA, setCursorA] = useState<CursorPosition | null>(null);
  const [cursorB, setCursorB] = useState<CursorPosition | null>(null);
  const [exportMessage, setExportMessage] = useState('');
  const userChangedSelection = useRef(false);

  useEffect(() => {
    const available = new Set(availableDefs.map((def) => def.name));
    setSelectedNames((current) => {
      const retained = current.filter((name) => available.has(name));
      if (userChangedSelection.current) return retained;
      return primarySignalNames;
    });
  }, [availableDefs, primarySignalNames]);

  useEffect(() => {
    onTrackSignals(selectedNames);
  }, [onTrackSignals, selectedNames]);

  useEffect(() => {
    if (!selectedNames.includes(triggerSignal)) {
      setTriggerSignal(selectedNames[0] ?? '');
    }
  }, [selectedNames, triggerSignal]);

  const rangeSamples = useMemo(
    () => trace.getSamples(range, selectedNames),
    [range, selectedNames, trace, traceRevision]
  );
  const selectedDefs = availableDefs.filter((def) => selectedNames.includes(def.name));
  const primaryDefs = availableDefs.filter((def) => primarySignalNames.includes(def.name));
  const advancedDefs = availableDefs.filter((def) => !primarySignalNames.includes(def.name));
  const viewLength = Math.max(1, Math.ceil(rangeSamples.length / zoom));
  const maxPanStart = Math.max(0, rangeSamples.length - viewLength);
  const viewStart = followLatest ? maxPanStart : Math.min(panStart, maxPanStart);
  const viewSamples = rangeSamples.slice(viewStart, viewStart + viewLength);
  const currentCycle = viewSamples[viewSamples.length - 1]?.cycle ?? 0;
  const bytesMiB = trace.allocatedBytes / (1024 * 1024);

  const setRangeAndFollow = (next: WaveformTraceRange) => {
    setRange(next);
    setFollowLatest(true);
    setPanStart(0);
    setTriggerSequence(null);
    setTriggerMessage('');
    setCursorA(null);
    setCursorB(null);
  };

  const pan = (direction: -1 | 1) => {
    setFollowLatest(false);
    setPanStart((current) =>
      Math.max(0, Math.min(maxPanStart, (followLatest ? maxPanStart : current) + direction * Math.max(1, Math.floor(viewLength * 0.75))))
    );
  };

  const toggleSignal = (name: string) => {
    userChangedSelection.current = true;
    setSelectedNames((current) => {
      if (current.includes(name)) return current.filter((item) => item !== name);
      if (current.length >= MAX_WAVEFORM_TRACKED_SIGNALS) return current;
      return [...current, name];
    });
  };

  const handleTrigger = () => {
    const samples = trace.getSamples(range, selectedNames);
    const found = findWaveformTrigger(samples, triggerSignal, triggerMode);
    setTriggerSequence(found);
    setTriggerMessage(found === null ? t.waveTriggerNotFound : t.waveTriggerFound);
    if (found !== null) {
      const displayIndex = rangeSamples.findIndex((sample) => sample.sequence >= found);
      if (displayIndex >= 0) {
        const nextStart = Math.max(0, displayIndex - Math.floor(viewLength / 2));
        setFollowLatest(false);
        setPanStart(Math.min(nextStart, maxPanStart));
      }
    }
  };

  const handleChartClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (viewSamples.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width))
    );
    const index = Math.round(fraction * (viewSamples.length - 1));
    const sample = viewSamples[index];
    if (!sample) return;
    const cursor = { sequence: sample.sequence, cycle: sample.cycle, values: sample.values };
    if (event.shiftKey) setCursorB(cursor);
    else setCursorA(cursor);
  };

  const handleExport = () => {
    try {
      const started = performance.now();
      const samples = trace.getSamples(range, selectedNames);
      const vcd = createVcdDump(topModule, signalDefs, selectedNames, samples);
      const exportMs = performance.now() - started;
      const blob = new Blob([vcd], { type: 'text/vcd' });
      const safeTop = topModule.replace(/[^a-zA-Z0-9_-]/g, '_') || 'trace';
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `${safeTop}-${range}.vcd`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setExportMessage(
        t.waveExportMetrics
          .replace('{bytes}', blob.size.toLocaleString())
          .replace('{ms}', exportMs.toFixed(1))
      );
    } catch (error) {
      setExportMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const cursorIndex = (cursor: CursorPosition | null) =>
    cursor ? viewSamples.findIndex((sample) => sample.sequence === cursor.sequence) : -1;
  const cursorAIndex = cursorIndex(cursorA);
  const cursorBIndex = cursorIndex(cursorB);
  const triggerIndex =
    triggerSequence === null
      ? -1
      : viewSamples.findIndex((sample) => sample.sequence >= triggerSequence);

  const renderSignalOption = (def: PortDefinition) => (
    <label key={def.name} className="flex items-center gap-2 py-1 text-xs text-slate-300">
      <input
        type="checkbox"
        checked={selectedNames.includes(def.name)}
        onChange={() => toggleSignal(def.name)}
        aria-label={`${t.waveSelectSignals}: ${def.name}`}
      />
      <span className="truncate font-mono">{def.name}</span>
      <span className="ml-auto shrink-0 text-[10px] text-slate-500">{def.width}</span>
    </label>
  );

  return (
    <section
      className={`mb-4 rounded-xl border p-3 ${
        isWarm ? 'border-amber-500/25 bg-amber-950/10' : 'border-cyan-500/20 bg-slate-950/30'
      }`}
      aria-label={t.waveAdvancedTitle}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-slate-100">{t.waveAdvancedTitle}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            {t.waveRangeLabel}
            <select
              aria-label={t.waveRangeLabel}
              value={range}
              onChange={(event) => setRangeAndFollow(event.target.value as WaveformTraceRange)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option === 'current'
                    ? t.waveCurrentTrace
                    : option === '1k'
                      ? t.waveLast1k
                      : t.waveLast10k}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setZoom((current) => ZOOM_OPTIONS[Math.max(0, ZOOM_OPTIONS.indexOf(current) - 1)])}
            disabled={zoom === 1}
            aria-label={t.waveZoomOut}
            className="rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-200 disabled:opacity-40"
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="min-w-10 text-center text-xs text-slate-300">{zoom}×</span>
          <button
            type="button"
            onClick={() =>
              setZoom((current) =>
                ZOOM_OPTIONS[Math.min(ZOOM_OPTIONS.length - 1, ZOOM_OPTIONS.indexOf(current) + 1)]
              )
            }
            disabled={zoom === ZOOM_OPTIONS[ZOOM_OPTIONS.length - 1]}
            aria-label={t.waveZoomIn}
            className="rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-200 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => pan(-1)}
            disabled={viewStart <= 0}
            aria-label={t.wavePanEarlier}
            className="rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-200 disabled:opacity-40"
          >
            <MoveLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => pan(1)}
            disabled={viewStart >= maxPanStart}
            aria-label={t.wavePanLater}
            className="rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-200 disabled:opacity-40"
          >
            <MoveRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={selectedNames.length === 0 || rangeSamples.length === 0}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${
              isWarm
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-100'
                : 'border-cyan-400/35 bg-cyan-500/15 text-cyan-100'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            {t.waveExportVcd}
          </button>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(210px,260px)_1fr]">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-100">
            <span>{t.wavePrimarySignals}</span>
            <span className="text-[10px] font-normal text-slate-500">
              {selectedNames.length}/{MAX_WAVEFORM_TRACKED_SIGNALS}
            </span>
          </div>
          <div>{primaryDefs.map(renderSignalOption)}</div>
          {advancedDefs.length > 0 && (
            <details className="mt-2 border-t border-slate-800 pt-2">
              <summary className="cursor-pointer select-none text-xs font-semibold text-slate-400 hover:text-slate-200">
                {t.waveAdvancedSignals} ({advancedDefs.filter((def) => selectedNames.includes(def.name)).length}/
                {advancedDefs.length})
              </summary>
              <div className="mt-2 max-h-40 overflow-auto pr-1">{advancedDefs.map(renderSignalOption)}</div>
            </details>
          )}
          {signalDefs.length > MAX_WAVEFORM_TRACKED_SIGNALS && (
            <p className="mt-1 text-[10px] text-amber-200">{t.waveSignalLimit}</p>
          )}
          <div className="mt-2 border-t border-slate-800 pt-2 text-[10px] text-slate-500">
            {t.waveBufferUsage
              .replace('{signals}', String(trace.trackedSignalCount))
              .replace('{mib}', bytesMiB.toFixed(2))}
          </div>
        </div>

        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-300">{t.waveTrigger}</span>
            <select
              aria-label={t.waveTriggerSignal}
              value={triggerSignal}
              onChange={(event) => setTriggerSignal(event.target.value)}
              className="max-w-40 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              {selectedDefs.map((def) => (
                <option key={def.name} value={def.name}>
                  {def.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t.waveTrigger}
              value={triggerMode}
              onChange={(event) => setTriggerMode(event.target.value as WaveformTriggerMode)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              <option value="rising">{t.waveTriggerRising}</option>
              <option value="falling">{t.waveTriggerFalling}</option>
              <option value="high">{t.waveTriggerHigh}</option>
              <option value="low">{t.waveTriggerLow}</option>
            </select>
            <button
              type="button"
              onClick={handleTrigger}
              disabled={!triggerSignal || rangeSamples.length === 0}
              className="rounded-md border border-rose-400/35 bg-rose-500/10 px-2 py-1 text-rose-100 disabled:opacity-40"
            >
              {t.waveFindTrigger}
            </button>
            {triggerMessage && <span className="text-slate-300">{triggerMessage}</span>}
          </div>

          {viewSamples.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-6 text-center text-xs text-slate-400">
              {t.waveNoSamples}
            </div>
          ) : selectedDefs.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-6 text-center text-xs text-slate-400">
              {t.waveNoSelection}
            </div>
          ) : (
            <div className="max-h-[380px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/80 p-2">
              {selectedDefs.map((def) => {
                const values = viewSamples.map((sample) => sample.values[def.name]);
                const isClock = def.width === 1 && isClockSignal(def.name);
                const path = def.width === 1 ? signalPath(values) : '';
                const width = Math.max(1, viewSamples.length - 1);
                const xAt = (index: number) => (index / width) * CHART_WIDTH;
                const markerX = (index: number) => xAt(Math.max(0, index));
                const cursorAX = cursorAIndex >= 0 ? markerX(cursorAIndex) : null;
                const cursorBX = cursorBIndex >= 0 ? markerX(cursorBIndex) : null;
                const triggerX = triggerIndex >= 0 ? markerX(triggerIndex) : null;
                const busSegments = def.width > 1 ? groupWaveformBusSegments(values) : [];
                const visibleBusSegments: Array<{
                  start: number;
                  end: number;
                  value: bigint;
                  label: string;
                }> = [];
                const activityBins = new Set<number>();

                for (const segment of busSegments) {
                  const start = xAt(segment.startIndex);
                  const end = xAt(segment.endIndex);
                  const label = formatBusValue(segment.value, def.width, radix);
                  const minLabelWidth = label.length * 7 + 18;
                  if (end - start >= minLabelWidth) {
                    visibleBusSegments.push({ start, end, value: segment.value, label });
                  } else {
                    activityBins.add(Math.floor(start / 3) * 3);
                  }
                }
                const activityPath = [...activityBins].map((x) => `M ${x} 13 V 25`).join(' ');

                return (
                  <div key={def.name} className="grid grid-cols-[150px_minmax(300px,1fr)] items-center gap-3">
                    <div className="truncate font-mono text-xs font-semibold text-slate-100" title={def.name}>
                      {def.name}
                      {def.width > 1 ? ` [${def.msb}:${def.lsb}]` : ''}
                    </div>
                    <svg
                      viewBox={`0 0 ${CHART_WIDTH} ${LANE_HEIGHT}`}
                      preserveAspectRatio="none"
                      className="h-10 w-full cursor-crosshair border-b border-slate-800/80"
                      onClick={handleChartClick}
                      role="img"
                      aria-label={`${def.name} waveform`}
                    >
                      <line
                        x1="0"
                        y1="18"
                        x2={CHART_WIDTH}
                        y2="18"
                        stroke={def.width === 1 ? '#1e293b' : '#0f172a'}
                        strokeWidth="1"
                      />
                      {def.width === 1 ? (
                        <path
                          d={path}
                          fill="none"
                          stroke={isClock ? '#64748b' : isWarm ? '#fbbf24' : '#34d399'}
                          strokeWidth={isClock ? '1' : '1.8'}
                          opacity={isClock ? '0.55' : '0.9'}
                        />
                      ) : (
                        <>
                          <line x1="0" y1="9" x2={CHART_WIDTH} y2="9" stroke="#334155" strokeWidth="1" />
                          <line x1="0" y1="27" x2={CHART_WIDTH} y2="27" stroke="#334155" strokeWidth="1" />
                          {activityPath && (
                            <path d={activityPath} fill="none" stroke="#475569" strokeWidth="1" opacity="0.5" />
                          )}
                          {visibleBusSegments.map((segment, index) => {
                            const inset = Math.min(7, (segment.end - segment.start) / 3);
                            const center = (segment.start + segment.end) / 2;
                            return (
                              <g key={`${def.name}-${index}-${segment.start}`}>
                                <path
                                  d={`M ${segment.start} 18 L ${segment.start + inset} 9 H ${segment.end - inset} L ${segment.end} 18 L ${segment.end - inset} 27 H ${segment.start + inset} Z`}
                                  fill="#0b1220"
                                  stroke="#64748b"
                                  strokeWidth="1"
                                  opacity="0.85"
                                />
                                <text
                                  x={center}
                                  y="21"
                                  textAnchor="middle"
                                  fill="#94a3b8"
                                  fontSize="9"
                                  fontFamily="monospace"
                                >
                                  {segment.label}
                                </text>
                              </g>
                            );
                          })}
                        </>
                      )}
                      {triggerX !== null && (
                        <line x1={triggerX} y1="0" x2={triggerX} y2={LANE_HEIGHT} stroke="#fb7185" strokeDasharray="3 2" />
                      )}
                      {cursorAX !== null && (
                        <line x1={cursorAX} y1="0" x2={cursorAX} y2={LANE_HEIGHT} stroke="#38bdf8" strokeWidth="1.5" />
                      )}
                      {cursorBX !== null && (
                        <line x1={cursorBX} y1="0" x2={cursorBX} y2={LANE_HEIGHT} stroke="#c084fc" strokeWidth="1.5" />
                      )}
                    </svg>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
            <span>{t.waveCursorHint}</span>
            <span>
              {t.waveCursorA}: {cursorA ? `C${cursorA.cycle}` : '—'} · {t.waveCursorB}:{' '}
              {cursorB ? `C${cursorB.cycle}` : '—'} · {t.waveCursorDelta}:{' '}
              {cursorA && cursorB ? Math.abs(cursorB.cycle - cursorA.cycle) : '—'}
            </span>
            <span>{t.waveCurrentCycle.replace('{cycle}', String(currentCycle))}</span>
          </div>
          {(cursorA || cursorB) && (
            <div className="mt-2 overflow-auto rounded-lg border border-slate-800 bg-slate-950/70">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
                <span className="text-xs font-semibold text-slate-200">{t.waveCursorReadout}</span>
                <span className="text-[10px] text-slate-400">
                  {cursorA ? `${t.waveCursorA}: C${cursorA.cycle}` : ''}
                  {cursorA && cursorB ? ' · ' : ''}
                  {cursorB ? `${t.waveCursorB}: C${cursorB.cycle}` : ''}
                </span>
              </div>
              <div className="grid max-h-40 grid-cols-[minmax(130px,1fr)_repeat(2,minmax(90px,auto))] overflow-auto px-3 py-1 text-[11px]">
                <span className="py-1 font-semibold text-slate-500">{t.colSignal}</span>
                <span className="py-1 font-semibold text-sky-300">{t.waveCursorA}</span>
                <span className="py-1 font-semibold text-violet-300">{t.waveCursorB}</span>
                {selectedDefs.map((def) => (
                  <React.Fragment key={`cursor-${def.name}`}>
                    <span className="truncate py-1 pr-3 font-mono font-semibold text-slate-200">
                      {def.name}
                    </span>
                    <code className="py-1 pr-3 text-slate-300">
                      {cursorA?.values[def.name] === undefined
                        ? '—'
                        : formatBusValue(cursorA.values[def.name], def.width, radix)}
                    </code>
                    <code className="py-1 text-slate-300">
                      {cursorB?.values[def.name] === undefined
                        ? '—'
                        : formatBusValue(cursorB.values[def.name], def.width, radix)}
                    </code>
                  </React.Fragment>
                ))}
              </div>
            </div>
          )}
          {exportMessage && (
            <div role="status" className="mt-1 min-h-4 text-[10px] text-slate-400">
              {exportMessage}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
