# WiiWubble

A wobbly PlayStation-1-style survival MMO in the spirit of RuneScape and AsciiLands.
Chop, mine, fish, cook, smith, craft, fight and **build** in one shared online world, from a
**Wii**, a **PC**, an **Android phone** or a **Meta Quest** — all at once.

- **Play in a browser:** https://wiiwubble.zacee.party (also on GitHub Pages; see below)
- **Feature list** (what came from RuneScape, what came from AsciiLands, what's new): [docs/FEATURES.md](docs/FEATURES.md)
- **Network protocol:** [docs/PROTOCOL.md](docs/PROTOCOL.md)

![models](assets/renders/contact_front.png)

## What's in here

| Folder | What it is |
|---|---|
| `shared/world.js` | Game rules and data: terrain generator, skills and XP curve, items, recipes, buildings, monsters |
| `server/core.js` | The whole game (accounts, 600 ms tick, pathfinding, gathering, crafting, building, combat, survival, death and graves, bank, trader) with no networking |
| `server/server.js` | Node host: web client + WebSocket + raw TCP for the Wii |
| `cloudflare/worker.js` | Cloudflare host: the same game in a Durable Object, plus the web client |
| `client/` | Browser client (three.js) with the PS1 shader, touch, keyboard/mouse, gamepads, VR/AR tabletop |
| `wii/` | Native Wii homebrew client (C, libogc, GX) |
| `blender/make_assets.py` | Builds every 3D model in Blender, seam-checks them, renders contact sheets, exports `.glb` and Wii data |
| `android/` | APK packaging for Android phones and Quest |
| `tools/` | Web build, Wii↔Cloudflare bridge, bot test, terrain port check |

## The PS1 look

Every platform draws the world the same way: vertices snapped to a 320×240 screen grid
(the wobble), affine "swimming" textures, 15/16-bit colour with ordered dithering, Gouraud vertex
lighting and per-vertex fog, low internal resolution. On the Wii, vertices are projected on the
CPU and snapped before they reach the GPU, and the framebuffer is real RGB565 with hardware dither.

## VR tabletop crossplay

On Quest, press **Tabletop AR (passthrough)**. Hold the trigger and trace a circle on your real
floor or table: its centre, radius and height become the play area (or press A to use the height
and radius sliders from the ⚙ tab). The world appears as a round diorama. Walk with the left
stick and the world scrolls under you; right stick turns the world (left/right) and zooms
(up/down). Point and pull the trigger to act. Left Y/B opens the wrist menu, left X/A redraws the
area. PC VR headsets get the same mode on a virtual floor. VR players show up for everyone
else with a purple shirt and a `[VR]` tag.

## Controls

| | Walk | Act | Camera | Zoom | Menu |
|---|---|---|---|---|---|
| Mouse + keyboard | click or WASD | click / Space | right-drag, Q/E | wheel, +/− | I K C B G tabs, R run, Enter chat |
| Touch | tap | tap | drag | pinch, ＋/－ | tabs |
| Gamepad (Xbox, PS, Switch, generic) | left stick | A / Cross | right stick, LB/RB | LT/RT | Y / Start, D-pad to move, B back |
| Quest / PC VR | left stick | trigger | right stick X | right stick Y | left Y/B |
| Wii Remote (+ Nunchuk) | point + A, or stick | A | D-pad ←→ | − / + | 1 (2 = next tab), C = run |
| Classic Controller / GameCube | left stick | a / A | right stick / C-stick | L / R | y / Y, Start |

## Run your own server (PC / LAN)

```powershell
npm install
npm start
```

Open http://localhost:8080. Wii consoles connect to this PC's IP on port 8081.

## Cloudflare (online server)

```powershell
npm run deploy:cloudflare
```

Cloudflare only accepts WebSockets, so a Wii playing on the online server goes through a small
bridge on any PC on the same network as the Wii:

```powershell
npm run wii-bridge -- wss://wiiwubble.zacee.party/ws
```

## Wii

1. Download `wiiwubble-wii.zip` from the Releases page and copy its `apps` folder to the SD card.
2. Edit `sd:/apps/wiiwubble/config.txt` → `server=<IP of the PC running npm start or the bridge>`.
3. Launch WiiWubble from the Homebrew Channel. On first run it creates an account for this Wii and
   saves the name and password in `config.txt`.

Build it yourself with devkitPro: `make -C wii package`.

## Assets

Models are made in Blender by `blender/make_assets.py` (run with
`blender -b --factory-startup -P blender/make_assets.py -- .`). Each model is checked for seams:
no open edges, no edges shared by 3+ faces, no duplicate vertices, no zero-area faces, consistent
winding and outward normals. Results are in `assets/seam_report.json`, and `assets/renders/`
has front and low-back contact sheets for a visual check. The terrain can't crack, because
neighbouring tiles share the same corner heights.

## Music and sound

Four looping tracks (title, day, night, combat) and 26 sound effects, written for WiiWubble and
played with instruments from the UNDERTALE Soundfont 2 (its piano, square, saw and bass, choir,
xylophone, slap bass, strings and drums). `tools/make-audio.js` reads the soundfont, copies only
the samples it uses into `assets/audio/bank.bin` (about 1 MB) together with the note lists, and
both clients render the audio from that bank when the game starts, so loops are gapless:

```
node tools/make-audio.js "path/to/UNDERTALE Soundfont 2.sf2" --wav
```

All songs share one main theme (`THEME` in `tools/make-audio.js`) with a twist per song: plain on the
title, syncopated in major for day, minor with grace notes for night, driving minor eighths for combat.
Their middle sections use three motifs (field, black, battle) transcribed from recordings
with `node tools/transcribe.js motif.ogg`; the note lists are in `MOTIF` in `tools/make-audio.js`.
`--wav` also writes previews to `assets/audio/preview/`. The browser uses `shared/audio-render.js`;
the Wii uses the C port in `wii/source/audio.c` and loads `bank.bin` from its SD card folder.
Music and effect volume are in the Options tab. The music switches with the game: title screen,
day, night, and combat while you are fighting. The samples belong to their original owners; the
soundfont is a fan-made collection, so check its terms before reusing `bank.bin` elsewhere.

## Not done yet

- APKs for Android and Quest are not built yet (no Android SDK on the build PC). The config is in `android/`.
- The Wii build compiles but hasn't been run on a Wii or in Dolphin yet.
- VR/AR mode hasn't been tried on a real headset yet.
- Wii sound renders at start-up (a few seconds on the loading screen) and hasn't been heard on real hardware yet.
- Wii chat uses quick phrases; typing needs a USB keyboard and isn't wired up.
- Planned: player market, quests, ranged/magic, taming, sailing.
