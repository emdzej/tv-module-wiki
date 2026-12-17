# tv-module-wiki

Source for **https://tv-module-wiki.bimmerz.app**, plus the reverse-engineering notes, firmware dumps and tooling
behind it, for two BMW TV tuner modules:

- **6 911 221 SW 11** (board 37137, Infineon SAF-C165-LM, AMD AM29F200BB flash): the files at the top level.
- **6 945 298 SW 12** (LEAR board 037253, Micronas SDA 6000, 1 MB flash): `86945298/`.

```bash
pnpm install
pnpm docs:dev     # the wiki, from docs/
```

> The firmware dumps and the vendor manuals and datasheets in `ref/` remain the property of their respective
> owners and are included for research and interoperability.

## Where to start

| Path | What |
|---|---|
| `GOALS.md` | Project goals with status, free-space and rewrite assessment, flash access over the I-Bus, bench experiments. |
| `analysis/OPEN_ITEMS.md` | Everything that cannot be settled from the dump, and the measurement or document that would close each item. Read this before trusting any "guess". |
| `notes.md` | Hardware notes: chip inventory, pins, bootstrap-loader entry, bench log, how the flash was read. |
| `analysis/DISASSEMBLY.md` | The main document: architecture, boot flow, the RAM flash loader, interrupts, I-Bus receive/dispatch/transmit, diagnostic jobs, hardware buses, data regions, confidence and what remains. |
| `analysis/full.asm` | The disassembly (48,275 instructions, 1,086 functions). Named functions carry a name on the header line. |
| `analysis/handlers/` | Detailed write-ups: I-Bus commands, diagnostic jobs, hardware layer, peripherals, helpers, gapscan functions, OSD format, MEGATEXT registers, OSD colours, SDA5273 and TDA8376/TEA6420 datasheet decodes, camera input and audio-source decision. |
| `analysis/texts/` | All on-screen texts per language (`translations.csv`: DE, EN, FR, IT, ES) and the other strings. |
| `analysis/functions.txt`, `handlers.md`, `tables.txt`, `regions.txt`, `gaps.txt`, `strings.txt`, `sfr_usage.txt` | Generated indexes. |
| `dump-1.bin`, `dump-2.bin` | Two identical reads of the 256 KB flash (sha256 `55c0b0c8da18527979f88ae0cf8f2ba5e416c5c4c12a878dbeb47ff3182cfb67`). |
| `bsl/` | Node scripts that read the flash through the C165 bootstrap loader (see `bsl/PLAN.md`). They use MiniMon and a local [PROBE](https://github.com/emdzej/probe) checkout by absolute path, so they need adjusting on another machine. `npm install` in `bsl/` first. |
| `runs/` | Logs of the bench runs. |
| `ref/` | Instruction set manual (PDF and text) and chip datasheets (`ref/datasheets/`: TDA8376, TEA6420, SDA5273, MEGATEXT display register manual) `ref/megatext/`: the full Siemens MEGATEXT manual set for the SDA 5273 (registers, commands, display words), mapped to the firmware in `analysis/handlers/megatext_manuals.md`. |
| `tools/` | The analysis scripts. |

## Reproduce the analysis

The scripts use the [c166dis](https://github.com/emdzej/c166dis) disassembler. Clone it
next to this repo, or point `C166DIS` at it:

```sh
git clone https://github.com/emdzej/c166dis ~/Projects/my/bimmerz/c166dis   # default location
python3 -I tools/analyze.py analysis      # regenerates everything in analysis/ except the hand-written files (DISASSEMBLY.md, OPEN_ITEMS.md, handlers/, texts/)
python3 -I tools/cov.py                   # quick coverage report
```

`TV_DUMP=/path/to/other.bin` analyses another image (the entry points and tables are
specific to this firmware).

## Status

Every undecoded non-blank run of 32 bytes or more is data (none is inside the code areas).
The undecoded part of the image is data: OSD display lists, label tables in five languages,
the I-Bus command table and the tuner tables. Section 13 of `analysis/DISASSEMBLY.md` lists what is
still open. Interpretations are marked as guesses in the documents.
