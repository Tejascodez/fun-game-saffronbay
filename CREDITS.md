# Credits & asset licences

All third-party assets are in `public/assets/`. Every file below was downloaded from the
source URL listed; nothing was generated or renamed beyond the paths shown.

| Asset | File(s) in repo | Author / source | Licence |
|---|---|---|---|
| Sky HDRI "Kloofendal 48d Partly Cloudy (Pure Sky)", 2K | `public/assets/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr` | Greg Zaal (original), Jarod Guest (sky edits) — https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | CC0 1.0 |
| Texture "Asphalt 02", 1K (diffuse, normal GL, roughness) | `public/assets/textures/asphalt_02/*` | Poly Haven — https://polyhaven.com/a/asphalt_02 | CC0 1.0 |
| Texture "Aerial Grass Rock", 1K (diffuse, normal GL, roughness) | `public/assets/textures/aerial_grass_rock/*` | Poly Haven — https://polyhaven.com/a/aerial_grass_rock | CC0 1.0 |
| Car Kit 3.1 — `hatchback-sports.glb`, `cone.glb`, `Textures/colormap.png` | `public/assets/models/kenney-car-kit/*` | Kenney — https://kenney.nl/assets/car-kit (licence file included: `License.txt`) | CC0 1.0 |

CC0 does not require attribution; it is given here anyway.

## Libraries

| Library | Licence |
|---|---|
| three.js | MIT |
| @dimforge/rapier3d-compat | Apache-2.0 |
| Vite, Vitest, TypeScript, Playwright (dev only) | MIT / MIT / Apache-2.0 / Apache-2.0 |

## Procedural / original content

The Vanta V12 supercar model (built in code, `src/vehicles/models/WedgeSupercar.ts`) is an original design with no real-brand styling or logos.
The Kestrel RR, Nomad 900 and Dune Rally 450 motorbikes and their riders (built in code, `src/vehicles/models/Motorbike.ts`) are original designs. Their general types (supersport, adventure tourer, rally dual-sport) follow a reference image from the project owner; no brand names, logos or factory liveries are used.
All engine sounds and race effects (countdown, fanfare, fireworks, hits) are synthesised in code at runtime (`src/audio/`); no recorded audio is used.
Spectators, grandstands, sponsor boards (fictional in-game businesses), race obstacles, boost pads, rain and the trophy are original procedural content.
Curb stripes, start-line chequers, ramps, track layout, HUD and all code are original to this project.
The Tempest GP race bike and its rider (built in code, `src/vehicles/models/RaceBike.ts`) are an original design in the general style of a GP prototype; no team, sponsor, rider number or helmet design is reproduced. Its carbon, leather, titanium and brake-disc textures are generated in code (`src/vehicles/models/textures.ts`).
The hills and trees around the circuit are generated in code (`src/world/Terrain.ts`, `src/world/Trees.ts`).
