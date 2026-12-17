# TV module 86945298 HW02 SW12: disassembly and analysis

Working document for the second module's firmware (`../flash.bin`, see `../README.md` for how it was read). Facts come from the listing; interpretations are marked **(guess)**. For the bench module (86911221 SW11) see `../../analysis/DISASSEMBLY.md`: this firmware is a different design, so very little of that document carries over.

## 1. Inputs and tools

- `../flash.bin`, 1 048 576 bytes, sha256 `7f5cf76a0f50a29fd6656106a74165fcd02928f9747eb56a063a439dff1e0384`. 0x00E000-0x00FFFF is FF in the file and was **not read** (RAM in running mode).
- Disassembler: c166dis (pure Python), the same as for SW11. The CPU runs the C166 instruction set, so it decodes this image unchanged. Known limitation: under `EXTR` the listing prints the normal SFR name for what is really an ESFR (an access shown as `P5` after `EXTR` is the ESFR at 0xF1A2, not port 5).
- Scripts: `../../tools/sw12/cov.py` (image map and seeds) and `../../tools/sw12/analyze.py` (a copy of `tools/analyze.py` adapted to the 1 MB image). Run: `python3 -I tools/sw12/analyze.py 86945298/analysis` (about 15 minutes).

## 2. Output files

Handler notes (`handlers/`): `display.md` (the SDA 6000 display generator: two layers, transparency over video, the graphic accelerator instruction set, the firmware's GA start and list routines), `boot_memory_interrupts.md` (memory mapping, boot and image scan, vectors and RTOS interrupt entry, I2C buses, the camera state in EEPROM id 0x62), `ibus.md` (receive path, source and command filters, the command handlers; no reverse-gear reaction), `rtos_tasks.md` (all 33 interrupt and task records with entry points), `flash_programming.md` (in-application programming: job 0x11 session, job 07 writes, job 0x1C erase, AMD/SST chip detection; target area unsettled), `eeprom.md` (1 KB with mirror at +0x200, six blocks with XOR check bytes at 0x1F4-0x1F9, the cached write path and flush), `io_chip.md` (the I/O chip at I2C 0xE0 / 0xE2, board variant detection, hardware configuration ids 0x157-0x169; table `io_chip_table.txt`).


| File | Contents |
|---|---|
| `full.asm` | Complete listing: 247 252 instructions, 2 039 functions, 723 206 bytes decoded (about 706 KB of code). Diagnostic job entry points are marked `; diag_job_XX`. |
| `functions.txt` | One line per function: address, instruction count, bytes, callers, origin (call/seed 1 384, gapscan 637, follow 18), name. |
| `handlers.md` | Generated profile of every named function. |
| `regions.txt` | 256-byte block classification. Totals: code 723 712, data 194 048, text 15 616, blank 115 200 bytes. |
| `gaps.txt` | Undecoded non-blank runs of 32+ bytes (48 runs, 207 272 bytes). |
| `heuristic_review.txt` | Evidence for each function start found by a heuristic pass. |
| `strings.txt`, `sfr_usage.txt`, `tables.txt`, `data_area_code_candidates.txt` | As for SW11. |

Seeds: the reset vector (0x006000), the JMPS stubs in the vector table at 0, the diagnostic job labels (section 6) and every `CALLS` target in segments 0-F that starts after a return or with a push. The growth passes then add the indirect-jump tables (470) and the gap scan.

## 3. The processor: Infineon SDA 6000 "M2"

**Fact (bench 2026-12-10, reads only):** IDMANUF (0xF07E) = 0x1828, manufacturer field 0x0C1 = Infineon; IDCHIP (0xF07C) = 0x0002 (CHIPID 0x00, revision 0x02); IDMEM = IDMEM2 = 0 (no on-chip program memory). Every extended register the firmware uses has its SDA 6000 meaning in the Infineon *SDA 6000 Teletext Decoder with Embedded 16-bit Controller M2* user's manual (version 2.1, June 2000; public copy at https://www.keil.com/dd/docs/datashts/infineon/sda6000.pdf):

| ESFR | SDA 6000 register | Used for |
|---|---|---|
| 0xF014 / 0xF016, 0xF114 / 0xF116, 0xF024 | XADRS1/2, XBCON1/2, XPERCON | start-up XBUS set-up |
| 0xF172 | HSDISIC, display H-sync interrupt | task `GdiHorizontalSyncInterrupt` |
| 0xF174 | VSDISIC, display V-sync interrupt | task `GdiVerticalSyncInterrupt` |
| 0xF176 | ACQIC, acquisition interrupt | task `VBIAcquisition` |
| 0xF1A0 / 0xF1A2 | STRVBI (VBI buffer start), ACQISN (acquisition interrupt sub-node) | teletext acquisition |
| 0xF1A6 | GPRGCRH, graphic accelerator instruction start (high word) | task `GdiAcceleratorReadyInterrupt` |
| 0xF1BA / 0xF1BC / 0xF1BE | REDIR (memory map redirection), EBICON / EBIDIR (external bus interface) | start-up sequence at 0x00604C |
| 0xF07C | IDCHIP | |

So there is **no separate display or teletext chip**: the SDA 6000 is the CPU, the teletext slicer and acquisition, the I2C master (`hw_i2c`) and a pixel display generator with a hardware graphic accelerator, all in one. Its frame buffer holds 1/2/4/8-bitplane bitmaps and 8- or 16-bit pixels (5:6:5 among the formats), and the accelerator runs instruction lists ("GAIs") from the external SDRAM. This explains most of the size against SW11, whose SDA5273 did teletext and a character OSD in hardware.

Memory (from the manual, section 4.5.1): C16x addresses 0x018000-0x40FFFF are mapped to physical 0x008000-0x3FFFFF (the internal memories, SFRs and XBUS peripherals sit in 0x008000-0x017FFF), and segments 0x41-0xFF select the XBUS side, where the SDRAM is. So **the file is the CPU view**: above 0x18000 the physical flash offset is the CPU address minus 0x10000 (matters for flashing, not for the listing). 0xC0xxxx/0xC1xxxx is SDRAM. 0x80xxxx, which shows the flash + 0x20000 over diagnosis and which the vector stubs jump into, is probably SDRAM holding a copy of that code **(guess)**.

## 4. Memory map

```
0x000000-0x0001FF  vector table: slot 0 = JMPS 00:6000 (reset), slot n = JMPS 80:(1000 + 4n) (section 4.1)
0x000300-0x0010FF  boot code (called from reset: 0x000F16, 0x001126, 0x001156)
0x006000-0x0061FF  reset / start-up (section 5)
0x00E000-0x00FFFF  on-chip XRAM, internal RAM and SFRs while running; not readable as flash over diagnosis
0x010000-0x017FFF  identical to 0x020000-0x027FFF (code at 0x11200-0x12FFF, data, RTOS tables)
0x020000-0x027FFF  the same block; 0x024300-0x024540 = RTOS task table (section 5)
0x028000-0x03FFFF  text and tables: five-language menus, TV standard and country lists, video-chip init tables
                   (0x036F22 decoder FP registers, 0x036F52 chip 0x8A registers)
0x040000-0x0FFFFF  application code (segments 4-F, almost fully used), with data runs at 0x40000-0x47459,
                   0x50186-0x54851, 0x63AD2-0x68187
0xC00000-0xC1FFFF  external RAM (stack and variables; most settings in 0xC139xx)
```

- File offset = CPU address for segments 0x0-0xF: 937 of 998 far-call targets land on function starts with that mapping, against at most 57 for any other segment offset.
- Over diagnosis (job 06 mode 2), 0x80xxxx shows the flash shifted by 0x20000 (0x80 = segment 2 ... 0x8D = segment F). The vector table's `JMPS 80:1xxx` stubs and the start-up's `CMP CSP, #0x80` suggest the CPU also sees code there in some mode. **Not resolved** (open item 2; see section 3).

### 4.1 Vectors

Slot 0 is `JMPS 00:6000`. Every other slot n jumps to `80:(1000 + 4n)` (`80:1004`, `80:1008`, ... `80:1100` at slot 0x40, file 0x100). By the 0x80 view the targets are file 0x21000-0x211FF, the same code as 0x11000-0x111FF (a second layer of stubs). At 0x11000 the stubs continue (`JMPS 02:7000` at 0x11000, `CALLS 02:2CAC` at 0x11014 and 0x11018, unused slots FF), so an interrupt passes two jumps before reaching its handler. Which handler serves which vector is not yet tabulated.

## 5. Start-up (0x006000)

Disables the watchdog, clears P3.0/P3.1, then programs the bus and the XBUS before anything else:

| Register | Value | Note |
|---|---|---|
| ESFR 0xF024 (XPERCON) | 0x0003 | XBUS peripherals enabled (**guess**: CAN1/CAN2 bits on a C167CS) |
| ESFR XADRS1 / XADRS2 | 0x0E03 / 0x0E83 | XBUS address windows |
| ESFR XBCON1 / XBCON2 | 0x05BF / 0x05BF | XBUS bus modes |
| BUSCON0 | 0x15B7 | external bus (flash and RAM) |
| SYSCON | 0x844C | |
| SP / STKOV / STKUN | 0xFC00 / 0xFA0C / 0xFC00 | |
| DPP0-2, CP | 0, 1, 0x302, 0xFC00 | |

If `CSP < 0x80` it runs the external-bus set-up through EBIDIR / EBICON (0xF1BE / 0xF1BC) with timer T6 delays. Then `EINIT` and a table-driven RAM initialisation (table at 0x0061CC: clear, copy and bit-field records).

The REDIR / EBICON / EBIDIR writes (the sequence at 0x00604C, waiting for EBICON to reach 7 or 0xF) set up the SDA 6000's external bus and SDRAM; it is skipped when the code already runs from segment 0x80 or above.

## 6. RTOS

The firmware runs on a small RTOS. Task and interrupt names are stored as 16-byte strings followed by a record (priority word, then words not yet decoded) at 0x024300-0x024540:

`i2c_int, IBUS_rx_int, IBUS_tx_int, IBUS_T4_int_process, GdiAcceleratorReadyInterrupt, VBIAcquisition, GdiVerticalSyncInterrupt, GdiHorizontalSyncInterrupt, diag_int, tosv, lifecount, ibus_receive, IBUS_tx, ibus_control, i2c_intp, eeprom, hw_i2c, sw_i2c_1, TVosd, ttx_control, MenuTxIbusProcess, MenuRxIbusProcess, ibus_diagnose, tuner_driver, tune_fg1v, tune_fg1a, kongo, sound, fdec, video_switch, tv_control`

The words after each name (for example `video_switch`: `0400 e4e4 1200 68b8 3ab8 82b7 e8b7 24bd`) are not code addresses: read as `off, seg` or as `off, page` none of them land on function starts. **Open item 3.** Drivers talk to each other through messages: most I2C and EEPROM calls build a message (`0x02120E` allocate, `0x021238` / `0x021254` / `0x02122A` send and wait) instead of driving the bus directly.

The `Gdi*`, `VBIAcquisition` and `TVosd` tasks drive the SDA 6000's own display generator, graphic accelerator and acquisition unit (section 3).

## 7. Diagnostic jobs

Request `3F LEN ED job data XOR`, as on SW11. The dispatcher at 0x0860A6 first accepts DST 0xED (or a header word 0x0213), then picks the handler with a compare chain on the job byte (0x0860C0-0x086130):

| Job | Handler | Known behaviour |
|---|---|---|
| 0x00 | 0x086134 | identification, `A0` + 12 bytes |
| 0x01 | 0x086190 | |
| 0x04 | 0x0861A0 | |
| 0x05 | 0x0861B0 | |
| 0x06 | 0x086218 | read memory. Modes 2 and 5 reply with the count n as the status byte, then n bytes; at most 27; mode 2 takes a full 24-bit address and wraps inside a 64 KB segment. Mode 3 (EEPROM) replies `A0`, start ids 0x000-0x1F9 only (bench 2026-12-10) |
| 0x07 | 0x086228 | (write memory on SW11; not checked here) |
| 0x0B, 0x0E, 0x0F, 0x14 | 0x086256, 0x086266, 0x08626E, 0x086310 | call 0x0852FC, 0x085212, 0x085286, 0x0850D4; not traced |
| 0x11 | 0x08627E | **enter the programming session** (`handlers/flash_programming.md`); afterwards job 07 programs the flash |
| 0x1B, 0x1C | 0x086320, 0x08732C | not traced; job 0x1C drives the I/O chip outputs and, in the programming session, erases flash (`handlers/flash_programming.md`) |
| 0x30 | 0x088A16 | jump table, not traced |

**Do not send 0x07, 0x11, 0x1B, 0x1C or 0x9C to this module** without a reason traced to the end: 0x07 writes the EEPROM (or the flash, after 0x11), 0x11 starts flash programming, 0x1C can erase, 0x9C writes EEPROM id 0x62.
| 0x9B | 0x088BA2 | not traced |
| 0x9C | 0x088CD2 | **camera / AV picture on or off, persistent**: `3F 04 ED 9C xx`; xx = 0: EEPROM id 0x62 := 0, then `camera_off` (0x06D55A); 1, 2 or 4: id 0x62 := 1, then `camera_on` (0x06D612); only when RAM 0xC13938 > 1. Replies A0, or A1 when the EEPROM write fails. **Writes the EEPROM**; the state is restored at every start (`handlers/boot_memory_interrupts.md` section 7). Not run on the module |
| 0x9D | 0x088DFC | not traced |
| 0x9F | 0x088E52 | not traced |

Another job (handler around 0x0888C0, not yet tied to a number) writes `S0BG` with 0x6C, 0x35, 0x19 or 0x10 from request byte 7: a diagnosis baud-rate change.

## 8. Video chips (I2C)

| Device | Access | Seen |
|---|---|---|
| 0x8A | `i2c_write_8A` (0x0959C0: R8 = 0x8A, R9 = register, R10 = value, R11 = 2 bytes) | 16-bit registers 0x14, 0x15, 0x32, 0x4B-0x7E; init table 0x036F52 (34 entries). Register 0x67 = 0x131 or 0xFF with the 50 / 60 Hz standard, 0x15 = 0xA244 / 0xA644, 0x4B = 0x81 / 0x01 **(guess: display or scaler side)** |
| 0x8E | `i2c_write_8E` (0x095BBC) | register 0x22 = 0x44 or 0x28 (EEPROM id 0x03 bit 5), 0x29 = 0x0800 / 0 |
| decoder FP registers | `vdec_fp_write` (0x0955B0: R8 = register, R9 = pointer, R11 = words), `vdec_reg_read` / `vdec_reg_write` (0x0B64C6 / 0x0B6520) | FP 0x20 = standard, FP 0x21 = input (0x0400 / 0x0401 / 0x0402), 0x13, 0x15, 0x130-0x13B, 0x148 (table 0x036F22); 0x0DC, 0x1DC, 0x2DC, 0x3DC, 0x440, 0x4A4 through the read/write pair |

The register set (FP 0x20 standard select, 0x21 input select, 16-bit FP addresses) is that of the Micronas VPC/VPX video decoder family **(guess: from the chip family, not checked against a datasheet)**.

Input select: `video_input_0` (0x096070, FP 0x21 = 0x0400), `video_input_2` (0x096022, 0x0402, skipped while the camera or 0xC13953 is on), `video_input_1_camera` (0x096174, 0x0401, called only from `camera_on`).

Standard select, `video_standard_set` (0x095CB2, R8 = code): codes map to FP 0x20 values (code 2 -> 1 NTSC M, code 4 -> 0 PAL B/G, others in the chain). While the camera (0xC13951) or 0xC13953 is set, the code comes from **EEPROM id 0x01 bit 3** (RAM 0xC1392A): set -> 4 (PAL, 0x8A register 0x67 = 0x131), clear -> 2 (NTSC, 0x67 = 0xFF).

## 9. EEPROM

`eeprom_read` (0x09751E: R8 = id, R9 = count, R10:R11 = destination) and `eeprom_write` (0x09745C, same arguments) go through the `eeprom` task. `settings_load` (0x06D120) reads the settings at start-up:

| Id | RAM | This module | Use found so far |
|---|---|---|---|
| 0x00 | 0xC13928 | 0x1F | bit 0 tested in `video_setup`'s neighbours (NCS MULTIFUNCTION_1) |
| 0x01 | 0xC1392A | 0x00 | bit 3: camera standard (section 8); bit 4: driving lock uses the IKE sensor frame (`handlers/ibus.md` section 2); NCS MULTIFUNCTION_2 (country) |
| 0x03 | 0xC1392D | 0x1B | bit 5: **monitor type** (0x4F frames to 0xF0 or 0x46, and the display timings in `video_setup`; `handlers/ibus.md` section 4); bits 2-3 both set or 0xFF -> reset to 0x10 and saved; bit 1 tested at start-up |
| 0x04 | 0xC1392C | 0x00 | |
| 0x05 | 0xC1394E | 0x00 | NCS WIDESCREEN_MODI |
| 0x06 | 0xC1392E | 0x86 | |
| 0x07 | 0xC0805B | 0x20 | |
| 0x27 | 0xC1395A | 0x01 | |
| 0x61 | 0xC1394D | 0x06 | |
| 0x63 | 0xC0805F | 0x00 | |
| 0xFF | 0xC1394F | 0x08 | |
| 0x171-0x174 | 0xC08288-0xC0828B | | picture settings, clamped to 100 (`video_setup`) |
| 0x54-0x5E | 0xC13F66... | ident | identification, as on SW11 |

The EEPROM has a mirror and per-block check bytes (`handlers/eeprom.md`).

## 10. Camera

- `camera_on` (0x06D612): RAM 0xC13951 = 1, `0x097650`, `video_input_1_camera`, then a message to another task.
- `camera_off` (0x06D55A): 0xC13951 = 0, `0x0976B2`, restores the previous input.
- Callers: diagnostic job 0x9C (section 7), which also stores the state in EEPROM id 0x62, and the start-up restore of id 0x62 (0x06F824). The original trigger is believed to be an expander pin, as on SW11. No interrupt serves it (the only pin interrupt, EX4, is `diag_int`), so it is polled; the I/O expander module is at 0x093F00-0x094F00, its input side is not traced yet (open item 1).

## 11. Open items

1. The camera trigger input (expander pin or port) and its path to `camera_on`.
2. ~~The 0x80xxxx view~~: SDRAM; the vectors land in its copy of the stub table (`handlers/boot_memory_interrupts.md`). Still open: who copies the rest of the code there.
3. ~~The RTOS task records~~ (`handlers/rtos_tasks.md`: every entry point). Still open: the kernel primitives in segment 2 instruction by instruction.
4. ~~The EEPROM write path~~ (`handlers/eeprom.md`). Still open: when the task flushes after a job-07 write, and why block 1's check byte differs on this module.
5. The flash-programming path: entered with job 0x11, then job 07 writes and a job 0x1C sub-job erases (`handlers/flash_programming.md`). The target is CPU 0x110000+, which the boot code reads as the live image (REDIR = 0x4004 on the bench): not settled, not to be used. The SDA 6000 bootstrap loader reaches every sector. Still open: the erase step at start-up, and whether the image is checksummed.
6. ~~The display chip~~: the SDA 6000's own display generator (section 3, `handlers/display.md`). Still open: the layer layout, frame buffer addresses and sync on the camera screen (best captured at run time).
7. The I-Bus receive path and command handlers are mapped (`handlers/ibus.md`). Still open: the transmit side, the menu key path, and the CMD 0x4E handler (0x06E59A) for the audio-source request.
8. The meaning of 0x8A and 0x8E, the jobs not yet traced, and segment 1's copy of segment 2.
