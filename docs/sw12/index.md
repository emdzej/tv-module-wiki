# SDA 6000 module, 6 945 298 HW 02 / SW 12

The second TV tuner module studied in this project: BMW part **6 945 298** (86945298), hardware 02, software 12, LEAR board 037253 e10. Apart from the case and the label it shares almost nothing with the [C165 module (SW 11)](/sw11/): a different CPU, four times the flash, an RTOS, a pixel display generator and a different video chip set. See [Which module do I have?](/modules) for a side-by-side comparison.

The bench story behind this section is in the bench note [BMW TV tuner module, the second revision](https://emdzej.pl/bench-notes/bmw-tv-tuner-sda6000).

## Identification

Diagnostic job 00 reply:

```
ED 0F 3F A0 86 94 52 98 02 02 05 13 27 04 09 12
```

| Bytes | Value | Meaning |
|---|---|---|
| `ED 0F 3F A0` | | reply header: from 0xED (TV module) to 0x3F (diagnosis), status A0 |
| `86 94 52 98` | 86945298 | part number 6 945 298 |
| `02` | 02 | hardware |
| `02` | 02 | coding index |
| `05` | 05 | diagnosis index |
| `13` | 13 | bus index |
| `27 04` | week 27, 2004 | production date |
| `09` | 09 | supplier (Loewe) |
| `12` | 12 | software |

## Hardware at a glance

| Part | Chip | Role |
|---|---|---|
| CPU + display generator | Micronas (Infineon) SDA 6000 "M2" | C166 core, teletext acquisition, pixel OSD with graphic accelerator, I2C master, one UART (ASC0) |
| Video processor | Micronas VDP 3134Y | multistandard decoder; I2C 0x8E / 0x8A |
| I/O chip | Atmel T8UG2022CBX "KONGO2 LEAR" | Lear custom chip with its own crystal, I2C 0xE0 / 0xE2 |
| SDRAM | ISSI IS42S16400A-7T | 8 MB; the application runs from a copy here |
| Flash | 1 MB (marking not read) | the boot code fits an AMD Am29F800BB |
| I-Bus transceiver | ELMOS 10020B (guess for its role) | same part as on SW 11 |

Details: [Hardware](/sw12/hardware).

## What is known

| Area | State | Page |
|---|---|---|
| Flash dump | complete 1 MB CPU view, read twice, byte-identical; 0xE000-0xFFFF not readable | [Reading the flash](/sw12/reading) |
| Memory map and boot | SDA 6000 mapping applied, boot scan and SDRAM copy traced; one open contradiction | [Boot, memory and interrupts](/sw12/boot-memory) |
| RTOS | all 33 interrupt and task records with entry points, message API | [RTOS tasks](/sw12/rtos) |
| I-Bus | receive path, source and command filters, `ibus_control` handlers, audio-source request | [I-Bus](/sw12/ibus) |
| EEPROM | 1 KB, mirror, six blocks with XOR check bytes, cached write path | [EEPROM](/sw12/eeprom) |
| Display | SDA 6000 display generator and graphic accelerator; firmware's use only partly mapped | [Display generator](/sw12/display) |
| I/O chip and camera | KONGO2 access, board variant detection, camera on/off path, job 0x9C; stock trigger input not found | [I/O chip and camera](/sw12/io-chip) |
| Flash programming | job 0x11 session, job 07 writes, erase, no RAM-write job, blank flash, image marker; write target traced statically | [Flash programming](/sw12/flash-programming) |

## Status

::: warning Reads only
Everything on these pages comes from read-only diagnosis (job 06) and static disassembly. **Nothing has been written to this module.** Jobs 07 (in a programming session), 0x11, 0x1B, 0x1C and 0x9C have not been run.
:::

## Key conclusions

- **Stock flash writes go to a staging slot.** In the job 0x11 programming session, job 07 writes to `CPU address + 0x0F0000`, which lands in a second-megabyte slot (absent or blank on this board). The boot sectors are out of reach, so a stock write cannot brick the module. See [Flash programming](/sw12/flash-programming).
- **No diagnostic job writes arbitrary RAM.** Every job was read to the end; all writes go to fixed registers, fixed RAM bytes or EEPROM ids. There is no way to load code over the I-Bus. See [Flash programming](/sw12/flash-programming#no-ram-write-over-the-i-bus).
- **The bootstrap loader reaches every sector.** The SDA 6000's on-chip BSL (P4.0 low at reset, then ASC0) can read, erase and write every sector and cannot be bricked ([Hardware](/sw12/hardware#the-bootstrap-loader)). An external programmer is the alternative.
- **The camera trigger is not in the main firmware.** `camera_on` is reached only from diagnostic job 0x9C and its EEPROM restore. The stock trigger wire most likely ends at the KONGO2 I/O chip (hypothesis).
- **Job 0x9C is a persistent switch.** It writes EEPROM id 0x62, and the module restores the camera / AV state at every start.
- **Camera video standard:** EEPROM id 0x01 bit 3, the same bit as on SW 11 (set = PAL 50 Hz, clear = NTSC 60 Hz).
- Stripes over a black picture on the camera input were caused by a missing video ground in the wiring, not by the coding.

## Source files

| File | Contents |
|---|---|
| [`86945298/flash.bin`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/flash.bin) | 1 048 576 bytes, CPU view 0x000000-0x0FFFFF |
| [`86945298/eeprom.bin`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/eeprom.bin) | 506 bytes, EEPROM ids 0x000-0x1F9 |
| [`86945298/analysis/full.asm`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/analysis/full.asm) | full listing (247 252 instructions, 2 039 functions) |
| [`86945298/analysis/DISASSEMBLY.md`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/analysis/DISASSEMBLY.md) | working notes the pages here are built from |
| [`86945298/analysis/handlers/`](https://github.com/emdzej/tv-module-wiki/tree/main/86945298/analysis/handlers) | per-subsystem notes |

The listing was made with c166dis (pure Python, the same disassembler as for SW 11). The CPU runs the C166 instruction set, so the image decodes unchanged. One known limitation: under `EXTR` the listing prints the normal SFR name for what is really an ESFR (an access shown as `P5` after `EXTR` is the ESFR at 0xF1A2).

| Listing totals | |
|---|---|
| decoded | 723 206 bytes (about 706 KB of code) |
| region classes | code 723 712, data 194 048, text 15 616, blank 115 200 bytes |
| undecoded non-blank runs | 48 runs, 207 272 bytes |
| function origins | call/seed 1 384, gap scan 637, follow 18 |
