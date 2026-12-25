import { getUnitLook, type UnitLook } from '@/data/looks';
import { LEAP_HEIGHT, LEAP_SECONDS } from './leaps';
import * as THREE from 'three/webgpu';
import {
  getAltitude,
  getClipSpeeds,
  getModelRadius,
  getModelSize,
  MODELS,
  RUN_FROM,
  type ModelSize,
} from '@/data/models';
import { RENDER_ORDER } from '@/data/rendering.config';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Velocity } from '@/engine/components/Velocity';
import type { EventBus } from '@/engine/core/EventBus';
import type { UnitRenderState } from '@/engine/workers/types';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getPlayerColor, isLocalPlayer } from '@/store/gameSetupStore';
import {
  getPilotedId,
  getTiltShift,
  isPiloting,
  isSteered,
  pilotBody,
  type PilotShot,
} from '@/store/pilotStore';
import type { EntityOverlays } from './EntityOverlays';
import { FrustumCuller } from './FrustumCuller';
import { dim, getHealthColor, getRingColor, HOLOGRAM_COLOR, SHIELD_COLOR } from './overlayColors';
import { ClipPlayer } from './models/BakedAnimation';
import { GaitPlayer } from './models/gait';
import { getAngleBetween, MachinePlayer } from './models/machine';
import { isHovered } from './hover';
import { LodSelector } from './models/LodSelector';
import { ModelBatches } from './models/ModelBatch';
import { getBoxLevel, getModel, getModelLevel } from './models/ModelLibrary';
import type { Terrain } from './Terrain';
import { getHover } from './water/hover';

/** Turning covers most of the way to the new direction in this time. */
const TURN_SECONDS = 0.1;
/** The same for leaning into slopes and turns. */
const LEAN_SECONDS = 0.18;
const MAX_BANK = 0.55;
/** Springs of vehicles, for how far they tip when their speed changes or they shoot. */
const PITCH_PER_SPEED = 0.12;
/** From right behind it, somebody wants to see what they do to it. */
const DRIVEN_PITCH = 3;
const RECOIL_PITCH = 0.09;
const STIFFNESS = 90;
const DAMPING = 9;
const BOB_HEIGHT = 0.14;
/** In meters per second. Slower than this, something is only being pushed around. */
const MOVING_SPEED = 0.35;
const CLIP_FADE_SECONDS = 0.18;

/** Below any ground, so that all of a cloaked unit is a hologram. */
const NOWHERE = -1000;

/** Of the crystals on the ground, and of a cube of one meter. */
const CRYSTAL_SCALE = 0.2;
const CANISTER_SCALE = 0.3;
const PLASMA_COLOR = new THREE.Color(0.25, 1.6, 0.3);

const WRECK_SECONDS = 13;
/** Ships take this long to go under. */
const FOUNDER_SECONDS = 7;
const _founder = new THREE.Matrix4();
const _fling = new THREE.Matrix4();
const SINK_SECONDS = 1.2;
const HEALTH_BAR_GAP = 0.35;
const SHIELD_BAR_GAP = 0.17;
/** Dead creatures collapse this fast, to this share of their height. */
/** The bar that shows how long a guest is going to stay. */
const CREW_COLOR = new THREE.Color(0xdff2ff);
const TIME_COLOR = new THREE.Color(0xffc23a);
/** Explosions that throw people around, besides those of shells. */
const THROWS = new Set([
  'artillery',
  'lance',
  'grenade',
  'shore_bombardment',
  'power_cannon',
  'detonate',
]);
/** An explosion counts for those who die this long after it. */
const BLOW_SECONDS = 0.25;
const GRAVITY = 17;
/** Whoever is larger than this stays where they are. In meters. */
const HEAVIEST = 2.4;
const COLLAPSE_SECONDS = 0.35;
const COLLAPSED = 0.4;
/** Hits light a unit up for this long. */
const FLASH_SECONDS = 0.12;

const CLIPS = {
  idle: ['idle_rifle', 'idle'],
  walk: ['walk_rifle', 'walk'],
  run: ['run_rifle', 'run', 'walk'],
  attack: ['shoot', 'attack', 'idle_rifle', 'idle'],
  work: ['work', 'attack', 'idle'],
  death: ['death'],
} as const satisfies Record<string, readonly string[]>;

interface BlastEvent {
  position: { x: number; y: number };
  radius?: number;
  splashRadius?: number;
}

interface LeapEvent {
  type: string;
  from?: { x: number; y: number };
  casterId?: number;
}

interface AttackEvent {
  attackerEntityId?: number;
  attackerPos?: { x: number; y: number };
  targetPos?: { x: number; y: number };
}

/** What is remembered about a unit from one frame to the next. */
interface UnitView {
  lookId: string;
  /** The model it is drawn with. */
  unitId: string;
  heading: number;
  bank: number;
  /** The direction that is up for the unit. */
  up: THREE.Vector3;
  player: ClipPlayer | null;
  gait: GaitPlayer | null;
  machine: MachinePlayer | null;
  speed: number;
  /** Nose up or down, and how fast that changes. */
  pitch: number;
  pitchSpeed: number;
  color: THREE.Color;
  health: number;
  shield: number;
  /** Below 0 if a shield took the hit. */
  flash: number;
  /** Where it was drawn last. */
  matrix: THREE.Matrix4;
  seenAt: number;
}

/** On its way through the air. */
interface Fling {
  velocity: THREE.Vector3;
  offset: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  /** In radians per second. */
  spin: number;
}

/** What has just knocked somebody over, and which way. */
interface Blow {
  x: number;
  y: number;
  radius: number;
  force: number;
  at: number;
}

interface Wreck {
  fling: Fling | null;
  entityId: number;
  view: UnitView;
  age: number;
}

const _position = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _facing = new THREE.Quaternion();
const _lean = new THREE.Quaternion();
const _roll = new THREE.Quaternion();
const _pitch = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _loadScale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _legs = new THREE.Matrix4();
const _foot = new THREE.Vector3();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const follow = (deltaSeconds: number, seconds: number): number =>
  1 - Math.exp(-deltaSeconds / seconds);

/** Draws all units, and for a few seconds what is left of the ones that died. */
export class UnitRenderer {
  /** The units in view that do not fly, as x and y of one after the other. */
  public readonly onGround: number[] = [];

  private readonly batches: ModelBatches;
  private readonly views = new Map<number, UnitView>();
  private readonly wrecks: Wreck[] = [];
  /** Where those in the air jumped off, and how long ago. */
  private readonly leaps = new Map<number, { x: number; y: number; age: number }>();
  private blows: Blow[] = [];
  private readonly rammed = new Map<number, number>();
  private readonly culler = new FrustumCuller();
  private readonly lods = new LodSelector();
  private readonly unsubscribe: (() => void)[];
  private frame = 0;
  private time = 0;

  constructor(
    scene: THREE.Scene,
    eventBus: EventBus,
    private readonly world: IWorldProvider,
    private readonly terrain: Terrain,
    private readonly overlays: EntityOverlays
  ) {
    this.batches = new ModelBatches(scene, RENDER_ORDER.UNIT);
    this.unsubscribe = [
      eventBus.on<AttackEvent>('combat:attack', ({ attackerEntityId, attackerPos, targetPos }) => {
        if (attackerEntityId === undefined || !attackerPos || !targetPos) return;
        // Shown already
        if (isSteered(attackerEntityId)) return;
        const [dx, dy] = [targetPos.x - attackerPos.x, targetPos.y - attackerPos.y];
        this.views.get(attackerEntityId)?.machine?.shootAt(Math.atan2(-dy, dx));
      }),
      eventBus.on<PilotShot>('pilot:shot', ({ entityId }) => {
        const view = this.views.get(entityId);
        view?.machine?.shootAt(pilotBody.facing);
        view?.gait?.strike();
      }),
      eventBus.on<LeapEvent>('ability:effect', ({ type, from, casterId }) => {
        if (type !== 'jet_pack_end' || !from || casterId === undefined) return;
        this.leaps.set(casterId, { ...from, age: 0 });
      }),
      eventBus.on<BlastEvent>('projectile:impact', ({ position, splashRadius = 0 }) => {
        if (splashRadius > 0) this.noteBlow(position, splashRadius, 1);
      }),
      eventBus.on<BlastEvent & { type: string }>('ability:effect', ({ type, position, radius }) => {
        if (THROWS.has(type)) this.noteBlow(position, radius ?? 3, 1.5);
      }),
      eventBus.on<{ targetId: number; attackerEntityId?: number; isRammed?: boolean }>(
        'damage:dealt',
        ({ targetId, attackerEntityId, isRammed }) => {
          if (isRammed && attackerEntityId !== undefined) {
            this.rammed.set(targetId, attackerEntityId);
          }
        }
      ),
      eventBus.on<{ entityId?: number }>('unit:died', ({ entityId }) => {
        const view = entityId === undefined ? undefined : this.views.get(entityId);
        if (!view || entityId === undefined || getModel(view.unitId)?.spec.altitude) return;
        view.player?.play(CLIPS.death, true);
        this.wrecks.push({ entityId, view, age: 0, fling: this.getFling(entityId, view) });
        this.views.delete(entityId);
      }),
    ];
  }

  public update(deltaSeconds: number, camera: THREE.Camera): void {
    this.frame++;
    this.time += deltaSeconds;
    this.culler.update(camera);
    this.batches.begin();
    this.lods.begin();
    this.onGround.length = 0;
    for (const entity of this.world.getEntitiesWith('Transform', 'Unit')) {
      const transform = entity.get<Transform>('Transform');
      const unit = entity.get<Unit>('Unit');
      const health = entity.get<Health>('Health');
      if (!transform || !unit || (health && health.current <= 0)) continue;
      const selectable = entity.get<Selectable>('Selectable');
      const velocity = entity.get<Velocity>('Velocity');
      this.drawUnit(entity.id, unit, transform, health, selectable, velocity, deltaSeconds, camera);
    }
    this.drawWrecks(deltaSeconds, camera);
    this.batches.end();

    for (const [entityId, view] of this.views) {
      if (view.seenAt === this.frame) continue;
      this.views.delete(entityId);
      this.lods.forget(entityId);
    }
  }

  private getView(entityId: number, look: UnitLook, rotation: number, ownerId: string): UnitView {
    let view = this.views.get(entityId);
    const { modelId, legs } = look;
    if (!view || view.lookId !== look.id) {
      const animation = getModel(legs?.modelId ?? modelId)?.animation;
      const player = animation ? new ClipPlayer(animation) : null;
      player?.play(CLIPS.idle);
      player?.shift((entityId * 0.618) % 1);
      const gait = MODELS[modelId]?.gait;
      view = {
        lookId: look.id,
        unitId: modelId,
        heading: view?.heading ?? rotation,
        bank: 0,
        up: Y_AXIS.clone(),
        player,
        color: new THREE.Color(getPlayerColor(ownerId)),
        gait: gait ? new GaitPlayer(gait, (entityId * 0.618) % 1) : null,
        machine: gait || (animation && !legs) ? null : new MachinePlayer(),
        speed: 0,
        pitch: 0,
        pitchSpeed: 0,
        health: 0,
        shield: 0,
        flash: 0,
        matrix: new THREE.Matrix4(),
        seenAt: this.frame,
      };
      this.views.set(entityId, view);
    }
    view.seenAt = this.frame;
    return view;
  }

  private drawUnit(
    entityId: number,
    unit: Unit,
    transform: Transform,
    health: Health | undefined,
    selectable: Selectable | undefined,
    velocity: Velocity | undefined,
    deltaSeconds: number,
    camera: THREE.Camera
  ): void {
    const ownerId = selectable?.playerId ?? 'unknown';
    const look = getUnitLook(unit);
    const { modelId, legs } = look;
    const view = this.getView(entityId, look, transform.rotation, ownerId);
    let { x, y, rotation } = transform;
    const isOurs = isSteered(entityId);
    if (isOurs) ({ x, y, rotation } = pilotBody);
    let altitude = unit.isFlying ? getAltitude(modelId) : getHover(this.terrain, modelId, x, y);
    altitude += look.raise;
    const leap = this.leaps.get(entityId);
    if (leap) {
      leap.age += deltaSeconds;
      const progress = Math.min(1, leap.age / LEAP_SECONDS);
      if (progress >= 1) this.leaps.delete(entityId);
      x = THREE.MathUtils.lerp(leap.x, x, progress);
      y = THREE.MathUtils.lerp(leap.y, y, progress);
      altitude += Math.sin(progress * Math.PI) * LEAP_HEIGHT;
    }
    const ground = this.terrain.getHeightAt(x, y);
    const swell = unit.isNaval ? this.terrain.water?.getSwell(x, y) : undefined;
    let height = ground + altitude + (swell?.height ?? 0);
    // The same as for the eyes on it, or they would sink into it on every slope
    if (isOurs && !leap) height = pilotBody.height + (unit.isFlying ? 0 : altitude - look.raise);
    const size = getModelSize(modelId);

    // Units keep moving while they are out of view, but nobody sees them lean
    const turn =
      look.isDugIn === true
        ? 0
        : getAngleBetween(view.heading, rotation) *
          (isOurs ? 1 : follow(deltaSeconds, TURN_SECONDS));
    view.heading += turn;
    if (!this.culler.isVisible(modelId, x, height, y)) return;
    if (!unit.isFlying) this.onGround.push(x, y);

    // Nobody sees themselves with their own eyes
    if (pilotBody.isInside && entityId === getPilotedId()) return;

    const facing = isOurs
      ? pilotBody.facing
      : (unit as unknown as { latest?: Readonly<UnitRenderState> }).latest?.pilot?.facing;
    if (facing !== undefined) view.machine?.aimAt(facing);
    const speed = isOurs ? pilotBody.speed : velocity ? Math.hypot(velocity.x, velocity.y) : 0;
    if (swell && this.terrain.water?.isWater(x, y)) {
      // Long hulls lie more quietly than short ones
      const share = THREE.MathUtils.clamp(3.2 / size.length, 0.4, 1) * 1.6;
      _normal.set(-swell.slopeX * share, 1, -swell.slopeY * share).normalize();
      view.up.lerp(_normal, follow(deltaSeconds, 0.18)).normalize();
    } else {
      const turnRate = turn / Math.max(deltaSeconds, 0.001);
      this.lean(view, unit, x, y, size.length, turnRate, deltaSeconds);
    }
    if (view.player) this.animate(view, unit, legs?.modelId ?? modelId, speed, deltaSeconds);
    if (view.machine) this.rock(view, view.machine, speed, isOurs, deltaSeconds);
    view.gait?.update(
      deltaSeconds,
      speed,
      unit.state === 'attacking' && !isOurs ? unit.attackSpeed : 0
    );

    const share = health ? health.current / health.max : 1;
    const shield = health?.maxShield ? health.shield / health.maxShield : 0;
    // Many small hits must not turn anybody into a ghost
    const lost = view.health - share;
    const lostShield = view.shield - shield;
    if (lost > 0.0001) view.flash = Math.max(view.flash, Math.min(1, 0.22 + lost * 9));
    else if (lostShield > 0.0001) {
      view.flash = Math.min(view.flash, -Math.min(1, 0.3 + lostShield * 9));
    }
    view.health = share;
    view.shield = shield;
    view.flash -=
      Math.sign(view.flash) * Math.min(Math.abs(view.flash), deltaSeconds / FLASH_SECONDS);

    const bob =
      altitude && !isOurs
        ? Math.sin(this.time * 1.3 + entityId * 1.7) * Math.min(BOB_HEIGHT, altitude * 0.4)
        : 0;
    _position.set(x, height + bob, y);
    if (isOurs && pilotBody.isTilting) {
      const { ahead, up } = getTiltShift();
      _position.x += Math.cos(view.heading) * ahead;
      _position.y += up;
      _position.z -= Math.sin(view.heading) * ahead;
    }
    _facing.setFromAxisAngle(Y_AXIS, view.heading);
    _lean.setFromUnitVectors(Y_AXIS, view.up);
    _roll.setFromAxisAngle(X_AXIS, view.bank + (isOurs ? pilotBody.roll : 0));
    _pitch.setFromAxisAngle(
      Z_AXIS,
      view.pitch + look.pitch + (isOurs && pilotBody.isTilting ? pilotBody.pitch : 0)
    );
    if (legs) this.drawLegs(entityId, view, legs, x, ground, y);
    _scale.setScalar(look.scale);
    view.matrix.compose(
      _position,
      _lean.multiply(_facing).multiply(_roll).multiply(_pitch),
      _scale
    );
    _scale.setScalar(1);

    const level = this.lods.select(camera, entityId, modelId, x, height, y);
    this.batches.add(`${modelId}/${level}`, getModelLevel(modelId, level), view.matrix, {
      color: unit.isCloaked ? HOLOGRAM_COLOR : view.color,
      ghostFrom: unit.isCloaked ? NOWHERE : undefined,
      damage: Math.max(0, 0.75 - share),
      // Around somebody's own eyes, all would be white
      flash: isOurs ? view.flash * 0.15 : view.flash,
      player: (legs ? view.machine : (view.player ?? view.gait ?? view.machine)) ?? undefined,
      id: entityId,
    });

    if (unit.carryingMinerals > 0 || unit.carryingPlasma > 0) this.drawLoad(view, unit, size);

    // Whoever steers it knows where they are, and how they are
    if (entityId === getPilotedId()) return;
    // Among one's own, bars would hang in front of everything
    if (isPiloting() && isLocalPlayer(ownerId)) return;
    const radius = getModelRadius(modelId) * look.scale;
    const isPointedAt = isHovered(entityId);
    if (selectable?.isSelected || isPointedAt) {
      this.overlays.addRing(
        x,
        height + 0.12,
        y,
        Math.max(0.75, radius * 1.15),
        selectable?.isSelected ? getRingColor(ownerId) : dim(getRingColor(ownerId))
      );
    }
    const { timeLeft } = unit as unknown as { timeLeft: number | null };
    if (timeLeft !== null) {
      const top = height + size.height * look.scale + HEALTH_BAR_GAP + SHIELD_BAR_GAP * 2;
      this.overlays.addBar(x, top, y, Math.max(1.2, radius * 1.7), timeLeft, TIME_COLOR);
    }
    const { passengerCount, transportCapacity } = unit as unknown as {
      passengerCount: number;
      transportCapacity: number;
    };
    if (passengerCount > 0) {
      const top = height + size.height * look.scale + HEALTH_BAR_GAP + SHIELD_BAR_GAP * 2;
      const share = passengerCount / Math.max(transportCapacity, passengerCount);
      this.overlays.addBar(x, top, y, Math.max(1.2, radius * 1.7), share, CREW_COLOR);
    }
    const isShieldDown = shield < 1 && (health?.maxShield ?? 0) > 0;
    if (share < 1 || isShieldDown || selectable?.isSelected || isPointedAt) {
      const width = THREE.MathUtils.clamp(radius * 1.7, 1, 4);
      const top = height + size.height * look.scale + HEALTH_BAR_GAP;
      this.overlays.addBar(x, top, y, width, share, getHealthColor(share));
      if (health?.maxShield) {
        this.overlays.addBar(x, top + SHIELD_BAR_GAP, y, width, shield, SHIELD_COLOR);
      }
    }
  }

  /** The lower part of another machine, for those that get up and walk. */
  private drawLegs(
    entityId: number,
    view: UnitView,
    { modelId, scale, upTo }: NonNullable<UnitLook['legs']>,
    x: number,
    ground: number,
    y: number
  ): void {
    _legs.compose(_foot.set(x, ground, y), _facing, _scale.setScalar(scale));
    this.batches.add(`${modelId}/1`, getModelLevel(modelId, 1), _legs, {
      color: view.color,
      builtUpTo: ground + upTo,
      player: view.player ?? undefined,
      id: entityId,
    });
  }

  /** What a worker brings home, held in front of it. */
  private drawLoad(view: UnitView, unit: Unit, { height, length }: ModelSize): void {
    const isMinerals = unit.carryingMinerals > 0;
    _position.set(length * 0.5 + 0.12, height * 0.5, 0).applyMatrix4(view.matrix);
    _facing.setFromAxisAngle(Y_AXIS, view.heading);
    const scale = isMinerals ? CRYSTAL_SCALE : CANISTER_SCALE;
    _matrix.compose(_position, _facing, _loadScale.setScalar(scale));
    if (isMinerals) {
      this.batches.add('minerals/2', getModelLevel('minerals', 2), _matrix, { color: view.color });
    } else {
      this.batches.add('canister', getBoxLevel(), _matrix, {
        color: PLASMA_COLOR,
        ghostFrom: NOWHERE,
      });
    }
  }

  /** Vehicles follow the slope of the ground, aircraft roll into turns. */
  private lean(
    view: UnitView,
    unit: Unit,
    x: number,
    y: number,
    length: number,
    turnRate: number,
    deltaSeconds: number
  ): void {
    const speed = follow(deltaSeconds, LEAN_SECONDS);
    if (unit.isFlying) {
      const bank = THREE.MathUtils.clamp(turnRate * 0.22, -MAX_BANK, MAX_BANK);
      view.bank += (bank - view.bank) * speed;
      return;
    }
    // Two legs stand upright on any slope
    if (view.player) return;
    const reach = Math.max(0.5, length / 2);
    const { terrain } = this;
    _normal
      .set(
        terrain.getHeightAt(x - reach, y) - terrain.getHeightAt(x + reach, y),
        2 * reach,
        terrain.getHeightAt(x, y - reach) - terrain.getHeightAt(x, y + reach)
      )
      .normalize();
    view.up.lerp(_normal, speed).normalize();
  }

  /** Machines have weight: they dip when they brake, and shots push them back. */
  private rock(
    view: UnitView,
    machine: MachinePlayer,
    speed: number,
    isOurs: boolean,
    deltaSeconds: number
  ): void {
    machine.update(deltaSeconds, view.heading, speed);
    const step = Math.min(deltaSeconds, 0.05);
    view.pitchSpeed += (speed - view.speed) * PITCH_PER_SPEED * (isOurs ? DRIVEN_PITCH : 1);
    view.speed = speed;
    const recoil = machine.recoil * RECOIL_PITCH;
    view.pitchSpeed += ((recoil - view.pitch) * STIFFNESS - view.pitchSpeed * DAMPING) * step;
    view.pitch = THREE.MathUtils.clamp(view.pitch + view.pitchSpeed * step, -0.2, 0.2);
  }

  private animate(
    view: UnitView,
    unit: Unit,
    modelId: string,
    speed: number,
    deltaSeconds: number
  ): void {
    const { player } = view;
    if (!player) return;
    let pace = 1;
    if (speed > MOVING_SPEED) {
      const { walk, run } = getClipSpeeds(modelId);
      const isRunning = speed > walk * RUN_FROM;
      player.play(isRunning ? CLIPS.run : CLIPS.walk);
      // Feet have to stay where they touch the ground
      pace = speed / (isRunning ? run : walk);
    } else if (unit.state === 'attacking') {
      player.play(CLIPS.attack);
    } else if (unit.state === 'gathering' || unit.state === 'building') {
      player.play(CLIPS.work);
    } else {
      player.play(CLIPS.idle);
    }
    player.update(deltaSeconds, THREE.MathUtils.clamp(pace, 0.4, 2.4), CLIP_FADE_SECONDS);
  }

  private noteBlow({ x, y }: { x: number; y: number }, radius: number, force: number): void {
    this.blows = this.blows.filter(({ at }) => this.time - at < BLOW_SECONDS);
    this.blows.push({ x, y, radius, force, at: this.time });
  }

  /** Those who were run over or blown up do not just lie down. */
  private getFling(entityId: number, view: UnitView): Fling | null {
    const rammer = this.views.get(this.rammed.get(entityId) ?? -1);
    this.rammed.delete(entityId);
    const { length } = getModelSize(view.unitId);
    if (length > HEAVIEST) return null;
    const at = _position.setFromMatrixPosition(view.matrix);
    const away = new THREE.Vector3();
    let force = 0;
    if (rammer) {
      away.copy(at).sub(_foot.setFromMatrixPosition(rammer.matrix)).setY(0).normalize();
      away.addScaledVector(_foot.set(Math.cos(rammer.heading), 0, -Math.sin(rammer.heading)), 0.45);
      force = 0.7 + Math.min(1, rammer.speed / 9);
    } else {
      const blow = this.blows.find(
        ({ x, y, radius, at: when }) =>
          this.time - when < BLOW_SECONDS && Math.hypot(at.x - x, at.z - y) < radius * 1.2 + 0.5
      );
      if (!blow) return null;
      away.set(at.x - blow.x, 0, at.z - blow.y);
      if (away.lengthSq() < 0.01) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      force = blow.force;
    }
    away.normalize();
    const light = THREE.MathUtils.clamp(1.6 / length, 0.6, 1.3) * (0.8 + Math.random() * 0.4);
    return {
      velocity: away
        .clone()
        .multiplyScalar(5 * force * light)
        .setY(6.6 * force * light),
      offset: new THREE.Vector3(),
      axis: new THREE.Vector3(away.z, 0, -away.x),
      angle: 0,
      spin: (4 + Math.random() * 5) * force,
    };
  }

  /** Up, over and down again. */
  private flyOn(fling: Fling, matrix: THREE.Matrix4, deltaSeconds: number): void {
    const { velocity, offset, axis } = fling;
    const start = _position.setFromMatrixPosition(matrix);
    const ground = this.terrain.getHeightAt(start.x, start.z);
    if (velocity.lengthSq() > 0) {
      velocity.y -= GRAVITY * deltaSeconds;
      offset.addScaledVector(velocity, deltaSeconds);
      fling.angle += fling.spin * deltaSeconds;
    }
    const below = this.terrain.getHeightAt(start.x + offset.x, start.z + offset.z) - ground;
    if (offset.y <= below && velocity.y <= 0) {
      offset.y = below;
      velocity.set(0, 0, 0);
      // Lies down flat, whichever way round it came down
      const flat = Math.round(fling.angle / (Math.PI * 2)) * Math.PI * 2;
      fling.angle += (flat - fling.angle) * follow(deltaSeconds, 0.08);
    }
    _fling.makeRotationAxis(axis, fling.angle);
    matrix.setPosition(0, 0, 0).premultiply(_fling);
    matrix.setPosition(start.x + offset.x, start.y + offset.y, start.z + offset.z);
  }

  private drawWrecks(deltaSeconds: number, camera: THREE.Camera): void {
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const wreck = this.wrecks[i];
      wreck.age += deltaSeconds;
      if (wreck.age > WRECK_SECONDS) {
        this.wrecks.splice(i, 1);
        continue;
      }
      const { entityId, view, age } = wreck;
      _position.setFromMatrixPosition(view.matrix);
      if (!this.culler.isVisible(view.unitId, _position.x, _position.y, _position.z)) continue;
      const clip = view.player && getModel(view.unitId)?.animation?.clips.get('death');
      // Soldiers fall once and stay down
      if (clip && age < clip.seconds * 0.97)
        view.player?.update(deltaSeconds, 1, CLIP_FADE_SECONDS);

      const sunk = Math.max(0, (age - (WRECK_SECONDS - SINK_SECONDS)) / SINK_SECONDS);
      _matrix.copy(view.matrix);
      const isFlying = wreck.fling !== null && wreck.fling.velocity.lengthSq() > 0;
      if (wreck.fling) {
        this.flyOn(wreck.fling, _matrix, deltaSeconds);
        _position.setFromMatrixPosition(_matrix);
      }
      if (view.gait) {
        const collapse = Math.min(1, age / COLLAPSE_SECONDS);
        _scale.set(1, 1 - (1 - COLLAPSED) * collapse, 1);
        _matrix.scale(_scale);
        _scale.setScalar(1);
      }
      const { height } = getModelSize(view.unitId);
      if (this.terrain.water?.isWater(_position.x, _position.z)) {
        // Goes down by the stern
        const share = Math.min(1, age / FOUNDER_SECONDS);
        _matrix.multiply(_founder.makeRotationZ(share * 0.55));
        _matrix.elements[13] -= share * share * height * 2;
      } else _matrix.elements[13] -= sunk * sunk * height;
      const level = this.lods.select(
        camera,
        entityId,
        view.unitId,
        _position.x,
        _position.y,
        _position.z
      );
      this.batches.add(`${view.unitId}/${level}`, getModelLevel(view.unitId, level), _matrix, {
        color: view.color,
        damage: isFlying ? 0.1 : view.player ? 0.3 : view.gait ? 0.6 : 1,
        player: view.player ?? view.gait ?? view.machine ?? undefined,
        id: entityId,
      });
    }
  }

  public dispose(): void {
    for (const stop of this.unsubscribe) stop();
    this.batches.dispose();
    this.views.clear();
    this.wrecks.length = 0;
  }
}
