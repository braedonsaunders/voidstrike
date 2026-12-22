import { beforeEach, describe, expect, it } from 'vitest';
import { getFactions } from '@/data/factions';
import { RACES } from '@/data/races';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { Ability } from '@/engine/components/Ability';
import { Building } from '@/engine/components/Building';
import { Health } from '@/engine/components/Health';
import { Selectable } from '@/engine/components/Selectable';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import type { Entity } from '@/engine/ecs/Entity';
import {
  aiSlots,
  createHeadlessMatch,
  createSandbox,
  runTicks,
  type Sandbox,
} from './headlessMatch';

const ME = 'player1';
const ENEMY = 'player2';

let box: Sandbox;
beforeEach(async () => {
  box = await createSandbox();
});

const unit = (entity: Entity): Unit => entity.get<Unit>('Unit')!;
const building = (entity: Entity): Building => entity.get<Building>('Building')!;
const health = (entity: Entity): Health => entity.get<Health>('Health')!;
const position = (entity: Entity): Transform => entity.get<Transform>('Transform')!;
const isAlive = ({ id }: Entity): boolean => box.game.world.getEntity(id) !== undefined;

function find(id: string, playerId: string = ME): Entity[] {
  return [
    ...box.game.world.getEntitiesWith('Unit', 'Selectable'),
    ...box.game.world.getEntitiesWith('Building', 'Selectable'),
  ].filter(
    (entity) =>
      entity.get<Selectable>('Selectable')!.playerId === playerId &&
      (entity.get<Unit>('Unit')?.unitId ?? entity.get<Building>('Building')?.buildingId) === id
  );
}

function build(worker: Entity, buildingType: string, dx: number, dy: number): void {
  box.game.eventBus.emit('building:place', {
    buildingType,
    position: { x: box.arena.x + dx, y: box.arena.y + dy },
    playerId: ME,
    workerIds: [worker.id],
  });
}

function cast(caster: Entity, abilityId: string, at?: Entity | { x: number; y: number }): void {
  const ability = caster.get<Ability>('Ability')!;
  ability.energy = ability.maxEnergy;
  const target = at instanceof Object && 'id' in at ? at : undefined;
  const point = at && !target ? (at as { x: number; y: number }) : undefined;
  box.order(ME, {
    type: 'ABILITY',
    entityIds: [caster.id],
    abilityId,
    targetEntityId: target?.id,
    targetPosition: point && { x: box.arena.x + point.x, y: box.arena.y + point.y },
  });
}

/** Finish research without waiting for it. */
function know(...upgradeIds: string[]): void {
  for (const upgradeId of upgradeIds) {
    const { effects } = RESEARCH_DEFINITIONS[upgradeId];
    box.game.statePort.addResearch(ME, upgradeId, effects, box.game.getGameTime());
  }
}

/** Neither side fights, so that only what is tested has an effect. */
function pacify(...entities: Entity[]): void {
  for (const entity of entities) {
    unit(entity).canAttackGround = false;
    unit(entity).canAttackAir = false;
  }
}

const lastError = (): unknown =>
  box.events.filter(({ name }) => name === 'ui:error').at(-1)?.data.message;

describe('the races', () => {
  it('are the ones players can choose', () => {
    expect(getFactions().map(({ id, name }) => ({ id, name }))).toEqual(
      RACES.map(({ id, name }) => ({ id, name }))
    );
  });

  it.each(RACES.map(({ id }) => id))('%s starts with its own base and workers', async (faction) => {
    const { game } = await createHeadlessMatch({
      map: 'crystal_caverns',
      slots: aiSlots(2).map((slot) => ({ ...slot, faction })),
    });
    const { base, worker } = getFactions().find(({ id }) => id === faction)!.roles;
    const bases = game.world.getEntitiesWith('Building');
    expect([...bases].map((entity) => building(entity).buildingId)).toEqual([base, base]);
    const workers = [...game.world.getEntitiesWith('Unit')];
    expect(new Set(workers.map((entity) => unit(entity).unitId))).toEqual(new Set([worker]));
  });

  it.each([
    ['dominion', 'synthesis'],
    ['synthesis', 'swarm'],
    ['swarm', 'dominion'],
  ])('%s and %s get an economy and an army going', { timeout: 60_000 }, async (a, b) => {
    const { game } = await createHeadlessMatch({
      map: 'crystal_caverns',
      slots: aiSlots(2, 'hard').map((slot, index) => ({ ...slot, faction: [a, b][index] })),
    });
    const trained = new Map([ME, ENEMY].map((id) => [id, new Set<string>()]));
    game.eventBus.on('unit:spawned', (event: { unitType: string; playerId: string }) => {
      trained.get(event.playerId)?.add(event.unitType);
    });
    runTicks(game, 7 * 60 * 20);
    for (const units of trained.values()) {
      const army = [...units].filter((id) => !UNIT_DEFINITIONS[id].isWorker);
      expect(army.length).toBeGreaterThanOrEqual(3);
      // Not only what is available from the start
      expect(army.some((id) => UNIT_DEFINITIONS[id].plasmaCost > 0)).toBe(true);
    }
  });

  it('play out the same way every time', { timeout: 60_000 }, async () => {
    const play = async (): Promise<number> => {
      const { game } = await createHeadlessMatch({
        map: 'crystal_caverns',
        slots: aiSlots(2, 'insane').map((slot, index) => ({
          ...slot,
          faction: ['swarm', 'synthesis'][index],
        })),
      });
      runTicks(game, 6 * 60 * 20);
      return game.computeChecksum().value;
    };
    expect(await play()).toBe(await play());
  });
});

describe('the Synthesis', () => {
  it('needs a power field for most buildings', () => {
    const worker = box.spawnUnit('attendant', ME);
    box.spawnBuilding('conduit', ME, 10, 0);
    box.seconds(0.5);

    build(worker, 'gateway', -8, 0);
    expect(lastError()).toBe('Must be placed in a power field');
    expect(find('gateway')).toHaveLength(0);

    build(worker, 'gateway', 6, 0);
    expect(find('gateway')).toHaveLength(1);
  });

  it('does not share its power fields', () => {
    box.spawnBuilding('conduit', ENEMY, 10, 0);
    box.seconds(0.5);
    build(box.spawnUnit('attendant', ME), 'gateway', 6, 0);
    expect(find('gateway')).toHaveLength(0);
  });

  it('lets buildings arrive by themselves', () => {
    const worker = box.spawnUnit('attendant', ME, 6, 0);
    build(worker, 'conduit', 10, 0);
    box.seconds(3);
    const [conduit] = find('conduit');
    expect(building(conduit).state).toBe('constructing');
    expect(unit(worker).constructingBuildingId).toBeNull();

    // Even if whoever called them is gone
    health(worker).applyDamageRaw(1000, 0);
    box.seconds(20);
    expect(building(conduit).isComplete()).toBe(true);
  });

  it('stops producing without power', () => {
    const conduit = box.spawnBuilding('conduit', ME, 10, 0);
    const gateway = box.spawnBuilding('gateway', ME, 6, 0);
    box.seconds(0.5);
    box.order(ME, { type: 'TRAIN', entityIds: [gateway.id], unitType: 'acolyte' });
    box.seconds(5);
    const { progress } = building(gateway).productionQueue[0];
    expect(progress).toBeGreaterThan(0);

    health(conduit).applyDamageRaw(10_000, 0);
    box.seconds(5);
    expect(building(gateway).productionQueue[0].progress).toBeLessThan(progress + 0.05);
    expect(isAlive(conduit)).toBe(false);
  });

  it('warps units to a rally point with power', () => {
    box.spawnBuilding('conduit', ME, 10, 0);
    box.spawnBuilding('conduit', ME, -12, 0);
    const gateway = box.spawnBuilding('gateway', ME, 6, 0);
    building(gateway).setRallyPoint(box.arena.x - 9, box.arena.y);
    box.order(ME, { type: 'TRAIN', entityIds: [gateway.id], unitType: 'acolyte' });
    let arrival = 0;
    while (find('acolyte').length === 0 && arrival++ < 60) box.seconds(0.5);
    expect(position(find('acolyte')[0]).x).toBeCloseTo(box.arena.x - 9, 0);
  });

  it('loses shields first and gets them back', () => {
    const acolyte = box.spawnUnit('acolyte', ME);
    const { max, maxShield } = health(acolyte);
    health(acolyte).applyDamageRaw(maxShield - 5, box.game.getGameTime());
    expect(health(acolyte).current).toBe(max);
    expect(health(acolyte).shield).toBe(5);

    box.seconds(4);
    expect(health(acolyte).shield).toBe(5);
    box.seconds(4);
    expect(health(acolyte).shield).toBeGreaterThan(5);
  });

  it('only trains sages once there is a Reliquary', () => {
    box.spawnBuilding('conduit', ME, 10, 0);
    const gateway = box.spawnBuilding('gateway', ME, 6, 0);
    const train = (): void =>
      box.order(ME, { type: 'TRAIN', entityIds: [gateway.id], unitType: 'arbiter' });
    train();
    expect(building(gateway).productionQueue).toHaveLength(0);
    expect(lastError()).toBe('Requires Reliquary');

    box.spawnBuilding('reliquary', ME, 13, 0);
    train();
    expect(building(gateway).productionQueue).toHaveLength(1);
  });

  it('hurts friend and foe with a psionic storm', () => {
    know('storm_mastery');
    const arbiter = box.spawnUnit('arbiter', ME, -6);
    const victims = [box.spawnUnit('trooper', ENEMY, 1), box.spawnUnit('aegis', ME, 1, 1)];
    pacify(arbiter, ...victims);
    cast(arbiter, 'psionic_storm', { x: 1, y: 0 });
    box.seconds(4);
    expect(isAlive(victims[0])).toBe(false);
    expect(health(victims[1]).shield).toBeLessThan(health(victims[1]).maxShield);
  });

  it('restores shields around an Arbiter', () => {
    const arbiter = box.spawnUnit('arbiter', ME);
    const aegis = box.spawnUnit('aegis', ME, 2);
    box.seconds(0.1);
    health(aegis).shield = 0;
    cast(arbiter, 'restore_shields');
    expect(health(aegis).shield).toBe(60);
  });

  it('brings an army home with a Halo', () => {
    const halo = box.spawnUnit('halo', ME, -10);
    const army = [box.spawnUnit('acolyte', ME, 10), box.spawnUnit('lancer', ME, 11, 2)];
    const enemy = box.spawnUnit('trooper', ENEMY, 10, 2);
    pacify(halo, enemy, ...army);
    box.seconds(0.1);
    cast(halo, 'recall', { x: 10, y: 0 });
    for (const entity of army) expect(position(entity).x).toBeLessThan(box.arena.x - 5);
    expect(position(enemy).x).toBeGreaterThan(box.arena.x + 5);
  });

  it('works faster while overcharged', () => {
    const sanctum = box.spawnBuilding('sanctum', ME, -8, 0);
    const gateway = box.spawnBuilding('gateway', ME, -2, 0);
    box.seconds(0.5);
    box.order(ME, { type: 'TRAIN', entityIds: [gateway.id], unitType: 'acolyte' });
    cast(sanctum, 'overcharge', gateway);
    const { buildTime } = UNIT_DEFINITIONS.acolyte;
    box.seconds(buildTime * 0.75);
    expect(find('acolyte')).toHaveLength(1);
  });
});

describe('the Swarm', () => {
  it('only builds on growth, which spreads by itself', () => {
    const worker = box.spawnUnit('grub', ME, 4, 0);
    box.spawnBuilding('hive', ME, -8, 0);
    box.seconds(1);
    build(worker, 'warren', 1, 0);
    expect(lastError()).toBe('Must be placed on growth');

    box.seconds(20);
    build(worker, 'warren', 1, 0);
    expect(find('warren')).toHaveLength(1);
  });

  it('turns workers into buildings', () => {
    box.spawnBuilding('hive', ME, -8, 0);
    box.seconds(20);
    const grub = box.spawnUnit('grub', ME, 0, 0);
    build(grub, 'warren', 1, 0);
    box.seconds(3);
    expect(isAlive(grub)).toBe(false);
    box.seconds(20);
    expect(building(find('warren')[0]).isComplete()).toBe(true);
  });

  it('hatches rippers in pairs, for the supply of both', () => {
    const before = box.game.statePort.getSupply(ME);
    const pit = box.spawnBuilding('spawning_pit', ME);
    box.spawnBuilding('warren', ME, 6);
    box.order(ME, { type: 'TRAIN', entityIds: [pit.id], unitType: 'ripper' });
    box.seconds(UNIT_DEFINITIONS.ripper.buildTime + 1);
    expect(find('ripper')).toHaveLength(2);
    expect(box.game.statePort.getSupply(ME) - before).toBe(1);
  });

  it('is faster on its own ground', () => {
    box.spawnBuilding('hive', ME, 0, 0);
    box.seconds(20);
    const [home, away] = [box.spawnUnit('ripper', ME, 6), box.spawnUnit('ripper', ME, 6, 16)];
    box.seconds(1);
    expect(unit(home).getEffectiveSpeed()).toBeGreaterThan(unit(away).getEffectiveSpeed() * 1.2);
  });

  it('loses its ground when nothing feeds it', () => {
    const hive = box.spawnBuilding('hive', ME, 0, 0);
    box.seconds(20);
    const isCovered = (): boolean =>
      box.game.territorySystem.isCovered('growth', box.arena.x + 5, box.arena.y, ME);
    expect(isCovered()).toBe(true);
    health(hive).applyDamageRaw(100_000, 0);
    box.seconds(1);
    expect(isCovered()).toBe(true);
    box.seconds(15);
    expect(isCovered()).toBe(false);
  });

  it('bursts its bloaters among the enemy', () => {
    const bloater = box.spawnUnit('bloater', ME, -3);
    const victims = [0, 1, 2].map((y) => box.spawnUnit('trooper', ENEMY, 3, y));
    pacify(...victims);
    box.order(ME, { type: 'ATTACK', entityIds: [bloater.id], targetEntityId: victims[1].id });
    box.seconds(6);
    expect(isAlive(bloater)).toBe(false);
    for (const victim of victims) {
      if (isAlive(victim)) expect(health(victim).current).toBeLessThan(health(victim).max);
    }
  });

  it('hides buried stalkers until they move', () => {
    know('burrowing');
    const stalker = box.spawnUnit('stalker', ME);
    health(stalker).current = 50;
    cast(stalker, 'burrow');
    expect(unit(stalker).isCloaked).toBe(true);
    box.seconds(5);
    expect(health(stalker).current).toBeGreaterThan(65);
    expect(unit(stalker).isCloaked).toBe(true);

    box.order(ME, {
      type: 'MOVE',
      entityIds: [stalker.id],
      targetPosition: { x: box.arena.x + 6, y: box.arena.y },
    });
    box.seconds(2);
    expect(unit(stalker).isCloaked).toBe(false);
    expect(position(stalker).x).toBeGreaterThan(box.arena.x + 2);
  });

  it('spreads further with tendrils', () => {
    box.spawnBuilding('hive', ME, -8, 0);
    box.seconds(20);
    const matriarch = box.spawnUnit('matriarch', ME, -2, 0);
    cast(matriarch, 'plant_tendril', { x: 1, y: 0 });
    box.seconds(20);
    expect(find('tendril')).toHaveLength(1);
    const { x, y } = box.arena;
    expect(box.game.territorySystem.isCovered('growth', x + 8, y, ME)).toBe(true);
  });

  it('mends creatures, but no machines', () => {
    const matriarch = box.spawnUnit('matriarch', ME);
    const behemoth = box.spawnUnit('behemoth', ME, 3);
    health(behemoth).current = 100;
    cast(matriarch, 'mend', behemoth);
    expect(health(behemoth).current).toBeCloseTo(200, 0);

    const colossus = box.spawnUnit('colossus', ME, -3);
    health(colossus).current = 100;
    cast(matriarch, 'mend', colossus);
    expect(health(colossus).current).toBeLessThan(110);
  });

  it('releases gnats that do not live long', () => {
    const hivelord = box.spawnUnit('hivelord', ME);
    cast(hivelord, 'spawn_gnats');
    box.seconds(1);
    expect(find('gnat')).toHaveLength(3);
    box.seconds(26);
    expect(find('gnat')).toHaveLength(0);
  });

  it('burns an area with an acid barrage', () => {
    const ravager = box.spawnUnit('ravager', ME, -8);
    const victim = box.spawnUnit('devastator', ENEMY, 2);
    pacify(ravager, victim);
    cast(ravager, 'acid_barrage', { x: 2, y: 0 });
    box.seconds(3);
    expect(health(victim).current).toBeLessThan(health(victim).max - 40);
  });
});
