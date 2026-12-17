# MEGATEXT manual set versus the firmware (2026-12-08)

Source: `ref/megatext/` (20 Siemens PDFs with text extracts, from the archive attached to the mikrocontroller.net thread 571134, "MEGATEXT Volume 1 / 2", edition 10.94). This document replaces the guesses in `megatext_registers.md`, `osd_format.md` and `osd_colours.md` wherever they differ. "Manual" = read from the PDF text. "Firmware" = from `full.asm` / `dump-1.bin`. Nothing here is checked on the bench.

| File | Title | Pages | Use here |
|---|---|---|---|
| `mega1_06` | M3L-Bus Registers | 76 | register numbers and bits (section 2) |
| `mega1_08` | Command Interface (MCI) | 104 | command numbers and parameters (section 3) |
| `mega1_10` | Display Registers | 26 | bit positions of every display word, CLUT map (sections 4, 5) |
| `mega1_09` | Display Functions | 107 | what the display words do (not yet worked through) |
| `mega1_04`, `mega1_05`, `mega1_07` | Hardware Functions, Firmware Overview, ACQ Reference | 23, 9, 38 | background, teletext acquisition |
| `mega2_01` | Serial Bus Interface | 12 | bus B protocol |
| `mega2_07` | M3L-Register Control Routines | 33 | sister of the manual we had |
| `mega3_06` | Display Register Control Routines | 87 | identical to `ref/datasheets/MEGATEXT_display_register_control_routines.pdf` |
| `sda5273c` | Compacttext SDA 5273-2C delta specification | 64 | differences of the later -2C chip |
| others | Getting Started, Index, sync, oscillator, slicer, DRAM, tools | | not needed so far |

## 1. Bus B protocol (manual `mega1_06` section 1 and 2)

- Chip-select byte in 3-wire mode: `R/W 1000100`, LSB first. So **0x44 = write, 0xC4 = read**: the two prefix bytes the firmware uses.
- The next byte is the **register subaddress** (0-127; bit 7 is ignored; 255 = power-on reset). Data bytes follow.
- Registers are the bytes of 16 six-byte memory words (block 0, row 0, columns 0-15). After each access the subaddress steps to the next byte of the same word and wraps inside the word. Subaddresses 8n-1 and 8n-2 do not exist. The data-port registers are the exception: they do not step.
- So the firmware message `[n, 0x44, 0x30, A2, A1, A0, characters...]` is: write to subaddress 0x30 = **R48-R50 ADDRESS_POINTER_0** (three bytes), after which the subaddress has stepped to **R51 DATA_PORT_0**, and every further byte is stored at the address pointer, which then advances by the rule in R53 PORT_0_CONTROL. This is the whole text-drawing path (0x0278D6, 0x03DB78, 0x027018).

## 2. Register map (the listing's register numbers are hexadecimal subaddresses)

Confirmed in the firmware's code: 0x08-0x25 (command interface), 0x30 (address pointer 0 and data port), 0x52, 0x53. The start-up tables write further registers (runs starting at 0x03, 0x28, 0x40, 0x48, 0x7B per `megatext_registers.md`); the other rows are listed so those tables can be read.

| Firmware reg | Manual | Name | Meaning |
|---|---|---|---|
| 0x02-0x05 | R2-R5 | PB_LENGTH, PB_ADR | teletext packet buffer length and address |
| 0x08-0x0D | R8-R13 | MCI0_5 ... MCI0_0 | command parameter word 0 |
| 0x10-0x15 | R16-R21 | MCI1_5 ... MCI1_0 | command parameter word 1 |
| 0x18-0x1D | R24-R29 | MCI2_5 ... MCI2_0 | command parameter word 2 |
| 0x20-0x24 | R32-R36 | MCI3_5 ... MCI3_1 | parameter word 3; **0x23 = MCI3_2 = error code**, **0x24 = MCI3_1 = command status**: bit 0 CMD_RUN, bit 1 INTQ_BIT (for MOVE_MEMORY_SEG also bit 3 FOUND, bit 4 SEG_END) |
| 0x25 | R37 | MCI_COMMAND | write a command number here to run it |
| 0x28-0x2D | R40-R45 | FFP_CHAP, NF_CHAP | free-chapter chain pointer and count (external DRAM) |
| 0x30-0x32, 0x33, 0x35 | R48-R50, R51, R53 | ADDRESS_POINTER_0, DATA_PORT_0, PORT_0_CONTROL | memory access port 0. R53: bit 0 CLINC_OFF (column auto-increment off), bit 1 RWINC_OFF (row auto-increment off), bit 2 BI_ADR, bit 3 BRC_INC_ON, bits 4-5 BRC_INC |
| 0x38-0x3D | R56-R61 | ADDRESS_POINTER_1, DATA_PORT_1, PORT_1_CONTROL | memory access port 1 |
| 0x40-0x45, 0x48-0x4D | R64-R69, R72-R77 | FFP_P80 / NF_P80, FFP_P40 / NF_P40 | free chains for the page tables |
| 0x51 | R81 | SLICER_CONTROL | teletext data slicer |
| 0x52 | R82 | OUTPUT_PIN_CONTROL | bit 0 VS pin is an output, bit 1 HS pin is an output, bits 2-4 TCSQ pin signal, bits 5-6 GPO pin (01 high, 10 low, 11 burst gate), bit 7 CLK output. The firmware's `0x10` then `0x04` pulse changes the TCSQ selection (CVBS passed through, then display-coupled composite sync) |
| 0x53 | R83 | RGB_CONTROL | bits 0-2 RGB DC level, bits 3-7 RGB gain |
| 0x55 | R85 | DISPLAY_VCO | display clock |
| 0x58-0x5D | R88-R93 | IAT, XAT | internal / external address tables |
| 0x60-0x6D | R96-R109 | DEW lines, framing windows, reception threshold, acquisition timing | teletext acquisition |
| 0x70-0x75 | R112-R117 | SYSTEM_CLOCK_CONTROL, SYNC_SOURCE_SELECTION, DISPLAY_PLL_CONTROL, BLACK_LEVEL_CLAMP, DISPLAY_TIMING, V_DELAY_SETTING | clock and sync set-up |
| 0x78-0x7D | R120-R125 | TOP_COM_BAS, PT_ADR | TOP table and page table addresses |

The start-up tables at flash 0x12CF0, 0x12D1C and 0x12DAE (`megatext_registers.md` section 5) can now be read field by field with `mega1_06`; that has not been done yet.

## 3. Commands (written to reg 0x25; the listing's numbers are hexadecimal, the manual's decimal)

How a command runs (manual 1.1, 1.2): write the parameters, set CMD_RUN (bit 0 of R36), write the number to R37, wait until CMD_RUN reads 0, then read the return values and the error code in R35.

| Firmware | Decimal | Manual name | What it does | Where the firmware uses it |
|---|---|---|---|---|
| 0x00 | 0 | ACQ_CONTROL | switches teletext / VPS reception and acquisition on or off | 0x029D6C (start-up, with MCI0_1 = 0xE4) |
| 0x01 | 1 | ADD_ALL_PAGES | adds a request for all pages of a group | 0x02989C |
| 0x07, 0x08, 0x09 | 7, 8, 9 | CREATE_FREE_CHAP_CHAIN, CREATE_FREE_P40_CHAIN, CREATE_FREE_P80_CHAIN | build the free-memory chains in the external DRAM | 0x0297B2 (start-up) |
| **0x11** | 17 | **MOVE_MEMORY_SEG** | moves, fills or searches a byte segment of internal or external memory | all block copies and fills (0x027FC0, 0x028C0E, 0x028AEE, 0x02885E, 0x028DC2, 0x02A16C) |
| 0x17 | 23 | READ_GROUP | reads a page-request group | 0x0297B2 (eight times, groups 0x80-0x87) |
| 0x20 | 32 | REQUEST_ALL_PAGES | requests all pages | 0x02989C |
| 0x29 | 41 | SEARCH_PAGE | looks a teletext page number up in the page memory and returns its address | 0x0299FA (page number from 0x8471 / 0x8479) |
| 0x2F | 47 | SERIAL_PARALLEL_CONVERSION | converts a received teletext page (serial attributes) into display words in block 2 or 3 | 0x029C8C |
| 0x32 | 50 | WRITE_GROUP | defines a page-request group | (see `megatext_registers.md`) |
| 0x36 | 54 | READ_CLEAR_PAGE_TRACE | reads and clears the trace of received pages | 0x02989C |

Corrections to the earlier notes:

- 0x029C8C is not a cursor routine: 0x2F is the teletext page conversion. 0x0299FA is the teletext page search, and the "-75 offset" and the `27 0C 20 7F 20 7F` bytes are parameters of these two commands (`mega1_08` 1.5.24 and 1.5.26), not addresses.
- The blocks 7-10 of `megatext_registers.md` section 4 are therefore the **teletext** part of the firmware (page request, search, conversion), not OSD drawing.

### MOVE_MEMORY_SEG parameters (manual 1.5.14)

| Firmware reg | Field | Meaning |
|---|---|---|
| 0x08-0x0A | MOVE_SOURCE_SEG_START (MCI0_5-3) | source start address. Bit 7 of the first byte = EXT_MEM. Internal: `0000 BYT5-2 / BYT1-0 0 BLK1-0 ROW4-2 / ROW1-0 COL5-0`. External: 11-bit chapter instead of byte position and block |
| 0x0B-0x0D | MOVE_SOURCE_SEG_END (MCI0_2-0) | source end (row and column) |
| 0x10-0x12 | MOVE_DESTINATION_SEG_START (MCI1_5-3) | destination start, same format |
| 0x14 | SUBSTITUTION_PATTERN_DISABLE (MCI1_1) | per bit: 1 = keep the moved bit, 0 = replace it with the pattern bit |
| 0x15 | SUBSTITUTION_PATTERN (MCI1_0) | the fill byte |
| 0x19, 0x1A | FIND_RANGE_MAX / MIN or pattern and don't-care mask (MCI2_4, MCI2_3) | find option |
| 0x22 | FIND_CONTROL (MCI3_3) | bit 0 FIND_EN, bit 1 FIND_BACK, bit 2 FIND_RANGE, bit 3 **SUB_EN**, bit 4 MOV_DIS, bit 5 FIND_STOP, bit 6 BINARY, bit 7 **WINDOWS** |

So the firmware's three modes are: `0x22 = 0x00` plain move; `0x22 = 0x08` move with substitution (with `0x14 = 0` every bit is replaced, i.e. a fill with `0x15`); `0x22 = 0x88` the same on a rectangular window (start = top left, end = bottom right). The earlier model `dst = (src AND 0x14) OR 0x15` was right in effect. A segment is at most 1024 bytes and stays inside one chapter.

## 4. Display words (manual `mega1_10`)

Every display word is one 48-bit memory word. Bit 0 is the least significant bit of byte position 0, so byte position k holds bits 8k to 8k+7. (Byte order inferred from the character code being bits 0-8 and the firmware writing character codes to byte position 0.)

### Character Display Word (CDW): block 2 (or 3), rows 0-25, columns 0-39. Default `20 00 70 00 00 00` (space, white on black)

| Bits | Byte position, bits | Name | Function |
|---|---|---|---|
| 0-8 | 0: 0-7, 1: 0 | B0-B8 | character ROM code |
| 9 | 1: 1 | US | underline / separated graphics |
| 10 | 1: 2 | UH | upper half of double height |
| 11 | 1: 3 | DH | double height |
| 12 | 1: 4 | DW | double width |
| 13 | 1: 5 | CO | conceal |
| 14 | 1: 6 | TRB | transparent background |
| 15 | 1: 7 | TRF | transparent foreground |
| 16 | 2: 0 | BX | box mode |
| 17-19 | 2: 1-3 | BC0-BC2 | **background colour** |
| 20-22 | 2: 4-6 | FC0-FC2 | **foreground colour** |
| 23-26 | 2: 7, 3: 0-2 | F0-F3 | flash mode |
| 27 | 3: 3 | IC | inverse colours |
| 28-29 | 3: 4-5 | BC3-BC4 | **background CLUT** |
| 30-31 | 3: 6-7 | FC3-FC4 | **foreground CLUT** |
| 32-36 | 4: 0-4 | DD0-DD4 | multimode bits |
| 37-38 | 4: 5-6 | DM0-DM1 | display mode |
| 39 | 4: 7 | UC | user CLUT select (CLUT 0-3 or 4-7) |

**Correction:** `osd_format.md` and `osd_colours.md` say "background bits 6-4, foreground bits 3-1" of the colour byte and "byte 3 bits 7-6 = background CLUT". The manual has it the other way round: **bits 6-4 = foreground, bits 3-1 = background; byte 3 bits 7-6 = foreground CLUT, bits 5-4 = background CLUT**. Bits 0 and 7 of the colour byte, open until now, are box mode and flash. The default word `.. 70 ..` = white foreground on black fits the manual's reading. The colour tables in `osd_colours.md` must be re-read with fg and bg swapped; that is not done yet.

The colour number of a cell is therefore `CLUT * 8 + colour` (0-31, or 32-63 with UC), separately for foreground and background.

### Display register words: block 0, row 3

| Column | Word | Column | Word |
|---|---|---|---|
| 0 | SDW sync delay | 8 | BOXMR0 box mask 0 |
| 1 | DPW display position | 9 | BOXDW0 box display word 0 |
| 2 | PPW page position | 10 | ISMR0 inner screen mask 0 |
| 3 | GPW graphic position | 11 | ISDW0 inner screen display word 0 |
| 4 | DCPW display cursor position | 12-15 | BOXMR1, BOXDW1, ISMR1, ISDW1 |
| 5 | TDW termination display word | **16-31** | **CLUT colour words** |
| 6, 7 | OSMR, OSDW outer screen mask / word | | |

Also: PCPW page cursor position at block 0 row 0 column 6; RATT row attributes at block 0 row 2 columns 0-24 and 31 (line speed, lines per character, character height, underline, conceal, transparent...). The bit tables of each word are in `mega1_10` sections 2-19. The cell tables of `megatext_registers.md` section 5 (0x029554, 0x0279F0) write some of these words and can now be decoded; not done yet.

## 5. The colour look-up tables, and the four "picture profile" sets

Manual: 64 colours in 8 CLUTs of 8. CLUT 0 and 1 are hard-wired (the eight pure teletext colours and their set), CLUT 2-7 are writable. A colour word is 12 bits, `b3 b2 b1 b0 g3 g2 g1 g0 r3 r2 r1 r0` (4 bits per channel, 0-15), four words per memory word:

| Colours | Column / bits | Colours | Column / bits |
|---|---|---|---|
| 16, 17 | 23 / 23:12, 11:0 | 24, 25 | 21 / 23:12, 11:0 |
| 18, 19, 20, 21 | 20 / 47:36, 35:24, 23:12, 11:0 | 26, 27, 28, 29 | 22 / 47:36 ... 11:0 |
| 22, 23 | 21 / 47:36, 35:24 | 30, 31 | 23 / 47:36, 35:24 |

CLUT 4-5 are in columns 24-27 and CLUT 6-7 in columns 28-31 by the same pattern (colours +16 per four columns).

**This resolves the four "picture profile" sets** (`helpers.md` 1.2): the firmware writes block 0 row 3 **columns 20-31**, which are exactly the writable CLUTs 2-7. The 30 EEPROM bytes per set (ids 0x7B-0xF2) are colour words, so the four sets are **four OSD colour schemes**, selected by `0x843E` or, with the lights on (`0xFD00.13`, CMD 0x5B), by `0x8462`. The firmware does load the CLUT; the earlier statement that it never does was wrong.

Defaults in flash (the default tables are indexed by id: set k, id i is at `0x134F7 + 30k + i`, i.e. 0x13572, 0x13590, 0x135AE, 0x135CC). Values are the 12-bit words; by the manual's format the high nibble is blue, the low nibble red:

| Colour | Set 0 | Set 1 | Set 2 | Set 3 |
|---|---|---|---|---|
| 16 | ADF | FEE | BCF | FFF |
| 17 | 5BF | 6CF | 07F | 6CF |
| 18 | 222 | 000 | 222 | 000 |
| 19 | 59C | F75 | 148 | B55 |
| 20 | 000 | 000 | 000 | 000 |
| 21 | 012 | 000 | 012 | 622 |
| 22 | FFF | FFF | FFF | FFF |
| 23 | 59C | F96 | 148 | B55 |
| 24 | 0F0 | 0F0 | 0F0 | 0F0 |
| 25 | FFF | FFF | BCF | FEE |
| 26 | 222 | 611 | 222 | 811 |
| 27 | CDE | FCC | BCF | FFF |
| 28 | 00F | 00F | 00F | 00F |
| 29 | 090 | 090 | 090 | 090 |
| 31 | 224 | 333 | 000 | 333 |
| 48 | 224 | 622 | 224 | 444 |
| 49 | 59C | F96 | 148 | B55 |
| 50 | 9CF | 96F | 48F | 55E |
| 55 | 465 | 46F | 461 | 46B |

Limits:

- Only the bytes that come from the EEPROM are decoded. Colour 30, colours 32-47, 51-54 and 56-63 lie in bytes that the firmware fills from fixed RAM values (start-up data tables), which I did not trace.
- These are the flash defaults; a module's EEPROM may hold other values.
- Which nibble is red is taken from the manual's drawing. Colour 28 = `00F` and 24 = `0F0` do not settle it (red and green either way round is blue and green). One bench photo of a known screen settles it: with blue high, set 0's colour 23 (the most used menu background, CLUT 2 colour 7) is a golden brown `(204, 153, 85)`; with red high it is a steel blue `(85, 153, 204)`.

## 6. Experiments without flashing

The stock diagnostic jobs already reach the chip (`diag_jobs.md` sections 12 and 13), so every register and command above can be tried from a tester on the bench:

| Action | Frame | Notes |
|---|---|---|
| Write registers | `3F LEN ED 1C 06 <subaddress> <data...>` | raw bus B write, subaddress steps as in section 1 |
| Read registers | `3F 06 ED 1B 03 <count> <subaddress>` | reply = count bytes |
| Write display memory | `3F LEN ED 1C 06 30 A2 A1 A0 <data...>` | address pointer 0, then the data port |
| Run a command | write the parameters (`1C 06 08 ...`, `1C 06 10 ...`), then `1C 06 24 01` and `1C 06 25 <number>`; poll `1B 03 01 24` until bit 0 is 0 | sequence from the manual; compare with the firmware's own sequence before use |
| Change a colour | write the six bytes of a CLUT column, e.g. column 21: `1C 06 30 <address of block 0, row 3, column 21, byte 0> ...` | non-persistent, the next profile load overwrites it |

The main loop keeps drawing, so a test should be done on a quiet screen (module on, no menu activity).
