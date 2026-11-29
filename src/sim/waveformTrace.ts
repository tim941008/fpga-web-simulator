import { PortDefinition } from '../types/fpga';

export type WaveformTraceRange = 'current' | '1k' | '10k';
export type WaveformTriggerMode = 'rising' | 'falling' | 'high' | 'low';

export interface WaveformTraceSample {
  sequence: number;
  cycle: number;
  halfCycle: 0 | 1;
  values: Record<string, bigint>;
}

interface TrackedSignal {
  values: BigUint64Array;
  firstSequence: number;
}

export const MAX_WAVEFORM_TRACE_CYCLES = 10_000;
export const WAVEFORM_TRACE_CAPACITY = MAX_WAVEFORM_TRACE_CYCLES * 2 + 1;
export const MAX_WAVEFORM_TRACKED_SIGNALS = 96;
export const MAX_WAVEFORM_RENDER_SAMPLES = 2_000;

export class WaveformTraceBuffer {
  private readonly cycles = new Float64Array(WAVEFORM_TRACE_CAPACITY);
  private readonly halfCycles = new Uint8Array(WAVEFORM_TRACE_CAPACITY);
  private readonly signals = new Map<string, TrackedSignal>();
  private nextSequence = 0;

  reset(): void {
    this.cycles.fill(0);
    this.halfCycles.fill(0);
    this.signals.clear();
    this.nextSequence = 0;
  }

  trackSignals(names: readonly string[]): string[] {
    const added: string[] = [];
    for (const name of names) {
      if (this.signals.has(name)) continue;
      if (this.signals.size >= MAX_WAVEFORM_TRACKED_SIGNALS) break;
      this.signals.set(name, {
        values: new BigUint64Array(WAVEFORM_TRACE_CAPACITY),
        firstSequence: this.nextSequence,
      });
      added.push(name);
    }
    return added;
  }

  setTrackedSignals(names: readonly string[]): void {
    const selected = new Set(names.slice(0, MAX_WAVEFORM_TRACKED_SIGNALS));
    for (const name of this.signals.keys()) {
      if (!selected.has(name)) this.signals.delete(name);
    }
    this.trackSignals([...selected]);
  }

  record(cycle: number, halfCycle: 0 | 1, readSignal: (name: string) => bigint): void {
    const sequence = this.nextSequence;
    const slot = sequence % WAVEFORM_TRACE_CAPACITY;
    this.cycles[slot] = cycle;
    this.halfCycles[slot] = halfCycle;
    for (const [name, signal] of this.signals) {
      signal.values[slot] = BigInt.asUintN(64, readSignal(name));
    }
    this.nextSequence += 1;
  }

  getSamples(
    range: WaveformTraceRange = 'current',
    signalNames?: readonly string[],
    maxSamples = Infinity
  ): WaveformTraceSample[] {
    const firstSequence = Math.max(0, this.nextSequence - WAVEFORM_TRACE_CAPACITY);
    const latestSlot = (this.nextSequence - 1 + WAVEFORM_TRACE_CAPACITY) % WAVEFORM_TRACE_CAPACITY;
    const latestCycle = this.nextSequence > 0 ? this.cycles[latestSlot] : 0;
    const cycleWindow =
      range === '1k' ? 1_000 : range === '10k' ? MAX_WAVEFORM_TRACE_CYCLES : Infinity;
    const firstCycle = Number.isFinite(cycleWindow)
      ? Math.max(0, latestCycle - cycleWindow + 1)
      : -Infinity;
    const sequences: number[] = [];

    for (let sequence = firstSequence; sequence < this.nextSequence; sequence += 1) {
      const slot = sequence % WAVEFORM_TRACE_CAPACITY;
      const cycle = this.cycles[slot];
      if (cycle < firstCycle) continue;
      sequences.push(sequence);
    }

    const stride = Number.isFinite(maxSamples) && maxSamples > 0
      ? Math.max(1, Math.ceil(sequences.length / Math.floor(maxSamples)))
      : 1;
    const selectedSignals = signalNames ? new Set(signalNames) : null;
    const samples: WaveformTraceSample[] = [];

    for (let index = 0; index < sequences.length; index += stride) {
      const sequence = sequences[index];
      const slot = sequence % WAVEFORM_TRACE_CAPACITY;
      const cycle = this.cycles[slot];
      const values: Record<string, bigint> = {};
      for (const [name, signal] of this.signals) {
        if (sequence >= signal.firstSequence && (!selectedSignals || selectedSignals.has(name))) {
          values[name] = signal.values[slot];
        }
      }
      samples.push({
        sequence,
        cycle,
        halfCycle: this.halfCycles[slot] as 0 | 1,
        values,
      });
    }

    const lastSequence = sequences[sequences.length - 1];
    if (samples.length > 0 && samples[samples.length - 1].sequence !== lastSequence) {
      const slot = lastSequence % WAVEFORM_TRACE_CAPACITY;
      const values: Record<string, bigint> = {};
      for (const [name, signal] of this.signals) {
        if (
          lastSequence >= signal.firstSequence &&
          (!selectedSignals || selectedSignals.has(name))
        ) {
          values[name] = signal.values[slot];
        }
      }
      samples.push({
        sequence: lastSequence,
        cycle: this.cycles[slot],
        halfCycle: this.halfCycles[slot] as 0 | 1,
        values,
      });
    }
    return samples;
  }

  get sampleCount(): number {
    return Math.min(this.nextSequence, WAVEFORM_TRACE_CAPACITY);
  }

  get trackedSignalCount(): number {
    return this.signals.size;
  }

  get allocatedBytes(): number {
    let bytes = this.cycles.byteLength + this.halfCycles.byteLength;
    for (const signal of this.signals.values()) bytes += signal.values.byteLength;
    return bytes;
  }
}

export function estimateWaveformBufferBytes(signalCount: number): number {
  return (
    WAVEFORM_TRACE_CAPACITY * (Float64Array.BYTES_PER_ELEMENT + Uint8Array.BYTES_PER_ELEMENT) +
    Math.min(MAX_WAVEFORM_TRACKED_SIGNALS, Math.max(0, Math.floor(signalCount))) *
      WAVEFORM_TRACE_CAPACITY *
      BigUint64Array.BYTES_PER_ELEMENT
  );
}

function vcdIdentifier(index: number): string {
  const radix = 94;
  let value = index;
  let identifier = '';
  do {
    identifier = String.fromCharCode(33 + (value % radix)) + identifier;
    value = Math.floor(value / radix);
  } while (value > 0);
  return identifier;
}

function vcdReference(name: string): string {
  return name.replace(/[\s.$\\]/g, '_');
}

function formatVcdValue(value: bigint, width: number, identifier: string): string {
  const bits = BigInt.asUintN(width, value).toString(2).padStart(width, '0');
  if (width === 1) return `${bits}${identifier}`;
  return `b${bits} ${identifier}`;
}

export function createVcdDump(
  topModule: string,
  signalDefs: readonly PortDefinition[],
  selectedNames: readonly string[],
  samples: readonly WaveformTraceSample[],
  date = new Date()
): string {
  const selected = new Set(selectedNames);
  const defs = signalDefs.filter((def) => selected.has(def.name));
  if (defs.length === 0) throw new Error('Select at least one signal to export.');
  if (samples.length === 0) throw new Error('There are no captured samples to export.');

  const identifiers = new Map(defs.map((def, index) => [def.name, vcdIdentifier(index)]));
  const lines = [
    `$date ${date.toUTCString()} $end`,
    '$version FPGA Web Simulator $end',
    '$timescale 1ns $end',
    '$comment Timestamps are ordered capture samples; each sample advances one time unit. $end',
    `$scope module ${vcdReference(topModule)} $end`,
  ];

  for (const def of defs) {
    const range = def.width > 1 ? ` [${def.msb}:${def.lsb}]` : '';
    lines.push(
      `$var wire ${def.width} ${identifiers.get(def.name)} ${vcdReference(def.name)}${range} $end`
    );
  }
  lines.push('$upscope $end', '$enddefinitions $end', '#0', '$dumpvars');

  const previous = new Map<string, bigint>();
  for (const def of defs) {
    const value = samples[0].values[def.name];
    if (value === undefined) {
      lines.push(def.width === 1
        ? `x${identifiers.get(def.name)}`
        : `b${'x'.repeat(def.width)} ${identifiers.get(def.name)}`);
      continue;
    }
    previous.set(def.name, value);
    lines.push(formatVcdValue(value, def.width, identifiers.get(def.name)!));
  }
  lines.push('$end');

  for (let index = 1; index < samples.length; index += 1) {
    const sample = samples[index];
    const changes: string[] = [];
    for (const def of defs) {
      const value = sample.values[def.name];
      if (value === undefined || previous.get(def.name) === value) continue;
      previous.set(def.name, value);
      changes.push(formatVcdValue(value, def.width, identifiers.get(def.name)!));
    }
    if (changes.length > 0) {
      lines.push(`#${index}`, ...changes);
    }
  }

  return `${lines.join('\n')}\n`;
}

export function findWaveformTrigger(
  samples: readonly WaveformTraceSample[],
  signalName: string,
  mode: WaveformTriggerMode
): number | null {
  let previous: bigint | undefined;
  for (const sample of samples) {
    const current = sample.values[signalName];
    if (current === undefined) continue;
    const wasHigh = previous !== undefined && previous !== 0n;
    const isHigh = current !== 0n;
    if (
      (mode === 'high' && isHigh) ||
      (mode === 'low' && !isHigh) ||
      (mode === 'rising' && previous !== undefined && !wasHigh && isHigh) ||
      (mode === 'falling' && previous !== undefined && wasHigh && !isHigh)
    ) {
      return sample.sequence;
    }
    previous = current;
  }
  return null;
}
