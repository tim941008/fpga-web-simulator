# Wave Viewer UX Redesign Report

**Result: PASS** — Browser validation confirmed the redesigned viewer's default signal focus, collapsible advanced signals, sparse bus labels, zoom, and cursor-value readouts. The existing Signal Monitor remains available.

## Before and after

The before image is from the earlier 10k-cycle viewer, before the UX changes. The after image shows the redesigned viewer with advanced matrix and LED buses expanded.

| Before | After |
| --- | --- |
| ![Wave viewer before redesign](docs/waveform-upgrade-10k.png) | ![Wave viewer after redesign](docs/waveform-ux-redesign-after.png) |

## Rendering strategy

- Bus samples are grouped into contiguous stable-value segments. A value label is rendered only when its segment is wide enough to read; short segments become subdued, deduplicated activity marks instead of a label at every sample.
- Scalar signals retain exact transitions when zoomed in. When more samples are visible than horizontal pixels, the renderer aggregates each pixel's samples into low/high activity, keeping transitions visible without drawing every sample.
- The default view selects a one-bit clock and a counter when available. Other signals, including matrix, LED, and LCD buses, are under a collapsed **Advanced signals** section. Users can select up to 96 signals.
- Clock traces receive lower-contrast, thinner styling than other scalar signals. Signal names use a stronger visual weight than bus values.
- Zoom levels range from 1× to 1024×. Panning moves through the retained range while following the newest data remains available.
- Clicking a trace sets Cursor A; Shift-clicking sets Cursor B. The readout shows selected-signal values at each cursor and the cycle delta, rather than adding labels throughout the waveform.

## Browser observations and performance

The viewer was exercised in the browser with a 10k-cycle trace. The after screenshot was captured with five tracked signals.

| Observation | Result |
| --- | --- |
| Default selection after reload | `CLOCK_50` and `counter`; advanced signals collapsed |
| Advanced signals | Matrix and LED buses could be expanded and selected |
| Bus labels at 1× | 0 labels for the tested dense trace; short spans were represented by activity marks |
| Bus labels at 1024× | 22 readable labels appeared as value spans widened |
| Cursor readout | Cursor A/B showed their cycles and values for selected signals |
| Trace throughput | 10k cycles at approximately 515k cycles/sec in the observed browser session |
| Trace-buffer allocation | 0.48 MiB with the two default signals; 0.93 MiB with five selected signals |

These are observations from one browser session, not a controlled cross-device benchmark. The renderer bounds dense scalar path work to the 960-pixel plot width; the existing trace buffer remains capped at 20,001 edge samples and 96 tracked signals.

## Usability improvements

- Dense buses no longer compete with the trace by repeating hexadecimal labels at every sample.
- The default view focuses on the clock and counter, with less prominent clock rendering and other signals available on demand.
- Zooming in reveals detailed transitions and readable bus values; zooming out aggregates dense scalar activity and suppresses labels that cannot fit.
- Cursor values and cycle distance provide precise inspection without filling the whole timeline with values.
- Range selection, pan, trigger, radix selection, VCD export, and the original Signal Monitor remain available.

## Validation

- Browser: verified default selection and collapsed advanced section, expansion/selection of additional buses, 1× and 1024× label behavior, and Cursor A/B values.
- Focused Vitest checks: **12 passed** across `waveformDisplay.test.ts`, `waveformTrace.test.ts`, and `clockPolarity.test.ts`.
- Vite production build: **passed**.
- TypeScript check: still reports the existing error at `src/config/__tests__/autoDetection.test.ts:302` (`HardwareComponentConfig` union does not guarantee `signalName`); no waveform files are implicated.
- Full Vitest suite was not rerun for this redesign. The earlier Phase C.5 run recorded 188 passing tests and one unrelated QSF-removal audit failure on `src/i18n/translations.ts`.
