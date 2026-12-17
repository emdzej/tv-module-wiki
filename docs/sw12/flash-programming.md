# Flash programming

How the stock SW 12 firmware programs its own flash over diagnosis. Static analysis only. Interpretations are marked **(guess)**.

::: danger Nothing here has been run
**Nothing has been written to this module.** Jobs **07 in a programming session, 0x11, 0x1B, 0x1C and 0x9C were not run.** Job 0x1C can erase flash and runs installer steps; job 0x9C **writes EEPROM id 0x62 persistently**. Do not send any of them on the strength of these notes: the installer path is not traced, and the boot copy is not fully understood ([Boot, memory and interrupts](/sw12/boot-memory#bench-reads-of-the-mapping)).
:::

## No separate loader

Unlike SW 11 (job 0x11 jumps into a RAM loader with its own command set), SW 12 programs its flash from the running application: the diagnosis handler switches into a programming session, and the flash drivers are copied into internal RAM (0xF60E, 0x200 bytes) and run from there while the flash is in command mode.

## Entering the session: job 0x11

Handler 0x08627E:

- sets RAM 0xC08068 = 1 (from then on `ibus_receive` accepts only `80 .. .. 11`, see [I-Bus](/sw12/ibus#receive-path));
- sends message 0x197 to the task whose mailbox id is at page 0x302 offset 0x28C9 (**(guess)**: tells the other tasks to stop using the flash / SDRAM copy);
- replies `ED 03 <src> A0`;
- sets the diagnosis handler's session flag (`[R0+0x2C]` = 1).

## Writing: job 07 in the session

With the session flag set, job 07 goes to `0x09D8C8` instead of the [EEPROM write](/sw12/eeprom#diagnostic-write-job-07). Request bytes (req[i] = byte i of the received frame):

| Byte | Use |
|---|---|
| 5 | bank offset, added to the base in RAM 0xC080D5 (2 after job 0x11's first write) |
| 6, 7 | address bits 15-8, 7-0 |
| 8 | count (must be even; odd counts set error bit 1) |
| 9... | data |

Special case: count 2 with bytes 6, 7 and 9 zero sets the base 0xC080D5 = byte 10 (bank select).

The data is copied to a buffer (`0x04FFE8`) and written as words by `0x0983DA`, which loads the program driver into internal RAM, sets REDIR1 (0xF1CA) for the segment-0xFF command window, and programs. The running byte count is kept in 0xC080CC / CE. Reply `ED 03 3F A0` (or an error status).

| Driver | Chip type |
|---|---|
| `0x0986BC` | SST-style program |
| `0x098582` | AMD-style program |
| `0x0989B2`, `0x098A84` | erase, loaded into internal RAM by `0x0987E0` |
| `0x098BEA` | chip identification, chooses the program driver |

## The write target

Traced statically.

**Driver mapping = read mapping.** `0x0983DA` (R8:R9 = source, R10:R11 = CPU target, R12 = words) subtracts 0x10000 from a target at or above 0x018000 (the same PMBUS shift the reads go through), puts the resulting physical segment into REDIR1 and programs at `0xFF:offset`. In the SDA 6000's address mapping (manual 4.5.1 c) REDIR1 replaces segment 0xFF, then an address below 4 MB gets +0x400000, so the driver reaches EBI `0x400000 + (CPU - 0x10000)`: the same flash byte a job 06 read of that CPU address returns. The unlock cycles (`0xFF:0AAA` etc.) go through the same window, so they only reach the flash when the target segment is inside it.

**Address arithmetic in `0x09D8C8`:**

```
logical = (base + req[5]) << 16 | req[6] << 8 | req[7]     ; base 0xC080D5 = 2 after job 0x11
error 4 if logical + count > 0x110000
target  = logical + 0x0F0000
```

With base 2 the logical address is the image's own CPU address (0x020000 up). The base can be changed with the special frame down to 0.

| | CPU target | Physical |
|---|---|---|
| normal update (base 2) | 0x110000-0x1FFFFF | 0x100000-0x1EFFFF: a second-megabyte **staging slot** |
| lowest possible (base 0) | 0x0F0000-0x0FFFFF | 0x0E0000-0x0EFFFF: the last application sector of this flash |

## The staging slot

- Job 07 **cannot reach the boot sectors** (CPU 0x000000-0x007FFF) or anything below CPU 0x0F0000.
- The erase only covers the staging slot (below).
- On this board the slot reads FF over diagnosis, and the same EBI addresses read FF through the XBUS view (0x500000, 0x510000), so it is either absent or erased. The 19-sector boot driver fits a 1 MB part.
- The design: write the new image to the slot, then the installer `0x09D6C2` erases the primary and copies the slot over it.

**Consequence:** through the stock path the only reachable real flash is CPU 0x0F0000-0x0FFFFF, without erase (program only clears bits), and the boot sectors are out of reach, so a stock-path write cannot brick the module.

## Erasing

`0x09D56E` erases a range built from segment 0x11 and a count of 0xF (**(guess)**: 15 sectors of 64 KB from CPU 0x110000, the same 960 KB the boot fallback copies into SDRAM). Callers:

| Caller | Reached from |
|---|---|
| `0x09D8AE` | diagnostic job 0x1C, one sub-job (label 0x08879C) |
| `0x09D7A6` | the end of the programming write (`0x09D8C8`) |
| `0x09D6C2` | the installer, called from `0x09CDB4` (the shutdown / restart path) and from the start-up timer set-up (0x022FA8): an erase-related step at every start, condition not traced |

Job 0x1C sub-jobs F0 / F2 / F4 / F6 / F8 are programming-session steps (F0 reaches the erase path through 0x09DA46 / 0x09D7A6).

**The installer** (`0x09D6C2`) rescans the banks (`0x098FF0`) and, when the image found lies outside CPU 0x020000-0x110000, erases 15 x 64 KB and copies that image over the primary.

## No RAM write over the I-Bus

Every diagnostic job was read to the end, looking for an arbitrary memory or RAM write. None exists:

| Job | What it writes | Arbitrary? |
|---|---|---|
| 0x06 | nothing (read) | — |
| 0x07 (no session) | EEPROM, by id | no (id + value only) |
| 0x07 (in session) | flash staging slot / last sector only | no |
| 0x0B, 0x0E, 0x0F, 0x14 | I/O-chip and decoder I2C registers (via 0x09751E) | no (device registers) |
| 0x11 | sets flag 0xC08068, sends message 0x197 | no |
| 0x1B | I/O-chip output drivers; reads SFR 0xF07C; sub-calls 0x0853CA / 0x085E3C | no |
| 0x1C | I/O-chip outputs; in session, flash erase | no |
| 0x30 | fixed test-mode bytes 0xC080CA, 0xC13F8D | no (fixed addresses, enum values 1 / 2 / 0xA / 0xE) |
| 0x9B | display / picture index (x5 table), sets 0xC13952, calls 0xE87C | no (fixed byte + index) |
| 0x9C | EEPROM id 0x62 + camera on / off | no |
| 0x9D | sets 0xC13952, calls 0xE87C | no (fixed byte) |
| 0x9F | diagnostic replies only | no |
| baud (0x0888C0) | S0CON / S0BG from a 1-4 code | no (fixed SFRs) |

So the stock firmware has no job that writes code into RAM, and the only flash it writes through diagnosis is the staging slot (absent or empty here) and the blank tail of the last sector.

## Blank flash

CPU address = file offset; physical = CPU - 0x10000 above 0x018000. Sector names assume the Am29F800BB.

| CPU range | Physical | Size | Note |
|---|---|---|---|
| 0x018000-0x01FFFF | 0x008000-0x00FFFF | 32 KB | **the whole sector SA3, blank** |
| 0x001200-0x003FFF, 0x004100-0x005FFF, 0x006200-0x007FFF | same | 11.5 + 7.75 + 7.5 KB | blank parts of the boot sectors SA0-SA2, which hold the boot code and its flash driver |
| 0x02018D-0x020FFF, 0x023048-0x023FFF, 0x024808-0x024FFF | 0x01018D-... | 3.6, 3.9, 2.0 KB | blank gaps in the first 64 KB application sector (shared with the boot stubs, the RTOS tables and the copy tables) |
| 0x0FF5D6-0x0FFFFF | 0x0EF5D6-0x0EFFFF | 2.5 KB | end of the last application sector |

## Image marker

The only integrity check found is the image marker `03 30 32 31` in the image header at CPU 0x020006 (`8E 55 01 00 00 00 03 30 32 31 03 30 32 31 0F 0F 0F 00`, aliased at 0x010006). **No whole-image checksum** was found in the boot code or the application; job 0x1C sub-jobs F0-F8 are programming-session steps, not checksums as on SW 11. Fixed parts of the image: the boot sectors (CPU 0x000000-0x007FFF), the header (0x020000-0x0200FF), the interrupt stub table (0x021000-0x0211FF) and the version string (0x02FFF0-0x02FFFF).

::: warning Boot scan not fully understood
The boot scan reads a word pair at 0xFF:FFFC through REDIR1 for bank values 1-0x1F. How that address maps onto the header was not worked out (the CPU segment ends at xxFFFC do not hold the marker; 0x02FFF0 holds the version string "...ersion 1.12.00"). See also the open contradiction on [Boot, memory and interrupts](/sw12/boot-memory#bench-reads-of-the-mapping).
:::

## Flash chip identification

`0x098BEA` runs one of two autoselect routines from internal RAM (`0x098CC8` with the `555 / 2AA` command addresses, `0x098D5E` with `5555 / 2AAA`) and compares the manufacturer code with **0xBF (SST)**: SST sets 0xC081DE = 1 (SST-style program driver), anything else uses the AMD-style driver. 0xC081DF = 1 marks the chip as identified. So the board may carry an AMD Am29F800B-class part or an SST part; the boot driver's 19-sector loop fits the Am29F800BB.

## Recovery

The SDA 6000's bootstrap loader is in on-chip ROM, so it can always reach the flash ([Hardware](/sw12/hardware#the-bootstrap-loader)). The boot code checks for the image marker `03 30 32 31` before starting the application and has a fallback that runs an image from the second area ([Boot](/sw12/boot-memory#boot)). The boot segment 0x000000-0x007FFF holds its own flash driver. Whether a failed update leaves a module that still starts depends on which sectors the update erases and on the installer, which is **not known**.

## Open

- The boot copy loop (0x0010B2) copies 60 x 16 KB from CPU 0x110000 to SDRAM and sets REDIR 0x4004, yet SDRAM 0x800000 holds the primary image (CPU 0x020000+). Where that copy really reads from is not explained.
- The installer's condition at start-up, and whether the image is checksummed (no whole-image checksum found so far).
