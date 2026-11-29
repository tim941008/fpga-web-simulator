import { describe, expect, it } from 'vitest';
import { PortDefinition } from '../../types/fpga';
import {
  createVcdDump,
  estimateWaveformBufferBytes,
  findWaveformTrigger,
  MAX_WAVEFORM_TRACE_CYCLES,
  WaveformTraceBuffer,
  WaveformTraceSample,
} from '../waveformTrace';

const defs: PortDefinition[] = [
  { name: 'clk', direction: 'input', width: 1, msb: 0, lsb: 0 },
  { name: 'count', direction: 'output', width: 4, msb: 3, lsb: 0 },
];

describe('waveform trace', () => {
  it('retains the last 1k and 10k cycles in a bounded edge ring buffer', () => {
    const trace = new WaveformTraceBuffer();
    trace.trackSignals(['clk', 'count']);

    for (let cycle = 0; cycle <= MAX_WAVEFORM_TRACE_CYCLES; cycle += 1) {
      trace.record(cycle, 1, (name) => (name === 'clk' ? 1n : BigInt(cycle & 15)));
      trace.record(cycle, 0, (name) => (name === 'clk' ? 0n : BigInt(cycle & 15)));
    }

    const last1k = trace.getSamples('1k');
    const last10k = trace.getSamples('10k');
    expect(last1k[0].cycle).toBe(9_001);
    expect(last1k.at(-1)?.cycle).toBe(10_000);
    expect(last10k[0].cycle).toBe(1);
    expect(last10k.at(-1)?.cycle).toBe(10_000);
    expect(trace.sampleCount).toBe(20_001);
    expect(trace.allocatedBytes).toBe(estimateWaveformBufferBytes(2));
  });

  it('starts recording newly selected signals at the selection point', () => {
    const trace = new WaveformTraceBuffer();
    trace.trackSignals(['clk']);
    trace.record(0, 0, () => 0n);
    trace.trackSignals(['count']);
    trace.record(1, 1, (name) => (name === 'clk' ? 1n : 3n));

    const samples = trace.getSamples();
    expect(samples[0].values).toEqual({ clk: 0n });
    expect(samples[1].values).toEqual({ clk: 1n, count: 3n });
  });

  it('writes VCD headers, scalar and bus values, and only selected signals', () => {
    const samples: WaveformTraceSample[] = [
      { sequence: 10, cycle: 0, halfCycle: 0, values: { clk: 0n, count: 1n } },
      { sequence: 11, cycle: 1, halfCycle: 1, values: { clk: 1n, count: 3n } },
      { sequence: 12, cycle: 1, halfCycle: 0, values: { clk: 0n, count: 3n } },
    ];
    const vcd = createVcdDump(
      'top',
      defs,
      ['clk', 'count'],
      samples,
      new Date('2026-01-02T03:04:05.000Z')
    );

    expect(vcd).toContain('$timescale 1ns $end');
    expect(vcd).toContain('$scope module top $end');
    expect(vcd).toContain('$var wire 1 ! clk $end');
    expect(vcd).toContain('$var wire 4 " count [3:0] $end');
    expect(vcd).toContain('0!');
    expect(vcd).toContain('b0001 "');
    expect(vcd).toContain('1!');
    expect(vcd).toContain('b0011 "');
    expect(vcd).toContain('$enddefinitions $end');
    expect(vcd).not.toContain('unknown');
  });

  it('finds value and edge triggers on captured bus or bit signals', () => {
    const samples: WaveformTraceSample[] = [
      { sequence: 2, cycle: 1, halfCycle: 0, values: { clk: 0n } },
      { sequence: 3, cycle: 1, halfCycle: 1, values: { clk: 1n } },
      { sequence: 4, cycle: 2, halfCycle: 0, values: { clk: 0n } },
    ];

    expect(findWaveformTrigger(samples, 'clk', 'rising')).toBe(3);
    expect(findWaveformTrigger(samples, 'clk', 'falling')).toBe(4);
    expect(findWaveformTrigger(samples, 'clk', 'high')).toBe(3);
    expect(findWaveformTrigger(samples, 'clk', 'low')).toBe(2);
    expect(findWaveformTrigger(samples, 'missing', 'high')).toBeNull();
  });
});
