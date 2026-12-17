# 86945298 SW12: flash programming over diagnosis

Source: `../full.asm`. **Fact** = read from the listing, **(guess)** = interpretation. **Nothing here has been run on the module.** Do not send jobs 0x11, 0x07 (after 0x11) or 0x1C to it on the strength of this note: the address arithmetic of the target area is not settled (section 4).

## 1. No separate loader

Unlike SW11 (job 0x11 jumps into a RAM loader with its own command set), SW12 programs its flash from the running application: the diagnosis handler switches into a programming session and the flash drivers are copied into internal RAM (0xF60E, 0x200 bytes) and run from there while the flash is in command mode.

## 2. Entering the session: job 0x11 (0x08627E)

- Sets RAM 0xC08068 = 1.
- Sends message 0x197 to the task whose mailbox id is at page 0x302 offset 0x28C9 (**(guess)**: tells the other tasks to stop using the flash / SDRAM copy).
- Replies `ED 03 <src> A0`.
- Sets the diagnosis handler's session flag ([R0+0x2C] = 1).

## 3. Writing: job 0x07 in the session (0x09D8C8)

With the session flag set, job 07 goes to `0x09D8C8` instead of the EEPROM write (`eeprom.md` section 5). Request bytes (req[i] = byte i of the received frame):

| Byte | Use |
|---|---|
| 5 | bank offset, added to the base in RAM 0xC080D5 (2 after job 0x11's first write) |
| 6, 7 | address bits 15-8, 7-0 |
| 8 | count (must be even; odd counts set error bit 1) |
| 9... | data |

Special case: count 2 with bytes 6, 7 and 9 zero sets the base 0xC080D5 = byte 10 (bank select). Target segment = base + byte 5, with 0x0F added in the driver call; a target above segment 0x11 sets error bit 2. The data is copied to a buffer (`0x04FFE8`) and written as words by `0x0983DA`, which loads the program driver into internal RAM (`0x0986BC` for SST-style chips, `0x098582` for AMD-style, chosen by `0x098BEA`), sets REDIR1 (0xF1CA) for the segment-0xFF command window, and programs. The running byte count is kept in 0xC080CC/CE. Reply `ED 03 3F A0` (or an error status).

## 4. Erasing

`0x09D56E` erases a range built from segment 0x11 and a count of 0xF (**(guess)**: 15 sectors of 64 KB from CPU 0x110000, the same 960 KB the boot fallback copies into SDRAM, `boot_memory_interrupts.md` section 2). The erase drivers (`0x0989B2`, `0x098A84`) are loaded into internal RAM by `0x0987E0`. Callers:

| Caller | Reached from |
|---|---|
| `0x09D8AE` | diagnostic job 0x1C, one sub-job (label 0x08879C) |
| `0x09D7A6` | the end of the programming write (`0x09D8C8`) |
| `0x09D6C2` | `0x09CDB4`, called from the start-up timer set-up (0x022FA8): an erase-related step at every start, condition not traced |

## 4b. Write target, traced (2026-12-11, static only)

**Driver mapping = read mapping.** `0x0983DA (R8:R9 = source, R10:R11 = CPU target, R12 = words)` subtracts 0x10000 from a target at or above 0x018000 (the same PMBUS shift the reads go through), puts the resulting physical segment into REDIR1 and programs at `0xFF:offset`. In the AMI (manual 4.5.1 c) REDIR1 replaces segment 0xFF, then an address below 4 MB gets +0x400000, so the driver reaches EBI `0x400000 + (CPU - 0x10000)`: the same flash byte a job 06 read of that CPU address returns. The unlock cycles (`0xFF:0AAA` etc.) go through the same window, so they only reach the flash when the target segment is inside it.

**Job 07 in the session (0x09D8C8):** `logical = (base + req[5]) << 16 | req[6] << 8 | req[7]`, base 0xC080D5 = 2 after job 0x11 (so logical = the image's own CPU address, 0x020000 up), error 4 when `logical + count > 0x110000`, then **target = logical + 0x0F0000**. The base can be changed with the special frame (count 2, bytes 6, 7, 9 zero: base = req[10]), down to 0.

| | CPU target | Physical |
|---|---|---|
| normal update (base 2) | 0x110000-0x1FFFFF | 0x100000-0x1EFFFF: a second-megabyte **staging slot** |
| lowest possible (base 0) | 0x0F0000-0x0FFFFF | 0x0E0000-0x0EFFFF: the last application sector of this flash |

So job 07 **cannot reach the boot sectors** (CPU 0x000000-0x007FFF) or anything below CPU 0x0F0000. The erase (`0x09D56E`, 15 x 64 KB from segment 0x11) only covers the staging slot. On this board the slot reads FF over diagnosis and the same EBI addresses read FF through the XBUS view (0x500000, 0x510000), so it is either absent or erased; the 19-sector boot driver fits a 1 MB part. The design is: write the new image to the slot, then the installer `0x09D6C2` erases the primary and copies the slot over it.

Consequence: through the stock path the only reachable real flash is CPU 0x0F0000-0x0FFFFF, without erase (program only clears bits).

Still open: the boot copy loop (0x0010B2) copies 60 x 16 KB from CPU 0x110000 to SDRAM and sets REDIR 0x4004, yet SDRAM 0x800000 holds the primary image (CPU 0x020000+), which is what REDIR 0x4004 needs (REDIR compares physical addresses: physical 0x010000 = CPU 0x020000 -> SDRAM 0x800000). Where that copy really reads from is not explained.

## 5. Flash chip identification (0x098BEA)

Runs one of two autoselect routines from internal RAM (`0x098CC8` with the `555 / 2AA` command addresses, `0x098D5E` with `5555 / 2AAA`) and compares the manufacturer code with **0xBF (SST)**: SST sets 0xC081DE = 1 (SST-style program driver), anything else uses the AMD-style driver. 0xC081DF = 1 marks the chip as identified. So the board may carry an AMD Am29F800B-class part or an SST part; the boot driver's 19-sector loop fits the Am29F800BB.

## 6. Recovery

The boot code checks for the image marker `03 30 32 31` before starting the application, and has a fallback that runs an image from the second area (`boot_memory_interrupts.md` section 2). The boot segment 0x000000-0x007FFF holds its own flash driver. Whether a failed update leaves a module that still starts depends on which sectors the update erases; with the target area unsettled this is **not known**.
