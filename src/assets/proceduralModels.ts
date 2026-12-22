/**
 * Models that are built in code because no artwork exists for them.
 *
 * Each solid part is one mesh with colors per vertex, so that it can be
 * instanced. Models stand on y = 0 and face +X.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const STEEL = 0x8a93a3;
const DARK_STEEL = 0x4b5262;
const PLATE = 0xb4bcc9;
const RUBBER = 0x23262e;
const HAZARD = 0xd9a13b;
const LIGHT = 0x9fe8ff;

type Point = [x: number, y: number, z: number];

/** The part of a gate that sinks into the ground when it opens. */
export const GATE_BARRIER = 'gate-barrier';

function paint(geometry: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const { count } = geometry.attributes.position;
  const { r, g, b } = new THREE.Color(color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([r, g, b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function box(size: Point, at: Point, color: number): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(...size).translate(...at), color);
}

function cylinder(radius: number, height: number, at: Point, color: number, topRadius = radius) {
  return paint(new THREE.CylinderGeometry(topRadius, radius, height, 14).translate(...at), color);
}

/** A barrel lying along X, starting at a point. */
function barrel(radius: number, length: number, at: Point, color: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, length, 10);
  geometry.rotateZ(-Math.PI / 2).translate(at[0] + length / 2, at[1], at[2]);
  return paint(geometry, color);
}

function solid(parts: THREE.BufferGeometry[]): THREE.Mesh {
  const geometry = mergeGeometries(parts)!;
  geometry.userData.isPainted = true;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.55 })
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function glow(geometry: THREE.BufferGeometry, color: number, opacity: number): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.2,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  return new THREE.Mesh(geometry, material);
}

/** Looks the same from every side, so that segments join up in any direction. */
function wallSegment(): THREE.Mesh {
  return solid([
    box([1, 0.3, 1], [0, 0.15, 0], DARK_STEEL),
    box([0.94, 1.1, 0.94], [0, 0.85, 0], STEEL),
    box([1, 0.06, 1], [0, 0.75, 0], LIGHT),
    box([1.02, 0.16, 1.02], [0, 1.46, 0], PLATE),
    box([0.5, 0.18, 0.5], [0, 1.62, 0], DARK_STEEL),
  ]);
}

function wallGate(): THREE.Mesh[] {
  const corners = [-0.42, 0.42].flatMap((x) => [-0.42, 0.42].map((z) => [x, z]));
  const frame = solid([
    box([1.02, 0.12, 1.02], [0, 0.06, 0], DARK_STEEL),
    ...corners.flatMap(([x, z]) => [
      box([0.2, 1.7, 0.2], [x, 0.85, z], STEEL),
      box([0.24, 0.14, 0.24], [x, 1.76, z], HAZARD),
    ]),
  ]);
  const barrier = glow(new THREE.BoxGeometry(0.8, 1.4, 0.8).translate(0, 0.75, 0), LIGHT, 0.45);
  barrier.name = GATE_BARRIER;
  return [frame, barrier];
}

function offshorePlatform(isArmed: boolean): THREE.Mesh {
  const legs = [-1.1, 1.1].flatMap((x) => [-1.1, 1.1].map((z): Point => [x, 0.4, z]));
  const parts = [
    ...legs.map((at) => cylinder(0.22, 1.6, at, DARK_STEEL)),
    box([3, 0.25, 3], [0, 1.2, 0], STEEL),
    box([3.1, 0.1, 3.1], [0, 1.08, 0], HAZARD),
    box([1.2, 0.8, 1], [-0.75, 1.7, -0.8], PLATE),
    box([1.24, 0.12, 0.6], [-0.75, 1.85, -0.7], LIGHT),
  ];
  if (isArmed) {
    parts.push(
      cylinder(0.65, 0.35, [0.5, 1.5, 0.5], DARK_STEEL, 0.55),
      box([0.9, 0.45, 0.7], [0.5, 1.88, 0.5], PLATE),
      barrel(0.09, 1.2, [0.85, 1.92, 0.33], RUBBER),
      barrel(0.09, 1.2, [0.85, 1.92, 0.67], RUBBER)
    );
  } else {
    parts.push(
      cylinder(0.55, 0.12, [0.7, 1.38, 0.6], RUBBER),
      cylinder(0.4, 0.14, [0.7, 1.38, 0.6], HAZARD),
      box([0.16, 1.6, 0.16], [-0.9, 2.1, 0.9], HAZARD),
      box([1.5, 0.12, 0.12], [-0.4, 2.85, 0.9], HAZARD)
    );
  }
  return solid(parts);
}

/** An amphibious assault craft riding on an air cushion. */
function kraken(): THREE.Mesh {
  return solid([
    box([3.4, 0.4, 2], [0, 0.2, 0], RUBBER),
    box([3.2, 0.35, 1.8], [0, 0.55, 0], STEEL),
    box([0.25, 0.75, 1.5], [1.6, 0.75, 0], PLATE),
    box([2.4, 0.5, 0.25], [0.2, 0.95, 0.78], PLATE),
    box([2.4, 0.5, 0.25], [0.2, 0.95, -0.78], PLATE),
    box([0.8, 0.8, 1.2], [-0.8, 1.1, 0], DARK_STEEL),
    box([0.1, 0.22, 1], [-0.38, 1.28, 0], LIGHT),
    cylinder(0.32, 0.25, [0.1, 1.05, 0], DARK_STEEL),
    barrel(0.09, 1.3, [0.3, 1.12, 0], RUBBER),
    barrel(0.42, 0.25, [-1.75, 1.15, 0.5], DARK_STEEL),
    barrel(0.42, 0.25, [-1.75, 1.15, -0.5], DARK_STEEL),
  ]);
}

/** Extra equipment on an upgraded wall. */
export function createWallUpgradeModel(upgrade: string): THREE.Object3D {
  const group = new THREE.Group();
  switch (upgrade) {
    case 'reinforced':
      group.add(
        solid([
          box([1.08, 0.5, 1.08], [0, 0.45, 0], PLATE),
          box([1.08, 0.2, 1.08], [0, 1.2, 0], PLATE),
        ])
      );
      break;
    case 'shielded':
      group.add(glow(new THREE.BoxGeometry(1.12, 1.9, 1.12).translate(0, 0.95, 0), LIGHT, 0.22));
      break;
    case 'weapon':
      group.add(
        solid([
          cylinder(0.3, 0.2, [0, 1.75, 0], DARK_STEEL),
          box([0.5, 0.28, 0.42], [0, 1.98, 0], PLATE),
          barrel(0.06, 0.6, [0.2, 2, 0.1], RUBBER),
          barrel(0.06, 0.6, [0.2, 2, -0.1], RUBBER),
        ])
      );
      break;
    case 'repair_drone':
      group.add(
        solid([cylinder(0.05, 0.6, [0, 1.95, 0], DARK_STEEL)]),
        glow(new THREE.SphereGeometry(0.16, 12, 8).translate(0, 2.35, 0), 0x7dffa0, 0.9)
      );
      break;
  }
  return group;
}

export function createProceduralModel(id: string): THREE.Group | null {
  const parts = ((): THREE.Mesh[] | null => {
    switch (id) {
      case 'wall_segment':
        return [wallSegment()];
      case 'wall_gate':
        return wallGate();
      case 'offshore_platform':
        return [offshorePlatform(false)];
      case 'offshore_platform_armed':
        return [offshorePlatform(true)];
      case 'kraken':
        return [kraken()];
      default:
        return null;
    }
  })();
  return parts && new THREE.Group().add(...parts);
}
