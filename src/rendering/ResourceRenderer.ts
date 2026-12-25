import * as THREE from 'three/webgpu';
import { RENDER_ORDER } from '@/data/rendering.config';
import type { Resource } from '@/engine/components/Resource';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { MODELS } from '@/data/models';
import type { Particles } from './effects/Particles';
import type { EntityOverlays } from './EntityOverlays';
import { FrustumCuller } from './FrustumCuller';
import { LodSelector } from './models/LodSelector';
import { ModelBatches } from './models/ModelBatch';
import { getModelLevel } from './models/ModelLibrary';
import { getRingColor } from './overlayColors';
import type { SceneLights } from './SceneLights';
import type { Terrain } from './Terrain';
import { TextLabel } from './TextLabel';

/** Mineral patches closer together than this belong to the same line. */
const LINE_DISTANCE = 12;
const LABEL_WIDTH = 2;
const OPTIMAL_WORKERS_PER_PATCH = 2;
const OPTIMAL_WORKERS_PER_GEYSER = 3;
const PATCH_LABEL_HEIGHT = 2.8;
const GEYSER_LABEL_HEIGHT = 3.8;
const RING_RADIUS = 1.35;
const STEAM_PER_SECOND = 5;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(1, 1, 1);
const STEAM_COLOR = new THREE.Color(0x8cff70);
const _direction = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _scale = new THREE.Vector3();

interface MineralLine {
  patches: number[];
  x: number;
  y: number;
  label: TextLabel;
}

interface Deposit {
  id: number;
  resource: Resource;
  x: number;
  y: number;
  isSelected: boolean;
}

/** Draws minerals and geysers, and how many workers are busy at them. */
export class ResourceRenderer {
  private readonly batches: ModelBatches;
  private readonly culler = new FrustumCuller();
  private readonly lods = new LodSelector();
  private readonly geyserLabels = new Map<number, TextLabel>();
  private readonly litDeposits = new Set<number>();
  private lines: MineralLine[] = [];
  private patchCount = 0;

  constructor(
    scene: THREE.Scene,
    private readonly effectsScene: THREE.Scene,
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly overlays: EntityOverlays,
    private readonly particles: Particles,
    private readonly lights: SceneLights
  ) {
    this.batches = new ModelBatches(scene, RENDER_ORDER.UNIT);
  }

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    const deposits = this.getDeposits();
    this.culler.update(camera);
    this.batches.begin();
    for (const deposit of deposits) this.draw(deposit, deltaSeconds, camera);
    this.batches.end();
    // Numbers are for those who look down on their base
    const looksDown = camera.getWorldDirection(_direction).y < -0.5;
    this.updateLabels(deposits, looksDown);
  }

  private getDeposits(): Deposit[] {
    const deposits: Deposit[] = [];
    for (const entity of this.world.getEntitiesWith('Transform', 'Resource')) {
      const transform = entity.get<Transform>('Transform');
      const resource = entity.get<Resource>('Resource');
      if (!transform || !resource || resource.isDepleted()) continue;
      const { x, y } = transform;
      const isSelected = entity.get<Selectable>('Selectable')?.isSelected ?? false;
      deposits.push({ id: entity.id, resource, x, y, isSelected });
    }
    return deposits;
  }

  private draw(deposit: Deposit, deltaSeconds: number, camera: THREE.Camera): void {
    const { id, resource, x, y, isSelected } = deposit;
    const { resourceType } = resource;
    const height = this.terrain.getHeightAt(x, y);
    this.addLamp(id, resourceType, x, height, y);
    // An extractor covers its geyser completely
    const isCovered = resourceType === 'plasma' && resource.hasExtractor();
    if (isCovered || !this.culler.isVisible(resourceType, x, height, y)) return;

    const isPatch = resourceType === 'minerals';
    const size = isPatch ? 0.55 + resource.getPercentRemaining() * 0.45 : 1;
    // Varied, but the same every time
    const variation = Math.abs(Math.sin(id * 12.9898) * 43758.5453) % 1;
    _position.set(x, height, y);
    _rotation.setFromAxisAngle(Y_AXIS, variation * Math.PI * 2);
    _matrix.compose(_position, _rotation, _scale.setScalar(size * (0.9 + variation * 0.2)));
    const level = this.lods.select(camera, id, resourceType, x, height, y);
    const model = getModelLevel(resourceType, level);
    this.batches.add(`${resourceType}/${level}`, model, _matrix, { color: WHITE, teamAmount: 0 });

    if (isSelected) this.overlays.addRing(x, height + 0.1, y, RING_RADIUS, getRingColor(null));
    if (!isPatch && Math.random() < STEAM_PER_SECOND * deltaSeconds) {
      _position.y += 1;
      this.particles.emit('steam', _position, 1, {
        direction: Y_AXIS,
        spread: 0.25,
        color: STEAM_COLOR,
      });
    }
  }

  private addLamp(id: number, type: string, x: number, height: number, z: number): void {
    const lamp = MODELS[type]?.lamp;
    if (!lamp || this.litDeposits.has(id)) return;
    this.litDeposits.add(id);
    this.lights.addLamp({
      position: new THREE.Vector3(x, height + 1.4, z),
      color: new THREE.Color(lamp.color),
      intensity: lamp.intensity,
      distance: lamp.distance,
    });
  }

  private updateLabels(deposits: readonly Deposit[], looksDown: boolean): void {
    const workers = new Map<number, number>();
    for (const entity of this.world.getEntitiesWith('Unit')) {
      const unit = entity.get<Unit>('Unit');
      if (unit?.state !== 'gathering' || unit.gatherTargetId === null) continue;
      workers.set(unit.gatherTargetId, (workers.get(unit.gatherTargetId) ?? 0) + 1);
    }

    const patches = deposits.filter(({ resource }) => resource.resourceType === 'minerals');
    if (patches.length !== this.patchCount) {
      this.patchCount = patches.length;
      this.rebuildLines(patches);
    }
    for (const { patches: ids, label } of this.lines) {
      const count = ids.reduce((total, id) => total + (workers.get(id) ?? 0), 0);
      showWorkers(label, count, ids.length * OPTIMAL_WORKERS_PER_PATCH);
      label.setVisible(count > 0 && looksDown);
    }

    const covered = new Set<number>();
    for (const { id, resource, x, y } of deposits) {
      if (resource.resourceType !== 'plasma' || !resource.hasExtractor()) continue;
      covered.add(id);
      let label = this.geyserLabels.get(id);
      if (!label) {
        label = new TextLabel(this.effectsScene, LABEL_WIDTH);
        label.moveTo(x, this.terrain.getHeightAt(x, y) + GEYSER_LABEL_HEIGHT, y);
        this.geyserLabels.set(id, label);
      }
      showWorkers(label, workers.get(id) ?? 0, OPTIMAL_WORKERS_PER_GEYSER);
      // Signs for those who look down on a base, not for those who stand in it
      label.setVisible(looksDown);
    }
    for (const [id, label] of this.geyserLabels) {
      if (covered.has(id)) continue;
      label.dispose();
      this.geyserLabels.delete(id);
    }
  }

  /** Groups patches that lie next to each other, so that each base gets one number. */
  private rebuildLines(patches: readonly Deposit[]): void {
    for (const { label } of this.lines) label.dispose();
    const remaining = new Set(patches);
    this.lines = [];
    for (const first of remaining) {
      const line = [first];
      remaining.delete(first);
      // Grows while patches are added to the line
      for (const patch of line) {
        for (const other of remaining) {
          if (Math.hypot(other.x - patch.x, other.y - patch.y) > LINE_DISTANCE) continue;
          line.push(other);
          remaining.delete(other);
        }
      }
      const x = line.reduce((total, patch) => total + patch.x, 0) / line.length;
      const y = line.reduce((total, patch) => total + patch.y, 0) / line.length;
      const label = new TextLabel(this.effectsScene, LABEL_WIDTH);
      label.moveTo(x, this.terrain.getHeightAt(x, y) + PATCH_LABEL_HEIGHT, y);
      this.lines.push({ patches: line.map(({ id }) => id), x, y, label });
    }
  }

  public dispose(): void {
    this.batches.dispose();
    for (const { label } of this.lines) label.dispose();
    for (const label of this.geyserLabels.values()) label.dispose();
  }
}

/** "12/16": how many workers there are, and how many can work without waiting. */
function showWorkers(label: TextLabel, workers: number, optimal: number): void {
  const color = workers === 0 ? '#9aa4b2' : workers >= optimal ? '#4ade80' : '#facc15';
  label.setText(`${workers}/${optimal}`, color);
}
