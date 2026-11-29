import { describe, expect, it } from 'vitest';
import { PortDefinition } from '../../types/fpga';
import {
  getDefaultWaveformSignals,
  groupWaveformBusSegments,
  isClockSignal,
} from '../waveformDisplay';

const signal = (
  name: string,
  width: number,
  direction: PortDefinition['direction'] = 'output'
): PortDefinition => ({
  name,
  width,
  direction,
  msb: width - 1,
  lsb: 0,
});

describe('waveform display helpers', () => {
  it('recognizes common clock names without classifying clock enables as clocks', () => {
    for (const name of ['clk', 'clock', 'clk_i', 'i_clk', 'sys_clk', 'CLOCK_50']) {
      expect(isClockSignal(name)).toBe(true);
    }
    expect(isClockSignal('clock_enable')).toBe(false);
    expect(isClockSignal('clk_en')).toBe(false);
  });

  it('defaults to the clock and counter instead of all top-level buses', () => {
    const defs = [
      signal('CLOCK_50', 1, 'input'),
      signal('MATRIX_ROW', 16),
      signal('MATRIX_COL', 16),
      signal('counter', 8, 'inout'),
    ];

    expect(getDefaultWaveformSignals(defs)).toEqual(['CLOCK_50', 'counter']);
  });

  it('chooses up to two useful signals when a clock or counter is absent', () => {
    expect(
      getDefaultWaveformSignals([
        signal('data', 8),
        signal('state', 4, 'inout'),
        signal('status', 1),
      ])
    ).toEqual(['state', 'status']);
  });

  it('groups stable bus values and starts a new segment across missing samples', () => {
    expect(groupWaveformBusSegments([1n, 1n, 2n, 2n, undefined, 2n, 3n])).toEqual([
      { startIndex: 0, endIndex: 1, value: 1n },
      { startIndex: 2, endIndex: 3, value: 2n },
      { startIndex: 5, endIndex: 5, value: 2n },
      { startIndex: 6, endIndex: 6, value: 3n },
    ]);
  });
});
