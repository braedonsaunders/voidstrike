import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import {
  getAltitude,
  getModelRadius,
  getModelSize,
  getTurretMuzzle,
  MODELS,
  RUN_FROM,
} from '@/data/models';
import { getCollisionRadius, getCombatRadius } from '@/data/unitDimensions';
import clipSpeeds from '@/data/clipSpeeds.json';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

/** What a model file reaches from and to, in meters. All its nodes are at the top level. */
function readBounds(path: string): { min: number[]; max: number[] } {
  const file = readFileSync(path);
  const { nodes, meshes, accessors } = JSON.parse(
    file.toString('utf8', 20, 20 + file.readUInt32LE(12))
  );
  const [min, max] = [Array(3).fill(Infinity), Array(3).fill(-Infinity)];
  for (const { mesh, scale = [1, 1, 1], translation = [0, 0, 0] } of nodes) {
    if (mesh === undefined) continue;
    const box = accessors[meshes[mesh].primitives[0].attributes.POSITION];
    // Compressed files may hold shares of the largest 16-bit number instead of meters
    const unit = box.normalized ? 1 / 32767 : 1;
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], box.min[i] * unit * scale[i] + translation[i]);
      max[i] = Math.max(max[i], box.max[i] * unit * scale[i] + translation[i]);
    }
  }
  return { min, max };
}

const DOMINION_VEHICLES = Object.values(UNIT_DEFINITIONS)
  .filter(({ id, faction, isBiological }) => {
    return faction === 'dominion' && !isBiological && !(id in clipSpeeds);
  })
  .map(({ id }) => id);
const SYNTHESIS_MACHINES = [
  ...['sentinel', 'monolith', 'seraph', 'empyrean'],
  ...['skimmer', 'prism', 'citadel'],
];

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

  it.each([...DOMINION_VEHICLES, 'devastator_siege', ...SYNTHESIS_MACHINES])(
    '%s is the same on both sides',
    (id) => {
      const { min, max } = readBounds(`public/models/units/${id}.glb`);
      expect(max[2]).toBeCloseTo(-min[2], 2);
      // Trails and seats are shares of the length, from the middle
      expect(max[0]).toBeCloseTo(-min[0], 1);
      expect(max[2] - min[2]).toBeCloseTo(getModelSize(id).width, 1);
      expect(max[0] - min[0]).toBeCloseTo(getModelSize(id).length, 1);
      expect(MODELS[id].machine?.turret?.pivot[1] ?? 0).toBe(0);
    }
  );

  it('lets shots leave a turret at the end of its barrel, wherever the hull points', () => {
    const [pivot] = MODELS.devastator.machine!.turret!.pivot;
    const { reach, up } = MODELS.devastator.machine!.turret!.muzzle!;
    const ahead = getTurretMuzzle('devastator', 0, 0)!;
    expect(ahead).toEqual({ x: pivot + reach, y: up, z: expect.closeTo(0) });
    // Right at the front end of the model
    expect(ahead.x).toBeCloseTo(getModelSize('devastator').length / 2, 1);
    // Rotations go against the y axis of the map
    const aside = getTurretMuzzle('devastator', 0, Math.PI / 2)!;
    expect(aside.x).toBeCloseTo(pivot);
    expect(aside.z).toBeCloseTo(-reach);
    const behind = getTurretMuzzle('devastator', Math.PI, 0)!;
    expect(behind.x).toBeCloseTo(reach - pivot);
    expect(getTurretMuzzle('trooper', 0, 0)).toBeNull();
  });

  it('never makes targets harder to hit than a soldier', () => {
    expect(getCombatRadius(0.3)).toBe(getCombatRadius(0.5));
    expect(getCombatRadius(5)).toBe(5);
  });
});
