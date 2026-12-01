# Project Context & Architecture (`PROJECT_CONTEXT.md`)

## 1. Overview
- **Project:** Web FPGA Simulator (`fpga-web-simulator`, `v2.2.0`)
- **Repository:** `https://github.com/tim941008/fpga-web-simulator`
- **Live GitHub Pages URL:** `https://tim941008.github.io/fpga-web-simulator/`
- **Stack:** React 18, TypeScript 5.6, Vite 5.4 (`base: './'`), TailwindCSS 3.4, `lucide-react`, `binaryen@^101.0.0`, `fflate`, `vitest@^2.1.8`.
- **Localization & Themes:** English (`en`) and Traditional Chinese (`zh-TW`) (`src/i18n/translations.ts`); `warm-lab` (`FPGA Lab`) and `classic` (`Classic`) UI themes (`src/config/uiPreferences.ts`).

## 2. Architecture
- **Verilator WebAssembly Worker (`public/verilator/`):**
  - `verilator-worker.js` loads `verilator_bin.js` and `verilator_bin.wasm` (6.15 MB, GPL-3.0).
  - Reconstructs nested directories in Emscripten FS, passes `-I.` and `-I<dir>`, uses `--unroll-count 256 --unroll-stmts 65536` for bounded loop unrolling, restores original filenames for diagnostics, and returns `obj_dir/V<top>.xml`.
- **Multi-File Project & Dependency Pipeline (`src/project/`):**
  - `projectImport.ts`: Multi-file, recursive folder, ZIP (`fflate`), and drag-and-drop import (caps: `200` files / `10 MB`).
  - `projectModel.ts` & `projectCompile.ts`: Module scanning, top-module detection, SystemVerilog `package` topological ordering (`orderSourcesByPackageDependencies`), and strict-ancestor filtering (`selectFilesForTop`).
- **HDL Compiler, Runtime & Engine (`src/vendor/8bitworkshop/hdl/` & `src/sim/`):**
  - `VerilogXMLParser` (`vxmlparser.ts`), `HDLModuleWASM` (`hdlwasm.ts` + `binaryen-shim.ts`), and `HDLModuleJS` (`hdlruntime.ts`), supporting both ascending (`[0:15]`) and descending (`[15:0]`) packed bit ranges.
  - `FpgaRuntime` (`fpgaRuntime.ts`): Wraps the compiled model, enforces a 30 s worker compile timeout, expands `@addr` in `$readmemh`/`$readmemb`, and exposes `compile()`, `getSignals()`, `readSignal()`, `setSignal()`, `makeCycleStepper()`, `stepEdge()`, `reset()`, and `dispose()`.
  - `SimulationEngine` (`simulationEngine.ts`): Time-sliced `MessageChannel`/adaptive-timer cycle scheduler (`1 Hz`–`100 kHz`, `Unlimited`, `10`–`100k` batch).
  - `WaveformTraceBuffer` (`waveformTrace.ts`): Typed-array cycle/edge waveform recorder.
- **Customizable Hardware Configuration Layer (`src/types/hardwareConfig.ts`, `src/config/`):**
  - Supports `CLOCK`, `SWITCH`, `KEY`, `LED`, `SEVEN_SEGMENT`, `MATRIX`, and `LCD_CHARACTER` (SMIMS VeriInstrument 2×16 linear + HD44780).
  - `hardwareMapping.ts`, `matrixMapping.ts`, `lcdController.ts`.
  - `configPersistence.ts`: Project- and top-module-scoped `localStorage` persistence (`web_fpga_sim_hardware_configs_v2`) with strict schema validation and automatic recovery.
- **UI Components (`src/components/`):**
  - `BoardView.tsx`, `LcdCharacterDisplay.tsx`, `SevenSegmentDisplay.tsx`, `MatrixViewer.tsx`, `SignalMonitor.tsx`, `AdvancedWaveformPanel.tsx`, `ClockControls.tsx`, `HardwareConfigPanel.tsx`, `ProjectExplorer.tsx`, `CodeEditor.tsx`.
