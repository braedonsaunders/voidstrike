import { Component } from '../ecs/Component';
import { GateState, WallUpgradeType } from '@/data/buildings/walls';

/**
 * Wall Component - extends buildings with wall-specific functionality
 *
 * Handles:
 * - Gate open/close state machine
 * - Wall upgrades
 */
export class Wall extends Component {
  public readonly type = 'Wall';

  // Gate-specific properties
  public isGate: boolean = false;
  public gateState: GateState = 'auto';
  public gateOpenProgress: number = 0; // 0 = closed, 1 = open
  public gateAutoCloseTimer: number = 0;
  public static readonly GATE_OPEN_TIME = 0.5; // seconds to open/close
  public static readonly GATE_AUTO_CLOSE_DELAY = 2.0; // seconds before auto-close

  // Upgrade state
  public appliedUpgrade: WallUpgradeType | null = null;
  public upgradeInProgress: WallUpgradeType | null = null;
  public upgradeProgress: number = 0;

  // Repair drone (for repair_drone upgrade)
  public hasRepairDrone: boolean = false;
  public repairRadius: number = 3;
  public repairRate: number = 5; // HP per second to adjacent walls

  constructor(isGate: boolean = false) {
    super();
    this.isGate = isGate;
  }

  // ==================== GATE MECHANICS ====================

  /**
   * Set gate state (open, closed, auto, locked)
   */
  public setGateState(state: GateState): void {
    if (!this.isGate) return;

    this.gateState = state;

    // If explicitly opened or closed, set progress accordingly
    if (state === 'open') {
      this.gateOpenProgress = 1;
    } else if (state === 'closed' || state === 'locked') {
      this.gateOpenProgress = 0;
    }
  }

  /**
   * Toggle gate between open and closed
   */
  public toggleGate(): void {
    if (!this.isGate) return;
    if (this.gateState === 'locked') return;

    if (this.gateState === 'open' || this.gateOpenProgress > 0.5) {
      this.gateState = 'closed';
    } else {
      this.gateState = 'open';
    }
  }

  /**
   * Lock/unlock the gate
   */
  public toggleLock(): void {
    if (!this.isGate) return;

    if (this.gateState === 'locked') {
      this.gateState = 'closed';
    } else {
      this.gateState = 'locked';
      this.gateOpenProgress = 0;
    }
  }

  /**
   * Set gate to auto mode
   */
  public setAutoMode(): void {
    if (!this.isGate) return;
    this.gateState = 'auto';
  }

  /**
   * Trigger gate to open (called when friendly unit approaches in auto mode)
   */
  public triggerOpen(): void {
    if (!this.isGate) return;
    if (this.gateState === 'locked') return;
    if (this.gateState === 'auto') {
      this.gateAutoCloseTimer = Wall.GATE_AUTO_CLOSE_DELAY;
    }
  }

  /**
   * Update gate animation and auto-close timer
   */
  public updateGate(deltaTime: number): void {
    if (!this.isGate) return;

    // Determine target open state
    let targetOpen = 0;
    if (this.gateState === 'open') {
      targetOpen = 1;
    } else if (this.gateState === 'auto' && this.gateAutoCloseTimer > 0) {
      targetOpen = 1;
      this.gateAutoCloseTimer -= deltaTime;
    }

    // Animate towards target
    const openSpeed = 1 / Wall.GATE_OPEN_TIME;
    if (this.gateOpenProgress < targetOpen) {
      this.gateOpenProgress = Math.min(1, this.gateOpenProgress + openSpeed * deltaTime);
    } else if (this.gateOpenProgress > targetOpen) {
      this.gateOpenProgress = Math.max(0, this.gateOpenProgress - openSpeed * deltaTime);
    }
  }

  /**
   * Check if gate is currently passable
   */
  public isPassable(): boolean {
    if (!this.isGate) return false;
    return this.gateOpenProgress > 0.5;
  }

  // ==================== UPGRADES ====================

  /**
   * Start applying an upgrade to this wall
   */
  public startUpgrade(upgradeType: WallUpgradeType): boolean {
    if (this.appliedUpgrade !== null) return false;
    if (this.upgradeInProgress !== null) return false;

    this.upgradeInProgress = upgradeType;
    this.upgradeProgress = 0;
    return true;
  }

  /**
   * Update upgrade progress
   */
  public updateUpgrade(deltaTime: number, upgradeTime: number): boolean {
    if (this.upgradeInProgress === null) return false;

    this.upgradeProgress += deltaTime / upgradeTime;

    if (this.upgradeProgress >= 1) {
      this.appliedUpgrade = this.upgradeInProgress;
      this.upgradeInProgress = null;
      this.upgradeProgress = 0;

      if (this.appliedUpgrade === 'repair_drone') this.hasRepairDrone = true;
      return true;
    }

    return false;
  }
}
