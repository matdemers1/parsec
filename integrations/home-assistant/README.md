# Parsec for Home Assistant

Brings your printers into [Home Assistant](https://www.home-assistant.io/) through Parsec (PARSEC-P-32). Parsec already
holds the one connection to each printer, so Home Assistant follows Parsec instead of connecting to the printers
itself: it never adds a second client to a printer's LAN connection, and it sees what Parsec sees (shared printers,
cloud and relay printers too).

It follows Parsec's live stream (`/api/printers/live/stream`, see [docs/API.md](../../docs/API.md)), so changes show up
within a second or two, and reads the full list every five minutes in case anything was missed.

## What you get

A device per printer, with:

| Entity | What it is |
|---|---|
| **Status** | One word: `offline`, `idle`, `preparing`, `printing`, `paused`, `finished`, `failed` or `error` (a print stopped by a serious or fatal printer error; warnings while it keeps printing show in Needs attention and Error instead). The one to build lights and automations on |
| Stage | What it's doing within the job, in words ("Heating the bed", "Paused: filament ran out") |
| Progress, Time left, Finishes at, Layer, Job | The print in progress |
| Nozzle, Bed, Chamber | Temperatures, with the target as an attribute |
| Filament | The spool feeding now, with its color (`rgb_color`) and how much is left |
| Speed, Error | Speed level; the first printer error in words, with every one in the `issues` attribute |
| Needs attention | On for an error, a failed print, or a stage that wants a hand (filament ran out, say) |
| Door, Connected | Door open; whether Parsec is connected to the printer |
| Chamber light | Switch it from Home Assistant: needs a **Read and change** token and control of a printer on the LAN |
| Wi-Fi signal | Off by default |

## Install

1. Copy `custom_components/parsec` into your Home Assistant `config/custom_components/` folder, and restart Home
   Assistant.
2. In Parsec, make a token under **Settings → Connections**, on the Home Assistant card. **Read only** is enough for everything but the chamber
   light.
3. In Home Assistant, **Settings → Devices and services → Add integration → Parsec**, then enter Parsec's address and
   the token.

If the token is revoked later, Home Assistant asks for a new one.

## Status lights (WLED)

`blueprints/automation/parsec/printer_status_light.yaml` shows one printer's status on a light, made for a
[WLED](https://kno.wled.ge/) strip or some of its segments. Copy it to `config/blueprints/automation/parsec/`, then
**Settings → Automations → Create automation → Use a blueprint**. Make one automation per printer.

| Status | Light |
|---|---|
| Printing | A progress bar in the printing color (WLED's Percent effect); a plain color if you leave the intensity entity empty |
| Preparing | Breathes in the printing color |
| Paused | Breathes amber |
| Error, failed | Blinks red |
| Finished | Green for 20 minutes (you choose), then idle |
| Idle | Dim warm white, or off |
| Offline for two minutes | Off. Shorter drops (a Parsec restart) leave the light as it was |

For the progress bar, pick the **Intensity** number of each light or segment you chose, and set each segment's
background color (color 2 in WLED) to black once.

To share one strip between printers, split it into segments in WLED (one per printer, or more); Home Assistant's
WLED integration then has a light and an intensity number per segment. A printer's part of the strip can be in
pieces: a strip that loops round a shelf, say, has each printer's part on the back and again on the front. Pick all
of its pieces in the one automation and they show the same thing. Turn on **Reverse** in WLED for a piece that runs
right to left, so every progress bar fills the same way. Save the segments as a WLED preset and make it the boot
preset, or WLED forgets them when it restarts.

## Trying it without printers

`dev/fake_parsec.py` is a stand-in Parsec with two made-up printers and the token `dev-token` (standard library only):

```bash
python3 dev/fake_parsec.py 8899
curl -X POST localhost:8899/fake/printers/1 -d '{"telemetry": {"state": "RUNNING", "job": {"percent": 40}}}'
```

Point a test Home Assistant at it (from Docker on a Mac: `http://host.docker.internal:8899`). Never develop against
real printers.
