import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getLocalPlayerId, isHostilePlayer } from '@/store/gameSetupStore';
import { getPilotedId, pilotBody, usePilotStore } from '@/store/pilotStore';
import type { Order } from './pilotActions';
import { getOwner, isPilotable } from './pilotEntities';

/** How far orders to those around are heard, in meters. */
const EARSHOT = 38;
const INTERVAL_MS = 650;
/** Followers further away than this come first and fight later. */
const STRAGGLING = 15;
const CLOSE_ENOUGH = 5;
/** Where they go: this far behind whoever leads them. */
const BEHIND = 3;

const ALONE = 'Nobody is close enough to hear you';

interface Point {
  x: number;
  y: number;
}

export interface Radio {
  /** Gives an order that somebody confirms. */
  order(order: Order): void;
  /** The same in silence, for what is repeated all the time. */
  send(order: Order): void;
  /** Tells whoever steers. */
  say(text: string): void;
}

/** Units that fight alongside somebody who is in the middle of it. */
export class Squad {
  private followers: number[] = [];
  private ledAt = -Infinity;

  constructor(
    private readonly world: IWorldProvider,
    private readonly radio: Radio
  ) {}

  /** Everybody nearby attacks who or what is in the crosshairs. */
  public attack(target: IEntity | null, ground: Point): void {
    const entityIds = this.getComrades();
    if (entityIds.length === 0) {
      this.radio.say(ALONE);
      return;
    }
    const owner = getOwner(target);
    if (target && owner !== undefined && isHostilePlayer(owner)) {
      this.radio.order({ type: 'ATTACK', entityIds, targetEntityId: target.id });
    } else {
      this.radio.order({ type: 'ATTACK_MOVE', entityIds, targetPosition: { ...ground } });
    }
    this.dismiss();
    const count = entityIds.length;
    this.radio.say(`${count} ${count === 1 ? 'unit attacks' : 'units attack'}`);
  }

  /** Everybody nearby comes along, or stays where they are if they do already. */
  public toggleFollowing(heading: number): void {
    if (usePilotStore.getState().isLeading) {
      const entityIds = this.followers;
      this.dismiss();
      if (entityIds.length > 0) this.radio.order({ type: 'HOLD', entityIds });
      this.radio.say('They hold their position');
      return;
    }
    this.followers = this.getComrades();
    const count = this.followers.length;
    if (count === 0) {
      this.radio.say(ALONE);
      return;
    }
    this.ledAt = -Infinity;
    usePilotStore.setState({ isLeading: true, followers: count });
    this.radio.say(`${count} ${count === 1 ? 'unit follows' : 'units follow'} you`);
    const targetPosition = getRear(heading);
    this.radio.order({ type: 'MOVE', entityIds: this.followers, targetPosition });
  }

  /** Call every frame. */
  public update(heading: number, now: number): void {
    const { isLeading, followers } = usePilotStore.getState();
    if (!isLeading || now - this.ledAt < INTERVAL_MS) return;
    this.ledAt = now;
    this.followers = this.followers.filter((id) => isPilotable(this.world.getEntity(id)));
    const { length } = this.followers;
    if (length !== followers) usePilotStore.setState({ followers: length, isLeading: length > 0 });

    const targetPosition = getRear(heading);
    const late: number[] = [];
    const close: number[] = [];
    for (const id of this.followers) {
      const away = getDistance(this.world.getEntity(id)!);
      if (away > STRAGGLING) late.push(id);
      else if (away > CLOSE_ENOUGH) close.push(id);
    }
    if (late.length > 0) this.radio.send({ type: 'MOVE', entityIds: late, targetPosition });
    if (close.length > 0) {
      this.radio.send({ type: 'ATTACK_MOVE', entityIds: close, targetPosition });
    }
  }

  public dismiss(): void {
    this.followers = [];
    usePilotStore.setState({ isLeading: false, followers: 0 });
  }

  /** Own fighters close enough to hear somebody shout. */
  private getComrades(): number[] {
    const playerId = getLocalPlayerId();
    const self = getPilotedId();
    return this.world.getEntitiesWith('Unit').flatMap((entity) => {
      const unit = entity.get<Unit>('Unit')!;
      if (entity.id === self || getOwner(entity) !== playerId || !isPilotable(entity)) return [];
      if (unit.isWorker || unit.attackDamage <= 0) return [];
      return getDistance(entity) < EARSHOT ? [entity.id] : [];
    });
  }
}

function getDistance(entity: IEntity): number {
  const { x, y } = entity.get<Transform>('Transform')!;
  return Math.hypot(x - pilotBody.x, y - pilotBody.y);
}

function getRear(heading: number): Point {
  return {
    x: pilotBody.x - Math.cos(heading) * BEHIND,
    y: pilotBody.y + Math.sin(heading) * BEHIND,
  };
}
