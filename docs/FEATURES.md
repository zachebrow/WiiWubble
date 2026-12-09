# WiiWubble — Feature List

WiiWubble is an original survival MMO: RuneScape-style skills and tick-based play, AsciiLands-style
survival, building and towns, drawn with PlayStation 1 style "wobble" graphics. It runs on Wii, PC,
Android phones and Meta Quest, and every platform plays in the same online world.

Status legend: **[done]** works in this build · **[partial]** basic version in · **[planned]** not built yet

---

## 1. Features taken from RuneScape (mechanics, not names or art)

| RuneScape feature | WiiWubble version | Status |
|---|---|---|
| 0.6 second game tick, server decides everything | Server ticks every 600 ms; movement, gathering and combat resolve on ticks | [done] |
| Click-to-walk on a tile grid, walk/run | Click/tap/point at a tile, server finds the path; run doubles speed and drains stamina | [done] |
| Skills levelled by doing them (1–99) | 13 skills: Woodcutting, Mining, Fishing, Cooking, Firemaking, Smithing, Crafting, Construction, Foraging, Attack, Strength, Defence, Hitpoints | [done] |
| The classic XP curve (level 99 ≈ 13 million XP) | Same public formula, so levels feel like RuneScape | [done] |
| Gathering from nodes that run out and respawn | Trees, ore rocks (copper, tin, iron, coal), fishing spots and berry bushes deplete and grow back | [done] |
| Tool tiers gated by level | Bronze/iron axes and pickaxes, each needing a level and speeding up gathering | [done] |
| 28-slot inventory | 28 slots, stackable and non-stackable items | [done] |
| Bank | A personal bank that every Storage Chest opens, shared across your devices | [done] |
| Cooking with burn chance | Cooking on a campfire; burn chance drops as Cooking rises | [done] |
| Firemaking (logs + tinderbox) | Light fires anywhere on open ground; fires burn out | [done] |
| Smelt ore into bars, smith bars into gear | Furnace makes bronze/iron bars, anvil makes tools and weapons | [done] |
| Melee combat with Attack/Strength/Defence/Hitpoints | Tick-based combat with accuracy and max-hit rolls, XP split by style | [done] |
| Monsters with drops | Chickens, Mudlings, Wolves (wolves get bolder at night) | [done] |
| Context action on things (Chop, Mine, Fish, Attack…) | One "Act" button does the right thing for what you point at; the hover label shows it | [done] |
| General store | A Trader at spawn buys and sells basics for coins | [done] |
| Public chat | Global chat box on every platform (Wii shows it, typing via USB keyboard is planned) | [partial] |
| Construction skill | Build walls, floors, doors, fences, beds, chests, furnaces, anvils, workbenches, campfires | [done] |
| Minimap | Top-right minimap of terrain, players and monsters | [done] |
| Player trading | Give an item to a player standing next to you | [partial] |
| Grand Exchange style market | Player buy/sell offers | [planned] |
| Quests | Story quests | [planned] |
| Prayer, Magic, Ranged | Extra combat styles | [planned] |

## 2. Features taken from AsciiLands

| AsciiLands feature | WiiWubble version | Status |
|---|---|---|
| Survival bars: Health, Stamina, Hunger | Hunger drains as you work and run; starving stops Health regrowing; Stamina drains when running | [done] |
| Weight limit slows you | Heavy packs (over 28 kg) stop running | [done] |
| Day/night clock, nights are more dangerous | 24 minute day; the world darkens at night and wolves hunt | [done] |
| Rest points (bed/camp sets your respawn) | Use a Bed you built to set your respawn | [done] |
| Death drops your pack into a grave | Your inventory drops into a grave for 10 minutes; anyone can loot it after 2 minutes, you any time | [done] |
| Camps, campfires, workstations | Campfire, Furnace, Anvil, Workbench are buildings you place | [done] |
| Land claims and towns | Claim Flag protects a 7-tile radius so only you can build or tear down there | [done] |
| One shared persistent world | One server world, saved to disk, shared by every platform | [done] |
| Biomes | Ocean, beach, grassland, forest, hills, mountains and snow from the same world seed | [done] |
| Guest + linked accounts | Username/password accounts with hashed passwords; one account works on every device | [done] |
| Touch controls on phones | Tap to walk/act, pinch to zoom, on-screen buttons | [done] |
| Taming pets, sailing, bosses, nations | Bigger AsciiLands systems | [planned] |

## 3. WiiWubble's own features

- **PlayStation 1 wobble look** on every platform: vertices snap to a low-resolution screen grid (the
  wobble), wavy affine textures, 15-bit colour with dithering, low internal resolution, flat lighting.
- **VR tabletop crossplay**: on Quest you trace a circle on your real floor or table (passthrough), set
  the play area height and radius, and the world appears as a round diorama sitting there. Walk with the
  thumbstick and the world scrolls under you; zoom the diorama in and out. VR players are in the same
  world as Wii, PC and phone players.
- **Zoom on every device**: mouse wheel, pinch, controller triggers/shoulders, Wii +/−, VR grip or stick.
- **Controller support**: keyboard + mouse, touch, any browser gamepad (Xbox, PlayStation, Switch Pro,
  8BitDo, generic), Quest Touch controllers, Wii Remote (pointer), Wii Remote + Nunchuk, Classic
  Controller, and GameCube controllers on Wii.
- **Blender assets**, generated by script, checked for seams (open edges, duplicate vertices, flipped
  normals) and rendered so they can be looked at before export.
- **Music and sound** with the UNDERTALE soundfont's instruments: original title, day, night and combat
  tracks that change with the game, and sounds for chopping, mining, fishing, cooking, smithing, building,
  doors, combat, eating, trading, levelling up, dying, chat and menus. Same sound bank on web, VR and Wii.

## 4. Platforms

| Platform | How it runs | Status |
|---|---|---|
| PC (Windows/Mac/Linux) | Browser client served by the game server | [done] |
| PC VR (Link/SteamVR) | Same client, "Enter VR" button, virtual table | [done] |
| Android phone | Installable web app (PWA); Bubblewrap config to wrap it as an APK | [partial] — APK not built here (no Android SDK on this PC) |
| Meta Quest | Quest Browser PWA with AR passthrough tabletop; same Bubblewrap APK path | [partial] — APK not built here |
| Wii | Native homebrew (libogc + GX), `.dol` for the Homebrew Channel, talks to the same server over TCP | [done] |
