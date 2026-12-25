import * as THREE from 'three/webgpu';
import type { EventBus } from '@/engine/core/EventBus';
import type { CombatEffects } from './CombatEffects';
import type { SceneLights } from '../SceneLights';
import type { GroundMarks } from './GroundMarks';
import type { Particles } from './Particles';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getAnchor } from './anchors';
import { LEAP_SECONDS } from '../leaps';

interface AbilityEvent {
  type: string;
  position: { x: number; y: number };
  radius?: number;
  duration?: number;
  /** Where it was thrown or shot from. */
  from?: { x: number; y: number };
  casterId?: number;
  targetId?: number;
}

interface ChannelEvent {
  casterId: number;
  targetId: number;
  duration: number;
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
  stim: { color: 0xff4455, seconds: 0.5, from: 0.3, radius: 1.2 },
  interference_matrix: { color: 0xcc66ff, seconds: 1, from: 1, radius: 2 },
  tactical_jump_start: { color: 0x8866ff, seconds: 0.7, from: 0.2, radius: 4 },
  tactical_jump_end: { color: 0x8866ff, seconds: 0.7, from: 0.2, radius: 4 },
  jet_pack_start: { color: 0xffaa55, seconds: 0.4, from: 0.3, radius: 1.5 },
  jet_pack_end: { color: 0xffaa55, seconds: 0.4, from: 0.3, radius: 1.5 },
  mule_drop_launch: { color: 0xffc23a, seconds: 0.9, from: 1, radius: 2 },
  mule_drop: { color: 0xffc23a, seconds: 1, from: 0.2, radius: 4 },
  auto_turret: { color: 0x66aaff, seconds: 0.8, from: 0.2, radius: 3 },
  anti_armor: { color: 0xff7a1a, seconds: 0.7, from: 0.2, radius: 3 },
  snipe: { color: 0xff5040, seconds: 0.5, from: 0.2, radius: 1.6 },
  supply_drop_launch: { color: 0xffc23a, seconds: 0.9, from: 1, radius: 2.4 },
  load: { color: 0x66aaff, seconds: 0.5, from: 0.2, radius: 1.5 },
  supply_drop: { color: 0xffdd66, seconds: 0.8, from: 0.2, radius: 2.5 },
  depth_charge: { color: 0x44ccff, seconds: 0.8, from: 0.2 },
  power_cannon: { color: 0xffaa22, seconds: 0.8, from: 0.2, radius: 5 },
  psionic_storm: { color: 0x9a70ff, seconds: 3, from: 1 },
  restore_shields: { color: 0x40e0ff, seconds: 0.9, from: 0.1 },
  overcharge: { color: 0x38f0d8, seconds: 1.2, from: 0.2 },
  recall: { color: 0x38f0d8, seconds: 1, from: 0.1 },
  phase_step_start: { color: 0x38f0d8, seconds: 0.4, from: 0.3, radius: 1.4 },
  phase_step_end: { color: 0x38f0d8, seconds: 0.4, from: 0.3, radius: 1.4 },
  warp_in: { color: 0x38f0d8, seconds: 0.8, from: 0.2, radius: 1.6 },
  support_called: { color: 0xff3a24, seconds: 1.5, from: 1 },
  artillery_launch: { color: 0xff6a33, seconds: 0.6, from: 1 },
  acid_rain_launch: { color: 0xa8f020, seconds: 0.6, from: 1 },
  lance_launch: { color: 0x38f0d8, seconds: 0.4, from: 1 },
  lance: { color: 0x9ffff0, seconds: 0.5, from: 0.2 },
  brood: { color: 0xa8f020, seconds: 0.8, from: 0.2 },
  acid_barrage_launch: { color: 0xa8f020, seconds: 0.8, from: 1 },
  quicken: { color: 0xa8f020, seconds: 1.2, from: 0.2 },
  mend: { color: 0xa8f020, seconds: 1, from: 0.2, radius: 3 },
  plant_tendril: { color: 0xa8f020, seconds: 0.8, from: 0.2, radius: 2.5 },
  spawn_gnats: { color: 0xa8f020, seconds: 0.6, from: 0.2, radius: 3 },
};

/** Abilities that end in an explosion, and how big a one. */
const EXPLOSIONS: Record<string, number> = {
  grenade: 1.2,
  flak_barrage: 1.4,
  shore_bombardment: 2.2,
  artillery: 1.9,
  depth_charge: 1.4,
  power_cannon: 2.2,
  anti_armor: 0.8,
};

/** Flashes of light where something of the Synthesis appears or leaves. */
const WARPS = new Set(['recall', 'phase_step_start', 'phase_step_end', 'warp_in']);
/** From where what is called in comes down. */
const FALL = new THREE.Vector3(-11, 34, 7);
/** Beams from above begin this high. */
const SKY = 60;
const LANCE = new THREE.Color(0.1, 2.6, 2.2);
const LANCE_CORE = new THREE.Color(2.4, 4, 4);
const LIGHT = new THREE.Color(0x38f0d8);
const STORM = new THREE.Color(0x9a70ff);
const EARTH = new THREE.Color(0x4a3a2a);
const BOLTS_PER_SECOND = 14;
const BOLT_HEIGHT = 7;

const ACID = new THREE.Color(0xa8f020);
const EMP = new THREE.Color(0x66aaff);
const JUMP = new THREE.Color(0x8866ff);
const BULLET = new THREE.Color(0xffd0b0);
const CANNON = new THREE.Color(0xffaa22);
const RED = new THREE.Color(0xff5040);
const GOLD = new THREE.Color(0xffc23a);
const SCAN = new THREE.Color(0x55ffcc);
const UP = new THREE.Vector3(0, 1, 0);
/** Seconds between two rings of a scan. */
const SCAN_PERIOD = 1.4;
const DROP_HEIGHT = 34;

/** Something on its way from one place to another. */
interface Flight {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** How much higher than a straight line it gets halfway. */
  arc: number;
  age: number;
  seconds: number;
  trail: (at: THREE.Vector3, seconds: number) => void;
}

/** A shot that takes a while to build up. */
interface Charge {
  casterId: number;
  targetId: number;
  age: number;
  seconds: number;
}

interface Scan {
  x: number;
  y: number;
  radius: number;
  secondsLeft: number;
  untilRing: number;
}

interface Storm {
  x: number;
  y: number;
  radius: number;
  secondsLeft: number;
}

const _top = new THREE.Vector3();
const _bottom = new THREE.Vector3();
const _aim = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

const NUKE_WARNING: RingStyle = { color: 0xff2222, seconds: 10, from: 1 };
const NUKE_BLAST: RingStyle = { color: 0xffbb66, seconds: 1.6, from: 0.05 };
const NUKE_RADIUS = 8;

/** Shows the areas and impacts of abilities on the ground. */
export class AbilityEffects {
  private readonly unsubscribe: Array<() => void>;
  private readonly storms: Storm[] = [];
  private readonly flights: Flight[] = [];
  private readonly charges: Charge[] = [];
  private readonly scans: Scan[] = [];

  constructor(
    eventBus: EventBus,
    private readonly combat: CombatEffects,
    private readonly particles: Particles,
    private readonly marks: GroundMarks,
    private readonly lights: SceneLights,
    private readonly getHeightAt: (x: number, y: number) => number,
    private readonly world: IWorldProvider
  ) {
    this.unsubscribe = [
      eventBus.on<AbilityEvent>('ability:effect', (event) => this.show(event)),
      eventBus.on<ChannelEvent>('ability:channeling', ({ casterId, targetId, duration }) =>
        this.charges.push({ casterId, targetId, age: 0, seconds: duration })
      ),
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
    this.updateFlights(deltaSeconds);
    this.updateCharges(deltaSeconds);
    this.updateScans(deltaSeconds);
  }

  private updateFlights(deltaSeconds: number): void {
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const flight = this.flights[i];
      flight.age += deltaSeconds;
      const progress = Math.min(1, flight.age / flight.seconds);
      _top.lerpVectors(flight.from, flight.to, progress);
      _top.y += Math.sin(progress * Math.PI) * flight.arc;
      flight.trail(_top, deltaSeconds);
      if (progress >= 1) this.flights.splice(i, 1);
    }
  }

  /** Light gathers at the muzzle, more and more of it, and a thin ray shows who it is for. */
  private updateCharges(deltaSeconds: number): void {
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const charge = this.charges[i];
      charge.age += deltaSeconds;
      const caster = this.world.getEntity(charge.casterId);
      const target = this.world.getEntity(charge.targetId);
      if (charge.age >= charge.seconds || !caster || !target) {
        this.charges.splice(i, 1);
        continue;
      }
      const share = charge.age / charge.seconds;
      const size = getAnchor(caster, this.getHeightAt, _bottom);
      getAnchor(target, this.getHeightAt, _top);
      _aim.subVectors(_top, _bottom).normalize();
      _bottom.addScaledVector(_aim, size * 0.55);
      this.particles.emit('energy', _bottom, (20 + 70 * share) * deltaSeconds, {
        color: CANNON,
        scale: 0.5 + 1.6 * share,
        radius: 0.3 + 0.5 * share,
      });
      if (Math.random() < 14 * deltaSeconds) {
        this.particles.emitBeam(_bottom, _top, 0.05 + 0.1 * share, CANNON);
        this.lights.flash(_bottom, CANNON, 30 + 150 * share, 6 + 8 * share, 0.12);
      }
    }
  }

  /** For as long as everybody there can be seen. */
  private updateScans(deltaSeconds: number): void {
    for (let i = this.scans.length - 1; i >= 0; i--) {
      const scan = this.scans[i];
      scan.secondsLeft -= deltaSeconds;
      scan.untilRing -= deltaSeconds;
      if (scan.untilRing <= 0) {
        scan.untilRing += SCAN_PERIOD;
        const { x, y, radius } = scan;
        this.marks.addRing(x, y, { color: SCAN, from: 0.5, to: radius, seconds: SCAN_PERIOD });
        this.marks.addRing(x, y, {
          color: SCAN,
          from: radius,
          to: radius,
          seconds: SCAN_PERIOD * 1.2,
        });
      }
      if (scan.secondsLeft <= 0) this.scans.splice(i, 1);
    }
  }

  /** From the middle of whoever throws, or from the ground they stand on. */
  private getStart({ from, casterId }: AbilityEvent, point: THREE.Vector3): boolean {
    const caster = casterId === undefined ? undefined : this.world.getEntity(casterId);
    if (caster) {
      getAnchor(caster, this.getHeightAt, point);
      if (from) point.set(from.x, point.y, from.y);
      return true;
    }
    if (!from) return false;
    point.set(from.x, this.getHeightAt(from.x, from.y) + 1.2, from.y);
    return true;
  }

  private getEnd({ position, targetId }: AbilityEvent, point: THREE.Vector3): void {
    const target = targetId === undefined ? undefined : this.world.getEntity(targetId);
    if (target) getAnchor(target, this.getHeightAt, point);
    else point.set(position.x, this.getHeightAt(position.x, position.y) + 0.4, position.y);
  }

  private launch(event: AbilityEvent, arc: number, seconds: number, trail: Flight['trail']): void {
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    if (!this.getStart(event, from)) return;
    this.getEnd(event, to);
    this.flights.push({ from, to, arc, age: 0, seconds, trail });
  }

  /** Down from the sky, at a steep angle. */
  private fall({ position, duration = 0.6 }: AbilityEvent, trail: Flight['trail']): void {
    const to = new THREE.Vector3(
      position.x,
      this.getHeightAt(position.x, position.y) + 0.4,
      position.y
    );
    const from = to.clone().add(FALL);
    this.flights.push({ from, to, arc: 0, age: 0, seconds: duration, trail });
  }

  /** What flies, falls or is shot, before anything happens where it lands. */
  private showFlight(event: AbilityEvent): void {
    const { type, position, duration = 0.5 } = event;
    const { particles, lights } = this;
    switch (type) {
      case 'emp_launch':
        this.launch(event, 2.5, duration, (at, seconds) => {
          particles.emit('energy', at, 90 * seconds, { color: EMP, scale: 0.9 });
          particles.emit('flash', at, 20 * seconds, { color: EMP, scale: 0.7 });
        });
        break;
      case 'anti_armor_launch':
        this.launch(event, 1.5, duration, (at, seconds) => {
          particles.emit('fire', at, 80 * seconds, { scale: 0.5 });
          particles.emit('trail', at, 90 * seconds, { scale: 1.8 });
          particles.emit('flash', at, 25 * seconds, { scale: 0.45 });
        });
        break;
      case 'grenade_launch':
        this.launch(event, 2.2, duration, (at, seconds) => {
          particles.emit('trail', at, 70 * seconds, { scale: 1.2 });
          particles.emit('flash', at, 25 * seconds, { scale: 0.4 });
        });
        break;
      case 'flak_barrage_launch':
        this.launch(event, 1, duration, (at, seconds) => {
          particles.emit('trail', at, 80 * seconds, { scale: 1.6 });
          particles.emit('flash', at, 40 * seconds, { scale: 0.7 });
        });
        break;
      case 'shore_bombardment_launch':
        this.launch(event, 12, duration, (at, seconds) => {
          particles.emit('fire', at, 60 * seconds, { scale: 0.9 });
          particles.emit('trail', at, 90 * seconds, { scale: 2.6 });
        });
        break;
      case 'acid_barrage_launch':
        this.launch(event, 5, duration, (at, seconds) => {
          particles.emit('drop', at, 70 * seconds, { scale: 1.2, color: ACID });
          particles.emit('steam', at, 50 * seconds, { scale: 1.1, color: ACID });
        });
        break;
      case 'snipe':
        if (!this.getStart(event, _bottom)) break;
        this.getEnd(event, _top);
        particles.emitBeam(_bottom, _top, 0.45, BULLET, 0.55);
        particles.emitBeam(_bottom, _top, 0.9, RED, 0.35);
        particles.emitTracer(_bottom, _top, 120, BULLET, 2.4);
        particles.emit('flash', _bottom, 2, { scale: 1.1 });
        particles.emit('trail', _bottom, 6, { scale: 1.6, radius: 0.2 });
        particles.emit('spark', _top, 18, { scale: 0.9 });
        particles.emit('flash', _top, 1, { scale: 1.2 });
        lights.flash(_bottom, BULLET, 70, 8, 0.15);
        break;
      case 'power_cannon':
        if (!this.getStart(event, _bottom)) break;
        this.getEnd(event, _top);
        particles.emitBeam(_bottom, _top, 1.3, CANNON, 0.5);
        particles.emitBeam(_bottom, _top, 0.5, BULLET, 0.6);
        particles.emit('flash', _bottom, 2, { scale: 3, color: CANNON });
        lights.flash(_bottom, CANNON, 400, 22, 0.5);
        break;
      case 'jet_pack_end':
        this.launch(event, 3, LEAP_SECONDS, (at, seconds) => {
          particles.emit('fire', at, 70 * seconds, { direction: DOWN, spread: 0.25, scale: 0.6 });
          particles.emit('trail', at, 60 * seconds, { scale: 1.6 });
        });
        break;
      case 'mend':
        if (!this.getStart(event, _bottom)) break;
        this.getEnd(event, _top);
        particles.emitBeam(_bottom, _top, 0.35, ACID, 0.6);
        particles.emit('energy', _top, 26, { color: ACID, scale: 1.2, radius: 1, direction: UP });
        lights.flash(_top, ACID, 90, 9, 0.6);
        break;
      case 'wall_repair':
        if (!this.getStart(event, _bottom)) break;
        this.getEnd(event, _top);
        _bottom.y += 2;
        particles.emitBeam(_bottom, _top, 0.12, LIGHT, 0.3);
        particles.emit('spark', _top, 8, { scale: 0.6, radius: 0.4 });
        break;
      case 'shield_restored':
        if (event.casterId !== event.targetId && this.getStart(event, _bottom)) {
          this.getEnd(event, _top);
          particles.emitBeam(_bottom, _top, 0.3, LIGHT, 0.7);
        }
        this.getEnd(event, _top);
        particles.emit('energy', _top, 22, {
          color: LIGHT,
          scale: 1.1,
          radius: 0.8,
          direction: UP,
        });
        lights.flash(_top, LIGHT, 60, 7, 0.6);
        break;
      case 'tactical_jump_start':
      case 'tactical_jump_end': {
        const caster = this.world.getEntity(event.casterId ?? -1);
        this.getEnd(event, _top);
        if (caster) {
          const { x, z } = _top;
          getAnchor(caster, this.getHeightAt, _top);
          _top.set(x, _top.y, z);
        }
        particles.emit('flash', _top, 2, { scale: 7, color: JUMP });
        particles.emit('energy', _top, 40, { color: JUMP, scale: 2.6, radius: 3 });
        lights.flash(_top, JUMP, 400, 26, 0.6);
        break;
      }
      case 'artillery_launch':
        this.fall(event, (at, seconds) => {
          particles.emit('fire', at, 90 * seconds, { scale: 0.8 });
          particles.emit('trail', at, 110 * seconds, { scale: 2.4 });
        });
        break;
      case 'lance_launch':
        // A thin ray first, that shows where the wide one follows
        this.getEnd(event, _bottom);
        particles.emitBeam(_top.copy(_bottom).setY(_bottom.y + SKY), _bottom, 0.12, LIGHT, 0.5);
        break;
      case 'lance':
        this.getEnd(event, _bottom);
        _top.copy(_bottom).setY(_bottom.y + SKY);
        particles.emitBeam(_top, _bottom, 4, LANCE, 0.6);
        particles.emitBeam(_top, _bottom, 1.4, LANCE_CORE, 0.7);
        // Light alone would be lost against a bright sky
        for (let up = 1; up < 22; up += 1.4) {
          _top.copy(_bottom).setY(_bottom.y + up);
          particles.emit('energy', _top, 2, { scale: 1.9, color: LIGHT, radius: 0.4 });
        }
        particles.emit('flash', _bottom, 2, { scale: 4.5, color: LIGHT });
        particles.emit('energy', _bottom, 34, { scale: 2.2, color: LIGHT, radius: 1.2 });
        particles.emit('debris', _bottom, 14, { scale: 1, color: EARTH });
        particles.emit('dust', _bottom, 12, { scale: 1.8, direction: UP, spread: 2 });
        lights.flash(_top.copy(_bottom).setY(_bottom.y + 2), LIGHT, 320, 20, 0.35);
        break;
      case 'acid_rain_launch':
        this.fall(event, (at, seconds) => {
          particles.emit('drop', at, 90 * seconds, { scale: 1.5, color: ACID });
          particles.emit('steam', at, 60 * seconds, { scale: 1.3, color: ACID });
        });
        break;
      case 'supply_drop_launch':
      case 'mule_drop_launch': {
        const { x, y } = position;
        const ground = this.getHeightAt(x, y);
        this.flights.push({
          from: new THREE.Vector3(x + 7, ground + DROP_HEIGHT, y - 5),
          to: new THREE.Vector3(x, ground + 0.5, y),
          arc: 0,
          age: 0,
          seconds: duration,
          trail: (at, seconds) => {
            particles.emit('fire', at, 90 * seconds, { scale: 0.75 });
            particles.emit('trail', at, 90 * seconds, { scale: 3 });
            particles.emit('flash', at, 16 * seconds, { scale: 1, color: GOLD });
            lights.flash(at, GOLD, 16, 9, 0.1);
          },
        });
        break;
      }
      case 'load':
        if (!this.getStart(event, _bottom)) break;
        this.getEnd(event, _top);
        particles.emitBeam(_bottom, _top, 1.1, EMP, 0.45);
        particles.emit('energy', _top, 14, { color: EMP, scale: 0.9, direction: UP, spread: 0.4 });
        lights.flash(_top, EMP, 60, 8, 0.35);
        break;
      case 'unload':
        this.getEnd(event, _top);
        particles.emit('energy', _top, 14, { color: EMP, scale: 0.9, direction: UP, spread: 0.4 });
        particles.emit('dust', _top, 6, { direction: UP, spread: 1.5 });
        break;
      case 'supply_drop':
      case 'mule_drop':
      case 'auto_turret':
        this.getEnd(event, _top);
        particles.emit('dust', _top, 26, { scale: 1.7, direction: UP, spread: 2.5 });
        particles.emit('debris', _top, 12, { scale: 0.8, color: EARTH });
        particles.emit('flash', _top, 1, { scale: 2, color: GOLD });
        particles.emit('spark', _top, 24, { color: GOLD });
        lights.flash(_top, GOLD, 90, 11, 0.5);
        break;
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
    } else if (type === 'acid_barrage' || type === 'acid_rain') {
      this.combat.splash(at, radius);
    }
  }

  private show(event: AbilityEvent): void {
    const { type, position, radius, duration = 3 } = event;
    this.showFlight(event);
    if (type === 'scanner') {
      this.scans.push({ ...position, radius: radius ?? 8, secondsLeft: duration, untilRing: 0 });
    }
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
