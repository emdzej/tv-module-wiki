# Open items

Every byte of the image is classified, and every undecoded run of 32 bytes or more is data. What is left cannot be
settled from the dump or the documents in the repository: it needs a measurement, a capture or more reading. Each
item lists what is known, why the dump cannot answer it, and what would close it. Source:
[`analysis/OPEN_ITEMS.md`](https://github.com/emdzej/tv-module-wiki/blob/main/analysis/OPEN_ITEMS.md).

## The list

| # | Item | Known | Why the dump cannot answer it | What closes it |
|---|---|---|---|---|
| 1 | MEGATEXT bit positions, register and command numbers | **Closed** by the Siemens manual set: register map, command numbers, bus protocol, display-word bit tables ([OSD](/sw11/osd)) | remaining work is reading, not missing input: the start-up register tables and the cell tables are not worked through | none needed; a bench check of one command sequence would confirm the reading |
| 2 | OSD colour RGB values | **Mostly closed**: the firmware loads CLUTs 2-7 from four colour schemes in the EEPROM; defaults decoded. The colour byte has the foreground in bits 6-4 | still missing: colours from fixed RAM bytes, the hard-wired CLUT 0-1 values, which nibble is red | trace the start-up data for RAM 0xCA78-0xCABF; one photo of a known screen for the nibble order |
| 3 | Which board signal each TEA6420 input carries | the bytes written per state ([Camera and audio source](/sw11/camera-audio#the-decision-function-and-the-bytes-sent)) | wiring is not in the firmware | board netlist, or a continuity check from the TEA6420 input pins to the connector |
| 4 | Which connector pin feeds PCF8574A 0x70 bit 7 (the camera trigger) | **confirmed by the owner**: the camera is triggered by shorting a connector pin to ground, matching the active-low bit 7; only the pin number is not recorded | wiring | note the pin number from the connector pinout |
| 5 | Identity of the bus C slave at 0x92/0x93 | protocol, polling conditions, frame format ([Video, audio and I/O](/sw11/video-audio#bus-c)) | the slave's firmware is not in this dump | read the part marking near P2.9-P2.13, or a logic capture with `0xBD47.1` = 1 and `0xBD47.0` = 0 |
| 6 | Reverse-gear value in the IKE 0x13 message | **closed from the references**: gear = high nibble of data1, Reverse = 0x1, Park = 0xB, Neutral = 0x7, Drive = 0x8; the firmware tests only 0xB | not checked on a car | one I-Bus capture in reverse |
| 7 | Loader checksum replies `1C F0` / `F1` on a real module | computed for this dump: F1 = 0xAB66 over 0x0000-0x3FFF, F0 = 0x3F57 over 0x4000-0x3FFFF | computed from the code; needs one run | one read-only loader session, or job 0x1C sub F0 / F1 from the running application |
| 8 | Accent mapping of incoming radio / telephone text codes 0xA0-0xFF | the RAM table at 0xCAEA-0xCBA9 used by 0x02C328 is built at run time | filled from received data, not from flash | an I-Bus capture of a radio or telephone text with accents shown on the module, or the emulator |
| 9 | The 0x10 prefix on raw display-list addresses, the -75 offset in 0x0299FA, four partly decoded init blocks | **explained in principle**: the blocks are teletext commands (SEARCH_PAGE, SERIAL_PARALLEL_CONVERSION, READ_CLEAR_PAGE_TRACE, ADD_ALL_PAGES, REQUEST_ALL_PAGES), not OSD drawing | parameters not yet matched field by field; the prefix not yet looked up | read the Command Interface manual sections 1.5.16-1.5.26 against the four blocks |
| 10 | Purpose of the four 30-byte "profile" sets | **closed**: four OSD colour schemes (CLUT 2-7), day / night by the light status and a user choice | | |
| 11 | I-Bus command meanings | **closed from the references**: every handled command tied to a documented message ([I-Bus](/sw11/ibus)). Left over: device address 0x1C and source nibbles 4, 8, 9 of CMD 0x4F | names are a convention outside the firmware | a capture in a car with the device that uses 0x1C |
| 12 | Which NavCoder coding option is which bit of EEPROM id 0x000 (bits 0, 1, 3, 4) | bits 5 (TV while moving) and 7 (clock) settled ([Diagnostic jobs](/sw11/diagnosis#coding-bytes)) | the option names exist only in NavCoder, whose decompile hides the control names | code the bench module once per option with NavCoder and read ids 0-1, or trace the flags `0xFD06.0`, `0xFD06.1`, `0xFD00.7`, `0xFD00.4` in the listing |
| 13 | Whether EEPROM ids 0x11C-0x1FF are blank on a module | no constant reference found except the odd preset ids up to 0x155; 42 accessor calls use computed ids | the EEPROM is not in the flash dump | one read of ids 0x000-0x3FF with job 0x06 mode 3 on the bench module |

## Smaller open points

From the analysis notes.

**Hardware.** Pin-1 orientation and pins 20/21/81 against the datasheet; pin 47 with the pad open; the ELMOS 10020B
pinout (assumed equal to the E910.05); the "7702BI" and the SO-8 "290..." parts; the 16-pin connector; what drives the
board's power-up on bus activity; what P3.1 drives; what TEA6420 outputs 1 and 2 feed.

**Firmware.**

- Whether the watchdog is enabled in normal running (it decides what jobs 0x1C sub 0x94-0x96 do after their endless
  loops).
- The code that runs expired software-timer entries.
- The role of 0x030B16 (a state machine over RAM 0x85EA that steps `6A 34 96 xx` frames, guess: a DSP level display).
- The tuner PLL chip and the meaning of its control-word bits (TSA55xx-like, guess).
- The tension between the TDA8376 source codes and their callers (0x03 "internal CVBS" used for the GT picture, 0x5B
  "external CVBS" for the TV), which only the board wiring explains.
- What `0xFD02.14` really is (EEPROM id 1 bit 3, read as camera PAL / NTSC).
- The second-level table 0x13770 (`BB 4D -> 0x02D8A2`) and when `0xFD08.10` is set.
- 0x02ADDA beyond its table walk, 0x01EDA4, 0x0338B0, 0x022778, 0x020CEA, 0x028DC2, the DST 0xBB branch of 0x02CD78,
  and the nine variable-argument callers of `screen_switch`.
- The quirk in `cfg_read`'s fallback (it returns 0 for every id because the first default record has id 0), and the
  duplicated id 0x95 in the colour-scheme table: real bugs or misreadings.
- Whether the loader reconfigures the baud rate when entered through job 0x11.

**OSD.** The start-up register tables field by field; byte positions 1, 3, 4 and 5 in the display lists; the
unreferenced block 0x004884 (character set or bitmap download, guess); the auto-increment rule (wrap at column 40,
strongly supported guess); the pointer tables at 0x009CE2-0x009D29.

**Bus traffic.** Nothing on these pages has been compared with traffic from a car. A capture of a running system (GT,
BMBT, radio, IKE, with the module) would confirm the command names, the 0x4E source exchange and whether the radio
reacts to the module's `3B 05 68 4E 01 00`.
