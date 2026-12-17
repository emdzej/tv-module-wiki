# TV module firmware: disassembly and analysis

Working document for the C165 firmware dump of the BMW TV module (board 37137.010, Loewe firmware). Facts come from the listing; interpretations are marked **(guess)**. The dump and the listings are local only: no firmware goes into any repo.

## 1. Inputs and tools

- `../dump-1.bin` = `../dump-2.bin`, 262144 bytes, sha256 `55c0b0c8da18527979f88ae0cf8f2ba5e416c5c4c12a878dbeb47ff3182cfb67` (notes.md section 12). The AM29F200BB maps to logical 0x000000-0x03FFFF in normal running and is mirrored every 0x40000 (notes.md section 12). Code uses far pointers with a real segment (0-3). **Data** far pointers are different: the second word is a 14-bit DPP page, so the address is `page * 0x4000 + (offset & 0x3FFF)`: `e020 0500` is offset 0x20E0, page 5 = flash **0x160E0** (corrected by the hardware-layer review, `handlers/hardware_layer.md` section 0).
- Disassembler: [c166dis](https://github.com/emdzej/c166dis) (pure Python).
- My scripts are in `../tools/`:

| Script | What |
|---|---|
| `tools/cov.py` | Builds the walker: image windows, seeds, coverage report (`python3 -I tools/cov.py`). |
| `tools/analyze.py` | Full run. Grows the walk (section 7) and writes every file below (`python3 -I tools/analyze.py analysis`). |
| `tools/regions.py` | Older region classifier. `analyze.py` replaces it. |

Image windows: `0x000000-0x00C4FF` = file 0, `0x00C500-0x00DFFF` = file 0x600 (the RAM image, section 5), `0x00E000-0x03FFFF` = file 0xE000. Flash at 0xC500-0xDFFF is shadowed by SRAM in normal running (and is blank).

## 2. Output files (`analysis/`)

| File | Contents |
|---|---|
| `full.asm` | Complete listing: 48,275 instructions, 1,086 functions, 140,978 bytes decoded (54 % of the image, 63 % of the non-blank bytes). Named functions have a name on the header line. Use this one. |
| `handlers.md` | Generated profile of every named function: callees, ports, RAM variables, constants compared, text referenced. |
| `functions.txt` | One line per function: address, instruction count, bytes, caller count, origin (section 7), name. |
| `tables.txt` | 261 far-pointer table slots found by neighbour extension. |
| `regions.txt` | 256-byte-block classification: code / data / text / blank. |
| `heuristic_review.txt` | The evidence behind every function start found by a heuristic pass (gapscan, follow, table). |
| `data_area_code_candidates.txt` | Result of scanning the data areas for code-like runs. |
| `gaps.txt` | Every undecoded non-blank run of 32+ bytes (7 runs, 81.9 KB), with a rough class. |
| `strings.txt` | All printable runs of 5+ characters, with file offsets. |
| `sfr_usage.txt` | Instruction counts per special-function register. |
| `dump-1.rd.asm`, `dump-1.rd2.asm` | Earlier, smaller runs. Superseded by `full.asm`. |

Image makeup (blocks of 256 bytes): code 132 KB, data 66 KB, text 22 KB, blank 36 KB (blank = 0xFF; the biggest run is 0x09E00-0x0FFFF).

## 3. Architecture in one page

```
0x000000-0x0001FF  vector table (4-byte JMPS stubs; unused slots FF)
0x000200-0x0005C7  boot block: hardware init, boot decision, loader copy
0x000600-0x0020FF  RAM-loader image (copied to RAM 0xC500-0xDFFF): I-Bus flash programming loader
0x0030E0           far-jump trampoline   PUSH R5; PUSH R4; RETS
0x0017xx-0x023xx   interrupt wrappers (context save, far call through the pointer table)
0x004000-0x009DFF  OSD / screen data (section 8)
0x010000-0x01007F  interrupt handler pointer table (32 x offset16,segment16)
0x010080           application entry pointer (0x023744); 0x010084-0x0100F1 I-Bus command table (section 9)
0x0109CD-0x0114FF  TV standards and country lists
0x011500-0x01D9FF  OSD text (several languages), menu and state tables
0x012C6C           diagnostic job table (section 10)
0x01DA00-0x02FFFF  application code
0x030000-0x03FFFF  more application code and tables; 0x036000 is the application header
```

### Boot flow (read from the listing)

1. **Reset (0x0000)** `JMPS 0x0200`. 0x0200 clears `S0CON.3`, handles the watchdog, then sets `SYSCON` = 0x2080, `BUSCON0` = 0x16AE, `ADDRSEL1` = 0x00C1, `BUSCON1` = 0xD62E, `STKOV` = 0xFA0C, `CP` = 0xFC40, `DPP1` = 1, `DPP2` = 3, runs `EINIT` and jumps to 0x0546.
2. **0x0546 boot decision.** It reads the application header with `EXTP #0xD` (page 13 = 0x34000, so offset 0x2000 is **flash 0x36000**) and compares the first two words with `0x0211` and `0xFF66`. The bytes at 0x36000 are `11 02 66 FF`: they match in this dump.
   - **Header valid:** `CALLS 0x024A`, which runs the C start-up (section 4), and then enters the application.
   - **Header invalid or blank:** it sets up ports P3/DP3 and ASC0 (`S0BG` = 0x3B, which is 9600 baud if the peripheral clock is 9.216 MHz, guess), and calls 0x0500.
3. **0x0500** clears the interrupt request flags, then **copies flash 0x600-0x20FF to RAM 0xC500-0xDFFF** (`SRVWDT` in the loop), and calls 0x0366.
4. **0x0366** sets DPP0-3 to 0, 3, 3, 3, sets R0 = 0x8400 and `JMPA 0x00C600`: it runs the **RAM loader** (section 5). It never returns.

So the boot block is a small, self-contained flash programmer that the part runs whenever the application header is not valid.

## 4. C start-up and application entry

- 0x024A walks the table at **flash 0x36006** (R1 = 0x2006 through DPP0 = 0xD). Each record is `count|flags, address, [data...]`. Flag bit 14 means "copy data bytes to RAM", bit 15 changes the destination page (`DPP3`), and a zero count ends the table. The first record is `0x4003`, address 0x8400. This is the usual initialised-data copy (guess).
- 0x02B4 walks a second table at **flash 0x37000** (R1 = 0x3000) in the same way, plus bit-set/clear records for bit-addressable RAM (the branch at 0x0344), then `JMPS 0x05C6`.
- 0x05C6 `CALLS 0x1892`. 0x1892 is an interrupt-style wrapper that loads the far pointer at table offset **0x80** (0x010080) and calls it through the trampoline: that is **0x023744**, probably the application's `main` (guess, it never returns).
- `main` first runs an init sequence, then a wait loop at 0x023976 that handles frames while the module starts (section 9), then a longer init (0x023996 onward: OSD set-up calls, flag tests on 0xBD47/0xBD48, text drawing via 0x01F106).

## 5. The RAM loader (flash 0x600-0x20FF, runs at 0xC500)

Entry is 0xC600 (flash 0x700). It is an I-Bus-framed flash programmer. Everything below was read from the code.

**Framing.** A request is `3F LEN ED cmd ...`, with a running XOR of all bytes, which must end at 0 (R13 starts at 0x3F). 0x3F is the diagnosis address and 0xED the video module in the usual BMW table (guess). The replies are built in a buffer at `[R0+8]`: `ED LEN 3F A0 ...`, sent by 0xCFF4 (`loader_reply`) after waiting for a quiet bus (a counter loop starting at 0x6A4) and checking the echo of every byte. `loader_rx_wait` (0xD17E) waits for the next byte with a 16-bit timeout and returns 0 when one arrived. Any error or timeout returns to the wait loop at 0xC618.

| Request (after `3F LEN ED`) | What it does |
|---|---|
| `06 02 aa aa aa ..` | **Read flash.** A 32-bit address is built from the next bytes (the first shifted left 16, the next left 8, XORed with the low byte: a plain big-endian address. Corrected 2026-12-08: the count-down loops at 0xCC08 / 0xCC2E and 0xC6CE / 0xC6F2 start at 15 and 7 but run one more time, as in diagnostic job 0x06, where the bench confirmed it; the loader itself has not been tried). The reply carries `LEN` bytes read from there (loop at 0xCCB2). |
| `07 02 aa.. dd..` | **Write flash.** Same address format, then data words. A word is programmed with 0xCF32 (`loader_flash_program`, address in R9:R8, data in R10) and checked; up to 10 retries (`[R0+4]`). Addresses 0xC000-0xFFFF are skipped; **0x0000-0x3FFF (the boot sector) is skipped unless the flag `[R0+0x108]` is set**. |
| `11 xx` | **Ping:** replies with the OK frame (`A0 00`). |
| `1C F0` / `1C F1` | **Checksum** (0xD1A2): a 16-bit sum of bytes. `F1` covers the boot sector 0x0000-0x3FFF; `F0` covers 0x4000 to the end of the flash, and for the SRAM-shadowed window 0xC000-0xDFFF it adds 0xFF per byte instead of reading (guess for the exact window handling). The 16-bit result goes into a 5-byte reply (`ED 05 3F A0 hi lo`). **Computed from this dump by replaying the routine: `F1` = 0xAB66, `F0` = 0x3F57** (the shadowed windows are blank flash, so `F0` is the plain byte sum of 0x4000-0x3FFFF). Not yet checked against a real reply. |
| `1C F2` | **Erase the application:** `loader_flash_erase(0)` sends the Am29F200 sector erase (`AA` to 0x2AAA, `55` to 0x1555, `80`, `AA`, `55`, `30`) to sectors at 0x4000, 0x6000, 0x8000, 0x10000, 0x20000 and 0x30000, and polls the toggle bit (DQ6, DQ5 = 0x20). **Sector 0 (0x0000-0x3FFF) is not erased.** |
| `1C F3` | **Unlock and erase everything:** sets `[R0+0x108]` = 1, then `loader_flash_erase(1)`, which sends the chip-erase sequence (`AA`, `55`, `80`, `AA`, `55`, `10`). This also erases the boot block. |
| `1C F4` | **Mark the application valid:** programs 0x0211 at 0x36000 and 0xFF66 at 0x36002 (0xD152). |
| `1C F5` | **Mark it invalid:** programs 0x0000 at 0x36000 and 0x36002 (0xD12A). |
| `1C F6` | Replies OK, then `SRST` (software reset). |
| `1C F7 n` | Replies OK, then changes the baud rate: n = 0: `S0BG` 0x3B, 1: 0x1D, 2: 0x0E, 3: 0x09, 4: 0x04 (9600, 19200, 38400, 57600 and 115200 baud if the peripheral clock is 9.216 MHz, guess). |

The first bytes of the RAM image (flash 0x600-0x609, RAM 0xC500) are two reply templates: `ED 03 3F A0 00` (0xC500) and `ED 03 3F A1 00` (0xC505), the arguments 0x4500 and 0x4505 used by the loader are pointers to them (address 0x4500 is RAM 0xC500 through DPP1). The routine at 0xC50A (flash 0x60A) is a copy of the boot block's port and ASC0 set-up (0x568) and ends in a call to 0x016A, which is blank.

The loader replies by passing those template pointers to `loader_reply`: `R8 = 0x4500` sends the OK frame (`A0 00`) and `R8 = 0x4505` the failure frame (`A1 00`).

Interesting consequence: the application header is written last (`F4`), so a half-written image keeps the module in the loader (guess, from the order of the commands). The sector map used by the erase is the AM29F200BB map from the bimmerz session: 0x0000 (16 KB), 0x4000 (8 KB), 0x6000 (8 KB), 0x8000 (32 KB), 0x10000, 0x20000 and 0x30000 (64 KB each).

## 6. Interrupts and tasks

- Vector slots at 0x0000-0x01FF are `JMPS` to the wrappers at 0x1700-0x2360. The used slots include reset (0x0200), 0x1700, 0x1764, 0x17C8, and S0RINT (0x00AC) = 0x18A8.
- Each wrapper saves context, loads a far pointer from the table at **0x010000 + offset** (`EXTP R7=4,#2`), and `CALLS 0x30E0`, which jumps to the real handler. The 32 handler targets are all in segment 2 (0x02FCB6-0x02FEB0). Most of the 46 callers of 0x30E0 are these wrappers (0x1700-0x239A). Three more are the I-Bus and diagnostic dispatchers (sections 9 and 10), and the rest are method-style calls through `[R14]+n`, `0x8486 + index`, `0x8508 + index`, and RAM tables at 0xC6CC and 0xC726 plus an index.
- **ASC0 receive handler 0x02FE20** (slot 0x010040): see section 9.
- Timers: T3 (`T3IC.6/T3CON.6`, reload 0x14A0) is an end-of-frame / idle timeout. T4 (0x02FD70/0x02FDAC) drives `P3.1` from a counter at 0x8432/0x8434: looks like a software PWM or tone output (guess). T5 is a countdown through 0xBD4A that calls 0x020232 on expiry (guess: a software timer tick). T6 and `CC14IC` are used in 0x1B000-0x1BFFF and 0x2F000-0x2FFFF.
- The watchdog (`WDTCON`) is used in the boot block; `SRVWDT` is also in the loader loops and the application loops.

## 7. Method, coverage and confidence

`analyze.py` starts from these seeds: the used vector slots, the reset and boot-decision addresses, the 32 interrupt table targets, the application entry, **the I-Bus command table (section 9), the diagnostic job table (section 10) and the loader's sub-command table at 0xC940**. Indirect calls go through the 0x30E0 trampoline, so the walker cannot follow them on its own. The listing also has 15 `JMPI cc,[Rx]` (the loader's sub-command switch at 0xC93E, and 14 in the application). Each jumps into a table of stubs that starts right after it: 4-byte `JMPA` stubs (`ea 00 lo hi`) or 2-byte `JMPR cc_UC` stubs (`0d disp`). Four growth passes repeat until nothing changes (3 rounds), in this order:

1. **jmpi:** every stub in the table after a `JMPI` is its own entry (142 stubs).
2. **gapscan:** inside the code areas (everything except the OSD data, 0x10000-0x1D9FF and the init tables), every undecoded run of 8+ bytes is scanned at each even offset, and the first walk with 4 or more clean instructions is accepted. It runs before the next two so that real code in the gaps is claimed before a heuristic start can cut across it at a 2-byte offset.
3. **table:** scan the data for far pointers (offset16, segment 0-3) that point at a known function, and try the neighbouring slots (stride 4 or 6) as new function starts.
4. **follow:** the first address after a decoded function end (`RET` or unconditional jump) when that address is still undecoded.

One address is denied: 0x00066A, the end of the loader's reply-template data (`ED 03 3F A0 00`, `ED 03 3F A1 00`). A further pass (code that loads a far pointer with two immediate moves) is switched off: the same two moves load data page numbers, which I could not tell from code segments, and it had added only about 100 instructions.

A new function start is accepted only if the whole walk from it decodes cleanly, with no overlap and no invalid opcode (`follow` also needs 3 instructions or more). Result by origin (`functions.txt`, column 5):

| Origin | Functions | Confidence |
|---|---|---|
| call/seed | 690 | High: reached by a direct call, a vector, a JMPI stub table, or a known table. |
| gapscan | 364 | Medium: a clean walk of 4+ instructions in an undecoded run inside the code areas. Many of these are short pieces between known functions, and the real net gain is small (about 700 instructions). |
| table | 21 | Medium: only a data pointer neighbour supports it. |
| follow | 4 | Lower: only the position after another function supports it. |

**Evidence behind the heuristic function starts** (`heuristic_review.txt`; these are the 389 starts with no direct caller): 277 are named by a data far pointer somewhere (254 gapscan with a function end before them, 20 table, 3 others), which is strong support; 87 follow a function end and nothing else (83 gapscan, 4 follow); 2 have a jump into them; **23 have no support beyond a clean decode** (all gapscan) and are the weakest. The earlier review of tiny functions (before the pass order changed) judged 31 of 38 real, 2 probably real, 1 uncertain and 3 data or doubtful; 0x02120E is real code but only the epilogue of 0x0210B2 (`handlers/peripherals.md` section 7). The function names in `full.asm` come from the tables and the findings below, not from symbols.

**Not covered (`gaps.txt` lists every undecoded non-blank run of 32+ bytes):** 7 runs, 81.9 KB, **all of it data and none of it inside the code areas**: the OSD display lists at 0x004000-0x009D49 (23.9 KB), the tables, lists and text at 0x010000-0x01D9CB (about 59 KB, including the country list, the five-language label tables, the I-Bus command table and the tuner tables), and the application init tables at 0x036000 and 0x037000 (3 KB). **The data areas were scanned for code** (a run of 24+ clean instructions with 3+ branch targets, 95 % of them landing on instruction boundaries or known functions): the only hit is 0x01D9C8, 4 bytes before the real function 0x01D9CC, which is a misaligned decode, so there is no hidden code there (`data_area_code_candidates.txt`).

## 8. Data regions

| Range | What | Evidence |
|---|---|---|
| 0x004000-0x009C39 | **37 OSD display-list blocks.** Each line is `u16 length, A, B, C, payload`: three address bytes and run-length-coded cell data. The markers 0x89, 0x8B, 0x8C, 0x9F and 0xA7 are run markers (bit 7 set, count in the low 7 bits, the next byte repeated), so `ff ff c0 00` is also runs, not bitmap data. Row 10 of the block at 0x004000 is `8c ff, 08 'RGB-Test', 8b ff, 89 20`, which is 40 cells. The reader is the display-list renderer 0x02857C (raw twin 0x028902), which sends each line as one bus B frame `44 30 A1 A2 A3 data`. Most blocks are reached through 22-byte screen records | `handlers/osd_format.md` sections 1-2 and 6 |
| 0x0109CD-0x0109F4 | TV standards list ("PALBG 1" ... "NTSC-N 17") | 13-byte records: 12 characters, then a one-byte standard code |
| 0x010A00-0x0114FF | Country list ("Zimbabwe" ...) | Same record size, in reverse alphabetical order |
| 0x011500-0x01D9FF | OSD and menu text in German, English, French, Italian and Spanish | OBC-style screens (CONSUMPTION, LIMIT, REICHWEITE/range, timer, "TELEPHONE", "DIRECTORY", "SERVICE MODE", "MONITEUR DE BORD"), auxiliary heating (PROG. CHAUF./VENT.), radio search and track scan labels ("MEMO 1-3", "CONCERT HALL", "SPEICHER"), and the safety texts "TV PERMISSIBLE ONLY IN ... VEHICLE STATIONARY" and "THE MONITOR HAS ... AUTOMATIC SHUT-OFF" |
| 0x011F84, 0x012600-0x0139FF, 0x014000-0x0154FF, 0x01C000-0x01C100 | **Five-language menu and label tables.** Label records of 22 bytes: key, tag, then five data pointers `off16, page16` in the order German, English, French, Italian, Spanish (e.g. 0x012600: "TV Norm", "TV-Format", "Norme TV", "Norma TV"). The 24-byte records at 0x014000 hold five pointers plus an id and flags. Data pointers use a DPP **page** (`page * 0x4000 + offset`), so `e020 0500` is flash 0x160E0. 0x01C076 has 6-byte event-dispatch records (`key, off16, seg16`) | Full layouts and hand-decoded samples: `handlers/hardware_layer.md` section 5 |
| 0x013E59-0x013EFD | Trap messages "TRAP: undefined Trap-Number", "STACK UNDERFLOW", "STACK OVERFLOW" | The firmware has trap handlers that print to the OSD |
| 0x036000-0x0361FF | Application header and init tables | Section 4 |

The OBC texts (consumption, range, auxiliary heating, telephone) mean the firmware draws car menus on the monitor itself, which strengthens the "overlay texts" remark in notes.md section 12.

## 9. I-Bus: receive, dispatch, transmit

### Receive (ASC0 RX, from the interrupt down)

- **0x02FE20** (slot 0x010040, S0RINT): tests flags in 0xFD00, handles framing and parity errors (`S0CON.8/.9`; parity fits the 8E1 I-Bus framing) by setting bits in 0xFD02/0xFD04 and restarting T3, otherwise reads `S0RBUF` into R8 and calls **0x02B62E**, then re-arms T5 (0xFFFF) and T3 (0x14A0).
- **0x02B62E** (`ibus_rx_byte`), one received byte per call. RAM addresses below are physical (DPP2 = 3 maps 0x8000-0xBFFF to 0xC000-0xFFFF):
  - 0x8440 is the byte index (incremented first). Index 1 is SRC, index 2 (LEN) is stored as the remaining count in 0x845D, which then counts down, and **index 3 (DST) goes through the address filter** (below). This is SRC, LEN, DST, data..., XOR.
  - **Address filter:** the fixed list `0xED 0xFF 0xBF 0xE7 0x7F 0xBB 0x3B 0x80 0xC8 0x68 0xF0 0x1C`. These are destination addresses: 0xED video module, 0xFF and 0xBF broadcasts, 0xE7 displays multicast, 0x7F navigation, 0xBB TV, 0x3B GT are accepted from any sender. DST 0x80, 0xC8, 0x68 and 0xF0 are accepted only from one or two senders (SRC read through the far pointer 0x842E/0x8430): 0x80 from 0xC8, 0xC8 from 0x50, 0x68 from 0xF0 (or from anyone when `0xBD47.0` is set), 0xF0 from 0x68 or 0x1C. Details and consequences in `handlers/ibus_commands.md`, "Receive filter".
  - **Accept** (0x02B762): unless `0xFD04.14` is set, the byte goes to the ring buffer through the write pointer 0x8428/0x842A, and is XORed into a checksum accumulator at 0x8483.
  - **Ring buffer:** RAM 0xC78A-0xC88A (256 bytes), write pointer wrapping from 0x088A to 0x078A. The frame-start (read) pointer is 0x8422/0x8424, the last good frame end is 0x842E/0x8430.
  - **Frame end** (0x02B802): when the remaining count reaches zero the XOR accumulator must be zero. A good frame increments the **frame counter at 0xC438** and moves the frame-end pointer. A bad one clears `0xFD00.5`, sets `0xFD04.6` and rolls the write pointer back.
- **T3 handler 0x02FCEA**: end-of-frame timeout. It resets the pointers to the last good frame end (dropping a partial frame) and re-enables the receive interrupt.

### Ring buffer API (the consumer side)

| Function | Role |
|---|---|
| 0x02B864 `rx_peek(i)` (162 callers) | Returns byte i of the oldest frame (read pointer + i, wrapping at 0x88A). Every message handler reads its bytes through this. |
| 0x02B8C2 `rx_next_frame` | Drops the oldest frame: decrements the frame counter (0xC438) and moves the read pointer past it. |
| 0x02B988, 0x02B9A4, 0x02B5A6 | Related buffer helpers (reset, pointer fix-ups). Not yet read in detail. |

### Dispatcher 0x01D9CC `ibus_dispatch`

- Runs from the main loop. If the frame counter is not zero it peeks byte 0 (SRC).
  - **SRC = 0x3F:** it is a diagnostic request: `CALLS 0x024B4A` (`diag_dispatch`, section 10), then drops the frame.
  - Otherwise byte 1 (LEN) must be below 0x24, byte 2 (DST) goes to R14 and byte 3 (**CMD**) to R13. Depending on mode flags in 0xBD47 (bits 0 and 1) it applies filters on DST (0x98, 0xE9, 0xC0, 0xF7, 0xE1, 0xE8, 0xC4 are special-cased) and sets flags (for example `0xFD02.3` when SRC = 0x3B).
  - It then walks the **command table** at flash 0x10084 (copied pointer in RAM 0x8400/0x8402, stride 6) until it finds an entry whose first byte equals CMD, or an entry of 0. A match calls the handler through the trampoline. The frame is dropped afterwards.
- `main` has an earlier copy of this loop at 0x023976 for the start-up period: it peeks byte 0 and passes 0x3F frames to the diagnostic handler.

### Command table (flash 0x10084, records `cmd, 0, off16, seg16`)

| CMD | Handler | Meaning (names checked against wilhelm-docs and NavCoder, see `handlers/ibus_commands.md`) |
|---|---|---|
| 0x18 | 0x0241F6 | speed / RPM |
| 0x01 | 0x0246B0 | device status request |
| 0x02 | 0x0246F8 | device status ready / reply |
| 0x11 | 0x0242A0 | ignition status |
| 0x48 | 0x0219C0 | BMBT button |
| 0x49 | 0x021946 | BMBT knob |
| 0x4F | 0x023B4A | video source select (1 TV, 2 GT picture) |
| 0x4E | 0x023C10 | radio source select (0 radio, 1 TV, 4 navigation); overheard |
| 0x15 | 0x021BFA | language and region (language, cluster type) |
| 0x23 | 0x021AB8 | text update (display text) |
| 0x24 | 0x021AB8 | text update (same handler as 0x23 and the default entry) |
| 0x2A | 0x021CC6 | OBC boolean status |
| 0x13 | 0x024266 | IKE sensor status |
| 0x47 | 0x0355C8 | BMBT soft buttons; only the monitor over-temperature bit is used |
| 0x05 | 0x026D1E | service-mode ident request (reply 0x06) |
| 0x5B | 0x024890 | LCM indicator status |
| 0x4A | 0x024034 | BMBT tape / radio LED control (radio on/off, tape, Dolby); overheard |
| 0x4B | 0x0240C8 | BMBT tape status; overheard |
| 0x00 | 0x021AB8 | default / end of table |

The function names `ibus_cmd_XX` in `full.asm` use these ids. Two handlers are read so far:

- **CMD 0x01 (0x0246B0):** copies a 6-byte template from RAM 0x84B8 onto the stack, and if the frame's DST byte is 0xED it overwrites byte 2 with the frame's first byte (the sender) and sends it with 0x01DB58. This is a reply to a status request.
- **CMD 0x02 (0x0246F8):** copies a 7-byte template from RAM 0x84BE, then looks at the sender and at bit patterns in data byte 4. Under some conditions (bits 0x30 of that byte set, mode flag 0x08 in 0xBD47 not yet set) it sets the flag, calls 0x02ABAE and executes **`SRST`, a software reset** (0x024762). So a particular status message makes the module reboot (guess: the "reset the module" request).

Other handlers are not read; 0x021AB8 (110 instructions, used for 0x23, 0x24 and the default) and 0x025EA4 (diagnostic job 0x1B) are the largest.

### Transmit side (I-Bus)

- The frame is built in a buffer at **RAM 0xC762** with the length in 0x8480: `ibus_tx_begin` 0x01FD28 (6 callers) clears the length, `ibus_tx_push` 0x01FD2E (18 callers) appends the byte in R8, and **`ibus_tx_send` 0x01FD3E** (7 callers) fills in the XOR checksum and sends the frame. `ibus_send_frame` 0x01DB58 (38 callers) does the same from a pointer in R8:R9.
- Sending is byte by byte through `ibus_send_byte` 0x01FDF0: it writes `S0TBUF`, waits for the transmit flag, then waits for the echoed byte (the I-Bus is single wire, so every byte comes back), with a 0x3FF-count timeout. A mismatch or timeout counts as a lost arbitration or error; `ibus_tx_send` retries (a counter starts at 5) after waiting for the T3 bus-idle timer. The receive interrupt is masked while sending (`S0RIC.6`).
- 0x0249F0 (about 100 callers; 53 in diagnostic job 0x1C alone) builds the diagnostic reply header (guess).

### Not I-Bus: the OSD bus (RAM buffer 0xC88A)

0x0278D6 (147 callers) and 0x03DB78 (206 callers) are **not** I-Bus senders. They build a message `[n, 0x44, 0x30, three address bytes, characters...]` in RAM 0xC88A and call **0x01E42A**, which sends the bytes one at a time with **0x01E326** on a bit-banged bus (bus B, section 11). Bus B is **not I2C**: bits go out LSB first on P3.9 with P3.13 as the clock and P3.7 as a frame select, and P3.15 is read before each byte as a ready input (there is no acknowledge bit). 0xC4 is the read form. The device is the SDA 5273-2P (MEGATEXT) teletext/OSD controller (part number confirmed from the board marking), and bus B is its 3-wire M3L mode (SDA, SCL, I2CEN; see `handlers/sda5273_datasheet.md`); this is the main OSD drawing path. 0x03D95E (450 callers, address = `0x8960 + 0x28 * index`) only computes cell addresses. The chip is modelled in `handlers/osd_format.md`: a 40x25 multi-plane cell memory (plane 0 = character code, plane 2 = colour byte with background in bits 6-4 and foreground in bits 3-1; the other planes are not understood), with address registers 0x08-0x0A, 0x0B-0x0D and 0x10-0x12 and a block-copy command 0x11 issued through the pair 0x24/0x25 (inferred from call patterns). The firmware reads single cells back with the 0xC4 form and polls status register 0x24.

Most-called helpers: 0x03D95E (450 callers), 0x03DB78 (206), 0x02B864 (280 including aliases), 0x0278D6 (147), 0x03D9DA (110).

## 10. Diagnostic frames (SRC 0x3F) in the application

- **0x024B4A `diag_dispatch`:** requires byte 2 (DST) = 0xED, then looks the **job** (byte 3) up in a table at flash **0x12C6C** (records `job, 0, off16, seg16`, terminated by 0xFD). An unknown job gets an error reply (0x0049F0 with 0xFF, then 0x01DB58 with the buffer at RAM 0xC762).
- Job table: 0x00 (0x024D10), 0x01 (0x024D34), 0x04 (0x024E60), 0x14 (0x024F84), 0x05 (0x024DFC), 0x06 (0x0250DE), 0x07 (0x025340), 0x0E (0x02551A), 0x0F (0x02558A), 0x0B (0x025478), 0x11 (0x025472), 0x1C (0x0255D2), 0x1B (0x025EA4, 1612 bytes, the largest function), 0x30 (0x0264F0). Named `diag_job_XX` in `full.asm`. The usual BMW job meanings (identification, fault memory read and clear, status, and so on) are plausible but unchecked.
- 0x024BB8 reads 10+ configuration bytes (ids 0x54-0x5D) through 0x02A60E, probably the coding or ident data from the I2C EEPROM (guess). 0x02A44C is the matching write (guess).
- **Job 0x11 (0x025472) is two instructions: it calls 0x0500, the loader copy routine. A diagnostic job 0x11 therefore reboots the module into the RAM loader** (section 5) whether or not the application header is valid (guess, from the code path; the entry runs `copy_loader_to_ram`, which then calls the loader).
- **Job 0x1B** (1612 bytes) uses the I2C bus A primitives eight times and touches P2.9-P2.13: probably an I2C read/write or scan job. **Job 0x1C** (2252 bytes, 53 reply-builder calls and 51 byte reads) is the biggest, probably the device status or test job. **Job 0x30** reads three request bytes and updates flags in 0x847B, 0x847E.
- `handlers.md` has a generated profile (callees, RAM, compares) for every named function.

## 11. Hardware use

Details and evidence are in `handlers/hardware_layer.md`.

- ASC0 (`S0CON`, `S0BG`, `S0RBUF`, `S0TBUF`, `S0RIC`, `S0TIC`): the I-Bus.
- **SSC is unused.** The one `SSCCON` instruction is in a 0-caller fragment in a table region. The SSC pins P3.8/P3.9/P3.13 are used as bit-banged bus B.
- **Bus A, software I2C:** **SCL out P2.8, SCL in P6.7, SDA out P6.6, SDA in P6.5** (earlier I had these swapped). Primitives: 0x01DBDC START (28 callers), 0x01DE10 write byte (27; returns 0 ok, 2 clock stuck, 3 NACK), 0x01DF74 read byte (10; R10 non-zero sends NACK), 0x01E0B8 STOP (63), 0x01DCB8 bus recovery. Chips on it (`handlers/peripherals.md` section 1):

  | Slave byte | Chip | Notes |
  |---|---|---|
  | 0x8A / 0x8B | TDA8376 | 23 sub-address registers (0x00-0x16), written by 0x01E592 from an 8-byte-record table at 0x1011E. **Decoded with the datasheet** (`handlers/datasheet_decode.md`): 0x00 source select (modes: 0x03 tuner CVBS, 0x5B external CVBS with fast blanking on, 0xF3 S-VHS), 0x01 decoder mode (six standard classes `92 55 95 93 51 91`: PAL 50 Hz, PAL-M, PAL-N, SECAM, NTSC 60 Hz, NTSC 50 Hz), 0x02 hue, 0x10 brightness, 0x11 saturation, 0x12 contrast, 0x03-0x0E deflection and white point left at mid values; status bit 7 is POR, bit 4 is the sync-lock bit used while tuning |
  | 0x98 | TEA6420 audio matrix (audio only, 5 stereo inputs, 4 outputs) | two single-byte writes from 0x01EC6C, **output 2 then output 1**: byte = output `0x20`/`0x00` + gain (0x18 = 0 dB, 0 = 6 dB) + input (0-4 = inputs 1-5, 5 = mute). Start-up: output 2 = input 4, output 1 = muted. Only outputs 1 and 2 are used |
  | 0xC6 or 0xC4 (probed at start-up), 0xC0 | tuner PLL, optional second PLL at 0xC0 | band tables at 0x10874 and 0x1090A |
  | 0x70, 0x72 (0x74, 0x76 in diagnostics only) | PCF8574A port expanders | written by 0x020000, 0x02002A |
  | 0xA0, 0xA2, 0xA4, 0xA6 | one 1 KB EEPROM, 24C08 class (guess) | read 0x02A2A6, write 0x02A3A8; 10-bit id |
- **Bus B, the OSD chip:** see section 9 (not I2C).
- **Bus C (P2.9-P2.12):** a second software I2C bus. The slave at 0x92/0x93 is not identified; it exchanges I-Bus-format frames. The main loop polls it only when `0xBD47.1` is set, `0xBD47.0` is clear and P2.13 is low, and relays what it reads onto the I-Bus. Received frames with DST 0x68, 0x7F, 0xBF, 0xC8, 0xE7 or 0xFF, and diagnostic requests, are copied to it (guess: a companion controller). Routines 0x02AED6 and 0x02AFC0.
- Timers: the T4/T5/T6 handler mapping is: 0x02FDAC is the **T6** handler; 0x01F106 is a delayed-callback scheduler, not an OSD helper. P3.1 is an output driven from a counter (section 6).
- P2 (61 uses), P3 (44), P6 (22): see `sfr_usage.txt`. No ADC use. `CC14IC` and `CC3IC` are the only CAPCOM interrupt controls used.

## 12. Detailed documents (written from the listing by three review passes)

| File | Contents |
|---|---|
| `handlers/ibus_commands.md` | One section per I-Bus command handler, the frame templates the module sends (flash 0x12C20-0x12C5F and 0x1182B), shared RAM variables, open items. |
| `handlers/diag_jobs.md` | One section per diagnostic job, the reply builder, the EEPROM config accessors and the config byte index map. |
| `handlers/osd_format.md` | The OSD data blocks (record format, run-length coding), how they reach the chip, the register and command numbers written on bus B, what the firmware reads back, and a model for a software simulator. |
| `handlers/peripherals.md` | Chip census for buses A and C, the TDA8376/TEA6420/tuner/expander/EEPROM traffic, the country and tuner tables, the table selectors, and a verdict on every tiny function. |
| `handlers/datasheet_decode.md` | The TDA8376 register file, source-select modes and TV-standard decoder modes, and the TEA6420 bytes, decoded with the two datasheets in `ref/datasheets/`. |
| `handlers/sda5273_datasheet.md` | The SDA 5273-2P data sheet (`ref/datasheets/SDA5273.pdf`): bus B is its M3L mode, pin mapping, what the short-form data sheet does not give (register map). |
| `handlers/megatext_registers.md` | The MEGATEXT display register manual (`ref/datasheets/MEGATEXT_display_register_control_routines.pdf`): memory map and address formats, display word fields, and the firmware's bus B addresses, registers and ten init blocks mapped onto them; colour/CLUT decode. The manual has no bit positions or register numbers. |
| `handlers/helpers.md` | The helpers and tables earlier passes left unread: preset and picture-profile loaders, the screen-switch dispatcher, the 4F-frame sender, the bus C protocol and the video-state table at 0x12F2D. |
| `handlers/hardware_layer.md` | Software bus A, B and C, timers and GPIO, the five-language menu tables. Section 0 lists the corrections it made to earlier notes. |
| `handlers/gapscan_functions.md` | The 23 gapscan starts with evidence `none` (all real code, only 2 real function entries: 12 are `JMPI` stub addresses, 7 are mid-`CALLS` starts of tiny real functions, 2 are a timer callback and an unused 32-bit multiply, 2 are tails), the case tables behind five `JMPI` sites, and the variable-argument callers of 0x02BB1A. |
| `handlers/camera_and_audio_source.md` | Goals 11 and 2: the only reverse/camera trigger (PCF8574A 0x70 bit 7 -> `0xFD04.3`, `0x035406`), what that flag changes, the TEA6420 decision function 0x01EB9E with the bytes written per state, and every path to `S = 1` (TV audio). |
| `handlers.md` | Generated profile of every named function. |
| `texts/translations.csv` | Every five-language label (DE, EN, FR, IT, ES): 422 rows with key, tag, flash address, layout and position bytes. Generated from the pointer tables, see `texts/other_strings.md` section 0. |
| `texts/other_strings.md` | Character code to glyph mapping, table layouts, language-major tables, OBC request frames, TV standards and countries, display-list texts, trap and test strings, and the case tables of the text handlers 0x038EB8, 0x03A374, 0x03D3A4 (event records at 0x019C98 and 0x01C076). |
| `handlers/osd_colours.md` | OSD colour byte (plane 2): values used in code (98 `0x03E11C` sites) and in the display lists, what the SDA 5273 data sheet says (64 of 4096 colours, R83 RGB-GAIN/LEVL), and the RAM 0xCC0A screen-id table (appendix A). |

### I-Bus handler summary (CMD: what it does, from `handlers/ibus_commands.md`)

| CMD | Handler | Summary |
|---|---|---|
| 0x18 | 0x0241F6 | "Vehicle moving" flag from data byte 0 (speed); writes a byte to I2C device 0x70; may ask the cluster for ignition status |
| 0x01 | 0x0246B0 | Replies with a 6-byte "ready" frame to the sender, only if DST = 0xED |
| 0x02 | 0x0246F8 | Reacts to a ready message from the radio (0x68) or BMBT (0xF0); BMBT variant bits can trigger a reset |
| 0x11 | 0x0242A0 | Ignition status: sets the module power state in 0xC447 (0 off, 1 accessory, 2 on), runs start-up and shut-down, sends `ED 05 F0 4F 12 xx` to the BMBT on changes |
| 0x48 / 0x49 | 0x0219C0 / 0x021946 | BMBT button / knob turn: press, hold and release, and step count and direction fed to the UI |
| 0x4F | 0x023B4A | Monitor/video control: selects a screen or mode through 0x023C5E |
| 0x4E | 0x023C10 | Sets 0xC44C (0, 1, 2) from data bits 0-2 |
| 0x15 | 0x021BFA | Mode select by table lookup; can set or clear `0xBD47.4` and reset |
| 0x23, 0x24, default | 0x021AB8 | Text from SRC 0x80: time (field 1) and date (field 2) to the OSD |
| 0x2A | 0x021CC6 | Sets 0xC496 (1, 2, 3) from data byte 1 bits 5 and 3 |
| 0x13 | 0x024266 | Sensor status: sets or clears `0xFD04.0`, updates the video flags |
| 0x47 | 0x0355C8 | Data bit 1 enters or leaves an OSD/overlay state, sends several frames (also to device 0x92 on bus C) |
| 0x05 | 0x026D1E | Answers a request with a 19-byte frame of stored config bytes (ids 0x54-0x5E) |
| 0x5B | 0x024890 | Sets `0xFD00.13` from data bit 0 (only from SRC 0xD0) |
| 0x4A / 0x4B | 0x024034 / 0x0240C8 | Status byte switches: set `0xFD00.1`, `0xFD00.2` and a 2-bit field in 0xC475 |

The module's own requests: ignition status request to the cluster (`ED 03 80 10`), sensor status request (`ED 03 80 12`), device status request to the BMBT (`ED 03 F0 01`), and OBC data requests (`ED 05 80 41 ..`). These request/reply pairs are the strongest support for the guessed command names above.

### Helpers and bus C (from `handlers/helpers.md`)

- **0x12F2D is not a 6-byte record table.** It has 4 entries of 69 bytes: a 3-byte OSD cell address plus 11 six-byte records, one per video state, each giving the byte for OSD planes 0-5. The walker is 0x029554, which calls 0x027018 once per entry.
- **Bus C frame format.** The slave at 0x92/0x93 exchanges I-Bus frames without the final XOR byte (the read returns LEN+1 bytes). The module polls it only when `0xBD47.1` is set, `0xBD47.0` is clear and P2.13 is low, and re-sends whatever it reads onto the I-Bus. Writes to the slave need `0xFD04.2` set, which only the init routine 0x013F18 clears. Most plausible role (guess): a companion microcontroller standing in for the navigation computer (0x3B).
- 0x02AEB0 loads preset slot n (EEPROM id 0x119 + 2n) into the current channel 0x8454. 0x02ADDA loads one of four 30-byte picture-profile sets, chosen by 0x843E or 0x8462. 0x02BB1A is a screen-switch dispatcher. 0x02CD78 is a de-duplicating sender of CMD 0x4F frames (template RAM 0xC501 = `00 00 00 4F 00 00 00`, set by the init record at flash 0x3731C) to the BMBT and the TV address.
- **0x02ABAE (save settings) has 12 call sites, not 3, and 6 of them are followed by `SRST`.**

### Diagnostic jobs: what matters (from `handlers/diag_jobs.md`)

- **No authentication anywhere.** The dispatcher only checks DST = 0xED. There is no session, coding mode or length check.
- **Job 0x11** jumps into the RAM flash loader without replying. Job 0x1C sub 0x01 and 0xF6 reply, then reset (`SRST`).
- **Persistent writes need no gate:** jobs 0x01 (ident bytes 0x54-0x5E), 0x05, 0x07 mode 3 (any EEPROM id up to 0x1FF), 0x0F, and job 0x1C sub 0x30/0x31/0x32/0x96. Job 0x1C sub 0x00 does a raw bus A write to any device address (including the EEPROM), and sub 0x06 a raw write to the OSD chip.
- **Job 0x06 mode 2 reads any linear address 0-0x7FFFF** (flash and RAM), so the whole flash can be read over the bus. Job 0x07 writes RAM or the EEPROM.
- **The only gate** is the byte 0xAF on job 0x1C subs 0x93-0x96. Sub 0x96 with 0xAF writes 0xAA and 0x55 over the whole EEPROM in an endless loop.
- The EEPROM accessors work on a 10-bit id (apparently a 1 KB 24C08-type part), with checksums at ids 0x118 and 0x119 and a backup copy at +0x200. Plain config writes do not update those checksums, so a start-up repair may undo some writes (traced from code, not tested).

## 13. What remains

The consolidated list of everything that cannot be settled from the dump, with what closes each item, is in `OPEN_ITEMS.md`.

1. The OSD chip (SDA 5273-2P): `handlers/megatext_registers.md` now maps the firmware onto the MEGATEXT manual. Settled: form L addresses are external DRAM chapters (300 + 5*page + byte position), form P addresses are internal RAM (block, byte position, row, column), block 2 is the displayed block, registers 0x08-0x0A/0x0B-0x0D/0x10-0x12 are 3-byte MEGATEXT addresses, reg 0x53 = R83 RGB gain. Still open: the bit positions of the display word fields and the register/command numbers (the manual lists names only; they are in the M3L register reference and MCI documents it cites), the 0x10 prefix of raw display-list addresses, the CLUT RGB values, command meanings other than the block copy/fill 0x11. The block at 0x004884 may be a bitmap that no code references.
2. Bus C's slave at 0x92/0x93 is not identified. The TDA8376 register values and the six standard classes are now decoded with the datasheet. Which board signal each TEA6420 input is wired to still needs the board netlist or a bench measurement.
3. The table selectors are resolved (`handlers/peripherals.md` section 6). Read in `handlers/helpers.md`, except the meaning of the four picture-profile sets and what the 0x12F2D cell values mean in OSD-chip terms. All 14 application `JMPI` stub tables are now decoded.
4. The 23 gapscan functions with no support beyond a clean decode (`heuristic_review.txt`, evidence `none`) are **not data** (`handlers/gapscan_functions.md`): 12 are `JMPI` stub-table addresses (9 aligned stub starts, 3 two bytes inside a stub), 7 start 2 bytes inside the `CALLS` operand of a real tiny function (the real functions 0x02DF52, 0x02DF78, 0x0338A0, 0x0342AE, 0x03AFF6, 0x03C704, 0x03F426 are missing from `full.asm`, which also hides 2 of the 37 callers of 0x02BB1A), 0x020EE8 is a timer callback registered by immediates, 0x003000 is an unused 32-bit multiply, 0x000E00 is the loader's epilogue at the flash instead of the RAM address, and 0x037B00 continues 0x037A96. The case meanings of the radio and telephone text handlers (0x038EB8, 0x03A374, 0x03D3A4) are now decoded (`texts/other_strings.md` section 8). Still open: the role of 0x030B16.
5. The I-Bus command names are now checked against wilhelm-docs, the NavCoder decompile and BlueBus (`handlers/ibus_commands.md`, "Message names, cross-checked"); the receive filter was found to test DST, and 0x023C5E is read. Not yet compared with traffic from a car. Still unnamed: address 0x1C and source nibbles 4, 8, 9 of CMD 0x4F. Several handlers call helpers that were not read (listed at the end of that file).
6. The loader's checksum replies are computed from the dump (`F1` = 0xAB66, `F0` = 0x3F57) but not compared with a real reply from the module.
7. Text and colours (this pass): all five-language labels are exported (`texts/translations.csv`), the chip character codes are mapped (`texts/other_strings.md` section 1) and the colour byte values are tabulated (`handlers/osd_colours.md`). The RAM 0xCC0A table of `0x02BB1A` is the screen-id row table of screen 0x0D, filled by the menu drawer 0x02E670 (`handlers/osd_colours.md` appendix A). Still open: the 0x02C328 mapping table for incoming text codes 0xA0-0xFF (RAM 0xCAEA-0xCBA9, built at run time), the colour look-up table behind the 3-bit colour numbers (not loaded by any table I found), plane bits 7 and 0 of the colour byte, and the meaning of codes 0x10 versus 0x11.
