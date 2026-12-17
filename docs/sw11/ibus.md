# I-Bus commands

The module is I-Bus address **0xED** (video module). Every handled command has been read from the code and tied to a
documented BMW message (the public wilhelm-docs I-Bus notes, a NavCoder decompile, and BlueBus). **None of this has
been checked against traffic from a car.** Facts come from the listing; interpretations are marked **(guess)**.
Detailed notes: [`analysis/handlers/ibus_commands.md`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/handlers/ibus_commands.md).

## Frame format

```
SRC LEN DST CMD data... XOR
```

LEN counts the bytes after itself, including the XOR. The XOR of all bytes is 0. Handlers read the frame through
`rx_peek(i)`: 0 = SRC, 1 = LEN, 2 = DST, 3 = CMD, 4 = data0, 5 = data1, and so on. RAM addresses below are written
in the listing's operand form (`0x8447` = physical 0xC447; see
[Firmware: addressing](/sw11/firmware#addressing-conventions)).

ASC0 runs the I-Bus 8E1 framing; the receive handler checks framing and parity errors.

## Receive path

**0x02FE20, ASC0 receive interrupt.** Tests flags in 0xFD00, handles framing and parity errors (`S0CON.8/.9`) by
setting bits in 0xFD02/0xFD04 and restarting T3, otherwise reads `S0RBUF` and calls `ibus_rx_byte`, then re-arms T5
(0xFFFF) and T3 (0x14A0).

**0x02B62E `ibus_rx_byte`, one byte per call.**

- 0x8440 is the byte index (incremented first). Index 1 = SRC (resets the XOR accumulator), index 2 = LEN (stored as
  the remaining count in 0x845D, which then counts down), **index 3 = DST, which goes through the address filter**.
- Accepted bytes go into the ring buffer through the write pointer 0x8428/0x842A (unless `0xFD04.14` is set) and are
  XORed into the accumulator at 0x8483.
- **Ring buffer:** RAM 0xC78A-0xC88A (256 bytes). The frame-start (read) pointer is 0x8422/0x8424, the last good
  frame end 0x842E/0x8430.
- **Frame end** (0x02B802): when the remaining count reaches zero the XOR accumulator must be zero. A good frame
  increments the **frame counter at 0xC438** and moves the frame-end pointer. A bad one clears `0xFD00.5`, sets
  `0xFD04.6` and rolls the write pointer back.

**0x02FCEA, T3 handler:** end-of-frame timeout. It resets the pointers to the last good frame end (dropping a partial
frame) and re-enables the receive interrupt.

### Receive filter: it tests DST

A frame is kept when its **destination** is:

| DST | Accepted from |
|---|---|
| 0xED (this module), 0xFF and 0xBF (broadcasts), 0xE7 (displays multicast), 0x7F (navigation), 0xBB (TV), 0x3B (GT) | any SRC |
| 0x80 | SRC 0xC8 only |
| 0xC8 | SRC 0x50 only |
| 0x68 | SRC 0xF0 only, or any SRC when `0xBD47.0` is set |
| 0xF0 | SRC 0x68 or 0x1C |

Everything else is dropped (`0xFD04.14`). The listening to CMD 0x4A / 0x4B / 0x4E (frames between the radio and the
BMBT) works through the DST 0xF0 / 0x68 special cases; the GT's `3B 05 68 4E` is seen only when `0xBD47.0` is set.

A consequence for the PDC patch idea: the PDC on/off broadcast `60 .. BF 07 x` passes, but the distance frame
`60 .. 3F A0 ..` answers a `3F 03 60 1B` request, goes to DST 0x3F and is dropped. See
[Camera and audio source](/sw11/camera-audio#p3-pdc-overlay).

### Ring buffer API

| Function | Role |
|---|---|
| 0x02B864 `rx_peek(i)` (162 callers) | byte i of the oldest frame (read pointer + i, wrapping at 0x88A). Every handler reads its bytes through this |
| 0x02B8C2 `rx_next_frame` | drops the oldest frame: decrements the frame counter, moves the read pointer past it |
| 0x02B988, 0x02B9A4, 0x02B5A6 | related helpers (reset, pointer fix-ups); 0x02B988 also tests P3.11 for an idle bus |

## Dispatch

**0x01D9CC `ibus_dispatch`** runs from the main loop (and from the display-list renderers between lines, so the bus
is served during long draws). If the frame counter is not zero it peeks SRC:

- **SRC = 0x3F:** a diagnostic request. `CALLS 0x024B4A` (`diag_dispatch`, see [Diagnostic jobs](/sw11/diagnosis)),
  then the frame is dropped.
- Otherwise LEN must be below 0x24; DST goes to R14 and CMD to R13. Depending on the mode flags in `0xBD47` (bits 0
  and 1) it applies further DST filters (0x98, 0xE9, 0xC0, 0xF7, 0xE1, 0xE8, 0xC4 are special-cased) and sets flags
  (for example `0xFD02.3` when SRC = 0x3B).
- It walks the **command table at flash 0x10084** (pointer copied to RAM 0x8400, stride 6, records
  `cmd, 0, off16, seg16`) until the first byte equals CMD or a 0 entry is reached, and calls the handler through the
  trampoline. The handler is chosen by CMD only; DST only decides whether the frame is also relayed to bus C or to the
  second-level dispatcher. The frame is dropped afterwards.
- `main` has an earlier copy of this loop at 0x023976 for the start-up period; it only passes 0x3F frames to the
  diagnostic dispatcher.

### Second-level dispatch: event tables

`ibus_dispatch` also calls 0x02CECA (at 0x01DAE0), which runs when `0xFD08.10` is set and looks the frame up in
6-byte **event records** `key1, key2, handler(off16, seg16)` (walker 0x02D07C): a record matches when `key1` equals
SRC (or is 0xFF for any source) and `key2` equals the CMD (for text frames CMD 0x23/0x24: data0). The tables hang
off 38-byte event page records listed at flash 0x13906.

| Table | Records |
|---|---|
| 0x01C076 (telephone and MFL) | `C8 21 -> 0x03CFC2`, `C8 23 -> 0x03D0A0`, `C8 2C -> 0x03C98C`, `C8 A5 -> 0x03D3A4`, `C8 A6 -> 0x03D7A0`, `50 3B -> 0x03D8F8`, end `00 00 -> 0x02CBF0` (no-op) |
| 0x019C98 (radio) | `68 21 -> 0x039942`, `68 23 -> 0x038EB8`, `68 24 -> 0x039850`, `68 36`, `68 37`, `68 46`, `68 02`, `68 A5 -> 0x03A374`, `F0 47` |
| 0x01C640 (telephone text frames, key2 = data0) | `C8 02`, `C8 52/53`, `C8 61`, `C8 63`, `C8 80`, `C8 81/82`, `C8 91`, `C8 93`, `C8 94`, `C8 96`, `C8 97`, `C8 C0`, `C8 40/42/43`, end |
| 0x013770 | `BB 4D -> 0x02D8A2` (data0 bit 1: screen 0x29 handling; bit 2: `0xFD00.3` and audio state 2), only partly traced |

These are the radio, tape, CD and telephone display handlers; what they draw is on [OSD](/sw11/osd#radio-and-telephone-text).

## Transmit path

- Frames are built in RAM **0xC762** with the length in 0x8480: `ibus_tx_begin` 0x01FD28 (6 callers) clears it,
  `ibus_tx_push` 0x01FD2E (18 callers) appends a byte, **`ibus_tx_send` 0x01FD3E** (7 callers) adds the XOR and sends.
  `ibus_send_frame` 0x01DB58 (38 callers) does the same from a far pointer (LEN is taken from byte 1; templates carry
  0 in the XOR position).
- `ibus_send_byte` 0x01FDF0 writes `S0TBUF`, waits for the transmit flag, then waits for the **echo** of the byte (the
  bus is single-wire), with a 0x3FF-count timeout. A mismatch or timeout counts as lost arbitration; `ibus_tx_send`
  retries up to 5 times after waiting for the T3 bus-idle timer. The receive interrupt is masked while sending.
- 0x02CCEC `send_3B_frame` (108 callers) sends canned frames **with SRC 0x3B**, the navigation computer's address:
  without a navigation computer the module talks to the radio, the BMBT and the IKE in its name.
- 0x02CD78 `send_4f_cached(src, dst, d0, d1)` sends CMD 0x4F frames to the BMBT (0xF0) or the TV address (0xBB) and
  drops repeats (caches 0x8472 / 0x846F, 0x8527). It is silent when `0xBD47.1` is set, `0xFD06.5` is set, the camera
  flag `0xFD04.3` is set or the module is off.

### Frames the module sends

| Frame (no XOR) | Flash | Meaning |
|---|---|---|
| `ED 03 80 10` | 0x12C20, 0x12C38, 0x1B85C | ignition status request to the IKE |
| `ED 03 80 12` | 0x12C3D | IKE sensor status request |
| `ED 03 F0 01` | 0x12C57 | device status request to the BMBT |
| `ED 05 F0 4F 12 01` / `12 02` / `12 11` | 0x12C49, 0x12C42, 0x12C50 | monitor control: monitor on, GT picture, NTSC 4:3 / PAL 4:3 / NTSC 16:9 |
| `ED 05 80 41 01 01` | 0x1182B | OBC data request, field 01 (time) |
| `ED 05 80 41 1B 02` | 0x11832 | OBC request, field 0x1B |
| `ED 05 80 41 02 01` | 0x12C5C | OBC request, field 02 (date); not used by the handlers |
| `ED 04 <sender> 02 00` | RAM 0x84B8 | reply to CMD 0x01 |
| `3B 05 68 4E d0 d1` | RAM 0x840F | radio source request, simple mode (see CMD 0x4E) |
| `3B 05 68 4E 01 00` | 0x12CD3 | "source TV", sent by diagnostic job 0x30 |
| `3B 03 80 10`, `3B 05 80 41 01 01`, `3B 05 80 41 02 01`, `3B 03 80 14` | list at 0x1511E | sent as 0x3B, only to devices flagged present in 0x853A |
| `3B 05 FF 20 02 0C` | 0x139E8 | sent by `screen_switch(0x1D)` |
| `3B 05 68 22 00 nn`, `3B 05 C8 22 FF nn` | | text-displayed acknowledgements to the radio and the telephone (guess for the name) |

Further OBC request constants `05 80 41 xx yy` are stored where text pointers are expected (28 distinct ones, pairs
01 01, 02 01, 03 01 ... 1A 01, 1B 03); with the usual OBC table xx is the value (01 time, 02 date, 03 outside
temperature, 04/05 consumption, 06 range, 07 distance, 08 arrival, 09 limit, 0A average speed, 0E timer, 1A
stopwatch) and yy the request mode (guess).

## Device addresses

0x3B GT (navigation computer), 0x50 MFL (steering wheel), 0x60 PDC, 0x68 radio, 0x7F navigation, 0x80 IKE, 0xBB
"TV / navigation (Japan)" (the address the GT uses for the `4F` source select), 0xBF global broadcast, 0xC0 MID, 0xC8
telephone, 0xD0 LCM, 0xE7 displays multicast, 0xE8 RLS, 0xED video module, 0xF0 BMBT, 0xFF local broadcast.

**0x1C** is not in the wilhelm-docs address table or the BlueBus device list. From the code it sends `4F` monitor
control to the BMBT, and the module repeats its data1 (encoding and aspect) for source 9, so it is a second picture
source on the same monitor (guess: a later navigation or video unit).

## Command table

Flash 0x10084, in table order. The handler names `ibus_cmd_XX` in `full.asm` use these ids.

| CMD | Handler | Message (references) | What the handler does |
|---|---|---|---|
| 0x18 | 0x0241F6 | IKE speed / RPM | "vehicle moving" flag from the speed byte; pushes it to expander 0x70 |
| 0x01 | 0x0246B0 | device status request (ping) | replies "ready" to the sender, only if DST = 0xED |
| 0x02 | 0x0246F8 | device status ready (pong, announce) | BMBT monitor type; reboots when the type changes; re-sends the monitor frame |
| 0x11 | 0x0242A0 | IKE ignition status | module power state 0 / 1 / 2, start-up and shut-down |
| 0x48 | 0x0219C0 | BMBT buttons | knob press / hold / release; "Clock" key toggles the TV clock |
| 0x49 | 0x021946 | BMBT rotary knob | step count and direction to the UI |
| 0x4F | 0x023B4A | video source select / monitor control | selects a screen or mode through 0x023C5E or 0x02BB1A |
| 0x4E | 0x023C10 | radio source / navigation volume (overheard) | audio-source state 0 radio, 1 TV, 2 navigation announcement |
| 0x15 | 0x021BFA | IKE language and region | OSD language; E46-type cluster flag, reboots on change |
| 0x23 | 0x021AB8 | display text | time text from the IKE to the OSD |
| 0x24 | 0x021AB8 | OBC text update | time and date text to the OSD |
| 0x2A | 0x021CC6 | OBC status | auxiliary heating / ventilation indicator |
| 0x13 | 0x024266 | IKE sensors | "picture allowed" from handbrake, engine and gear |
| 0x47 | 0x0355C8 | BMBT soft buttons | monitor over-temperature: hands the picture and sound back |
| 0x05 | 0x026D1E | service-mode ident request | replies `ED 13 <sender> 06` + ident |
| 0x5B | 0x024890 | LCM indicator status | lights on: night OSD colour scheme |
| 0x4A | 0x024034 | BMBT tape / LED control (overheard) | radio on, tape playing, Dolby state |
| 0x4B | 0x0240C8 | BMBT tape status (overheard) | same variables as 0x4A |
| 0x00 | 0x021AB8 | default / end of table | same handler as 0x23/0x24 |

## The handlers

### CMD 0x18: speed (0x0241F6)

Reads only data0 (speed) as zero / non-zero; RPM (data1) is not read. No SRC or DST test.

1. data0 = 0, or power state `0x8447` is 0 or 1: clear `0x847E.5`, write expander 0x70 (0x020000), and if
   `0xFD02.0` is clear and `0xFD04.13` is set, clear `0xFD04.13` and re-evaluate the picture lock (0x0241DA).
2. Otherwise (moving and fully on): set `0x847E.5`, write expander 0x70, and if `0xFD02.0` is clear and `0xFD04.13`
   is clear, set it and re-evaluate.
3. If `0xBD47.1` is clear and `0x8447 != 2`, send `ED 03 80 10` (ask the IKE for the ignition state).

`0xFD02.0` is the coding bit "picture allowed while moving" (EEPROM id 0 bit 5): with it set the moving flag is not
changed. Expander 0x70 bit 5 is the hardware "vehicle moving" line (guess: blanking).

**Picture lock 0x0241DA:** if `0xFD04.13` (moving) is clear and `0xFD04.0` (picture allowed) is set and `0xFD02.9`
is clear, clear `0xFD04.15` (picture blocked) and `0xFD06.13`; else set `0xFD04.15`.

### CMD 0x01: status request (0x0246B0)

If DST = 0xED, copies the template at RAM 0x84B8 (`ED 04 FF 02 00 xx`), puts the sender's address in byte 2 and sends
`ED 04 <sender> 02 00 XOR`.

### CMD 0x02: status ready / announce (0x0246F8)

Handles only SRC 0x68 (radio) and 0xF0 (BMBT).

- **SRC 0x68:** return if `0xFD04.4` is set; if the module is off send `ED 03 80 10`; if data0 bit 0 is set call
  0x01EDA4 (not read).
- **SRC 0xF0, only when `0xBD47.6` is clear:** the BMBT announce carries its variant in data0 bits 7-3 (`0x00` = 4:3,
  `0x30` = 16:9 tape, `0x70` = 16:9 CD, `0xB0` = 16:9 MD). The handler tests `data0 & 0x30` against the stored
  setting and, when it differs, updates `0xBD47.3` ("monitor is not the plain 4:3 one") and `0xFD08.4` ("16:9
  monitor"), saves the settings and executes `SRST`:

| data0 & 0x30 | Condition | Action |
|---|---|---|
| 0x00 | `0xBD47.3` set, or `0x843D.7` set | clear `0xBD47.3` and `0xFD08.4`, save, `SRST` |
| 0x30 | `0xBD47.3` clear, or `0x843D.7` clear | set both, save, `SRST` |
| 0x10 or 0x20 | `0xBD47.3` clear, or `0x843D.7` set | set `0xBD47.3`, clear `0xFD08.4`, save, `SRST` |

Then, if data0 bit 0 (announce) is set and the mode flags allow it, the module re-sends its last monitor-control
frame: `ED 05 F0 4F <0x8472> <0x846F>`, or with the camera active `ED 05 F0 4F 11 01|02` (bit 4 of the last byte
ORed in on a 16:9 monitor). So a monitor that restarts gets the current video state again.

### CMD 0x11: ignition (0x0242A0)

data0 is normalised: 0 and 1 stay, 2-3 become 3, 4 and above become 7 (off, position 1, position 2, start). The module
power state `0x8447` is 0 = off, 1 = accessory, 2 = on, written only here. No change when the state already matches.

**Navigation mode (`0xBD47.1` set):**

- On (n = 1, 3 or 7): if the module was off, send the monitor frame `ED 05 F0 4F 12 11` (16:9) or `12 01`, set
  `0x8472 = 0x12`, set `0xFD04.10`. Then `0x8447` := 1 or 2, update the picture lock from `0xFD02.12`/`0xFD02.9`;
  if `0xBD47.0` is clear, request OBC data (0x0218F8, which sends `ED 05 80 41 1B 02`) and start a 0x1770-tick timer
  on the first power-up; if `0xFD02.12` is set and no sensor frame was seen yet, send `ED 03 80 12`.
- Off (n = 0): clear the colour bytes 0xCAB1/0xCAB2, reset the MEGATEXT display registers (0x027EA4), `0x8447` = 0,
  cancel the 16:9 timer; if `0xBD47.0` is set, switch to the GT picture and, when the stored mode `0x8443 & 3` differs
  from `0xBD47 & 3`, copy it and `SRST`; otherwise clear the overlay and OBC flags, set the screen to "none" (0xFF)
  and switch to the GT picture. Then clear the lock flags, `0x8460`, `0x8448`, `0xFD06.5` and save the settings.

**Simple mode (`0xBD47.1` clear):**

- Fully on (n = 3 or 7): if off, send the monitor frame (`12 11` when `0xFD08.4`, else `12 01` when `0xBD47.3`, else
  `12 02`), request OBC data, then `0x8447` := 2.
- Accessory (n = 1): audio refresh; if not yet 1, the same frame logic, then `0x8447` := 1.
- Off (n = 0): `0x8447` = 0, clear the audio-source state `0x844C`, the lock and overlay flags, call 0x01ED04 (the
  radio source frame, see CMD 0x4E) and save the settings.

### CMD 0x48: BMBT buttons (0x0219C0)

Guards: ignored while the camera picture is on with camera coding 2 or 3, while the overlay flag `0xFD06.5` is set,
or when the TV user interface is not active (`0xBD44 != 2`). First, if the module is off and data0 = 7, it sends
`ED 05 80 41 01 01` (time request).

| data0 | Action |
|---|---|
| bits 0x85 set with `0xFD08.0` set | cancel the timer 0x035D34, clear `0xFD08.0` |
| 0x07 ("Clock" key) | if `0xFD06.7` is clear: toggle `0xFD04.5` (clock shown in the TV picture), draw or remove the clock |
| bit 7 (release) or bit 6 (hold) | for key 5 (the knob press) after a press: UI event 2 (click) or 3 (hold) through 0x0207DE, or the special paths 0x022778 / 0x020CEA |
| plain press | remember it (`0xFD06.9`) unless the code is 0x34 (MENU); store the tick count |

`0xFD04.5` is persistent (EEPROM id 0 bit 7, NavCoder coding option "Show TV clock").

**With the camera up, the guard isn't the whole story** (emulator, the bench image, camera coding 3, no MK4,
2026-12-17). The module still answers BMBT frames while `0xFD04.3` is set: the knob press (`48 05`, any of press, hold
or release, to 0x68, 0x3B or 0xFF) switches the video source (`3B BB 4F 02` or `3B BB 4F 12`, with a redraw), and MENU
(`48 34`) sends `3B 68 45 01` to the radio. The knob turn (`49`) and the other key codes tried (`00`-`08`, `10`-`14`,
`20`-`24`, `30`-`38`) got no reply. Which function sends those frames is not traced (the 0x48 handler's guard is
before its menu work, so another path: the second-level dispatcher 0x02CECA or a handler beyond the guard). An idle
run with nothing pressed has `3B 68 45 00` and `3B 80 01` every few seconds and one `3B BB 4F 12` about 20 s in: the
module's own traffic, not the BMBT's. The NavX patch v15 (option 0x127 = 1) drops BMBT 0x48 / 0x49 frames at the
dispatcher's entry while the camera shows (tv-module-emu `docs/navx-options.md`).

### CMD 0x49: BMBT knob (0x021946)

Same guards as 0x48. Step count = data0 & 0x1F (doubled when above 2), direction = data0 bit 7; calls the UI
dispatcher 0x0207DE with event 0 or 1. The UI dispatcher indexes a per-page event table (pointer 0x848A, row
`0xFCCA * 13 + 5 + event`) into far-pointer handler tables at 0x8486.

### CMD 0x4F: video source / monitor control (0x023B4A)

1. If SRC = 0x1C and DST = 0xF0, store data1 in `0x844B` (the module repeats it later for source 9).
2. Return if `0xFD02.1` is set in simple mode.
3. data0 low nibble must be 1, 2, 4, 8 or 9.
4. **Simple mode:** `screen_switch(code)` with 0x28 (nibble 1, the TV screen), 0x29 (nibble 4) or 0x0D (nibble 2, 8,
   9: back to the main menu).
5. **Navigation mode:** unless the code equals the current one, calls 0x028AD0(7), 0x024184(0) and
   `screen_set_mode(data0, data1)`.

The reference meanings: source 1 = TV, 2 = GT picture, 0 = navigation GT; nibbles 4, 8 and 9 are not in the
references.

#### 0x023C5E `screen_set_mode(source, arg)`

The central mode switch (30 callers). A call with the code already in `0xFD49` returns at once unless the nibble is 1.

| Nibble | Meaning | What happens |
|---|---|---|
| 1 | TV | starts a 0x1770-tick timer, picks the TV sub-state in `0xBD48` (4 or 5 by `0xFD02.4`, 6, 7 or 8 by `0xBD47.3`), `0xBD44 = 2` (TV user interface active), sets the OSD video state, draws the TV screen, shows the clock if `0xFD04.5`, TDA8376 mode 1, restores the volume byte `0x8481`, sends the monitor frame |
| 4 | not in the references | TDA8376 mode 3, OSD state 0x0C: an external picture without the TV user interface |
| 2, 8, 9 | 2 = GT picture; 8, 9 not in the references | leaves the TV. Navigation mode (or `0xFD00.8` set): TDA8376 mode 3, OSD state 1 or 3. Otherwise mode 0 (GT pass-through), OSD state 0 or 2. `0xBD44 = 1` |

Common exit: in simple mode the monitor frame is sent, then the audio refresh, and if the module is on and the camera
flag `0xFD04.3` is set the camera picture is re-entered.

**Monitor frame 0x023EE0(index 0-15):** builds `.. 05 F0 4F d0 d1` from the template at 0x84C5; data0 =
`0x12C10[index]` with bit 4 (power) forced to the power state, data1 = `0x12C00[index]`. On a 16:9 monitor bit 4
(16:9) or bits 4-5 (zoom) are ORed in from the user's aspect setting (`0x84A3`, or `0x8490` in AV mode; 1 = 16:9,
2 = zoom). For source 9 data1 is the value overheard from 0x1C.

```
0x12C00 (data1): 01 01 02 02 02 02 01 01 02 02 01 02 01 02 02 01
0x12C10 (data0): 12 12 12 12 11 11 11 11 11 18 18 14 14 11 11 11
```

Monitor control to the BMBT (references): d0 bits 0-1 source, bit 4 power; d1 bits 0-1 encoding (1 NTSC, 2 PAL),
bits 4-5 aspect (0 = 4:3, 1 = 16:9, 3 = zoom). So indexes 0-3 are "GT picture" (NTSC for 0, 1; PAL for 2, 3) and
4-8 are "TV" (PAL for 4, 5, 8; NTSC for 6, 7), matching the `0xBD48` values 4-8.

State words: `0xBD44` 1 = GT picture passed through, 2 = TV user interface; `0xFD49` = last source code (0xFF =
none); TDA8376 modes 0 = GT pass-through, 1 = TV, 3 = external picture.

### CMD 0x4E: radio source (0x023C10)

| data0 & 7 | Action |
|---|---|
| 0 | `0x844C` := 0 (radio), clear `0xFD00.3` |
| 1 | `0x844C` := 1 (TV), clear `0xFD00.3`; if switching from another state with `0xFD00.3` or `0x8416.7` set, start the settle timer first |
| 4 | `0x844C` := 2 (navigation announcement), set `0xFD00.3` |
| other | nothing |

Then always the audio refresh 0x01EB6E. References: `3B 05 68 4E 01 00` = source TV, `.. 00 00` = radio,
`7F 05 68 4E x4/xC 00` = navigation announcement with volume. In navigation mode the GT sends this and the module
overhears it; in simple mode the module sends the same frame itself as SRC 0x3B. This is the frame that makes the
radio switch to TV sound, and the TEA6420 route follows the same state; see
[Camera and audio source](/sw11/camera-audio#part-b-audio-source).

### CMD 0x15: language and region (0x021BFA)

1. `0x8498` := table[data0 & 0xF] (flash 0x11698: `00 01 01 03 04 01 02 01 01 00`): the bus language (0 DE, 1 GB,
   2 US, 3 IT, 4 ES, 5 JP, 6 FR, 7 CA, 8 Golf) becomes the module's own OSD language index (0 DE, 1 EN, 2 FR, 3 IT,
   4 ES); JP, CA and Golf fall back to English.
2. In the bus C navigation mode it calls 0x0338B0, which turns data0-data3 into display format bytes (guess: a layout
   message from the navigation computer).
3. Unless `0xBD47.6` is set, the high nibble (cluster type) sets `0xBD47.4` = "E46-type cluster": 0x4, 0x6, 0xF set it
   (and set the clock flag `0xFD04.5`), 0x0-0x3 clear it, 0x5 clears it and sets the clock flag. Every change is saved
   and followed by `SRST`.

### CMD 0x23, 0x24 and the default entry (0x021AB8)

Only SRC 0x80 (IKE).

- **data0 = 1 (time):** copies up to 7 text bytes into RAM 0xCAC8 (from byte 6, or after a 0x03 marker for CMD 0x23),
  checks the unit letter against 'M', builds an OSD line at 0xC8BC and redraws the clock (0x02C57C).
- **data0 = 2 (date), CMD 0x24 only, navigation mode:** copies 10 bytes into 0xCAD7-0xCAE0 and calls 0x02D7A2, which
  parses three two-digit fields, computes the weekday (year below 0x5D is 20xx) and redraws the date line with the
  weekday name in the current language.

The default entry routes any other CMD from SRC 0x80 with data0 = 1 or 2 into the same code; the helper only acts on
0x23 and 0x24, so other commands do mostly harmless work on the buffers.

### CMD 0x2A: OBC status (0x021CC6)

`0x8496` := 1; data1 bit 5 (auxiliary heating on) gives 2, bit 3 (auxiliary ventilation on) gives 3. Used as an OSD
indicator.

### CMD 0x13: IKE sensors (0x024266)

Only when `0xFD02.12` is set (coding: use the sensor frame for the picture lock). Sets `0xFD02.13` (sensor frame
seen). Then `0xFD04.0` (picture allowed) = data1 bit 0 clear (engine not running), or data0 bit 0 set (handbrake),
or `(data1 & 0xF0) = 0xB0` (gear in Park). Then the picture lock is re-evaluated.

In the references the gear is the high nibble of data1: 0xB = Park, **0x1 = Reverse**, 0x7 = Neutral, 0x8 = Drive.
The firmware tests only 0xB; reverse is not used for anything.

### CMD 0x47: BMBT soft buttons (0x0355C8)

Reads only data0 bit 1, which the NavCoder decoder names `LCD_Over_Temperature` (bit 0 is the video module's own
over-temperature). data1 (INFO / SELECT) is not read.

- **Bit 1 set** (if `0x8460` is not already 2; then `0x8460` := 2, "monitor over temperature"):
  - simple mode: `0x8448` := 1, screen code 7, sends `3B 05 BB 4F 12 00` and `3B 05 F0 4F 12 01` (picture back to
    the GT);
  - bus C navigation mode: sets `0xFD06.5` (blocks keys and the camera), writes `ED 04 3B 47 02` to bus C slave
    0x92, leaves the TV screen, `0xBD49` := 0xFF, switches to the GT picture.
- **Bit 1 clear** (if `0x8460` was 2; then 0):
  - simple mode: clears `0x8448` and `0xFD06.5`, screen 0x0D, `0x844C` := 0 (sound back to the radio), audio refresh;
  - bus C mode: clears `0xFD06.5`, writes `ED 04 3B 47 00` and `80 04 FF 11 00` to bus C, sends `ED 03 80 10`.

### CMD 0x05: service-mode ident request (0x026D1E)

If data0 = 0, replies `ED 13 <sender> 06` followed by the ident block (EEPROM ids 0x54-0x5E, the constant 0x11 and
four zero bytes). The GT sends `3B 04 ED 05 00` for its service-mode version page. No SRC or DST test: any device
gets an answer. The same data as diagnostic job 0x00.

### CMD 0x5B: LCM indicators (0x024890)

Only SRC 0xD0. data0 bit 0 (parking lights on) sets or clears `0xFD00.13`, then the OSD colour scheme is reloaded
(0x02ADDA picks scheme `0x8462` instead of `0x843E` when the lights are on) and the MEGATEXT display registers are
rewritten (0x027EA4). So the lights switch the OSD to its night colours.

### CMD 0x4A: tape / LED control (0x024034)

Overheard (radio to BMBT, passes the filter as DST 0xF0 from SRC 0x68). First cancels the timer 0x024164.

| data0 | Reference | Action |
|---|---|---|
| 0x00 | radio LED off (radio off) | clear `0xFD00.1` (if on); in simple mode on screen 0x26 call 0x037F7E |
| 0x40, 0x48 | eject, mode change | clear `0xFD00.2` (if on) |
| 0x41 | execute / play | set `0xFD00.2` |
| 0x5D / 0x5E / 0x5F | Dolby B / C / off | `0x8475` bits 0-1 := 1 / 2 / 0 |
| 0xFF | radio LED on | set `0xFD00.1` |

`0xFD00.1` = radio on, `0xFD00.2` = tape playing; all of them are stored in EEPROM id 0x111.

### CMD 0x4B: tape status (0x0240C8)

Overheard (BMBT to radio). LEN 4 with data0 = 5 (no tape): clear `0xFD00.2`. LEN 5 with data0 = 6 (tape in): data1
0x81 / 0x82 / 0x84 = Dolby off / C / B (`0x8475` bits 0-1 := 0 / 2 / 1), 0x30 (transport neutral) clears
`0xFD00.2`.

## Mode flags

`0xBD47` is the I-Bus mode byte (EEPROM id 0x003, default 0x00), the installation variant:

| Bit | Meaning |
|---|---|
| 0 | mode A; with bit 1 set it is the full navigation mode, with bit 1 clear it lets DST 0x68 through the filter. Low two bits reloaded from `0x8443 & 3` at ignition off |
| 1 | set: "navigation" path (GT present, or the bus C companion); clear: simple mode, the module sends as 0x3B itself |
| 3 | monitor is not the plain 4:3 BMBT (from CMD 0x02); chooses the `4F 12 01` / `12 02` template |
| 4 | E46-type cluster (from CMD 0x15) |
| 6 | override: CMD 0x15 and CMD 0x02 do not change the mode |

With bit 1 set and bit 0 clear the module runs the **bus C mode**: it polls the slave at 0x92/0x93 and relays frames
both ways (see [Video, audio and I/O](/sw11/video-audio#bus-c)).

Bits survive `SRST` because every mode change is saved to the EEPROM first; RAM is not preserved by the reset path
(guess for the exact mechanism, the code relies on it).

## Main RAM variables

| Operand | Meaning |
|---|---|
| `0x8447` | power state 0 off, 1 accessory, 2 on |
| `0x844C` | audio-source state 0 radio, 1 TV, 2 navigation announcement |
| `0x8472`, `0x846F` | last data0 / data1 of the 4F frame sent to the BMBT |
| `0x844B` | data1 of a 4F frame from 0x1C to 0xF0 |
| `0x8460` | over-temperature state of CMD 0x47 (0 or 2) |
| `0x8496` | auxiliary heating indicator (1, 2, 3) |
| `0x8498` | OSD language index |
| `0x849E` | knob step count |
| `0xFD49` (= `0xBD49`) | current source / mode code, 0xFF = none |
| `0xBD44`, `0xBD48` | UI state (2 = TV user interface) and TV sub-state (4-8) |
| `0x851F` | current screen id |
| `0xFD04.0`, `0xFD04.13`, `0xFD04.15` | picture allowed, vehicle moving, picture blocked |
| `0xFD04.3` | camera picture active |
| `0xFD04.5` | clock shown in the TV picture |
| `0xFD06.5` | overlay / over-temperature active, blocks keys and the camera |
| `0xFD08.4` | 16:9 monitor |
| `0xCAC8`-`0xCAE0`, `0xC8BC` | time and date text buffers |
| `0xC762` | transmit buffer |

## Not read

0x02ADDA beyond its table walk, 0x01EDA4, 0x0338B0 in detail, 0x022778, 0x020CEA, 0x028DC2, the DST 0xBB branch of
0x02CD78, and the meaning of source nibbles 4, 8 and 9 of CMD 0x4F.
