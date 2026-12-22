# Rendering

Three.js `WebGPURenderer` with materials written in TSL. Without WebGPU the same code
runs on WebGL 2. `useWebGPURenderer` creates everything and runs the frame loop.

## What draws what (`src/rendering`)

| File                                                   | Draws                                               |
| ------------------------------------------------------ | --------------------------------------------------- |
| `EnvironmentManager`                                   | Light, shadows, distance fog, water, decorations    |
| `Terrain`, `tsl/TerrainMaterial`                       | The ground                                          |
| `UnitRenderer`, `BuildingRenderer`, `ResourceRenderer` | Models, health bars, selection rings                |
| `DecorationField`                                      | Trees, rocks and crystals                           |
| `effects/`                                             | Shots, explosions, particles, ability effects       |
| `tsl/GameOverlay`                                      | Ranges and debug overlays                           |
| `tsl/PostProcessing`, `tsl/effects/`                   | Everything after the scene is drawn                 |
| `Camera`                                               | The RTS camera. It follows the height of the ground |

The Phaser scene in `src/phaser` lies on top: alerts, damage numbers, the countdown.

## Terrain

The map is split into chunks for culling. The material blends four textures by the
steepness of the ground, seen in the normal. Level ground is projected from above at
two scales, mixed by the vertex attribute `aBlend`, so that the repetition does not
show. Cliffs are projected from the side. `TEXTURE_LUMINANCE` and `TARGET_LUMINANCE`
give every biome a brightness on which units stand out.

Textures are WebP. WebGPU allows 16 per material and the terrain uses 12.

## Models

`AssetManager` loads GLB files listed in `public/config/assets.json`, with three
levels of detail. `scale` is the height in meters. Things without artwork (walls,
gates, platforms, the Kraken) are built in `src/assets/proceduralModels.ts`.

Units of one type and player share an `InstancedMesh`. Animated units and buildings
that are damaged, selected or under construction are drawn on their own.
`FrustumCuller` skips what is out of view.

Team color is a tint on the material (`getTeamMaterial`).

## After the scene

Ambient occlusion, reflections, bloom, volumetric fog, fog of war, color grading,
anti-aliasing and upscaling, each if switched on. `FogOfWarPass` finds the place on
the map behind each pixel from the depth and darkens what the player cannot see.

## Performance

- `AutoQuality` lowers the preset for players who never chose one if the game runs
  below 35 frames per second.
- Give `Fn` a return type: `Fn(() => ..., 'vec4')`. Without it, the compiler works
  out the types again at every level, which takes seconds in long chains.
- An `InstancedMesh` gets its own shader build. Many small groups with the same
  material are cheaper as meshes with instanced attributes (see `DecorationField`).
- Never change a texture that WebGPU may still be drawing. `GeometryQuarantine`
  delays the disposal of buffers by a few frames for the same reason.
- `matrix.transformDirection(vector)` and `vector.transformDirection(matrix)` rotate
  in opposite directions.
