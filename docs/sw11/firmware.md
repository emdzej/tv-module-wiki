# Firmware architecture

Facts come from the listing ([`analysis/full.asm`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/full.asm),
48,275 instructions in 1,086 functions); interpretations are marked **(guess)**. Function names used on these pages
(`ibus_dispatch`, `cfg_write` and so on) are names given during the analysis, not symbols from the image.

## Addressing conventions

- The AM29F200BB maps to logical 0x000000-0x03FFFF in normal running and is mirrored every 0x40000.
- **Code pointers** are `off16, seg16` with a real 64 KB segment (0-3): `562f 0200` = 0x022F56.
- **Data pointers** are `off16, page16` with a 14-bit DPP page: address = `page * 0x4000 + (off & 0x3FFF)`. So
  `e020 0500` is flash **0x160E0** (where the text "Television" starts), not 0x120E0. Pages 4-7 reach flash
  0x10000-0x1FFFF; page 3 is RAM 0xC000-0xFFFF.
- **RAM** appears in the listing as the DPP2 operand form: DPP2 = 3 maps 0x8000-0xBFFF onto 0xC000-0xFFFF, so
  operand `0x8447` is physical 0xC447. `0xBD47` is the same byte as `0xFD47`.
- `0xFDxx.n` means bit n of the bit-addressable word at 0xFDxx.
- Flash 0xC500-0xDFFF is shadowed by SRAM in normal running (and is blank in the dump).

## Memory map

```
0x000000-0x0001FF  vector table (4-byte JMPS stubs; unused slots FF)
0x000200-0x0005C7  boot block: hardware init, boot decision, loader copy
0x000600-0x0020FF  RAM-loader image (copied to RAM 0xC500-0xDFFF): I-Bus flash programming loader
0x0017xx-0x0023xx  interrupt wrappers (context save, far call through the pointer table)
0x0030E0           far-jump trampoline   PUSH R5; PUSH R4; RETS
0x004000-0x009D49  OSD display lists and their pointer tables
0x009D4A-0x00FFFF  blank (0xFF)
0x010000-0x01007F  interrupt handler pointer table (32 x off16, seg16)
0x010080           application entry pointer (0x023744)
0x010084-0x0100F1  I-Bus command table
0x0100F6-0x01011E  TDA8376 mode and register tables
0x010228           country / TV standard table (224 records)
0x0109B8-0x01152C  TV standard and country names
0x01152E-0x0116xx  menu page lists
0x011500-0x01D9CB  OSD texts in five languages, menu, screen and event tables
0x012C6C           diagnostic job table
0x01312E           EEPROM settings table (defaults, limits, RAM shadows)
0x01DA00-0x02FFFF  application code
0x030000-0x03FFFF  application code and tables; 0x036000 application header, 0x036006 and 0x037000 init tables
```

Every 256-byte block of the image is classified: code 140,544 bytes, data 62,208, text 22,272, blank 37,120. The
"54 % decoded" figure counts instruction bytes only; the rest is data, text or blank, not unread code.

## Boot flow

1. **Reset (0x0000)** `JMPS 0x0200`. 0x0200 clears `S0CON.3`, handles the watchdog, then sets `SYSCON` = 0x2080,
   `BUSCON0` = 0x16AE, `ADDRSEL1` = 0x00C1, `BUSCON1` = 0xD62E, `STKOV` = 0xFA0C, `CP` = 0xFC40, `DPP1` = 1,
   `DPP2` = 3, runs `EINIT` and jumps to 0x0546.
2. **0x0546, boot decision.** It reads the application header with `EXTP #0xD` (page 13 = 0x34000, offset 0x2000, so
   **flash 0x36000**) and compares the first two words with 0x0211 and 0xFF66. The dump has `11 02 66 FF` there, so
   the header is valid.
   - **Valid:** `CALLS 0x024A`, the C start-up, and then the application.
   - **Invalid or blank:** it sets up P3/DP3 and ASC0 (`S0BG` = 0x3B: 9600 baud if the peripheral clock is
     9.216 MHz, guess) and calls 0x0500.
3. **0x0500** clears the interrupt request flags, **copies flash 0x600-0x20FF to RAM 0xC500-0xDFFF** (servicing the
   watchdog in the loop) and calls 0x0366.
4. **0x0366** sets DPP0-3 to 0, 3, 3, 3, R0 = 0x8400 and `JMPA 0x00C600`: the RAM loader. It never returns.

So the boot block is a small, self-contained flash programmer that runs whenever the application header is not
valid. Because the application header is written last when flashing (loader command `1C F4`), a half-written image
keeps the module in the loader (guess, from the order of the commands).

## C start-up and application entry

- **0x024A** walks the table at **flash 0x36006**. Each record is `count|flags, address, [data...]`: flag bit 14 =
  copy data bytes to RAM, bit 15 = change the destination page (DPP3), a zero count ends the table. The first record
  is `0x4003`, address 0x8400. This is the initialised-data copy (guess).
- **0x02B4** walks a second table at **flash 0x37000** the same way, plus bit-set/clear records for bit-addressable
  RAM, then `JMPS 0x05C6`. The RAM frame templates (I-Bus replies, the radio source frame) come from this table.
- **0x05C6** `CALLS 0x1892`, a wrapper that loads the far pointer at table offset 0x80 (0x010080) and calls it
  through the trampoline: **0x023744**, the application's `main` (guess, it never returns).
- `main` (0x02374A) sets ports and timers (0x01BE72), writes 0xFF to expanders 0x70 and 0x72, probes the tuner PLL,
  checks the EEPROM settings (0x02A9E8), initialises the TEA6420, sequences expander 0x70 (bit 0 on, bit 5 off,
  bits 6 and 7 on), sets the video routing from `0xBD47`, then runs a **start-up wait loop at 0x023976** that
  already passes diagnostic frames (SRC 0x3F) to the job dispatcher. After it: TDA8376 defaults, OSD set-up, and the
  main loop.
- EEPROM id 0xFE is a start-up marker: `main` compares it with 5 at 0x02394E and, below 5, runs the checksum routine
  and loops with expander bit 0 cleared; it writes 0 at 0x02399C (role is a guess: a boot counter).

### Main loop

The main loop (0x023B02-0x023B44) runs `ibus_dispatch` when a frame is waiting; polls the bus C slave when the
navigation-mode flags allow it and P2.13 is low; and, when `0xFD04.10` is set (expander changed), re-reads expander
0x70 and runs the key handler 0x035304 and the camera-trigger check 0x035406.

## The RAM flash loader

Flash 0x600-0x20FF, running at RAM 0xC500, entry 0xC600. It is an I-Bus-framed flash programmer, entered either when
the application header is invalid or by diagnostic job 0x11. Everything below was read from the code; the loader
itself has not been run on the bench.

**Framing.** A request is `3F LEN ED cmd ... XOR`, where the running XOR of all bytes must end at 0. Replies are
built at `[R0+8]` as `ED LEN 3F A0 ...` and sent by `loader_reply` (0xCFF4) after waiting for a quiet bus, with
the echo of every byte checked. `loader_rx_wait` (0xD17E) waits for a byte with a 16-bit timeout. Any error or
timeout returns to the wait loop at 0xC618. The first bytes of the RAM image are the two reply templates
`ED 03 3F A0 00` (OK, RAM 0xC500) and `ED 03 3F A1 00` (failure, RAM 0xC505).

| Request (after `3F LEN ED`) | What it does |
|---|---|
| `06 02 aa aa aa ...` | **Read flash.** Big-endian address (same format as diagnostic job 06, where the bench confirmed it); the reply carries LEN bytes read from there |
| `07 02 aa .. dd ..` | **Write flash.** Same address format, then data words, programmed with `loader_flash_program` (0xCF32) and verified, up to 10 retries. Addresses 0xC000-0xFFFF are skipped; **0x0000-0x3FFF (the boot sector) is skipped unless the unlock flag `[R0+0x108]` is set** |
| `11 xx` | **Ping:** replies `A0 00` |
| `1C F0` / `1C F1` | **Checksum** (0xD1A2): 16-bit byte sum. `F1` covers the boot sector 0x0000-0x3FFF, `F0` covers 0x4000 to the end of the flash and adds 0xFF per byte for the SRAM-shadowed window 0xC000-0xDFFF instead of reading it (guess for the exact window handling). Reply `ED 05 3F A0 hi lo`. Computed for this dump: **F1 = 0xAB66, F0 = 0x3F57** |
| `1C F2` | **Erase the application:** sector erase (`AA` to 0x2AAA, `55` to 0x1555, `80`, `AA`, `55`, `30`) of the sectors at 0x4000, 0x6000, 0x8000, 0x10000, 0x20000 and 0x30000, polling DQ6/DQ5. **Sector 0 is not erased** |
| `1C F3` | **Unlock and erase everything:** sets `[R0+0x108]` = 1, then the chip-erase sequence (`AA`, `55`, `80`, `AA`, `55`, `10`). This also erases the boot block. Avoid |
| `1C F4` | **Mark the application valid:** programs 0x0211 at 0x36000 and 0xFF66 at 0x36002 |
| `1C F5` | **Mark it invalid:** programs 0x0000 at 0x36000 and 0x36002 |
| `1C F6` | replies OK, then `SRST` (software reset) |
| `1C F7 n` | replies OK, then sets the baud rate: n = 0..4 gives `S0BG` 0x3B, 0x1D, 0x0E, 0x09, 0x04 (9600, 19200, 38400, 57600, 115200 baud if the peripheral clock is 9.216 MHz, guess) |

The sector map the erase uses is the AM29F200BB map: 0x0000 (16 KB), 0x4000 (8 KB), 0x6000 (8 KB), 0x8000 (32 KB),
0x10000, 0x20000 and 0x30000 (64 KB each).

Consequence: as long as `1C F3` is never sent, the boot sector and its loader survive any application erase, so a
bad application flash can be recovered over the I-Bus (job 0x11 is not needed then: an invalid header starts the
loader by itself).

The routine at 0xC50A (flash 0x60A) is a copy of the boot block's port and ASC0 set-up and ends in a call to 0x016A,
which is blank. Through job 0x11 the baud rate stays as the application left it (whether the loader reconfigures
`S0BG` on that path was not verified).

## Interrupts

Vector slots at 0x0000-0x01FF are `JMPS` to wrappers at 0x1700-0x2360. Each wrapper saves context, loads a far
pointer from the table at 0x010000 + offset (`EXTP R7=4,#2`) and calls the trampoline 0x30E0, which jumps to the real
handler. The 32 handler targets are all in segment 2 (0x02FCB6-0x02FEB0).

| Slot | Vector | Handler | Peripheral and role |
|---|---|---|---|
| 6 | 0x78 | 0x02FE82 | CC14: sets `0xFD04.10` ("expander changed"); probably the PCF8574A interrupt line (guess) |
| 8 | 0x88 | 0x02FCE6 | T2: clears T2IC.6 only |
| 9 | 0x8C | 0x02FCEA | T3: I-Bus end-of-frame / idle timeout, drops a partial frame |
| 10 | 0x90 | 0x02FD70 | T4: ends the P3.1 pulse, or decrements the tick byte 0x8432 |
| 11 | 0x94 | 0x02FD8E | T5: long countdown through 0xBD4A, then the power-off loop 0x020232 |
| 12 | 0x98 | 0x02FDAC | T6: system tick, restarts T4, decrements the software timers |
| 16 | 0xAC (S0RINT) | 0x02FE20 | ASC0 receive: the I-Bus byte handler |

Most of the 46 callers of the trampoline 0x30E0 are these wrappers. The rest are the I-Bus and diagnostic
dispatchers and method-style calls through `[R14]+n`, the UI tables at 0x8486 / 0x8508, and the timer tables at RAM
0xC6CC and 0xC726.

### Timers

Initialisation at 0x01BE72:

| Timer | Setting |
|---|---|
| T6 | `CAPREL` = 0x05A0 reload, counts down, T6OE clear (no pin output), prescaler 5, running; `T6IC` = 0x33, enabled |
| T5 | counts down, prescaler 7, stopped; `T5IC` = 0x31, disabled |
| T4 | counts down, prescaler 2, running; `T4IC` = 0x2C, enabled |
| T3 | counts down, running; `T3IC` = 0x32, enabled later; reload 0x14A0 per received byte |
| T2 | stopped; `T2IC` = 0x30, disabled |
| CC14 | `CC14IC` = 8 (level 2, enabled) |

**P3.1 pulse.** With flag `0xFD00.14` set, every T6 tick reloads T4 from 0x8434 and drives P3.1, and the T4 interrupt
ends the pulse: a software PWM whose width is the level in 0x8434 (0 to 0xA9, set through 0x026962). With the flag
clear, T6 decrements the software timers on every tick and T4 decrements 0x8432. What P3.1 drives is not known
(guess: a backlight, brightness or tone output). The setters are called from diagnostic jobs 0x1C and 0x30.

**Power-off.** The T5 handler counts 0xBD4A down in 16-bit periods; at zero it calls 0x020232, which clears bit 0 of
expander 0x70 in a loop with no watchdog service (guess: a timed power-off or reset). A similar loop at 0x027848,
reached when the OSD chip stays busy for 5000 polls, does the same with the watchdog serviced, i.e. a halt.

**Delay.** 0x01BF96(n) waits n units of 0x480 T4 counts, servicing the watchdog.

### Software timers

`0x01F106(R8:R9 = callback, R10 = ticks, R11, R12 = arguments)` (22 callers) adds an entry to the table at RAM
0xC6CC (far callback pointers, at most 14 entries, count in 0xFC8F); it returns 5 if the callback is already there and
6 if the table is full. Timeouts live at 0xFC62 + 2i and are decremented by the T6 tick. `0x01F1C6` removes an entry.
A second table at 0xC726 has the pair 0x01EEF0 / 0x01EF98. The code that runs expired entries was not located.

## Watchdog and traps

The watchdog (`WDTCON`) is set up in the boot block; `SRVWDT` appears in the loader loops and the application loops.
Whether the watchdog is enabled during normal running was not established. The firmware has trap handlers that print
English messages to the OSD: "TRAP: undefined Trap-Number", "Protection Fault", "Illegal Instruction Acc",
"TRAP: STACK UNDERFLOW", "TRAP: NMI", "Illegal Opcode", "Illegal Word Acc", "Illegal Bus Acc.", "HW-TRAP",
"TRAP: STACK OVERFLOW" (flash 0x013E59-0x013EFD).

## Data regions

| Range | What |
|---|---|
| 0x004000-0x009C39 | 37 OSD display-list blocks (see [OSD](/sw11/osd#display-lists)) |
| 0x009C3A-0x009D49 | OBC label records and pointer tables |
| 0x010084 | I-Bus command table, 6-byte records `cmd, 0, off16, seg16` |
| 0x0100F6, 0x01010A, 0x01011E | TDA8376 source-mode list, standard list, register file table |
| 0x010228 | 224 six-byte country / standard records |
| 0x010770-0x0109A0, 0x010874, 0x01090A | tuner segment lists and band tables |
| 0x0109B8-0x01152C | TV standard and country names (13-byte slots) |
| 0x011500-0x01D9CB | five-language label tables, menu pages, screen records, event tables, OBC texts, radio and phone texts |
| 0x012C00, 0x012C10 | monitor-control data bytes (CMD 0x4F) |
| 0x012C20-0x012C5F | canned I-Bus frames the module sends |
| 0x012C6C | diagnostic job table |
| 0x012CF0, 0x012D1C, 0x012DAE | MEGATEXT start-up register tables |
| 0x012F2D | per-video-state MEGATEXT cell table (4 entries of 69 bytes) |
| 0x01311C, 0x01312E | EEPROM checksum ranges and settings table |
| 0x013E59-0x013EFD | trap messages |
| 0x036000-0x0361FF, 0x037000-0x037A60 | application header and the two init tables |

## Method and confidence

The walker starts from the used vector slots, the reset and boot-decision addresses, the 32 interrupt targets, the
application entry, the I-Bus command table, the diagnostic job table and the loader's sub-command table at 0xC940.
Indirect calls go through the trampoline, so four growth passes repeat until nothing changes:

1. **jmpi:** every stub in the table after a `JMPI` becomes an entry (15 `JMPI` sites, 142 stubs).
2. **gapscan:** inside the code areas, every undecoded run of 8+ bytes is scanned at each even offset; the first walk
   with 4+ clean instructions is accepted.
3. **table:** far pointers in data that point at known functions; neighbouring slots (stride 4 or 6) are tried.
4. **follow:** the first address after a decoded function end, if still undecoded.

A start is accepted only if its whole walk decodes cleanly, with no overlap and no invalid opcode.

| Origin | Functions | Confidence |
|---|---|---|
| call / seed | 690 | high: direct call, vector, `JMPI` stub table or known table |
| gapscan | 364 | medium: a clean walk inside the code areas |
| table | 21 | medium: only a data pointer neighbour supports it |
| follow | 4 | lower: only the position after another function |

Of the 389 heuristic starts with no direct caller, 277 are named by a data far pointer, 87 only follow a function
end, 2 have a jump into them, and **23 had no support beyond a clean decode**. Those 23 were reviewed by hand: none is
data; 12 are `JMPI` stub-table addresses, 7 start two bytes inside the `CALLS` operand of a real tiny function (the
real functions 0x02DF52, 0x02DF78, 0x0338A0, 0x0342AE, 0x03AFF6, 0x03C704, 0x03F426 are missing from the listing as
entries), 0x020EE8 is a timer callback, 0x003000 an unused 32-bit multiply, 0x000E00 the loader's epilogue at its
flash address, and 0x037B00 a continuation of 0x037A96. Of 38 tiny functions reviewed, 31 are real, 2 probably real,
1 uncertain and 3 data or doubtful.

The data areas were scanned for hidden code (runs of 24+ clean instructions with 3+ branch targets); the only hit,
0x01D9C8, is a misaligned decode four bytes before the real function 0x01D9CC.

## Free space

Blank (0xFF) runs of at least 64 bytes, 38,912 bytes in total (15 % of the image):

| Range | Bytes | Note |
|---|---|---|
| 0x09D4A-0x0FFFF | 25,270 | largest block, segment 0, after the OSD data, inside the 32 KB sector 0x8000-0xFFFF (which also holds OSD data, so changing used bytes there means erasing and rewriting the whole sector) |
| 0x36118-0x36FFF | 3,816 | between the application header/init table at 0x36000 and the second init table at 0x37000; check against the start-up tables before use |
| 0x0329A-0x03FFF | 3,430 | inside the boot sector, which the loader refuses to write |
| 0x023C8-0x02FFF | 3,128 | boot sector as well |
| others | under 900 each | small gaps, partly in the boot sector |

Flash bits only go from 1 to 0 without an erase, so programming blank bytes needs no erase, while changing used bytes
means erasing their sector (the loader's `1C F2` erases every application sector; the image is then written and
`1C F4` marks it valid). `1C F0` sums the application (0x3F57 for this image), `1C F1` the boot sector (0xAB66).
