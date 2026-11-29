# Advanced Waveform System Validation

**Result: PASS** — Browser validation covered the waveform controls and VCD exports, and the exported 10k VCD opened successfully in GTKWave.

## Browser validation

Validated the running app at `http://127.0.0.1:5173/` using the `top_fpga_demo` Complete FPGA Suite preset and the Verilator WebAssembly backend.

| Feature | Result |
| --- | --- |
| Current trace, last 1k cycles, and last 10k cycles | PASS; each range rendered and exported |
| VCD export | PASS; 10k export downloaded as `top_fpga_demo-10k.vcd` |
| Zoom and pan | PASS; zoomed from 1× to 2× and panned earlier/later |
| Signal selection | PASS; deselected and reselected `CLOCK_50`; the tracked-signal count updated |
| Bus radix | PASS; HEX, DEC, and BIN values were displayed |
| Trigger | PASS; rising-edge trigger found on `CLOCK_50` and centered the view |
| Dual cursors | PASS; both cursors appeared with a cycle delta |
| Existing Signal Monitor | PASS; existing viewer remained available |

### Browser screenshots

The images below are captures from the running browser preview.

![1k trace range with trigger and dual cursors](docs/waveform-upgrade-1k.png)

![10k trace range with trigger, dual cursors, and export metrics](docs/waveform-upgrade-10k.png)

## Performance observations

Measurements are from this browser session using the demo project; they are observations, not cross-device benchmarks.

| Measurement | Observed |
| --- | --- |
| 10,000-cycle batch | 23–33 ms (about 299k–444k cycles/sec across two runs) |
| Typed trace buffer | 1.39 MiB for 8 selected signals |
| 1k VCD export | 83,124 bytes in 3.7 ms |
| 10k VCD export | 846,393 bytes in 30.9 ms |
| Current-trace VCD export | 846,393 bytes in 15.9 ms |

The trace ring is bounded to 20,001 edge samples and 96 selected signals. Rendering is decimated to at most 2,000 samples; VCD export uses the retained full-resolution samples.

## GTKWave compatibility

Opened the browser-downloaded `top_fpga_demo-10k.vcd` in the installed GTKWave application. GTKWave remained open with the VCD path in its window title (`GTKWave - ...top_fpga_demo-10k.vcd`), confirming that the generated file was accepted.

The VCD declares a 1 ns timescale and advances timestamps by capture-sample order. It is structurally compatible with GTKWave, but timestamps do not represent calibrated wall-clock or target-clock periods.

## Automated checks

- `waveformTrace.test.ts` and `clockPolarity.test.ts`: **8 passed**.
- Vite production bundle: **passed**.
- Full Vitest suite: **188 passed, 1 failed**. The unrelated QSF-removal audit flags `src/i18n/translations.ts`.
- TypeScript check: blocked by the unrelated union-narrowing error at `src/config/__tests__/autoDetection.test.ts:302`.
