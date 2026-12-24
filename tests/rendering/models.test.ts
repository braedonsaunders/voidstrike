import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getAltitude, getModelRadius, getModelSize, MODELS, RUN_FROM } from '@/data/models';
import { getCollisionRadius, getCombatRadius } from '@/data/unitDimensions';
import clipSpeeds from '@/data/clipSpeeds.json';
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

  it('knows how fast every soldier walks, and never slows a clip down to slow motion', () => {
    for (const [id, speeds] of Object.entries(clipSpeeds)) {
      // Those with another shape walk like the unit they belong to
      const { speed } = UNIT_DEFINITIONS[id] ?? UNIT_DEFINITIONS[id.replace(/_.*/, '')];
      // Below 0 it would walk backwards
      expect(speeds.walk, id).toBeGreaterThan(0.5);
      expect(speeds.run, id).toBeGreaterThan(speeds.walk);
      const isRunning = speed > speeds.walk * RUN_FROM;
      const pace = speed / (isRunning ? speeds.run : speeds.walk);
      expect(pace, id).toBeGreaterThan(0.6);
      expect(pace, id).toBeLessThan(2.2);
    }
  });

  it('only gives turrets and wheels to things without a skeleton', () => {
    for (const [id, { machine, gait }] of Object.entries(MODELS)) {
      if (!machine) continue;
      expect(gait, id).toBeUndefined();
      expect(clipSpeeds, id).not.toHaveProperty(id);
      for (const part of [machine.turret, machine.spin]) {
        if (!part) continue;
        expect(part.above, id).toBeGreaterThan(0);
        expect(part.above, id).toBeLessThan(1);
      }
    }
  });

  it('never makes targets harder to hit than a soldier', () => {
    expect(getCombatRadius(0.3)).toBe(getCombatRadius(0.5));
    expect(getCombatRadius(5)).toBe(5);
  });
});
