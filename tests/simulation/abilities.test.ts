import { beforeEach, describe, expect, it } from 'vitest';
import { Ability } from '@/engine/components/Ability';
import { Building } from '@/engine/components/Building';
import { Health } from '@/engine/components/Health';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import type { Entity } from '@/engine/ecs/Entity';
import { createSandbox, type Sandbox } from './headlessMatch';

const ME = 'player1';
const ENEMY = 'player2';

let box: Sandbox;
beforeEach(async () => {
  box = await createSandbox();
});

const unit = (entity: Entity): Unit => entity.get<Unit>('Unit')!;
const health = (entity: Entity): Health => entity.get<Health>('Health')!;
const position = (entity: Entity): Transform => entity.get<Transform>('Transform')!;

function research(upgradeId: string, playerId: string = ME): void {
  const labs = {
    infantry: 'tech_center',
    lab: 'research_module',
    ops: 'ops_center',
    core: 'power_core',
    orbital: 'orbital_station',
  };
  const type =
    { nova_cannon: labs.core, stealth_systems: labs.ops, enhanced_reactor: labs.ops }[upgradeId] ??
    (upgradeId.startsWith('infantry') ||
    upgradeId === 'auto_tracking' ||
    upgradeId === 'building_armor'
      ? labs.infantry
      : ['sensor_sweep', 'supply_drop'].includes(upgradeId)
        ? labs.orbital
        : labs.lab);
  const lab = box.spawnBuilding(type, playerId, -20, -20);
  box.order(playerId, { type: 'RESEARCH', entityIds: [lab.id], upgradeId });
  box.seconds(RESEARCH_DEFINITIONS[upgradeId].researchTime + 1);
  expect(box.game.statePort.hasResearch(playerId, upgradeId)).toBe(true);
}

function cast(
  caster: Entity,
  abilityId: string,
  target: Partial<{ at: Entity; x: number; y: number }> = {}
): void {
  caster.get<Ability>('Ability')!.energy = caster.get<Ability>('Ability')!.maxEnergy;
  box.order(ME, {
    type: 'ABILITY',
    entityIds: [caster.id],
    abilityId,
    targetEntityId: target.at?.id,
    targetPosition:
      target.x === undefined
        ? undefined
        : { x: box.arena.x + target.x, y: box.arena.y + target.y! },
  });
}

/** Stops a unit from fighting back so that only the ability has an effect. */
function pacify(...entities: Entity[]): void {
  for (const entity of entities) {
    unit(entity).canAttackGround = false;
    unit(entity).canAttackAir = false;
    unit(entity).navalOverride = false;
  }
}

describe('research', () => {
  it('improves units that already exist and units trained later', () => {
    const veteran = box.spawnUnit('trooper', ME);
    const base = unit(veteran).attackDamage;
    const baseHealth = health(veteran).max;
    research('infantry_weapons_1');
    research('combat_shield');

    const recruit = box.spawnUnit('trooper', ME, 2);
    for (const trooper of [veteran, recruit]) {
      expect(unit(trooper).attackDamage).toBe(base + 1);
      expect(health(trooper).max).toBe(baseHealth + 10);
    }
    expect(unit(box.spawnUnit('devastator', ME, 4)).attackDamage).toBe(15);
    expect(unit(box.spawnUnit('trooper', ENEMY, 40)).attackDamage).toBe(base);
  });

  it('keeps upgrades when a unit changes mode', () => {
    research('thermal_igniter');
    const scorcher = box.spawnUnit('scorcher', ME);
    cast(scorcher, 'transform_inferno');
    box.seconds(3);
    expect(unit(scorcher).currentMode).toBe('inferno');
    expect(unit(scorcher).attackDamage).toBe(18 + 5);
  });

  it('gates abilities', () => {
    const trooper = box.spawnUnit('trooper', ME);
    cast(trooper, 'stim_pack');
    expect(unit(trooper).hasBuff('stim')).toBe(false);
    research('combat_stim');
    cast(trooper, 'stim_pack');
    expect(unit(trooper).hasBuff('stim')).toBe(true);
  });

  it('is not needed for abilities where nobody can research anything', () => {
    box.game.config.lockedAbilities = false;
    const trooper = box.spawnUnit('trooper', ME);
    cast(trooper, 'stim_pack');
    expect(unit(trooper).hasBuff('stim')).toBe(true);
  });
});

describe('unit abilities', () => {
  it('stim makes infantry faster for a while and costs health', () => {
    research('combat_stim');
    const [stimmed, plain] = [box.spawnUnit('trooper', ME), box.spawnUnit('trooper', ME, 0, 3)];
    cast(stimmed, 'stim_pack');
    expect(health(stimmed).current).toBe(health(stimmed).max - 10);
    const start = position(stimmed).x;
    for (const trooper of [stimmed, plain]) {
      box.order(ME, {
        type: 'MOVE',
        entityIds: [trooper.id],
        targetPosition: { x: start + 30, y: position(trooper).y },
      });
    }
    box.seconds(4);
    expect(position(stimmed).x - start).toBeGreaterThan((position(plain).x - start) * 1.3);
    box.seconds(7);
    expect(unit(stimmed).hasBuff('stim')).toBe(false);
  });

  it('snipe only hits biological enemies, walking into range first', () => {
    const operative = box.spawnUnit('operative', ME);
    const [soldier, tank] = [
      box.spawnUnit('breacher', ENEMY, 25),
      box.spawnUnit('devastator', ENEMY, 25, 6),
    ];
    pacify(operative, soldier, tank);
    cast(operative, 'snipe', { at: tank });
    box.seconds(6);
    expect(health(tank).current).toBe(health(tank).max);
    cast(operative, 'snipe', { at: soldier });
    expect(health(soldier).current).toBe(health(soldier).max);
    box.seconds(6);
    expect(soldier.isDestroyed() || health(soldier).isDead()).toBe(true);
  });

  it('EMP drains energy', () => {
    const operative = box.spawnUnit('operative', ME);
    const target = box.spawnUnit('dreadnought', ENEMY, 8);
    pacify(operative, target);
    cast(operative, 'emp_round', { x: 8, y: 0 });
    box.seconds(0.6);
    expect(target.get<Ability>('Ability')!.energy).toBeLessThan(1);
  });

  it('a nuke lands after its warning and hits everything', () => {
    const operative = box.spawnUnit('operative', ME);
    const tank = box.spawnUnit('devastator', ENEMY, 15);
    pacify(operative, tank);
    cast(operative, 'nuke', { x: 15, y: 0 });
    box.seconds(9);
    expect(health(tank).current).toBe(health(tank).max);
    box.seconds(6);
    expect(tank.isDestroyed() || health(tank).isDead()).toBe(true);
  });

  it('cloaked units cannot be attacked unless detected', () => {
    research('stealth_systems');
    const operative = box.spawnUnit('operative', ME);
    pacify(operative);
    cast(operative, 'cloak');
    expect(unit(operative).isCloaked).toBe(true);
    box.spawnUnit('trooper', ENEMY, 4);
    box.seconds(4);
    expect(health(operative).current).toBe(health(operative).max);

    box.spawnUnit('overseer', ENEMY, 5);
    box.seconds(4);
    expect(health(operative).current).toBeLessThan(health(operative).max);
  });

  it('jet packs cross to the target and grenades spare friends', () => {
    const vanguard = box.spawnUnit('vanguard', ME);
    cast(vanguard, 'jet_pack', { x: 7, y: 0 });
    expect(Math.abs(position(vanguard).x - box.arena.x - 7)).toBeLessThan(1);

    const [friend, foe] = [
      box.spawnUnit('trooper', ME, 11),
      box.spawnUnit('devastator', ENEMY, 12),
    ];
    pacify(vanguard, friend, foe);
    cast(vanguard, 'grenade', { x: 11.5, y: 0 });
    box.seconds(1);
    expect(health(friend).current).toBe(health(friend).max);
    expect(health(foe).current).toBeLessThan(health(foe).max);
  });

  it('a deployed Devastator outranges everything but cannot move', () => {
    research('bombardment_systems');
    const tank = box.spawnUnit('devastator', ME);
    cast(tank, 'bombardment_mode');
    box.seconds(3);
    expect(unit(tank).currentMode).toBe('siege');
    const start = position(tank).x;
    box.order(ME, {
      type: 'MOVE',
      entityIds: [tank.id],
      targetPosition: { x: start + 20, y: box.arena.y },
    });
    const victim = box.spawnUnit('colossus', ENEMY, 12);
    pacify(victim);
    box.seconds(4);
    expect(position(tank).x).toBe(start);
    box.seconds(5);
    expect(health(victim).current).toBeLessThan(health(victim).max);
    cast(tank, 'bombardment_mode');
    box.seconds(3);
    expect(unit(tank).currentMode).toBe('tank');
  });

  it('Colossus and Valkyrie switch weapons', () => {
    const colossus = box.spawnUnit('colossus', ME);
    cast(colossus, 'high_impact_payload');
    const valkyrie = box.spawnUnit('valkyrie', ME, 0, 5);
    cast(valkyrie, 'transform_assault');
    box.seconds(3);
    expect(unit(colossus).attackDamage).toBe(70);
    expect(unit(valkyrie).isFlying).toBe(false);
    expect(unit(valkyrie).canAttackGround).toBe(true);
    const start = position(valkyrie).x;
    box.order(ME, {
      type: 'MOVE',
      entityIds: [valkyrie.id],
      targetPosition: { x: start + 10, y: box.arena.y },
    });
    box.seconds(5);
    expect(position(valkyrie).x - start).toBeGreaterThan(7);
  });

  it('Dreadnoughts warp and fire the Power Cannon', () => {
    research('nova_cannon');
    const ship = box.spawnUnit('dreadnought', ME);
    cast(ship, 'warp_jump', { x: 18, y: 0 });
    expect(position(ship).x).toBeCloseTo(box.arena.x + 18, 1);
    const target = box.spawnUnit('colossus', ENEMY, 22);
    pacify(ship, target);
    cast(ship, 'power_cannon', { at: target });
    box.seconds(1);
    expect(health(target).current).toBe(health(target).max);
    box.seconds(2);
    expect(health(target).current).toBe(health(target).max - 300);
  });

  it('Overseers deploy turrets, disable machines and strip armor', () => {
    const overseer = box.spawnUnit('overseer', ME);
    const tank = box.spawnUnit('devastator', ENEMY, 8);
    pacify(tank);
    cast(overseer, 'interference_matrix', { at: tank });
    box.order(ENEMY, {
      type: 'MOVE',
      entityIds: [tank.id],
      targetPosition: { x: box.arena.x + 20, y: box.arena.y },
    });
    box.seconds(3);
    expect(position(tank).x).toBeCloseTo(box.arena.x + 8, 1);
    box.seconds(6);
    expect(position(tank).x).toBeGreaterThan(box.arena.x + 9);

    cast(overseer, 'anti_armor_missile', { at: tank });
    box.seconds(3);
    expect(health(tank).getArmor()).toBe(0);

    const before = box.game.world.getEntitiesWith('Building').length;
    cast(overseer, 'auto_turret', { x: 2, y: 5 });
    box.seconds(6);
    expect(box.game.world.getEntitiesWith('Building').length).toBe(before + 1);
    box.seconds(31);
    expect(box.game.world.getEntitiesWith('Building').length).toBe(before);
  });
});

describe('transports, garrisons and support', () => {
  it('a Lifter carries troops, heals them and dies with them', () => {
    const lifter = box.spawnUnit('lifter', ME);
    const squad = [0, 1, 2].map((i) => box.spawnUnit('trooper', ME, 5, i * 2));
    health(squad[0]).current = 10;
    box.seconds(3);
    box.order(ME, { type: 'HEAL', entityIds: [lifter.id], targetEntityId: squad[0].id });
    box.seconds(6);
    expect(health(squad[0]).current).toBe(health(squad[0]).max);

    box.order(ME, { type: 'LOAD', entityIds: squad.map((s) => s.id), transportId: lifter.id });
    box.seconds(5);
    expect(unit(lifter).loadedUnits).toHaveLength(3);

    box.order(ME, {
      type: 'MOVE',
      entityIds: [lifter.id],
      targetPosition: { x: box.arena.x + 20, y: box.arena.y },
    });
    box.seconds(10);
    cast(lifter, 'unload');
    expect(unit(lifter).loadedUnits).toHaveLength(0);
    for (const trooper of squad) expect(position(trooper).x).toBeGreaterThan(box.arena.x + 15);

    box.order(ME, { type: 'LOAD', entityIds: [squad[0].id], transportId: lifter.id });
    box.seconds(4);
    health(lifter).current = 0;
    box.seconds(1);
    expect(squad[0].isDestroyed() || health(squad[0]).isDead()).toBe(true);
    expect(squad[1].isDestroyed()).toBe(false);
  });

  it('troops shoot from inside a garrison and survive its loss', () => {
    const bunker = box.spawnBuilding('garrison', ME);
    const squad = [0, 1, 2, 3, 4].map((i) => box.spawnUnit('trooper', ME, -6, i - 2));
    box.order(ME, { type: 'LOAD_BUNKER', entityIds: squad.map((s) => s.id), bunkerId: bunker.id });
    box.seconds(5);
    const garrison = bunker.get<Building>('Building')!.garrisonedUnits;
    expect(garrison).toHaveLength(4);

    const enemy = box.spawnUnit('colossus', ENEMY, 6);
    pacify(enemy);
    box.order(ENEMY, { type: 'HOLD', entityIds: [enemy.id] });
    const outside = squad.find((s) => !garrison.includes(s.id))!;
    pacify(outside);
    box.seconds(3);
    expect(health(enemy).current).toBeLessThan(health(enemy).max);

    health(bunker).current = 0;
    box.seconds(1);
    for (const trooper of squad) {
      expect(trooper.isDestroyed()).toBe(false);
      expect(unit(trooper).state).not.toBe('loaded');
    }
  });

  it('repairs cost resources', () => {
    const worker = box.spawnUnit('fabricator', ME);
    const tank = box.spawnUnit('devastator', ME, 5);
    health(tank).current = 50;
    const { minerals } = { minerals: box.game.statePort.getMinerals(ME) };
    box.order(ME, { type: 'REPAIR', entityIds: [worker.id], targetEntityId: tank.id });
    box.seconds(30);
    expect(health(tank).current).toBe(health(tank).max);
    expect(minerals - box.game.statePort.getMinerals(ME)).toBeGreaterThan(20);
  });

  it('turrets shoot enemies, not allies', () => {
    box.spawnBuilding('defense_turret', ME);
    const foe = box.spawnUnit('colossus', ENEMY, 5);
    pacify(foe);
    box.seconds(4);
    expect(health(foe).current).toBeLessThan(health(foe).max);
  });
});

describe('orders', () => {
  it('ignores orders for units the player does not own', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const start = position(trooper).x;
    box.order(ENEMY, {
      type: 'MOVE',
      entityIds: [trooper.id],
      targetPosition: { x: start + 20, y: box.arena.y },
    });
    box.seconds(3);
    expect(position(trooper).x).toBeCloseTo(start, 1);
  });

  it('a move order is obeyed even with enemies in range', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const foe = box.spawnUnit('colossus', ENEMY, 4);
    pacify(foe);
    box.seconds(1);
    box.order(ME, {
      type: 'MOVE',
      entityIds: [trooper.id],
      targetPosition: { x: box.arena.x - 20, y: box.arena.y },
    });
    box.seconds(4);
    expect(position(trooper).x).toBeLessThan(box.arena.x - 12);
  });
});
