# Saffron Bay

Original open-world crime-action driving game for the browser.
Three.js + TypeScript (strict) + Vite, Rapier physics, no backend.

> **Status: Phase 1 of 7** — project setup, test track, one drivable car, chase camera.

## Setup

Requirements: Node 20+ (tested on Node 22.12), a WebGL2-capable browser.

```bash
npm install
npm run dev          # http://localhost:5173
```

The game opens in the **garage**: a night-city showroom with the selected vehicle on a turntable (drag to spin).
- Left: every car and bike — click one (or ↑ ↓). Right: its stats and paint (click a swatch, or ← →). **Play** (or Enter) to drive.
- Top bar: your level/XP and coins. You start with 5,000 coins and earn 1 coin per 10 m driven (and 1 XP per 5 m).
- **+** next to a stat spends coins to upgrade it (5 levels each: 800 → 6,000 coins). Upgrades really change the physics: Speed raises top speed, Acceleration cuts the 0–100 time, Handling adds cornering grip and steering speed, Road Grip adds tyre grip.
- Progress is saved in the browser (localStorage key `saffron-bay:profile`). Paint options live in each vehicle's `colors` list in `src/data/vehicles.json`.
- **Race** (or the R key) opens the level select for race mode. **Play** (Enter) is free drive, unchanged.

## Race mode

Ten levels raced against 3–5 AI opponents. Each bot is a real physics car on the same Rapier controller as yours, driven by `src/ai/AiDriver.ts` through the same inputs a player uses (throttle, brake, steer). Bots follow a racing line, brake for corners, overtake, block, dodge obstacles and use boost pads. Every car collides with every other. Each bot has a personality (aggressive, balanced, defensive or competitive) and a skill level that rises with the level. Bot cars take their performance from the vehicle you pick (before upgrades), so a race is about driving rather than car choice. Upgrades give you the edge.

| # | Level | Challenge |
|---|---|---|
| 1 | Rookie Run | 3 easy bots, wide track |
| 2 | Speed Rush | long, fast harbour circuit |
| 3 | Traffic Chaos | 5 bots plus 4 slow traffic vehicles, bikes if you ride one (not ranked) |
| 4 | Sharp Corners | narrow track with hairpins |
| 5 | Obstacle Course | barriers and tyre stacks on the road |
| 6 | Rival Challenge | 3 laps against **Razor**, a faster rival |
| 7 | Slippery Roads | rain, wet asphalt, ~60% grip |
| 8 | Turbo Madness | boost pads on a long Grand Prix circuit |
| 9 | Survival Race | obstacles, and 5 heavy hits wreck you |
| 10 | Championship | 3 laps, narrow, fastest bots, obstacles and boosts |

- **HUD**: position (e.g. 2/5), lap, race time, best lap, and a live leaderboard (place, colour, name, lap and progress) taken from each car's real progress round the track. Name tags float over bots, and the minimap shows every car.
- **Finishing**: finish 1st for slow motion, confetti, fireworks, a trophy and a fanfare. Every finish shows results: place, time, best lap, distance, overtakes, collisions, prize coins and stars. From there: **Next level**, **Retry**, **Level select** or **Garage**.
- **Progress**: finishing a level unlocks the next. Stars: ★ finish, ★★ top 3, ★★★ 1st. Unlocks, stars and best times are saved in the profile, and any unlocked level can be replayed.
- **Race keys**: Esc / P pause, R puts you back on the track. On the results screen: Enter = next, R = retry, L = level select.

URL options for now (settings menu and garage come later):
- `?quality=low|medium|high|ultra` (default `high` on desktop, `low` on phones). Whatever the preset, the render resolution drops automatically when the frame rate falls under ~50 fps and climbs back when there is headroom.
- `?touch=1` shows the on-screen touch controls on a desktop (they appear automatically on phones and tablets)
- `?car=vanta|sparrow|kestrel|tempest|nomad|dune` skips the start screen and drives that car straight away (the test scripts use this); add `&paint=%231f6bff` to set its colour
- `?race=N&car=…` starts level N directly (if unlocked; otherwise opens the level select). `?levels=1&car=…` opens the level select.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check (`tsc --noEmit`) then production build to `dist/` |
| `npm run preview` | Serve `dist/` on port 4173 |
| `npm test` | Unit tests (Vitest) |
| `node scripts/inspect.mjs` | With `npm run preview` running: renders the car from 4 angles into `screenshots/car-*.png` |
| `node scripts/crowd.mjs` | With preview running: crowd close-ups, calm vs hyped |
| `npm run smoke` | Builds must exist first. Launches headless Chromium, drives the car with simulated keys, checks behaviour, saves screenshots to `screenshots/` |
| `node scripts/race-smoke.mjs` | Builds must exist first. Race mode end to end: grid, leaderboard, pause, an autopiloted race to the finish, unlock + stars, results, retry, level select |

First time running the smoke test: `npx playwright install chromium`.

## Controls

| Action | Keyboard | Gamepad (standard mapping) |
|---|---|---|
| Accelerate | W / ↑ | RT |
| Brake / reverse | S / ↓ | LT |
| Steer | A D / ← → | Left stick |
| Handbrake | Space | A |
| Camera (chase → far → hood) | C | Y |
| Reset car | R | Back/View |
| Pause (races) | Esc / P | Start |
| Enter / exit vehicle | E (not yet — phase 6) | B |
| Expand / shrink map (or click it) | M | D-pad ↓ |
| Engine sound on / off | V | X |
| Toggle help | H | — |

**Phones and tablets** (portrait or landscape): drag the left thumb pad to steer (analog, springs back to centre), hold **GAS** / **BRAKE** with the right thumb (slide between them without lifting), and use the **CAM**, **↺** (reset), **MAP** and **♪** (sound) buttons at the top.

## Project layout

```
src/
  core/       game loop, fixed-step timer, input, renderer + post FX, camera, asset loading, quality presets
  vehicles/   vehicle stats (JSON-driven), drive logic, Rapier car (also drives bikes), paint
    models/   procedural vehicle models (Vanta V12 wedge supercar; Kestrel RR, Nomad 900, Dune Rally 450 bikes)
  world/      test track, grandstands, instanced crowd (shader-animated, LOD), lighting
  audio/      engine synth (AudioWorklet), sound gearbox, engine profiles, shared audio output + mute
  game/       player profile (coins, XP, upgrades, race progress), upgrade maths, level unlocks/stars
  race/       race rules (grid, laps, finish, ranking, recovery), track path maths, levels, obstacles + boost pads
  ai/         AiDriver: racing line, braking, overtaking, obstacle avoidance
  ui/         garage, HUD, minimap, race HUD + leaderboard, results/celebration, level select
  data/       vehicles.json (missions.json arrives in phase 4)
  missions/   (phase 4)
tests/        Vitest unit tests (race.test.ts runs real headless races with Rapier for several levels)
scripts/      smoke.mjs, race-smoke.mjs — Playwright browser tests
public/assets third-party CC0 assets (see CREDITS.md)
```

## Tech notes

- **Bikes** ride on the same controller with four hidden wheels in a narrow track, kept upright by a roll stabiliser; the model leans into corners at the balance angle (tan θ = v·ω / g, capped at ~49°).
- **Engine sound** is synthesised live (no audio files): an AudioWorklet fires one exhaust pulse per cylinder at the real firing rate, so a V12, inline-4, 270° twin and single each sound different. A sound-only virtual gearbox (`src/audio/Gearbox.ts`) turns road speed and throttle into rpm, with shifts, launch slip, a rev limiter and overrun pops. Engine characters live in `src/audio/EngineProfiles.ts`, keyed by `sound.engine` in `vehicles.json`. Audio starts on the first click or key press (browser rule); the start screen revs each vehicle as you pick it.
- **Physics**: Rapier ray-cast vehicle controller at a fixed 60 Hz; visuals interpolate between steps,
  so handling is the same at any frame rate.
- **Vehicle stats** live in `src/data/vehicles.json`. The engine force curve is solved at load time so
  the 0–100 km/h time and top speed in the JSON are what you get (in a 1-D model; tyre slip in the
  real sim adds ~0.5 s).
- **Rendering**: PBR, HDRI image-based lighting, ACES Filmic tone mapping, shadow-mapped sun that
  follows the player, clearcoat paint. Post chain: MSAA HDR render target → GTAO ambient occlusion
  (ultra only) → radial speed blur above ~90 km/h → bloom → output → colour grade (S-curve, split
  tone, vignette, grain). Dynamic resolution keeps the frame rate up (`Renderer.adapt`).
- **Scenery**: rolling hills from ~700 m out (`src/world/Terrain.ts`) fading into the haze; ~3,000
  procedural trees (`src/world/Trees.ts`) instanced per chunk with two detail levels (full trees and
  shadows near the camera, ~50-triangle stand-ins beyond); world-space colour variation and
  de-tiling on grass and asphalt, a rubbered-in racing line and white track-limit lines.
