# WiiWubble network protocol

Plain text, one message per line (`\n`), words separated by spaces. The same protocol runs over
WebSocket (`/ws`, browser / phone / Quest) and raw TCP (port 8081, Wii). The server runs a
600 ms game tick and is the only authority on positions, items and combat.

## Client → server

| Message | Meaning |
|---|---|
| `HELLO <ver> <platform>` | Say hi; platform is `pc`, `phone`, `quest`, `vr` or `wii` |
| `REG <name> <password>` / `LOGIN <name> <password>` | Create an account / log in |
| `WALK <x> <y>` | Walk to a tile (server finds the path) |
| `STEP <dx> <dy>` | Joystick step: move 1 tile (2 when running) in a direction |
| `RUN 0/1` | Walk / run |
| `ACT <x> <y>` | Do the obvious thing at a tile: chop, mine, fish, pick, attack, open, trade, walk |
| `BUILD <kind> <x> <y> <rot>` / `DEMOLISH <x> <y>` | Construction |
| `CRAFT <recipe> <count>` | Craft at a nearby station |
| `EAT`, `WIELD`, `DROP`, `LIGHT <slot>` · `UNWIELD <slot>` | Inventory actions |
| `BANK DEP <slot>` / `BANK WD <index> <n>` | Bank (after opening a chest) |
| `SHOP BUY <item> <n>` / `SHOP SELL <slot>` | Trader |
| `GIVE <playerId> <slot>` | Hand an item to a player next to you |
| `CHAT <text>` | Global chat |

## Server → client

| Message | Meaning |
|---|---|
| `WELCOME <id> <seed> <size> <tick> <dayTicks> <traderX> <traderY>` | Logged in |
| `ITEM`, `RCP`, `BLD`, `SHOP` | Item, recipe, building and shop definitions (clients are data-driven) |
| `P <id> <x> <y> <name> <platform> <hp> <anim> <weapon>` / `PL <id>` | Player state / left |
| `M <id> <kind> <x> <y> <hp> <dead>` | Monster state |
| `B <x> <y> <kind> <rot> <owner> <open>` / `BR <x> <y>` | Building placed / removed |
| `R <x> <y> 0/1` | Resource node depleted / grown back |
| `S <skill> <level> <xp>` | Skill |
| `INV <28 slots>` · `GEAR` · `BANK` | Inventory, worn gear, bank |
| `V <hp> <max> <hunger> <stamina> <weightKg> <run>` | Vitals |
| `T <tick>` | Clock sync (day/night) |
| `MSG <text>` · `CHAT <name> <text>` · `ERR <text>` | Messages |
| `HIT <mobId> <dmg>` · `HITP <playerId> <dmg>` · `HURT <dmg>` | Combat |
| `OPEN shop` / `OPEN craft <station>` | Open a menu |

The terrain is not sent: every client generates it from the seed with the same integer-only code
(`shared/world.js`, ported exactly to `wii/source/world.c`; checked by `tools/check_world_port.py`).
