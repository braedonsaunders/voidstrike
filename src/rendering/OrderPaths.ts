import * as THREE from 'three/webgpu';
import { getAltitude } from '@/data/models';
import type { Building } from '@/engine/components/Building';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { QueuedCommand, Unit } from '@/engine/components/Unit';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getLocalPlayerId, isSpectatorMode } from '@/store/gameSetupStore';
import type { EntityOverlays } from './EntityOverlays';
import { ORDER_COLOR } from './overlayColors';

interface Point {
  x: number;
  y: number;
}

/** Paths are cut into pieces of this length, to follow the ground. */
const PIECE = 2.5;
const LIFT = 0.2;
const MARKER_RADIUS = 0.45;
const ARRIVED_DISTANCE = 0.5;

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();

/**
 * Shows where selected buildings send their units, and where selected units are
 * going: with several orders in a row, or while Shift is held.
 */
export class OrderPaths {
  private readonly unsubscribe: () => void;
  private isShiftHeld = false;
  private readonly followShift = ({ shiftKey }: KeyboardEvent): void => {
    this.isShiftHeld = shiftKey;
  };

  constructor(
    eventBus: EventBus,
    private readonly world: IWorldProvider,
    private readonly overlays: EntityOverlays,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.unsubscribe = eventBus.on<Point & { buildingId: number; targetId?: number }>(
      'rally:set',
      ({ buildingId, x, y, targetId }) => {
        const building = this.world.getEntity(buildingId)?.get<Building>('Building');
        building?.setRallyPoint(x, y, targetId ?? null);
      }
    );
    window.addEventListener('keydown', this.followShift);
    window.addEventListener('keyup', this.followShift);
  }

  public update(): void {
    const localPlayerId = getLocalPlayerId();
    for (const entity of this.world.getEntitiesWith('Transform', 'Selectable')) {
      const selectable = entity.get<Selectable>('Selectable');
      const transform = entity.get<Transform>('Transform');
      if (!selectable?.isSelected || !transform) continue;
      if (!isSpectatorMode() && selectable.playerId !== localPlayerId) continue;

      const unit = entity.get<Unit>('Unit');
      const building = entity.get<Building>('Building');
      if (unit) {
        // One order is confirmed by its marker. A list of them has to be seen to be planned
        if (!this.isShiftHeld && unit.commandQueue.length === 0) continue;
        const altitude = unit.isFlying ? getAltitude(unit.unitId) : 0;
        this.draw(transform, this.getWaypoints(unit, transform), altitude);
      } else if (building && building.rallyX !== null && building.rallyY !== null) {
        this.draw(transform, [{ x: building.rallyX, y: building.rallyY }], 0);
      }
    }
  }

  private getWaypoints(unit: Unit, { x, y }: Transform): Point[] {
    const { targetX, targetY, commandQueue } = unit;
    const queued = commandQueue.flatMap(
      (command: QueuedCommand) => this.getDestination(command) ?? []
    );
    if (targetX === null || targetY === null) return queued;
    const isThere = Math.hypot(targetX - x, targetY - y) < ARRIVED_DISTANCE;
    return isThere ? queued : [{ x: targetX, y: targetY }, ...queued];
  }

  private getDestination({ targetX, targetY, targetEntityId }: QueuedCommand): Point | null {
    if (targetX !== undefined && targetY !== undefined) return { x: targetX, y: targetY };
    if (targetEntityId === undefined) return null;
    return this.world.getEntity(targetEntityId)?.get<Transform>('Transform') ?? null;
  }

  private draw(start: Point, waypoints: readonly Point[], altitude: number): void {
    const { overlays, getHeightAt } = this;
    _from.set(start.x, getHeightAt(start.x, start.y) + altitude + LIFT, start.y);
    let height = altitude;
    let previous = start;
    for (const waypoint of waypoints) {
      const distance = Math.hypot(waypoint.x - previous.x, waypoint.y - previous.y);
      const pieces = Math.max(1, Math.ceil(distance / PIECE));
      for (let i = 1; i <= pieces; i++) {
        const share = i / pieces;
        const x = previous.x + (waypoint.x - previous.x) * share;
        const y = previous.y + (waypoint.y - previous.y) * share;
        // Aircraft come down to where the order was given
        _to.set(x, getHeightAt(x, y) + height * (1 - share) + LIFT, y);
        overlays.addPath(_from, _to, ORDER_COLOR);
        _from.copy(_to);
      }
      overlays.addRing(waypoint.x, _to.y, waypoint.y, MARKER_RADIUS, ORDER_COLOR);
      previous = waypoint;
      height = 0;
    }
  }

  public dispose(): void {
    this.unsubscribe();
    window.removeEventListener('keydown', this.followShift);
    window.removeEventListener('keyup', this.followShift);
  }
}
