import { useEffect, type MutableRefObject, type RefObject } from 'react';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { findEntityAtScreenPosition } from '@/engine/input/handlers/findEntityAtScreenPosition';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { RTSCamera } from '@/rendering/Camera';
import { setHovered } from '@/rendering/hover';
import { isHostilePlayer, isLocalPlayer } from '@/store/gameSetupStore';
import { isPiloting } from '@/store/pilotStore';
import { useGameStore } from '@/store/gameStore';

/** Units move below a mouse that stands still, so this does not wait for it to move. */
const INTERVAL_MS = 60;

/** Names of the pictures in `public/ui/cursors`. */
type Cursor = 'default' | 'enemy' | 'select' | 'neutral' | 'attack' | 'move';

function getCursor(entity: IEntity | null): Cursor {
  const { commandTargetMode, abilityTargetMode, isRepairMode, isSettingRallyPoint } =
    useGameStore.getState();
  if (commandTargetMode === 'attack' || abilityTargetMode) return 'attack';
  if (commandTargetMode || isRepairMode || isSettingRallyPoint) return 'move';
  if (!entity) return 'default';
  if (!entity.has('Unit') && !entity.has('Building')) return 'neutral';
  const owner = entity.get<Selectable>('Selectable')?.playerId;
  if (!owner) return 'neutral';
  if (isLocalPlayer(owner)) return 'select';
  return isHostilePlayer(owner) ? 'enemy' : 'neutral';
}

/** Tells the renderer what the mouse points at, and shows a cursor that says what a click does. */
export function useHover(
  containerRef: RefObject<HTMLDivElement | null>,
  cameraRef: MutableRefObject<RTSCamera | null>
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let mouse: { x: number; y: number } | null = null;

    // Only while nothing of the interface is in between
    const follow = (event: PointerEvent): void => {
      const isOnBattlefield = event.target instanceof Node && container.contains(event.target);
      mouse = isOnBattlefield ? { x: event.clientX, y: event.clientY } : null;
    };
    const forget = (): void => {
      mouse = null;
    };
    const refresh = (): void => {
      const world = RenderStateWorldAdapter.getInstance();
      const entity = isPiloting()
        ? null
        : mouse && findEntityAtScreenPosition(world, mouse.x, mouse.y, cameraRef.current);
      const isAlive = (entity?.get<Health>('Health')?.current ?? 1) > 0;
      setHovered(entity && isAlive ? entity.id : null);
      container.dataset.cursor = getCursor(isAlive ? entity : null);
    };

    window.addEventListener('pointermove', follow);
    document.addEventListener('pointerleave', forget);
    const interval = setInterval(refresh, INTERVAL_MS);
    return () => {
      window.removeEventListener('pointermove', follow);
      document.removeEventListener('pointerleave', forget);
      clearInterval(interval);
      setHovered(null);
    };
  }, [containerRef, cameraRef]);
}
