import { beforeEach, describe, expect, it } from 'vitest';
import { Health } from '@/engine/components/Health';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import type { Entity } from '@/engine/ecs/Entity';
import { steer, type PilotInput } from '@/engine/pilot/steering';
import type { UnitRenderState } from '@/engine/workers/types';
import { createSandbox, type Sandbox } from './headlessMatch';

const ME = 'player1';
const ENEMY = 'player2';

let box: Sandbox;
let sequence = 0;
beforeEach(async () => {
  box = await createSandbox();
});

const unit = (entity: Entity): Unit => entity.get<Unit>('Unit')!;
const health = (entity: Entity): Health => entity.get<Health>('Health')!;
const place = (entity: Entity): Transform => entity.get<Transform>('Transform')!;

function pilot(entity: Entity, input: Partial<PilotInput> | null, playerId = ME): void {
  box.order(playerId, {
    type: 'PILOT',
    entityIds: [entity.id],
    pilot: input && {
      moveX: 0,
      moveY: 0,
      facing: 0,
      isFiring: false,
      targetId: null,
      aimX: place(entity).x + 5,
      aimY: place(entity).y,
      isPrecise: false,
      isBlocking: false,
      dodges: 0,
      sequence: ++sequence,
      ...input,
    },
  });
}

describe('steering a unit in person', () => {
  it('walks where it is told at its usual speed, and looks somewhere else', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const { x, y } = place(trooper);
    pilot(trooper, { moveY: 1, facing: 1 });
    box.seconds(2);
    expect(place(trooper).y - y).toBeCloseTo(unit(trooper).speed * 2, 0);
    expect(place(trooper).x).toBeCloseTo(x, 1);
    expect(place(trooper).rotation).toBeCloseTo(1);
    pilot(trooper, {});
    box.seconds(0.2);
    const stopped = place(trooper).y;
    box.seconds(1);
    expect(place(trooper).y).toBeCloseTo(stopped, 1);
  });

  it('is no faster on a diagonal, or for somebody who cheats', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const { x, y } = place(trooper);
    pilot(trooper, { moveX: 40, moveY: 40 });
    box.seconds(2);
    const away = Math.hypot(place(trooper).x - x, place(trooper).y - y);
    expect(away).toBeLessThan(unit(trooper).speed * 2 + 0.3);
    pilot(trooper, { moveX: NaN });
    box.seconds(0.2);
    expect(Number.isFinite(place(trooper).x)).toBe(true);
  });

  it('shoots only while the trigger is pulled, as fast and as hard as always', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const target = box.spawnUnit('devastator', ENEMY, 7);
    // Face to face, because its back would be a weak spot
    place(target).rotation = Math.PI;
    unit(target).canAttackGround = false;
    pilot(trooper, { targetId: target.id });
    box.seconds(2);
    expect(health(target).current).toBe(health(target).max);

    pilot(trooper, { targetId: target.id, isFiring: true });
    box.seconds(4);
    const byHand = health(target).max - health(target).current;
    pilot(trooper, null);
    health(target).current = health(target).max;
    box.order(ME, { type: 'ATTACK', entityIds: [trooper.id], targetEntityId: target.id });
    box.seconds(4);
    const byItself = health(target).max - health(target).current;
    expect(byHand).toBeGreaterThan(0);
    // Hits in a row count for more and more, but never for twice as much
    expect(byHand).toBeGreaterThan(byItself * 0.65);
    expect(byHand).toBeLessThan(byItself * 1.8);
  });

  it('hits nobody who is out of range, on its own side, or not in the crosshairs', () => {
    const trooper = box.spawnUnit('trooper', ME);
    const far = box.spawnUnit('devastator', ENEMY, 21);
    const friend = box.spawnUnit('breacher', ME, 4);
    unit(far).canAttackGround = false;
    const misses: unknown[] = [];
    box.game.eventBus.on('combat:attack', (event: { isMiss?: boolean }) => {
      if (event.isMiss) misses.push(event);
    });
    for (const targetId of [far.id, friend.id, null, 999_999]) {
      pilot(trooper, { targetId, isFiring: true });
      box.seconds(1.5);
    }
    expect(health(far).current).toBe(health(far).max);
    expect(health(friend).current).toBe(health(friend).max);
    expect(misses.length).toBeGreaterThan(3);
  });

  it('hits somebody far away with less force', () => {
    const hurt = (away: number): number => {
      const trooper = box.spawnUnit('trooper', ME);
      const target = box.spawnBuilding('supply_cache', ENEMY, away);
      pilot(trooper, { targetId: target.id, isFiring: true });
      box.seconds(4);
      const lost = health(target).max - health(target).current;
      for (const entity of [trooper, target]) health(entity).current = 0;
      box.seconds(0.2);
      return lost;
    };
    const [close, far] = [hurt(6), hurt(15)];
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(close * 0.9);
  });

  it('makes a hero of a unit, if the match has those', () => {
    const duel = (): { dealt: number; taken: number } => {
      const hero = box.spawnUnit('breacher', ME);
      const target = box.spawnUnit('breacher', ENEMY, 5);
      pilot(hero, { targetId: target.id, isFiring: true });
      box.seconds(3);
      const lost = (entity: Entity): number => health(entity).max - health(entity).current;
      const result = { dealt: lost(target), taken: lost(hero) };
      for (const entity of [hero, target]) health(entity).current = 0;
      box.seconds(0.2);
      return result;
    };
    const usual = duel();
    box.game.config.heroes = true;
    const heroic = duel();
    expect(heroic.dealt).toBeGreaterThan(usual.dealt * 1.6);
    expect(heroic.taken).toBeLessThan(usual.taken * 0.85);

    const former = box.spawnUnit('trooper', ME);
    pilot(former, {});
    box.seconds(0.1);
    expect(health(former).damageTaken).toBeLessThan(1);
    pilot(former, null);
    box.seconds(0.1);
    expect(health(former).damageTaken).toBe(1);
  });

  it('a tank shell that hits the ground still hurts those next to it', () => {
    const tank = box.spawnUnit('ravager', ME);
    const victim = box.spawnUnit('trooper', ENEMY, 7);
    unit(victim).canAttackGround = false;
    const { x, y } = place(victim);
    pilot(tank, { isFiring: true, aimX: x + 0.4, aimY: y });
    box.seconds(4);
    expect(health(victim).isDead() || health(victim).current < health(victim).max).toBe(true);
  });

  it('takes no orders from itself: it neither chases nor shoots back', () => {
    const trooper = box.spawnUnit('trooper', ME);
    box.spawnUnit('trooper', ENEMY, 8);
    const { x } = place(trooper);
    pilot(trooper, {});
    box.seconds(2);
    expect(place(trooper).x).toBeCloseTo(x, 0);
    expect(unit(trooper).lastAttackTime).toBe(0);
  });

  it('is let go by any order, and only its owner can steer it', () => {
    const trooper = box.spawnUnit('trooper', ME);
    pilot(trooper, { moveX: 1 }, ENEMY);
    box.seconds(0.1);
    expect(unit(trooper).pilot).toBeNull();
    pilot(trooper, { moveX: 1 });
    box.seconds(0.1);
    expect(unit(trooper).pilot).not.toBeNull();
    box.order(ME, {
      type: 'MOVE',
      entityIds: [trooper.id],
      targetPosition: { x: box.arena.x, y: box.arena.y + 6 },
    });
    box.seconds(4);
    expect(unit(trooper).pilot).toBeNull();
    expect(place(trooper).y).toBeGreaterThan(box.arena.y + 4);
  });

  it('cannot walk through a wall of buildings', () => {
    for (let i = -3; i <= 3; i++) box.spawnBuilding('supply_cache', ME, 6, i * 2);
    const trooper = box.spawnUnit('trooper', ME);
    pilot(trooper, { moveX: 1 });
    box.seconds(4);
    expect(place(trooper).x).toBeLessThan(box.arena.x + 5.5);
  });

  it('tells the screen what has arrived', () => {
    const trooper = box.spawnUnit('trooper', ME);
    pilot(trooper, { facing: 0.5, sequence: 77 });
    box.seconds(0.1);
    const states: UnitRenderState[] = Reflect.get(box.game, 'collectUnitRenderState').call(
      box.game
    );
    expect(states.find(({ id }) => id === trooper.id)?.pilot).toMatchObject({
      sequence: 77,
      facing: 0.5,
    });
  });

  it('a deployed Devastator turns its gun, but stays where it is', () => {
    const tank = box.spawnUnit('devastator', ME);
    box.order(ME, { type: 'TRANSFORM', entityIds: [tank.id], targetMode: 'siege' });
    box.seconds(5);
    expect(unit(tank).canMoveInCurrentMode()).toBe(false);
    const { x, y } = place(tank);
    pilot(tank, { moveX: 1, facing: 2 });
    box.seconds(2);
    expect(place(tank).x).toBeCloseTo(x);
    expect(place(tank).y).toBeCloseTo(y);
    expect(place(tank).rotation).toBeCloseTo(2);
  });
});

describe('vehicles', () => {
  const spec = { kind: 'drive', speed: 4, acceleration: 8, turnRate: 2 } as const;
  const run = (
    motion: Parameters<typeof steer>[0],
    moveX: number,
    moveY: number,
    seconds: number
  ) => {
    const at = { x: 0, y: 0 };
    for (let t = 0; t < seconds; t += 0.05) {
      steer(motion, { moveX, moveY, facing: 0 }, spec, 0.05);
      at.x += motion.velocityX * 0.05;
      at.y += motion.velocityY * 0.05;
    }
    return at;
  };

  it('turn their hull before they get anywhere', () => {
    const motion = { velocityX: 0, velocityY: 0, rotation: 0 };
    const early = run(motion, 0, 1, 0.4);
    expect(Math.hypot(early.x, early.y)).toBeLessThan(1);
    run(motion, 0, 1, 2);
    expect(motion.rotation).toBeCloseTo(-Math.PI / 2, 1);
    expect(motion.velocityY).toBeCloseTo(4, 0);
  });

  it('back up instead of turning around', () => {
    const motion = { velocityX: 0, velocityY: 0, rotation: 0 };
    const at = run(motion, -1, 0, 2);
    expect(at.x).toBeLessThan(-2);
    expect(Math.abs(motion.rotation)).toBeLessThan(0.1);
  });

  const isGone = (entity: Entity): boolean => health(entity)?.isDead() ?? true;
  const remove = (...entities: Entity[]): void => {
    for (const entity of entities) if (health(entity)) health(entity).current = 0;
    box.seconds(0.2);
  };

  /** What somebody has done to a target by then. */
  function hurt(input: Partial<PilotInput>, seconds: number, unitId = 'breacher'): number {
    const shooter = box.spawnUnit(unitId, ME);
    const target = box.spawnUnit('behemoth', ENEMY, 5);
    unit(target).attackDamage = 0;
    unit(target).stop();
    pilot(shooter, { targetId: target.id, isFiring: true, ...input });
    box.seconds(seconds);
    const lost = health(target).max - health(target).current;
    remove(shooter, target);
    return lost;
  }

  it('rewards aiming at the head and hitting again and again', () => {
    const [first, late] = [hurt({}, 1.2), hurt({}, 6)];
    expect(hurt({ isPrecise: true }, 1.2)).toBeGreaterThan(first * 1.9);
    // Focus grows with every hit
    expect(late / 5).toBeGreaterThan(first * 1.1);
  });

  it('takes focus away for misses', () => {
    const shooter = box.spawnUnit('breacher', ME);
    const target = box.spawnUnit('behemoth', ENEMY, 5);
    unit(target).attackDamage = 0;
    pilot(shooter, { targetId: target.id, isFiring: true });
    box.seconds(5);
    const { focus } = unit(shooter).skill!;
    expect(focus).toBeGreaterThan(0.4);
    pilot(shooter, { targetId: null, isFiring: true });
    box.seconds(2.5);
    expect(unit(shooter).skill!.focus).toBeLessThan(focus - 0.25);
  });

  it('lets nothing hit somebody who dodges, but not twice in a row', () => {
    const runner = box.spawnUnit('trooper', ME);
    box.seconds(0.1);
    pilot(runner, { moveY: 1 });
    box.seconds(0.1);
    const from = place(runner).y;
    pilot(runner, { moveY: 1, dodges: 1 });
    box.seconds(0.15);
    expect(health(runner).takeDamage(30, 1)).toBe(0);
    box.seconds(0.2);
    expect(place(runner).y - from).toBeGreaterThan(1.9);
    box.seconds(0.2);
    pilot(runner, { moveY: 1, dodges: 2 });
    box.seconds(0.1);
    expect(health(runner).takeDamage(10, 1)).toBeGreaterThan(0);
  });

  it('stops blows with blades held up, and all of them at the right moment', () => {
    const fencer = box.spawnUnit('acolyte', ME);
    pilot(fencer, {});
    box.seconds(0.1);
    pilot(fencer, { isBlocking: true });
    box.seconds(0.1);
    expect(health(fencer).takeDamage(20, 1)).toBe(0);
    box.seconds(0.1);
    expect(unit(fencer).skill!.parries).toBe(1);
    box.seconds(0.5);
    const blow = health(fencer).applyDamageRaw(20, 1);
    expect(blow).toBeGreaterThan(0);
    expect(blow).toBeLessThan(10);
    pilot(fencer, null);
    box.seconds(0.1);
    expect(health(fencer).applyDamageRaw(20, 1)).toBe(20);
  });

  it('heals whoever kills, and only them', () => {
    const killer = box.spawnUnit('breacher', ME);
    const prey = box.spawnUnit('ripper', ENEMY, 4);
    unit(prey).attackDamage = 0;
    health(killer).current = 40;
    pilot(killer, { targetId: prey.id, isFiring: true });
    box.seconds(4);
    expect(isGone(prey)).toBe(true);
    expect(health(killer).current).toBeGreaterThan(50);
    expect(unit(killer).skill!.kills).toBe(1);
  });

  /** How many of a pack somebody gets who fights well, badly, or not at all by hand. */
  function fight(
    unitId: string,
    style: 'good' | 'careless' | 'itself',
    size: number,
    foe: string
  ): number {
    const hero = box.spawnUnit(unitId, ME);
    const pack = Array.from({ length: size }, (_, i) => box.spawnUnit(foe, ENEMY, 8, i - size / 2));
    box.order(ENEMY, {
      type: 'ATTACK_MOVE',
      entityIds: pack.map(({ id }) => id),
      targetPosition: { x: place(hero).x, y: place(hero).y },
    });
    let dodges = 0;
    for (let step = 0; step < 200 && !isGone(hero); step++) {
      const alive = pack.filter((entity) => !isGone(entity));
      if (alive.length === 0) break;
      if (style !== 'itself') {
        const { x, y } = place(hero);
        const away = (entity: Entity): number =>
          Math.hypot(place(entity).x - x, place(entity).y - y);
        const next = alive.sort((a, b) => away(a) - away(b))[0];
        const at = place(next);
        const [dx, dy] = [(at.x - x) / (away(next) || 1), (at.y - y) / (away(next) || 1)];
        const isGood = style === 'good';
        const { skill } = unit(hero);
        if (isGood && skill && away(next) < 1.9 && box.game.getGameTime() >= skill.dodgeReadyAt) {
          dodges++;
        }
        // Around them, a little closer or further away as it is needed
        const reach = unit(hero).attackRange < 2 ? 0 : 4.5;
        const near = away(next) < reach ? -0.7 : 0.6;
        pilot(hero, {
          targetId: isGood || step % 3 > 0 ? next.id : null,
          isFiring: true,
          isPrecise: isGood && step % 4 > 0,
          facing: Math.atan2(-dy, dx),
          isBlocking: false,
          moveX: isGood ? dx * near - dy * 0.7 : 0,
          moveY: isGood ? dy * near + dx * 0.7 : 0,
          dodges,
        });
      }
      box.seconds(0.1);
    }
    const killed = pack.filter(isGone).length;
    remove(hero, ...pack);
    return killed;
  }

  it('makes skill count: a good pilot gets far more out of a unit than it does by itself', () => {
    const duels = [
      ['trooper', 4, 'ripper'],
      ['breacher', 9, 'ripper'],
      ['acolyte', 6, 'ripper'],
      ['aegis', 8, 'spitter'],
      ['colossus', 20, 'ripper'],
      ['scorcher', 8, 'ripper'],
    ] as const;
    for (const [unitId, size, foe] of duels) {
      const [good, careless, itself] = (['good', 'careless', 'itself'] as const).map((style) =>
        fight(unitId, style, size, foe)
      );
      expect(good, `${unitId} in good hands`).toBeGreaterThanOrEqual(Math.max(1, itself * 2));
      expect(careless, `${unitId} in careless hands`).toBeLessThanOrEqual(itself + 1);
    }
  });
});
