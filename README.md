# Alpine Gauntlet

A browser-based 3D survival cycling roguelike built with TypeScript and Three.js. Your real
power (or the built-in keyboard simulator) drives a 30-minute mountain climb through rockfall,
chasms, grizzly and sled-dog pursuits, with a roguelike perk draft between blocks.

## Run it

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check + production bundle into dist/
npm run preview  # serve the production build
```

Web Bluetooth needs a Chromium-based browser (Chrome, Edge, Opera) on `localhost` or HTTPS.
Without it the game starts immediately in simulation mode.

## Controls

| Input | Action |
| --- | --- |
| Real power meter (BLE FTMS / Cycling Power) | Watts → % FTP → zone, speed, impulse and chase pressure |
| `Space` (hold) | Sprint: adds ~+38% FTP of simulated power; in Z5–Z6 it charges impulse |
| `Space` (tap) | Hop over boulders; chasms auto-launch at ≥105% FTP with impulse ≥20 |
| `←` / `→` | Steer between lanes to dodge boulders and ice slabs |
| `1` `2` `3` (or click a card) | Pick a perk during a recovery draft (max level 2 each) |
| FTP field in the top bar | Set your FTP (100–600 W, saved in `localStorage`) |
| `×1` `×2` `×4` | Simulation speed |

## How the zones map to gameplay

| Zone | % FTP | Event |
| --- | --- | --- |
| Z1–Z2 | < 75 | Recovery valley: clear the road, rebuild shield, draft a perk on entry |
| Z3–Z4 | 75–105 | Rockfall climb: weave around boulders and ice slabs |
| Z5 | 105–120 | Sprint: charge impulse and clear chasms / outrun a grizzly |
| Z6 | ≥ 120 | All-out: finale mixes chasms and a sled-dog pack |

Hits drain shield and momentum but are never fatal: at 0 shield the run continues with no
further shield loss. Shield regenerates during recovery segments and can be raised with perks.

## Project layout

- `src/main.ts` — boot, keyboard wiring, requestAnimationFrame loop
- `src/engine/gameLoop.ts` — deterministic simulation, perks, hazard/pursuit resolution
- `src/engine/workout.ts` — zone model and workout plan loader/validator
- `src/telemetry/ble.ts` — FTMS / Cycling Power parsers, Web Bluetooth client, simulator, keyboard rig
- `src/scene/world.ts` — Three.js scene, rider, terrain, biomes, beasts, effects
- `src/ui/hud.ts` — HUD, draft/finish modals, toasts, BLE/FTP/speed controls
- `src/types/game.ts` — shared types
- `public/alpine-gauntlet.json` — the 30-minute, 11-segment workout plan
- `src/style.css`, `index.html` — layout and styling
