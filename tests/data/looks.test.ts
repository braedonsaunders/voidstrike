import { expect, it } from 'vitest';
import { getUnitLook } from '@/data/looks';
import { MODELS } from '@/data/models';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

it('shows in which mode a unit is', () => {
  const modes = Object.values(UNIT_DEFINITIONS).flatMap(({ id, transformModes = [] }) =>
    transformModes.map((mode) => ({ unitId: id, currentMode: mode.id }))
  );
  expect(modes.length).toBeGreaterThan(5);
  for (const unit of modes) {
    const { modelId, legs } = getUnitLook(unit);
    expect(MODELS, unit.currentMode).toHaveProperty(modelId);
    if (legs) expect(MODELS).toHaveProperty(legs.modelId);
  }
  const looks = (unitId: string): string[] =>
    modes.filter((mode) => mode.unitId === unitId).map((mode) => getUnitLook(mode).id);
  for (const unitId of ['devastator', 'valkyrie', 'scorcher', 'colossus']) {
    expect(new Set(looks(unitId)).size, unitId).toBe(2);
  }
});

it('tells a drone that was dropped from the workers around it', () => {
  const worker = getUnitLook({ unitId: 'fabricator', timeLeft: null });
  const drone = getUnitLook({ unitId: 'fabricator', timeLeft: 0.8 });
  expect(worker.modelId).toBe('fabricator');
  expect(drone.modelId).not.toBe(worker.modelId);
  expect(drone.raise).toBeGreaterThan(1);
});
