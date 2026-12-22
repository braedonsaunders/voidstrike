<div align="center">

<img src="docs/voidstrike-social.png" alt="VOIDSTRIKE" width="900" />

**The browser RTS that makes people ask how this is running in a tab.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-r182-black?logo=three.js)](https://threejs.org/)
[![WebGPU](https://img.shields.io/badge/WebGPU-First-green)](https://www.w3.org/TR/webgpu/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[Play](https://voidstrike-five.vercel.app) · [Quick Start](#quick-start) · [Technical Achievements](#technical-achievements)

</div>

<p align="center">
  <a href="https://github.com/braedonsaunders/codeflow"><img src=".github/codeflow-card.svg" alt="VOIDSTRIKE codebase stats — powered by codeflow" width="100%" /></a>
</p>

VOIDSTRIKE is a browser-native sci-fi RTS built to feel bigger than the browser it runs in. It is chasing the feeling of a full desktop strategy game: heavy atmosphere, big 3D battles, strong visual identity, and real systems depth instead of a stripped-down web prototype.

<img src="docs/screenshot1.png" alt="" width="900" />

<img src="docs/screenshot2.png" alt="" width="900" />

## Quick Start

- `git clone https://github.com/braedonsaunders/voidstrike.git`
- `cd voidstrike`
- Launch locally with `launch/launch-voidstrike.command` on macOS, `launch/launch-voidstrike.bat` on Windows, or `launch/launch-voidstrike.desktop` on Linux.
- For development, run `npm install` and then `npm run dev`.
- The launcher is the easiest local path; it installs dependencies if needed, builds the game, starts the production server, and opens the browser.

<img src="docs/screenshot4.png" alt="" width="900" />

## What is in it

- Five maps from duels to eight players, against friends or four levels of AI
- 19 units and more than 20 buildings, research, walls and gates, ships and aircraft
- Multiplayer with a four-letter code or from the public list
- A 3D map editor that checks and repairs maps, with an optional AI assistant
- A battle simulator to try out armies

## Technical Achievements

- **The simulation runs in a worker**, 20 ticks per second, so that neither heavy scenes nor background tabs slow it down.
- **Serverless multiplayer.** Browsers find each other through public Nostr relays and then talk directly over WebRTC.
- **Deterministic lockstep.** Only commands are exchanged. Quantized math keeps every machine in step, checksums prove it, and a dropped connection picks up where it left off.
- **WebGPU first**, with materials in TSL and WebGL 2 as fallback. Ambient occlusion, reflections, global illumination, volumetric fog, bloom, temporal anti-aliasing and upscaling can be combined freely.
- **Recast navigation in WASM** for ground and water, with buildings cut out of the mesh while the game runs.
- **Hundreds of units at once** through instancing, levels of detail and culling. The graphics adjust to slower machines by themselves.
- **The real game under test.** Whole AI matches run without a browser in seconds.

More in [docs/architecture](docs/architecture/OVERVIEW.md).
