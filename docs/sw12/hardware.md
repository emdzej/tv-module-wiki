# Hardware

LEAR PCB **037253 e10**. Identified from photos of the board; the markings are partly under conformal coating.

![The CPU side: SDA 6000 bottom right, VDP 3134Y above it, KONGO2 bottom left](/sw12/board-cpu.webp)

## Chips

| Part | Marking | Package | Role | Firmware side |
|---|---|---|---|---|
| CPU / display generator | Micronas **SDA 6000 A23** | P-MQFP-128 | C166 core, OSD / graphic accelerator, ASC0, I2C | everything |
| Video processor | Micronas **VDP 3134Y B2** | PLCC-68 | multistandard decoder + back end | I2C **0x8E** = front end (FP interface: subaddress 0x35 in `vdec_fp_write` 0x0955B0; FP 0x20 standard, 0x21 input), I2C **0x8A** = back end (init table 0x036F52) **(guess, from the VDP 313xY family addressing)** |
| I/O chip | Atmel **T8UG2022CBX "KONGO2 LEAR"** | TQFP-64, own crystal | Lear custom chip | I2C 0xE0 / 0xE2, RTOS task `kongo` 0x094EF2 ([I/O chip](/sw12/io-chip)). No public datasheet. Has its own clock, so probably a microcontroller with its own program; the stock camera trigger wire most likely ends here |
| SDRAM | ISSI **IS42S16400A-7T** | TSOP-II 54 | 64 Mbit = 8 MB | CPU 0x800000+ (application copy, frame buffers) |
| Flash | next to the SDRAM, standard flash package, marking not read yet | | program memory, 1 MB | assumed Am29F800BB from the 19-sector loop in the boot code; to be checked against the marking |
| Bus transceiver (guess) | ELMOS **10020B** | SO-16, near the connector | probably I-Bus | ASC0 (P3.10 / P3.11, pins 88 / 89), to be confirmed by continuity |

![The SDA 6000](/sw12/sda6000.webp)

### SDA 6000 identity

Read on the bench over diagnosis (reads only):

| Register | Value | Meaning |
|---|---|---|
| IDMANUF (0xF07E) | 0x1828 | manufacturer field 0x0C1 = Infineon |
| IDCHIP (0xF07C) | 0x0002 | CHIPID 0x00, revision 0x02 |
| IDMEM, IDMEM2 | 0 | no on-chip program memory |

The SDA 6000 is the CPU, the teletext slicer and acquisition, the I2C master and a pixel display generator with a hardware graphic accelerator, all in one. There is **no separate display or teletext chip** on this board. Its reference is the Infineon *SDA 6000 Teletext Decoder with Embedded 16-bit Controller M2* user's manual, version 2.1 (public copy at [keil.com](https://www.keil.com/dd/docs/datashts/infineon/sda6000.pdf)).

The chip has one UART, ASC0 (P3.10 TxD0, P3.11 RxD0), plus the synchronous SSC, the I2C master and an ADC. No second ASC. See [Boot, memory and interrupts](/sw12/boot-memory#serial-interfaces).

![KONGO2, the Lear I/O chip](/sw12/kongo2.webp)

![The memory side: SDRAM and flash](/sw12/board-memory.webp)

## Bootstrap-loader pins

The SDA 6000 carries the C16x bootstrap loader (BSL) in on-chip ROM. Pins on the P-MQFP-128:

| Pin | Signal | Note |
|---|---|---|
| 22 | P4.0 / A16 | low at the end of reset = BSL. Also a flash address line: pull it low through about 4.7 k, never hard to GND, and release it after the 0xD5 answer |
| 73 | RSTIN | reset |
| 88 / 89 | TxD0 / RxD0 | ASC0 = I-Bus. If the transceiver sits on these pins, the BSL runs over the I-Bus wire (8N1, autobaud, own echo to be skipped) |
| 46 | CSROM | flash chip select |

### The bootstrap loader {#the-bootstrap-loader}

The handshake (manual section 6.8):

1. **P4.0 low at the end of reset** (pin 22; also address line A16, so pull it through a resistor and release it after the answer, see the pins above).
2. Over **ASC0** (P3.10 TxD0, P3.11 RxD0) the host sends a zero byte, which sets the baud rate.
3. The chip answers **0xD5**.
4. The host sends 32 bytes of code that run from internal RAM and load the rest.

The BSL sets SYSCON 0x0C00, CP 0xFA00, SP and STKUN 0xFA40, STKOV 0xFA0C, S0CON 0x8001. A second-stage loader then needs the external bus and SDRAM set-up of the reset code ([Boot](/sw12/boot-memory#boot)) before it can reach the flash, and the flash commands of the firmware's driver (AMD or SST, through REDIR1, see [Flash programming](/sw12/flash-programming#flash-chip-identification)).

It does not depend on the firmware, it reaches every sector, and **the module cannot be bricked through it** (the loader is in the chip). It needs the board opened once to reach P4.0, and ASC0 runs over the I-Bus transceiver, whose bit compare will probably block the loader's answer (below).

## The ELMOS 10020B and the bootstrap loader

The SW 11 module has the same transceiver. Its bit-compare function switched the transmitter off whenever the host's `0x00` held the bus low while the CPU's TxD was high, so the C165 boot loader's answer never reached the bus (emdzej.pl bench note [the C165 boot loader](https://emdzej.pl/bench-notes/bmw-tv-tuner-c165-boot-loader)). Expect the same here.

Fixes that worked on SW 11 or are expected to work:

- **Split link:** send on the I-Bus, listen on SDA 6000 pin 88 (TxD0) with a TTL adapter.
- **SEN/STA pulled low** for the session.

Use a non-echo (plain) second-stage loader on the split link.

## Still to check on the board

| What | Why |
|---|---|
| Continuity ELMOS 10020B to SDA 6000 pins 88 / 89 | confirms the I-Bus is on ASC0 and the BSL can run over it |
| P4.0 (pin 22): existing pull resistor or boot pad | needed to enter the BSL safely |
| Flash marking | confirms Am29F800BB vs an SST part (the firmware supports both, see [Flash programming](/sw12/flash-programming#flash-chip-identification)); the BSL can also read the chip ID |
| Where the camera trigger wire's trace goes | hypothesis: to KONGO2 ([I/O chip](/sw12/io-chip#the-camera-trigger-wire)) |
| What is wired to P2.12 (external interrupt 4, `diag_int`) | unknown; an edge-test input used by a self-test |

## Condition

Flux / corrosion deposits around the SDRAM, the SDA 6000 and several passives; one part right of the SDA 6000 shows rust-coloured residue. Clean with IPA before probing.
