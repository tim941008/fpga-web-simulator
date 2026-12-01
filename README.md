# Web FPGA Simulator

A browser-based FPGA hardware simulator built with **React**, **TypeScript**, **Vite**, and **TailwindCSS**, powered by a **Verilator WebAssembly** backend and a **fully customizable Hardware Component Configuration system**. Upload Verilog (`.v`, `.sv`) and memory initialization files (`.hex`, `.mem`) and map any Verilog port to interactive FPGA peripherals directly in your browser.

## Features

- **Verilog HDL simulation** — In-browser compilation and cycle-accurate evaluation of combinational and sequential RTL via Verilator WebAssembly (`verilator_bin.wasm`)
- **HDL code editor** — Verilog/SystemVerilog syntax highlighting with synchronized line numbers (`CodeEditor`)
- **Multi-file & Package Projects** — Multi-file, folder, ZIP, and drag-and-drop import, Project Explorer, Top Module selector, SystemVerilog `package` dependency ordering, and 5 built-in multi-file examples
- **Customizable Hardware Configuration** — Add, remove, rename, and map `CLOCK`, `SWITCH`, `KEY`, `LED`, `SEVEN_SEGMENT`, `MATRIX`, and `LCD_CHARACTER` components to any Verilog signal with live port validation and project-scoped `localStorage` persistence
- **16×2 Character LCD (`LCD_CHARACTER`)** — Supports **SMIMS VeriInstrument `Text LCD display`** (12-bit, `RST`, 2×16 linear wrap, `0xFC..0xEF` commands, Character Pattern `0x00=Space..0x5E=~`) and standard **HD44780** mode; see [SMIMS_LCD_DEVELOPER_GUIDE.md](SMIMS_LCD_DEVELOPER_GUIDE.md)
- **Independent Switch & Key Controls** — Configurable bit widths, MSB→LSB / LSB→MSB bit ordering, Active-HIGH / Active-LOW polarity, initial states, momentary or toggle key behavior (pointer + keyboard), and custom bit labels
- **Configurable LEDs & 7-Segment Displays** — Custom colors, polarity, arbitrary `a`–`g` & `dp` segment bit mapping, and multiple independent display instances
- **16×16 LED Dot-Matrix Viewer** — Independent Row (`15→0` / `0→15`) and Column (`15→0` / `0→15`) bit ordering and polarity, time-based POV scan retention, plus an editable UI Preview Pattern mode (never overwrites live Verilog signals)
- **High-Speed Simulation & Waveform Viewer** — `SimulationEngine` (`1 Hz`–`100 kHz`, `Unlimited`, `10`–`100k` batch) + typed `WaveformTraceBuffer` with Hex, Binary, Decimal radix modes and `24`/`48`/`96`/`All` signal limits
- **Bilingual UI & Themes** — Built-in English (`en`) and Traditional Chinese (`zh-TW`) localization with `FPGA Lab` / `Classic` themes

## Quick Start

```bash
npm install
npm run dev
```

Run unit tests with Vitest:

```bash
npm test
```

For production build and GitHub Pages deployment instructions, see [DEPLOYMENT.md](DEPLOYMENT.md).

## Limitations & Compatibility

See [LIMITATIONS.md](LIMITATIONS.md) for current simulation/runtime constraints and [COMPATIBILITY_REPORT.md](COMPATIBILITY_REPORT.md) for the large SystemVerilog project compatibility audit.

## License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) for details.  
*(Note: Vendored Verilator WASM binaries and HDL runtime files in `src/vendor/8bitworkshop/` and `public/verilator/` are licensed under GPL-3.0; see `src/vendor/8bitworkshop/LICENSE`.)*
