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

URL options for now (settings menu and garage come later):
- `?quality=low|medium|high|ultra` (default `high`)
- `?car=vanta|sparrow` (default `vanta`, the orange Vanta V12 supercar)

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
| Enter / exit vehicle | E (not yet — phase 6) | B |
| Expand / shrink map (or click it) | M | D-pad ↓ |
| Toggle help | H | — |

## Project layout

```
src/
  core/       game loop, fixed-step timer, input, renderer + post FX, camera, asset loading, quality presets
  vehicles/   vehicle stats (JSON-driven), drive logic, Rapier car, car paint
    models/   procedural vehicle models (Vanta V12 wedge supercar)
  world/      test track, grandstands, instanced crowd (shader-animated, LOD), lighting
  ui/         HUD, square minimap (expands to the whole track)
  data/       vehicles.json (missions.json arrives in phase 4)
  missions/   (phase 4)
  ai/         (phase 5)
tests/        Vitest unit tests
scripts/      smoke.mjs — Playwright browser test
public/assets third-party CC0 assets (see CREDITS.md)
```

## Tech notes

- **Physics**: Rapier ray-cast vehicle controller at a fixed 60 Hz; visuals interpolate between steps,
  so handling is the same at any frame rate.
- **Vehicle stats** live in `src/data/vehicles.json`. The engine force curve is solved at load time so
  the 0–100 km/h time and top speed in the JSON are what you get (in a 1-D model; tyre slip in the
  real sim adds ~0.5 s).
- **Rendering**: PBR, HDRI image-based lighting, ACES Filmic tone mapping, shadow-mapped sun that
  follows the player, MSAA HDR render target → bloom → output pass, clearcoat paint.
