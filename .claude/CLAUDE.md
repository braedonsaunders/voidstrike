# Working on VOIDSTRIKE

A browser RTS: Next.js 16, React 19, Three.js r188 (WebGPU and TSL, no
WebGL), Tailwind 4, TypeScript 7. No server: multiplayer is peer to peer. Vercel
deploys `main`.

## Read first

| When you work on          | Read                              |
| ------------------------- | --------------------------------- |
| Anything new to you       | `docs/architecture/OVERVIEW.md`   |
| Multiplayer               | `docs/architecture/networking.md` |
| Graphics                  | `docs/architecture/rendering.md`  |
| Models and textures       | `docs/reference/art.md`           |
| Units, buildings, balance | `docs/design/GAME_DESIGN.md`      |
| Tests                     | `docs/TESTING.md`                 |

## Rules that are easy to break

**Coordinates.** In the game `x`/`y` is the ground and `z` is the height of the
ground there. Three.js uses `(x, height, y)`.

**The simulation is deterministic.** Everything reachable from `WorkerGame` runs on
every player's machine and must produce the same result. There: no `Math.random`,
no clocks, no local player, no DOM. Use `SeededRandom` and
`src/utils/DeterministicMath.ts`.

**Two threads.** The simulation runs in a worker. `Game` on the main thread is a
facade for input and selection. Simulation events arrive on
`getWorkerBridge()?.eventBus`, input events are on `game.eventBus`, and the screen
draws from `RenderStateWorldAdapter`.

**Definitions load at run time.** `UNIT_DEFINITIONS`, `BUILDING_DEFINITIONS` and
`RESEARCH_DEFINITIONS` are empty while modules load. Never build a constant from
them at the top of a file.

**Numbers live in data.** Units, buildings, abilities and research are in
`public/data/factions/`, models in `src/data/models.ts`.

**Cached files.** `public/sw.js` keeps models, textures and sounds forever. Raise
`CACHE_VERSION` when you change one without renaming it. After changing a model, also run
`npm run model-versions`: new code must never meet an old model.

## Before you commit

```bash
npm run lint && npm run type-check && npm test && npm run build
```

Then play it. Most bugs here only show on screen, or only with two browsers.

- Fix a bug with a test that would have caught it. `tests/simulation/` runs the
  real game without a browser, a full match in seconds.
- Keep the docs true. Remove what no longer holds rather than adding to it.
- Delete code nobody calls.
- Comments say why, not what, in plain words.
- Conventional commits: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`.
