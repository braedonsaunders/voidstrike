import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getAltitude, getModelRadius, getModelSize, MODELS, RUN_FROM } from '@/data/models';
import { getCollisionRadius, getCombatRadius } from '@/data/unitDimensions';
import clipSpeeds from '@/data/clipSpeeds.json';
import modelVersions from '@/data/modelVersions.json';
import { usual } from '@/data/looks';
import { getMuzzle, MUZZLES } from '@/data/muzzles';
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

/** Corners of the triangles in each level of detail, in meters. */
async function readTriangles(path: string): Promise<number[][][]> {
  await MeshoptDecoder.ready;
  const file = readFileSync(path);
  const jsonLength = file.readUInt32LE(12);
  const { nodes, meshes, accessors, bufferViews } = JSON.parse(
    file.toString('utf8', 20, 20 + jsonLength)
  );
  const read = (index: number, size: number): number[][] => {
    const { bufferView, byteOffset = 0, componentType, normalized, count } = accessors[index];
    const { EXT_meshopt_compression: packed } = bufferViews[bufferView].extensions;
    const data = new Uint8Array(packed.count * packed.byteStride);
    const from = 28 + jsonLength + (packed.byteOffset ?? 0);
    const source = file.subarray(from, from + packed.byteLength);
    const { count: items, byteStride, mode, filter } = packed;
    MeshoptDecoder.decodeGltfBuffer(data, items, byteStride, source, mode, filter);
    const view = new DataView(data.buffer);
    const get = {
      5122: (at: number) => view.getInt16(at, true),
      5123: (at: number) => view.getUint16(at, true),
      5125: (at: number) => view.getUint32(at, true),
      5126: (at: number) => view.getFloat32(at, true),
    }[componentType as 5122 | 5123 | 5125 | 5126];
    const bytes = componentType === 5122 || componentType === 5123 ? 2 : 4;
    return Array.from({ length: count }, (_, i) =>
      Array.from({ length: size }, (_unused, c) => {
        const value = get(byteOffset + i * byteStride + c * bytes);
        return normalized ? value / 32767 : value;
      })
    );
  };
  return nodes
    .filter(({ mesh }: { mesh?: number }) => mesh !== undefined)
    .map((node: { mesh: number; scale?: number[]; translation?: number[] }) => {
      const { mesh, scale = [1, 1, 1], translation = [0, 0, 0] } = node;
      const { attributes, indices } = meshes[mesh].primitives[0];
      const corners = read(attributes.POSITION, 3).map((corner) =>
        corner.map((value, c) => value * scale[c] + translation[c])
      );
      return read(indices, 1).map(([i]) => corners[i]);
    });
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
        expect(part.above, id).toBeGreaterThan(-0.1);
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

  it.each(Object.entries(MODELS).filter(([, { machine }]) => machine))(
    '%s has no surfaces between what turns and what stands still',
    async (id, { kind, machine }) => {
      const { turret, spin, wheels } = machine!;
      const { height } = getModelSize(id);
      const getPart = ([x, y, z]: number[]): string => {
        if (turret && y >= turret.above * height) return 'turret';
        const away = spin ? Math.hypot(x - spin.pivot[0], z - spin.pivot[1]) : 0;
        if (spin && y >= spin.above * height && away <= spin.reach) return 'dish';
        const axle = wheels?.axles.find((at) => {
          return Math.hypot(x - at, y - wheels.height) <= wheels.radius;
        });
        return axle !== undefined && Math.abs(z) >= wheels!.inner ? `wheel at ${axle}` : 'body';
      };
      // They would be stretched as soon as it moves
      for (const corners of await readTriangles(`public/models/${kind}/${id}.glb`)) {
        const parts = corners.map(getPart);
        const torn = parts.filter((part, i) => part !== parts[i - (i % 3)]);
        expect(torn).toEqual([]);
      }
    }
  );

  it('has the version of every file, so that nobody gets an old one from the cache', () => {
    for (const [id, { kind }] of Object.entries(MODELS)) {
      const hash = createHash('sha256').update(readFileSync(`public/models/${kind}/${id}.glb`));
      const version = hash.digest('hex').slice(0, 8);
      expect(modelVersions, `${id}: npm run model-versions`).toHaveProperty(id, version);
    }
  });

  it('makes what stands around a geyser as wide as the geyser', () => {
    const geyser = getModelSize('plasma');
    for (const { id } of Object.values(BUILDING_DEFINITIONS).filter(({ id }) => {
      return ['extractor', 'siphon', 'gullet'].includes(id);
    })) {
      const { length, width } = getModelSize(id);
      expect(Math.min(length, width), id).toBeGreaterThan(geyser.length * 0.95);
      expect(Math.max(length, width), id).toBeGreaterThan(geyser.width);
    }
  });

  it('knows where the weapon of everybody who shoots is, and that it is part of the model', () => {
    const armed = [
      ...Object.values(UNIT_DEFINITIONS).filter(({ projectileType: type = '', isWorker }) => {
        return !isWorker && type !== '' && type !== 'instant_melee';
      }),
      ...Object.values(BUILDING_DEFINITIONS).filter(({ attackDamage }) => attackDamage),
    ].map(({ id }) => id);
    expect(armed.length).toBeGreaterThan(30);
    for (const id of armed) expect(MUZZLES, id).toHaveProperty(id);
    for (const [id, { ahead, up, aside = 0 }] of Object.entries(MUZZLES)) {
      const { length, width, height } = getModelSize(id);
      const [pivot] = MODELS[id].machine?.turret?.pivot ?? [0];
      // Soldiers hold their weapons further out while they aim
      const slack = id in clipSpeeds ? 0.9 : 0.1;
      expect(Math.abs(pivot + ahead), id).toBeLessThan(Math.max(length, width) / 2 + slack);
      expect(Math.abs(aside), id).toBeLessThan(Math.max(length, width) / 2 + slack);
      expect(up, id).toBeGreaterThan(0);
      expect(up, id).toBeLessThan(height + 0.1);
    }
  });

  it('lets shots leave at the end of the barrel, wherever the turret and the hull point', () => {
    const tank = usual('devastator');
    const [pivot] = MODELS.devastator.machine!.turret!.pivot;
    const { ahead, up } = MUZZLES.devastator;
    const front = getMuzzle(tank, 0, 0)!;
    expect(front).toEqual({ x: pivot + ahead, y: up, z: expect.closeTo(0) });
    // Right at the front end of the model
    expect(front.x).toBeCloseTo(getModelSize('devastator').length / 2, 1);
    // Rotations go against the y axis of the map
    const left = getMuzzle(tank, 0, Math.PI / 2)!;
    expect(left.x).toBeCloseTo(pivot);
    expect(left.z).toBeCloseTo(-ahead);
    expect(getMuzzle(tank, Math.PI, 0)!.x).toBeCloseTo(ahead - pivot);
    expect(getMuzzle(usual('ripper'), 0, 0)).toBeNull();
  });

  it('lets a pair of weapons take turns, and keeps those without a turret on the hull', () => {
    const { ahead, aside } = MUZZLES.sentinel;
    const right = getMuzzle(usual('sentinel'), 0, 1, 1)!;
    const other = getMuzzle(usual('sentinel'), 0, 1, -1)!;
    expect([right.x, right.z]).toEqual([expect.closeTo(ahead), expect.closeTo(aside!)]);
    expect([other.x, other.z]).toEqual([expect.closeTo(ahead), expect.closeTo(-aside!)]);
  });

  it('never makes targets harder to hit than a soldier', () => {
    expect(getCombatRadius(0.3)).toBe(getCombatRadius(0.5));
    expect(getCombatRadius(5)).toBe(5);
  });
});
