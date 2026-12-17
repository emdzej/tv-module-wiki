# Camera and audio source

Two decisions meet in the same code: when the reverse-camera picture shows, and the forced switch of the car's audio
source to TV sound. This page describes where both are made.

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

### The AV input over diagnostics

Job 0x1C sub 0x04 value 3 plus sub 0x03 shows the S-VHS AV input, which is the same picture path as the camera mode
with the default coding 3 (TDA register 0 = 0xF3 in both). It does not set `0xFD04.3`.

1. `3F 05 ED 1C 04 03 CC`: `S = 1`, `0xBD44 = 2`, `V` set, audio refresh (both TEA6420 outputs = code 2).
2. `3F 07 ED 1C 03 01 00 04 CF`: `screen_set_mode(1, 0)` with `0xBD48 = 4`; with `V` set TDA register 0 becomes 0xF3.

Restore with `... 1C 04 02` and then `... 1C 03 01 00 04`. `V` is saved with the settings (EEPROM id 1 bit 1), so a
power cycle after this sequence can leave the module in AV mode (from the code paths, not tested). The picture is not
tied to any pin; this is a bench fallback, not a reverse-gear function.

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
- Which physical source each TEA6420 input carries is still unknown.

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
