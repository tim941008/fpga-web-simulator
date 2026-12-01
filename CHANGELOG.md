# Changelog

All notable releases of **Web FPGA Simulator** are documented here. Detailed release reports live in `docs/releases/`.

---

## `v2.2.0` *(Released on `main`)* — 2026-12-01
- **16×2 Character LCD (`LCD_CHARACTER`, Phase C.3):** Added realistic 16×2 LCD display supporting **SMIMS VeriInstrument `Text LCD display`** (12-bit `DB[7:0]` / `RS` / `RW` / `EN` / `RST`, linear 32-cell wrap, `0xFC..0xEF` commands, Character Pattern `0x00=Space..0x5E=~`) and standard **HD44780** mode, plus `Example 5: LCD Hello World` and [SMIMS_LCD_DEVELOPER_GUIDE.md](SMIMS_LCD_DEVELOPER_GUIDE.md).
- **Waveform UX & Code Editor (Phase C.5):** Added typed `WaveformTraceBuffer` (`AdvancedWaveformPanel.tsx`) and syntax-highlighted `CodeEditor.tsx`.
- **Wave Viewer & Warm FPGA Lab Theme (Phase C.2):** Configurable `Visible Signals` (`24`, `48`, `96`, `All`, persisted), sticky signal labels, alternating rows, high-contrast waveforms, and persisted `FPGA Lab` / `Classic` theme switcher.
- **Project Stabilization (`BUG-01`–`BUG-17`) & SV Compatibility:** Scoped `localStorage` hardware configs per project/top module, ascending packed bit ranges (`[0:15]`), SystemVerilog `package` dependency ordering, bounded Verilator loop unrolling (`--unroll-count 256 --unroll-stmts 65536`), and [COMPATIBILITY_REPORT.md](COMPATIBILITY_REPORT.md).
- Details: [docs/releases/v2.2.0-phase-c2.md](docs/releases/v2.2.0-phase-c2.md) | [SMIMS_LCD_DEVELOPER_GUIDE.md](SMIMS_LCD_DEVELOPER_GUIDE.md)

## `v2.1.0` *(Phase C.1 — Released on `main` `76b16a6`)* — 2026-11-19
- **Multi-File Projects:** Multi-file, folder, ZIP, and drag-and-drop import, Project Explorer, Top Module selector, multi-directory `-I` includes in Verilator worker, and 4 multi-file example projects.
- **High-Speed `SimulationEngine`:** React-decoupled time-sliced cycle stepping (`1 Hz`–`100 kHz`, `Unlimited`, `10`–`100k` batch runs) with live telemetry.
- **Stabilization:** Fixed stale `FpgaRuntime` leak on compile failure (`CRIT-03`), downgraded regex validation to advisory warnings with strict-ancestor file filtering (`CRIT-02`), hardened ZIP/folder import (`MAJ-01`), and committed `package-lock.json` (`MAJ-04`).
- **Verification:** CI Runs #16/#17 passed; live GitHub Pages deployment verified (`80,000 cycles/sec` on 1k counter batch, `0` errors).
- Details: [docs/releases/v2.1.0-phase-c1.md](docs/releases/v2.1.0-phase-c1.md)

## `v2.0.0` *(Phase B — `0480711`)* — 2026-11-19
- Removed Quartus QSF support and introduced versioned customizable `HardwareConfig` (`CLOCK`, `SWITCH`, `KEY`, `LED`, `SEVEN_SEGMENT`, `MATRIX`) with `localStorage` persistence.
- Added independent 16×16 Matrix Row/Column bit ordering (`15→0` / `0→15`), polarity, and UI Preview Pattern mode.
- Split and lazy-loaded `binaryen` WASM codegen chunk in Vite.
- Historical review: [docs/history/PHASE_B_MERGE_REVIEW.md](docs/history/PHASE_B_MERGE_REVIEW.md)
