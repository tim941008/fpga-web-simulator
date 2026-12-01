# SMIMS VeriInstrument `Text LCD display` (2×16, 12-bit) 開發者指南

本文件說明 **FPGA Web Simulator** 對 **SMIMS VeriInstrument `Text LCD display`（2×16, 12-bit）** 的完整硬體規格、**LCDM 時序規範**、字元編碼表與 Verilog 驅動注意事項，供前端模擬器開發者與 Verilog 設計者參考。

---

## 1. 接腳定義（12-bit，全部 High Active）

| Pin | 訊號 | 寬度 | 方向（FPGA → LCD） | 說明 |
|---:|---|---|---:|---|
| 1–8 | `DB[7:0]` (`data`) | 8-bit | Output | 控制指令或字元編碼資料（LSB `DB0` → MSB `DB7`） |
| 9 | `RS` (`rs`) | 1-bit | Output | `0` = Control Command，`1` = Character Data |
| 10 | `R/W` (`rw`) | 1-bit | Output | `0` = Write，`1` = Not function（忽略寫入；可選填，未接預設為 `0`） |
| 11 | `EN` (`en`) | 1-bit | Output | **`1 → 0` 負緣觸發（Falling Edge）** 鎖存 `RS` 與 `DB[7:0]` |
| 12 | `RST` (`rst`) | 1-bit | Input / Output | `1` = 立即清除整個 2×16 畫面並將游標歸回 `(0, 0)` |

---

## 2. LCDM 時序規範與開發注意事項

```text
RST   ‾‾\___________________________________________  (1: 立即清屏歸零; 0: 正常寫入)
R/W   ‾‾\___________________________________________  (0: Write; 1: 忽略寫入)
RS    ____/‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾  (0: 指令; 1: 字元資料)
EN    ______/‾‾‾\_____/‾‾‾\_____/‾‾‾\_____/‾‾‾\_____  (1 -> 0 負緣鎖存)
DB    ----[  D0  ]--[  D1  ]--[  D2  ]--[  D3  ]----
                ^         ^         ^         ^
             Write 1   Write 2   Write 3   Write 4
```

### 關鍵時序規則
1. **負緣鎖存（Falling Edge）**：模擬器在每個時脈週期取樣一次 LCD 訊號，當 `RST == 0`、`R/W == 0` 且偵測到 `EN: 1 → 0` 時，鎖存當下的 `RS` 與 `DB[7:0]`。
2. **`DB` 保持時間（Hold Time）**：請讓 `DB[7:0]` 與 `RS` 至少維持穩定到 **`EN = 0` 的那一拍之後** 再切換為下一筆資料（不要在將 `EN <= 1'b0` 的同一個 `posedge clk` 同時更改 `DB`），否則模擬器在 `EN == 0` 取樣時會讀到下一筆資料。
3. **`RST = 1` 優先權**：只要 `RST == 1`，畫面立即清除為空白且游標歸零，該拍任何 `EN` 變化皆不寫入。

---

## 3. 與標準 HD44780 的 4 個核心差異

| 項目 | SMIMS VeriInstrument（預設 `veri-instrument`） | 標準 HD44780（可於設定切換 `hd44780`） |
|---|---|---|
| **清屏／歸零** | 透過第 12 支腳 **`RST = 1`** 立即清屏歸零 | 透過指令 `0x01` 清屏、`0x02` 歸位 |
| **顯示緩衝區** | **2×16（32 格）線性緩衝**，寫滿 16 格（`cursor = 15`）後下一字直接換到第 2 行第 1 格（`16`），寫滿 `31` 繞回 `0` | 2×40（80 bytes）DDRAM，第 1 行與第 2 行之間有隱藏區（`0x10..0x27`），需送 `0x80` / `0xC0` 定位 |
| **字元編碼** | **Character Pattern 表**：`0x00` = 空白 `' '`、`0x00..0x5E` 對應 `ASCII = code + 0x20`、`0x5F..0xFF` = 空白 | 標準 ASCII（`0x20` = 空白 `' '`） |
| **控制指令** | `0xFC` / `0xFD` / `0xFF` / `0xFB` / `0xF7` / `0xEF` | `0x01` / `0x02` / `0x04..0x0F` / `0x10..0x1F` / `0x80..0xFF` |

---

## 4. 專屬控制指令（`RS = 0, R/W = 0`，`EN: 1 → 0` 觸發）

| `DB[7:0]` | 功能說明 |
|---|---|
| `0xFC` | 隱藏游標（Hide Cursor） |
| `0xFD` | 顯示游標（Show Cursor） |
| `0xFF` | 顯示並閃爍游標（Blink Cursor） |
| `0xFB` | 字元閃爍（Character Blink） |
| `0xF7` | 字元反白（Character Invert） |
| `0xEF` | 恢復預設字元顯示（Default Character） |

> 未定義的指令會被安全忽略，不會移動游標。

---

## 5. Character Pattern 字元對照（預設 `pattern-00`）

- `0x00`：`' '`（空白）
- `0x01`–`0x0F`：`!` `"` `#` `$` `%` `&` `'` `(` `)` `*` `+` `,` `-` `.` `/`
- `0x10`–`0x19`：`0`–`9`
- `0x1A`–`0x20`：`:` `;` `<` `=` `>` `?` `@`
- `0x21`–`0x3A`：`A`–`Z`
- `0x3B`–`0x40`：`[` `\` `]` `^` `_` `` ` ``
- `0x41`–`0x5A`：`a`–`z`
- `0x5B`–`0x5E`：`{` `|` `}` `~`
- `0x5F`–`0xFF`：`' '`（空白）

換算公式：若在 Verilog 中使用 ASCII 字面值，寫入 **`8'("A") - 8'h20`**（即 `8'h21`）即可顯示 `A`。

---

## 6. Verilog 參考範本（標準寫入流程）

每次刷新頁面建議流程：**`RST = 1`（1 拍清屏歸零）→ `RS = 0, DB = 0xFC`（隱藏游標）→ 連續送出 32 筆 `RS = 1` 字元資料**（每筆以 `EN = 1` → 下一拍 `EN = 0` 觸發鎖存，且 `DB` 在 `EN = 0` 當拍保持不變）：

```verilog
always @(posedge clk) begin
    if (rst) begin
        idx   <= 6'd0;
        phase <= 1'b0;
        en    <= 1'b0;
        rs    <= 1'b0;
        data  <= 8'h00;
    end else if (idx < 6'd33) begin
        if (!phase) begin
            // 第 1 拍：建立 RS / DATA 並拉高 EN
            {rs, data} <= rom_entry(idx); // idx=0 送 {1'b0, 8'hFC}, idx=1..32 送 32 筆字元
            en         <= 1'b1;
            phase      <= 1'b1;
        end else begin
            // 第 2 拍：拉低 EN（保持 RS / DATA 不變，確保負緣正確鎖存）
            en    <= 1'b0;
            phase <= 1'b0;
            idx   <= idx + 6'd1;
        end
    end else begin
        en <= 1'b0;
    end
end
```

---

## 7. 模擬器相關程式碼索引

- **LCD 狀態機與解碼**：[src/config/lcdController.ts](src/config/lcdController.ts)
- **LCD 顯示面板 UI**：[src/components/LcdCharacterDisplay.tsx](src/components/LcdCharacterDisplay.tsx)
- **硬體配置面板**：[src/components/HardwareConfigPanel.tsx](src/components/HardwareConfigPanel.tsx)
- **內建範例（`Example 5: LCD Hello World`）**：[src/presets/exampleProjects.ts](src/presets/exampleProjects.ts)
- **單元與驗收測試**：[src/config/__tests__/lcdCharacter.test.ts](src/config/__tests__/lcdCharacter.test.ts)
