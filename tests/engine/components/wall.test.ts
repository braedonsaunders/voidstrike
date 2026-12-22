import { describe, it, expect, beforeEach } from 'vitest';
import { Wall } from '@/engine/components/Wall';

describe('Wall Component', () => {
  let wall: Wall;

  beforeEach(() => {
    wall = new Wall();
  });

  describe('constructor', () => {
    it('creates regular wall with defaults', () => {
      expect(wall.isGate).toBe(false);
      expect(wall.gateState).toBe('auto');
    });

    it('creates gate with correct settings', () => {
      const gate = new Wall(true);

      expect(gate.isGate).toBe(true);
      expect(gate.gateState).toBe('auto');
    });

    it('initializes upgrade state', () => {
      expect(wall.appliedUpgrade).toBe(null);
      expect(wall.upgradeInProgress).toBe(null);
      expect(wall.upgradeProgress).toBe(0);
    });

    it('initializes repair drone state', () => {
      expect(wall.hasRepairDrone).toBe(false);
    });
  });

  describe('gate mechanics', () => {
    let gate: Wall;

    beforeEach(() => {
      gate = new Wall(true);
    });

    describe('setGateState', () => {
      it('sets state to open', () => {
        gate.setGateState('open');

        expect(gate.gateState).toBe('open');
        expect(gate.gateOpenProgress).toBe(1);
      });

      it('sets state to closed', () => {
        gate.gateOpenProgress = 1;
        gate.setGateState('closed');

        expect(gate.gateState).toBe('closed');
        expect(gate.gateOpenProgress).toBe(0);
      });

      it('sets state to locked', () => {
        gate.gateOpenProgress = 1;
        gate.setGateState('locked');

        expect(gate.gateState).toBe('locked');
        expect(gate.gateOpenProgress).toBe(0);
      });

      it('does nothing for non-gates', () => {
        wall.setGateState('open');

        expect(wall.gateState).toBe('auto');
      });
    });

    describe('toggleGate', () => {
      it('opens closed gate', () => {
        gate.gateOpenProgress = 0;
        gate.gateState = 'closed';

        gate.toggleGate();

        expect(gate.gateState).toBe('open');
      });

      it('closes open gate', () => {
        gate.gateOpenProgress = 1;
        gate.gateState = 'open';

        gate.toggleGate();

        expect(gate.gateState).toBe('closed');
      });

      it('closes when progress > 0.5', () => {
        gate.gateOpenProgress = 0.6;
        gate.gateState = 'auto';

        gate.toggleGate();

        expect(gate.gateState).toBe('closed');
      });

      it('opens when progress <= 0.5', () => {
        gate.gateOpenProgress = 0.4;
        gate.gateState = 'auto';

        gate.toggleGate();

        expect(gate.gateState).toBe('open');
      });

      it('does nothing when locked', () => {
        gate.gateState = 'locked';
        gate.toggleGate();

        expect(gate.gateState).toBe('locked');
      });

      it('does nothing for non-gates', () => {
        wall.toggleGate();
        expect(wall.gateState).toBe('auto');
      });
    });

    describe('toggleLock', () => {
      it('locks closed gate', () => {
        gate.gateState = 'closed';

        gate.toggleLock();

        expect(gate.gateState).toBe('locked');
        expect(gate.gateOpenProgress).toBe(0);
      });

      it('unlocks locked gate', () => {
        gate.gateState = 'locked';

        gate.toggleLock();

        expect(gate.gateState).toBe('closed');
      });

      it('does nothing for non-gates', () => {
        wall.toggleLock();
        expect(wall.gateState).toBe('auto');
      });
    });

    describe('setAutoMode', () => {
      it('sets gate to auto mode', () => {
        gate.gateState = 'closed';

        gate.setAutoMode();

        expect(gate.gateState).toBe('auto');
      });

      it('does nothing for non-gates', () => {
        wall.gateState = 'closed';
        wall.setAutoMode();

        expect(wall.gateState).toBe('closed');
      });
    });

    describe('triggerOpen', () => {
      it('starts auto-close timer in auto mode', () => {
        gate.triggerOpen();

        expect(gate.gateAutoCloseTimer).toBe(Wall.GATE_AUTO_CLOSE_DELAY);
      });

      it('does nothing when locked', () => {
        gate.gateState = 'locked';
        gate.triggerOpen();

        expect(gate.gateAutoCloseTimer).toBe(0);
      });

      it('does nothing for non-gates', () => {
        wall.triggerOpen();
        expect(wall.gateAutoCloseTimer).toBe(0);
      });
    });

    describe('updateGate', () => {
      it('opens gate when state is open', () => {
        gate.gateState = 'open';
        gate.gateOpenProgress = 0;

        gate.updateGate(Wall.GATE_OPEN_TIME);

        expect(gate.gateOpenProgress).toBe(1);
      });

      it('closes gate when state is closed', () => {
        gate.gateState = 'closed';
        gate.gateOpenProgress = 1;

        gate.updateGate(Wall.GATE_OPEN_TIME);

        expect(gate.gateOpenProgress).toBe(0);
      });

      it('opens gate in auto mode with active timer', () => {
        gate.gateAutoCloseTimer = 1;
        gate.gateOpenProgress = 0;

        gate.updateGate(Wall.GATE_OPEN_TIME);

        expect(gate.gateOpenProgress).toBe(1);
      });

      it('decrements auto-close timer', () => {
        gate.gateAutoCloseTimer = 2;
        gate.gateOpenProgress = 1;

        gate.updateGate(0.5);

        expect(gate.gateAutoCloseTimer).toBe(1.5);
      });

      it('closes gate when auto-close timer expires', () => {
        gate.gateAutoCloseTimer = 0.1;
        gate.gateOpenProgress = 1;

        // First update: timer expires, target becomes 0
        gate.updateGate(0.2);
        // Progress starts closing
        gate.updateGate(Wall.GATE_OPEN_TIME);

        expect(gate.gateOpenProgress).toBe(0);
      });

      it('does nothing for non-gates', () => {
        wall.gateOpenProgress = 0.5;
        wall.updateGate(1);

        expect(wall.gateOpenProgress).toBe(0.5);
      });
    });

    describe('isPassable', () => {
      it('returns true when gate is mostly open', () => {
        gate.gateOpenProgress = 0.6;

        expect(gate.isPassable()).toBe(true);
      });

      it('returns false when gate is mostly closed', () => {
        gate.gateOpenProgress = 0.4;

        expect(gate.isPassable()).toBe(false);
      });

      it('returns false for non-gates', () => {
        wall.gateOpenProgress = 1;

        expect(wall.isPassable()).toBe(false);
      });
    });
  });

  describe('upgrades', () => {
    describe('startUpgrade', () => {
      it('starts upgrade', () => {
        const result = wall.startUpgrade('shielded');

        expect(result).toBe(true);
        expect(wall.upgradeInProgress).toBe('shielded');
        expect(wall.upgradeProgress).toBe(0);
      });

      it('fails if upgrade already applied', () => {
        wall.appliedUpgrade = 'shielded';

        expect(wall.startUpgrade('weapon')).toBe(false);
      });

      it('fails if upgrade in progress', () => {
        wall.upgradeInProgress = 'shielded';

        expect(wall.startUpgrade('weapon')).toBe(false);
      });

    });

    describe('updateUpgrade', () => {
      it('updates progress', () => {
        wall.startUpgrade('shielded');

        const complete = wall.updateUpgrade(5, 10);

        expect(complete).toBe(false);
        expect(wall.upgradeProgress).toBe(0.5);
      });

      it('completes upgrade', () => {
        wall.startUpgrade('shielded');

        const complete = wall.updateUpgrade(10, 10);

        expect(complete).toBe(true);
        expect(wall.appliedUpgrade).toBe('shielded');
        expect(wall.upgradeInProgress).toBe(null);
      });

      it('returns false if no upgrade in progress', () => {
        expect(wall.updateUpgrade(5, 10)).toBe(false);
      });

      it('applies repair_drone upgrade effects', () => {
        wall.startUpgrade('repair_drone');
        wall.updateUpgrade(10, 10);

        expect(wall.hasRepairDrone).toBe(true);
      });

    });

  });

  describe('type property', () => {
    it('has correct component type', () => {
      expect(wall.type).toBe('Wall');
    });
  });

  describe('static constants', () => {
    it('has gate timing constants', () => {
      expect(Wall.GATE_OPEN_TIME).toBe(0.5);
      expect(Wall.GATE_AUTO_CLOSE_DELAY).toBe(2.0);
    });
  });
});
