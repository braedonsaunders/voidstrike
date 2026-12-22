import * as THREE from 'three';
import type { EventBus } from '@/engine/core/EventBus';
import { RENDER_ORDER } from '@/data/rendering.config';
import type { AdvancedParticleSystem } from './AdvancedParticleSystem';

interface AbilityEvent {
  type: string;
  position: { x: number; y: number };
  radius?: number;
  duration?: number;
}

interface RingStyle {
  color: number;
  seconds: number;
  /** Rings grow from this share of their radius to all of it. */
  from: number;
  /** Used when the ability does not say how large its area is. */
  radius?: number;
}

interface Ring {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  age: number;
  style: RingStyle;
  radius: number;
}

/** Warnings close in on the target; the rest expand from where they happen. */
const RING_STYLES: Record<string, RingStyle> = {
  grenade_launch: { color: 0xff8833, seconds: 0.5, from: 1 },
  flak_barrage_launch: { color: 0xffcc44, seconds: 0.5, from: 1 },
  shore_bombardment_launch: { color: 0xff5533, seconds: 1.5, from: 1 },
  emp: { color: 0x66aaff, seconds: 0.8, from: 0.1 },
  scanner: { color: 0x55ffcc, seconds: 2.5, from: 0.2 },
  stim: { color: 0xff4455, seconds: 0.5, from: 0.3, radius: 1.2 },
  interference_matrix: { color: 0xcc66ff, seconds: 1, from: 1, radius: 2 },
  tactical_jump_start: { color: 0x8866ff, seconds: 0.7, from: 0.2, radius: 4 },
  tactical_jump_end: { color: 0x8866ff, seconds: 0.7, from: 0.2, radius: 4 },
  jet_pack_start: { color: 0xffaa55, seconds: 0.4, from: 0.3, radius: 1.5 },
  jet_pack_end: { color: 0xffaa55, seconds: 0.4, from: 0.3, radius: 1.5 },
  mule_drop: { color: 0x55aaff, seconds: 0.8, from: 0.2, radius: 2.5 },
  supply_drop: { color: 0xffdd66, seconds: 0.8, from: 0.2, radius: 2.5 },
  depth_charge: { color: 0x44ccff, seconds: 0.8, from: 0.2 },
  power_cannon: { color: 0xffaa22, seconds: 0.6, from: 0.2, radius: 3 },
};

/** Abilities that end in an explosion, and how big a one. */
const EXPLOSIONS: Record<string, number> = {
  grenade: 1.2,
  flak_barrage: 1.4,
  shore_bombardment: 2.2,
  depth_charge: 1.4,
  power_cannon: 2.2,
  tactical_jump_end: 0.8,
};

const NUKE_WARNING: RingStyle = { color: 0xff2222, seconds: 10, from: 1 };
const NUKE_BLAST: RingStyle = { color: 0xffbb66, seconds: 1.6, from: 0.05 };
const NUKE_RADIUS = 8;
const MAX_RINGS = 48;

/** Shows the areas and impacts of abilities on the ground. */
export class AbilityEffects {
  private readonly geometry = new THREE.RingGeometry(0.88, 1, 64).rotateX(-Math.PI / 2);
  private readonly rings: Ring[] = [];
  private readonly unsubscribe: Array<() => void>;

  constructor(
    private readonly scene: THREE.Scene,
    eventBus: EventBus,
    private readonly particles: AdvancedParticleSystem,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.unsubscribe = [
      eventBus.on<AbilityEvent>('ability:effect', (event) => this.show(event)),
      eventBus.on<AbilityEvent>('ability:nuke_incoming', ({ position }) =>
        this.addRing(position, NUKE_RADIUS, NUKE_WARNING)
      ),
      eventBus.on<AbilityEvent>('ability:nuke_impact', ({ position, radius = NUKE_RADIUS }) => {
        this.addRing(position, radius * 1.5, NUKE_BLAST);
        this.explode(position, 6);
        for (let i = 0; i < 8; i++) {
          const angle = (i / 8) * Math.PI * 2;
          this.explode(
            {
              x: position.x + Math.cos(angle) * radius * 0.6,
              y: position.y + Math.sin(angle) * radius * 0.6,
            },
            2.5
          );
        }
      }),
    ];
  }

  private show({ type, position, radius }: AbilityEvent): void {
    const style = RING_STYLES[type];
    if (style) this.addRing(position, radius ?? style.radius ?? 2, style);
    if (EXPLOSIONS[type]) this.explode(position, EXPLOSIONS[type]);
  }

  private explode({ x, y }: { x: number; y: number }, intensity: number): void {
    this.particles.emitExplosion(
      new THREE.Vector3(x, this.getHeightAt(x, y) + 0.5, y),
      intensity
    );
  }

  private addRing({ x, y }: { x: number; y: number }, radius: number, style: RingStyle): void {
    if (this.rings.length >= MAX_RINGS) this.removeRing(0);
    const material = new THREE.MeshBasicMaterial({
      color: style.color,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.position.set(x, this.getHeightAt(x, y) + 0.25, y);
    mesh.renderOrder = RENDER_ORDER.UNIT - 1;
    this.scene.add(mesh);
    this.rings.push({ mesh, age: 0, style, radius });
  }

  private removeRing(index: number): void {
    const [{ mesh }] = this.rings.splice(index, 1);
    this.scene.remove(mesh);
    mesh.material.dispose();
  }

  public update(deltaTime: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.age += deltaTime;
      const progress = ring.age / ring.style.seconds;
      if (progress >= 1) {
        this.removeRing(i);
        continue;
      }
      const { from } = ring.style;
      const eased = 1 - (1 - progress) * (1 - progress);
      ring.mesh.scale.setScalar(ring.radius * (from + (1 - from) * eased));
      // Warnings blink faster as impact approaches; expanding rings just fade
      ring.mesh.material.opacity =
        from === 1 ? 0.45 + 0.4 * Math.sin(ring.age * (6 + progress * 20)) : 1 - progress;
    }
  }

  public dispose(): void {
    for (const stop of this.unsubscribe) stop();
    while (this.rings.length > 0) this.removeRing(0);
    this.geometry.dispose();
  }
}
