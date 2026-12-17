# Reading the flash

The whole flash and the readable EEPROM were read over the I-Bus with diagnostic job 06 (reads only). No boot loader, no opening of the case.

## Job 06 on this firmware

Request, as on SW 11: `3F LEN ED 06 mode a1 a2 a3 n XOR` (tester 0x3F to the TV module 0xED).

| Mode | Reads | Reply | Limits |
|---|---|---|---|
| 2 | memory, full 24-bit CPU address `a1 a2 a3` | `ED (n+3) 3F n data...` | at most **27 bytes** per request |
| 5 | memory | `ED (n+3) 3F n data...` | at most 27 bytes |
| 3 | EEPROM by id | `ED .. 3F A0 data...` | start ids 0x000-0x1F9 only |

Differences from SW 11:

- In modes 2 and 5 the **status byte is the count n**, not 0xA0. Mode 3 replies `A0`.
- At most 27 bytes per request (SW 11: 20).
- Mode 2 takes a full 24-bit address.

::: warning 64 KB wrap
A mode 2 read **keeps the segment and wraps the 16-bit offset**. A request that crosses a 64 KB boundary does not fail: the bytes after the boundary come from the start of the same segment. The first full read had 15 wrong blocks, one at each boundary from segment 0x2 to 0xF, and they looked plausible. Requests must stop at the boundary.
:::

## The window at 0xE000-0xFFFF

In segment 0, CPU 0x00E000-0x00FFFF shows the on-chip XRAM, internal RAM and SFRs, not flash. No other address was found that shows the flash bytes there, so **this range is FF in the file but was not read**. The bootstrap loader would be able to read it ([Hardware](/sw12/hardware#the-bootstrap-loader)).

## Address mapping of the dump

- `flash.bin` is the **CPU view**: file offset = CPU address for segments 0x0-0xF. 937 of 998 far-call targets land on function starts with that mapping, against at most 57 for any other segment offset.
- Above CPU 0x018000 the physical flash offset is CPU address - 0x10000 (matters for flashing, not for the listing). See [Boot, memory and interrupts](/sw12/boot-memory#memory-mapping).
- File 0x10000-0x17FFF is identical to 0x20000-0x27FFF in the module. This is not a read error; it is an alias of the same bytes (guess, consistent with the mapping).
- File 0x18000-0x1FFFF is blank.
- No mirror at 0x40000 (SW 11 has one).

## The reads

1. **First full read** (27 bytes per request), then the first bytes of segments 0x2-0xF read again with requests that stop at the boundary, fixing the 15 wrapped blocks. Every direct read taken earlier the same day matched.
2. **Second full read**: job 06 mode 2 only, 38 544 requests of at most 27 bytes, none crossing a 64 KB boundary, 0xE000-0xFFFF skipped. About 66 minutes. **Byte-identical** to the repaired first read.

## EEPROM

Job 06 mode 3 reads EEPROM by id and replies `A0`. The job refuses start ids 0x1FA and up, so ids 0x1FA-0x1FF could not be read, and the mirror at 0x200-0x3FF (see [EEPROM](/sw12/eeprom)) is not reachable over diagnosis.

## Files

| File | Size | sha256 | Contents |
|---|---|---|---|
| [`flash.bin`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/flash.bin) | 1 048 576 | `7f5cf76a0f50a29fd6656106a74165fcd02928f9747eb56a063a439dff1e0384` | flash CPU view 0x000000-0x0FFFFF, job 06 mode 2 |
| [`eeprom.bin`](https://github.com/emdzej/tv-module-wiki/blob/main/86945298/eeprom.bin) | 506 | `190e2e5014ce54c6d6d49d610dd3b4527c8bee1f5e9290b065a2920161944a4f` | EEPROM ids 0x000-0x1F9, job 06 mode 3 |
