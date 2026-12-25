/**
 * Runs real matches without a browser.
 *
 * Uses the exact simulation the game worker runs, stepping it as fast as the
 * machine allows. Works under Node (V8) and Bun (JavaScriptCore), which makes it
 * possible to check that different browser engines produce identical games.
 */

import '../setup';
import { getMapById, type MapData } from '@/data/maps';
import { getSimulationLayout, getSimulationTerrain } from '@/data/maps/simulationMap';
import type { GameCommand } from '@/engine/core/GameCommand';
import type { Entity } from '@/engine/ecs/Entity';
import { WorkerGame } from '@/engine/workers/WorkerGame';
import type {
  AIDifficultyLevel,
  LockstepConfig,
  PlayerSlotInfo,
  WorkerToMainMessage,
} from '@/engine/workers/types';
import { RecastNavigation } from '@/engine/pathfinding/RecastNavigation';

export interface HeadlessMatchOptions {
  map: string | MapData;
  slots?: PlayerSlotInfo[];
  localPlayerId?: string;
  startingResources?: { minerals: number; plasma: number };
  fogOfWar?: boolean;
  heroes?: boolean;
  victoryConditions?: boolean;
  lockstep?: LockstepConfig;
  onMessage?: (message: WorkerToMainMessage) => void;
}

export interface HeadlessMatch {
  game: WorkerGame;
  map: MapData;
  /** Events the player's screen would receive, in order. */
  events: Array<{ tick: number; name: string; data: Record<string, unknown> }>;
}

export function aiSlots(count: number, difficulty: AIDifficultyLevel = 'medium'): PlayerSlotInfo[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `player${index + 1}`,
    type: 'ai',
    faction: 'dominion',
    aiDifficulty: difficulty,
    team: 0,
  }));
}

export function humanSlots(count: number): PlayerSlotInfo[] {
  return aiSlots(count).map((slot) => ({ ...slot, type: 'human' }));
}

export async function createHeadlessMatch(options: HeadlessMatchOptions): Promise<HeadlessMatch> {
  const map = typeof options.map === 'string' ? getMapById(options.map) : options.map;
  if (!map) throw new Error(`Unknown map: ${options.map}`);

  const slots = options.slots ?? aiSlots(map.playerCount);
  const events: HeadlessMatch['events'] = [];

  // Each match keeps the navigation it was created with. Letting go of the
  // singleton rather than resetting it leaves earlier matches running
  Reflect.set(RecastNavigation, 'instance', null);
  const game: WorkerGame = new WorkerGame(
    {
      mapWidth: map.width,
      mapHeight: map.height,
      tickRate: 20,
      isMultiplayer: options.lockstep !== undefined,
      playerId: options.localPlayerId ?? 'spectator',
      aiEnabled: slots.some((slot) => slot.type === 'ai'),
      aiDifficulty: 'medium',
      fogOfWar: options.fogOfWar ?? false,
      heroes: options.heroes ?? false,
      lockedAbilities: true,
      victoryConditions: options.victoryConditions ?? true,
    },
    (message) => {
      options.onMessage?.(message);
    },
    options.lockstep
  );

  for (const name of [
    'game:victory',
    'game:draw',
    'game:playerEliminated',
    'research:complete',
    'production:complete',
    'building:complete',
    'ui:error',
  ]) {
    game.eventBus.on(name, (data: Record<string, unknown>) => {
      events.push({ tick: game.getCurrentTick(), name, data: { ...data } });
    });
  }

  await game.loadTerrain(getSimulationTerrain(map));
  game.spawnInitialEntities({
    ...getSimulationLayout(map),
    startingResources: options.startingResources ?? { minerals: 50, plasma: 0 },
    playerSlots: slots,
  });
  return { game, map, events };
}

export function runTicks(game: WorkerGame, ticks: number): void {
  for (let i = 0; i < ticks; i++) game.step();
}

export interface Sandbox extends HeadlessMatch {
  /** Open ground with room to fight, away from both bases. */
  arena: { x: number; y: number };
  spawnUnit(unitType: string, playerId: string, dx?: number, dy?: number): Entity;
  spawnBuilding(buildingType: string, playerId: string, dx?: number, dy?: number): Entity;
  order(playerId: string, command: Omit<GameCommand, 'tick' | 'playerId'>): void;
  seconds(count: number): void;
}

/** The point closest to the middle of the map with the most clear ground around it. */
function findOpenGround(map: MapData): { x: number; y: number } {
  const navigation = RecastNavigation.getInstance();
  let best = { x: map.width / 2, y: map.height / 2, clearance: -1 };
  for (let x = 30; x < map.width - 40; x += 4) {
    for (let y = 16; y < map.height - 16; y += 4) {
      let clearance = 0;
      while (clearance < 24) {
        const next = clearance + 1;
        const isClear = [-10, -5, 0, 5, 10].every((dy) =>
          [-next, next].every((dx) => navigation.isWalkable(x + dx, y + dy, 'ground'))
        );
        if (!isClear) break;
        clearance = next;
      }
      if (clearance > best.clearance) best = { x, y, clearance };
    }
  }
  return { x: best.x, y: best.y };
}

/** A two-player match with no victory conditions, for testing one mechanic at a time. */
export async function createSandbox(map: string = 'battle_arena'): Promise<Sandbox> {
  const match = await createHeadlessMatch({
    map,
    slots: humanSlots(2),
    victoryConditions: false,
    startingResources: { minerals: 10000, plasma: 10000 },
  });
  const { game } = match;
  const arena = findOpenGround(match.map);

  const spawn = (event: string, payload: Record<string, unknown>): Entity => {
    let created: number | null = null;
    const stop = game.eventBus.on(
      event === 'unit:spawn' ? 'unit:spawned' : 'building:spawned',
      (data: { entityId: number }) => {
        created ??= data.entityId;
      }
    );
    game.eventBus.emit(event, payload);
    stop();
    return game.world.getEntity(created!)!;
  };

  return {
    ...match,
    arena,
    spawnUnit: (unitType, playerId, dx = 0, dy = 0) =>
      spawn('unit:spawn', { unitType, playerId, x: arena.x + dx, y: arena.y + dy }),
    spawnBuilding: (buildingType, playerId, dx = 0, dy = 0) =>
      spawn('building:spawn', { buildingType, playerId, x: arena.x + dx, y: arena.y + dy }),
    order: (playerId, command) =>
      game.processCommand({ tick: game.getCurrentTick(), playerId, ...command }),
    seconds: (count) => runTicks(game, Math.round(count * 20)),
  };
}
