import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getAltitude } from '@/data/models';
import { isLocalPlayer, isSpectatorMode } from '@/store/gameSetupStore';
import type { GroundMarks } from './effects/GroundMarks';
import { ATTACK_ORDER_COLOR, ORDER_COLOR } from './overlayColors';

interface OrderEvent {
  playerId?: string;
  targetPosition?: { x: number; y: number };
  targetEntityId?: number;
}

const SECONDS = 0.55;
/** Two rings close in on the place, one after the other. */
const RINGS = [
  { from: 1.9, to: 0.35, seconds: SECONDS },
  { from: 1.2, to: 0.15, seconds: SECONDS * 0.8 },
] as const;

/** Confirms orders with rings that close in on the place or target that was clicked. */
export class OrderMarkers {
  private readonly unsubscribers: (() => void)[];

  constructor(
    eventBus: EventBus,
    private readonly world: IWorldProvider,
    private readonly marks: GroundMarks
  ) {
    const isOwn = ({ playerId }: OrderEvent): boolean =>
      !isSpectatorMode() && (!playerId || isLocalPlayer(playerId));
    this.unsubscribers = [
      eventBus.on<OrderEvent>('command:moveGround', (event) => {
        if (isOwn(event)) this.markGround(event, ORDER_COLOR);
      }),
      eventBus.on<OrderEvent>('command:attackGround', (event) => {
        if (isOwn(event)) this.markGround(event, ATTACK_ORDER_COLOR);
      }),
      eventBus.on<OrderEvent>('command:attack', (event) => {
        if (isOwn(event) && event.targetEntityId !== undefined)
          this.markTarget(event.targetEntityId);
      }),
    ];
  }

  private markGround({ targetPosition }: OrderEvent, color: typeof ORDER_COLOR): void {
    if (!targetPosition) return;
    for (const ring of RINGS) {
      this.marks.addRing(targetPosition.x, targetPosition.y, { ...ring, color });
    }
  }

  private markTarget(entityId: number): void {
    const entity = this.world.getEntity(entityId);
    const transform = entity?.get<Transform>('Transform');
    if (!transform) return;
    const unit = entity?.get<Unit>('Unit');
    const radius = unit ? Math.max(0.75, unit.collisionRadius * 1.15) : 2.2;
    this.marks.addRing(
      transform.x,
      transform.y,
      { color: ATTACK_ORDER_COLOR, from: radius * 1.8, to: radius, seconds: SECONDS },
      unit?.isFlying ? getAltitude(unit.unitId) : 0
    );
  }

  public dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe();
  }
}
