# I-Bus command handlers (flash table 0x10084)

Source: `full.asm`, `DISASSEMBLY.md` sections 3, 6, 9-11, `handlers.md`. Facts come from the listing. Anything marked **(guess)** is my interpretation. Sub-calls are followed one level deep; deeper ones are named as "not followed".

## Conventions used below

- Frame bytes: `rx_peek(i)`: 0 = SRC, 1 = LEN, 2 = DST, 3 = CMD, 4.. = data. So "data0" = `rx_peek(4)`, "data1" = `rx_peek(5)`. `rx_peek(i)` is called with `R8 = i`, result in RL4.
- RAM variables are written as the operand in the listing, for example `0x8447`. Physical address = `0xC000 + (operand & 0x3FFF)`, so `0x8447` is at 0xC447. `0xBD47` is the same byte as `0xFD47` (DPP2 = 3 maps 0xBD47 to 0xFD47), so `0xBD44/47/48/49` are aliases of `0xFD44/47/48/49`.
- `0xFDxx.n` is bit n of the bit-addressable word at 0xFDxx (as printed by the disassembler).
- Far pointers passed to `ibus_send_frame` (0x01DB58) are `R8 = offset (14 bit)`, `R9 = DPP page`. `R9 = 4` with `R8 = 0x2C20` means flash `0x12C20`. `R9 = 3` means RAM at 0xC000 + offset. `R9 = 6, R8 = 0x385C` means flash `0x1B85C`.
- The send routine fills in the XOR byte, so templates carry a zero in the checksum position.
- Handlers are entered through the trampoline from `ibus_dispatch`. The frame is dropped after the handler returns. Handlers read the frame only through `rx_peek`, so no handler consumes the frame itself.

## Frame templates in flash (the module sends these)

All start with SRC = 0xED (the module's own address, see section 9 of DISASSEMBLY.md). Bytes below are `SRC LEN DST CMD data...` (checksum omitted). They are read from flash 0x12C20-0x12C5F and 0x1B85C.

| Pointer (R8, R9=4) | Flash | Frame | Reading |
|---|---|---|---|
| 0x2C20 and 0x2C38 | 0x12C20, 0x12C38 | `ED 03 80 10` | to 0x80, CMD 0x10. (guess) "ignition status request" to the instrument cluster |
| 0x2C3D | 0x12C3D | `ED 03 80 12` | to 0x80, CMD 0x12. (guess) "IKE sensor status request" |
| 0x2C57 | 0x12C57 | `ED 03 F0 01` | to 0xF0, CMD 0x01. (guess) device status request to the BMBT |
| 0x2C42 | 0x12C42 | `ED 05 F0 4F 12 02` | to 0xF0, CMD 0x4F, data 12 02 |
| 0x2C49 | 0x12C49 | `ED 05 F0 4F 12 01` | to 0xF0, CMD 0x4F, data 12 01 |
| 0x2C50 | 0x12C50 | `ED 05 F0 4F 12 11` | to 0xF0, CMD 0x4F, data 12 11 |
| 0x182B | 0x1182B | `ED 05 80 41 01 01` | to 0x80, CMD 0x41. (guess) OBC data request, field 01 (time) |
| 0x1832 | 0x11832 | `ED 05 80 41 1B 02` | to 0x80, CMD 0x41, field 1B |
| (0x2C5C) | 0x12C5C | `ED 05 80 41 02 01` | to 0x80, CMD 0x41, field 02 (date). Not used by the handlers here. |
| R9=6, 0x385C | 0x1B85C | `ED 03 80 10` | same as 0x2C20 |
| R9=6, 0x3862 | 0x1B862 | `80 04 FF 11 00` | SRC 0x80, broadcast, CMD 0x11, data 00. Used as an AFC0 payload, see CMD 0x47. |

RAM templates (initialised from flash 0x37000 table, copied at start-up):

| RAM | Bytes | Used by |
|---|---|---|
| 0x84B8 (6 bytes) | `ED 04 FF 02 00 xx` | CMD 0x01 reply |
| 0x84BE (7 bytes) | `ED 05 F0 4F 00 00 xx` | CMD 0x02 reply |
| 0x84C5 (7 bytes) | `3B 05 F0 4F 00 00 xx` | not used by the handlers here |
| 0x8501 (7 bytes) | not read | copied by 0x02CD78 (sender used by CMD 0x47 and via 0x02BB1A) |

The request and reply pairs 0x01/0x02, 0x10/0x11, 0x12/0x13 and 0x41/0x24 line up with the usual BMW table. This is the main evidence behind the guessed names below.

## Overview table

| CMD | Handler | One-line summary |
|---|---|---|
| 0x18 | 0x0241F6 | "Vehicle moving" flag from data0 (speed), pushes a byte to I2C device 0x70, may ask IKE for ignition status |
| 0x01 | 0x0246B0 | Answers with a 6-byte "ready" frame addressed to the sender, only if DST = 0xED |
| 0x02 | 0x0246F8 | Reacts to a ready message from radio (0x68) or BMBT (0xF0); BMBT variant bits can trigger a reset |
| 0x11 | 0x0242A0 | Ignition status: drives the module power state `0x8447` (0/1/2) and start-up/shut-down |
| 0x48 | 0x0219C0 | BMBT button: knob press and hold/release, one special key toggles flag `0xFD04.5` |
| 0x49 | 0x021946 | BMBT knob turn: step count and direction fed to a UI dispatcher |
| 0x4F | 0x023B4A | Monitor/video control message: selects a screen/mode through `0x023C5E` |
| 0x4E | 0x023C10 | Sets `0x844C` (0, 1, 2) from data0 bits 0-2 |
| 0x15 | 0x021BFA | Mode select with table lookup; can set or clear `0xBD47.4` and reset |
| 0x23, 0x24, default | 0x021AB8 | Text from SRC 0x80: time (field 1) and date (field 2) to the OSD |
| 0x2A | 0x021CC6 | Sets `0x8496` (1, 2, 3) from data1 bits 5 and 3 |
| 0x13 | 0x024266 | Sensor status: sets or clears `0xFD04.0`, updates the video lock flags |
| 0x47 | 0x0355C8 | Data0 bit 1 on or off: enters or leaves an OSD/overlay state, sends several frames |
| 0x05 | 0x026D1E | Answers a request with a 19-byte (LEN 0x13) frame holding stored config bytes |
| 0x5B | 0x024890 | Sets `0xFD00.13` from data0 bit 0 (only from SRC 0xD0) |
| 0x4A | 0x024034 | Status byte switch: sets `0xFD00.1`, `0xFD00.2` and a 2-bit field in `0x8475` |
| 0x4B | 0x0240C8 | Same targets as 0x4A, other message layouts |

## Message names, cross-checked (2026-12-08)

Sources: the public I-Bus notes in `~/navx-bench/ref/wilhelm-docs` (`W`), the NavCoder decompile in `~/Downloads/NavCoderDecomp` (`N`, message decoder `ibus.bas`, TV coding form `TV.frm`) and BlueBus (`B`). "Fits" means the data values tested by the handler are the values the reference lists. None of this is checked on a car.

| CMD | Name in the references | What fits | Result for the firmware |
|---|---|---|---|
| 0x01 / 0x02 | Ping / Pong, module announce (W `common/02.md`) | The BMBT announce carries its variant in data0 bits 7-3: `0x00` = 4:3, `0x30` = 16:9 tape, `0x70` = 16:9 CD, `0xB0` = 16:9 MD. The handler tests `data0 & 0x30` and bit 0 (announce) | `0xFD08.4` = "16:9 monitor" (both bits set), `0xBD47.3` = "monitor is not the plain 4:3 one". The reboot in CMD 0x02 is the monitor-type change. W also shows the module's own announce `ED 04 FF 02 01` and pong `ED 04 3B 02 00` |
| 0x05 / 0x06 | BMBT / Video Module service-mode request and reply (W `gt/05.md`, `vid/06.md`) | `3B 04 ED 05 00` = "ident request" for the GT's service-mode version page; the reply is `ED 13 3B 06` + ident | CMD 0x05 is the service-mode version request. Ident layout: see `diag_jobs.md` job 0x00 |
| 0x13 | IKE sensors (W `ike/13.md`) | data0 bit 0 = handbrake engaged, data1 bit 0 = engine running, data1 high nibble = gear, `0xB` = Park, **`0x1` = Reverse**, `0x7` = Neutral, `0x8` = Drive | `0xFD04.0` ("picture allowed") = engine not running, or handbrake on, or gear in Park. Closes the reverse-gear value (OPEN_ITEMS 6) |
| 0x15 | Language and region (W `ike/15.md`), cluster broadcast `80 07 BF 15 ..` | data0 low nibble = language 0 DE, 1 GB, 2 US, 3 IT, 4 ES, 5 JP, 6 FR, 7 CA, 8 Golf; high nibble = cluster type: `0x0` high (E38/E39/E53), `0x3` low, `0x4`/`0x6`/`0xF` E46, `0xA` E85/E83 | The table at 0x11698 maps the bus language to the module's own index 0 DE, 1 EN, 2 FR, 3 IT, 4 ES (the order of the five-language text tables); JP, CA and Golf fall back to EN. `0x8498` = OSD language. `0xBD47.4` = "E46-type cluster" (set for 4, 6, F; cleared for 0-3 and 5) |
| 0x18 | Speed / RPM | as before | unchanged |
| 0x2A | OBC status (W `ike/2a.md`), `80 05 E7 2A b1 b2` | byte 2 bit 5 = aux heating on, bit 3 = aux ventilation on | `0x8496` = 1 none, 2 aux heating, 3 aux ventilation (an indicator in the OSD, the BMBT lamp of the same function) |
| 0x47 | BMBT soft buttons (W `bmbt/47.md`), also sent directly to the Video Module | data0 bits 0-1 are the over-temperature status. N decodes bit 0 as `Video_Module_Over_Temperature` and bit 1 as `LCD_Over_Temperature`. The handler reads only bit 1 | CMD 0x47 bit 1 = **monitor (LCD) over-temperature**: `0x8460 = 2` is "monitor over temperature". On set the module hands the picture back to the GT (no-GT mode: `3B 05 BB 4F 12 00` and `3B 05 F0 4F 12 01`; GT mode: keys blocked with `0xFD06.5`, `ED 04 3B 47 02` on bus C). On clear, no-GT mode resets the audio state to radio (`0x844C = 0`, which sends `4E 00`). data1 (INFO / SELECT) is not read |
| 0x48 | BMBT buttons (W `bmbt/48.md`) | 0x05 = navigation dial press, **0x07 = "Clock"** button, 0x34 = MENU | Key 7 toggles `0xFD04.5` = "clock shown in the TV picture" (N: coding option "Show TV clock"); the `41 01 01` request is the time for it |
| 0x4A | BMBT tape / LED control, radio to BMBT (W `bmbt/4a.md`) | `00` = radio LED off (radio off), `FF` = LED on (radio on), `40` = eject, `41` = execute/play, `48` = mode change, `5D`/`5E`/`5F` = Dolby B / C / off | `0xFD00.1` = radio on, `0xFD00.2` = tape playing, `0x8475` bits 0-1 = Dolby 1 B, 2 C, 0 off. The module only listens (frames from 0x68 to 0xF0 pass the DST filter) |
| 0x4B | BMBT tape status, BMBT to radio (W `bmbt/4b.md`) | `05` = no tape; `06 xx` = tape in, `81` Dolby off, `82` Dolby C, `84` Dolby B, `30` transport neutral | same three variables as 0x4A |
| 0x4E | Radio source / navigation volume (W `rad/4e.md`, N "Audio source selection") | `3B 05 68 4E 01 00` = source TV, `.. 00 00` = source radio, `7F 05 68 4E x4/xC 00` = navigation announcement with volume | `0x844C` (`S`) = audio source asked of the radio: 0 radio, 1 TV, 2 navigation announcement. The module overhears the GT's frame; in simple mode it sends the same frame itself as SRC 0x3B (RAM templates from flash 0x37004 and 0x37010, and the canned `3B 05 68 4E 01 00` of diagnostic job 0x30 at 0x12CD3) |
| 0x4F | To the Video Module: source select, `3B 05 BB 4F ss 00` (W `vid/4f.md`). To the BMBT: monitor control, `ED 05 F0 4F d0 d1` (W `bmbt/4f.md`) | source 1 = TV, 2 = GT picture, 0 = navigation GT. Monitor control d0: bits 0-1 source, bit 4 power; d1: bits 0-1 encoding (1 NTSC, 2 PAL), bits 4-5 aspect (0 = 4:3, 1 = 16:9, 3 = zoom) | see "0x023C5E" below. The templates `4F 12 01`, `12 02`, `12 11` are "monitor on, GT picture" with NTSC 4:3, PAL 4:3, NTSC 16:9 |
| 0x5B | Cluster indicators from the light module 0xD0 (W `lcm/5b.md`) | data0 bit 0 = parking lights on | `0xFD00.13` = lights on, the night picture profile |

Device addresses seen in the code (W `address.md`): 0x3B GT, 0x50 MFL, 0x60 PDC, 0x68 radio, 0x7F navigation, 0x80 IKE, 0xBB "TV / navigation (Japan)" (the address the GT uses for `4F` source select), 0xBF global broadcast, 0xC0 MID, 0xC8 telephone, 0xD0 LCM, 0xE7 displays multicast, 0xE8 RLS, 0xED video module, 0xF0 BMBT, 0xFF local broadcast. **0x1C is not in the wilhelm-docs address table or the BlueBus device list** (NavCoder's device table was not searched for it). From the code it is a device that sends `4F` monitor control to the BMBT and whose data1 (encoding and aspect) the module repeats for source 9, so it is a second picture source on the same monitor (guess: a later navigation or video unit).

### Receive filter: it tests DST, not SRC

`ibus_rx_byte` (0x02B62E) counts the byte index in 0x8440 (incremented first): index 1 = SRC (resets the XOR accumulator), index 2 = LEN (stored as the remaining count), **index 3 = DST, and the address list is compared with this byte**. A frame is kept when DST is 0xED, 0xFF, 0xBF, 0xE7, 0x7F, 0xBB or 0x3B; or DST 0x80 with SRC 0xC8; DST 0xC8 with SRC 0x50; DST 0x68 with SRC 0xF0; DST 0xF0 with SRC 0x68 or 0x1C; and, only when `0xBD47.0` is set, DST 0x68 from any SRC. Everything else is dropped (`0xFD04.14`).

Consequences:

- Any sender is accepted when the frame goes to 0xED or to a broadcast address. The 0x4A/0x4B/0x4E listening above works through the DST 0xF0 / 0x68 special cases, and the GT's `3B 05 68 4E` is only seen when `0xBD47.0` is set.
- PDC: the on/off frame `60 .. BF 07 x` passes. The distance frame `60 .. 3F A0 ..` is the answer to a `3F 03 60 1B` request, so its DST is 0x3F and it is dropped.

### 0x023C5E `screen_set_mode(R8 = source code, R9)` (read in full)

R8 is the data0 of a `4F` source frame; the low nibble selects the case. A call with the code already in `0xFD49` returns at once unless the nibble is 1.

| Nibble | Reference meaning | What the function does |
|---|---|---|
| 1 | TV | starts a 0x1770-tick timer (callback 0x024978), keeps or picks the TV sub-state in `0xBD48` (4 or 5 by `0xFD02.4`, 6, 7, or 8 by `0xBD47.3`), `0xBD44 = 2` (TV user interface active), `0x029396(sub-state)`, draws the TV screen, shows the clock if `0xFD04.5`, `0x01E78A(1)`, restores the volume byte `0x8481`, sends the monitor frame (0x023EE0) |
| 4 | not in the references | `0x01E78A(3)`, `0x029396(0x0C)`, `0x01F062(5)`: an external picture without the TV user interface |
| 2, 8, 9 | 2 = GT picture; 8 and 9 not in the references | leaves the TV: `0x028DC2`, cancels the timer. Navigation mode with `0xBD47.0` set, or with it clear and `0xFD00.8` set: `0x01E78A(3)`, `0x029396(1 or 3)`, `0xBD44 = 1`. Otherwise `0x01E78A(0)`, `0x029396(0 or 2)`, `0xBD44 = 1` |

Common exit: in simple mode the monitor frame is sent (0x023EE0), then `0x01EB6E` (audio refresh), and if the module is on and the camera flag `0xFD04.3` is set, `0x035444(1)` re-enters the camera picture.

0x023EE0(R8 = index 0-15) builds the monitor-control frame from the template at 0x84C5: data0 = `0x12C10[index]` with bit 4 (power) forced to the power state (`0x8447 != 0`), data1 = `0x12C00[index]`. On a 16:9 monitor (`0xFD08.4`) bit 4 (16:9) or bits 4-5 (zoom) are ORed in from the user's aspect setting (`0x84A3`, or `0x8490` in AV mode; 1 = 16:9, 2 = zoom). For source 9 data1 is replaced by `0x844B`, the value overheard from 0x1C. The tables:

    0x12C00 (data1): 01 01 02 02 02 02 01 01 02 02 01 02 01 02 02 01
    0x12C10 (data0): 12 12 12 12 11 11 11 11 11 18 18 14 14 11 11 11

So indexes 0-3 are "GT picture" (NTSC for 0, 1; PAL for 2, 3) and 4-8 are "TV" (PAL for 4, 5, 8; NTSC for 6, 7), which matches the `0xBD48` values 4-8 used for nibble 1.

So `0xBD44`: 1 = GT picture passed through, 2 = TV user interface. `0xFD49` = last source code received. `0x01E78A` modes: 0 = GT pass-through, 1 = TV, 3 = external picture.

## Shared helper behaviour (read once, used below)

| Function | What the code does | Notes |
|---|---|---|
| 0x02B864 `rx_peek(i)` | byte i of the oldest frame | known |
| 0x01DB58 `ibus_send_frame(R8:R9)` | sends the frame at the far pointer | known; LEN comes from byte 1 of the frame |
| 0x0241DA | If `0xFD04.13` clear and `0xFD04.0` set and `0xFD02.9` clear: clear `0xFD04.15` and `0xFD06.13`. Else if `0xFD04.15` is clear: set it and clear `0xFD06.13`. | Looks like a "video lock" evaluation. (guess) `0xFD04.15` = picture blocked, `0xFD04.13` = vehicle moving, `0xFD04.0` = safe/parked |
| 0x01F106 (timer start) | Walks a table at 0xC6CC (4 bytes per entry, far callback pointer) and adds an entry: callback `R8:R9`, tick count `R10`, two byte arguments `R11`, `R12`. Returns 5 if the same callback exists. | (guess) software timer. The caller list suggests one-shot timers. |
| 0x01F1C6 (timer cancel) | Removes the entry whose callback equals `R8:R9` and shifts the table down. | Same table. (guess) |
| 0x01EEF0 / 0x01EF98 | Same pair for a second table at 0xC726. | (guess) second timer list |
| 0x02ABAE | Packs flag bits (`0xFD00.1/.2/.7/.9`, `0xFD02.0`, `0xFD04.5`, `0xFD06.0/.1`, `0xFD08.4` and more) into bytes `0x843D`, `0x8474`, `0x8475`, `0x8476`, then calls 0x02A44C and 0x02A764. | DISASSEMBLY.md section 10 says 0x02A44C is the matching write of the stored config (guess: I2C EEPROM). So 0x02ABAE is "save settings". Every `ABAE` call before `SRST` stores the new mode first. |
| 0x023C5E(R8, R9) | Big state function (225 insns, not followed beyond its head). Takes a target code in R8 and a parameter in R9. Compares R8 with `0xFD49`, switches on `R8 & 0xF` with cases 1, 2, 4, 8, 9, writes `0xBD44`, `0xBD48`, `0xFD49`. | Name suggestion (guess): `screen_set_mode`. |
| 0x02BBD4(R8) | 73 callers, not followed. Called with a code (0xD, 7, or the CMD data). | |
| 0x02BB1A(R8) | Switches on R8: 0x28, 0x29, other. 0x28 and 0x29 cancel the timer at 0x037F7E, call 0x023C5E and `0x02CD78` (sender) and set `0x851F` to 0x27 or 0x29. The default calls `0x023C5E(2,0)` and `0x02BBD4(R8)`. | `0x851F` looks like a "current screen id" (guess). |
| 0x02CD78(R8=src, R9=dst, R10, R11) | Builds a frame from the template at 0x8501 with `[0]=R8`, `[1]=5`, `[2]=R9`, data0 = R10, data1 = R11. For R9 = 0xF0 it caches R10 in `0x8472` and R11 in `0x846F` and sends (if not blocked by `0xFD04.3` or `0x8447 = 0`). | So `0x8472`/`0x846F` hold the last data bytes of a CMD 0x4F frame to the BMBT. R9 = 0xBB branch not followed. |
| 0x0207DE(R8) | UI event dispatch. If `0xBD44 = 2`: calls 0x020832 (which loads `0xFCCA` from a table at 0x08CD indexed by `0x849A`), then reads a table pointer at `0x848A:0x848C`, indexes it with `0xFCCA * 13 + 5 + R8`, uses that byte as an index into a far-pointer table at `0x8486:0x8488` (4 bytes each) and calls the result through the trampoline. | R8 = event number. Used with 0/1 (knob left/right), 2, 3 (press, hold). (guess) page-based event handler tables |
| 0x0200B2(R8, R9) and 0x020000 | 0x0200B2: I2C bus A start, write byte R8, if acknowledged write byte R9, stop (primitives 0x01DBDC, 0x01DE10, 0x01E0B8). 0x020000 calls it as `(0x70, 0x845C OR 0x847E)` up to 5 times until it returns 0. | I2C device write address 0x70 (guess: PCF8574A port expander controlling TV chip lines; unproven). |
| 0x01EB6E | If `0x8417 = 1` return. Else calls 0x01EB9E; depending on its result and `0xBD47.1` calls 0x01ED04 and 0x01EC6C. | Not followed further. Name guess: "monitor input refresh". |
| 0x01EE04 | Sets `0x8417 = 1` and starts a timer (callback 0x01EDEE, ticks `(0x8416 & 0x7F) * 2`, args 0x0A, 0x1E). | (guess) 0x8417 = "pending timer" |
| 0x0218F8 | If `0x8447 != 0` and `0xFD06.10` set: clear it and run a clean-up; if `0x8447 = 0` and bit clear: set `0xFD06.10`, run 0x02101E, start timer 0x02101E, send template 0x1832 (`ED 05 80 41 1B 02`), store `0x8432` into `0x849D`. | `0xFD06.10` = "OBC data request active" (guess) |
| 0x024148 | If `0xFD08.4` set: start a timer (callback 0x024164, ticks 0x12C, args 6, 0x21). | |
| 0x027EA4 | Optional clear of 0xCAB1/0xCAB2 low nibble, then walks a table at flash 0x12E82 (8-byte records, end 0xFF) calling 0x027018 for each. | (guess) resets a set of display/chip registers to defaults |
| 0x01BFBE | Returns byte `0x8432`. | `0x8432` is also the T4 counter per DISASSEMBLY.md section 6. Callers copy it into `0x8497` or `0x849D`. (guess) a free-running tick used as a timestamp |

## Mode flags used by several handlers

| Variable | Evidence | Meaning |
|---|---|---|
| `0xBD47` bit 0 | tests in 0x11, 0x15, 0x47, 0x23, 0x4F, dispatcher | mode flag A. In CMD 0x11 it chooses the "ignition off" shut-down style. Low 2 bits are reloaded from `0x8443 & 3` at ignition off (CMD 0x11). |
| `0xBD47` bit 1 | tests in 0x11, 0x15, 0x47, 0x23, 0x18, 0x4F, 0x4A, 0x02 | mode flag B. Set: module follows the full "navigation" path in CMD 0x11/0x4F/0x47. Clear: simple path. |
| `0xBD47` bit 3 (0x08) | 0x02, 0x11 | set or cleared by CMD 0x02 from the BMBT, followed by `SRST`. Selects which 4F template is sent (0x2C49 if set, 0x2C42 if clear, when `0xFD08.4` is clear). |
| `0xBD47` bit 4 (0x10) | 0x15 | set, cleared and followed by `SRST` in CMD 0x15. |
| `0xBD47` bit 6 (0x40) | 0x02, 0x15 | when set, CMD 0x15 ignores its mode change and CMD 0x02 skips its BMBT variant logic. |
| `0xFD08.4` | 0x02, 0x11, 0x2ABAE | stored in `0x843D.7` by 0x02ABAE. Chooses the 4F data byte 0x11 (set) over 0x01 or 0x02. |

Whether these bits survive `SRST` is not proven. The code relies on it (it sets bits, saves with 0x02ABAE, then resets). Whether the saved copy or the RAM copy is used after reset is not known.

---

## CMD 0x18 (0x0241F6) `ibus_cmd_18`

**Reads:** `rx_peek(4)` (data0) only for "zero / non-zero". No SRC or DST test.

**State:**

| Variable | Change |
|---|---|
| `0x847E` | bit 5 (0x20) cleared when data0 = 0, set when non-zero (see conditions) |
| `0xFD04.13` | cleared when stopped (if `0xFD02.0` clear), set when moving (if `0xFD02.0` clear) |
| `0xFD04.15`, `0xFD06.13` | through `0x0241DA` |

**Logic:**

1. If data0 = 0, or `0x8447` is 0 or 1: stopped branch. Clear `0x847E.5`, call `0x020000`, and if `0xFD02.0` is clear and `0xFD04.13` is set: clear `0xFD04.13` and call `0x0241DA`.
2. Else (data0 non-zero and `0x8447 = 2`): moving branch. Set `0x847E.5`, call `0x020000`, and if `0xFD02.0` is clear and `0xFD04.13` is clear: set it and call `0x0241DA`.
3. Tail: if `0xBD47.1` is clear and `0x8447 != 2`, send the template at 0x12C20 (`ED 03 80 10`).

**Output:** I2C device 0x70 gets `0x845C | 0x847E` (up to 5 tries); frame 0x10 to the instrument cluster (step 3).

**Explanation:** the byte is a speed value. Zero means standing, non-zero means moving. The module lets the TV picture be blocked while driving. The write to device 0x70 pushes the new "moving" bit to hardware. Step 3 asks the cluster for the ignition state when the module does not yet know the power state.

**Mapping:** (guess) CMD 0x18 "speed/RPM" from the instrument cluster. Only data0 (speed) is used; RPM (data1) is not read.

---

## CMD 0x01 (0x0246B0) `ibus_cmd_01`

**Reads:** `rx_peek(2)` (DST) must be 0xED; `rx_peek(0)` (SRC).

**State:** none.

**Output:** copies the 6-byte template at 0x84B8 (`ED 04 FF 02 00 xx`) to the stack, replaces byte 2 (DST) with the sender's address, and sends it through `ibus_send_frame`. So the reply is `ED 04 <sender> 02 00 <xor>`.

**Explanation:** a request for module status is answered with "ready". Condition: only frames addressed to 0xED.

**Mapping:** (guess, strong) "device status request" (0x01) answered by "device status ready" (0x02, data 00).

---

## CMD 0x02 (0x0246F8) `ibus_cmd_02`

**Reads:** `rx_peek(4)` (data0, kept in R13) and `rx_peek(0)` (SRC). Only SRC 0x68 and 0xF0 are handled; all others return.

**Branch SRC = 0x68 (radio, per usual address table) (guess):**

- If `0xFD04.4` is set: return.
- If `0x8447 = 0`: send template 0x12C38 (`ED 03 80 10`, ignition status request).
- If data0 bit 0 is set: call `0x01EDA4`. This routine was not read.

**Branch SRC = 0xF0 (BMBT, guess), only when `0xBD47.6` is clear:**

| data0 & 0x30 | Condition | Action |
|---|---|---|
| 0x00 | `0xBD47.3` set, or `0x843D.7` set | clear `0xBD47.3` and `0xFD08.4`, save (0x02ABAE), `SRST` |
| 0x30 | `0xBD47.3` clear, or `0x843D.7` clear | set `0xBD47.3` and `0xFD08.4`, save, `SRST` |
| 0x10 or 0x20 | `0xBD47.3` clear, or `0x843D.7` set | set `0xBD47.3`, clear `0xFD08.4`, save, `SRST` |

If the condition does not hold, nothing is changed and execution continues with the next part. So the module reboots when the BMBT's reported type bits (data0 bits 4-5) differ from the stored setting. (guess) This tells the module which monitor type is attached; the 4F frames it sends later depend on it.

Then, if data0 bit 0 is set and the mode flags allow it (`0xBD47.1` and `0xBD47.0` both set require `0xFD49 = 1`; skipped if `0x8472 = 0xFF`), it re-sends the last monitor-control message:

- `0x8472 = 2` and `0xBD47.1` clear: frame `3B 04 ?? ?? 02 xx` from the template (bytes 2, 3 from the RAM template at 0x84BE).
- `0xFD04.3` clear: template `ED 05 F0 4F <0x8472> <0x846F>`.
- `0xFD04.3` set: `ED 05 F0 4F 11 02` (if `0xFD02.14` set) or `... 11 01` (clear); bit 4 of the last byte is ORed in when `0xFD08.4` is set.

**State:** `0xBD47.3`, `0xFD08.4` and a reset. The reset (`SRST` at 0x024762, 0x024786, 0x0247AC) is by software, not by hardware.

**Explanation:** a "ready" message from the monitor/radio. The module reacts so that the monitor receives the current video-control state again after it has restarted. A change in BMBT type bits causes a stored-mode update and a reboot.

**Mapping:** (guess) "device status ready" (0x02). Not proven: which bits of data0 the BMBT really sets.

---

## CMD 0x11 (0x0242A0) `ibus_cmd_11`

**Reads:** `rx_peek(4)` (data0). SRC and DST are not tested. Old state `0x8447` is kept in R14.

**Normalisation:** data0 >= 4 becomes 7; data0 in 2..3 becomes 3; 0 and 1 stay. So the value n is one of 0, 1, 3, 7.

**State changed:**

| Variable | Meaning in this handler |
|---|---|
| `0x8447` | power/ignition state of the module: 0, 1, 2. Written by this handler only (in the code read here). |
| `0x8472`, `0x846F` | last data bytes of the 4F frame sent: `0x8472 = 0x12`; `0x846F` = 0x11, 0x01 or 0x02 |
| `0x8496` | set to 1 when state goes up (before a 0x18F8 call) |
| `0x8448`, `0x8460`, `0x844C` | cleared at ignition off |
| `0xFD04.10` | set on every state change (look: "state changed, needs redraw") (guess) |
| `0xFD04.15`, `0xFD04.13`, `0xFD06.13`, `0xFD06.10`, `0xFD06.5`, `0xFD00.8`, `0xFD06.10` | video-lock and OSD flags, cleared or set as described below |
| `0xFD49` | set to 0xFF (screen "none") at ignition off in the navigation path |
| `0xBD47` low 2 bits | reloaded from `0x8443 & 3` at ignition off in the navigation path, followed by `SRST` if they differ |

**Early exit (no change):** n = 0 and `0x8447 = 0`; n = 1 and `0x8447 = 1`; n = 3 or 7 and `0x8447 = 2`.

**Path A, `0xBD47.1` set (navigation mode):**

- n = 1 or 3/7: if `0x8447 = 0`, send the 4F frame to the BMBT: template 0x2C50 (`12 11`, `0x846F = 0x11`) when `0xFD08.4` is set, else template 0x2C49 (`12 01`, `0x846F = 1`); set `0x8472 = 0x12`, set `0xFD04.10`, call 0x024148. Then `0x8447 := 1` (n = 1) or `2` (n = 3/7). Update `0xFD04.15`/`0xFD06.13` from `0xFD02.12`/`0xFD02.9`. If `0xBD47.0` is clear: `0x8496 = 1`, set `0xFD06.10` around a call to `0x0218F8`, and if the old state was 0 start a timer (callback 0x02495C, 0x1770 ticks). Finally, if `0xFD02.12` is set and `0xFD02.13` is clear, send template 0x2C3D (`ED 03 80 12`).
- n = 0: clear the two bytes at 0xCAB1/0xCAB2 (high nibble kept), call 0x027EA4, `0x8447 = 0`, set `0xFD04.10`, cancel the timer with callback 0x024164. If `0xBD47.0` is set: call `0x023C5E(2,0)`, compare `0x8443 & 3` with `0xBD47 & 3`; when they differ, copy and `SRST`. Otherwise (and when they match): clear `0xFD00.8`, `0xFD06.10`, call 0x0218F8 and 0x02C57C, `0xFD49 = 0xFF`, `0x023C5E(2,0)`, 0x02C4B8. Then clear `0xFD04.15`, `0xFD06.13`, `0xFD04.13`, `0x8460`, `0x8448`, `0xFD06.5`, call 0x02ABAE.

**Path B, `0xBD47.1` clear (simple mode):**

- n = 3 or 7 (data0 >= 2 bit): if `0x8447 = 0`, send the same 4F frame. In this path the choice is: `0xFD08.4` set: 0x2C50 (`0x846F = 0x11`); else `0xBD47.3` set: 0x2C49; else 0x2C42 (`0x846F = 2`). Then `0x8472 = 0x12`, `0x8496 = 1`, `0x8447 = 1`, run 0x0218F8, `0x8460 = 0`, call 0x024148. Then flags as in A. `0x8447 := 2`.
- n = 1: call `0x01EB6E`. If `0x8447 = 1` return; same frame logic as above for state 0, then `0x8447 = 1`.
- n = 0: if `0x8447 != 0`: `0x8447 = 0`, cancel timer 0x024164, clear `0x8448`, `0xFD06.5`, `0xFD04.15`, `0xFD06.13`, `0x844C`, call 0x01ED04, 0x0218F8, 0x02ABAE.

**Output:** the 4F frames above; the 0x12 request (0x2C3D); OBC time request through 0x0218F8 (template 0x1832).

**Explanation:** the ignition message drives the module between three power states: 0 = off, 1 = accessory (partial on), 2 = full on. On the first power-up the module tells the BMBT which input to show (CMD 0x4F) and asks the cluster for sensor and OBC data. On power-off it saves settings, clears state and, in navigation mode, may reboot to apply a stored mode.

**Mapping:** (guess, strong) "ignition status" from the cluster (0x11), values 0 = off, 1 = pos 1, 3 = pos 2, 7 = start. The handler's own request frame 0x10 and the code's 0/1/3/7 normalisation fit the usual table.

---

## CMD 0x48 (0x0219C0) `ibus_cmd_48`

**Reads:** `rx_peek(4)` (data0, kept in R13). No SRC test.

**Guards:**

- `0xFD04.3` set and `0x845E` is 2 or 3: ignore the frame.
- `0xFD06.5` set, or `0xBD44 != 2`: ignore (except the first action below).
- First action, before those: if `0x8447 = 0` and data0 = 7: send template 0x182B (`ED 05 80 41 01 01`).

**Logic by data0:**

| Code | Action |
|---|---|
| any with bits 0x85 set and `0xFD08.0` set | cancel the timer with callback at 0x035D34 (far ptr in seg 3), clear `0xFD08.0` |
| 0x07 | if `0xFD06.7` clear: toggle `0xFD04.5` (via BMOVN) after calling 0x0218C4 (flag set) or 0x021850 (flag clear). These draw OSD text and set `0x8495` (0x14 or 0x16) |
| bits 0xC0 set (release 0x80 or hold 0x40) | clear `0xFD06.6`; R14 = hold flag (0x40). If `0xFD06.9` set and `(data0 & 0x3F) = 5`: if `0xFD06.7` clear: 0x0CEA or 0x2778 (see below); else `0x0207DE(3 if hold else 2)`. Then clear `0xFD06.9` |
| no bits 0xC0 (plain press) | if data0 = 0x34: nothing; else set `0xFD06.9`. Then `0x8497 := 0x8432` |

For the `(data0 & 0x3F) = 5` case: with `0xFD06.7` set, `0xFD06.3` set and `0xFD06.12` clear: call 0x022778; with `0xFD06.7` clear and `0xFD08.1` clear: call 0x020CEA; otherwise 0x0207DE.

**State:** `0xFD04.5` (persisted by 0x02ABAE into `0x8476.7`), `0xFD06.9`, `0xFD06.6`, `0xFD08.0`, `0x8497`, `0x8495`.

**Explanation:** a button message. Bit 7 means release and bit 6 means hold. A press of key 5 followed by its release or hold is turned into a UI event (2 = release/click, 3 = hold). Key 7 toggles a persistent display option (guess: format or day/night).

**Mapping:** (guess, medium) "BMBT button" (0x48). Code 0x05 is the knob press in the usual table.

---

## CMD 0x49 (0x021946) `ibus_cmd_49`

**Reads:** `rx_peek(4)` (data0).

**Guards:** return if `0xFD06.5` is set, or `0xBD44 != 2`, or (`0xFD04.3` set and `0x845E` is 2 or 3).

**Logic:** clear `0xFD06.6`; `0x8497 := 0x8432` (via 0x01BFBE). Then:

- `0xFD06.7` set and `0xFD06.3` set: call 0x022778 and return.
- `0xFD06.7` clear and `0xFD08.1` clear: call 0x020CEA and return.
- Else: `0x849E := data0 & 0x1F`; if `0x849E > 2` it is doubled. Call `0x0207DE(R8)` where R8 = 1 if data0 bit 7 is set, else 0.

**State:** `0x849E` (step count), `0x8497`, `0xFD06.6`.

**Explanation:** a knob turn. The low 5 bits are the step count (accelerated when above 2), bit 7 is the direction. The UI event dispatcher (0x0207DE) receives event 0 or 1.

**Mapping:** (guess, medium) "BMBT rotary knob" (0x49).

---

## CMD 0x4F (0x023B4A) `ibus_cmd_4F`

**Reads:** `rx_peek(0)`, `rx_peek(2)`, `rx_peek(5)`, `rx_peek(4)`.

**Logic:**

1. If SRC = 0x1C and DST = 0xF0, store data1 (`rx_peek(5)`) in `0x844B`. (This watches a frame between two other devices.) `0x844B` is later used as the default data1 in the sender 0x02CD78.
2. If `0xFD02.1` is set and `0xBD47.1` is clear: return.
3. R13 = data0. The low nibble must be 1, 2, 4, 8 or 9, else return.
4. `0xBD47.1` clear: call `0x02BB1A(code)` with code = 0x28 (nibble 1), 0x29 (nibble 4) or 0x0D (nibble 2, 8, 9). 0x02BB1A cancels a timer and switches the module's screen state.
5. `0xBD47.1` set: unless data0 equals `0xFD49` with `(0xFD49 & 0xF) != 1`, call 0x028AD0(7), 0x024184(0) and `0x023C5E(R8 = data0, R9 = data1)`.

**State:** `0x844B`; via 0x023C5E: `0xFD49`, `0xBD44`, `0xBD48`; via 0x02BB1A: `0x851F`, `0x844C`, `0xFD04.12`.

**Explanation:** a monitor/video control message that requests a new screen or input. The same nibble values (1, 2, 4, 8, 9) appear inside 0x023C5E. The handler passes the request on. What each nibble means on screen is not known. The module itself sends 4F frames to the BMBT with data `12 01`, `12 02` and `12 11`.

**Mapping:** (guess) "RGB / video control" (0x4F).

---

## CMD 0x4E (0x023C10) `ibus_cmd_4E`

**Reads:** `rx_peek(4)`, masked with 7.

| data0 & 7 | Action |
|---|---|
| 0 | `0x844C := 0`, clear `0xFD00.3` |
| 1 | if (`0xFD00.3` set or `0x8416.7` set) and `0x844C != 1`: call 0x01EE04 (start timer). Then `0x844C := 1`, clear `0xFD00.3` |
| 4 | `0x844C := 2`, set `0xFD00.3` |
| other | nothing |

Then always call `0x01EB6E`.

**State:** `0x844C` (0, 1, 2), `0xFD00.3`, `0x8417` (through 0x01EE04).

**Explanation:** a three-value monitor/input state. `0x844C` is cleared at ignition off in CMD 0x11, so it is reset state tracking.

**Mapping:** "Radio source / navigation volume" (`rad/4e.md` in wilhelm-docs; NavCoder: "Audio source selection"). 0 = radio, 1 = TV, 4 = navigation announcement. See "Message names, cross-checked".

---

## CMD 0x15 (0x021BFA) `ibus_cmd_15`

**Reads:** `rx_peek(4)` only.

**Logic:**

1. `0x8498 := table[data0 & 0xF]` (table in flash 0x11698: `00 01 01 03 04 01 02 01 01 00`).
2. If `0xBD47.1` set and `0xBD47.0` clear: call 0x0338B0 (69 insns, not followed).
3. If `0xBD47.6` is set: return.
4. Switch on the high nibble of data0:

| High nibble | Action |
|---|---|
| 0x0, 0x1, 0x2, 0x3 | if `0xBD47.4` set: clear it, save (0x02ABAE), `SRST` |
| 0x4, 0x6, 0xF | if `0xBD47.4` clear: set `0xFD04.5`, set `0xBD47.4`, save, `SRST` |
| 0x5 | if `0xBD47.4` set: set `0xFD04.5`, clear `0xBD47.4`, save, `SRST` |
| others | nothing |

**State:** `0x8498`, `0xBD47.4`, `0xFD04.5`, reset.

**Explanation:** the module stores a display option (bit 4 of the mode byte) and reboots when it changes. The meaning of the high nibble is unknown. `0xFD04.5` is the same persistent option the BMBT key 7 toggles (CMD 0x48).

**Mapping:** "Language and region" from the cluster (`ike/15.md`). Low nibble = language (the table gives the OSD language index), high nibble = cluster type; `0xBD47.4` = E46-type cluster. See "Message names, cross-checked".

---

## CMD 0x23, 0x24 and default (0x021AB8) `ibus_cmd_23`

Entry point shared by CMD 0x23, 0x24 and every unknown CMD (the end-of-table entry 0x00).

**Reads:** `rx_peek(0)` (must be 0x80, else return), `rx_peek(4)` (data0: 1 or 2), `rx_peek(3)` (CMD).

**Path data0 = 1:**

1. If `0xBD47.1` is set, or `0x8447 = 0` (otherwise skip the text copy): if CMD = 0x23 call `0x02D0D0(0xAC8, seg 3, 7)`, else call `0x02D166(0xAC8, seg 3, 7)`. 0x02D166 copies up to 7 text bytes starting at frame byte 6 into RAM 0xCAC8, preceded by a space and terminated by 0. 0x02D0D0 scans the frame from byte 5 for a byte 0x03 and copies the following text. Then call `0x02D70E`.
2. `0x02D70E`: if CMD = 0x24, store frame bytes 0x0B and 0x0C into 0xCACF and 0xCAD0. If CMD = 0x23, call 0x013F74 on 0xAC8 and shift the stored bytes (0xCACF to 0xCAD0, 0xCACE to 0xCACF). Other CMD values skip to the redraw. Clears 0xCAD1. If `0xFD08.12` was set, clears it and calls 0x02D676. Then (CMD-independent exit) may set `0xFD08.9` if the first text byte is `-` (0x2D), and calls 0x02C57C (OSD redraw of the text at 0xCAC9).
3. Back in 0x021AB8: take `0xCAD0`, upper-case it (0x013FE0) and compare with 'M' (0x4D). R14 = 1 and `0xCACE := 0x20` if equal, else R14 = 4. Copy the string at flash 0x1181A (16 spaces seen at its start) to 0xC8BC and then copy `0xCAC8[1..]` into it at offset R14. Set `0xCACE := 0`. If `0xBD47.1` is set and `0x8447 = 0`: call 0x02C57C.

**Path data0 = 2:** requires `0xBD47.1` set, `0xBD47.0` clear, and CMD = 0x24. Copy frame bytes 6..15 (10 bytes) into 0xCAD7..0xCAE0, set `0xCAD6 := 0x20`, call 0x02D7A2 (74 insns, not followed).

**State:** text buffers at 0xCAC8, 0xCACE-0xCAD1, 0xCAD6-0xCAE0 and 0xC8BC; `0xFD08.9`, `0xFD08.12` through helpers.

**Explanation:** text messages from the cluster. Field 1 is a short text (at most 7 characters, with a unit letter check against 'M'). Field 2 is a 10-character text. 10 characters fits a date like `dd.mm.yyyy`, and field 1 fits a time. The module sends `ED 05 80 41 01 01` to request field 1 and `ED 05 80 41 1B 02` for field 0x1B, so this is the answer side. The default case routes any other CMD from SRC 0x80 with data0 = 1 or 2 into the same code. The helper 0x02D70E only acts on 0x23 and 0x24, so other commands do mostly harmless work on the buffers.

**Mapping:** (guess, medium) "OBC text update" (0x24) and "display text" (0x23) from the cluster.

---

## CMD 0x2A (0x021CC6) `ibus_cmd_2A`

**Reads:** `rx_peek(5)` (data1).

**Logic:** `0x8496 := 1`; if data1 bit 5 (0x20) is set: `0x8496 := 2`; if data1 bit 3 (0x08) is set: `0x8496 := 3`.

**State:** `0x8496` (1, 2 or 3). `0x8496` is also written as 1 by CMD 0x11 and used by the OSD draw code.

**Explanation:** a boolean status byte. Bits 5 and 3 pick a display variant. What the variants are is unknown. (guess) a clock format or unit selection, for the time/date text of CMD 0x24.

**Mapping:** (guess) "OBC boolean status" (0x2A).

---

## CMD 0x13 (0x024266) `ibus_cmd_13`

**Reads:** `rx_peek(5)` (data1), `rx_peek(4)` (data0).

**Guard:** return if `0xFD02.12` is clear.

**Logic:** set `0xFD02.13`. Then:

- data1 bit 0 clear: set `0xFD04.0`.
- data1 bit 0 set: if data0 bit 0 set, or `(data1 & 0xF0) = 0xB0`: set `0xFD04.0`, else clear it.
- Call `0x0241DA` (video lock evaluation, see above).

**State:** `0xFD02.13` (a "sensor status received" flag; CMD 0x11 sends the 0x12 request when it is clear), `0xFD04.0`, and through 0x0241DA `0xFD04.15`, `0xFD06.13`.

**Explanation:** the module decides whether the vehicle is in a state where video may be shown. `0xFD04.0` set removes the lock when the vehicle is not moving (`0xFD04.13` clear). The conditions combine data0 bit 0, data1 bit 0 and the data1 high nibble 0xB. (guess) data0 bit 0 is the handbrake and the 0xB nibble is a gear position (park); the exact bit meanings are not proven.

**Mapping:** (guess, strong) "IKE sensor status" (0x13), reply to the module's 0x12 request.

---

## CMD 0x47 (0x0355C8) `ibus_cmd_47`

**Reads:** `rx_peek(4)` (data0), bit 1 only.

**Data0 bit 1 set:**

- If `0x8460 = 2`: return. Else `0x8460 := 2`.
- `0xBD47.1` clear: `0x8448 := 1`; call 0x02BBD4(7); send two frames through 0x02CD78: `(src 0x3B, dst 0xBB, 0x12, 0)` and `(src 0x3B, dst 0xF0, 0x12, 1)`; call 0x0356D6.
- `0xBD47.1` set and `0xBD47.0` clear: set `0xFD06.5`; call 0x02AFC0 with the 5-byte block at flash 0x1B806 (`ED 04 3B 47 02 ..`) to device address 0x92 on the P2.9-P2.12 bus ("bus C" in DISASSEMBLY.md section 11). If `0xBD44 = 2`: if `0xBD48` is 7 or 8, call 0x0226FA. Then clear `0xFD00.8`, call 0x028DC2, `0xBD49 := 0xFF`, `0x023C5E(2,0)`, `0x0356D6`.

**Data0 bit 1 clear:**

- If `0x8460 != 2`: return. Else `0x8460 := 0`.
- `0xBD47.1` clear: `0x8448 := 0`, clear `0xFD06.5`, call 0x02BBD4(0x0D), `0x844C := 0`, call 0x01EB6E.
- `0xBD47.1` set and `0xBD47.0` clear: clear `0xFD06.5`; send via 0x02AFC0 the block at 0x1B72C (`ED 04 3B 47 00 ..`) and the block at 0x1B862 (`80 04 FF 11 00 ..`); finally send the frame at flash 0x1B85C (`ED 03 80 10`) through `ibus_send_frame`.

**State:** `0x8460` (0 or 2), `0x8448`, `0x844C`, `0xFD06.5`, `0xBD49` (= `0xFD49`), `0xFD00.8`.

**Output:** I-Bus frames through 0x02CD78 and 0x01DB58, and bytes on bus C (0x02AFC0). The bus C payload starts with the bytes of an I-Bus-looking frame (`ED 04 3B 47 ..`). I did not decode what the device at 0x92 does with it.

**Explanation:** data0 bit 1 switches an overlay or "OSD active" mode on and off. `0x8460` remembers it. The module tells other devices about the change (3B and BMBT in simple mode, bus C in navigation mode). In navigation mode switch-off also sends an ignition request so the module can refresh its state.

**Mapping:** "BMBT soft buttons" (`bmbt/47.md`), of which the handler uses only the control bits: data0 bit 1 = monitor (LCD) over-temperature (name from the NavCoder decoder). The module leaves the TV and hands the sound back while it is set.

---

## CMD 0x05 (0x026D1E) `ibus_cmd_05`

**Reads:** `rx_peek(4)` (data0, must be 0) and `rx_peek(0)` (SRC).

**Logic:** if data0 = 0: build the header with `0x0249F0(R8 = 0x13, R9 = 6)`, which writes `0xC762 = 0xED`, `0xC763 = 0x13`, `0xC764 = 0x3F`, `0xC765 = 6`. Then overwrite `0xC764 := SRC` of the request. Call `0x024BB8(0x766, seg 3)`, which reads 11 stored config bytes (ids 0x54-0x5E, per the listing) into the buffer from 0xC766. Send the buffer at 0xC762 with `ibus_send_frame`.

**Output:** frame `ED 13 <requester> 06 <config bytes...>`. LEN is 0x13 (19). The listing sets only the bytes above; how many data bytes 0x024BB8 writes is 11 or more.

**State:** none besides the send buffer (0xC762-0xC77x).

**Explanation:** a request for stored identification or configuration data. The reply CMD is 0x06. There is no SRC or DST test, so any device that sends CMD 0x05 with data0 = 0 gets an answer. It is the same data source as diagnostic job 0x00 (`0x024BB8` is also called there per DISASSEMBLY.md section 10).

**Mapping:** service-mode request (`gt/05.md`), property 0x00 = ident request; the GT sends `3B 04 ED 05 00` for its service-mode version page and the reply 0x06 is described in `vid/06.md`.

---

## CMD 0x5B (0x024890) `ibus_cmd_5B`

**Reads:** `rx_peek(0)` (must be 0xD0, else return) and `rx_peek(4)` (data0 bit 0).

**Logic:** data0 bit 0 set: set `0xFD00.13`; clear otherwise. Call `0x02ADDA` (not followed; it re-evaluates something from the flags). If `0x8447 != 0`: call 0x027EA4 and return. If `0x8447 = 0`: clear 0xCAB1, clear the low nibble of 0xCAB2, call 0x027EA4.

**State:** `0xFD00.13`; 0xCAB1/0xCAB2; and what 0x027EA4 touches.

**Explanation:** SRC 0xD0 is a device in the usual table (the light module, guess). The bit is a lamp or light indicator that changes a display setting (guess: the day/night mode of the picture). I could not confirm the effect because 0x02ADDA was not followed.

**Mapping:** (guess) "lamp status" (the usual 0x5B is "LCM indicator status"; the SRC 0xD0 check fits).

---

## CMD 0x4A (0x024034) `ibus_cmd_4A`

**Reads:** `rx_peek(4)` only. No SRC or DST test.

**First action:** cancel the timer with callback 0x024164 (`0x01F1C6`, `R8 = 0x4164, R9 = 2`).

**Switch on data0:**

| data0 | Action |
|---|---|
| 0x00 | if `0x8447 != 0`: clear `0xFD00.1`; if `0xBD47.1` clear and `0x851F = 0x26`: call 0x037F7E |
| 0x40, 0x48 | if `0x8447 != 0`: clear `0xFD00.2` |
| 0x41 | set `0xFD00.2` |
| 0x5D | `0x8475` bits 0-1 := 1 |
| 0x5E | `0x8475` bits 0-1 := 2 |
| 0x5F | `0x8475` bits 0-1 := 0 |
| 0xFF | set `0xFD00.1` |
| other | nothing |

**State:** `0xFD00.1`, `0xFD00.2` and `0x8475` bits 0-1. 0x02ABAE copies `0xFD00.2` into `0x8475.2` and `0xFD00.1` into `0x8475.3`, so all four bits are the same stored byte. `0x8475` is also read by 0x02A56E and 0x037D10.

**Explanation:** a set of mode codes that change two flags and a 3-state setting. I could not tell what they mean for the picture. The cancelled timer at 0x024164 is also cancelled in CMD 0x11, so it may be a "pending start-up check".

**Mapping:** "BMBT tape / LED control" from the radio (`bmbt/4a.md`). Every value the handler tests is in that list: 00 / FF = radio LED off / on, 40 = eject, 41 = execute, 48 = mode change, 5D / 5E / 5F = Dolby B / C / off.

---

## CMD 0x4B (0x0240C8) `ibus_cmd_4B`

**Reads:** `rx_peek(1)` (LEN), `rx_peek(4)`, `rx_peek(5)`.

**First action:** cancel the timer with callback 0x024164 (same as 0x4A).

**Logic:**

- LEN = 4: if data0 = 5, clear `0xFD00.2`. Others: nothing.
- LEN = 5: require data0 = 6, then by data1:

| data1 | Action |
|---|---|
| 0x81 | `0x8475` bits 0-1 := 0 |
| 0x82 | `0x8475` bits 0-1 := 2 |
| 0x84 | `0x8475` bits 0-1 := 1 |
| 0x30 | if `0x8447 != 0`: clear `0xFD00.2` |
| other | nothing |

- Any other LEN: nothing.

**State:** `0xFD00.2` and `0x8475` bits 0-1, the same variables as CMD 0x4A.

**Explanation:** 0x4B updates the same flags as 0x4A but uses the two-part layout `06 xx` (and `05`). It looks like the "status" side of the same exchange. Mapping data1 0x81/0x82/0x84 to 0x4A's data 0x5F/0x5E/0x5D is consistent with a state value mirrored in two layouts: 0x5F=0, 0x5E=2, 0x5D=1 and 0x81=0, 0x82=2, 0x84=1. The pairs give the same result.

**Mapping:** "BMBT tape status" to the radio (`bmbt/4b.md`): 05 = no tape, 06 81 / 82 / 84 = Dolby off / C / B, 06 30 = transport neutral.

---

## Shared RAM variables identified

| Address (operand) | Meaning | Confidence |
|---|---|---|
| `0x8447` | Module power state: 0 = off, 1 = accessory, 2 = on. Written only in CMD 0x11 among these handlers; read in 0x18, 0x02, 0x48, 0x4A, 0x5B, 0x4B | High (code), names are guesses |
| `0xBD47` | Mode/config flag byte (aliases `0xFD47`). Bit 0 and 1 mode, 3 BMBT type, 4 option, 6 override. Persisted across `SRST` by design | Medium |
| `0x8443` | Stored mode, low 2 bits copied into `0xBD47` at ignition off in CMD 0x11 | Medium |
| `0x843D` | Stored flag byte, bit 7 mirrors `0xFD08.4`. Written by 0x02ABAE | Medium |
| `0x8474`, `0x8475`, `0x8476` | Stored flag bytes written by 0x02ABAE from `0xFDxx` bits | Medium |
| `0xFD04.0` | "Safe/parked" input from CMD 0x13 (guess on name) | Low-medium |
| `0xFD04.13` | "Moving" flag set by CMD 0x18 | Medium |
| `0xFD04.15` | "Video blocked" result of 0x0241DA | Low-medium |
| `0xFD02.12` | Gate for CMD 0x13 and for the 0x12 request in CMD 0x11 | Medium (it gates), meaning unknown |
| `0xFD02.13` | A CMD 0x13 frame has been seen | Medium |
| `0xFD04.5` | Persistent display option, toggled by key 7 (CMD 0x48) and set by CMD 0x15; stored in `0x8476.7` | Medium |
| `0xFD04.10` | Set on power state change in CMD 0x11 | Low |
| `0xFD06.5` | OSD/overlay active; set and cleared by CMD 0x47 and CMD 0x11; blocks CMD 0x48 and 0x49 | Medium |
| `0xFD06.9`, `0xFD06.6` | Key press tracking in CMD 0x48 | Medium |
| `0xFD08.4` | Selects the 4F data (0x11) and the BMBT type; stored in `0x843D.7` | Medium |
| `0x8472`, `0x846F` | Last 4F data0 and data1 sent to the BMBT (0x12 / 0x11, 0x01, 0x02) | High |
| `0x844B` | data1 of a 4F frame from SRC 0x1C to DST 0xF0 | High (read), meaning unknown |
| `0x844C` | Monitor/input state 0, 1, 2 (CMD 0x4E), cleared at ignition off | Medium |
| `0x8460` | Overlay state of CMD 0x47 (0 or 2) | Medium |
| `0x8448` | Set to 1 by CMD 0x47 (simple mode), cleared at ignition off | Low |
| `0x8496` | Display variant from CMD 0x2A (1, 2, 3) | Medium |
| `0x8497`, `0x849D` | Copies of tick byte `0x8432` taken at key or knob events | Medium |
| `0x849E` | Knob step count (CMD 0x49) | High |
| `0x8498` | Looked-up value from CMD 0x15 table | Medium |
| `0xFD49` (= `0xBD49`) | Current screen/mode code, 0xFF = none | Medium |
| `0xBD44` | UI state; value 2 is required for key and knob handling | Medium |
| `0xBD48` | UI sub-state (values 4-8 seen) | Low |
| `0x851F` | Current screen id (0x26, 0x27, 0x29 seen) | Low |
| `0x845E` | When 2 or 3 with `0xFD04.3` set, keys are ignored | Low |
| `0xCAC8`-`0xCAE0` | Text buffers for the OSD (time, date), filled by CMD 0x23/0x24 | Medium |
| `0xC8BC` | OSD line buffer built in CMD 0x23/0x24 | Medium |
| `0xC6CC` and `0xC726` tables | Two timer/callback lists (0x01F106, 0x01EEF0) | Medium |
| `0xC762` | I-Bus transmit buffer (also known from DISASSEMBLY.md) | High |

## Open items

- Not followed: 0x02ADDA, 0x01EDA4, 0x01ED04, 0x01EC6C, 0x0338B0, 0x02D7A2, 0x02D676, 0x022778, 0x020CEA, 0x028DC2, 0x02BBD4, 0x02CD78 branch for DST 0xBB, 0x02A764.
- `0x023C5E` is now read (section "Message names, cross-checked"). Still open there: source nibbles 4, 8 and 9, which the references do not list.
- The bus C payload in CMD 0x47 looks like I-Bus data. This needs a look at 0x02B034/0x02B3E2/0x02B0BE to see whether bus C is an I2C bus or a second serial link.
- All command names are now tied to the references (section "Message names, cross-checked"). Not checked on a car. Address 0x1C stays unidentified.
