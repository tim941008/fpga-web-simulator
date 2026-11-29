import { PortDefinition } from '../types/fpga';

export interface WaveformBusSegment {
  startIndex: number;
  endIndex: number;
  value: bigint;
}

export function isClockSignal(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return /^(?:(?:i|sys)?(?:clk|clock)|(?:clk|clock)(?:i|sys)?)(?:\d+)?$/.test(normalized);
}

export function getDefaultWaveformSignals(signalDefs: readonly PortDefinition[]): string[] {
  const defaults: string[] = [];
  const clock = signalDefs.find((def) => def.width === 1 && isClockSignal(def.name));
  const counter = signalDefs.find((def) => /^(?:counter|count|cnt)(?:$|[_\d])/i.test(def.name));

  if (clock) defaults.push(clock.name);
  if (counter && !defaults.includes(counter.name)) defaults.push(counter.name);

  while (defaults.length < Math.min(2, signalDefs.length)) {
    const fallback =
      signalDefs.find((def) => !defaults.includes(def.name) && def.direction === 'inout') ??
      signalDefs.find((def) => !defaults.includes(def.name) && def.width === 1) ??
      signalDefs.find((def) => !defaults.includes(def.name));
    if (!fallback) break;
    defaults.push(fallback.name);
  }

  return defaults;
}

export function groupWaveformBusSegments(
  values: readonly (bigint | undefined)[]
): WaveformBusSegment[] {
  const segments: WaveformBusSegment[] = [];
  let current: WaveformBusSegment | null = null;

  values.forEach((value, index) => {
    if (value === undefined) {
      current = null;
      return;
    }

    if (current && current.value === value) {
      current.endIndex = index;
      return;
    }

    current = { startIndex: index, endIndex: index, value };
    segments.push(current);
  });

  return segments;
}
