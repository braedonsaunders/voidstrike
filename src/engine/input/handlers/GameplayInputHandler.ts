/**
 * GameplayInputHandler - Handles normal gameplay input
 *
 * Processes input for the main gameplay context including:
 * - Unit selection (click, box select, double-click)
 * - Movement commands (right-click move)
 * - Attack commands
 * - Control groups
 * - Keyboard shortcuts
 */

import type {
  InputHandler,
  InputState,
  InputHandlerDependencies,
  KeyboardInputEvent,
  MouseInputEvent,
} from '../types';
import { MouseButton } from '../types';
import { InputManager } from '../InputManager';
import { getPilotController } from '@/pilot/current';
import { useGameStore } from '@/store/gameStore';
import { useUIStore } from '@/store/uiStore';
import { getNextLeadingKind } from '@/data/selectionLeader';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import { Health } from '@/engine/components/Health';
import { Selectable } from '@/engine/components/Selectable';
import { Building } from '@/engine/components/Building';
import { isHostilePlayer } from '@/store/gameSetupStore';
import type { GameCommand } from '@/engine/core/GameCommand';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { isMultiplayerMode } from '@/store/multiplayerStore';
import { findOrderTarget, getGatherTarget } from './orderTargets';

// =============================================================================
// CONSTANTS
// =============================================================================

const MIN_BOX_DRAG = 10;

// =============================================================================
// GAMEPLAY INPUT HANDLER
// =============================================================================

export class GameplayInputHandler implements InputHandler {
  private lastControlGroupTap: { group: number; time: number } | null = null;

  // =============================================================================
  // KEYBOARD INPUT
  // =============================================================================

  onKeyDown(event: KeyboardInputEvent, state: InputState, deps: InputHandlerDependencies): boolean {
    const { key } = event;
    const { game, world, eventBus, camera, getLocalPlayerId } = deps;

    // Held to show ranges, so these come before the plain letters
    if (event.modifiers.alt) {
      if (event.code === 'KeyA') return this.handleAttackRangeOverlay();
      if (event.code === 'KeyV') return this.handleVisionRangeOverlay();
    }

    switch (key) {
      case 'escape':
        return this.handleEscape(eventBus);

      case 's':
        return this.handleStop(game, getLocalPlayerId);

      case 'h':
        return this.handleHold(game, getLocalPlayerId);

      case 'a':
        return this.handleAttackMode();

      case 'm':
        return this.handleMoveMode();

      case 'p':
        return this.handlePatrolMode();

      case 'r':
        return this.handleRepairOrRally(world);

      case 'l':
        return this.handleLiftoffOrLand(world, game, getLocalPlayerId);

      case 'o':
        return this.handleOverlayToggle();

      case '`':
        return this.handleConsoleToggle();

      case '?':
        return this.handleShortcutsToggle();

      case 't': {
        const { showTechTree, setShowTechTree } = useGameStore.getState();
        setShowTechTree(!showTechTree);
        return true;
      }

      case 'enter':
        return getPilotController()?.enter() ?? false;

      case 'tab':
        return this.handleNextKind(world, state.modifiers.shift ? -1 : 1);
      case ' ':
        return this.handleJumpToAlert(camera);
    }

    // Control groups go by position, since Shift turns digits into symbols
    const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
    if (digit) return this.handleControlGroup(Number(digit), event.modifiers, world, camera);

    return false;
  }

  // =============================================================================
  // KEYBOARD INPUT - KEY UP (for hold-to-show overlays)
  // =============================================================================

  onKeyUp(event: KeyboardInputEvent, _state: InputState, _deps: InputHandlerDependencies): boolean {
    const { key } = event;

    // Hide attack range when 'a' is released (regardless of alt state)
    // or when alt is released while showing
    if (event.code === 'KeyA' || key === 'alt') {
      if (useUIStore.getState().overlaySettings.showAttackRange) {
        return this.handleAttackRangeOverlayRelease();
      }
    }

    // Hide vision range when 'v' is released (regardless of alt state)
    // or when alt is released while showing
    if (event.code === 'KeyV' || key === 'alt') {
      if (useUIStore.getState().overlaySettings.showVisionRange) {
        return this.handleVisionRangeOverlayRelease();
      }
    }

    return false;
  }

  // =============================================================================
  // MOUSE INPUT
  // =============================================================================

  onMouseDown(event: MouseInputEvent, state: InputState, deps: InputHandlerDependencies): boolean {
    const { eventBus, game: _game, getLocalPlayerId: _getLocalPlayerId } = deps;
    const inputManager = InputManager.getInstance();

    if (event.button === MouseButton.Left) {
      // Battle simulator mode - spawn units
      if (useGameStore.getState().simulatorUnit && event.worldPosition && eventBus) {
        eventBus.emit('simulator:spawn', {
          worldX: event.worldPosition.x,
          worldY: event.worldPosition.z,
        });
        return true;
      }

      // Start selection box
      inputManager.startSelection(event.position.x, event.position.y);
      return true;
    }

    if (event.button === MouseButton.Right) {
      return this.handleRightClick(event, state, deps);
    }

    return false;
  }

  onMouseMove(
    event: MouseInputEvent,
    _state: InputState,
    _deps: InputHandlerDependencies
  ): boolean {
    const inputManager = InputManager.getInstance();
    const selectionState = inputManager.getSelectionState();

    if (selectionState.isSelecting) {
      inputManager.updateSelection(event.position.x, event.position.y);
      return true;
    }

    return false;
  }

  onMouseUp(event: MouseInputEvent, state: InputState, deps: InputHandlerDependencies): boolean {
    const { eventBus, getLocalPlayerId } = deps;
    const inputManager = InputManager.getInstance();
    const selectionState = inputManager.getSelectionState();

    if (event.button === MouseButton.Left && selectionState.isSelecting) {
      const finalState = inputManager.endSelection();

      if (!eventBus) return true;

      const screenDx = Math.abs(finalState.selectionEnd.x - finalState.selectionStart.x);
      const screenDy = Math.abs(finalState.selectionEnd.y - finalState.selectionStart.y);

      if (screenDx > MIN_BOX_DRAG || screenDy > MIN_BOX_DRAG) {
        // Box selection
        eventBus.emit('selection:boxScreen', {
          screenStartX: finalState.selectionStart.x,
          screenStartY: finalState.selectionStart.y,
          screenEndX: finalState.selectionEnd.x,
          screenEndY: finalState.selectionEnd.y,
          additive: state.modifiers.shift,
          playerId: getLocalPlayerId(),
        });
      } else {
        // Click selection (handled by onClick)
      }

      return true;
    }

    return false;
  }

  onClick(event: MouseInputEvent, state: InputState, deps: InputHandlerDependencies): boolean {
    // Placing units for the simulator must not pick up those that are already there
    if (useGameStore.getState().simulatorUnit) return true;
    const { eventBus, getLocalPlayerId } = deps;

    if (event.button === MouseButton.Left && eventBus) {
      eventBus.emit('selection:clickScreen', {
        screenX: event.position.x,
        screenY: event.position.y,
        additive: state.modifiers.shift,
        selectAllOfType: state.modifiers.ctrl || state.modifiers.meta,
        playerId: getLocalPlayerId(),
      });
      return true;
    }

    return false;
  }

  onDoubleClick(
    event: MouseInputEvent,
    state: InputState,
    deps: InputHandlerDependencies
  ): boolean {
    const { eventBus, getLocalPlayerId } = deps;

    if (event.button === MouseButton.Left && eventBus) {
      // Double-click selects all units of same type
      eventBus.emit('selection:clickScreen', {
        screenX: event.position.x,
        screenY: event.position.y,
        additive: state.modifiers.shift,
        selectAllOfType: true,
        isSecondClick: true,
        playerId: getLocalPlayerId(),
      });
      return true;
    }

    return false;
  }

  onContextMenu(
    _event: MouseInputEvent,
    _state: InputState,
    _deps: InputHandlerDependencies
  ): boolean {
    // Right-click is handled in onMouseDown
    return true;
  }

  onBlur(): void {
    // Cancel selection on focus loss
    InputManager.getInstance().cancelSelection();
  }

  // =============================================================================
  // COMMAND HANDLERS
  // =============================================================================

  private handleRightClick(
    event: MouseInputEvent,
    state: InputState,
    deps: InputHandlerDependencies
  ): boolean {
    const { game, world, eventBus, camera, getLocalPlayerId } = deps;

    if (!event.worldPosition || !camera || !world || !eventBus) return false;

    const selectedUnits = useGameStore.getState().selectedUnits;
    if (selectedUnits.length === 0) return false;

    const queue = state.modifiers.shift;
    const localPlayer = getLocalPlayerId();
    if (!localPlayer) return false;

    // Find entity at click position
    const clickedEntity = findOrderTarget(
      world,
      event.position,
      camera,
      selectedUnits,
      localPlayer
    );

    if (
      clickedEntity &&
      game &&
      this.orderOntoEntity(game, world, clickedEntity, selectedUnits, localPlayer, queue)
    ) {
      return true;
    }

    // Categorize selected entities
    const flyingBuildingIds: number[] = [];
    const groundedProductionBuildingIds: number[] = [];
    const unitIds: number[] = [];

    for (const id of selectedUnits) {
      const entity = world.getEntity(id);
      const building = entity?.get<Building>('Building');
      const unit = entity?.get<Unit>('Unit');

      if (building?.isFlying && building.state === 'flying') {
        flyingBuildingIds.push(id);
      } else if (building && building.canProduce.length > 0 && !building.isFlying) {
        groundedProductionBuildingIds.push(id);
      } else if (unit) {
        unitIds.push(id);
      }
    }

    // Move flying buildings
    for (const buildingId of flyingBuildingIds) {
      if (game) {
        game.issueCommand({
          tick: game.getCurrentTick(),
          playerId: localPlayer,
          type: 'FLYING_BUILDING_MOVE',
          entityIds: [buildingId],
          buildingId,
          targetPosition: { x: event.worldPosition.x, y: event.worldPosition.z },
        });
      }
    }

    // Set rally point for grounded production buildings
    if (
      groundedProductionBuildingIds.length > 0 &&
      flyingBuildingIds.length === 0 &&
      unitIds.length === 0
    ) {
      const targetId =
        (clickedEntity && getGatherTarget(world, clickedEntity, localPlayer)) ?? undefined;
      for (const buildingId of groundedProductionBuildingIds) {
        if (game) {
          game.issueCommand({
            tick: game.getCurrentTick(),
            playerId: localPlayer,
            type: 'RALLY',
            entityIds: [buildingId],
            buildingId,
            targetPosition: { x: event.worldPosition.x, y: event.worldPosition.z },
            targetEntityId: targetId,
            queue,
          });
        }
      }
    }

    // Move units
    if (unitIds.length > 0 && game) {
      const targetPosition = { x: event.worldPosition.x, y: event.worldPosition.z };
      game.issueCommand({
        tick: game.getCurrentTick(),
        playerId: localPlayer,
        type: 'MOVE',
        entityIds: unitIds,
        targetPosition,
        queue,
      });
      eventBus.emit('command:moveGround', {
        targetPosition,
        playerId: localPlayer,
      });
    } else if (unitIds.length > 0 && !game) {
      console.warn('[GameplayInputHandler] Cannot issue MOVE command - game is null!');
    }

    return true;
  }

  /**
   * Give the selected units whatever order makes sense for what was clicked.
   * Returns false if they should simply go there.
   */
  private orderOntoEntity(
    game: NonNullable<InputHandlerDependencies['game']>,
    world: IWorldProvider,
    target: IEntity,
    selectedIds: number[],
    playerId: string,
    queue: boolean
  ): boolean {
    const issue = (command: Omit<GameCommand, 'tick' | 'playerId'>): true => {
      game.issueCommand({ ...command, tick: 0, playerId, queue });
      return true;
    };
    const units = selectedIds.flatMap((id) => {
      const unit = world.getEntity(id)?.get<Unit>('Unit');
      return unit ? [{ id, unit }] : [];
    });
    if (units.length === 0) return false;
    const unitIds = units.map(({ id }) => id);
    const workerIds = units.filter(({ unit }) => unit.isWorker).map(({ id }) => id);

    const resourceId = getGatherTarget(world, target, playerId);
    if (resourceId !== null) {
      if (workerIds.length === 0) return false;
      return issue({ type: 'GATHER', entityIds: workerIds, targetEntityId: resourceId });
    }

    const owner = target.get<Selectable>('Selectable')?.playerId;
    const health = target.get<Health>('Health');
    if (!owner || !health || health.isDead()) return false;
    if (isHostilePlayer(owner)) {
      return issue({ type: 'ATTACK', entityIds: unitIds, targetEntityId: target.id });
    }
    if (owner !== playerId) return false;

    const building = target.get<Building>('Building');
    const unit = target.get<Unit>('Unit');
    if (building && !building.isComplete() && workerIds.length > 0 && !building.isFlying) {
      return issue({
        type: 'RESUME_CONSTRUCTION',
        entityIds: [workerIds[0]],
        targetEntityId: target.id,
      });
    }
    if (building?.isBunker) {
      const infantry = units.filter(({ unit: u }) => u.isBiological && !u.isWorker);
      if (infantry.length > 0) {
        const entityIds = infantry.map(({ id }) => id);
        return issue({ type: 'LOAD_BUNKER', entityIds, bunkerId: target.id });
      }
    }
    if (unit?.isTransport) {
      const riders = units.filter(({ unit: u }) => !u.isFlying && !u.isNaval);
      if (riders.length > 0) {
        const entityIds = riders.map(({ id }) => id);
        return issue({ type: 'LOAD', entityIds, transportId: target.id });
      }
    }

    // A transport picks up whoever it is sent to
    if (unit && !unit.isFlying && !unit.isNaval && units.every(({ unit: u }) => u.isTransport)) {
      const at = target.get<Transform>('Transform')!;
      const distanceTo = (id: number): number => {
        const from = world.getEntity(id)?.get<Transform>('Transform');
        return from ? Math.hypot(from.x - at.x, from.y - at.y) : Infinity;
      };
      const [closest] = unitIds.sort((a, b) => distanceTo(a) - distanceTo(b));
      return issue({ type: 'LOAD', entityIds: [target.id], transportId: closest });
    }

    const repairers = units.filter(({ unit: u }) => u.canRepair).map(({ id }) => id);
    const isDamaged = health.current < health.max;
    if (isDamaged && repairers.length > 0 && (building || unit?.isMechanical)) {
      for (const id of repairers) {
        issue({ type: 'REPAIR', entityIds: [id], targetEntityId: target.id });
      }
      return true;
    }
    return false;
  }

  // =============================================================================
  // KEYBOARD COMMAND HANDLERS
  // =============================================================================

  private handleEscape(eventBus: InputHandlerDependencies['eventBus']): boolean {
    // Whoever is placing units wants to stop placing them first
    if (useGameStore.getState().simulatorUnit) useGameStore.getState().setSimulatorUnit(null);
    else eventBus?.emit('selection:clear');
    return true;
  }

  private handleStop(
    game: InputHandlerDependencies['game'],
    getLocalPlayerId: InputHandlerDependencies['getLocalPlayerId']
  ): boolean {
    const selectedUnits = useGameStore.getState().selectedUnits;
    const localPlayer = getLocalPlayerId();

    if (selectedUnits.length > 0 && localPlayer && game) {
      game.issueCommand({
        tick: game.getCurrentTick(),
        playerId: localPlayer,
        type: 'STOP',
        entityIds: selectedUnits,
      });
      return true;
    }
    return false;
  }

  private handleHold(
    game: InputHandlerDependencies['game'],
    getLocalPlayerId: InputHandlerDependencies['getLocalPlayerId']
  ): boolean {
    const selectedUnits = useGameStore.getState().selectedUnits;
    const localPlayer = getLocalPlayerId();

    if (selectedUnits.length > 0 && localPlayer && game) {
      game.issueCommand({
        tick: game.getCurrentTick(),
        playerId: localPlayer,
        type: 'HOLD',
        entityIds: selectedUnits,
      });
      return true;
    }
    return false;
  }

  private hasSelectedUnits(): boolean {
    return useGameStore.getState().selectedUnits.length > 0;
  }

  private handleAttackMode(): boolean {
    if (!this.hasSelectedUnits()) return false;
    useGameStore.getState().setCommandTargetMode('attack');
    InputManager.getInstance().setContext('command');
    return true;
  }

  private handleMoveMode(): boolean {
    if (!this.hasSelectedUnits()) return false;
    useGameStore.getState().setCommandTargetMode('move');
    InputManager.getInstance().setContext('command');
    return true;
  }

  /** Hand the command card to the next part of a mixed group. */
  private handleNextKind(world: InputHandlerDependencies['world'], step: 1 | -1): boolean {
    const { selectedUnits, leadingKind, setLeadingKind } = useGameStore.getState();
    const selected = selectedUnits.flatMap((id) => (world?.getEntity(id) as IEntity) ?? []);
    setLeadingKind(getNextLeadingKind(selected, leadingKind, step));
    return true;
  }

  private handlePatrolMode(): boolean {
    if (!this.hasSelectedUnits()) return false;
    useGameStore.getState().setCommandTargetMode('patrol');
    InputManager.getInstance().setContext('command');
    return true;
  }

  private handleRepairOrRally(world: InputHandlerDependencies['world']): boolean {
    const store = useGameStore.getState();
    if (store.selectedUnits.length > 0 && world) {
      const firstEntity = world.getEntity(store.selectedUnits[0]);
      const unit = firstEntity?.get<Unit>('Unit');
      const building = firstEntity?.get<Building>('Building');

      if (unit?.isWorker && unit?.canRepair) {
        store.setRepairMode(true);
        InputManager.getInstance().setContext('repair');
        return true;
      } else if (building) {
        store.setRallyPointMode(true);
        InputManager.getInstance().setContext('rally');
        return true;
      }
    }
    return false;
  }

  private handleLiftoffOrLand(
    world: InputHandlerDependencies['world'],
    game: InputHandlerDependencies['game'],
    getLocalPlayerId: InputHandlerDependencies['getLocalPlayerId']
  ): boolean {
    const store = useGameStore.getState();
    const localPlayer = getLocalPlayerId();

    if (store.selectedUnits.length > 0 && localPlayer && world && game) {
      const firstEntity = world.getEntity(store.selectedUnits[0]);
      const building = firstEntity?.get<Building>('Building');

      if (building?.canLiftOff) {
        if (building.isFlying && building.state === 'flying') {
          store.setLandingMode(true, store.selectedUnits[0]);
          InputManager.getInstance().setContext('landing');
          return true;
        } else if (
          building.state === 'complete' &&
          !building.isFlying &&
          building.productionQueue.length === 0
        ) {
          game.issueCommand({
            tick: game.getCurrentTick(),
            playerId: localPlayer,
            type: 'LIFTOFF',
            entityIds: [store.selectedUnits[0]],
            buildingId: store.selectedUnits[0],
          });
          return true;
        }
      }
    }
    return false;
  }

  private handleJumpToAlert(camera: InputHandlerDependencies['camera']): boolean {
    const alert = useGameStore.getState().lastAlert;
    if (alert) camera?.setPosition(alert.x, alert.y);
    return true;
  }

  private handleOverlayToggle(): boolean {
    useUIStore.getState().cycleOverlay();
    return true;
  }

  private handleConsoleToggle(): boolean {
    if (!isMultiplayerMode()) {
      const uiStore = useUIStore.getState();
      if (!uiStore.consoleEnabled) {
        uiStore.setConsoleEnabled(true);
      }
      uiStore.toggleConsole();
      return true;
    }
    return false;
  }

  private handleShortcutsToggle(): boolean {
    const store = useGameStore.getState();
    store.setShowKeyboardShortcuts(!store.showKeyboardShortcuts);
    return true;
  }

  /**
   * Show attack range overlay (hold-to-show, RTS-style).
   * Called on Alt+A keydown.
   */
  private handleAttackRangeOverlay(): boolean {
    useUIStore.getState().setShowAttackRange(true);
    return true;
  }

  /**
   * Show vision range overlay (hold-to-show, RTS-style).
   * Called on Alt+V keydown.
   */
  private handleVisionRangeOverlay(): boolean {
    useUIStore.getState().setShowVisionRange(true);
    return true;
  }

  /**
   * Hide attack range overlay when Alt+A is released.
   */
  private handleAttackRangeOverlayRelease(): boolean {
    useUIStore.getState().setShowAttackRange(false);
    return true;
  }

  /**
   * Hide vision range overlay when Alt+V is released.
   */
  private handleVisionRangeOverlayRelease(): boolean {
    useUIStore.getState().setShowVisionRange(false);
    return true;
  }

  private handleControlGroup(
    groupNumber: number,
    modifiers: InputState['modifiers'],
    world: InputHandlerDependencies['world'],
    camera: InputHandlerDependencies['camera']
  ): boolean {
    const store = useGameStore.getState();

    if (modifiers.ctrl || modifiers.meta) {
      // Set control group
      store.setControlGroup(groupNumber, store.selectedUnits);
      return true;
    } else if (modifiers.shift) {
      // Add to control group
      const existing = store.controlGroups.get(groupNumber) || [];
      const selected = store.selectedUnits;
      const combinedSet = new Set(existing);
      for (const id of selected) {
        combinedSet.add(id);
      }
      store.setControlGroup(groupNumber, Array.from(combinedSet));
      return true;
    } else {
      // Select control group (double-tap to center camera)
      const group = store.controlGroups.get(groupNumber);
      if (group && group.length > 0 && world) {
        const now = Date.now();

        if (
          this.lastControlGroupTap &&
          this.lastControlGroupTap.group === groupNumber &&
          now - this.lastControlGroupTap.time < 300
        ) {
          // Double-tap: center camera on first unit
          const firstEntity = world.getEntity(group[0]);
          const transform = firstEntity?.get<Transform>('Transform');
          if (transform && camera) {
            camera.setPosition(transform.x, transform.y);
          }
        }

        this.lastControlGroupTap = { group: groupNumber, time: now };
        store.selectUnits(group);
        return true;
      }
    }

    return false;
  }
}
