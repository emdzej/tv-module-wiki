# I-Bus

How SW 12 receives, filters and answers I-Bus frames. Tasks and interrupts are on [RTOS tasks](/sw12/rtos). Message names in the "usual meaning" column are the common BMW ones; what the module does with them is from the code. Interpretations are marked **(guess)**.

## Receive path

1. `IBUS_rx_int` (ASC0 receive, vector 0x2B, body 0x05FB24) and `IBUS_T4_int_process` (timer 4) assemble frames.
2. The task `ibus_receive` (0x099F34) takes each frame from mailbox 0xC08210 and keeps source, destination and command (`[R0+0x0E]`, `[R0+0x0C]`, `[R0+0x10]`).
3. Frames from **0x3F** (diagnosis) addressed to 0xED go to the diagnosis path (a message of type 0x0F, size 0x28).
4. While the programming flag 0xC08068 is set ([Flash programming](/sw12/flash-programming)), only `80 .. .. 11` (IKE ignition) is accepted.
5. Otherwise a compare chain on the **source** (0x09A076):

| Source | Device | Branch |
|---|---|---|
| 0x50, 0x5B, 0x6A, 0x80, 0xC8 | MFL, IHKA, DSP, IKE, telephone | 0x09A67E: per-source command filter (IKE commands 0x24, 0x2A, 0xA6, 0x42; IHKA 0x83; DSP 0x35, ...) for frames to 0xE7 / 0xFF / 0x3B / 0x80 |
| 0xF0 | BMBT | 0x09A1D4: only while RAM 0xC13938 is not 0 and 0xC13932 is not 3; buttons and the 0x13-style frames |
| 0x68 | radio | 0x09A0B8: frames to 0x3B, 0xBF, 0xFF or 0xE7 (radio display texts and similar) are copied into a message 0x380 for the display side (mailbox 0x302:0x2E17) |
| other | | 0x09A826 |

6. 0x09A826 is an accept filter on the **command** (any source unless noted):

| Accepted | Condition |
|---|---|
| 0x01 | only to 0xED or 0x3B |
| 0x02, 0x11, 0x13, 0x15, 0x18 | |
| 0x47 | only from 0xF0 or 0x46 |
| 0x48, 0x4A, 0x4B | |
| 0x4D | only from 0xBB |
| 0x4E, 0x4F, 0x5B | |
| 0x4C | dropped |

Accepted frames are posted as message **0x10** to `ibus_control` (mailbox 0x302:0x1741).

## `ibus_control` command handlers

The task `ibus_control` (0x06F77A) passes message 0x10 to 0x06F918, which switches on the command byte (switch at 0x06F956):

| Command | Handler | Usual meaning | What the code does |
|---|---|---|---|
| 0x01 | 0x06E13C | device status request | |
| 0x02 | 0x06E1AA | device status reply | re-sends the audio-source request (0x06E454) |
| 0x11 | 0x06E6C4 | ignition status | |
| 0x13 | 0x06EA9E | IKE sensor status (handbrake, gear) | **driving lock**, only if EEPROM id 0x01 bit 4 is set (RAM 0xC1392A; the same bit as on SW 11, "use the IKE sensor frame"): 0xC13946 = 1, and the picture is allowed (0xC13947 = 1) when data byte 0 bit 0 (handbrake) is set or the gear nibble of byte 1 is 0xB, then `0x06ED30` re-evaluates. Reverse gear is not used |
| 0x15 | 0x06EB12 | country / unit coding | |
| 0x18 | 0x06EDE4 | speed and RPM | (driving lock) |
| 0x47 | 0x06EE80 | BMBT soft key | sends message 0x21B to the display side (mailbox 0x302:0x2E17); some values call `0x06DD60` / `0x06DE32` |
| 0x48 | 0x06EF3A | BMBT button | button **0x34 (MENU)** sends message 0x208 to `video_switch` (mailbox 0x302:0x3747): menu / picture switching |
| 0x4A | 0x06EFC2 | monitor / cassette control | |
| 0x4B | 0x06F11A | | |
| 0x4D | 0x06F1F2 | (from 0xBB) | |
| 0x4E | 0x06E59A | radio source / audio | see below |
| 0x4F | 0x06F4A6 | monitor control | |
| 0x5B | 0x06F622 | lamp status (LCM) | **day / night**: when bits 0-1 of data byte 0 (side / low beam) are set, reads EEPROM ids 0x50 and 0x51 and sends message 0x216 (state 2) to the display side; state kept in 0xC13958. **(guess)**: monitor brightness for night |

`ibus_control` also handles its own message types besides 0x10 (0x211, 0x21C, 0x227, 0x228, 0x270 and others in the chain at 0x06F7F4), including the start-up restore of the camera state from EEPROM id 0x62 ([I/O chip and camera](/sw12/io-chip#job-0x9c-camera-av-picture-persistent)).

## Audio source (CMD 0x4E)

**Received** (`0x06E59A`): the radio's `68 .. .. 4E ss ..`. `ss & 7` sets the audio source state in RAM **0xC13AA4**:

| `ss & 7` | State |
|---|---|
| 0 | radio (0) |
| 1 | TV (1, or 2 when 0xC1394C = 0x1F) |
| 4 | navigation announcement (3, and the flag 0xC1402C = 1) |

The state then goes to another task in message 0xAC (`camera_on` sends the same message). The same model as on [SW 11](/sw11/camera-audio).

**Sent** (`0x0979DC`, R8 = source): `3B 05 68 4E <source> <byte>` to the radio, posing as the navigation computer (0x3B), only when the source differs from the last one sent (RAM 0xC13950). Byte 5 is 0, or for source 4 the bytes in 0xC08061 / 0xC08062. Not sent while 0xC13932 = 3 **(guess: a navigation computer is present and switches the radio itself)**.

| Caller | When |
|---|---|
| task `sound` at **0x09BEBC** | the normal request: source = RAM 0xC14037; skipped while the camera is on (0xC13951) or a navigation announcement runs (0xC1402C = 1) |
| CMD 0x02 handler (0x06E454) | after a device status reply (re-sends the last request) |

## Sending

`0x099DE2` (R8:R9 = frame: source, length, destination, command, data...; R10 = flags) checks the length (at most 0x25), posts the frame to `IBUS_tx` (message 0x0B, mailbox 0x302:0x15C1) and waits for completion (0xC08214). 204 call sites. Frames built from constants (other sites take the header from RAM, for example diagnostic replies to the requester):

| Frame | Where | Meaning |
|---|---|---|
| `3B 05 68 4E ss xx` | 0x0979DC | audio source request to the radio |
| `3B 04 F0 4F 00` (or to **0x46**) | 0x097650, called by `camera_on` and 2 others | monitor control to the BMBT, data 0; sent to 0x46 instead when EEPROM id 0x03 bit 5 is set |
| `3B .. F0 4F ...` | 0x06D754, 0x06E40E, 0x06E434, 0x0976AA, 0x0977E2, 0x097944 | monitor control (source, power, format) |
| `3B .. BB 4F ...` | 0x097944 | monitor control to 0xBB |
| `3B .. 80 41 ...` | 0x0CDD62 | OBC request to the IKE |
| `3B .. 6A 34 ...` | 0x0E7584, 0x0E75E0, 0x0E764E, 0x0E7C9C | DSP set-up |
| `ED .. 3F A0 ...` and other `ED ..` replies | diagnosis handler (0x0847xx-0x0889xx) | diagnostic replies |

So without a navigation computer the module talks to the BMBT, the radio, the IKE and the DSP **as 0x3B** (the GT's address), as SW 11 does in its own-menu mode.

**EEPROM id 0x03 bit 5 = monitor type** **(guess, strong)**: it selects the monitor's address (0xF0 BMBT or 0x46) for the 0x4F frames and the display timings in `video_setup` (0x8A registers 0x7E / 0x5B / 0x57, 0x8E register 0x22 = 0x44 or 0x28). This module: id 0x03 = 0x1B, bit 5 clear (BMBT).

## Diagnostic jobs

Request `3F LEN ED job data XOR`, as on SW 11. The dispatcher at 0x0860A6 (task `ibus_diagnose`) accepts DST 0xED (or a header word 0x0213), then picks the handler with a compare chain on the job byte (0x0860C0-0x086130):

| Job | Handler | Known behaviour |
|---|---|---|
| 0x00 | 0x086134 | identification, `A0` + 12 bytes |
| 0x01, 0x04, 0x05 | 0x086190, 0x0861A0, 0x0861B0 | not traced |
| 0x06 | 0x086218 | read memory / EEPROM ([Reading the flash](/sw12/reading)) |
| 0x07 | 0x086228 | EEPROM write by id; in a programming session, flash write |
| 0x0B, 0x0E, 0x0F, 0x14 | 0x086256, 0x086266, 0x08626E, 0x086310 | call 0x0852FC, 0x085212, 0x085286, 0x0850D4: I/O-chip and decoder I2C registers |
| 0x11 | 0x08627E | enter the flash programming session |
| 0x1B | 0x086320 | I/O-chip output drivers; reads SFR 0xF07C |
| 0x1C | 0x08732C | I/O-chip outputs; in the session, flash erase / installer steps |
| 0x30 | 0x088A16 | jump table; fixed test-mode bytes |
| 0x9B | 0x088BA2 | display / picture index |
| 0x9C | 0x088CD2 | camera / AV picture on or off, **persistent** (writes EEPROM id 0x62) |
| 0x9D | 0x088DFC | sets 0xC13952 |
| 0x9F | 0x088E52 | diagnostic replies only |
| (no number yet) | around 0x0888C0 | writes `S0BG` with 0x6C, 0x35, 0x19 or 0x10 from request byte 7: a diagnosis baud-rate change |

The full write behaviour of every job is on [Flash programming](/sw12/flash-programming#no-ram-write-over-the-i-bus).

::: danger Jobs not to send
**0x07, 0x11, 0x1B, 0x1C and 0x9C have not been run on this module.** 0x07 writes the EEPROM (or the flash, after 0x11), 0x11 starts flash programming, 0x1C can erase, and 0x9C **writes EEPROM id 0x62 persistently**.
:::

## Reverse gear

Stock SW 12 does not react to reverse on the I-Bus: the 0x13 handler only uses the handbrake and park bits for the driving lock, and the 0x5B handler only the lighting bits. Consistent with the stock trigger being a wire ([I/O chip and camera](/sw12/io-chip#the-camera-trigger-wire)).

## Open

- The handlers without a description, and the per-source filter at 0x09A67E in full.
- The rest of the transmit side (`IBUS_tx`, `MenuTxIbusProcess`).
- `MenuRxIbusProcess` (0x0C8B84) and the display side behind mailbox 0x302:0x2E17: how soft keys move through the menus.
