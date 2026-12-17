# 6 911 221, SW 11: overview

The first module documented here is an analog TV receiver from the BMW board-monitor system (late 1990s to early
2000s). It has an RF tuner, a TV signal processor, a teletext/OSD chip and an audio switch matrix, all run by an
Infineon C165 microcontroller. The firmware (by Loewe) lives in an external AMD flash chip.

The flash has been read twice through the C165 bootstrap loader and once over the I-Bus, and the whole image has
been disassembled and classified. Interpretations are marked as **(guess)** on every page; everything else was read
from the code, the dump or the chip markings.

## Identification

Diagnostic job 0x00 (`3F 03 ED 00 D1`) on the bench module returns:

```
ED 0F 3F A0 86 91 12 21 05 02 02 11 43 01 09 11
```

| Field | Value |
|---|---|
| BMW part number | 8 691 122 1 (sold as 6 911 221) |
| Hardware level | 05 |
| Coding index | 02 |
| Diagnosis index | 02 |
| Bus index | 11 |
| Date of manufacture | week 43 of 2001 |
| Supplier | 09 |
| Software level | 11 (a constant in the code, not an EEPROM byte) |
| Board marking | 37137.010 |
| Tuner can | 527/500 086199 |
| I-Bus address | 0xED (video module) |

The reply layout and the EEPROM ids behind it are on [Diagnostic jobs](/sw11/diagnosis#job-0x00-read-identification).
How to tell this module from the later one is on [Which module do I have?](/modules).

## Chips

| Chip | Function |
|---|---|
| Infineon SAF-C165-LM (MQFP-100) | 16-bit C166-family MCU, ROMless, so all code runs from the flash |
| AMD AM29F200BB-90EI (TSOP-48) | 2 Mbit (256 KB) 5 V NOR flash, bottom boot block: the firmware |
| Sanyo LC3564BM-70 | 8K x 8 SRAM, CPU working RAM (a second one probably fitted) |
| Crystal 18.432 MHz | CPU clock |
| ELMOS 10020B (SO-14) | I-Bus transceiver on the C165's ASC0 UART |
| Philips TDA8376H | TV processor: IF, video, PAL/NTSC/SECAM decoding, analog RGB out |
| TDA4665T | PAL/NTSC chroma baseband delay line |
| Siemens SDA 5273-2P MEGATEXT | teletext decoder and OSD, with its own page DRAM |
| ST TEA6420 | audio matrix, 5 stereo inputs to 4 outputs |
| Philips PCF8574AT (two or more) | I2C 8-bit I/O expanders |
| 1 KB I2C EEPROM (24C08 class, guess) | coding, settings, ident, counters |
| HEF4017BT, HEF4013BT, HEF4052BT, MC34084DW | glue logic, analog mux, op-amps |

Full inventory, pins and confidence levels: [Hardware](/sw11/hardware).

## Signal path

The path below is from the chip inventory and the firmware's bus traffic; the board netlist has not been traced, so
the analog routing is a reading, not a measurement.

```
Tuner can --IF--> TDA8376H --> analog RGB / CVBS out
                     ^  (RGB + fast-blank inputs)
                     |
              SDA 5273 MEGATEXT (teletext + OSD) <-- DRAM
Audio:  sources --> TEA6420 (5 x 4 audio matrix) --> outputs

Control: C165 --software I2C (bus A)--> TDA8376, TEA6420, tuner PLL, PCF8574A x4, EEPROM
         C165 --3-wire M3L (bus B)----> SDA 5273-2P
         C165 --software I2C (bus C)--> unidentified slave at 0x92/0x93
         C165 --ASC0 UART-------------> ELMOS 10020B --> I-Bus
         C165 --external bus----------> AM29F200BB flash + LC3564 SRAM
```

## Status of the research

| Area | State |
|---|---|
| Flash read | Done: two identical reads through the bootstrap loader, and one over the I-Bus with job 06 that matches them. sha256 `55c0b0c8da18527979f88ae0cf8f2ba5e416c5c4c12a878dbeb47ff3182cfb67` |
| Disassembly | Complete: 48,275 instructions, 1,086 functions. Every undecoded run of 32 bytes or more is data, none inside the code areas |
| I-Bus | Every handled command decoded and tied to a documented BMW message. Not checked against traffic from a car |
| Diagnostic jobs | All 14 jobs decoded. No authentication anywhere |
| OSD | MEGATEXT register map, commands, display words and colour tables mapped from the Siemens manual set |
| Texts | All five-language labels exported (DE, EN, FR, IT, ES) |

Open points, and the measurement or document that would close each one, are on [Open items](/sw11/open-items).

## Pages in this section

| Page | Contents |
|---|---|
| [Hardware](/sw11/hardware) | Chips, pins, boot pad, the ELMOS transceiver and its bit compare |
| [Reading the flash](/sw11/reading) | Bootstrap loader with MiniMon, and job 06 over the I-Bus |
| [Firmware architecture](/sw11/firmware) | Memory map, boot flow, C start-up, RAM flash loader, interrupts, free space |
| [I-Bus commands](/sw11/ibus) | Receive filter, dispatch, transmit, and every command handler |
| [Diagnostic jobs](/sw11/diagnosis) | Jobs for SRC 0x3F, the EEPROM map and the coding bytes |
| [Video, audio and I/O](/sw11/video-audio) | TDA8376, TEA6420, tuner, expanders, the software buses |
| [OSD and MEGATEXT](/sw11/osd) | Display lists, the SDA 5273 command interface, colours, translations |
| [Camera and audio source](/sw11/camera-audio) | Reverse-camera trigger, audio-source decision |
| [Open items](/sw11/open-items) | What is still open and how to close it |

The later module with the SDA 6000 is documented under [6 945 298, SW 12](/sw12/).

## Source files

The pages are a curated version of the notes in the repository. The raw material:

- [`analysis/full.asm`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/full.asm): the full listing; named functions carry the name on the header line
- [`analysis/DISASSEMBLY.md`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/DISASSEMBLY.md): the main analysis document
- [`analysis/handlers/`](https://github.com/emdzej/tv-module-wiki/tree/main/analysis/handlers): detailed write-ups per subsystem
- [`analysis/texts/translations.csv`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/texts/translations.csv): every on-screen label in five languages
- [`notes.md`](https://github.com/emdzej/tv-module-wiki/blob/main/notes.md) and [`GOALS.md`](https://github.com/emdzej/tv-module-wiki/blob/main/GOALS.md): hardware notes and project goals

The disassembly was made with an independent C166 disassembler (to be published separately); `tools/analyze.py`
in the repository regenerates the generated indexes from the dump.
