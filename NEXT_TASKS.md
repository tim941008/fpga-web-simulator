# Pending Tasks & Roadmap (`NEXT_TASKS.md`)

## Current Status (`v2.2.0` — 2026-12-01)
- **Completed:**
  - **Phase B:** Removed QSF and introduced customizable `HardwareConfig` (`CLOCK`, `SWITCH`, `KEY`, `LED`, `SEVEN_SEGMENT`, `MATRIX`) with `localStorage` persistence.
  - **Phase C.1:** Multi-file / folder / ZIP import, `ProjectExplorer`, SystemVerilog `package` topological ordering, ascending packed bit range support (`[0:15]`), and high-speed `SimulationEngine`.
  - **Phase C.2:** Wave Viewer expansion (`24`/`48`/`96`/`All`, sticky labels, high contrast) and Warm FPGA Lab theme.
  - **Phase C.3:** `LCD_CHARACTER` 16×2 display supporting **SMIMS VeriInstrument `Text LCD display`** (12-bit, `RST`, linear 32-cell wrap, `0xFC..0xEF`, Character Pattern `0x00..0x5E`) and **HD44780** mode, plus `Example 5: LCD Hello World`.
  - **Phase C.5 & Stabilization:** `CodeEditor`, `WaveformTraceBuffer` / `AdvancedWaveformPanel`, `BUG-01`–`BUG-17` fixes, bounded Verilator loop unrolling, and large-project compatibility audit (`COMPATIBILITY_REPORT.md`).

---

## Remaining Enhancement Backlog (Future Features)

1. **SystemVerilog Packed/Unpacked Structs (`typedef struct`)**
   - Add `<memberdtype>` lowering in `VerilogXMLParser` (`src/vendor/8bitworkshop/hdl/vxmlparser.ts`) so `typedef struct packed` packets can be simulated.
2. **Wide Vector (>64-Bit) Support in `FpgaRuntime` (`LIM-002`, `LIM-003`)**
   - Extend `FpgaRuntime` and `HDLModuleJS` to expose packed ports wider than 64 bits via multi-word `Uint32Array` reads/writes.
3. **Memory Array Inspector Tab (`LIM-004`)**
   - Add a dedicated RAM/ROM table viewer for 1D/2D unpacked arrays (`isArrayType(vd.dtype)`).
4. **`.vcd` Waveform Export & Multiple Active Matrix Displays**
   - Add Value Change Dump (`.vcd`) export in `SignalMonitor` / `AdvancedWaveformPanel` and simultaneous multi-`MATRIX` rendering on the Board tab.
