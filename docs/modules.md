# Which module do I have?

BMW fitted several generations of TV tuner behind the board monitor. Two are documented here. They share the
case, the label style, the I-Bus address (0xED) and the NCS coding file, and almost nothing inside.

## Tell them apart

Read the identification with diagnostic job 0x00: send `3F 03 ED 00 D1` on the I-Bus. Bytes
1-4 of the reply are the part number.

| | [6 911 221, SW 11](/sw11/) | [6 945 298, SW 12](/sw12/) |
|---|---|---|
| Ident reply | `ED 0F 3F A0 86 91 12 21 05 02 02 11 43 01 09 11` | `ED 0F 3F A0 86 94 52 98 02 02 05 13 27 04 09 12` |
| Hardware / software | HW 05, SW 11 | HW 02, SW 12 |
| Built (week/year in the ident) | 43 / 2001 | 27 / 2004 |
| Board | 37137 | LEAR 037253 e10 |
| CPU | Infineon C165 (ROMless), 18.432 MHz | Micronas SDA 6000 (C166 core, display generator and graphics accelerator on chip) |
| Flash | AMD AM29F200BB, 256 KB | 1 MB (the boot code fits an AMD Am29F800BB; not confirmed on the chip) |
| RAM | SRAM | 8 MB SDRAM (ISSI IS42S16400A); the application runs from an SDRAM copy |
| Video | Philips TDA8376 | Micronas VDP 3134Y |
| OSD | Siemens SDA 5273 MEGATEXT, character cells | the SDA 6000's own pixel display generator, two layers |
| Audio switching | Philips TEA6420 matrix | not traced yet |
| I/O | PCF8574 expanders | Lear "KONGO2" custom chip at I²C 0xE0 / 0xE2 |
| Firmware | one main loop with interrupt handlers | a small RTOS with named tasks |
| Bus transceiver | ELMOS 10020B | ELMOS 10020B |
| Flash read over the I-Bus | job 06, 20 bytes per request | job 06 mode 02, 27 bytes per request, keep requests inside one 64 KB segment |
| Flash write over the I-Bus | job 0x11 starts a RAM flash loader | job 0x11 opens a session in the application; job 07 writes only to a staging slot |
| Writing the whole flash | the bootstrap loader, or the I-Bus flash loader (job 0x11) | the bootstrap loader only (or an external programmer) |

The C165 module also came with other software levels: 6 924 749 HW 06 **SW 15** is the SW 11 program rebuilt
(same boot block, flash loader and EEPROM layout, the application moved, two new diagnostic jobs), and 6 906 923
HW 04 SW 10 has the same EEPROM layout. See [Other software: SW 10, SW 15](/sw11/sw15). The ident tells them apart:
`86 92 47 49 06 … 15` and `86 90 69 23 04 … 10`.

## What carries over

- The camera's PAL / NTSC choice is EEPROM id 0x01 bit 3 on both.
- Both talk to the radio, the BMBT and the IKE as 0x3B (the navigation computer's address) when no navigation
  computer is present.
- Both have the bootstrap loader of the C16x family in ROM, and on both the ASC0 UART goes to the I-Bus through the
  ELMOS 10020B, whose bit compare gets in the way of the loader's replies.

## What doesn't

The EEPROM layout, the video register maps, the diagnostic replies (SW 12 puts the byte count in the status byte
of a job 06 reply, not 0xA0) and every address in the firmware. Don't apply an SW 11 address or EEPROM id to an
SW 12 module without checking it on that module's page.
