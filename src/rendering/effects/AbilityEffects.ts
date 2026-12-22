import * as THREE from 'three/webgpu';
import type { EventBus } from '@/engine/core/EventBus';
import type { CombatEffects } from './CombatEffects';
import type { SceneLights } from '../SceneLights';
import type { GroundMarks } from './GroundMarks';
import type { Particles } from './Particles';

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
  psionic_storm: { color: 0x9a70ff, seconds: 3, from: 1 },
  restore_shields: { color: 0x40e0ff, seconds: 0.9, from: 0.1 },
  overcharge: { color: 0x38f0d8, seconds: 1.2, from: 0.2 },
  recall: { color: 0x38f0d8, seconds: 1, from: 0.1 },
  phase_step_start: { color: 0x38f0d8, seconds: 0.4, from: 0.3, radius: 1.4 },
  phase_step_end: { color: 0x38f0d8, seconds: 0.4, from: 0.3, radius: 1.4 },
  warp_in: { color: 0x38f0d8, seconds: 0.8, from: 0.2, radius: 1.6 },
  acid_barrage_launch: { color: 0xa8f020, seconds: 0.8, from: 1 },
  quicken: { color: 0xa8f020, seconds: 1.2, from: 0.2 },
  mend: { color: 0xa8f020, seconds: 0.7, from: 0.2, radius: 1.6 },
  plant_tendril: { color: 0xa8f020, seconds: 0.8, from: 0.2, radius: 2.5 },
  spawn_gnats: { color: 0xa8f020, seconds: 0.6, from: 0.2, radius: 3 },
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

/** Flashes of light where something of the Synthesis appears or leaves. */
const WARPS = new Set(['recall', 'phase_step_start', 'phase_step_end', 'warp_in']);
const LIGHT = new THREE.Color(0x38f0d8);
const STORM = new THREE.Color(0x9a70ff);
const EARTH = new THREE.Color(0x4a3a2a);
const BOLTS_PER_SECOND = 14;
const BOLT_HEIGHT = 7;

interface Storm {
  x: number;
  y: number;
  radius: number;
  secondsLeft: number;
}

const _top = new THREE.Vector3();
const _bottom = new THREE.Vector3();

const NUKE_WARNING: RingStyle = { color: 0xff2222, seconds: 10, from: 1 };
const NUKE_BLAST: RingStyle = { color: 0xffbb66, seconds: 1.6, from: 0.05 };
const NUKE_RADIUS = 8;

/** Shows the areas and impacts of abilities on the ground. */
export class AbilityEffects {
  private readonly unsubscribe: Array<() => void>;
  private readonly storms: Storm[] = [];

  constructor(
    eventBus: EventBus,
    private readonly combat: CombatEffects,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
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

  public update(deltaSeconds: number): void {
    for (let i = this.storms.length - 1; i >= 0; i--) {
      const storm = this.storms[i];
      storm.secondsLeft -= deltaSeconds;
      if (storm.secondsLeft <= 0) this.storms.splice(i, 1);
      if (Math.random() < BOLTS_PER_SECOND * deltaSeconds) this.strike(storm);
    }
  }

  /** One of the many bolts of a storm. */
  private strike({ x, y, radius }: Storm): void {
    const angle = Math.random() * 2 * Math.PI;
    const reach = Math.sqrt(Math.random()) * radius;
    const [hitX, hitY] = [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
    _bottom.set(hitX, this.getHeightAt(hitX, hitY) + 0.2, hitY);
    _top.set(hitX, _bottom.y + BOLT_HEIGHT, hitY);
    _top.x += (Math.random() - 0.5) * 3;
    _top.z += (Math.random() - 0.5) * 3;
    this.particles.emitBeam(_top, _bottom, 0.35, STORM);
    this.particles.emit('energy', _bottom, 3, { color: STORM, scale: 0.8 });
    this.particles.emit('spark', _bottom, 4, { color: STORM, scale: 0.6 });
    this.lights.flash(_bottom, STORM, 70, 9, 0.12);
  }

  private showMatter(type: string, { x, y }: { x: number; y: number }, radius: number): void {
    const at = _bottom.set(x, this.getHeightAt(x, y) + 0.4, y);
    if (WARPS.has(type)) {
      _top.copy(at).setY(at.y + 9);
      this.particles.emitBeam(_top, at, 0.9, LIGHT);
      this.particles.emit('energy', at, 10, { color: LIGHT, radius: 0.5 });
      this.lights.flash(at, LIGHT, 90, 9, 0.35);
    } else if (type === 'burrow') {
      this.particles.emit('dust', at, 10, { radius: 0.6 });
      this.particles.emit('debris', at, 12, { scale: 0.7, color: EARTH });
    } else if (type === 'detonate') {
      this.combat.burst(at, 1.2);
      this.combat.splash(at, radius);
    } else if (type === 'acid_barrage') {
      this.combat.splash(at, radius);
    }
  }

  private show({ type, position, radius, duration = 3 }: AbilityEvent): void {
    if (type === 'psionic_storm') {
      this.storms.push({ ...position, radius: radius ?? 2, secondsLeft: duration });
    }
    this.showMatter(type, position, radius ?? 2);
    const style = RING_STYLES[type];
    if (style) this.addRing(position, radius ?? style.radius ?? 2, style);
    if (EXPLOSIONS[type]) this.explode(position, EXPLOSIONS[type]);
  }

  private explode({ x, y }: { x: number; y: number }, size: number): void {
    this.combat.explode(new THREE.Vector3(x, this.getHeightAt(x, y) + 0.5, y), size);
  }

  private addRing({ x, y }: { x: number; y: number }, radius: number, style: RingStyle): void {
    this.marks.addRing(x, y, {
      color: new THREE.Color(style.color),
      from: radius * style.from,
      to: radius,
      seconds: style.seconds,
      isWarning: style.from === 1,
    });
  }

  public dispose(): void {
    for (const stop of this.unsubscribe) stop();
  }
}
