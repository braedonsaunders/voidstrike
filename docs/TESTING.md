# Testing

```bash
npm test                 # everything
npx vitest tests/engine  # one folder, watching
npm run test:coverage
```

Tests mirror `src/`. The most useful ones are in `tests/simulation/`: they run
`WorkerGame`, the same code as in the browser, as fast as the machine allows.

```ts
const box = await createSandbox();
const tank = box.spawnUnit('devastator', 'player1', -5, 0);
const target = box.spawnBuilding('supply_cache', 'player2', 3, 0);
box.order('player1', { type: 'ATTACK', entityIds: [tank.id], targetEntityId: target.id });
box.seconds(6);
```

| File                | Covers                                                           |
| ------------------- | ---------------------------------------------------------------- |
| `match.test.ts`     | Whole AI matches, equal results on every run, two linked players |
| `orders.test.ts`    | Moving, building, training, fighting                             |
| `abilities.test.ts` | Every ability                                                    |
| `walls.test.ts`     | Wall lines, gates, upgrades                                      |

Prefer such a test to one with a mocked world. Mocks keep passing when the game
breaks.

`npm run simulate` plays AI matches from the command line, `npm run validate-maps`
checks the included maps.

## In the browser

What tests cannot see: graphics, sound, input and real connections. After a change
there, play a match, and for multiplayer use two browsers.
