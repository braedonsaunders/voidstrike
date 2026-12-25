<div align="center">

<img src="docs/voidstrike-social.webp" alt="VOIDSTRIKE" width="900" />

**The browser RTS that makes people ask how this is running in a tab.**

[![TypeScript](https://img.shields.io/badge/TypeScript-7.1-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-r188-black?logo=three.js)](https://threejs.org/)
[![WebGPU](https://img.shields.io/badge/WebGPU-First-green)](https://www.w3.org/TR/webgpu/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[Play](https://voidstrike-five.vercel.app) · [Quick Start](#quick-start) · [Technical Achievements](#technical-achievements)

</div>

<p align="center">
  <a href="https://github.com/braedonsaunders/codeflow"><img src=".github/codeflow-card.svg" alt="VOIDSTRIKE codebase stats — powered by codeflow" width="100%" /></a>
</p>

VOIDSTRIKE is a browser-native sci-fi RTS built to feel bigger than the browser it runs in. It is chasing the feeling of a full desktop strategy game: heavy atmosphere, big 3D battles, strong visual identity, and real systems depth instead of a stripped-down web prototype.

<img src="docs/screenshot1.webp" alt="" width="900" />

<img src="docs/screenshot2.webp" alt="" width="900" />

<img src="docs/screenshot3.webp" alt="" width="900" />

## Quick Start

- `git clone https://github.com/braedonsaunders/voidstrike.git`
- `cd voidstrike`
- Launch locally with `launch/launch-voidstrike.command` on macOS, `launch/launch-voidstrike.bat` on Windows, or `launch/launch-voidstrike.desktop` on Linux.
- For development, run `npm install` and then `npm run dev`.
- The launcher is the easiest local path; it installs dependencies if needed, builds the game, starts the production server, and opens the browser.

<img src="docs/screenshot4.webp" alt="" width="900" />

## What is in it

- Seven maps, one of them at sea, from duels to eight players, against friends or four levels of AI
- Jump into any unit and fight in first person, in the middle of the same match
- War on land, in the air and at sea, with docks, submarines and landing craft
- Three races that build, fight and survive in different ways, with 50 units and 42 buildings
- Research, walls and gates, and aircraft up to flagships
- Multiplayer with a four-letter code or from the public list
- A 3D map editor that checks and repairs maps, with an optional AI assistant
- A battle simulator to try out armies, from above or through the eyes of any unit

<img src="docs/screenshot5.webp" alt="A battle through the eyes of a soldier" width="900" />

## Technical Achievements

- **The simulation runs in a worker**, 20 ticks per second, so that neither heavy scenes nor background tabs slow it down.
- **Serverless multiplayer.** Browsers find each other through public Nostr relays and then talk directly over WebRTC.
- **Deterministic lockstep.** Only commands are exchanged. Quantized math keeps every machine in step, checksums prove it, and a dropped connection picks up where it left off.
- **All WebGPU**, with materials in TSL. Dozens of lights at once, ambient occlusion, global illumination, reflections and temporal upscaling.
- **Recast navigation in WASM** for ground and water, with buildings cut out of the mesh while the game runs.
- **Hundreds of animated units at once.** Poses are baked into textures, so an army is one draw call. The graphics adjust to slower machines by themselves.
- **The real game under test.** Whole AI matches run without a browser in seconds.

More in [docs/architecture](docs/architecture/OVERVIEW.md). Where the art comes from is in the [art guide](docs/reference/art.md).
