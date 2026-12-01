import {
  LcdCharacterComponentConfig,
  LcdCharEncoding,
  LcdControllerMode,
} from '../types/hardwareConfig';

export const LCD_ROWS = 2;
export const LCD_COLS = 16;
export const LCD_LINEAR_SIZE = LCD_ROWS * LCD_COLS; // 32 cells (SMIMS VeriInstrument)
export const LCD_DDRAM_LINE_LEN = 40;
export const LCD_DDRAM_SIZE = LCD_ROWS * LCD_DDRAM_LINE_LEN; // 80 bytes (HD44780)

export interface LcdSignalSample {
  data: number; // 8-bit unsigned (0..255)
  rs: 0 | 1;
  rw: 0 | 1;
  en: 0 | 1;
  rst: 0 | 1;
}

export interface LcdState {
  ddram: number[];
  cursorAddr: number;
  displayShift: number;
  increment: boolean;
  shiftOnWrite: boolean;
  displayOn: boolean;
  cursorVisible: boolean;
  cursorBlink: boolean;
  charBlink: boolean;
  charInvert: boolean;
  prevEn: 0 | 1;
  writeCount: number;
  lastCommand: number | null;
  charEncoding: LcdCharEncoding;
  controllerMode: LcdControllerMode;
}

function blankByteFor(encoding: LcdCharEncoding): number {
  return encoding === 'ascii' ? 0x20 : 0x00;
}

export function createInitialLcdState(
  charEncoding: LcdCharEncoding = 'pattern-00',
  controllerMode: LcdControllerMode = 'veri-instrument'
): LcdState {
  const size = controllerMode === 'veri-instrument' ? LCD_LINEAR_SIZE : LCD_DDRAM_SIZE;
  return {
    ddram: new Array<number>(size).fill(blankByteFor(charEncoding)),
    cursorAddr: 0,
    displayShift: 0,
    increment: true,
    shiftOnWrite: false,
    displayOn: true,
    cursorVisible: controllerMode === 'veri-instrument',
    cursorBlink: false,
    charBlink: false,
    charInvert: false,
    prevEn: 0,
    writeCount: 0,
    lastCommand: null,
    charEncoding,
    controllerMode,
  };
}

function advanceHd44780Cursor(addr: number, delta: 1 | -1): number {
  if (delta === 1) {
    if (addr === 39) return 40;
    if (addr >= 79) return 0;
    return addr + 1;
  }
  if (addr === 0) return 79;
  if (addr === 40) return 39;
  return addr - 1;
}

/**
 * Applies a single latched command or data write (mutates `state` in place for hot-loop speed).
 */
export function applyLcdWrite(state: LcdState, rs: 0 | 1, rawByte: number): void {
  const byte = rawByte & 0xff;
  state.writeCount += 1;

  if (state.controllerMode === 'veri-instrument') {
    if (rs === 0) {
      state.lastCommand = byte;
      switch (byte) {
        case 0xfc:
          state.cursorVisible = false;
          state.cursorBlink = false;
          break;
        case 0xfd:
          state.cursorVisible = true;
          state.cursorBlink = false;
          break;
        case 0xff:
          state.cursorVisible = true;
          state.cursorBlink = true;
          break;
        case 0xfb:
          state.charBlink = true;
          break;
        case 0xf7:
          state.charInvert = true;
          break;
        case 0xef:
          state.charBlink = false;
          state.charInvert = false;
          break;
        default:
          break;
      }
      return;
    }

    // Character data: write at cursor (0..31) and advance linearly with wrap
    state.ddram[state.cursorAddr] = byte;
    state.cursorAddr = (state.cursorAddr + 1) % LCD_LINEAR_SIZE;
    return;
  }

  // Standard HD44780 mode
  if (rs === 1) {
    state.ddram[state.cursorAddr] = byte;
    state.cursorAddr = advanceHd44780Cursor(
      state.cursorAddr,
      state.increment ? 1 : -1
    );
    if (state.shiftOnWrite) {
      state.displayShift =
        (state.displayShift + (state.increment ? 1 : LCD_DDRAM_LINE_LEN - 1)) %
        LCD_DDRAM_LINE_LEN;
    }
    return;
  }

  state.lastCommand = byte;
  if (byte === 0x01) {
    state.ddram.fill(blankByteFor(state.charEncoding));
    state.cursorAddr = 0;
    state.displayShift = 0;
    state.increment = true;
  } else if ((byte & 0xfe) === 0x02) {
    state.cursorAddr = 0;
    state.displayShift = 0;
  } else if ((byte & 0xfc) === 0x04) {
    state.increment = (byte & 0x02) !== 0;
    state.shiftOnWrite = (byte & 0x01) !== 0;
  } else if ((byte & 0xf8) === 0x08) {
    state.displayOn = (byte & 0x04) !== 0;
    state.cursorVisible = (byte & 0x02) !== 0;
    state.cursorBlink = (byte & 0x01) !== 0;
  } else if ((byte & 0xf0) === 0x10) {
    const shiftDisplay = (byte & 0x08) !== 0;
    const shiftRight = (byte & 0x04) !== 0;
    if (shiftDisplay) {
      state.displayShift =
        (state.displayShift + (shiftRight ? LCD_DDRAM_LINE_LEN - 1 : 1)) %
        LCD_DDRAM_LINE_LEN;
    } else {
      state.cursorAddr = advanceHd44780Cursor(
        state.cursorAddr,
        shiftRight ? 1 : -1
      );
    }
  } else if ((byte & 0x80) !== 0) {
    const addr = byte & 0x7f;
    if (addr < LCD_DDRAM_LINE_LEN) {
      state.cursorAddr = addr;
    } else if (addr >= 0x40 && addr < 0x40 + LCD_DDRAM_LINE_LEN) {
      state.cursorAddr = LCD_DDRAM_LINE_LEN + (addr - 0x40);
    }
  }
}

/**
 * Steps the LCD state from a sampled HDL signal snapshot.
 * - `rst === 1`: immediately clears the display buffer and homes cursor to (0, 0).
 * - Otherwise latches on `en` falling edge (`prevEn === 1 && en === 0`) when `rw === 0`.
 */
export function stepLcdState(state: LcdState, sample: LcdSignalSample): void {
  if (sample.rst === 1) {
    state.ddram.fill(blankByteFor(state.charEncoding));
    state.cursorAddr = 0;
    state.displayShift = 0;
    state.increment = true;
    state.shiftOnWrite = false;
    state.displayOn = true;
    if (state.controllerMode === 'hd44780') {
      state.cursorVisible = false;
      state.cursorBlink = false;
      state.charBlink = false;
      state.charInvert = false;
    }
    state.prevEn = sample.en;
    return;
  }

  const fallingEdge = state.prevEn === 1 && sample.en === 0;
  state.prevEn = sample.en;

  if (fallingEdge && sample.rw === 0) {
    applyLcdWrite(state, sample.rs, sample.data);
  }
}

/**
 * Reads the configured LCD signals from a signal snapshot (or `readSignal` callback)
 * and builds an `LcdSignalSample`.
 */
export function extractLcdSample(
  config: LcdCharacterComponentConfig,
  read: (signalName: string) => bigint
): LcdSignalSample {
  const data = Number(read(config.dataSignalName) & 0xffn);
  const rs: 0 | 1 = (read(config.rsSignalName) & 1n) !== 0n ? 1 : 0;
  const rw: 0 | 1 =
    config.rwSignalName && (read(config.rwSignalName) & 1n) !== 0n ? 1 : 0;
  const en: 0 | 1 = (read(config.enSignalName) & 1n) !== 0n ? 1 : 0;
  let rst: 0 | 1 = 0;
  if (config.rstSignalName) {
    const rawRst = (read(config.rstSignalName) & 1n) !== 0n;
    rst = (config.rstPolarity === 'active-low' ? !rawRst : rawRst) ? 1 : 0;
  }
  return { data, rs, rw, en, rst };
}

export function cloneLcdState(state: LcdState): LcdState {
  return {
    ...state,
    ddram: state.ddram.slice(),
  };
}

export function decodeLcdChar(
  code: number,
  encoding: LcdCharEncoding = 'pattern-00'
): string {
  const c = code & 0xff;
  if (encoding === 'pattern-00') {
    // Character pattern table: 0x00 = space (' ') .. 0x5E = '~', 0x5F..0xFF = space
    if (c <= 0x5e) return String.fromCharCode(c + 0x20);
    return ' ';
  }
  if (c >= 0x20 && c <= 0x7d) return String.fromCharCode(c);
  if (c === 0x7e) return '→';
  if (c === 0x7f) return '←';
  if (c === 0xdf) return '°';
  return ' ';
}

export interface LcdDisplayView {
  lines: [string[], string[]];
  cursor: { row: 0 | 1; col: number } | null;
}

export function getLcdDisplayView(state: LcdState): LcdDisplayView {
  if (!state.displayOn) {
    return {
      lines: [new Array(LCD_COLS).fill(' '), new Array(LCD_COLS).fill(' ')],
      cursor: null,
    };
  }

  const row0: string[] = [];
  const row1: string[] = [];

  if (state.controllerMode === 'veri-instrument') {
    for (let col = 0; col < LCD_COLS; col++) {
      row0.push(decodeLcdChar(state.ddram[col], state.charEncoding));
      row1.push(decodeLcdChar(state.ddram[LCD_COLS + col], state.charEncoding));
    }
    const cursor = state.cursorVisible
      ? {
          row: (state.cursorAddr < LCD_COLS ? 0 : 1) as 0 | 1,
          col: state.cursorAddr % LCD_COLS,
        }
      : null;
    return { lines: [row0, row1], cursor };
  }

  for (let col = 0; col < LCD_COLS; col++) {
    const offset = (state.displayShift + col) % LCD_DDRAM_LINE_LEN;
    row0.push(decodeLcdChar(state.ddram[offset], state.charEncoding));
    row1.push(decodeLcdChar(state.ddram[LCD_DDRAM_LINE_LEN + offset], state.charEncoding));
  }

  let cursor: { row: 0 | 1; col: number } | null = null;
  if (state.cursorVisible) {
    const row: 0 | 1 = state.cursorAddr < LCD_DDRAM_LINE_LEN ? 0 : 1;
    const lineAddr =
      row === 0 ? state.cursorAddr : state.cursorAddr - LCD_DDRAM_LINE_LEN;
    const visCol =
      (lineAddr - state.displayShift + LCD_DDRAM_LINE_LEN) % LCD_DDRAM_LINE_LEN;
    if (visCol >= 0 && visCol < LCD_COLS) {
      cursor = { row, col: visCol };
    }
  }

  return { lines: [row0, row1], cursor };
}
