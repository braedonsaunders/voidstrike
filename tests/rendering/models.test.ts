import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getAltitude, getModelRadius, getModelSize, MODELS } from '@/data/models';
import { getCollisionRadius, getCombatRadius } from '@/data/unitDimensions';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

describe('models', () => {
  it('has one for every unit and building', () => {
    for (const id of [...Object.keys(UNIT_DEFINITIONS), ...Object.keys(BUILDING_DEFINITIONS)]) {
      expect(MODELS, id).toHaveProperty(id);
    }
  });

  it.each(Object.entries(MODELS))('%s has its files', (id, { kind }) => {
    expect(existsSync(`public/models/${kind}/${id}.glb`), 'model').toBe(true);
    expect(existsSync(`public/icons/${id}.webp`), 'icon').toBe(true);
    expect(getModelSize(id).height).toBeGreaterThan(0);
    expect(getModelRadius(id)).toBeGreaterThan(0);
  });

  it('lifts aircraft off the ground, and nothing else', () => {
    for (const [id, { isFlying }] of Object.entries(UNIT_DEFINITIONS)) {
      expect(MODELS[id].altitude !== undefined, id).toBe(Boolean(isFlying));
      if (isFlying) expect(getAltitude(id), id).toBeGreaterThan(0);
    }
  });

  it('gives every unit a body to bump into', () => {
    for (const id of Object.keys(UNIT_DEFINITIONS)) {
      expect(getCollisionRadius(id), id).toBeGreaterThan(0);
    }
  });

  it('never makes targets harder to hit than a soldier', () => {
    expect(getCombatRadius(0.3)).toBe(getCombatRadius(0.5));
    expect(getCombatRadius(5)).toBe(5);
  });
});
