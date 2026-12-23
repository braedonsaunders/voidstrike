/**
 * CommandInputHandler - Handles targeted command modes.
 *
 * Each instance is bound to a specific targeting context so mode cleanup
 * only resets the state it owns.
 */

import type {
  InputHandler,
  InputHandlerDependencies,
  InputState,
  KeyboardInputEvent,
  MouseInputEvent,
} from '../types';
import { MouseButton } from '../types';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { InputManager } from '../InputManager';
import type { Selectable } from '@/engine/components/Selectable';
import { findEntityAtScreenPosition } from './findEntityAtScreenPosition';
import { findOrderTarget, getGatherTarget } from './orderTargets';
import { isHostilePlayer } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';

type CommandHandlerMode = 'command' | 'ability' | 'rally' | 'repair';
type AbilityTargetType = 'none' | 'point' | 'unit' | 'ally' | 'self';

export class CommandInputHandler implements InputHandler {
  constructor(private readonly mode: CommandHandlerMode) {}

  onActivate(): void {}

  onDeactivate(): void {
    const store = useGameStore.getState();

    switch (this.mode) {
      case 'command':
        if (store.commandTargetMode) {
          store.setCommandTargetMode(null);
        }
        break;
      case 'ability':
        if (store.abilityTargetMode) {
          store.setAbilityTargetMode(null);
        }
        break;
      case 'rally':
        if (store.isSettingRallyPoint) {
          store.setRallyPointMode(false);
        }
        break;
      case 'repair':
        if (store.isRepairMode) {
          store.setRepairMode(false);
        }
        break;
    }
  }

  onKeyDown(
    event: KeyboardInputEvent,
    _state: InputState,
    _deps: InputHandlerDependencies
  ): boolean {
    if (event.key === 'escape') {
      this.clearMode();
      InputManager.getInstance().setContext('gameplay');
      return true;
    }
    return false;
  }

  onMouseDown(event: MouseInputEvent, state: InputState, deps: InputHandlerDependencies): boolean {
    const { game, eventBus, world, camera, getLocalPlayerId } = deps;
    const store = useGameStore.getState();
    const localPlayer = getLocalPlayerId();
    const selectedUnits = store.selectedUnits;

    if (this.mode === 'command') {
      const commandMode = store.commandTargetMode;

      if (event.button === MouseButton.Right) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
        return true;
      }

      if (event.button !== MouseButton.Left || !event.worldPosition || !game) {
        return false;
      }

      if (selectedUnits.length === 0 || !localPlayer) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
        return true;
      }

      const targetPos = { x: event.worldPosition.x, y: event.worldPosition.z };

      switch (commandMode) {
        case 'attack': {
          const target =
            world && camera
              ? findOrderTarget(world, event.position, camera, selectedUnits, localPlayer)
              : null;
          const owner = target?.get<Selectable>('Selectable')?.playerId;
          if (target && owner && isHostilePlayer(owner)) {
            game.issueCommand({
              tick: game.getCurrentTick(),
              playerId: localPlayer,
              type: 'ATTACK',
              entityIds: selectedUnits,
              targetEntityId: target.id,
              queue: state.modifiers.shift,
            });
            break;
          }

          game.issueCommand({
            tick: game.getCurrentTick(),
            playerId: localPlayer,
            type: 'ATTACK_MOVE',
            entityIds: selectedUnits,
            targetPosition: targetPos,
            queue: state.modifiers.shift,
          });
          eventBus?.emit('command:attackGround', {
            targetPosition: targetPos,
            playerId: localPlayer,
          });
          break;
        }

        case 'patrol':
          game.issueCommand({
            tick: game.getCurrentTick(),
            playerId: localPlayer,
            type: 'PATROL',
            entityIds: selectedUnits,
            targetPosition: targetPos,
            queue: state.modifiers.shift,
          });
          break;

        case 'move':
          game.issueCommand({
            tick: game.getCurrentTick(),
            playerId: localPlayer,
            type: 'MOVE',
            entityIds: selectedUnits,
            targetPosition: targetPos,
            queue: state.modifiers.shift,
          });
          eventBus?.emit('command:moveGround', {
            targetPosition: targetPos,
            playerId: localPlayer,
          });
          break;
      }

      if (!state.modifiers.shift) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
      }

      return true;
    }

    if (selectedUnits.length === 0 || !localPlayer || !game) {
      this.clearMode();
      InputManager.getInstance().setContext('gameplay');
      return true;
    }

    if (this.mode === 'ability') {
      if (event.button === MouseButton.Right) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
        return true;
      }

      if (event.button !== MouseButton.Left || !event.worldPosition) {
        return false;
      }

      const abilityId = store.abilityTargetMode;
      const targetType = this.getAbilityTargetType(world, selectedUnits, abilityId);
      if (!abilityId || !targetType) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
        return true;
      }

      if (targetType === 'point') {
        game.issueCommand({
          tick: game.getCurrentTick(),
          playerId: localPlayer,
          type: 'ABILITY',
          entityIds: selectedUnits,
          abilityId,
          targetPosition: { x: event.worldPosition.x, y: event.worldPosition.z },
          queue: state.modifiers.shift,
        });
      } else {
        // In a crowd, only those count that it works on. Anybody else gets an explanation
        const { x, y } = event.position;
        const isMeant = (entity: IEntity): boolean => {
          const owner = entity.get<Selectable>('Selectable')?.playerId;
          if (!owner || selectedUnits.includes(entity.id)) return false;
          return targetType === 'unit' ? isHostilePlayer(owner) : !isHostilePlayer(owner);
        };
        const clickedEntity =
          findEntityAtScreenPosition(world, x, y, camera, isMeant) ??
          findEntityAtScreenPosition(world, x, y, camera);
        if (!clickedEntity) {
          return true;
        }

        game.issueCommand({
          tick: game.getCurrentTick(),
          playerId: localPlayer,
          type: 'ABILITY',
          entityIds: selectedUnits,
          abilityId,
          targetEntityId: clickedEntity.id,
          queue: state.modifiers.shift,
        });
      }

      if (!state.modifiers.shift) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
      }

      return true;
    }

    if (!event.worldPosition) {
      return false;
    }

    if (
      this.mode === 'repair' &&
      (event.button === MouseButton.Left || event.button === MouseButton.Right)
    ) {
      const clickedEntity = findEntityAtScreenPosition(
        world,
        event.position.x,
        event.position.y,
        camera
      );
      if (!clickedEntity) {
        return true;
      }

      for (const repairerId of selectedUnits) {
        game.issueCommand({
          tick: game.getCurrentTick(),
          playerId: localPlayer,
          type: 'REPAIR',
          entityIds: [repairerId],
          targetEntityId: clickedEntity.id,
          queue: state.modifiers.shift,
        });
      }

      if (!state.modifiers.shift) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
      }

      return true;
    }

    if (
      this.mode === 'rally' &&
      (event.button === MouseButton.Left || event.button === MouseButton.Right)
    ) {
      const clickedEntity =
        world && camera
          ? findOrderTarget(world, event.position, camera, selectedUnits, localPlayer)
          : null;
      const targetId =
        (world && clickedEntity && getGatherTarget(world, clickedEntity, localPlayer)) ?? undefined;

      for (const buildingId of selectedUnits) {
        game.issueCommand({
          tick: game.getCurrentTick(),
          playerId: localPlayer,
          type: 'RALLY',
          entityIds: [buildingId],
          buildingId,
          targetPosition: { x: event.worldPosition.x, y: event.worldPosition.z },
          targetEntityId: targetId,
          queue: state.modifiers.shift,
        });
      }

      if (!state.modifiers.shift) {
        this.clearMode();
        InputManager.getInstance().setContext('gameplay');
      }

      return true;
    }

    return false;
  }

  onBlur(): void {
    this.clearMode();
    InputManager.getInstance().setContext('gameplay');
  }

  private clearMode(): void {
    switch (this.mode) {
      case 'command':
        useGameStore.getState().setCommandTargetMode(null);
        break;
      case 'ability':
        useGameStore.getState().setAbilityTargetMode(null);
        break;
      case 'rally':
        useGameStore.getState().setRallyPointMode(false);
        break;
      case 'repair':
        useGameStore.getState().setRepairMode(false);
        break;
    }
  }

  private getAbilityTargetType(
    world: InputHandlerDependencies['world'],
    selected: readonly number[],
    abilityId: string | null
  ): AbilityTargetType | null {
    if (!world || !abilityId) return null;

    // Not everybody in a mixed group knows it
    for (const id of selected) {
      const abilities = world.getEntity(id)?.get<{
        getAbility?: (id: string) => { definition: { targetType: AbilityTargetType } } | undefined;
      }>('Ability');
      const known = abilities?.getAbility?.(abilityId);
      if (known) return known.definition.targetType;
    }
    return null;
  }
}
