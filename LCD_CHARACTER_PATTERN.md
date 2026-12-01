# LCD Character Pattern 編碼規格與修改紀錄 (`LCD_CHARACTER_PATTERN.md`)

**更新日期：** 2026-12-01  
**適用元件：** `LCD_CHARACTER`（16×2 字元型 LCD 顯示器）

---

## 1. Character Pattern 對照規則

依據實驗室／課程指定之 `Character pattern` 字元編碼表，**預設字元編碼模式（`pattern-00`）** 採用相對於標準 ASCII 位移 `-0x20` 的編碼方式：

| 編碼範圍（Hex） | 對應字元 | 轉換公式 |
|---|---|---|
| `0x00` | `space`（空白 `' '`） | `code + 0x20`（`0x20`） |
| `0x01` – `0x0F` | `!` `"` `#` `$` `%` `&` `'` `(` `)` `*` `+` `,` `-` `.` `/` | `code + 0x20`（`0x21`–`0x2F`） |
| `0x10` – `0x19` | `0` – `9` | `code + 0x20`（`0x30`–`0x39`） |
| `0x1A` – `0x20` | `:` `;` `<` `=` `>` `?` `@` | `code + 0x20`（`0x3A`–`0x40`） |
| `0x21` – `0x3A` | `A` – `Z` | `code + 0x20`（`0x41`–`0x5A`） |
| `0x3B` – `0x40` | `[` `\` `]` `^` `_` `` ` `` | `code + 0x20`（`0x5B`–`0x60`） |
| `0x41` – `0x5A` | `a` – `z` | `code + 0x20`（`0x61`–`0x7A`） |
| `0x5B` – `0x5E` | `{` `\|` `}` `~` | `code + 0x20`（`0x7B`–`0x7E`） |
| `0x5F` – `0xFF` | `space character`（空白 `' '`） | 固定回傳 `' '` |

> 註：在 Hardware Configuration 面板中仍保留 **Character Pattern / 字元編碼表** 下拉選單，可依需求切換 `Pattern Table (0x00=Space .. 0x5E=~)`（預設）或 `Standard ASCII (0x20=Space)`。

---

## 2. 控制器模式：SMIMS VeriInstrument `Text LCD display`（2×16, 12-bit，預設）

為完整相容 **SMIMS VeriInstrument `Text LCD display`** 硬體行為，預設控制器模式（`controllerMode: 'veri-instrument'`）採用以下規格：

1. **獨立 `RST` 腳清屏歸零**：`rst === 1` 時立即清空 32 格顯示緩衝區並將游標歸回 `(0, 0)`。
2. **2×16（32 格）線性緩衝區（無 40-col 隱藏區）**：
   - 第 1 行固定顯示 `buf[0..15]`，第 2 行固定顯示 `buf[16..31]`。
   - 寫完第 1 行第 16 格（`cursor = 15`）後，下一字元自動換行寫入第 2 行第 1 格（`cursor = 16`），寫滿 32 格後繞回 `0`。
3. **專屬控制指令（`RS = 0, R/W = 0`，於 `EN: 1 → 0` 負緣觸發）**：
   - `0xFC`：隱藏游標（Hide Cursor）
   - `0xFD`：顯示游標（Show Cursor）
   - `0xFF`：顯示並閃爍游標（Blink Cursor）
   - `0xFB`：字元閃爍（Character Blink）
   - `0xF7`：字元反白（Character Invert）
   - `0xEF`：恢復預設字元顯示（Default Character）

> 若使用標準 HD44780（`0x01`/`0x80`/`0xC0`），可在 Hardware Configuration 面板將 **Controller Mode / 控制器模式** 切換為 `Standard HD44780 (2×40 DDRAM)`。

---

## 3. 程式碼修改摘要

1. **型別擴充**（[src/types/hardwareConfig.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/types/hardwareConfig.ts)）
   - 新增 `LcdCharEncoding = 'pattern-00' | 'ascii'` 與 `LcdCharacterComponentConfig.charEncoding`。
2. **HD44780 解碼與 DDRAM 空白字元修正**（[src/config/lcdController.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/config/lcdController.ts)）
   - `decodeLcdChar(code, encoding = 'pattern-00')` 實作 `0x00..0x5E → String.fromCharCode(c + 0x20)` 與 `0x5F..0xFF → ' '`。
   - `createInitialLcdState()`、`0x01` Clear Display 與 `rst` 重設在 `pattern-00` 模式下改用 `0x00`（空白）填充 DDRAM，避免因 `0x20` 對應 `@` 而造成清空畫面出現滿屏 `@`。
3. **預設配置、持久化與 UI 控制**
   - [src/config/defaultHardwareConfig.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/config/defaultHardwareConfig.ts)：預設 `charEncoding: 'pattern-00'`。
   - [src/config/configPersistence.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/config/configPersistence.ts)：驗證選填 `charEncoding` 欄位並向下相容舊設定。
   - [src/components/HardwareConfigPanel.tsx](file:///c:/Users/User/Desktop/SIM_QQ/src/components/HardwareConfigPanel.tsx)、[src/i18n/translations.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/i18n/translations.ts)：新增雙語 `Character Pattern / 字元編碼表` 選項。
   - [src/components/BoardView.tsx](file:///c:/Users/User/Desktop/SIM_QQ/src/components/BoardView.tsx)、[src/App.tsx](file:///c:/Users/User/Desktop/SIM_QQ/src/App.tsx)：依 `charEncoding` 初始化與同步 LCD 狀態。
4. **內建範例更新**（[src/presets/exampleProjects.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/presets/exampleProjects.ts)）
   - `Example 5: LCD Hello World`（`lcd_hello_ctrl.v`）改為輸出 `ASCII - 8'h20` 字元碼，與新編碼表完全對齊。
5. **單元與端到端測試**（[src/config/__tests__/lcdCharacter.test.ts](file:///c:/Users/User/Desktop/SIM_QQ/src/config/__tests__/lcdCharacter.test.ts)）
   - 驗證 `0x00..0x5E`、`0x5F..0xFF`、`ascii` 模式與 `Example 5` Verilator WASM / JS 模擬輸出 `"Hello, FPGA!"` / `"16x2 LCD Ready!"`。
