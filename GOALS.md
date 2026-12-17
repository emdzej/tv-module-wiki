# Goals

1. Full analysis and disassembly of the firmware dump, everything documented (`analysis/DISASSEMBLY.md` and `analysis/handlers/`). Status: code coverage complete; open items are listed in DISASSEMBLY.md section 13.
2. **Prevent the module from switching the audio source from the current one to TV, when that is wanted** (so the car keeps playing the current source, for example radio or the navigation audio, while the module is on or in the background). Status: not started beyond locating the code (below).
3. Keep the repository ([emdzej/tv-module-wiki](https://github.com/emdzej/tv-module-wiki)) and the [c166dis](https://github.com/emdzej/c166dis) tool up to date.

Further goals (added later; each is a documented deliverable of the analysis):

4. I-Bus command handling: full list of handled commands and what each does. Status: handler table decoded and every command tied to a documented BMW message (wilhelm-docs, NavCoder decompile, BlueBus); not checked on a car (`analysis/handlers/ibus_commands.md`, "Message names, cross-checked").
5. OSD handling: how the firmware draws text and menus. Status: display lists, bus B writers and the cell model documented; the full MEGATEXT manual set is now in `ref/megatext/` and mapped to the firmware in `megatext_manuals.md` (registers, commands, display words).
6. OSD colours: Status: colour byte = foreground bits 6-4, background bits 3-1, CLUT select in the next byte; the firmware loads CLUTs 2-7 from four colour schemes in the EEPROM, defaults decoded (`megatext_manuals.md` section 5). Open: fixed-RAM colours and the red/blue nibble order.
7. OSD translations: Status: five-language (DE, EN, FR, IT, ES) label tables located, 22-byte records (`DISASSEMBLY.md` section 8, `osd_format.md`). To do: a full text export per language.
8. Free (blank) space in the image (see "Free space" below).
10. Reading and writing flash through I-Bus commands (see "Flash access over the I-Bus" below).
11. Overriding the backup-camera (reverse) switch through the I-Bus. Status: not started; needs the camera/reverse input found in the I/O code (port pin or PCF8574A bit) and the I-Bus message that carries reverse gear.

## Goal 2: where to start

The audio source is chosen by the TEA6420 matrix (I2C bus A, address 0x98), see `analysis/handlers/datasheet_decode.md` section 2 and `analysis/handlers/peripherals.md` section 2.3.

- Writer: 0x01EC6C writes the two TEA6420 bytes (output 2 first, 0x20, then output 1) from the state bytes 0x843B and 0x843F. 0x01EB4A initialises the state, 0x01EB6E is the mute/unmute path, 0x01EB9E/0x01EC46 mute (input code 5) before a change.
- Decision inputs: the flags `0xFD02.7` (mute during tuning), `0xFD00.11` (after lock), `0xFD04.8`, `0xBD47` bits 0-3 (bus-driven mode and start-up state), and 0x844C.
- Start-up values: 0x843B = 3 (input 4) and 0x843F = 5 (mute).
- Open fact needed first: which board signal each TEA6420 input is wired to (not visible in the code; needs the netlist or a measurement, so which input is "TV audio" is unknown).
- Settled: the audio source is asked of the radio with CMD 0x4E, "radio source" (`3B 05 68 4E 01 00` = TV, `00 00` = radio, value 4 = navigation announcement). In navigation mode the GT sends it and the module only overhears it; in simple mode the module sends it itself with SRC 0x3B (`0x01ED04`). So the radio switches to TV sound because of that frame, and the TEA6420 route follows the same state (`0x844C`).
- The EEPROM layout, its save path and the ids the code never references are in `analysis/handlers/diag_jobs.md` section 16a.

## Free space (goal 8)

Blank (0xFF) runs of at least 64 bytes in dump-1.bin, total 38,912 bytes (15% of the image):

| Range | Bytes | Note |
|---|---|---|
| 0x09D4A-0x0FFFF | 25,270 | largest block; segment 0, after the OSD data, inside the 0x8000-0xFFFF 32 KB flash sector (that sector also holds OSD data, so changing it means erase and rewrite of the whole sector) |
| 0x36118-0x36FFF | 3,816 | between the app header/init table at 0x36000 and the second init table at 0x37000 (parts are part of the start-up tables; check before use) |
| 0x0329A-0x03FFF | 3,430 | inside the boot sector (0x0000-0x3FFF), which the loader refuses to write |
| 0x023C8-0x02FFF | 3,128 | boot sector as well |
| others | < 900 each | small gaps, partly boot sector |

Flash can only be written 1-to-0 without an erase, so changing used bytes needs their sector erased and rewritten (the loader has `1C F2` erase and `07 02` write).

## Flash access over the I-Bus (goal 10)

Much of this already exists in the firmware (`analysis/handlers/diag_jobs.md`, `DISASSEMBLY.md` section 10): diagnostic job 0x06 reads any address 0-0x7FFFF, job 0x07 writes RAM and EEPROM, job 0x11 jumps to the RAM loader, whose commands `06 02` read flash, `07 02` write flash, `1C F2` erase, `1C F0/F1` checksum, `F7` baud are all framed as I-Bus messages (`3F LEN ED cmd ... XOR`). No authentication is needed. **Read half done (2026-12-08):** `bsl/ibusdump.mjs` read the whole flash from the bench module with job 0x06 mode 2 (20 bytes per request, at the 0x40000 alias, 18 minutes) with the stock firmware running; the result `ibus-1.bin` is byte-identical to `dump-1.bin`. No boot pad or hardware access is needed for reading. What is missing: the write half, i.e. a tool that drives the loader commands.

## Goal 12: bench experiments without flashing (added 2026-12-08)

Aim: try MEGATEXT commands and colours on the bench module over the I-Bus with the stock diagnostic jobs.

What the stock firmware already gives (`analysis/handlers/diag_jobs.md`, `megatext_manuals.md` section 6):

| Need | Stock job |
|---|---|
| Write any MEGATEXT register, run any MCI command, write display memory | job 0x1C sub 0x06 (raw bus B write: subaddress + data) |
| Read MEGATEXT registers (status, error code, return values) | job 0x1B sub 0x03 |
| Read and write RAM (0xC000-0xFFFF) and flags | job 0x06 mode 5 / job 0x07 mode 5 (up to 31 bytes per write) |
| Read flash and EEPROM, write EEPROM | job 0x06 modes 2, 3 / job 0x07 mode 3 |
| Raw I2C bus A (TDA8376, TEA6420, expanders) | job 0x1C sub 0x00, job 0x1B sub 0x00 |

So "I-Bus commands for MEGATEXT commands" exist already. What is missing is a host tool that builds the sequences (parameters, CMD_RUN, command number, poll, read back).

The firmware has no job that calls an address.
