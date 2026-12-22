# Architecture

VOIDSTRIKE is a static Next.js site. Everything happens in the browser: the
simulation, the graphics, and multiplayer between players.

```
main thread                                  game worker
-----------                                  -----------
React (menus, HUD)                           WorkerGame
Three.js (map, units, effects)   commands      World: entities and components
Game: input and selection        -------->     Systems, 20 ticks per second
                                               Recast navigation (WASM)
RenderStateWorldAdapter          <--------   render state and events, every tick
```

## A match, start to finish

1. `src/app/game/setup` collects the settings in `gameSetupStore`. In multiplayer
   the lobby keeps them in step between players (`useLobbySync`).
2. `src/app/game` mounts `WebGPUGameCanvas`, which starts the worker through
   `WorkerBridge`, builds the scene and waits for models.
3. The worker loads definitions and the map, builds navigation and creates the
   starting bases.
4. `MatchAnnouncements` counts down and starts the simulation on "GO".
5. `GameStateSystem` ends the match and `MatchResultDialog` shows the result.

## The simulation (`src/engine`)

An entity is an ID with components. Components hold data, systems hold logic, and
`SystemRegistry` orders the systems by their declared dependencies.

| Folder         | What is in it                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `workers/`     | `WorkerGame` (the game), `GameWorker` (worker entry), `WorkerBridge` (main side), `RenderStateAdapter` (what the screen reads) |
| `core/`        | `GameCore`, commands, events, spatial grid                                                                                     |
| `components/`  | Unit, Building, Health, Ability, Wall and so on                                                                                |
| `systems/`     | One class per mechanic. `ai/` and `movement/` hold the larger ones                                                             |
| `ai/`          | Behavior trees, influence maps, scouting                                                                                       |
| `combat/`      | Target choice, building fire, research effects                                                                                 |
| `pathfinding/` | Recast navigation for ground and water                                                                                         |
| `definitions/` | Loads and checks the faction data                                                                                              |
| `input/`       | Mouse and keyboard, one handler per mode (`gameplay`, `building`, ...)                                                         |
| `network/`     | Lobbies, connections and lockstep                                                                                              |

Players and the AI act through `GameCommand`. `processCommand` checks that the units
belong to whoever gives the order, then passes it to the systems as an event.

### Movement

`PathfindingSystem` finds paths inside the tick, so that every client gets them at
the same moment. `RecastNavigation` has one mesh for the ground, from which
buildings are cut out while the game runs, and one for water. Every step is limited
to the mesh, which is why units cannot leave the ground they walk on.

Gates always count as blocked. A unit that may use one gets a path with a waypoint
marked `gateId` and walks through when the gate is open.

`FlockingBehavior` keeps units apart. Its strengths are in
`public/config/collision.config.json`.

### Randomness and time

See "deterministic" in `.claude/CLAUDE.md`. Oxlint rejects the usual mistakes in
simulation code.

## Data

| Path                           | Content                                           |
| ------------------------------ | ------------------------------------------------- |
| `public/data/factions/{race}/` | Units, buildings, abilities, research, build menu |
| `src/data/models.ts`           | Models: glow, lamps, exhaust, flying heights      |
| `src/data/graphicsSettings.ts` | Low, medium, high, ultra                          |
| `public/audio/*.config.json`   | Which sound plays when                            |
| `src/data/`                    | Balance rules, AI plans, engine constants         |
| `src/data/maps/json/`          | The included maps                                 |

To add a unit or building, add its data and model there. The command card, the tech
tree and the AI's lists come from the definitions.

### Adding a race

1. A folder in `public/data/factions/` with `manifest.json` and the files it names, and
   its ID in `public/data/game.json`. IDs of units and buildings must be new.
2. Its entry in `src/data/races.ts`, for the lobby.
3. How the computer plays it, in `src/data/ai/factions/`, imported in `AICoordinator.ts`.
4. Models and icons ([art guide](../reference/art.md)).

The manifest says who the workers are, how buildings come about (`construction`) and what
is in the build menu. Rules that only some races have hang on definitions, never on the
race: `needsTerritory`, `territory`, `maxShield`, `regeneration`, `warpsUnits`,
`broodSize`, `likesGrowth`, `burrows`. `tests/simulation/races.test.ts` covers them.

## Maps and the editor

`src/editor` is the map editor. `core/MapEditor.tsx` ties it together,
`hooks/useEditorState.ts` is a pure reducer with undo, and `tools/` changes terrain.
`mapData.ts` converts between editor and game maps.

`src/data/maps/validation.ts` checks a map with the navigation the game uses, and
`repair.ts` cuts paths until every base can be reached. Players' own maps are kept
in IndexedDB (`customMaps.ts`) and sent to the others in multiplayer.

## State outside the game

Zustand stores in `src/store`: `gameStore` (HUD), `gameSetupStore` (players and
settings), `uiStore` (panels, graphics, sound), `multiplayerStore`.

## Developer console

The backquote key opens it. `help` lists the commands, among them `resources`,
`spawn`, `research`, `reveal`, `speed` and `god`. It is off in multiplayer.
`window.VOIDSTRIKE.view` gives access to the renderer, scene and camera.
