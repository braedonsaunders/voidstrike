/**
 * EditorObjects - Bases, watch towers and decorations in the editor's 3D view.
 *
 * Everything that has a model is drawn instanced and rebuilt whenever something
 * changes, which is cheap enough even for maps with thousands of decorations.
 */

import * as THREE from 'three';
import type { EditorConfig, EditorObject } from '../config/EditorConfig';
import { getObjectType, getResources, isBase } from '../objects';
import { getModelParts, loadEditorModels, type ModelPart } from './EditorModels';

interface Placement {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface MarkerOptions {
  selectedIds: readonly string[];
  hoveredId: string | null;
  showLabels: boolean;
}

/** What the game shows for watch towers. */
const TOWER_MODEL = 'decoration_alien_tower';
const MARKER_HEIGHT = 0.25;
const SELECTION_COLOR = 0x00ffff;
const BASE_PICK_RADIUS = 5;
const PICK_RADIUS = 1.5;

export class EditorObjects {
  public readonly group = new THREE.Group();

  private readonly models = new THREE.Group();
  private readonly markers = new THREE.Group();
  private readonly labels = new THREE.Group();
  private readonly ringGeometry = new THREE.RingGeometry(0.96, 1, 48).rotateX(-Math.PI / 2);
  private readonly discGeometry = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private readonly fallbackGeometry = new THREE.ConeGeometry(0.8, 2.5, 8).translate(0, 1.25, 0);
  private readonly labelTextures = new Map<string, THREE.CanvasTexture>();
  /** The objects being shown, without hidden categories. */
  private objects: readonly EditorObject[] = [];
  private isDisposed = false;

  constructor(
    private readonly config: EditorConfig,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.group.add(this.models, this.markers, this.labels);
    void loadEditorModels().then(() => {
      if (!this.isDisposed) this.rebuildModels();
    });
  }

  /** Show objects standing on the ground. Needed again whenever the ground changes. */
  public showModels(
    objects: readonly EditorObject[],
    categoryVisibility: Readonly<Record<string, boolean>>
  ): void {
    this.objects = objects.filter((object) => {
      const category = getObjectType(this.config, object)?.category;
      return category !== undefined && categoryVisibility[category] !== false;
    });
    this.rebuildModels();
  }

  /** The object closest to a ray, or null. */
  public pick({ origin, direction }: THREE.Ray): string | null {
    let closest: string | null = null;
    let closestDistance = Infinity;
    const toObject = new THREE.Vector3();
    for (const object of this.objects) {
      const height = this.getHeightAt(object.x, object.y) + 1;
      toObject.set(object.x, height, object.y).sub(origin);
      const along = toObject.dot(direction);
      const distance = Math.sqrt(Math.max(0, toObject.lengthSq() - along * along));
      const radius = isBase(object)
        ? BASE_PICK_RADIUS
        : PICK_RADIUS * Math.max(1, Number(object.properties?.scale ?? 1));
      // Small objects win from the base they stand next to
      const score = distance / radius;
      if (along > 0 && score < 1 && score < closestDistance) {
        closest = object.id;
        closestDistance = score;
      }
    }
    return closest;
  }

  public dispose(): void {
    this.isDisposed = true;
    this.clear(this.models);
    this.clear(this.markers);
    this.labels.clear();
    for (const texture of this.labelTextures.values()) texture.dispose();
    this.ringGeometry.dispose();
    this.discGeometry.dispose();
    this.fallbackGeometry.dispose();
  }

  // ==================== MODELS ====================

  private rebuildModels(): void {
    this.clear(this.models);
    const placements = new Map<string, Placement[]>();
    const place = (type: string, placement: Placement): void => {
      const list = placements.get(type);
      if (list) list.push(placement);
      else placements.set(type, [placement]);
    };

    for (const object of this.objects) {
      if (isBase(object)) {
        const { minerals, plasma } = getResources(object);
        for (const { x, y } of minerals) {
          place('resource_minerals', { x, y, scale: 1, rotation: x * 7 });
        }
        for (const { x, y } of plasma) place('resource_plasma', { x, y, scale: 1, rotation: 0 });
      } else {
        place(object.type === 'watch_tower' ? TOWER_MODEL : object.type, {
          x: object.x,
          y: object.y,
          scale: Number(object.properties?.scale ?? 1),
          rotation: Number(object.properties?.rotation ?? 0),
        });
      }
    }

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    for (const [type, list] of placements) {
      const parts = getModelParts(type) ?? [this.createFallback(type)];
      for (const part of parts) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        list.forEach((item, index) => {
          position.set(item.x, this.getHeightAt(item.x, item.y), item.y);
          rotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, item.rotation);
          scale.setScalar(item.scale);
          matrix.compose(position, rotation, scale).multiply(part.matrix);
          mesh.setMatrixAt(index, matrix);
        });
        mesh.frustumCulled = false;
        this.models.add(mesh);
      }
    }
  }

  private createFallback(type: string): ModelPart {
    const material = new THREE.MeshLambertMaterial({
      color: getObjectType(this.config, { type })?.color ?? '#5b8bd0',
    });
    material.userData.isTemporary = true;
    return {
      geometry: this.fallbackGeometry,
      material,
      matrix: new THREE.Matrix4(),
    };
  }

  // ==================== MARKERS ====================

  /** Rings and labels, which depend on the selection and the cursor. */
  public showMarkers({ selectedIds, hoveredId, showLabels }: MarkerOptions): void {
    this.clear(this.markers);
    this.labels.clear();
    for (const object of this.objects) {
      const type = getObjectType(this.config, object)!;
      const isSelected = selectedIds.includes(object.id);
      const isActive = isSelected || object.id === hoveredId;
      const isDecoration = type.category === 'decorations';

      if (isBase(object)) {
        this.addMarker(this.discGeometry, object, 3, type.color, 0.45);
        this.addMarker(this.ringGeometry, object, type.defaultRadius ?? 12, type.color, 0.7);
      } else if (isActive && object.type === 'watch_tower') {
        const radius = Number(object.properties?.visionRadius ?? 22);
        this.addMarker(this.ringGeometry, object, radius, type.color, 0.7);
      }
      if (isActive) {
        const radius = isBase(object) ? 4 : (type.defaultRadius ?? 2) + 0.5;
        this.addMarker(this.ringGeometry, object, radius, SELECTION_COLOR, isSelected ? 1 : 0.5);
      }
      if (isActive || (showLabels && !isDecoration)) this.addLabel(object, type.name, type.icon);
    }
  }

  private addMarker(
    geometry: THREE.BufferGeometry,
    { x, y }: EditorObject,
    radius: number,
    color: THREE.ColorRepresentation,
    opacity: number
  ): void {
    const material = new THREE.MeshBasicMaterial({
      color,
      opacity,
      transparent: true,
      // Slopes would otherwise swallow parts of the ring
      depthTest: false,
      side: THREE.DoubleSide,
    });
    material.userData.isTemporary = true;
    const marker = new THREE.Mesh(geometry, material);
    marker.position.set(x, this.getHeightAt(x, y) + MARKER_HEIGHT, y);
    marker.scale.setScalar(radius);
    marker.renderOrder = 1;
    this.markers.add(marker);
  }

  private addLabel(object: EditorObject, name: string, icon: string): void {
    const slot = object.properties?.playerSlot;
    const text = `${icon} ${name}${slot ? ` ${slot}` : ''}`;
    let texture = this.labelTextures.get(text);
    if (!texture) {
      texture = createLabelTexture(text);
      this.labelTextures.set(text, texture);
    }
    const material = new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      sizeAttenuation: false,
    });
    const label = new THREE.Sprite(material);
    const { width, height } = texture.image as HTMLCanvasElement;
    const size = 0.035;
    label.scale.set((size * width) / height, size, 1);
    label.center.set(0.5, -0.6);
    label.position.set(object.x, this.getHeightAt(object.x, object.y) + 2, object.y);
    label.renderOrder = 2;
    this.labels.add(label);
  }

  private clear(group: THREE.Group): void {
    for (const child of group.children) {
      const { material } = child as THREE.Mesh;
      if (!Array.isArray(material) && material?.userData.isTemporary) material.dispose();
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
    group.clear();
  }
}

function createLabelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const font = '600 26px system-ui, sans-serif';
  context.font = font;
  canvas.width = Math.ceil(context.measureText(text).width) + 28;
  canvas.height = 44;

  context.font = font;
  context.fillStyle = 'rgba(8, 4, 20, 0.82)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 10);
  context.fill();
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, 14, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
