# Diagnostic jobs of the TV module (SRC 0x3F, DST 0xED)

Source: `full.asm`, `handlers.md`, flash dump `dump-1.bin` (tables only). Everything marked (guess) is an inference, not read from code. Addresses are 24-bit logical. "req[i]" means `rx_peek(i)` (0x02B864): req[0] = source, req[1] = LEN, req[2] = destination, req[3] = job, req[4...] = data. "buf[i]" is byte i of the reply buffer at RAM 0xC762 (operand 0x0762 with DPP/EXTP page 3).

## 0. Summary of what matters most

| Topic | Fact |
|---|---|
| Authentication | None. The dispatcher only checks DST = 0xED. No session, no coding mode, no length check on any request. |
| Enter the flash loader | Job 0x11 (no reply is sent first). Not gated. |
| Reset | Job 0x1C sub 0x01 and sub 0xF6 reply, then execute `SRST`. Sub 0x05 jumps to the start-up code at 0x05C6 without `SRST`. |
| Persistent writes (EEPROM) | Jobs 0x01, 0x05, 0x07 (mode 3), 0x0F, and 1C sub 0x30/0x31/0x32/0x96, plus indirect writes by other 1C sub-jobs through the "save settings" routine. |
| Raw bus access | Job 0x1C sub 0x00 (raw I2C bus A write, any device address, including the EEPROM) and sub 0x06 (raw write to the OSD chip 0x44 on bus B). |
| Memory read/write | Job 0x06 reads any linear address 0..0x7FFFF (flash and RAM). Job 0x07 writes RAM/low memory (segment 0, 16-bit offset) or EEPROM. |
| Destructive "burn-in" | Job 0x1C sub 0x96 with req[5] = 0xAF writes 0xAA and 0x55 over the whole EEPROM (ids 0..0x3FF) in an endless loop. |

## 1. Frame format, reply builder, sending

Request: `3F LEN ED job data... XOR`. Reply: `ED LEN 3F status data... XOR`.

`0x0249F0` (`reply_hdr`, 92 callers). Arguments: R8 = LEN, R9 = status byte. It writes buf[0] = 0xED, buf[1] = R8, buf[2] = 0x3F, buf[3] = R9. It does nothing else. The caller adds data at buf[4...] (RAM 0xC766...) and sends.

`0x01DB58` (`ibus_send_frame`, R8:R9 = buffer pointer, 0x0762 / seg 3). It pushes buf[0..buf[1]] (LEN+1 bytes) through `ibus_tx_push`, then `ibus_tx_send` (0x01FD3E) appends the XOR. So the number of data bytes sent is LEN - 3.

Status codes seen (meaning is a guess, the codes follow the usual BMW pattern):

| Status | Where | Likely meaning |
|---|---|---|
| 0xA0 | all successful jobs | OK |
| 0xA1 | 1C sub 0x90-0x96 | busy (flag 0xFD08.5 already set) or magic byte wrong (guess) |
| 0xB0 | jobs 0x06, 0x07, 0x0B, 0x1B, 0x1C on bad parameter or unknown sub-job | parameter error / not supported (guess) |
| 0xFF | `diag_dispatch` for an unknown job | unknown job (guess) |

## 2. `diag_dispatch` 0x024B4A

Called from `ibus_dispatch` (0x01D9CC) when req[0] = 0x3F, and from the start-up wait loop in main (0x023976). The caller drops the frame afterwards.

1. `rx_peek(2)` must be 0xED. If not, return silently, no reply.
2. Walk the table at flash 0x12C6C. Records are 6 bytes: `job, 0, off16, seg16`. The loop compares `rx_peek(3)` with the record job byte and stops on a match or on a record whose job byte is 0xFD.
3. If the record found has job byte 0xFD (unknown job, or a request with job = 0xFD): `reply_hdr(LEN=3, status=0xFF)`, then `ibus_send_frame`. Reply: `ED 03 3F FF`.
4. Otherwise it calls the handler through the trampoline 0x30E0 (far pointer from the record).

Table contents (read from the dump): jobs 0x00, 0x01, 0x04, 0x14, 0x05, 0x06, 0x07, 0x0E, 0x0F, 0x0B, 0x11, 0x1C, 0x1B, 0x30, terminator 0xFD. Handler addresses match the task list. The bytes after the terminator (0x12CC6...) are not job records: they are id lists used by jobs 0x05 and 0x14 (section 17).

## 3. Job 0x00, 0x024D10: read identification

| | |
|---|---|
| Request | `3F 03 ED 00 XOR` (no data used) |
| Reply | `ED 0F 3F A0` + 12 data bytes |
| Data | 11 bytes read from config ids 0x54..0x5E through `0x024BB8`, then the constant 0x11 |
| State read | EEPROM ids 0x54-0x5E |
| State changed | none |

`0x024BB8` (R8:R9 = destination pointer, here buf+4). It reads ids 0x54..0x5E one by one with `0x02A60E` into dest[0..10], then writes dest[11] = 0x11 and dest[12..15] = 0. LEN = 0x0F only sends dest[0..11], so the four zero bytes are not sent by job 0x00.

The same routine is used by the I-Bus command 0x05 handler (0x026D1E): if req[4] = 0 it answers with LEN 0x13 and status byte 6 (it uses buf[3] = 6), destination = sender, so all 16 bytes go out. That is not a diagnostic job; it is mentioned for completeness.

Meaning: BMW identification reply. Layout from wilhelm-docs `vid/06.md` (the same block answers the GT's service-mode request, CMD 0x05): bytes 0-3 part number (BCD), 4 hardware level, 5 coding index, 6 diagnosis index, 7 bus index, 8-9 date of manufacture (week, year), 10 supplier, 11 software level. So ids 0x54-0x57 = part number, 0x58 = hardware, 0x59 = coding index, 0x5A = diagnosis index, 0x5B = bus index, 0x5C-0x5D = date, 0x5E = supplier, and the constant 0x11 is the software level of this firmware. NavCoder's built-in sample reply for a TV module is `ED 0F 3F A0 86 92 32 68 06 02 02 13 47 02 09 16` (part number 8 692 326 8, hardware 06, coding 02, diagnosis 02, bus 13, week 47 of 2002, supplier 09, software 16). **The bench module's own reply (2026-12-08): `ED 0F 3F A0 86 91 12 21 05 02 02 11 43 01 09 11`**: part number 8 691 122 1, hardware 05, coding index 02, diagnosis index 02, bus index 11, week 43 of 2001, supplier 09, software 11 (the constant in the code). The routine 0x03EF44 (an OSD text routine) reads ids 0x54-0x57 individually and 0x58... in a loop to display them, which supports "ident data".

## 4. Job 0x01, 0x024D34: write identification (persistent)

| | |
|---|---|
| Request | `3F LEN ED 01 d0..d10` (11 data bytes at req[4..14]; LEN is not checked) |
| Action | For i = 0..10: `cfg_write(0x54 + i, req[4 + i])` (`0x02A44C`) |
| Reply | `ED 03 3F A0` |
| State changed | EEPROM ids 0x54..0x5E (persistent). The checksum routine is not called. Ids 0x54-0x5E are outside the two checksummed ranges (section 16), so there is no checksum to break. |

Reads of the request beyond the real frame return stale ring-buffer bytes, so a short request writes garbage into the later ids. No gate of any kind. This is the write counterpart of job 0x00 (guess: "write identification / programming data").

## 5. Job 0x04, 0x024E60 and job 0x14, 0x024F84: read counters (same code, two id lists)

| | Job 0x04 | Job 0x14 |
|---|---|---|
| Id list | 2 entries from flash 0x12C6A: ids 0x20, 0x21 | 13 entries from flash 0x12CC6: ids 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x19, 0x1A, 0x1B, 0x1C, 0x1D, 0x1E, 0x1F |
| Request | `3F 04+ ED job n` | same |

Behaviour (identical in both):

1. Read all ids in the list with `cfg_read`. Count how many are non-zero (= N).
2. If req[4] = 0: reply `ED 04 3F A0 N`.
3. If req[4] = k > 0: reply `ED LEN 3F A0 N` followed by pairs `(index+1, value)` for every non-zero entry starting at list index k-1. LEN = 2 x pairs + 4. So req[4] is a 1-based start index to page through the entries.

State read: EEPROM only. State changed: none.

Meaning (guess): "read fault memory". The ids are event/error counters (section 16). Job 0x04 returns the group 0x20/0x21, job 0x14 the group 0x10-0x1F.

## 6. Job 0x05, 0x024DFC: clear counters (persistent)

| | |
|---|---|
| Request | `3F 03 ED 05 XOR` (no data) |
| Action | `cfg_write(id, 0)` for the 2 ids of the job 0x04 list (0x20, 0x21), then for the 13 ids of the job 0x14 list (0x10-0x15, 0x19-0x1F) |
| Reply | `ED 03 3F A0` |
| State changed | EEPROM: 15 bytes set to 0. Includes the EEPROM error counters 0x1B, 0x1C, 0x1D, 0x1E. |

Meaning (guess): "clear fault memory". Note: ids 0x19-0x21 lie inside the checksummed range 0x16-0x53 and this job does not call the checksum routine 0x02A764. At the next start-up `0x02A9E8` compares the checksums. If the main block no longer matches and the backup copy at +0x200 does, `0x02A82C` copies the backup over it. So the clear may be undone at the next power-up (guess, derived from reading 0x02A82C, not tested).

## 7. Job 0x06, 0x0250DE: read memory

| | |
|---|---|
| Request | `3F LEN ED 06 mode a1 a2 a3 count` : req[4] = mode, req[5..7] = address bytes, req[8] = count |
| Count | min(req[8], 0x14). If 0: reply `ED 03 3F B0`. |
| Reply | `ED (count+3) 3F A0` + count data bytes |
| State changed | none (read only) |

Modes:

| req[4] | Address | Source |
|---|---|---|
| 0x02 | 19-bit linear: `((req[5] << 16) ^ (req[6] << 8) ^ req[7]) & 0x7FFFF`, i.e. a plain big-endian 24-bit address, plus the byte index. **Corrected 2026-12-08 and confirmed on the bench module** (the earlier `<< 15` / `<< 7` was an off-by-one: the loops at 0x025136 and 0x025154 start at 15 and 7, but `CMPD1` compares before it decrements, so they shift 16 and 8 times; a request built with 15 / 7 for 0x8C returned the bytes at 0x10C) | any physical address 0..0x7FFFF (flash and RAM, 16 KB pages through `EXTP`). Same address format as the RAM loader read command (DISASSEMBLY.md section 5). |
| 0x03 | 16-bit id = `(req[6] << 8) + req[7]`, id + 1 per byte (req[5] ignored) | EEPROM through `cfg_read` (bits 8-9 select the 256-byte block, only 10 bits are used) |
| 0x04 | 16-bit offset = `(req[6] << 8) + req[7]` in segment 0 | only offsets 0x0000-0x007F; past that the error flag is set |
| 0x05 | same 16-bit offset in segment 0 | any offset 0x0000-0xFFFF (flash below 0xC000, RAM 0xC000-0xFFFF) |
| 0x0B | same | only offsets 0x0080-0x00FE |
| other | | status 0xB0, `ED 03 3F B0` |

Error handling in modes 4 and 0x0B is weak: when an offset is out of range the error flag is set, but the loop still finishes and the reply keeps status 0xA0 with a stale byte in that position (read from the code, not tested).

Meaning (guess): BMW "read memory" (EEPROM and flash). It is an arbitrary read of the whole flash, so the firmware can be read over the diagnostic line 0x14 bytes at a time with mode 2.

## 8. Job 0x07, 0x025340: write memory, then read back

| | |
|---|---|
| Request | `3F LEN ED 07 mode x a1 a2 count data...` : req[4] = mode, req[6..7] = 16-bit address (`(req[6] << 8) + req[7]`), req[8] = count, data at req[9 + i] |
| Modes | 0x05: write to segment 0, offset address + i (plain byte write, `EXTS`). 0x03: EEPROM write with `cfg_write(address + i, data)`. Anything else: error flag. |
| Limits | At least 1 byte is written even when count = 0. At most 31 bytes (loop stops after R13 > 0x1E). EEPROM mode: error if address + count - 1 > 0x1FF, so the backup half (0x200-0x3FF) cannot be written here. |
| Reply | If no error: it calls job 0x06 (0x0250DE) with the same request, so the reply is the read-back of the same mode, address and count (`A0` + data; with count = 0 that read replies `B0`). On error: `ED 03 3F B0`. |
| State changed | Mode 3: EEPROM (persistent), no checksum update. Mode 5: RAM (0xC000-0xFFFF in segment 0) or any other writable address in the low 64 KB. Flash is not programmed by plain writes. |

Mode 5 can change any RAM variable, any flag and the stack. It also reaches I/O mapped in that range (guess). With mode 3, `cfg_write` special-cases ids 0, 1, 3, 6 and 0x111 and copies them into RAM flags (section 16), so writing those ids changes the running state at once.

Meaning (guess): BMW "write memory / write coding data". Mode 3 is a general EEPROM writer for ids 0..0x1FF.

## 9. Job 0x0B, 0x025478: read one counter

| | |
|---|---|
| Request | `3F 04 ED 0B sel` |
| Action | sel = 2: read id 0x15. sel = 3: id 0x14. sel = 4: id 0x19. sel = 1: value 0 (no read). Other: `ED 03 3F B0`. |
| Reply | `ED 04 3F A0 value` |
| State changed | none |

Meaning (guess): read of one fault/event counter (the ids are in the job 0x14 list).

## 10. Job 0x0E, 0x02551A and job 0x0F, 0x02558A: read / write three bytes

| | Job 0x0E | Job 0x0F |
|---|---|---|
| Request | `3F 03 ED 0E` | `3F 06 ED 0F b0 b1 b2` |
| Action | reads ids 0x22, 0x23, 0x24 | writes req[4], req[5], req[6] to ids 0x22, 0x23, 0x24 |
| Reply | `ED 06 3F A0 v22 v23 v24` | `ED 03 3F A0` |
| State changed | none | EEPROM ids 0x22-0x24 (persistent; inside the checksummed range 0x16-0x53, checksum not updated) |

No other code uses these ids (only these two jobs reference them), so the meaning cannot be derived. Guess: a 3-byte value such as a date (programming or production date) or a service counter. Not in the default table.

## 11. Job 0x11, 0x025472: enter the RAM flash loader

Code: `CALLS 0x00:0x0500 ; RETS`. No reply is sent.

`0x0500` (`copy_loader_to_ram`): clears the enable bits of the interrupt control registers (S0TIC, S0RIC, T6IC-T2IC), copies flash 0x600-0x20FF to RAM 0xC500-0xDFFF, then `CALLS 0x0366`. `0x0366` sets DPP0-3 and R0 and jumps to the loader entry 0xC600 (DISASSEMBLY.md section 5). The loader never returns and is the programmer for I-Bus commands `06` read, `07` write, `11` ping, `1C F0..F7`. From then on only loader frames are accepted; leaving requires `1C F6` (reset) or a power cycle.

| | |
|---|---|
| Request | `3F 03 ED 11 XOR` (data not used) |
| Reply | none |
| State changed | no EEPROM or flash change by the job itself. The application header at flash 0x36000 is not touched, so after a reset the application starts again, unless the loader was used to erase or invalidate it. |
| Not verified | whether the loader reconfigures `S0BG`. Through this path the baud rate stays as the application left it. |

Meaning: the BMW "start flash programming / enter boot loader" request (guess for the naming; the behaviour is read from code).

## 12. Job 0x1C, 0x0255D2: control / actuator / service functions (large)

Structure: req[4] is the sub-job, chosen by a chain of `SUBB/ADDB` compares (0x0255E2-0x025708). 45 sub-jobs. Most reply `ED 03 3F A0` (built early with `reply_hdr(3, 0xA0)`, sent at the common exit 0x025E8E). An unknown sub-job replies `ED 03 3F B0`. The common exit sends the frame at 0x0762 with `ibus_send_frame`.

Sub-job table (req[5], req[6], req[7], req[8] are the data bytes). "Persistent" marks writes that reach the EEPROM through the config accessors.

| Sub | Action (fact) | Meaning (guess) |
|---|---|---|
| 0x00 | Raw **I2C bus A write**: bytes req[5..LEN] are copied to a stack buffer and sent with `0x01E13C` (start, byte 1 = device address, further bytes = data, up to 5 retries). Reply `ED 04 3F A0 status`; status 0 = OK, 4 = no ack on the address byte, other values = the failed byte's ack status. Can address any bus A device: EEPROM (0xA0-0xA6), PCF8574A expanders (0x70-0x76), TDA8376 (0x8A), TEA6420 (0x98), tuner (0xC0 family). | raw I2C write (guess: factory/test tool) |
| 0x01 | Reply `A0`, send it, then `SRST` (software reset). | reset ECU |
| 0x02 | If req[5] != 0 call `0x020B34`, else `0x020CEA`. Both are display/UI routines of unknown role. | unknown |
| 0x03 | RAM 0xBD48 = req[7]; call `0x023C5E(req[5], req[6])`. The same routine is called by job 0x30 with (2,0) and (1,0). | set video mode / source (guess) |
| 0x04 | Reply first. req[5] = 1: RAM 0x844C = 2, set 0xFD00.3. req[5] = 2: 0x844C = 1, 0xBD44 = 2, clear 0xFD04.8, 0xFD02.7, 0xFD00.11. req[5] = 3: 0x844C = 1, 0xBD44 = 2, set 0xFD04.8. req[5] = 4: 0x844C = 1, 0xBD44 = 2, clear 0xFD04.8, set 0xFD02.7 and 0xFD00.11. Then `0x01EB6E`. | select a display or picture mode (guess) |
| 0x05 | Reply, send it, then `CALLS 0x00:0x0362`, which is `JMPS 0x05C6`: jumps back into the start-up code that calls the application entry. No `SRST`, so peripherals and RAM are not reset. | restart application (guess) |
| 0x06 | Raw **bus B write to OSD chip 0x44**: copies req[5..LEN] into a message `[count, 0x44, req[5], ...]` and sends it with `0x01E42A` (`i2cB_send_msg`). | write OSD register (guess) |
| 0x07 | `0x02BB1A(0x28)` (37 callers, purpose unknown). | unknown |
| 0x08 | req[5] = 0: `0x022638`; else `0x0226FA`. | unknown |
| 0x0F | `0x02857C(7, 0x79F8)` then `0x028DC2`. | unknown |
| 0x10 | req[5] != 0: if 0xFD04.8 set call `0x021F86`; RAM 0x8442 = req[6]; `0x01F82E(req[5])`. req[5] = 0: RAM 0x84B5 = req[6], clear 0xFD04.8, call `0x021E4E`. `0x01F82E` reaches the EEPROM read accessor. | unknown (settings change) |
| 0x11, 0x12 | `0x01F6C6` / `0x01F73C` with the 16-bit value `req[5] << 8 | req[6]`. | unknown |
| 0x20 | `0x027EA4`. | unknown |
| 0x21 | RAM 0x84EE = req[5]; `0x0279F0`. | unknown |
| 0x22 | `0x0297B2`. | unknown |
| 0x23, 0x24 | `0x02989C` / `0x0299FA` with `req[5] << 8 | req[6]`. | unknown |
| 0x26 | RAM 0x843E = req[5]; `0x02ABAE` (save settings, **persistent**: writes all table ids and recomputes the checksums), `0x02ADDA`, `0x027EA4`. | set parameter and store (guess) |
| 0x27 | `0x029554(req[5])`. | unknown |
| 0x30 | `0x02A764`: recompute the two checksums and rewrite the backup copy. **Persistent.** | store settings checksum |
| 0x31 | `0x02A9E8`: integrity check, restore from backup or defaults if needed. **Persistent when it repairs.** | verify settings |
| 0x32 | `0x02A684(0)` (write the defaults for every table id), `0x02A764`, `0x02A9E8`, `0x027EA4`. **Persistent.** | restore factory defaults (guess) |
| 0x40 | RAM 0x847E, 0x847B, 0x8478, 0x8477 = req[5..8]; then writes the four bytes to the I2C expanders at 0x70, 0x72, 0x74, 0x76 (`0x020000`, `0x02002A`, `0x02006A`, `0x02008E`). Not persistent. | set I/O expander outputs (guess: switch signal routing) |
| 0x50 | `0x01E592(1)`. | unknown |
| 0x51 | RAM 0x8456 = req[5], 0x8450 = req[6], 0x846A = req[7], 0x8441 = req[8]; `0x01E592(1)`. | unknown |
| 0x52, 0x53, 0x54 | RAM 0x8482 / 0x8449 / 0x847A = req[5]; `0x01E592(1)`. | unknown |
| 0x55 | RAM 0x847C: keep bits 0-5, then OR 0x80 if req[5] = 2, 0xC0 if req[5] = 3, 0x40 if req[5] = 1, nothing for other values; `0x01E592(1)`. | unknown |
| 0x60 | RAM 0x843B = req[5], 0x843F = req[6]; `0x01EC6C`. | unknown |
| 0x70 | `0x026938(req[5])`: sets or clears 0xFD00.14 and reprograms T6CON. | timer or tone switch (guess) |
| 0x71 | `0x026962(req[5] << 8 | req[6])`. | unknown |
| 0x72 | `0x02697A(req[5])`. | unknown |
| 0x73 | `0x0269EE(req[5])`. | unknown |
| 0x80 | clears RAM 0x844D, 0x844E, 0x844F (shadows of config ids 8, 9, 0x0A). RAM only. | clear three counters (guess) |
| 0x81 | clears RAM 0x846B, 0x846C, 0x846D (ids 0x0C, 0x0D, 0x0E). RAM only. | clear three counters (guess) |
| 0x90, 0x91, 0x92 | If 0xFD08.5 is set: reply status 0xA1. Else set 0xFD08.5, call `0x02668C(0/1/2)`, reply `A0`, clear 0xFD08.5. `0x02668C` toggles the expander bits 0x847B / 0x847E and writes OSD text. | run test routine 0, 1 or 2 (guess) |
| 0x93 | If req[5] = 0xAF: `0x03F638` (OSD-chip memory/read test screen, uses bus B messages to 0x44/0x30; it was not traced to the end). Else reply 0xA1. | OSD test (guess) |
| 0x94 | If req[5] = 0xAF: send `ED 03 3F A0`, then `0x0279B6`, which never returns (endless loop that writes register 0x53 / 0xFF of the OSD chip with a delay). Else reply 0xA1. | burn-in test (guess) |
| 0x95 | If req[5] = 0xAF: send `ED 03 3F A0` and then spin forever (`JMPR` to itself, no `SRVWDT`). Recovery is a watchdog reset if the watchdog is enabled (not verified) or a power cycle. Else reply 0xA1. | forced watchdog reset (guess) |
| 0x96 | If req[5] = 0xAF: `0x03FC5A`, which never returns. It draws a screen, then forever runs `0x03F982` with 0xAA, then 0x55 and an address counter. `0x03F982` writes the value to **every EEPROM id 0..0x3FF** (`cfg_write`) and then reads all back, counting mismatches. **Wipes all coding and ident data.** Else reply 0xA1. | EEPROM endurance test (guess) |
| 0xF0 | `reply_hdr(5, 0xA0)`, `0x024A50(0)`: 16-bit sum over flash from 0x4000 upward; reply data = 2 bytes (high, low). | application checksum |
| 0xF1 | same with `0x024A50(1)`: sum over the boot sector from 0x0000. | boot sector checksum |
| 0xF6 | Reply, send it, then `SRST`. | reset ECU |

Notes:

- The sub-jobs 0xF0/0xF1/0xF6 behave like the loader commands `1C F0/F1/F6` (DISASSEMBLY.md section 5). That is why the job number 0x1C was likely reused (guess).
- Sub 0x00 and sub 0x06 are the dangerous raw write paths. Sub 0x00 can change EEPROM bytes without `cfg_write`, so without the verify, the RAM shadow update or the checksum.
- Sub-jobs 0x93-0x96 need req[5] = 0xAF. This is the only gating in the whole job set.
- Sub-jobs 0x20-0x27, 0x50-0x60 and 0x70-0x73 call routines I did not read. They are listed from the call and the RAM they touch. Several reach the EEPROM only through the error-counter routine `0x0250AC` (via `0x02779E`). That is an incidental counter increment, not a settings write.

## 13. Job 0x1B, 0x025EA4: status / raw read (large)

req[4] is the sub-job. Reply header status 0xA0 unless noted. An unknown sub-job replies `ED 03 3F B0`. All sub-jobs are read-only on the EEPROM; none calls `cfg_write`.

| Sub | Reply data (after `A0`) | Source / action |
|---|---|---|
| 0x00 | depends on LEN | **Raw I2C bus A read**, using the primitives 0x01DBDC (start), 0x01DE10 (send byte), 0x01DF74 (read), 0x01E0B8 (stop) (roles guessed from names in DISASSEMBLY.md). LEN = 5: send address byte `req[5] | 1`, read 1 byte, reply LEN 4. LEN = 6: send req[5], send req[6], repeated start, send `req[5] | 1`, read 1 byte, reply LEN 4. LEN = 7: send req[5] (write address), req[6] (register), stop, start, send `req[5] | 1`, read req[7] bytes into the reply, reply LEN = req[7] + 3. Other LEN: `ED 03 3F B0`. |
| 0x01 | `[0xFCA0]` bytes from RAM 0xFC91... | internal-RAM buffer; its writer and use are not read (guess: a small queue) |
| 0x02 | `[0xFC8F]` bytes from RAM 0xFC80... | second internal-RAM buffer (same remark) |
| 0x03 | req[5] + 3 = LEN; buf[4] = 0x44, buf[5] = req[6], then `0x01E45C(req[5], buf+1)` | bus B device 0x44 (OSD chip): register req[6], read req[5] bytes (guess; layout of the data not checked) |
| 0x04 | `11 65 00 04` + config id 0x61 (LEN 8) | constants plus one EEPROM byte; looks like a version record (guess) |
| 0x05 | 1 byte: bit0 = P2.13, bit1 = P2.9, bit2 = P2.11 (after setting P2.10, P2.12, P2.13 high) | three input pins of port 2, probably coding straps (guess) |
| 0x10 | 1 byte | I2C read of the device whose address is in RAM 0x8418 (`0x8418 | 1`), probably the tuner PLL status (guess) |
| 0x20 | 1 byte = RAM 0x843E | the value written by 1C sub 0x26 |
| 0x30 | 5 bytes = config ids 0x118, 0x119, 0x11A, 0x116, 0x117 | 0x118 and 0x119 are the two settings checksums (section 16); the others are unknown |
| 0x40 | 4 bytes = RAM 0x847E, 0x847B, 0x8478, 0x8477 after re-reading the expanders 0x70, 0x72, 0x74, 0x76 (`0x0200E4`, `0x020126`, `0x020168`, `0x0201AA`) | read the I/O expander state (counterpart of 1C sub 0x40) |
| 0x50 | 1 byte from `0x01E8E8` (uses device 0x8B when RAM 0x8418 = 0xC4) | tuner/chip status byte (guess) |
| 0x80 | 3 bytes: RAM 0x844F, 0x844E, 0x844D | shadows of config ids 0x0A, 9, 8 |
| 0x81 | 3 bytes: RAM 0x846D, 0x846C, 0x846B | shadows of config ids 0x0E, 0x0D, 0x0C |
| 0x90 | 4 bytes from `0x026A00`, which reads config ids 0xF3-0xFD and combines them with `0x026CA8` | derived value, meaning unknown |
| 0x91 | 23 bytes from RAM 0xCA4A: offsets 0..0x0F, then 0x20..0x26 | OSD text or screen shadow buffer (guess) |
| 0x92 | 9 bytes from RAM 0xCA4A + 0x10 (8 are valid, the ninth is stale) | same |
| 0x93 | 9 bytes from RAM 0xCA4A + 0x18 (same remark) | same |

Meaning (guess): a read-only set of "status read" and raw bus read functions (BMW "read status block").

## 14. Job 0x30, 0x0264F0: output test

| | |
|---|---|
| Request | `3F 04+ ED 30 mode` with mode = req[4] |
| Reply | `ED 03 3F A0`. For mode 0-3 it is sent before the test; for mode 4 and above (including values >= 8) it is sent after. |
| State | Not persistent. Changes expander bits 0x847E bits 6-7, 0x847B, 0x843B/0x843F (restored at the end), RAM 0xBD49 (saved, set to 0xFF, restored) and flags in 0xFD08.5. |

Flow:

1. If the mode flag byte (RAM 0xFD47, same byte as 0xBD47) has bit 1 clear: `0x02BBD4(3)` and send a canned frame from flash 0x12CD3 with `ibus_send_frame`. The frame bytes are `3B 05 68 4E 01 00` plus XOR: a fixed I-Bus message from 0x3B to 0x68 with command 0x4E, "set source TV": the module asks the radio for the TV sound in the GT's name. If bit 0 is set instead: `0x023C5E(2, 0)` with 0xBD49 saved.
2. Save 0x847B, 0x843B and 0x843F, set 0x847B = 0x0C and 0x843B = 0x843F = 4, and update the expanders (`0x020000`, `0x02002A`, `0x01EC6C`, `0x026938`).
3. If mode < 8: a computed jump runs `0x02668C(n)`: modes 0 and 4 run n = 0, 1, 2; modes 1 and 5 run n = 0; modes 2 and 6 run n = 1; modes 3 and 7 run n = 2.
4. Restore the saved state (code from 0x0265F2 on: expander bit changes, 0x847B, 0x843B/0x843F restored, 0xBD49 restored if bit 1 was clear...) and send the reply if it was not sent yet. The restore details were only skimmed.

Meaning (guess): "output test / actuator test" (BMW Stellgliedtest) of the video and audio outputs. The routines 0x02668C(n) are the same ones that 1C sub 0x90-0x92 run.

## 15. Config accessors

Both take a 10-bit "id". The data lives in an I2C EEPROM on software I2C bus A (primitives 0x01DBDC, 0x01DE10, 0x01DF74, 0x01E0B8). The code reads and writes the control bytes 0xA0, 0xA2, 0xA4, 0xA6: bits 8-9 of the id select the control byte (0xA0 | (id >> 8 & 3) << 1), the low 8 bits are the word address. That is a 1 KB device organised as four 256-byte blocks (a 24C08-type part, guess for the exact chip). Valid ids are 0x000-0x3FF.

### `cfg_read`, 0x02A60E (67 callers)

`byte cfg_read(R8 = id, R9:R10 = pointer to a status byte)`.

1. Calls `0x02A2A6` (single-byte read: start, control byte, word address, restart, control byte | 1, read, stop; it polls for ack up to 0x1FFF times) twice and compares the two results. If equal, return the value.
2. If different, repeat up to 6 times in total.
3. If still different: call `0x024A1E(0x1B)` (counter 0x1B + 1, capped at 0x1F), then fall back to the default table at flash 0x1312E (12-byte records, id in the first word, default byte at +2, the table is walked until a record with id 0). The first record in the table has id 0, so the walk stops at once and the fallback returns 0 for every id (a quirk read from the code, not confirmed on hardware).

`*status` is set to the ack result of the last transfer (0 = OK).

### `cfg_write`, 0x02A44C (38 callers)

`void cfg_write(R8 = id, R9 = value)`.

1. For ids 0x000, 0x001, 0x003, 0x006 and 0x111 it first updates RAM and flag bits from the new value:

| id | RAM byte | Effect |
|---|---|---|
| 0x000 | 0x8476 | bits go to flags 0xFD06.0, 0xFD06.1, 0xFD00.9, 0xFD00.7, 0xFD04.5, 0xFD02.0, 0xFD00.4, 0xFD02.4 |
| 0x001 | 0x8474 | bits go to flags 0xFD06.4, 0xFD04.8, 0xFD02.1, 0xFD02.14, 0xFD02.12, 0xFD02.9, 0xFD00.12, 0xFD0C.14 |
| 0x003 | 0xBD47 | stored as is: the I-Bus mode flag byte |
| 0x006 | 0x843D | bits 0-1 to 0x84A3, bits 2-3 to 0x8490, bit 7 to 0xFD08.4 |
| 0x111 | 0x8475 | bits 2-3 to flags 0xFD00.2, 0xFD00.1 |

2. Read the current EEPROM value (`0x02A2A6`, up to 6 tries). If it equals the new value: done (no write).
3. Otherwise write it with `0x02A3A8` (start, control byte with ack polling up to 0x1FFF times, word address, data, stop), read back, compare. Up to 6 tries.
4. If all tries fail: `0x024A1E(0x1C)` increments counter 0x1C (cap 0x1F).

`cfg_write` does not update the settings checksums (section 16). The routines that do are `0x02A764` (called by 1C sub 0x30, 0x32, by `0x02ABAE` save settings, by `0x02A684` restore defaults and by `0x02779E`).

Helpers: `0x024A1E(id)` counter + 1 capped at 0x1F (reads and writes the id with the accessors; used for ids 0x11, 0x12, 0x1B, 0x1C). `0x0250AC(id)` same with the cap 0x3F (used for 0x1A, 0x21 and 0xFE).

## 16. Config byte index map used by callers

The RAM shadow column is the RAM address (operand style, so +0x4000 is the physical address) found in the default table (flash 0x1312E, 12 bytes per record: id, default, min, max, flags, pointer). Ids not in that table are raw bytes that only some code reads.

Confidence: high = read directly from code; medium = inferred from the access pattern; low = guess.

| Index | Meaning | Used by | Confidence |
|---|---|---|---|
| 0x00, 0x01, 0x03, 0x06, 0x111 | settings bytes with RAM shadow and flag decoding in `cfg_write`; 0x03 is the I-Bus mode flags 0xBD47 | `cfg_write`, `0x02ABAE` | high (structure), low (what each bit does) |
| 0x02, 0x04, 0x05, 0x07 | settings with RAM shadows 0x8464, 0x8473, 0x8463, 0x8416; defaults 0x0C, 0, 1, 1 | table | medium |
| 0x08, 0x09, 0x0A, 0x0C, 0x0D, 0x0E | RAM shadows 0x844D-0x844F and 0x846B-0x846D; cleared by 1C sub 0x80 / 0x81, read by 1B sub 0x80 / 0x81. Default 0. The table flags mark them as not reset by "defaults mode 1". | table, 1B, 1C | medium; guess: counters (for example operating hours) |
| 0x0F | "defaults pending" flag. `0x02A9E8`: if non-zero, restore defaults (`0x02A684(1)`) and clear it; if zero run the integrity check `0x02A82C`. | `0x02A9E8` | high |
| 0x10-0x15, 0x19-0x21 | event and error counters, listed by jobs 0x04, 0x14, 0x0B and cleared by job 0x05 | jobs | high (list membership), medium (meaning) |
| 0x11, 0x12 | incremented by I-Bus transmit code (`0x01FBA2`, `0x01FBFA`) | `0x01FBxx` | medium (bus error counters, guess) |
| 0x1A | incremented (cap 0x3F) by `0x02779E` (the routine that also recomputes the checksums) and by main | `0x02779E`, main | medium |
| 0x1B | EEPROM read failures (two reads disagreed 6 times) | `cfg_read` | high |
| 0x1C | EEPROM write-verify failures | `cfg_write` | high |
| 0x1D | main settings block checksum mismatch | `0x02A82C` | high |
| 0x1E | both blocks bad, defaults restored | `0x02A82C` | high |
| 0x1F | read by `0x03EF44` (an OSD text routine) | | low |
| 0x20, 0x21 | job 0x04 counters; 0x21 incremented by main (cap 0x3F) | | medium |
| 0x22, 0x23, 0x24 | three bytes read by job 0x0E, written by job 0x0F | jobs | high (use), low (meaning: date or counter, guess) |
| 0x27-0x2D, 0x4B-0x53, 0x16, 0x17, 0x18, 0x25, 0x26 | persisted user settings with defaults, minimum and maximum, RAM shadows in 0x8441-0x8482 and 0x84xx-0x8528; 0x3E-0x4A is used by the routine at 0x032366 (tuner-related, guess) | table, `0x02ABAE`, `0x02A9E8` | medium |
| 0x2D-0x3D | settings with RAM shadows 0x8528, 0x851C, 0x851D, 0x8520, 0x8BC7, 0x8540, 0x862D, 0x8BBD and 0x8C81-0x8C89 | table | medium |
| 0x54-0x5E | identification block: job 0x00 reads, job 0x01 writes; 0x54-0x57 shown separately on screen | `0x024BB8`, jobs 0x00/0x01, `0x03EF44` | high (use), medium (ident, guess) |
| 0x61 | one byte returned by 1B sub 0x04; also read by `0x022DBC` | | medium (version or variant, guess) |
| 0x66-0x69 | settings with RAM shadows 0x8404-0x8407, default 1 | table | low |
| 0x7B-0x98 | 30 settings, defaults from the second table after the terminator at flash 0x133FE; `0x02A684(0)` also fills ids +0x1E, +0x3C, +0x5A from three more parallel default tables (flash 0x13515, 0x13533, 0x13551). So 0x7B-0xF2 are four sets of 30 values. | `0x02A684` | medium; guess: per-standard picture and colour alignment |
| 0xF3-0xFD | 11 bytes read by `0x026A00`, which feeds 1B sub 0x90 | | low |
| 0xFE | start-up marker. Main reads it at 0x02394E and compares with 5 (below 5: it runs the checksum routine and then loops with the expander bit 0 cleared); `0x0250AC(0xFE)` increments it; main writes 0 at 0x02399C | main `0x02374A` | medium (that it is a boot counter), low (why) |
| 0x116, 0x117, 0x11A | returned by 1B sub 0x30 | | low |
| 0x118 | checksum of ids 0x000-0x003 | `0x02A764`, `0x02A82C` | high |
| 0x119 | checksum of ids 0x016-0x053 | same | high |
| 0x11B | terminator record in the default tables (not a data byte) | | high |
| +0x200 mirror | `0x02A764` copies ids 0x000-0x003, 0x016-0x053 and the two checksums to ids + 0x200. `0x02A82C` restores from there when the main checksum fails and the mirror checksum is good. | | high |

How the integrity check works (read from `0x02A82C`): for each of the records `{first, last, checksum_id}` at flash 0x1311C, i.e. (0x000-0x003 -> 0x118) and (0x016-0x053 -> 0x119), it adds the bytes (16-bit sum, then the low byte is compared) and compares with the stored checksum. On mismatch: counter 0x1D + 1, then if the mirror sum matches, copy mirror to main; otherwise `0x02A684(1)` (defaults) and counter 0x1E + 1.

## 16a. Coding and settings storage: how it is read and saved, and the ids the code never references

Written 2026-12-08. Facts are from the listing and the dump unless marked.

### Storage

- One I2C EEPROM on bus A, 1 KB, addressed by a 10-bit id (section 15). Ids 0x000-0x1FF are the working half, 0x200-0x3FF holds the mirror of the protected ranges.
- Every access goes through `cfg_read` (0x02A60E, read twice and compare, 6 tries) and `cfg_write` (0x02A44C, skip if unchanged, write, read back, 6 tries). There is no cache: a read is a real bus transfer of a few milliseconds.

### The settings table (flash 0x1312E-0x133FD, 60 records of 12 bytes)

    +0  id (16 bit)        +2 default   +3 minimum   +4 maximum
    +5  always 1           +6 class     +7 0         +8 far pointer to the RAM shadow (offset, page 3)

Class 1 = ordinary setting (53 records), 3 = kept by "restore defaults, mode 1" (ids 0x08-0x0A, 0x0C-0x0E), 4 = ids 0x05 and 0x18 (not followed). The last record (id 0x11B) is the terminator. Defaults of the coding bytes: id 0x000 = 0x9C, id 0x001 = 0x80, id 0x003 (I-Bus mode byte `0xBD47`) = 0x00, id 0x006 = 0x05, id 0x052 (camera coding `0x845E`) = 3.

### Start-up load, 0x02A9E8

1. Read id 0x00F. Non-zero: restore defaults (`0x02A684(1)`) and write 0 back. Zero: run the integrity check `0x02A82C` (section 16: checksum of 0x000-0x003 in 0x118 and of 0x016-0x053 in 0x119; on mismatch copy the mirror back if its sum is good, else restore defaults).
2. Walk the table to the terminator. For each record read the id; if the read status is OK and minimum <= value <= maximum, store it in the RAM shadow, otherwise use the default. (The out-of-range branch was skimmed, not traced instruction by instruction.)
3. The flag bits are then derived from the shadows; the bit assignment below is read from `cfg_write`, the start-up copy of it was not traced.

### Coding bytes and their flag bits (from `cfg_write`, 0x02A47C-0x02A534)

| id | Shadow | bit 0 | bit 1 | bit 2 | bit 3 | bit 4 | bit 5 | bit 6 | bit 7 |
|---|---|---|---|---|---|---|---|---|---|
| 0x000 | 0x8476 | `0xFD06.0` | `0xFD06.1` | `0xFD00.9` | `0xFD00.7` | `0xFD00.4` | `0xFD02.0` | `0xFD02.4` | `0xFD04.5` |
| 0x001 | 0x8474 | `0xFD06.4` | `0xFD04.8` | `0xFD02.1` | `0xFD02.14` | `0xFD02.12` | `0xFD02.9` | `0xFD00.12` | `0xFD0C.14` |

Bits with a known meaning: `0xFD02.0` = picture allowed while moving (CMD 0x18 skips the "moving" flag when it is set), `0xFD04.5` = clock shown (BMBT "Clock" key, CMD 0x48), `0xFD02.12` = use the IKE sensor frame (handbrake, gear, engine) for the picture lock, `0xFD02.14` = camera standard (PAL when set), `0xFD04.8` = user AV input selected.

NavCoder's "TV Coding" form (`TV.frm` in the decompile) offers six options: enable TV when moving, enable teletext when moving, disable TV with handbrake, show TV clock, USA version, backup camera PAL/NTSC. It edits a two-byte coding value; its built-in sample reply is `ED 05 3F A0 1C 80`, and it tests the masks 0x01, 0x02, 0x08, 0x10, 0x20, 0x80. `1C 80` differs from this firmware's defaults (id 0 = 0x9C, id 1 = 0x80) only in bit 7 of the first byte, so the two bytes are ids 0x000 and 0x001 read with job 0x06 mode 3 (guess, strong; the request bytes were not recovered from the decompile). Mask 0x80 = clock and 0x20 = "enable when moving" agree with the firmware bits above. Which of the masks 0x01, 0x02, 0x08, 0x10 is teletext, handbrake, USA and camera standard was not recovered.

### Saving

- `0x02ABAE` "save settings": packs the live flag bits back into the shadows 0x843D, 0x8474, 0x8475, 0x8476, writes them with `cfg_write`, then calls `0x02A764`, which recomputes both checksums and refreshes the mirror at id + 0x200. It runs at ignition off (CMD 0x11) and before every `SRST` that follows a mode change.
- Diagnostic job 0x07 mode 3 writes any id 0x000-0x1FF with `cfg_write`. For ids 0, 1, 3, 6 and 0x111 the RAM shadow and the flags change at once. The checksums are **not** updated by the job. Inside the protected ranges (0x000-0x003, 0x016-0x053) the write therefore only survives if a save follows before the next start-up (ignition off, or job 0x1C sub 0x30 / 0x32, which call `0x02A764`); otherwise the start-up check finds a bad sum and copies the mirror back. Read from the code, not tested.
- `0x02A684(mode)` restores defaults from the table (and, with mode 0, the four 30-value picture sets 0x7B-0xF2).

### Ids the code never references

Ids with no reference in the code: no table record, no constant id in any call of the accessors, not in a documented range:

| Ids | Bytes | Note |
|---|---|---|
| 0x05F-0x060, 0x062-0x065, 0x06A-0x07A | 23 | between ident and the picture sets |
| 0x0FF-0x110, 0x112 | 19 | around the 0x111 settings byte |
| **0x11C-0x1FF** | 228 | above every id the firmware names; writable with job 0x07 mode 3 |
| 0x204-0x215, 0x254-0x317, 0x31A-0x3FF | 444 | mirror half outside the mirrored ids; not writable with job 0x07 (limit 0x1FF) |

Limits of that statement: 42 calls of the accessors use a computed id (table walks, the counter lists, the 30-value sets, the tuner routine at 0x032366 for 0x3E-0x4A, the ident loop). All of those I followed stay inside the documented ranges, but not every one was followed. Before relying on a range being blank, read the whole EEPROM from the bench module (job 0x06 mode 3, 0x14 bytes per request, ids 0x000-0x3FF) and check that the range is still blank.

Job 0x1C sub 0x96 with 0xAF (EEPROM test) overwrites every id, these included.

## 17. Id lists and tables used by jobs

| Item | Flash address | Content |
|---|---|---|
| Job table | 0x12C6C | 14 records of 6 bytes + terminator 0xFD |
| Job 0x04 id list | 0x12C6A (2 bytes) | 0x20, 0x21 |
| Job 0x05 / 0x14 id list | 0x12CC6 (13 bytes) | 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x19, 0x1A, 0x1B, 0x1C, 0x1D, 0x1E, 0x1F |
| Canned frame for job 0x30 | 0x12CD3 | `3B 05 68 4E 01 00` |
| Checksum ranges | 0x1311C | `{0, 3, 0x118}`, `{0x16, 0x53, 0x119}`, then a zero record |
| Default table | 0x1312E | 12-byte records, ends with id 0x11B; a second block follows (ids 0x7B-0x98) |

## 18. What I could not determine

- The role of most of the 1C sub-jobs that call display and settings routines (marked unknown above).
- Whether `ibus_send_frame` with the canned frame in job 0x30 is received by a real radio; 0x4E is the radio source select and this frame is "set source TV" (wilhelm-docs `rad/4e.md`).
- Which NavCoder coding option is which of the bits 0, 1, 3, 4 of id 0x000 (section 16a).
- Whether the watchdog is enabled, so the exact effect of 1C sub 0x95 (and sub 0x94, 0x96) after the endless loop is not known.
- Whether the first-record quirk in `cfg_read`'s fallback table walk is a real bug: read from the code only.
