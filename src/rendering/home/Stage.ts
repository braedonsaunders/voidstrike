import { MODELS } from '@/data/models';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { EventBus } from '@/engine/core/EventBus';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { HOME_WIDTH, RIDGE_Y } from './homeMap';

/** Players of the match setup, whose colors are used. */
const DEFENDER = 'player1';
const ATTACKER = 'player2';

interface Components {
  Transform: { x: number; y: number; z: number; rotation: number };
  Velocity: { x: number; y: number };
  Health: { current: number; max: number; shield: number; maxShield: number };
  Selectable: { playerId: string; isSelected: boolean };
  Unit?: {
    unitId: string;
    state: string;
    isFlying: boolean;
    isCloaked: boolean;
    attackSpeed: number;
    targetX: null;
    targetY: null;
  };
  Building?: {
    buildingId: string;
    state: string;
    width: number;
    height: number;
    buildProgress: number;
    liftProgress: number;
    isLowered: boolean;
    productionQueue: { id: string; progress: number }[];
  };
}

class Actor implements IEntity {
  constructor(
    public readonly id: number,
    public readonly parts: Components
  ) {}

  public get<T>(name: string): T | undefined {
    return this.parts[name as keyof Components] as T | undefined;
  }
  public has(name: string): boolean {
    return this.parts[name as keyof Components] !== undefined;
  }
  public isDestroyed(): boolean {
    return false;
  }
}

interface Gun {
  range: number;
  damage: number;
  seconds: number;
  /** What flies towards the target, if it takes time to get there. */
  shell?: { trail: string; speed: number; radius: number };
}

const GUNS: Record<string, Gun> = {
  trooper: { range: 21, damage: 9, seconds: 0.55 },
  breacher: {
    range: 24,
    damage: 26,
    seconds: 1.9,
    shell: { trail: 'missile', speed: 26, radius: 1.2 },
  },
  devastator: {
    range: 46,
    damage: 70,
    seconds: 2.8,
    shell: { trail: 'shell', speed: 48, radius: 2.6 },
  },
  colossus: { range: 34, damage: 24, seconds: 0.85 },
  bastion: { range: 30, damage: 12, seconds: 0.5 },
};

interface Defender {
  actor: Actor;
  gun: Gun;
  wait: number;
  /** Where it looks while there is nobody to shoot at. */
  heading: number;
}

interface Attacker {
  actor: Actor;
  speed: number;
  goalX: number;
  phase: number;
}

interface Aircraft {
  actor: Actor;
  speed: number;
}

interface Shell {
  id: number;
  gun: Gun;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  age: number;
  seconds: number;
}

const WAVES: readonly (readonly [unit: string, share: number, health: number])[] = [
  ['ripper', 0.62, 30],
  ['spitter', 0.9, 60],
  ['ravager', 0.97, 130],
  ['behemoth', 1, 520],
];
const MAX_ATTACKERS = 34;
const SPAWN_SECONDS = 0.42;
const SPAWN_Y = 14;
const TURN_PER_SECOND = 5;

const between = (min: number, max: number): number => min + Math.random() * (max - min);

function turnTowards(from: number, to: number, step: number): number {
  let difference = (to - from) % (Math.PI * 2);
  if (difference > Math.PI) difference -= Math.PI * 2;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return from + Math.max(-step, Math.min(step, difference));
}

/**
 * The battle on the home page: a line of the Dominion on a ridge, and a brood that
 * never stops coming. It has none of the rules of the real game, only enough to
 * look like it, and speaks to the same renderers.
 */
export class Stage implements IWorldProvider {
  private readonly actors = new Map<number, Actor>();
  private readonly defenders: Defender[] = [];
  private readonly attackers = new Map<number, Attacker>();
  private readonly aircraft: Aircraft[] = [];
  private readonly shells = new Map<number, Shell>();
  private nextId = 1;
  private untilSpawn = 0;
  private untilFlight = 3;

  constructor(
    private readonly eventBus: EventBus,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    const north = Math.PI / 2;
    for (const [unit, x, y, turn = 0] of [
      ['colossus', 97.5, RIDGE_Y + 0.6, 0.35],
      ['devastator', 88, RIDGE_Y + 1.6, 0.15],
      ['devastator', 107.5, RIDGE_Y + 2.6, 0.5],
      ['trooper', 82.2, RIDGE_Y - 0.8],
      ['trooper', 83.6, RIDGE_Y + 0.2],
      ['trooper', 85, RIDGE_Y - 1.4, 0.2],
      ['trooper', 91.2, RIDGE_Y - 1.6],
      ['trooper', 92.8, RIDGE_Y - 0.6, 0.2],
      ['trooper', 94.2, RIDGE_Y - 1.8, 0.3],
      ['breacher', 90.6, RIDGE_Y + 0.4],
      ['breacher', 102, RIDGE_Y - 0.6, 0.4],
      ['trooper', 101, RIDGE_Y - 1.9, 0.4],
      ['trooper', 103.6, RIDGE_Y - 1.4, 0.4],
    ] as const) {
      const heading = north + turn;
      const actor = this.addUnit(unit, DEFENDER, x, y, heading, 1000);
      this.defenders.push({ actor, gun: GUNS[unit], wait: between(0, 2), heading });
    }
    for (const [building, x, y, size] of [
      ['bastion', 113, RIDGE_Y + 7, 5],
      ['radar_array', 104, RIDGE_Y + 9, 2],
      ['supply_cache', 99, RIDGE_Y + 8, 2],
    ] as const) {
      this.addBuilding(building, x, y, size);
    }
    // So that the valley is not empty when the curtain rises
    for (let i = 0; i < 22; i++) this.spawnAttacker(between(SPAWN_Y, RIDGE_Y - 24));
  }

  // ==================== WHAT THE RENDERERS ASK FOR ====================

  public getEntitiesWith(...types: string[]): IEntity[] {
    return [...this.actors.values()].filter((actor) => types.every((type) => actor.has(type)));
  }

  public getEntity(id: number): IEntity | undefined {
    return this.actors.get(id);
  }

  public getEntityCount(): number {
    return this.actors.size;
  }

  public getProjectilePosition(id: number): { x: number; y: number; z: number } | null {
    const shell = this.shells.get(id);
    if (!shell) return null;
    const share = Math.min(1, shell.age / shell.seconds);
    const mix = (axis: 'x' | 'y' | 'z'): number =>
      shell.from[axis] + (shell.to[axis] - shell.from[axis]) * share;
    return { x: mix('x'), y: mix('y'), z: mix('z') + Math.sin(share * Math.PI) * 1.6 };
  }

  // ==================== THE PLAY ====================

  public update(deltaSeconds: number): void {
    const step = Math.min(deltaSeconds, 0.1);
    this.untilSpawn -= step;
    if (this.untilSpawn <= 0 && this.attackers.size < MAX_ATTACKERS) {
      this.untilSpawn = SPAWN_SECONDS * between(0.5, 1.5);
      this.spawnAttacker(SPAWN_Y);
    }
    this.untilFlight -= step;
    if (this.untilFlight <= 0) {
      this.untilFlight = between(9, 17);
      this.sendAircraft();
    }
    for (const attacker of this.attackers.values()) this.charge(attacker, step);
    for (const defender of this.defenders) this.defend(defender, step);
    this.moveShells(step);
    this.moveAircraft(step);
  }

  private add(parts: Components): Actor {
    const actor = new Actor(this.nextId++, parts);
    this.actors.set(actor.id, actor);
    return actor;
  }

  private addUnit(
    unitId: string,
    playerId: string,
    x: number,
    y: number,
    rotation: number,
    health: number
  ): Actor {
    return this.add({
      Transform: { x, y, z: 0, rotation },
      Velocity: { x: 0, y: 0 },
      Health: { current: health, max: health, shield: 0, maxShield: 0 },
      Selectable: { playerId, isSelected: false },
      Unit: {
        unitId,
        state: 'idle',
        isFlying: MODELS[unitId]?.altitude !== undefined,
        isCloaked: false,
        attackSpeed: UNIT_DEFINITIONS[unitId]?.attackSpeed ?? 1,
        targetX: null,
        targetY: null,
      },
    });
  }

  private addBuilding(buildingId: string, x: number, y: number, size: number): void {
    this.add({
      Transform: { x, y, z: 0, rotation: 0 },
      Velocity: { x: 0, y: 0 },
      Health: { current: 1, max: 1, shield: 0, maxShield: 0 },
      Selectable: { playerId: DEFENDER, isSelected: false },
      Building: {
        buildingId,
        state: 'complete',
        width: size,
        height: size,
        buildProgress: 1,
        liftProgress: 0,
        isLowered: false,
        productionQueue: [],
      },
    });
  }

  private spawnAttacker(y: number): void {
    const dice = Math.random();
    const [unitId, , health] = WAVES.find(([, share]) => dice < share) ?? WAVES[0];
    const x = between(58, 108);
    const actor = this.addUnit(unitId, ATTACKER, x, y, -Math.PI / 2, health);
    this.attackers.set(actor.id, {
      actor,
      speed:
        unitId === 'ripper' ? between(5.2, 6.6) : unitId === 'behemoth' ? 2.6 : between(3.4, 4.2),
      goalX: between(74, 108),
      phase: Math.random() * 10,
    });
  }

  private charge(attacker: Attacker, step: number): void {
    const { Transform: place, Velocity: velocity, Unit: unit } = attacker.actor.parts;
    attacker.phase += step;
    const isAtTheFoot = place.y > RIDGE_Y - 11;
    const isSpitter = unit!.unitId === 'spitter' && place.y > RIDGE_Y - 19;
    if (isAtTheFoot || isSpitter) {
      velocity.x = velocity.y = 0;
      unit!.state = 'attacking';
      return;
    }
    unit!.state = 'moving';
    // They weave, and give each other room
    let pushX = 0;
    for (const { actor } of this.attackers.values()) {
      const other = actor.parts.Transform;
      const [dx, dy] = [place.x - other.x, place.y - other.y];
      const distance = Math.hypot(dx, dy);
      if (distance > 0.01 && distance < 2.2) pushX += (dx / distance) * (2.2 - distance) * 1.6;
    }
    const heading =
      Math.sign(attacker.goalX - place.x) * Math.min(1, Math.abs(attacker.goalX - place.x) / 12);
    velocity.x = heading * 1.6 + Math.sin(attacker.phase * 1.3) * 0.9 + pushX;
    velocity.y = attacker.speed;
    place.x += velocity.x * step;
    place.y += velocity.y * step;
    place.rotation = turnTowards(
      place.rotation,
      Math.atan2(-velocity.y, velocity.x),
      TURN_PER_SECOND * step
    );
  }

  private defend(defender: Defender, step: number): void {
    const { actor, gun } = defender;
    const { Transform: place, Unit: unit } = actor.parts;
    const target = this.findTarget(place, gun.range);
    const aim = target ? Math.atan2(-(target.y - place.y), target.x - place.x) : defender.heading;
    // Tanks turn their turret instead
    if (!MODELS[unit!.unitId]?.machine) {
      place.rotation = turnTowards(place.rotation, aim, TURN_PER_SECOND * step);
    }
    defender.wait -= step;
    unit!.state = target ? 'attacking' : 'idle';
    if (!target || defender.wait > 0) return;
    defender.wait = gun.seconds * between(0.85, 1.2);
    this.shoot(actor, gun, target.actor);
  }

  private findTarget(
    { x, y }: { x: number; y: number },
    range: number
  ): { x: number; y: number; actor: Actor } | null {
    let best: { x: number; y: number; actor: Actor } | null = null;
    let bestDistance = range;
    for (const { actor } of this.attackers.values()) {
      const at = actor.parts.Transform;
      // Not everybody picks the same one
      const distance = Math.hypot(at.x - x, at.y - y) + ((actor.id * 7) % 5);
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      best = { x: at.x, y: at.y, actor };
    }
    return best;
  }

  private shoot(attacker: Actor, gun: Gun, target: Actor): void {
    const from = attacker.parts.Transform;
    const to = target.parts.Transform;
    const { unitId } = attacker.parts.Unit!;
    this.eventBus.emit('combat:attack', {
      attackerId: unitId,
      attackerEntityId: attacker.id,
      targetUnitType: target.parts.Unit!.unitId,
      attackerPos: { x: from.x, y: from.y },
      targetPos: { x: to.x, y: to.y },
      damage: gun.shell ? 0 : gun.damage,
      damageType: 'normal',
      attackerFaction: 'dominion',
    });
    if (!gun.shell) {
      this.hurt(target, gun.damage);
      return;
    }
    const seconds = Math.hypot(to.x - from.x, to.y - from.y) / gun.shell.speed;
    // Where the target is going to be
    const velocity = target.parts.Velocity;
    const goal = { x: to.x + velocity.x * seconds, y: to.y + velocity.y * seconds };
    const shell: Shell = {
      id: this.nextId++,
      gun,
      from: { x: from.x, y: from.y, z: this.getHeightAt(from.x, from.y) + 1.4 },
      to: { ...goal, z: this.getHeightAt(goal.x, goal.y) + 0.5 },
      age: 0,
      seconds,
    };
    this.shells.set(shell.id, shell);
    this.eventBus.emit('projectile:spawned', {
      entityId: shell.id,
      startPos: shell.from,
      targetPos: shell.to,
      trailType: gun.shell.trail,
      faction: 'dominion',
    });
  }

  private moveShells(step: number): void {
    for (const shell of this.shells.values()) {
      shell.age += step;
      if (shell.age < shell.seconds) continue;
      this.shells.delete(shell.id);
      const { radius } = shell.gun.shell!;
      this.eventBus.emit('projectile:impact', {
        position: shell.to,
        damageType: 'explosive',
        splashRadius: radius,
        faction: 'dominion',
      });
      for (const { actor } of this.attackers.values()) {
        const { x, y } = actor.parts.Transform;
        if (Math.hypot(x - shell.to.x, y - shell.to.y) < radius + 0.6) {
          this.hurt(actor, shell.gun.damage);
        }
      }
    }
  }

  private hurt(actor: Actor, damage: number): void {
    const { Health: health, Transform: place, Unit: unit } = actor.parts;
    health.current -= damage;
    if (health.current > 0 || !this.attackers.has(actor.id)) return;
    this.eventBus.emit('unit:died', {
      entityId: actor.id,
      position: { x: place.x, y: place.y },
      unitType: unit!.unitId,
      isFlying: false,
    });
    this.attackers.delete(actor.id);
    this.actors.delete(actor.id);
  }

  private sendAircraft(): void {
    const isFast = Math.random() < 0.6;
    const y = between(RIDGE_Y - 34, RIDGE_Y - 12);
    for (let i = 0; i < (isFast ? 3 : 1); i++) {
      const actor = this.addUnit(
        isFast ? 'valkyrie' : 'lifter',
        DEFENDER,
        HOME_WIDTH - 2 + i * 4,
        y + (i % 2 ? 4 : 0) + i * 1.5,
        Math.PI,
        100
      );
      this.aircraft.push({ actor, speed: isFast ? 19 : 8 });
    }
  }

  private moveAircraft(step: number): void {
    for (let i = this.aircraft.length - 1; i >= 0; i--) {
      const { actor, speed } = this.aircraft[i];
      const { Transform: place, Velocity: velocity, Unit: unit } = actor.parts;
      unit!.state = 'moving';
      velocity.x = -speed;
      velocity.y = -speed * 0.12;
      place.x += velocity.x * step;
      place.y += velocity.y * step;
      place.rotation = Math.atan2(-velocity.y, velocity.x);
      if (place.x > 4) continue;
      this.aircraft.splice(i, 1);
      this.actors.delete(actor.id);
    }
  }
}
