# Diagnostic jobs

Frames from SRC 0x3F (diagnosis) to DST 0xED. Facts are from the listing; interpretations are marked **(guess)**.
Detailed notes: [`analysis/handlers/diag_jobs.md`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/handlers/diag_jobs.md).
Notation: `req[i]` is byte i of the request (0 SRC, 1 LEN, 2 DST, 3 job, 4... data), `buf[i]` byte i of the reply
buffer at RAM 0xC762.

## Summary

| Topic | Fact |
|---|---|
| Authentication | **None.** The dispatcher only checks DST = 0xED. No session, no coding mode, no length check on any request |
| Enter the flash loader | job 0x11, no reply sent first, not gated |
| Reset | job 0x1C sub 0x01 and sub 0xF6 reply, then `SRST`. Sub 0x05 jumps back into the start-up code at 0x05C6 without `SRST` |
| Persistent writes (EEPROM) | jobs 0x01, 0x05, 0x07 mode 3, 0x0F, and 0x1C subs 0x26, 0x30, 0x31, 0x32, 0x96 |
| Raw bus access | job 0x1C sub 0x00 (raw I2C bus A write to any device, including the EEPROM), sub 0x06 (raw write to the OSD chip); job 0x1B sub 0x00 (raw bus A read), sub 0x03 (OSD chip register read) |
| Memory | job 0x06 reads any address 0-0x7FFFF (flash and RAM) and the EEPROM; job 0x07 writes RAM in segment 0 or the EEPROM |
| The only gate | the byte 0xAF on job 0x1C subs 0x93-0x96 |
| Destructive | job 0x1C sub 0x96 with 0xAF writes 0xAA and 0x55 over the whole EEPROM in an endless loop: it wipes all coding and ident data |

## Frames and the reply builder

```
request:  3F LEN ED job data... XOR
reply:    ED LEN 3F status data... XOR
```

`reply_hdr` 0x0249F0 (92 callers) writes buf[0] = 0xED, buf[1] = LEN, buf[2] = 0x3F, buf[3] = status. The caller adds
data from buf[4] and sends with `ibus_send_frame` 0x01DB58, which pushes LEN + 1 bytes and appends the XOR, so a reply
carries LEN - 3 data bytes after the status.

| Status | Where | Meaning (guess, the usual BMW pattern) |
|---|---|---|
| 0xA0 | every successful job | OK |
| 0xA1 | 1C subs 0x90-0x96 | busy (flag `0xFD08.5` already set) or magic byte wrong |
| 0xB0 | jobs 0x06, 0x07, 0x0B, 0x1B, 0x1C on a bad parameter or unknown sub-job | parameter error / not supported |
| 0xFF | unknown job | unknown job |

## `diag_dispatch` (0x024B4A)

Called from `ibus_dispatch` for SRC 0x3F and from the start-up wait loop in `main`.

1. DST must be 0xED, else return silently.
2. Walk the job table at **flash 0x12C6C** (6-byte records `job, 0, off16, seg16`) until the job byte matches or a
   record with job 0xFD is reached.
3. On 0xFD: reply `ED 03 3F FF`. Otherwise call the handler through the trampoline.

In the bus C navigation mode every diagnostic frame is also copied to the bus C slave after the job ran.

| Job | Handler | Function |
|---|---|---|
| 0x00 | 0x024D10 | read identification |
| 0x01 | 0x024D34 | write identification |
| 0x04 | 0x024E60 | read counters, group 0x20-0x21 |
| 0x14 | 0x024F84 | read counters, group 0x10-0x1F |
| 0x05 | 0x024DFC | clear counters |
| 0x06 | 0x0250DE | read memory |
| 0x07 | 0x025340 | write memory, then read back |
| 0x0E | 0x02551A | read EEPROM ids 0x22-0x24 |
| 0x0F | 0x02558A | write EEPROM ids 0x22-0x24 |
| 0x0B | 0x025478 | read one counter |
| 0x11 | 0x025472 | enter the RAM flash loader |
| 0x1C | 0x0255D2 | control and service functions (45 sub-jobs, 2252 bytes) |
| 0x1B | 0x025EA4 | status and raw reads (1612 bytes) |
| 0x30 | 0x0264F0 | output test |

The bytes after the terminator (0x12CC6...) are the id lists used by jobs 0x05 and 0x14.

## Job 0x00: read identification

| | |
|---|---|
| Request | `3F 03 ED 00 D1` |
| Reply | `ED 0F 3F A0` + 12 bytes: EEPROM ids 0x54-0x5E (read through 0x024BB8), then the constant 0x11 |

Layout (wilhelm-docs `vid/06.md`, the same block answers the GT's service-mode request CMD 0x05):

| Byte | EEPROM id | Field | Bench module |
|---|---|---|---|
| 0-3 | 0x54-0x57 | part number (BCD) | 86 91 12 21 |
| 4 | 0x58 | hardware level | 05 |
| 5 | 0x59 | coding index | 02 |
| 6 | 0x5A | diagnosis index | 02 |
| 7 | 0x5B | bus index | 11 |
| 8-9 | 0x5C-0x5D | date of manufacture (week, year) | 43 01 |
| 10 | 0x5E | supplier | 09 |
| 11 | constant | software level | 11 |

NavCoder's built-in sample reply for a TV module is `ED 0F 3F A0 86 92 32 68 06 02 02 13 47 02 09 16` (another part
number, software 16). The OSD routine 0x03EF44 also shows these ids on screen.

## Job 0x01: write identification

`3F LEN ED 01 d0..d10`: writes req[4..14] to ids 0x54-0x5E with `cfg_write`. Reply `ED 03 3F A0`. LEN is not
checked: a short request writes stale ring-buffer bytes into the later ids. The ids are outside both checksummed
ranges, so no checksum breaks. No gate.

## Jobs 0x04 and 0x14: read counters

Same code with two id lists: job 0x04 uses ids 0x20, 0x21 (list at 0x12C6A), job 0x14 uses ids 0x10-0x15 and
0x19-0x1F (13 ids, list at 0x12CC6).

1. Read all ids in the list and count the non-zero ones (N).
2. `3F 04 ED job 00 XOR`: reply `ED 04 3F A0 N`.
3. `3F 04 ED job k XOR` with k > 0: reply `ED LEN 3F A0 N` followed by `(index+1, value)` pairs for every non-zero
   entry from list index k-1. LEN = 2 x pairs + 4, so k pages through the list.

Read-only (guess for the meaning: "read fault memory").

## Job 0x05: clear counters

`3F 03 ED 05 XOR`: writes 0 to the 15 ids of both lists, including the EEPROM error counters 0x1B-0x1E. Reply
`ED 03 3F A0`. The ids 0x19-0x21 lie inside the checksummed range 0x16-0x53 and the job does not update the checksum,
so the start-up check may copy the backup over them and undo the clear (read from the code, not tested).

## Job 0x06: read memory

```
3F 08 ED 06 mode a1 a2 a3 count XOR
ED (count+3) 3F A0 data... XOR
```

count = min(req[8], 0x14); count 0 replies `ED 03 3F B0`. Read-only.

| Mode | Address | Source |
|---|---|---|
| 0x02 | `((a1 << 16) ^ (a2 << 8) ^ a3) & 0x7FFFF`, a plain big-endian address (bench-confirmed) | any physical address 0-0x7FFFF: flash and RAM, 16 KB pages through `EXTP`. The flash is complete at the alias 0x040000-0x07FFFF |
| 0x03 | id = `(a2 << 8) + a3`, +1 per byte (a1 ignored) | EEPROM through `cfg_read`, 10-bit id 0-0x3FF |
| 0x04 | 16-bit offset in segment 0 | only 0x0000-0x007F |
| 0x05 | 16-bit offset in segment 0 | any offset: flash below 0xC000, RAM 0xC000-0xFFFF |
| 0x0B | 16-bit offset in segment 0 | only 0x0080-0x00FE |
| other | | `ED 03 3F B0` |

In modes 4 and 0x0B an out-of-range offset sets the error flag, but the loop still finishes and the reply keeps 0xA0
with a stale byte in that position (from the code, not tested).

Examples: `3F 08 ED 06 02 04 00 00 14 CE` reads 20 flash bytes at 0x040000; `3F 08 ED 06 03 00 00 00 14 CB` reads
EEPROM ids 0x000-0x013.

## Job 0x07: write memory, then read back

```
3F LEN ED 07 mode x a1 a2 count data... XOR
```

Address = `(a1 << 8) + a2` (req[6..7]); req[5] is not used.

| Mode | Write |
|---|---|
| 0x05 | plain byte writes in segment 0 at address + i: RAM 0xC000-0xFFFF, any variable, flag or the stack. Flash is not programmed by plain writes |
| 0x03 | EEPROM with `cfg_write(address + i, data)`; error if address + count - 1 > 0x1FF, so the backup half 0x200-0x3FF cannot be written |
| other | error |

At least one byte is written even when count = 0; at most 31. Without an error the job calls job 0x06 with the same
request, so the reply is the read-back (`A0` + data, or `B0` when count = 0); on an error `ED 03 3F B0`. Mode 3 does
not update the checksums. For ids 0, 1, 3, 6 and 0x111 `cfg_write` also updates the RAM shadow and the flags at once.

## Job 0x0B: read one counter

`3F 04 ED 0B sel XOR`: sel 2 = id 0x15, 3 = id 0x14, 4 = id 0x19, 1 = value 0, other `B0`. Reply `ED 04 3F A0 value`.

## Jobs 0x0E and 0x0F: three EEPROM bytes

Job 0x0E (`3F 03 ED 0E`) replies `ED 06 3F A0 v22 v23 v24` from ids 0x22-0x24. Job 0x0F (`3F 06 ED 0F b0 b1 b2`)
writes them (persistent; inside the checksummed range, checksum not updated). No other code uses these ids (guess: a
date or a service counter).

## Job 0x11: enter the RAM flash loader

`3F 03 ED 11 C0`. The code is `CALLS 0x00:0x0500 ; RETS`: it clears the interrupt enables (S0TIC, S0RIC, T6IC-T2IC),
copies flash 0x600-0x20FF to RAM 0xC500 and jumps to the loader at 0xC600. **No reply is sent.** From then on only
loader frames are accepted (`06` read, `07` write, `11` ping, `1C F0-F7`, see
[Firmware: the RAM flash loader](/sw11/firmware#the-ram-flash-loader)); leaving needs `1C F6` or a power cycle. The
job changes nothing in flash or the EEPROM; the application header is untouched, so after a reset the application
starts again unless the loader was used to erase or invalidate it.

## Job 0x1C: control and service functions

req[4] is the sub-job (a chain of compares at 0x0255E2-0x025708). Most reply `ED 03 3F A0` at the common exit; an
unknown sub-job replies `ED 03 3F B0`. req[5]... are the data bytes.

| Sub | Action (fact) | Meaning (guess) |
|---|---|---|
| 0x00 | **raw I2C bus A write**: req[5..LEN] = address byte + data, sent with up to 5 retries. Reply `ED 04 3F A0 status` (0 OK, 4 no ACK on the address, else the failing byte's status). Reaches the EEPROM (0xA0-0xA6), expanders (0x70-0x76), TDA8376 (0x8A), TEA6420 (0x98), tuner (0xC0 family) | factory / test tool |
| 0x01 | reply, then `SRST` | reset |
| 0x02 | req[5] != 0: 0x020B34, else 0x020CEA (UI routines) | unknown |
| 0x03 | `0xBD48` = req[7]; `screen_set_mode(req[5], req[6])` | set video mode / source |
| 0x04 | reply first, then by req[5]: 1 = audio state 2 (`0x844C` = 2, `0xFD00.3`); 2 = state 1, TV UI, clears `0xFD04.8`, `0xFD02.7`, `0xFD00.11`; 3 = state 1, TV UI, sets `0xFD04.8` (AV input); 4 = state 1, TV UI, clears `0xFD04.8`, sets `0xFD02.7` and `0xFD00.11` (mute). Then the audio refresh | select picture / audio mode |
| 0x05 | reply, then `JMPS 0x05C6` (re-enter the start-up code, no `SRST`) | restart application |
| 0x06 | **raw bus B write to the OSD chip**: message `[count, 0x44, req[5], ...]` | write MEGATEXT registers or memory |
| 0x07 | `screen_switch(0x28)` (the TV screen) | |
| 0x08 | req[5] = 0: 0x022638, else 0x0226FA | unknown |
| 0x0F | draws display list 0x0079F8 on page 7, then 0x028DC2 | unknown |
| 0x10 | req[5] != 0: leave the AV input if it is active (0x021F86), country / standard index `0x8442` = req[6], go to preset req[5] (0x01F82E). req[5] = 0: `0x84B5` = req[6], clear `0xFD04.8`, call the AV-input entry 0x021E4E | settings change |
| 0x11, 0x12 | write a 16-bit word `req[5] << 8 \| req[6]` to the tuner PLL (0x01F6C6 / 0x01F73C) | tuner test |
| 0x20 | 0x027EA4 (rewrite the MEGATEXT display registers) | |
| 0x21 | `0x84EE` = req[5]; 0x0279F0 | unknown |
| 0x22 | 0x0297B2 (MEGATEXT start-up sequence) | |
| 0x23, 0x24 | 0x02989C / 0x0299FA with `req[5] << 8 \| req[6]` (teletext page request / search) | |
| 0x26 | `0x843E` = req[5] (OSD colour scheme); save settings (**persistent**, recomputes the checksums), reload the scheme, rewrite the display registers | set colour scheme and store |
| 0x27 | 0x029554(req[5]) (per-video-state OSD registers) | |
| 0x30 | 0x02A764: recompute both checksums and rewrite the backup copy. **Persistent** | store settings checksum |
| 0x31 | 0x02A9E8: integrity check, restore from backup or defaults if needed. **Persistent when it repairs** | verify settings |
| 0x32 | write the defaults for every table id, recompute checksums, check, rewrite display registers. **Persistent** | restore factory defaults |
| 0x40 | RAM 0x847E, 0x847B, 0x8478, 0x8477 = req[5..8], then written to expanders 0x70, 0x72, 0x74, 0x76. Not persistent | set I/O expander outputs |
| 0x50 | TDA8376 register file rewrite (0x01E592(1)) | |
| 0x51 | `0x8456` (brightness), `0x8450` (contrast), `0x846A` (saturation), `0x8441` (hue) = req[5..8]; TDA8376 rewrite | picture adjustment |
| 0x52, 0x53, 0x54 | `0x8482` (TDA reg 3, horizontal shift) / `0x8449` (reg 8) / `0x847A` (reg 0x0F, peaking) = req[5]; TDA8376 rewrite | service adjustments |
| 0x55 | `0x847C` (TDA reg 1) top bits: req[5] 1 = 0x40, 2 = 0x80, 3 = 0xC0; TDA8376 rewrite | field-rate forcing |
| 0x60 | TEA6420 codes `0x843B` = req[5], `0x843F` = req[6]; written at once | raw audio routing |
| 0x70 | 0x026938(req[5]): P3.1 pulse mode on/off (`0xFD00.14`, T6CON) | timer / tone switch |
| 0x71 | 0x026962(`req[5] << 8 \| req[6]`): P3.1 pulse level | |
| 0x72 | 0x02697A(req[5]): expander 0x72 bits 5-7 | |
| 0x73 | 0x0269EE(req[5]) | unknown |
| 0x80 | clear RAM 0x844D-0x844F (shadows of ids 8, 9, 0x0A). RAM only | clear three counters |
| 0x81 | clear RAM 0x846B-0x846D (ids 0x0C-0x0E). RAM only | clear three counters |
| 0x90, 0x91, 0x92 | if `0xFD08.5` is set reply 0xA1; else set it, run test routine 0x02668C(0/1/2) (toggles expander bits, writes OSD text), reply, clear it | output test 0, 1, 2 |
| 0x93 | with req[5] = 0xAF: OSD chip memory / read test screen (0x03F638); else 0xA1 | OSD test |
| 0x94 | with 0xAF: reply, then an endless loop writing OSD register 0x53 / 0xFF with a delay; else 0xA1 | burn-in test |
| 0x95 | with 0xAF: reply, then spin forever without servicing the watchdog; recovery is a watchdog reset (if enabled, not verified) or a power cycle; else 0xA1 | forced watchdog reset |
| 0x96 | with 0xAF: draws a screen, then forever writes 0xAA, then 0x55 to **every EEPROM id 0-0x3FF** and reads back, counting mismatches; else 0xA1. **Wipes all coding and ident data** | EEPROM endurance test |
| 0xF0 | `ED 05 3F A0 hi lo`: 16-bit byte sum of the flash from 0x4000 upward (0x024A50(0)) | application checksum |
| 0xF1 | same over the boot sector from 0x0000 | boot sector checksum |
| 0xF6 | reply, then `SRST` | reset |

The subs F0 / F1 / F6 behave like the loader commands `1C F0 / F1 / F6`, which is probably why job number 0x1C was
reused (guess). Several subs reach the EEPROM only through the error-counter routine 0x0250AC (an incidental counter
increment, not a settings write).

## Job 0x1B: status and raw reads

req[4] is the sub-job. All subs are read-only on the EEPROM; unknown subs reply `ED 03 3F B0`.

| Sub | Reply data (after `A0`) |
|---|---|
| 0x00 | **raw I2C bus A read**, selected by LEN. LEN 5: send `req[5] \| 1`, read 1 byte. LEN 6: send req[5], req[6], repeated start, `req[5] \| 1`, read 1 byte. LEN 7: send req[5], req[6], stop, start, `req[5] \| 1`, read req[7] bytes. Other LEN: `B0` |
| 0x01 | `[0xFCA0]` bytes from RAM 0xFC91 (an internal-RAM buffer, use not read) |
| 0x02 | `[0xFC8F]` bytes from RAM 0xFC80 |
| 0x03 | OSD chip read: register req[6], req[5] bytes (`3F 06 ED 1B 03 01 24 E9` reads the MEGATEXT command status) |
| 0x04 | `11 65 00 04` + EEPROM id 0x61 (looks like a version record, guess) |
| 0x05 | one byte: bit 0 = P2.13, bit 1 = P2.9, bit 2 = P2.11 (the bus C input pins), after setting P2.10, P2.12, P2.13 high |
| 0x10 | one byte read from the tuner PLL (`0x8418 \| 1`) |
| 0x20 | `0x843E` (the colour scheme set by 1C sub 0x26) |
| 0x30 | EEPROM ids 0x118, 0x119 (the two checksums), 0x11A, 0x116, 0x117 |
| 0x40 | the four expander states after re-reading 0x70, 0x72, 0x74, 0x76 |
| 0x50 | one TDA8376 / tuner status byte (0x01E8E8) |
| 0x80 | RAM 0x844F, 0x844E, 0x844D (ids 0x0A, 9, 8) |
| 0x81 | RAM 0x846D, 0x846C, 0x846B (ids 0x0E, 0x0D, 0x0C) |
| 0x90 | 4 bytes derived from EEPROM ids 0xF3-0xFD (0x026A00), meaning unknown |
| 0x91 | 23 bytes from RAM 0xCA4A (offsets 0-0x0F, 0x20-0x26) |
| 0x92 | 9 bytes from RAM 0xCA4A + 0x10 (the ninth is stale) |
| 0x93 | 9 bytes from RAM 0xCA4A + 0x18 (same remark) |

## Job 0x30: output test

`3F 04 ED 30 mode XOR`, reply `ED 03 3F A0` (before the test for modes 0-3, after it for 4 and above). Not persistent.

1. In simple mode (`0xBD47.1` clear): screen code 3 and the canned frame `3B 05 68 4E 01 00` (flash 0x12CD3): the
   module asks the radio for the TV sound in the GT's name. With bit 0 set instead: `screen_set_mode(2, 0)`.
2. Saves 0x847B, 0x843B, 0x843F; sets expander 0x72 = 0x0C and both TEA6420 outputs to input 5; updates the
   expanders and the P3.1 pulse.
3. Mode below 8 runs 0x02668C(n): modes 0 and 4 run n = 0, 1, 2; modes 1 and 5 run 0; 2 and 6 run 1; 3 and 7 run 2.
4. Restores the saved state and sends the reply if not yet sent.

## EEPROM accessors

One I2C EEPROM on bus A, 1 KB, addressed by a 10-bit id: control byte = `0xA0 | ((id >> 8) & 3) << 1`, word address =
id low byte (four 256-byte blocks of a 24C08-type part, guess for the chip). Ids 0x000-0x1FF are the working half,
0x200-0x3FF hold the backup of the protected ranges.

- **`cfg_read` 0x02A60E** (67 callers): reads the byte twice (each with ACK polling up to 0x1FFF tries) and compares,
  up to 6 times. On a persistent mismatch it increments counter id 0x1B and falls back to the default table at
  0x1312E; because the first record of that table has id 0, the walk stops at once and the fallback returns 0 for
  every id (a quirk read from the code, not confirmed on hardware).
- **`cfg_write` 0x02A44C** (38 callers): first updates RAM shadows and flag bits for ids 0x000, 0x001, 0x003, 0x006 and
  0x111; reads the current value and skips the write if equal; otherwise writes, reads back and compares, up to 6
  times; on failure increments counter id 0x1C. It does **not** update the checksums.
- Counter helpers: 0x024A1E(id) +1 capped at 0x1F (ids 0x11, 0x12, 0x1B, 0x1C), 0x0250AC(id) capped at 0x3F (0x1A,
  0x21, 0xFE).

### Checksums and backup

Two protected ranges (records at flash 0x1311C): ids 0x000-0x003 with the checksum at id 0x118, and ids 0x016-0x053
with the checksum at 0x119 (16-bit sum, low byte compared). 0x02A764 recomputes both and copies the ranges and the
checksums to id + 0x200. The start-up check 0x02A82C compares each range with its checksum; on a mismatch it
increments counter 0x1D, then copies the backup over it if the backup's sum is good, otherwise restores the defaults
(`0x02A684(1)`) and increments 0x1E.

### Start-up load (0x02A9E8)

1. Id 0x00F non-zero ("defaults pending"): restore defaults and write 0 back. Zero: run the integrity check.
2. Walk the settings table: for each record read the id; if the read is OK and `min <= value <= max` store it in the
   RAM shadow, else use the default.
3. The flag bits are derived from the shadows.

### The settings table (flash 0x1312E)

12-byte records, ending with the terminator id 0x11B at 0x133F2:

```
+0 id (16 bit)   +2 default   +3 minimum   +4 maximum   +5 always 1
+6 class         +7 0         +8 far pointer to the RAM shadow (offset, page 3)
```

Class 1 = ordinary setting (53 records), 3 = kept by "restore defaults, mode 1" (ids 0x08-0x0A, 0x0C-0x0E), 4 = ids
0x05 and 0x18 (not followed). Defaults of the coding bytes: id 0x000 = 0x9C, id 0x001 = 0x80, id 0x003 (`0xBD47`) =
0x00, id 0x006 = 0x05, id 0x052 (camera coding `0x845E`) = 3.

### Saving

`save_settings` 0x02ABAE (12 call sites, 6 of them followed by `SRST`) packs the live flags back into the shadow bytes
0x843D, 0x8474, 0x8475, 0x8476, writes every table record with `cfg_write` (out-of-range RAM values are stored as the
default) and calls 0x02A764. It runs at ignition off and before every reset that follows a mode change. A job 0x07
mode 3 write inside a protected range therefore only survives if a save follows before the next start-up (ignition
off, or job 0x1C sub 0x30 / 0x32); otherwise the start-up check copies the backup back (from the code, not tested).

## EEPROM map

| Ids | Meaning | Confidence |
|---|---|---|
| 0x000, 0x001 | coding bytes, decoded into flags (below) | high for the structure |
| 0x002, 0x004, 0x005, 0x007 | settings, shadows 0x8464, 0x8473, 0x8463, 0x8416 (id 7: source settle delay and flag), defaults 0x0C, 0, 1, 1 | medium |
| 0x003 | I-Bus mode byte `0xBD47` | high |
| 0x006 | shadow 0x843D: bits 0-1 aspect `0x84A3`, bits 2-3 AV aspect `0x8490`, bit 7 16:9 monitor `0xFD08.4` | high |
| 0x008-0x00A, 0x00C-0x00E | RAM shadows 0x844D-0x844F and 0x846B-0x846D, kept by restore-defaults mode 1 (guess: operating-hours style counters) | medium |
| 0x00F | defaults pending | high |
| 0x010-0x015, 0x019-0x021 | event and error counters (jobs 0x04, 0x14, 0x0B, 0x05). 0x11, 0x12: bus C transmit / receive errors; 0x1A: OSD busy timeouts; 0x1B: EEPROM read failures; 0x1C: write-verify failures; 0x1D: main block checksum mismatch; 0x1E: both blocks bad, defaults restored; 0x21: incremented by `main` | high for list membership |
| 0x016-0x018, 0x025-0x02D, 0x04B-0x053 | user settings with defaults and limits (RAM shadows 0x8441-0x8482, 0x84xx-0x8528); 0x052 = camera coding `0x845E` | medium |
| 0x022-0x024 | read by job 0x0E, written by job 0x0F, nothing else | high for the use |
| 0x02D-0x03D | settings with shadows 0x8528, 0x851C (menu language), 0x851D, 0x8520, 0x8BC7, 0x8540, 0x862D, 0x8BBD, 0x8C81-0x8C89 | medium |
| 0x03E-0x04A | used by the tuner routine at 0x032366 (guess) | low |
| 0x054-0x05E | identification block | high |
| 0x061 | returned by job 0x1B sub 0x04; read by 0x022DBC (version or variant, guess) | medium |
| 0x066-0x069 | settings, shadows 0x8404-0x8407, default 1 | low |
| 0x07B-0x0F2 | four sets of 30 bytes: the four OSD colour schemes (MEGATEXT CLUT 2-7 words, see [OSD colours](/sw11/osd#colour-look-up-tables-and-the-four-colour-schemes)) | high for the structure |
| 0x0F3-0x0FD | 11 bytes read by 0x026A00 (job 0x1B sub 0x90) | low |
| 0x0FE | start-up marker / boot counter (guess) | medium |
| 0x111 | shadow 0x8475: Dolby bits 0-1, tape playing bit 2, radio on bit 3 | high |
| 0x113-0x115, 0x116, 0x117, 0x11A | saved by `save_settings` / returned by job 0x1B sub 0x30 | low |
| 0x118, 0x119 | checksums of 0x000-0x003 and 0x016-0x053 | high |
| odd ids 0x11B-0x155 | 30 station presets, one channel number each (`0x119 + 2n`, n = 1..30) | high (code), the "presets" name is a guess |
| +0x200 | backup of 0x000-0x003, 0x016-0x053 and the two checksums | high |

### Coding bytes

| id | bit 0 | bit 1 | bit 2 | bit 3 | bit 4 | bit 5 | bit 6 | bit 7 |
|---|---|---|---|---|---|---|---|---|
| 0x000 (shadow 0x8476) | `0xFD06.0` | `0xFD06.1` | `0xFD00.9` | `0xFD00.7` | `0xFD00.4` | `0xFD02.0` | `0xFD02.4` | `0xFD04.5` |
| 0x001 (shadow 0x8474) | `0xFD06.4` | `0xFD04.8` | `0xFD02.1` | `0xFD02.14` | `0xFD02.12` | `0xFD02.9` | `0xFD00.12` | `0xFD0C.14` |

Bits with a known meaning:

| Bit | Meaning |
|---|---|
| id 0 bit 5, `0xFD02.0` | picture allowed while moving (CMD 0x18 skips the "moving" flag) |
| id 0 bit 7, `0xFD04.5` | clock shown in the TV picture (BMBT "Clock" key) |
| id 1 bit 1, `0xFD04.8` | user AV input selected |
| id 1 bit 3, `0xFD02.14` | camera standard: PAL when set, NTSC when clear (inferred from the TDA8376 values, not proven) |
| id 1 bit 4, `0xFD02.12` | use the IKE sensor frame (handbrake, gear, engine) for the picture lock |

NavCoder's "TV Coding" form offers six options: enable TV when moving, enable teletext when moving, disable TV with
handbrake, show TV clock, USA version, backup camera PAL/NTSC. It edits a two-byte value, tests the masks 0x01, 0x02,
0x08, 0x10, 0x20, 0x80, and its sample reply `ED 05 3F A0 1C 80` differs from this firmware's defaults (0x9C, 0x80)
only in bit 7 of the first byte, so the two bytes are ids 0x000 and 0x001 (guess, strong). Mask 0x80 = clock and
0x20 = "enable when moving" agree with the firmware bits above; which of 0x01, 0x02, 0x08, 0x10 is teletext,
handbrake, USA and camera standard was not recovered.

### Ids the code never references

Ids with no reference in the code (no table record, no constant id in any accessor call, not in a documented range):

| Ids | Bytes | Note |
|---|---|---|
| 0x05F-0x060, 0x062-0x065, 0x06A-0x07A | 23 | between the ident and the colour schemes |
| 0x0FF-0x110, 0x112 | 19 | around the 0x111 settings byte |
| even ids 0x11C-0x154, and 0x156-0x1FF | | above every named id; writable with job 0x07 mode 3. The odd ids up to 0x155 are the presets |
| 0x204-0x215, 0x254-0x317, 0x31A-0x3FF | 444 | backup half outside the mirrored ids; not writable with job 0x07 |

42 accessor calls use a computed id; those that were followed stay inside the documented ranges, but not all were
followed. **Read the whole EEPROM from the module first** (job 0x06 mode 3, ids 0x000-0x3FF) and check that a range
is still blank before using it.

Job 0x1C sub 0x96 with 0xAF overwrites every id, these included.

## Bench experiments without flashing

The stock jobs already reach every chip, so registers and commands can be tried from a tester:

| Need | Stock job |
|---|---|
| Write any MEGATEXT register, run any MEGATEXT command, write display memory | job 0x1C sub 0x06 |
| Read MEGATEXT registers (status, error code, return values) | job 0x1B sub 0x03 |
| Read and write RAM 0xC000-0xFFFF and flags | job 0x06 mode 5 / job 0x07 mode 5 (up to 31 bytes per write) |
| Read flash and EEPROM, write EEPROM | job 0x06 modes 2, 3 / job 0x07 mode 3 |
| Raw I2C bus A (TDA8376, TEA6420, expanders, PLL, EEPROM) | job 0x1C sub 0x00, job 0x1B sub 0x00 |

What is missing is a host tool that builds the sequences (parameters, command, poll, read back).
