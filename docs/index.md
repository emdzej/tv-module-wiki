---
layout: home
hero:
  name: TV Module Wiki
  text: BMW's TV tuner modules, documented
  tagline: Two generations of the TV tuner behind the board monitor, read out and disassembled. Hardware, firmware, I-Bus commands, diagnostic jobs, the on-screen display, and how the flash can (and can't) be reached.
  actions:
    - theme: brand
      text: Which module do I have?
      link: /modules
    - theme: alt
      text: C165 module (SW 11)
      link: /sw11/
    - theme: alt
      text: SDA 6000 module (SW 12)
      link: /sw12/
features:
  - title: 6 911 221, SW 11
    details: Infineon C165, 256 KB of flash, a MEGATEXT teletext/OSD chip. Fully disassembled, every I-Bus command and diagnostic job traced.
    link: /sw11/
  - title: 6 945 298, SW 12
    details: Micronas SDA 6000 with a graphics accelerator, 1 MB of flash, 8 MB of SDRAM and a small RTOS. Read over the I-Bus, mapped task by task.
    link: /sw12/
  - title: Reading the flash
    details: Through the C165 bootstrap loader, or over the I-Bus with the module's own diagnostic job 06, with no board work.
    link: /sw11/reading
  - title: I-Bus
    details: Which frames each module listens to, what it does with them, and what it sends as 0x3B when no navigation computer is fitted.
    link: /sw11/ibus
  - title: Camera and audio source
    details: Where the camera input is switched, the PAL / NTSC bit, and where the module forces the radio to the TV source.
    link: /sw11/camera-audio
  - title: Downloads
    details: Both flash images, the SW 12 EEPROM, and the disassembly listings, with checksums.
    link: /downloads
---

::: warning Research in progress
Everything here comes from the flash images and the bench. Statements are marked as read from the code or as a **guess**.
:::
