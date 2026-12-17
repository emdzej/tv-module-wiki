# 86945298 SW12: I-Bus reception and command handling

Source: `../full.asm`. Tasks and interrupts in `rtos_tasks.md`. **Fact** = read from the listing, **(guess)** = interpretation. Message names in the right column are the usual BMW ones (as in the SW11 notes, `../../../analysis/handlers/ibus_commands.md`); the module's use is from the code.

## 1. Path of a received frame

1. `IBUS_rx_int` (ASC0 receive, vector 0x2B, body 0x05FB24) and `IBUS_T4_int_process` (timer 4) assemble frames.
2. The task `ibus_receive` (0x099F34) takes each frame from mailbox 0xC08210 and keeps source, destination and command ([R0+0x0E], [R0+0x0C], [R0+0x10]).
3. Frames from **0x3F** (diagnosis) addressed to 0xED go to the diagnosis path (a message of type 0x0F, size 0x28).
4. While the programming flag 0xC08068 is set, only `80 .. .. 11` (IKE ignition) is accepted.
5. Otherwise a compare chain on the **source** (0x09A076):

| Source | Device | Branch |
|---|---|---|
| 0x50, 0x5B, 0x6A, 0x80, 0xC8 | MFL, IHKA, DSP, IKE, telephone | 0x09A67E: per-source command filter (IKE commands 0x24, 0x2A, 0xA6, 0x42; IHKA 0x83; DSP 0x35, ...) for frames to 0xE7 / 0xFF / 0x3B / 0x80 |
| 0xF0 | BMBT | 0x09A1D4: only while RAM 0xC13938 is not 0 and 0xC13932 is not 3; buttons and the 0x13-style frames |
| 0x68 | radio | 0x09A0B8: frames to 0x3B, 0xBF, 0xFF or 0xE7 (radio display texts and similar) are copied into a message 0x380 for the display side (mailbox at page 0x302 offset 0x2E17) |
| other | | 0x09A826 |

6. 0x09A826, an accept filter on the **command** (any source unless noted): 0x01 (only to 0xED or 0x3B), 0x02, 0x11, 0x13, 0x15, 0x18, 0x47 (only from 0xF0 or 0x46), 0x48, 0x4A, 0x4B, 0x4D (only from 0xBB), 0x4E, 0x4F, 0x5B; 0x4C is dropped. Accepted frames are posted as message **0x10** to the mailbox at page 0x302 offset 0x1741, which is `ibus_control`'s.

## 2. `ibus_control` (task 0x06F77A): the command handlers

Message 0x10 goes to 0x06F918, which switches on the command byte:

| Command | Handler | Usual meaning | What the code does (where read) |
|---|---|---|---|
| 0x01 | 0x06E13C | device status request | |
| 0x02 | 0x06E1AA | device status reply | |
| 0x11 | 0x06E6C4 | ignition status | |
| 0x13 | 0x06EA9E | IKE sensor status (handbrake, gear) | **driving lock**: only if EEPROM id 0x01 bit 4 is set (RAM 0xC1392A; the same bit as on SW11, "use the IKE sensor frame"): 0xC13946 = 1, and the picture is allowed (0xC13947 = 1) when data byte 0 bit 0 (handbrake) is set or the gear nibble of byte 1 is 0xB, then `0x06ED30` re-evaluates. Reverse gear is not used |
| 0x15 | 0x06EB12 | country / unit coding | |
| 0x18 | 0x06EDE4 | speed and RPM | (driving lock) |
| 0x47 | 0x06EE80 | BMBT soft key | sends message 0x21B to the display side (mailbox 0x302:0x2E17, which also gets the radio texts and the day / night state); some values call `0x06DD60` / `0x06DE32` |
| 0x48 | 0x06EF3A | BMBT button | button **0x34 (MENU)** sends message 0x208 to `video_switch` (mailbox 0x302:0x3747): menu / picture switching |
| 0x4A | 0x06EFC2 | monitor / cassette control | |
| 0x4B | 0x06F11A | | |
| 0x4D | 0x06F1F2 | (from 0xBB) | |
| 0x4E | 0x06E59A | radio source / audio | |
| 0x4F | 0x06F4A6 | monitor control | |
| 0x5B | 0x06F622 | lamp status (LCM) | **day / night**: when bits 0-1 of data byte 0 (side / low beam) are set, reads EEPROM ids 0x50 and 0x51 and sends message 0x216 (state 2) to the display side (mailbox 0x302:0x2E17); state kept in 0xC13958. **(guess)**: monitor brightness for night |

`ibus_control` also handles its own message types besides 0x10 (0x211, 0x21C, 0x227, 0x228, 0x270 and others in the chain at 0x06F7F4), including the start-up restore of the camera state from EEPROM id 0x62 (`boot_memory_interrupts.md` section 7).

## 3. The audio source (CMD 0x4E)

**Received** (`0x06E59A`): the radio's `68 .. .. 4E ss ..`; `ss & 7` sets the audio source state in RAM **0xC13AA4**: 0 = radio (0), 1 = TV (1, or 2 when 0xC1394C = 0x1F), 4 = navigation announcement (3, and the flag 0xC1402C = 1). The state then goes to another task in message 0xAC (`camera_on` sends the same message). Same model as SW11 (`../../../analysis/handlers/camera_and_audio_source.md`).

**Sent** (`0x0979DC (R8 = source)`): `3B 05 68 4E <source> <byte>` to the radio, posing as the navigation computer (0x3B), only when the source differs from the last one sent (RAM 0xC13950); byte 5 is 0, or for source 4 the bytes in 0xC08061 / 0xC08062. Not sent while 0xC13932 = 3 **(guess: a navigation computer is present and switches the radio itself)**. Callers:

| Caller | When |
|---|---|
| task `sound` at 0x09BEBC | the normal request: source = RAM 0xC14037, skipped while the camera is on (0xC13951) or a navigation announcement runs (0xC1402C = 1) |
| CMD 0x02 handler (0x06E454) | after a device status reply (re-sends the request) |

## 4. Sending

`0x099DE2 (R8:R9 = frame: source, length, destination, command, data...; R10 = flags)` checks the length (at most 0x25), posts the frame to the task `IBUS_tx` (message 0x0B, mailbox at page 0x302 offset 0x15C1) and waits for completion (0xC08214). 204 call sites. Frames built from constants (the other sites take the header from RAM, for example diagnostic replies to the requester):

| Frame | Where | Meaning |
|---|---|---|
| `3B 05 68 4E ss xx` | 0x0979DC | audio source request to the radio (section 3) |
| `3B 04 F0 4F 00` (or to **0x46**) | 0x097650, called by `camera_on` and 2 others | monitor control to the BMBT, data 0; sent to 0x46 instead when EEPROM id 0x03 bit 5 is set |
| `3B .. F0 4F ...` | 0x06D754, 0x06E40E, 0x06E434, 0x0976AA, 0x0977E2, 0x097944 | monitor control (source, power, format) |
| `3B .. BB 4F ...` | 0x097944 | monitor control to 0xBB |
| `3B .. 80 41 ...` | 0x0CDD62 | OBC request to the IKE |
| `3B .. 6A 34 ...` | 0x0E7584, 0x0E75E0, 0x0E764E, 0x0E7C9C | DSP set-up |
| `ED .. 3F A0 ...` and other `ED ..` replies | diagnosis handler (0x0847xx-0x0889xx) | diagnostic replies |

So without a navigation computer the module talks to the BMBT, the radio, the IKE and the DSP **as 0x3B** (the GT's address), as SW11 does in its own-menu mode.

**EEPROM id 0x03 bit 5 = monitor type** **(guess, strong)**: it selects the monitor's address (0xF0 BMBT or 0x46) for the 0x4F frames and the display timings in `video_setup` (0x8A registers 0x7E / 0x5B / 0x57, 0x8E register 0x22 = 0x44 or 0x28). This module: id 0x03 = 0x1B, bit 5 clear (BMBT).

## 5. Reverse gear

Stock SW12 does not react to reverse on the I-Bus: the 0x13 handler only uses the handbrake and park bits for the driving lock, and the 0x5B handler only the lighting bits. Consistent with the stock trigger being a wire (`io_chip.md`).

## 6. Open

- The handlers marked without a description, and the per-source filter at 0x09A67E in full.
- The rest of the transmit side (`IBUS_tx`, `MenuTxIbusProcess`); the 0x4E request is in section 3.
- `MenuRxIbusProcess` (0x0C8B84) and the display side behind mailbox 0x302:0x2E17: how soft keys move through the menus (the I-Bus side of the key path is in section 2).
