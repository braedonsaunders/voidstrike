# Rendering

Three.js `WebGPURenderer` with materials written in TSL. There is no WebGL fallback:
without WebGPU the game says so and stops. `useWebGPURenderer` creates everything, runs the frame loop, and sets
the graphics up again when the graphics card stops responding.

## What draws what (`src/rendering`)

| File                                                   | Draws                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------- |
| `EnvironmentManager`                                   | Owns the light, ground, water, weather and scenery          |
| `Terrain`, `tsl/TerrainMaterial`                       | The ground, cliffs, ramps and chasms                        |
| `GroundCover`, `DecorationField`                       | Grass and pebbles; trees, rocks and watch towers            |
| `EntityRenderer`                                       | Owns everything that takes part in the match                |
| `UnitRenderer`, `BuildingRenderer`, `ResourceRenderer` | Models                                                      |
| `EntityOverlays`                                       | Selection rings, health bars and dashed paths               |
| `OrderPaths`, `OrderMarkers`, `RangeRings`             | Orders and ranges                                           |
| `effects/`                                             | Shots, explosions, smoke, marks and tracks on the ground    |
| `water/`                                               | The sea: waves, wakes, foam and reflections                 |
| `TerritoryLayer`                                       | Growth of the Swarm and power fields, painted on the ground |
| `MapOverlay`                                           | Heights, threats and building sites, painted on the map     |
| `sky/`                                                 | The sky, for those who stand on the ground                  |
| `DamageNumbers`                                        | A 2D canvas on top, there only while it is needed           |
| `tsl/GameRenderPipeline`                               | Turns all of it into the final image                        |

Announcements and the countdown are React components (`MatchAnnouncements`).

## A frame

1. The pre-pass draws the shape and motion of everything solid.
2. Ambient occlusion, or on ultra global illumination and reflections, work from that.
3. The scene is drawn with the results as its indirect light. `ClusteredLighting` lets
   dozens of muzzle flashes, explosions and lamps light their surroundings.
4. `FogOfWarPass` darkens what the player cannot see.
5. Temporal upscaling (TAAU) builds a sharp image from smaller ones.
6. Effects and markers from the `effectsScene` are laid over it. Smoke and sparks have
   no motion the temporal filter could follow, and lines stay crisp this way. They
   compare depths themselves (`effects/sceneDepth`).
7. Bloom, tone mapping (AgX, which is flat by itself) and color grading.

The lens is narrow (`CAMERA.FOV`), as in other strategy games: things look closer and
hardly get distorted at the edges. Distances for levels of detail take that into account.

## Fast enough, and cool enough

`src/data/graphicsSettings.ts` has the settings and presets. Players who never chose one
get what suits their computer:

- `chooseGraphics` starts with a preset for the graphics card, or with what turned out to be
  right the last time.
- `AutoQuality` changes the preset by how busy the graphics card is, not only by the frame
  rate: a laptop that needs all it has for 60 frames gets hot. It goes easier on built-in
  graphics and on batteries.
- `AdaptiveResolution` takes away pixels first, because nobody notices that.
- `FramePacer` keeps to 60 frames per second (120 where that is easy), 30 while another
  window is in front, and 30 for the title screen of laptops.

The low preset is another path and not only smaller numbers: no pre-pass, no dynamic lights,
a plain light from the sky (`SkyLight`), FXAA instead of the temporal filter, and ground
without bumps. Whatever a preset does not use must not cost anything, so `TerrainMaterial`
only reads the textures of materials that are there.

Measure on the slowest graphics around. Fast ones hide everything: passes overlap, and
their clocks change with the load.

## Models

`public/models/{units,buildings,resources,decorations}/{id}.glb`, described in
`src/data/models.ts`. See [the art guide](../reference/art.md) for what is in a file.

- `ModelBatch` draws all visible instances of a model at one level of detail at once,
  whoever owns them and whatever state they are in. It is filled again every frame.
- It remembers where each entity was in the previous frame, because the temporal
  filter has to know how everything moved.
- `ModelMaterial` does team colors, damage, construction, holograms and hit flashes
  from values per instance.
- `BakedAnimation` stores the poses of all clips in a texture, so that an army of
  animated soldiers is still one draw call.
- Creatures have no skeleton. `models/gait.ts` swings their legs, beats their wings and
  lets tentacles drift in the vertex shader, from four numbers per creature.
- Neither have vehicles and turrets. `machine` in `src/data/models.ts` says which part is
  the turret, the wheels or a dish, and `models/machine.ts` turns it. `MachinePlayer`
  aims at whatever the last `combat:attack` event was about.
- Feet must not slide. `src/data/clipSpeeds.json` has how fast the ground passes under
  them in each clip, and `UnitRenderer` plays clips at the speed that fits.

`loadModels` takes the models that are needed: `getMatchModels` has those of a match, split
into what the match waits for and what arrives while everybody builds their base.
What nobody expected is shown as a box and loaded when it is drawn first.

Sizes come from the files into `src/data/modelSizes.json`. The simulation never looks
at them: what affects a match is in `src/data/unitDimensions.ts`.

## Water

`water/WaterSurface` knows how the water moves. `swell.ts` has the same waves for the shader and
for the processor, because ships ride on them (`getSwell`). Around the view, a grid of half
meters is a small simulation of its own: ships push cells down and up, cells pull at their
neighbors, and wakes, splashes and foam come out of that. It rests when nobody is in the water.

`Water` draws it. The floor of the sea falls away from the shore for the eye only
(`Terrain.digSea`), like chasms do. Ships and swimmers have a negative `hover`, which counts as
far as the water is deep (`getHover`). With a pre-pass, `mirror.ts` follows rays through the
depth of the picture and reflects ships, rocks and the shore.

Nothing stays lying on water: `GroundMarks` asks first, and splashes instead of leaving a mark.

## Title screen

`home/HomeScene` draws a small battle behind the main menu with the renderers of the
game. `home/Stage` is what they look at instead of a simulation: a world with units and
events, but without rules. Only the models on stage are loaded for it.

## Portrait

`Portrait` draws whoever is selected in a second scene, after the picture is finished
and right onto the canvas, where the console has a hole. `portraitElement.ts` says where
that is.

## Ground

The map is split into chunks for culling. How steep the ground is decides what it is
made of, and the height maps of the materials decide where one ends and the next
begins. Vertex attributes add patches of bare earth, worn ramps and rock on cliffs.

Cliffs are shaped into rock and cells marked `void` drop into chasms, for the eye only:
`getHeightAt` returns the height that the simulation uses. `smoothOutlines` moves the
corners of cliffs sideways, so that plateaus are round although maps are made of squares.

Each biome has two compressed texture arrays in `public/textures/ground` with one layer
per material (`groundTextures.ts`), which keeps the number of textures per shader low.

Growth and power fields are areas that the simulation publishes (`TerritorySystem`).
`TerritoryLayer` paints them into a small picture of the map, five times a second at
most, and the ground material turns that into wet flesh or a glowing grid.

## Worth knowing

- Give `Fn` a return type: `Fn(() => ..., 'vec4')`. Without it, the compiler works
  out the types again at every level, which takes seconds in long chains.
- Anything that moves vertices in a shader has to set `positionPrevious` as well, or
  the temporal filter smears it (`motion.ts`).
- Shadows are drawn with another material, which only takes over `positionNode`.
- `matrix.transformDirection(vector)` and `vector.transformDirection(matrix)` rotate
  in opposite directions.
