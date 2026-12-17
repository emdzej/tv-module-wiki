# Camera and audio source

Two goals of the project meet in the same code: an I-Bus way to switch the reverse-camera picture, and keeping the
car's current audio source instead of the forced switch to TV sound. This page describes where both decisions are
made and the patch designs.

::: danger Designs only
Nothing on this page has been written to a module. Every patch is to be verified in an emulator first and then
written to the bench module through the RAM loader, and **no flash write happens without the owner's explicit go**.
The hook and cave encodings below were decoded back with the disassembler and every "original bytes" value was
compared with the dump, but none has run.
:::

Terms: `S` = RAM `0x844C` (audio-source state 0 radio, 1 TV, 2 navigation announcement), `A` = `0xFD00.3`, `V` =
`0xFD04.8` (user AV input), `M` = `0xFD00.11` (no sync lock) or `0xFD02.7` (tuning or camera mute), `B1` / `B0` =
`0xBD47` bits 1 and 0 (the installation variant, EEPROM id 3). Detailed notes:
[`camera_and_audio_source.md`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/handlers/camera_and_audio_source.md).

## Part A: reverse camera

### The trigger

- **The C165 has no camera or reverse pin.** The only input that triggers the external-video (camera) mode is **bit 7
  of the PCF8574A at I2C 0x70**, read back into RAM `0x847E`, **active low**. The owner confirmed that the camera is
  triggered by shorting a connector pin to ground, which matches; the pin number is not recorded.
- No I-Bus message and no diagnostic job sets the camera flag. The I-Bus only carries gear / handbrake (CMD 0x13) and
  speed (CMD 0x18) for the TV driving lock.
- The main loop re-reads expander 0x70 only when `0xFD04.10` is set, by the CC14 interrupt (probably the expander's INT
  line, guess) or by code that changed an expander.

`0x035406` (flash 0x35406-0x35442), called from the main loop:

```
035406  MOVB RL4,0x845E ; JMPR Z -> return            ; camera coding 0 = feature off
03540C  MOVB RL4,#0x80 ; ANDB RL4,0x847E              ; test PCF8574A 0x70 bit 7
035414  JMPR NZ -> 035420                              ; pin high: leave / stay out
035416  MOVB RL4,0x8447 ; JMPR Z -> 035420             ; module off: leave
03541C  JNB 0xFD06.5 -> 035432                          ; pin low, powered, no overlay: enter
035420  JNB 0xFD04.3 -> return                          ; leave: BCLR 0xFD04.3, call 0x035444(0)
035432  JB  0xFD04.3 -> return                          ; enter: BSET 0xFD04.3 (0x035436), call 0x035444(1)
```

So **pin low AND camera coding `0x845E != 0` AND module on (`0x8447` = 1 or 2) AND no CMD 0x47 overlay
(`0xFD06.5` clear) => `0xFD04.3` = 1.** `0xFD04.3` is set at exactly one place (0x035436) and cleared at one
(0x035424). `0x845E` is EEPROM id 0x052 (default 3, range 0-3): which TDA8376 input the camera uses.

### Entering and leaving

**`0x035444(1)`:**

1. In some GT-picture states (`0xBD47 & 8`, source 2, navigation mode or screen 7) sends `3B 04 F0 4F 12` to the BMBT.
2. TV-screen housekeeping (clock, sub-states 7 and 8), or clears `0xFD06.12` / `0xFD06.11`.
3. TDA8376 standard: `0x01E726(0)` (PAL) if `0xFD02.14`, else `0x01E726(3)`; tells the monitor
   `ED 05 F0 4F 11 01|02` (data1 = 2 for PAL, 1 for NTSC, `| 0x10` on a 16:9 monitor).
4. `0x01E78A(5)` rebuilds TDA register 0 with the camera branch, sets the video routing, sets `0xFD02.7` (output 1
   muted) and refreshes the audio, sets up the "no signal" callback.

**`0x035444(0)`:** clears `0xFD02.7`, sets `0xFD00.11` (output 1 stays muted until the sync-lock poll clears it), then
either re-enters the TV (`screen_set_mode(1,0)`) or restores the previous standard, TDA mode, monitor frame and routing,
and sends the usual `ED 05 F0 4F 12 xx` refresh.

### What the camera flag changes

| Reader | Effect |
|---|---|
| `0x01E78A` | TDA8376 register 0: upper nibble from the coding (1 = `\|0x30` PIP input S-VHS, 2 = `\|0xC0` main input S-VHS, 3 = `\|0xF0` both); register 1 forced to 0x92 (50 Hz PAL 4.4) if `0xFD02.14`, else 0x51 (60 Hz NTSC). With coding 3 the byte is **0xF3**, the same as the AV mode |
| `0x020246` | routing state A (`0xFD02.14` set) or B (clear), expander 0x70 bit 4 cleared |
| `0x035C28` | the "TV only when stationary" lock screen is **skipped** with coding 2 or 3 (with coding 1 the lock still applies) |
| `0x021946`, `0x0219C0` | BMBT knob and keys ignored with coding 2 or 3 |
| `0x02CD78` | no 4F frames to the BMBT while the camera is on |
| CMD 0x02 | answers with `ED 05 F0 4F 11 01\|02` instead of the cached 4F values |
| `0x01EAE2` | the OSD RGB-level update from contrast and brightness is skipped |
| `0x023C5E` | re-enters the camera at the end of every mode switch while the module is on |
| TEA6420 | only through `0xFD02.7` (output 1 muted unless `V` is set) |

There is no camera state in the OSD state tables: the camera path does not call 0x029396, so the OSD keeps the profile
of the last TV or menu state, and fast blanking stays as it was.

`0xFD02.14` (EEPROM id 1 bit 3) is read here as "camera is 50 Hz PAL (set) / 60 Hz NTSC (clear)", inferred from the
TDA values and the routing, not proven.

### Without a patch: the AV input over diagnostics

Job 0x1C sub 0x04 value 3 plus sub 0x03 shows the S-VHS AV input, which is the same picture path as the camera mode
with the default coding 3 (TDA register 0 = 0xF3 in both). It does not set `0xFD04.3`.

1. `3F 05 ED 1C 04 03 CC`: `S = 1`, `0xBD44 = 2`, `V` set, audio refresh (both TEA6420 outputs = code 2).
2. `3F 07 ED 1C 03 01 00 04 CF`: `screen_set_mode(1, 0)` with `0xBD48 = 4`; with `V` set TDA register 0 becomes 0xF3.

Restore with `... 1C 04 02` and then `... 1C 03 01 00 04`. `V` is saved with the settings (EEPROM id 1 bit 1), so a
power cycle after this sequence can leave the module in AV mode (from the code paths, not tested). The picture is not
tied to any pin; this is a bench fallback, not a reverse-gear function.

### Patch design (P2)

The decision is the pin test at 0x035410. The design ORs a **virtual reverse flag** (one RAM byte) into that test, so
the pin keeps working and the existing entry and exit path runs unchanged. The trigger proposed is **CMD 0x4E with
`data0 & 7` = 7 (on) or 6 (off)**, for example `68 04 ED 4E 07 C8` and `68 04 ED 4E 06 C9`: 0x4E's values 2, 3, 5, 6,
7 are unused, its handler already ends with the source refresh, and it is accepted from the radio. The flag uses the
magic value 0xA5 for "on" so random RAM after power-up does not read as active.

Conditions that still apply: `0x845E != 0` (set id 0x052 with job 0x07 mode 3 if it is 0), module on, `0xFD06.5`
clear.

**Test patch (2 bytes):** camera on whenever coding, power and overlay allow, pin ignored.

| Address | Original | Replacement |
|---|---|---|
| 0x035414 | `3D 05` (`JMPR cc_NZ, 0x035420`) | `CC 00` (`NOP`) |

**Hook 1, OR the flag into the pin test:**

| Address | Original | Replacement |
|---|---|---|
| 0x035410 | `63 F8 7E 84` (`ANDB RL4, 0x847E`) | `FA 00 80 9E` (`JMPS 0x00:0x9E80`) |

```
009E80  63 F8 7E 84    ANDB RL4, 0x847E          ; original instruction, Z set when the pin is low
009E84  2D 04          JMPR cc_Z, 0x009E8E        ; pin low: return with Z set
009E86  F3 F8 67 84    MOVB RL4, 0x8467          ; virtual flag
009E8A  47 F8 A5 00    CMPB RL4, #0xA5           ; Z set when the flag says "reverse"
009E8E  FA 03 14 54    JMPS 0x03:0x5414          ; back to the JMPR cc_NZ test
```

RL4 is dead at 0x035414. RAM byte `0x8467` (physical 0xC467) is never referenced in the listing; check that no init
record at 0x36006 / 0x37000 covers it before use.

**Hook 2, CMD 0x4E values 7 and 6:**

| Address | Original | Replacement |
|---|---|---|
| 0x023C20 | `09 84 3D 1A` (`ADDB RL4,#4` ; `JMPR cc_NZ, 0x023C58`) | `FA 00 00 9E` (`JMPS 0x00:0x9E00`) |

```
009E00  09 84          ADDB RL4, #4              ; original: restore the value, Z when it is 0
009E02  2D 12          JMPR cc_Z, 0x009E28        ; value 0 -> original value-0 code
009E04  47 F8 07 00    CMPB RL4, #7
009E08  3D 07          JMPR cc_NZ, 0x009E18
009E0A  E7 F8 A5 00    MOVB RL4, #0xA5           ; value 7: reverse on
009E0E  F7 F8 67 84    MOVB 0x8467, RL4
009E12  AF 02          BSET 0xFD04.10            ; main loop re-reads the expander and runs 0x035406
009E14  FA 02 58 3C    JMPS 0x02:0x3C58          ; original tail: CALLS 0x01EB6E, RETS
009E18  47 F8 06 00    CMPB RL4, #6
009E1C  3D 03          JMPR cc_NZ, 0x009E24
009E1E  F7 8E 67 84    MOVB 0x8467, ZEROS        ; value 6: reverse off
009E22  AF 02          BSET 0xFD04.10
009E24  FA 02 58 3C    JMPS 0x02:0x3C58          ; other values: original behaviour
009E28  FA 02 24 3C    JMPS 0x02:0x3C24          ; value 0: original code at 0x023C24
```

The existing handling of the values 0, 1 and 4 is untouched. Both caves are in the blank area 0x009E00-0x009FFF,
which needs no erase; the two hooks change used bytes and so need the application rewritten. An option could also
ignore the pin entirely.

**Alternative trigger: the gear nibble of CMD 0x13.** Replace the first instruction of 0x024266 (`9A 01 1A C0`,
`JNB 0xFD02.12`) by a jump to a third cave that reads `rx_peek(5) & 0xF0`, compares it with the reverse code, sets or
clears `0x8467`, sets `0xFD04.10`, runs the displaced `JNB` and returns to 0x02426A. The references give reverse as
gear nibble 0x1 (the firmware itself only ever compares 0xB, Park); one bus capture in reverse should confirm it
first. This variant needs no new message on the bus.

## Part B: audio source

### Where the TV sound comes from

- Only `0x01EC6C` writes the TEA6420: output 2 (`0x8468 | 0x843B | 0x20`), then output 1 (`0x8468 | 0x843F`). The
  codes are written by the init `0x01EB4A`, the decision function `0x01EB9E`, job 0x1C sub 0x60 and the output test.
- **Output 1 follows the module's own picture** (tuner or AV, muted without sync lock or while tuning). **Output 2
  follows output 1 only in state `S = 1` with `A` clear**; in every other state it is a fixed non-TV code. So "the
  module switches to TV" is, in the audio matrix, `S` becoming 1.
- The radio side: the audio source is asked of the radio with **CMD 0x4E** (`3B 05 68 4E 01 00` = TV, `00 00` =
  radio, value 4 = navigation announcement). In navigation mode the GT sends it and the module only overhears it; in
  simple mode the module sends it itself as SRC 0x3B (0x01ED04). So the radio switches to TV sound because of that
  frame, and the TEA6420 route follows the same state.
- Which physical source each TEA6420 input carries is still unknown; the patches below do not depend on it.

### The decision function and the bytes sent

`0x01EB6E` (25 callers) returns at once while the settle timer runs (`0x8417 = 1`), otherwise calls `0x01EB9E`, then
in simple mode `0x01ED04` (frame to the radio), and writes the TEA6420 if something changed. `0x01EB9E` computes:

```
out1 code c1 (0x843F) = 2 if V  else  5 if M  else  0           (independent of S and A)
out2 code c2 (0x843B) = c1                     if S == 1 and A == 0      ("TV state")
                      = 1                      else, if B1 == 0 or B0 == 1
                      = 3                      else (B1 == 1, B0 == 0: the bus C variant)
gain  (0x8468)        = 0 (6 dB)  if S == 1 and A == 0 and 0x8418 != 0xC4 and the standard class is not 0 or 3
                      = 0x18 (0 dB) otherwise
```

On every change it first writes output 2 = mute (code 5) with the old output 1, then the new pair. TEA6420 code n =
input n + 1, 5 = mute.

| State | Condition | out2 code -> byte | out1 code -> byte |
|---|---|---|---|
| power-up | before the first refresh | 3 (input 4) -> 0x3B | 5 (mute) -> 0x1D |
| not TV, simple or navigation with B0 | `B1 = 0` or `B0 = 1` | 1 (input 2) -> 0x39 | tuner 0 -> 0x18; AV 2 -> 0x1A; no lock / tuning 5 -> 0x1D |
| not TV, bus C variant | `B1 = 1`, `B0 = 0` | 3 (input 4) -> 0x3B | as above |
| TV, tuner picture | `S = 1`, `A = 0`, not `V`, not `M` | 0 (input 1) -> 0x38 (0x20 with 6 dB) | 0 -> 0x18 (0x00) |
| TV, AV picture | `S = 1`, `A = 0`, `V` | 2 (input 3) -> 0x3A (0x22) | 2 -> 0x1A (0x02) |
| TV, no lock / tuning / camera | `S = 1`, `A = 0`, `M`, not `V` | 5 -> 0x3D (0x25) | 5 -> 0x1D (0x05) |
| output test (job 0x30) | | 4 -> 0x3C | 4 -> 0x1C |

Reading (guess): output 1 is the module's own sound (tuner on input 1, AV on input 3), output 2 is the line towards the
car, which carries the module's sound only in `S = 1` and a fixed pass-through (input 2 or 4) otherwise.

### Every way into `S = 1`

| # | Where | Condition |
|---|---|---|
| 1 | CMD 0x4E, `MOVB RL4,#1` at 0x023C46 | any accepted frame with `data0 & 7 = 1`; with `A` or `0x8416.7` set the settle timer delays the refresh by `(0x8416 & 0x7F) * 2` ticks |
| 2 | bus C relay, 0x01FCE6 | bus C mode: a frame from the slave to 0xBB or 0x68, CMD 0x4E, value 1 |
| 3 | `screen_switch(0x28)`, 0x02BB66 | the TV screen: CMD 0x4F source 1 in simple mode, job 0x1C sub 0x07, and the menu code; also sends `3B 05 BB 4F 11 00` |
| 4 | job 0x1C sub 0x04, 0x02580A / 0x02581E / 0x02582E | req[5] = 2, 3, 4 |
| reset | start-up | `S = 2` in navigation mode, else 0 |

`S` returns to 0 at ignition off, on CMD 0x4E value 0, bus C value 0, CMD 0x47, and several screen exits. `S = 2` comes
from value 4 (CMD 0x4E or bus C), diagnostic sub 0x04 value 1 and 0x02D8A2.

### What the module tells the radio

`0x01ED04`, simple mode only, builds `3B 05 68 4E d0 d1` (template RAM 0x840F) and sends it only when the pair changed:

| `S` | `A` | d0 | d1 |
|---|---|---|---|
| 1 | clear | **1** | 0 |
| 1 | set | `0x8523 \| 4` | `0x8522` |
| 2 | any | `0x8523 \| 4` | `0x8522` |
| 0 | set | `0x8523 \| 4` | `0x8522` |
| 0 | clear | 0 (unchanged on some screens) | 0 |

Whether the radio switches its input on receiving `3B 05 68 4E 01 00` cannot be seen in this firmware (guess: it does;
capture a real exchange first).

### Patch design (P4)

Set 1 is the recommended one; each set can be used alone.

**Set 1: never enter `S = 1`** (six single-byte changes, clear-only). `MOVB RL4,#1` is `E1 18`; changing `18` to `08`
stores 0 instead of 1. The bytes only lose bits, so they can be programmed over the existing flash without an erase
(the loader's `07 02` programs and verifies words; check on a spare chip first).

| Address | Site | Original | Replacement |
|---|---|---|---|
| 0x023C47 | CMD 0x4E value 1 | `18` | `08` |
| 0x01FCE7 | bus C 0x4E value 1 | `18` | `08` |
| 0x02BB67 | `screen_switch(0x28)` | `18` | `08` |
| 0x025809 | job 0x1C sub 0x04, req[5] = 2 | `18` | `08` |
| 0x02581D | job 0x1C sub 0x04, req[5] = 3 | `18` | `08` |
| 0x02582D | job 0x1C sub 0x04, req[5] = 4 | `18` | `08` |

Result: `S` stays 0; output 2 = input 2 (or 4 in the bus C variant) at 0 dB whatever the radio or the menus ask. The
picture, tuner and AV selection are unchanged; the frame to the radio says `0 0`, so the radio is not told that TV
sound is active.

**Set 2: lock `S` inside the decision function** (one instruction, covers every caller including future ones):

| Address | Original | Replacement |
|---|---|---|
| 0x01EBA8 | `F3 F8 4C 84` (`MOVB RL4, 0x844C`) | `E1 08 CC 00` (`MOVB RL4,#0` ; `NOP`) |

`0x844C` keeps its real value for the radio frame and the menus, so the radio is still told `d0 = 1`. Needs a sector
erase.

**Set 3: also silence the module's own sound** (optional):

| Address | Original | Replacement | Effect |
|---|---|---|---|
| 0x01EC0E | `E0 2E` (`MOV R14,#2`, AV) | `E0 5E` (`MOV R14,#5`) | out1 = mute for AV |
| 0x01EC1E | `E0 0E` (`MOV R14,#0`, tuner) | `E0 5E` | out1 = mute for the tuner |

**Set 4: do not announce TV sound to the radio** (simple mode):

| Address | Original | Replacement | Effect |
|---|---|---|---|
| 0x01ED58 | `E1 12` (`MOVB RL1,#1`) | `E1 02` (`MOVB RL1,#0`) | d0 = 0 in the `S = 1` case (clear-only) |
| or 0x01ED04 | `06 F0 F8 FF` (`ADD R0,#0xFFF8`) | `DB 00 CC 00` (`RETS` ; `NOP`) | no `3B -> 68 4E` frame is ever sent (sector erase) |

**Not recommended:** a `RETS` at the entry of 0x01EC6C (the TEA6420 would never be initialised), or removing CMD 0x4E
from the command table at 0x100AE (that also stops the navigation-announcement state the pass-through relies on).

Test order: (1) run the patched image on the bench module with the TEA6420 traffic on bus A captured; (2) send job 0x1C
sub 0x04 values 2 and 3 and a CMD 0x4E value-1 frame; (3) check that output 2 bytes after a refresh are 0x39 / 0x3B and
never 0x38 / 0x3A. Unverified until then: what outputs 1 and 2 feed in the car, and whether the radio reacts to the
0x4E frame.

## The patch phases

| # | Goal | Builds on | Starting point |
|---|---|---|---|
| P1 | Flash read and write over the I-Bus: a host tool that drives the loader commands (`06 02` read, `07 02` write, `1C F2` erase, `1C F0` / `F1` checksum), or own diagnostic jobs in the application | the flash loader; reading is done with job 06 | [Firmware: RAM loader](/sw11/firmware#the-ram-flash-loader), job table 0x12C6C |
| P2 | Reverse camera: an I-Bus toggle for the camera input, ORed with the pin so the wire keeps working; optionally a setting to ignore the pin | Part A | trigger at 0x035406, flag `0xFD04.3`, hooks 0x035410 / 0x023C20, caves 0x009E80 / 0x009E00, test NOP at 0x035414 |
| P3 | PDC distances drawn as an OSD over the reverse-camera picture | P2, the OSD drawing path | see below |
| P4 | Keep the current audio source, no forced switch to TV | Part B | the six `18 -> 08` sites, or 0x01EBA8 |
| P5 | Ignore the BMBT's buttons and knob while the camera shows (NavX patch v15, option 0x127) | P2 | the frame-drop path of `ibus_dispatch` at 0x01DB48, reached from the receive hook (see [I-Bus: CMD 0x48](/sw11/ibus#cmd-0x48-bmbt-buttons-0x0219c0)) |

Rules for all of them: do not touch the boot sector (0x0000-0x3FFF); recompute `1C F0` after a patch (original 0x3F57;
`1C F1` must stay 0xAB66); keep the application header valid; keep `dump-1.bin` as the restore image; items 3, 4 and 6
of the [open items](/sw11/open-items) must be measured before P2 and P4 go to a module, and the loader checksum
replies (item 7) before any flash write.

### P1: flash over the I-Bus

Reading is solved: job 06 mode 2 read the whole flash with the stock firmware running (see
[Reading the flash](/sw11/reading#route-2-over-the-i-bus-with-diagnostic-job-06)). No authentication is needed. Missing:
the write half, i.e. a tool that enters the loader (job 0x11) and drives `1C F2`, `07 02`, `1C F0`, `1C F4`, and a
decision whether to add own commands to the application (job table at 0x12C6C, free space at 0x09D4A) for flash access
without entering the loader. Because the application header is written last (`1C F4`) and the boot sector is never
erased by `1C F2`, an interrupted write should leave the module starting in the loader, ready for another try (guess,
from the command order).

### P3: PDC overlay

PDC data from the navx emulator model, with frames taken from BlueBus, **not checked on a car**:

- The PDC module is I-Bus address 0x60.
- On / off: `60 .. BF 07 <0|1>` (broadcast, command 0x07).
- Distances: command `A0` followed by 8 distances in cm, front FL, FCL, FCR, FR, then the four rear sensors; 0xFF = no
  reading. Sent on change, or as the answer to a `1B` request.

What the TV firmware needs:

1. The receive filter (0x02B62E) tests DST. The `07` broadcast to 0xBF already passes, but the `A0` distance frame
   answers a `3F 03 60 1B` request and goes to DST 0x3F, which is dropped: DST 0x3F with SRC 0x60 has to be added.
2. Someone has to send the `1B` request while the camera picture is on (the module itself, or another device).
3. Handlers for `07` and `A0` (in the command table at 0x10084, or a hook in `ibus_dispatch` 0x01D9CC).
4. An overlay drawn while `0xFD04.3` is set, with code in the free space at 0x09D4A-0x0FFFF; the navx-firmware's PDC
   screen layout could be reused.

### Where the patch options are stored

Own options (camera toggle, keep audio source, PDC on / off) go into EEPROM ids outside both checksum ranges and the
settings table, read once at start-up, with 0xFF = "not set, stock behaviour". Details and the free ids are on
[Diagnostic jobs](/sw11/diagnosis#where-own-options-can-go). Read the module's whole EEPROM before choosing ids.

### Running own code from RAM

For experiments before any flash write (nothing tested):

- Code can run from RAM on this board: the stock loader itself is copied to RAM 0xC500 and runs there.
- Upload with job 0x07 mode 5, check with job 0x06 mode 5.
- Start: the firmware has no "call address" job. Candidates that need only RAM writes are the far pointers the
  firmware calls through: the software-timer lists at RAM 0xC6CC and 0xC726, and the UI handler table pointers at
  0x8486 / 0x848A used by the knob and key dispatcher 0x0207DE. A timer entry pointing at the uploaded code would call
  it from the main loop. The exact entry layout and a RAM range the firmware never uses must be taken from the listing
  first. (The command-table pointer at 0x8400 is reloaded on every dispatch, so it cannot be redirected.)
- Risks: a wrong pointer crashes the application until the next reset; nothing persistent is touched as long as the
  code does not call `cfg_write` or the loader. Keep bus B traffic short; the main loop draws at the same time.
- A cleaner entry would be a new diagnostic job "call far address" in the job table, which needs a flash write and
  belongs to the patch phase.
