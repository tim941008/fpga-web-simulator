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

## 2. 程式碼修改摘要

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
