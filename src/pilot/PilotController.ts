import * as THREE from 'three/webgpu';
import { getUnitLook } from '@/data/looks';
import { getModelRadius, getModelSize, MODELS } from '@/data/models';
import { getMuzzle } from '@/data/muzzles';
import {
  FIRING_SECONDS,
  FIRING_SPEED,
  getHandling,
  getPilotFire,
  getSteering,
  getTurretSpeed,
} from '@/data/piloting';
import { getPilotAltitude, getPilotView, type PilotView } from '@/data/pilotViews';
import { getCollisionRadius } from '@/data/unitDimensions';
import { sortByLeadership } from '@/data/selectionLeader';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import {
  aim,
  getClearance,
  getHead,
  getShape,
  keepOffResources,
  slideAlong,
  type AimResult,
} from '@/engine/pilot/aim';
import { findContact } from '@/engine/pilot/hulls';
import { PilotPrediction } from '@/engine/pilot/PilotPrediction';
import {
  BLOCK_SPEED,
  getDodge,
  getDodgeDirection,
  getWeakSpot,
  isBehind,
} from '@/engine/pilot/skill';
import {
  getWay,
  normalizeAngle,
  type Course,
  type PilotInput,
  type SteeringKind,
} from '@/engine/pilot/steering';
import type { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { WorkerBridge } from '@/engine/workers/WorkerBridge';
import type { CameraDriver, CameraFocus, RTSCamera } from '@/rendering/Camera';
import type { EnvironmentManager } from '@/rendering/EnvironmentManager';
import {
  getLocalPlayerId,
  getPlayerColor,
  isHostilePlayer,
  isBattleSimulatorMode,
  isSpectatorMode,
  useGameSetupStore,
} from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import {
  getPilotedId,
  isPiloting,
  isSteered,
  getTiltShift,
  pilotBody,
  pilotReadout,
  resetPilotStore,
  usePilotStore,
  type PilotShot,
} from '@/store/pilotStore';
import { CAMERA } from '@/data/rendering.config';
import { useUIStore } from '@/store/uiStore';
import { castAbility, getUse, type Order } from './pilotActions';
import { createPose, PilotCamera, type Body, type Pose } from './PilotCamera';
import { Obstacles } from './Obstacles';
import { PilotDevice, type PilotAction } from './PilotDevice';
import { describeStatus, describeTarget } from './describe';
import { GraveCamera } from './GraveCamera';
import {
  canHit,
  getLatest,
  getOwner,
  getReach,
  isInReach,
  isMelee,
  isPilotable,
} from './pilotEntities';
import { Squad } from './Squad';
import { getSeat, type Seat } from './seat';
import { VehicleBody } from './VehicleBody';
import { ViewModel } from './ViewModel';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
/** Of what comes out of a barrel. */
const FLASHES: Record<string, number> = { dominion: 0xff9a3c, synthesis: 0x3cf0d8 };
const Z_AXIS = new THREE.Vector3(0, 0, 1);
/** In radians per pixel, for a sensitivity of 1. */
const LOOK_SPEED = 0.0021;
/** Aiming down the sights slows the mouse as much as it narrows the view. */
const ZOOMED_LOOK = 0.55;
const SCOPED_LOOK = 0.24;
const ZOOM_SECONDS = 0.07;
/** Weapons reach past the eyes, and would be cut open where the view begins. */
const NEAR_PLANE = 0.035;
/** The sky is painted on a dome of 900 meters. */
const FAR_PLANE = 1500;

const ENTER_SECONDS = 1.05;
const LEAVE_SECONDS = 0.85;
const HOP_SECONDS = 0.8;
/** Opens up the view on the way down. In degrees. */
const RUSH = 16;

const REST = { moveX: 0, moveY: 0, throttle: 0, rudder: 0, isBraking: false };

const SEND_INTERVAL_MS = 50;
/** Smaller turns than this wait for the next message. In radians. */
const SMALLEST_TURN = 0.004;
/** After this long without an answer, the simulation has let go of the unit. */
const PATIENCE_MS = 700;
const STATUS_INTERVAL_MS = 80;

/** Whoever flies wants to see over trees. In meters, and meters per second. */
const USUAL_LIFT = 3.5;
const LOWEST_LIFT = -1;
const MOST_LIFT = 14;
const CLIMB_SPEED = 7;

/** Between two strokes of somebody at work. */
const STROKE_SECONDS = 0.85;

/** Kills in a row, as long as there is no longer pause between them. */
const STREAK_MS = 4500;
/** Behind the wheel, the view goes back to where it is headed once the mouse has rested. */
const RESTING_SECONDS = 0.8;
const RETURN_SECONDS = 0.42;
/** Slightly down, on the ground ahead. In radians. */
const RESTING_PITCH = -0.13;
const DRIVING_SPEED = 1.3;
/** Guns that are further off than this have still to come around. In radians. */
const GUN_TOLERANCE = 0.025;
/** Losing this much speed from one moment to the next is a crash. In meters per second. */
const CRASH = 1.6;
/** Nobody is so large that they touch from here. In meters. */
const FAR_HULL = 9;
/** What flies follows the view a moment later, and leans into it. */
const AIRFRAME_SECONDS = 0.13;
const FLYING_ROLL = 0.3;
const FLYING_DIVE = 0.1;
const DRIFT_SECONDS = 0.16;
const MISSING_SECONDS = 0.3;
const EARLIEST_HOP_SECONDS = 0.7;
const DEATH_SECONDS = 7;

interface DamageEvent {
  attackerEntityId?: number;
  targetId: number;
  damage: number;
  isRammed?: boolean;
}

interface Point {
  x: number;
  y: number;
}

const _color = new THREE.Color();

const follow = (seconds: number, time: number): number => 1 - Math.exp(-seconds / time);

/**
 * PilotController - Lets a player jump into one of their units, see with its eyes and
 * steer it in person.
 *
 * The simulation keeps deciding what happens. This sends it what the player wants, and
 * shows the result ahead of time, so that the unit answers at once.
 */
export class PilotController implements CameraDriver {
  private readonly device: PilotDevice;
  private readonly view: PilotCamera;
  private readonly hands: ViewModel;
  private readonly squad: Squad;
  private readonly grave: GraveCamera;
  private readonly unsubscribe: (() => void)[];
  private prediction: PilotPrediction | null = null;
  private heading = 0;
  private pitch = 0;
  private height = 0;
  /** Where its gun points, and the hull of what flies. */
  private gun = 0;
  private airframe = 0;
  private airframePitch = 0;
  private readonly vehicle = new VehicleBody();
  private readonly obstacles: Obstacles;
  /** For how long nobody has touched the mouse, in seconds. */
  private restedFor = 0;
  private lastSpeed = 0;
  /** What somebody likes better who has a choice: with a weapon in their hands, and without. */
  private readonly preference = { armed: false, unarmed: true };
  /** Follows the unit it only rides on until somebody looks around. */
  private hasLooked = false;
  private body: Body | null = null;
  private focus: CameraFocus = { x: 0, z: 0, directionX: 1, directionZ: 0 };
  private readonly pose = createPose();
  private readonly overview = new THREE.PerspectiveCamera();
  private aimed: AimResult | null = null;
  private zoom = 0;

  private sequence = 0;
  private dodges = 0;
  private calls = 0;
  private charge = 0;
  private dodgeUntil = -Infinity;
  private dodgeReadyAt = -Infinity;
  private dodgeWay = { x: 0, y: 0 };
  private isBlocking = false;
  private wasWeak = false;
  private seenKills = 0;
  private seenParries = 0;
  private lastSent: PilotInput | null = null;
  private lastSentAt = -Infinity;
  private steeringSince = 0;
  private lastShotAt = -Infinity;
  /** Which of two weapons shoots: 1 is on the right. */
  private side = 1;
  private statusAt = -Infinity;
  private statusKey = '';
  /** What is left of the difference between where it was steered to and where it is seen. */
  private readonly drift = new THREE.Vector2();
  private sinceStroke = 0;
  private phaseSeconds = 0;
  private lastStep = 0;
  private lastUnitId = '';
  /** For how long nobody has heard of it. */
  private missing = 0;
  /** How far above its usual height an aircraft flies. Nobody else gets to see that. */
  private lift = 0;
  private climb = 0;

  /** What was selected before. */
  private selection: number[] = [];
  /** When this unit last hurt somebody, to know whose kill it was. */
  private readonly victims = new Map<number, number>();

  constructor(
    private readonly camera: RTSCamera,
    container: HTMLElement,
    private readonly world: RenderStateWorldAdapter,
    private readonly bridge: WorkerBridge,
    private readonly environment: EnvironmentManager,
    scene: THREE.Scene
  ) {
    this.hands = new ViewModel(scene);
    const getGround = (x: number, y: number): number => this.getGround(x, y);
    this.obstacles = new Obstacles(environment.map, getGround);
    this.view = new PilotCamera(getGround, (from, direction, most) =>
      Math.min(
        getClearance(world, from, direction, getGround, most),
        this.obstacles.getClearance(from, direction, most)
      )
    );
    this.device = new PilotDevice(container, {
      act: (action) => this.act(action),
      leave: () => this.leave(),
      setMouseFree: (isMouseFree) => usePilotStore.setState({ isMouseFree }),
    });
    this.squad = new Squad(world, {
      order: (order) => this.order(order),
      send: (order) => this.send(order),
      say: (text) => this.say(text),
    });
    this.grave = new GraveCamera(this.view, (x, y) => this.getGround(x, y));
    const { eventBus } = bridge;
    this.unsubscribe = [
      eventBus.on<DamageEvent>('damage:dealt', (event) => this.noticeDamage(event)),
      eventBus.on<{ entityId?: number }>('unit:died', ({ entityId }) => this.noticeDeath(entityId)),
      eventBus.on<{ entityId?: number }>('building:destroyed', ({ entityId }) => {
        this.noticeDeath(entityId);
        this.shakeFrom(entityId, 1.4);
      }),
      eventBus.on<{ position: Point; splashRadius: number }>(
        'projectile:impact',
        ({ position, splashRadius }) => {
          if (splashRadius > 0) this.shakeAt(position, 0.25 + splashRadius * 0.16);
        }
      ),
      eventBus.on<{ attackerEntityId?: number }>('combat:attack', ({ attackerEntityId }) => {
        if (isSteered(attackerEntityId)) this.agreeOnShots();
        else if (attackerEntityId === getPilotedId()) this.hands.shoot(1);
      }),
      eventBus.on<{ message: string; playerId?: string }>('ui:error', ({ message, playerId }) => {
        if (isPiloting() && (!playerId || playerId === getLocalPlayerId())) this.say(message);
      }),
      eventBus.on('game:victory', () => this.leave()),
    ];
  }

  // ==================== IN AND OUT ====================

  /** The unit that would be entered now, or null. */
  public getCandidate(): number | null {
    const { selectedUnits, leadingKind } = useGameStore.getState();
    const localPlayerId = getLocalPlayerId();
    const candidates = selectedUnits
      .flatMap((id) => this.world.getEntity(id) ?? [])
      .filter((entity) => {
        const owner = getOwner(entity);
        return (
          isPilotable(entity) &&
          (isSpectatorMode() || isBattleSimulatorMode() || owner === localPlayerId)
        );
      });
    return sortByLeadership(candidates, leadingKind)[0]?.id ?? null;
  }

  /** Jump into a unit, or into the one that leads the selection. */
  public enter(entityId: number | null = this.getCandidate()): boolean {
    const entity = entityId === null ? null : this.world.getEntity(entityId);
    if (!isPilotable(entity)) return false;
    if (isBattleSimulatorMode()) {
      // Both armies are ours there, and time stands still until the first fight
      useGameSetupStore.getState().setLocalPlayerId(getOwner(entity)!);
      useGameStore.setState({ isPaused: false });
    }
    const isFirst = !isPiloting();
    const from: Pose = {
      position: this.camera.camera.position.clone(),
      quaternion: this.camera.camera.quaternion.clone(),
      fov: this.camera.camera.fov,
    };
    if (isFirst) {
      this.selection = useGameStore.getState().selectedUnits;
      useUIStore.getState().closeAllMenus();
    } else {
      this.release();
    }

    const unit = entity.get<Unit>('Unit')!;
    const { x, y, rotation } = entity.get<Transform>('Transform')!;
    this.prediction = null;
    this.drift.set(0, 0);
    this.heading = rotation;
    const view = this.getView(entity);
    const isFromOutside = this.wantsOutside(view);
    this.gun = this.airframe = rotation;
    this.airframePitch = 0;
    this.restedFor = this.lastSpeed = 0;
    this.pitch = unit.isFlying ? -0.28 : isFromOutside ? RESTING_PITCH : 0;
    this.lift = USUAL_LIFT;
    this.climb = 0;
    this.height = this.getHeight(entity, x, y);
    this.vehicle.reset(this.height);
    this.hasLooked = false;
    this.lastShotAt = -Infinity;
    this.lastSent = null;
    this.victims.clear();
    this.zoom = 0;
    pilotReadout.reload = 1;
    pilotReadout.blows.length = 0;
    pilotReadout.hitAt = pilotReadout.killAt = pilotReadout.weakAt = -Infinity;
    pilotReadout.dodgeAt = pilotReadout.parryAt = pilotReadout.dodgeReadyAt = -Infinity;
    pilotReadout.focus = 0;
    pilotReadout.isBlocking = this.isBlocking = this.wasWeak = false;
    this.dodgeUntil = this.dodgeReadyAt = -Infinity;
    this.seenKills = this.seenParries = 0;
    this.hands.hide();
    pilotBody.isInside = false;
    this.view.reset(isFromOutside);

    // Whoever stands around waits for orders. Whoever is busy goes on until somebody takes over
    const isBusy = unit.state !== 'idle';
    usePilotStore.setState({
      phase: 'entering',
      entityId: entity.id,
      isRiding: isBusy || isSpectatorMode(),
      isFromOutside,
      isLeading: false,
      followers: 0,
      target: null,
      heir: null,
      message: null,
      streak: 0,
      ...(isFirst && { kills: 0, showsHelp: !hasSeenHelp() && !isSpectatorMode() }),
    });
    useGameStore.getState().selectUnits([entity.id]);
    this.bridge.setSelection([entity.id], false);
    if (!isBusy && !isSpectatorMode()) this.takeOver();

    const forward = new THREE.Vector3(Math.cos(rotation), 0, -Math.sin(rotation));
    const eyes = new THREE.Vector3(x, this.height, y);
    const via = isFirst
      ? eyes
          .clone()
          .addScaledVector(forward, -9)
          .setY(this.height + 9)
      : eyes.clone().lerp(from.position, 0.5);
    if (!isFirst) via.y += 3 + from.position.distanceTo(eyes) * 0.35;
    this.view.glide(from, via, isFirst ? ENTER_SECONDS : HOP_SECONDS, RUSH);
    this.phaseSeconds = 0;
    this.camera.setDriver(this);
    this.device.start();
    this.bridge.eventBus.emit('pilot:enter', { unitId: unit.unitId, isFirst });
    return true;
  }

  /** Back to the view from above. */
  public leave(): void {
    const { phase } = usePilotStore.getState();
    if (phase === 'off' || phase === 'leaving') return;
    this.release();
    this.hands.hide();
    pilotBody.isInside = false;
    this.device.stop();
    const { position, quaternion, fov } = this.camera.camera;
    const from = { position: position.clone(), quaternion: quaternion.clone(), fov };
    this.camera.setPosition(this.focus.x, this.focus.z);
    this.camera.placeOverview(this.overview);
    const via = position.clone().lerp(this.overview.position, 0.35);
    via.y = this.overview.position.y * 0.55 + position.y * 0.45;
    this.view.glide(from, via, LEAVE_SECONDS, RUSH * 0.5);
    this.phaseSeconds = 0;

    const { entityId } = usePilotStore.getState();
    const isAlive = (id: number): boolean => isPilotable(this.world.getEntity(id));
    const selection = [...new Set([...this.selection, ...(entityId === null ? [] : [entityId])])];
    useGameStore.getState().selectUnits(selection.filter(isAlive));
    this.bridge.setSelection(selection.filter(isAlive), false);
    usePilotStore.setState({ phase: 'leaving', target: null, message: null, heir: null });
    this.bridge.eventBus.emit('pilot:leave', {});
  }

  /** The unit stops doing what it was told by somebody's hands. */
  private release(): void {
    const { entityId, isRiding } = usePilotStore.getState();
    if (entityId !== null && !isRiding && this.lastSent) {
      this.send({ type: 'PILOT', entityIds: [entityId], pilot: null });
    }
    this.lastSent = null;
    this.prediction = null;
    this.squad.dismiss();
  }

  private wantsOutside({ isVehicle, hands }: PilotView): boolean {
    return isVehicle || (hands ? this.preference.armed : this.preference.unarmed);
  }

  private changeView(): void {
    const entity = this.getSelf();
    const view = entity && this.getView(entity);
    if (!view || view.isVehicle) return;
    const isFromOutside = !usePilotStore.getState().isFromOutside;
    this.preference[view.hands ? 'armed' : 'unarmed'] = isFromOutside;
    usePilotStore.setState({ isFromOutside });
  }

  /** From now on, somebody at this screen decides where it goes. */
  private takeOver(): void {
    const entity = this.getSelf();
    if (!entity || isSpectatorMode()) return;
    const { x, y, rotation } = entity.get<Transform>('Transform')!;
    const latest = getLatest(entity);
    const radius = getShape(entity, (a, b) => this.getGround(a, b))?.radius ?? 0.5;
    const unit = entity.get<Unit>('Unit')!;
    const { movementDomain } = UNIT_DEFINITIONS[unit.unitId] ?? {};
    const domain = movementDomain ?? (unit.isNaval ? 'water' : 'ground');
    const { kind } = getHandling(unit.unitId, unit.isFlying);
    const collisionRadius = getCollisionRadius(unit.unitId) ?? getModelRadius(unit.unitId);
    this.prediction = new PilotPrediction(
      x + this.drift.x,
      y + this.drift.y,
      latest?.rotation ?? rotation,
      (px, py, step) => {
        if (unit.isFlying) return;
        slideAlong(this.world, (a, b) => this.getGround(a, b), radius * 0.8, px, py, step);
        this.obstacles.slideAround(px, py, step, domain);
        if (kind !== 'drive') return;
        this.keepOffHulls(entity.id, px, py, step, collisionRadius);
        if (domain === 'water') return;
        const to = { x: px + step.x, y: py + step.y };
        keepOffResources(
          this.world
            .getEntitiesWith('Resource')
            .map((entity) => entity.get<Transform>('Transform')!),
          { x: px, y: py },
          to,
          collisionRadius
        );
        step.x = to.x - px;
        step.y = to.y - py;
      }
    );
    this.drift.set(0, 0);
    this.steeringSince = performance.now();
    this.lastSent = null;
    usePilotStore.setState({ isRiding: false });
  }

  /** Others who are as heavy are in the way. The simulation tells the rest. */
  private keepOffHulls(ownId: number, x: number, y: number, step: Point, radius: number): void {
    for (const other of this.world.getEntitiesWith('Unit')) {
      const unit = other.get<Unit>('Unit')!;
      const at = other.get<Transform>('Transform');
      if (other.id === ownId || !at || unit.isFlying || !isPilotable(other)) continue;
      if (Math.abs(at.x - x) + Math.abs(at.y - y) > FAR_HULL) continue;
      const size = getCollisionRadius(unit.unitId) ?? 0.5;
      const contact = findContact(
        { x: x + step.x, y: y + step.y, radius },
        { x: at.x, y: at.y, radius: size }
      );
      if (!contact) continue;
      step.x -= contact.awayX * contact.own;
      step.y -= contact.awayY * contact.own;
    }
  }

  public dispose(): void {
    for (const stop of this.unsubscribe) stop();
    this.device.stop();
    this.hands.dispose();
    if (this.camera.isDriven()) this.camera.setDriver(null);
    resetPilotStore();
  }

  // ==================== EVERY FRAME ====================

  public update(deltaSeconds: number, camera: THREE.PerspectiveCamera): CameraFocus {
    const seconds = Math.min(deltaSeconds, 0.1);
    const now = performance.now();
    this.phaseSeconds += seconds;
    const { phase } = usePilotStore.getState();
    camera.near = NEAR_PLANE;
    camera.far = FAR_PLANE;

    if (phase === 'leaving') {
      this.camera.placeOverview(this.overview);
      const { position, quaternion } = this.overview;
      this.view.apply(camera, { position, quaternion, fov: CAMERA.FOV }, seconds);
      const progress = this.view.getProgress();
      this.environment.setGroundView(1 - progress);
      if (progress >= 1) this.finish();
      return this.focus;
    }
    if (phase === 'dying') {
      this.watchDeath(seconds, camera);
      return this.focus;
    }

    const entity = this.getSelf();
    const unit = entity?.get<Unit>('Unit');
    if (!isPilotable(entity) || !unit) {
      this.missing += seconds;
      const isDead = unit !== undefined && unit.state !== 'loaded';
      if (isDead) this.die();
      // News of a death can take a moment. Without any, it got into something
      else if (unit || this.missing > MISSING_SECONDS) this.leave();
      return this.focus;
    }
    this.missing = 0;

    this.look(seconds, entity);
    const body = this.steer(entity, unit, seconds, now);
    this.body = body;
    this.view.getPose(body, seconds, this.pose);
    this.view.apply(camera, this.pose, seconds);
    camera.updateMatrixWorld();
    this.showHands(entity, unit, body, camera, seconds);
    this.environment.setGroundView(phase === 'entering' ? this.getArrival() : 1);
    if (phase === 'entering' && this.view.getProgress() >= 1) {
      usePilotStore.setState({ phase: 'steering' });
    }

    this.aimed = this.findAim(entity, unit, body);
    this.showGun(camera);
    this.noticeSkill(entity);
    this.showWeakSpot(unit, camera);
    this.operate(entity, unit, body, now);
    this.publish(entity, unit, now);
    this.squad.update(this.heading, now);

    const [directionX, directionZ] = [Math.cos(this.heading), -Math.sin(this.heading)];
    this.focus = { x: body.x, z: body.y, directionX, directionZ };
    return this.focus;
  }

  /** The weapon in their hands, as soon as the eyes are where they belong. */
  private showHands(
    entity: IEntity,
    unit: Unit,
    body: Body,
    camera: THREE.Camera,
    seconds: number
  ): void {
    const isVisible = pilotBody.isInside && !unit.isCloaked;
    this.hands.show(isVisible ? getUnitLook(unit).modelId : null, body.view.hands);
    const isWorking = unit.isMining || unit.isRepairing || unit.state === 'building';
    this.sinceStroke += seconds;
    if (isWorking && body.speed < 0.3 && this.sinceStroke > STROKE_SECONDS) {
      this.sinceStroke = 0;
      this.hands.shoot(0.4);
    }
    const health = entity.get<Health>('Health')!;
    this.hands.update(
      camera,
      {
        color: _color.set(getPlayerColor(getOwner(entity) ?? '')),
        turnX: pilotReadout.turnX,
        turnY: pilotReadout.turnY,
        steps: this.view.steps,
        share: body.isOnFeet ? body.share : 0,
        zoom: this.zoom,
        damage: Math.max(0, 0.6 - health.current / health.max),
        jump: this.view.jump,
        isBlocking: this.isBlocking,
      },
      seconds
    );
  }

  /** Coming from another unit, the air is already that of the ground. */
  private getArrival(): number {
    return Math.max(this.environment.getGroundView(), this.view.getProgress());
  }

  private finish(): void {
    this.environment.setGroundView(0);
    this.hands.hide();
    this.camera.setDriver(null);
    pilotBody.isInside = false;
    resetPilotStore();
  }

  private look(seconds: number, entity: IEntity): void {
    const { x, y } = this.device.takeLook();
    const { pilotSensitivity } = useUIStore.getState();
    const { isRiding, isFromOutside } = usePilotStore.getState();
    const view = this.getView(entity);
    const hasScope = view.hands?.hasScope === true && !isFromOutside;
    const zoomedLook = hasScope ? SCOPED_LOOK : ZOOMED_LOOK;
    const speed = LOOK_SPEED * pilotSensitivity * THREE.MathUtils.lerp(1, zoomedLook, this.zoom);
    if (x !== 0 || y !== 0) this.hasLooked = true;
    this.restedFor = x !== 0 || y !== 0 || this.device.isBusy() ? 0 : this.restedFor + seconds;
    if (isRiding && !this.hasLooked) {
      const { rotation } = entity.get<Transform>('Transform')!;
      this.heading += normalizeAngle(rotation - this.heading) * follow(seconds, 0.25);
    }
    this.heading = normalizeAngle(this.heading - x * speed);
    if (!isRiding && isFromOutside) this.lookAhead(seconds);
    const lowest = isFromOutside && !view.isVehicle ? Math.max(-0.9, view.lowest) : view.lowest;
    this.pitch = THREE.MathUtils.clamp(this.pitch - y * speed, lowest, view.highest);
    const isFencer = isMelee(entity.get<Unit>('Unit')!);
    const wantsZoom = this.device.isZooming() && !isFencer ? 1 : 0;
    this.zoom += (wantsZoom - this.zoom) * follow(seconds, ZOOM_SECONDS);
    if (Math.abs(wantsZoom - this.zoom) < 0.002) this.zoom = wantsZoom;
    pilotReadout.zoom = this.zoom;
    pilotReadout.scope = hasScope ? this.zoom : 0;
    const smooth = follow(seconds, 0.09);
    pilotReadout.turnX += (x / Math.max(seconds, 0.004) - pilotReadout.turnX) * smooth;
    pilotReadout.turnY += (y / Math.max(seconds, 0.004) - pilotReadout.turnY) * smooth;
    pilotReadout.heading = this.heading;
  }

  /** Both hands on the wheel: the view swings back behind the hull. */
  private lookAhead(seconds: number): void {
    const { prediction } = this;
    if (!prediction || this.body?.isOnFeet !== false || this.body.isTilting) return;
    if (this.restedFor < RESTING_SECONDS) return;
    if (getWay(prediction.motion).along < DRIVING_SPEED) return;
    const share = Math.min(1, (this.restedFor - RESTING_SECONDS) / 0.7);
    const off = normalizeAngle(prediction.motion.rotation - this.heading);
    this.heading = normalizeAngle(this.heading + off * follow(seconds, RETURN_SECONDS / share));
    this.pitch += (RESTING_PITCH - this.pitch) * follow(seconds, (RETURN_SECONDS * 2) / share);
  }

  /** What the keys mean for whoever walks or flies, and for whoever sits behind a wheel. */
  private getCourse(kind: SteeringKind): Course {
    const { throttle, rudder, isBraking } = this.device.getDrive();
    const facing = this.gun;
    if (kind === 'drive') return { moveX: 0, moveY: 0, throttle, rudder, isBraking, facing };
    const { ahead, right } = this.device.getMove();
    const [fx, fy] = [Math.cos(this.heading), -Math.sin(this.heading)];
    const [moveX, moveY] = [fx * ahead - fy * right, fy * ahead + fx * right];
    return { moveX, moveY, throttle: 0, rudder: 0, isBraking: false, facing };
  }

  /** Moves the unit on, or finds out where it is by itself. */
  private steer(entity: IEntity, unit: Unit, seconds: number, now: number): Body {
    const { isRiding, isFromOutside, phase } = usePilotStore.getState();
    const move = this.device.getMove();
    const isMoving = move.ahead !== 0 || move.right !== 0;
    if (isRiding && phase === 'steering' && !isSpectatorMode()) {
      if (isMoving || this.device.isFiring(now)) this.takeOver();
    }

    const [fx, fy] = [Math.cos(this.heading), -Math.sin(this.heading)];
    const { kind } = getHandling(unit.unitId, unit.isFlying);
    const { modelId } = getUnitLook(unit);
    const swing = getTurretSpeed(modelId) * seconds;
    const offGun = normalizeAngle(this.heading - this.gun);
    this.gun = normalizeAngle(this.gun + THREE.MathUtils.clamp(offGun, -swing, swing));
    const definition = UNIT_DEFINITIONS[unit.unitId];
    const { prediction } = this;
    let { x, y } = entity.get<Transform>('Transform')!;
    let { rotation } = entity.get<Transform>('Transform')!;
    let [velocityX, velocityY] = [0, 0];
    if (prediction) {
      const latest = getLatest(entity);
      if (latest) {
        prediction.learn(
          { ...latest, tick: this.world.getTick(), sequence: latest.pilot?.sequence ?? null },
          now
        );
        const isIgnored =
          !latest.pilot && now - this.steeringSince > PATIENCE_MS + prediction.getDelay();
        // Somebody gave it another order, for example from the minimap
        if (isIgnored && this.lastSent) {
          this.handOver(entity);
        }
      }
      const isSlowed =
        kind === 'walk' &&
        definition?.canAttackWhileMoving !== true &&
        now - this.lastShotAt < FIRING_SECONDS * 1000;
      prediction.move(
        {
          unitId: unit.unitId,
          isFlying: unit.isFlying,
          speed: unit.speed,
          acceleration: definition?.acceleration ?? 1000,
        },
        this.getCourse(kind),
        (isSlowed ? FIRING_SPEED : 1) * (this.isBlocking ? BLOCK_SPEED : 1),
        this.canMove(unit),
        now,
        seconds,
        now < this.dodgeUntil ? this.dodgeWay : null
      );
      ({ x, y } = prediction);
      ({ rotation } = prediction.motion);
      ({ velocityX, velocityY } = prediction.motion);
    } else {
      const velocity = entity.get<{ x: number; y: number }>('Velocity');
      if (velocity) [velocityX, velocityY] = [velocity.x, velocity.y];
      this.drift.multiplyScalar(Math.exp(-seconds / DRIFT_SECONDS));
      x += this.drift.x;
      y += this.drift.y;
    }

    this.fly(unit, seconds);
    const wanted = this.getHeight(entity, x, y);
    const speed = Math.hypot(velocityX, velocityY);
    const top = getSteering(unit.unitId, unit.isFlying, Math.max(1, unit.speed), 1).speed;
    const way = getWay({ velocityX, velocityY, rotation, spin: 0 });
    if (kind === 'drive') {
      const spin = prediction?.motion.spin ?? 0;
      const impact = this.vehicle.update(wanted, { ...way, spin, isAfloat: unit.isNaval }, seconds);
      this.height = this.vehicle.height;
      this.feelImpact(unit, impact, Math.abs(way.along));
    } else {
      this.height += (wanted - this.height) * follow(seconds, unit.isFlying ? 0.35 : 0.055);
    }

    // Whoever is only along for the ride can look anywhere
    const isTilting = unit.isFlying && !isRiding;
    const seat = this.getSeat(entity);
    // Seen from behind, it turns around its middle
    const outside = this.view.getOutside();
    const middle = getModelSize(modelId).height / 2;
    const aside = (velocityX * -fy + velocityY * fx) / top;
    if (unit.isFlying) this.turnAirframe((velocityX * fx + velocityY * fy) / top, seconds);
    Object.assign(pilotBody, {
      x,
      y,
      rotation:
        kind === 'drive' || !prediction ? rotation : unit.isFlying ? this.airframe : this.heading,
      facing: this.gun,
      pitch: isFromOutside ? this.airframePitch : this.pitch,
      roll:
        kind === 'drive' ? this.vehicle.roll : unit.isFlying ? aside * FLYING_ROLL * outside : 0,
      slip: kind === 'drive' ? this.vehicle.slip : 0,
      isAirborne: kind === 'drive' && this.vehicle.isAirborne,
      height: this.height + this.view.jump,
      isTilting,
      pivotAhead: seat.ahead * (1 - outside),
      pivotUp: THREE.MathUtils.lerp(seat.height, middle, outside),
      speed,
      isInside: !isFromOutside && this.isArriving() && this.isOutOfSight(entity),
    });
    const steps = Math.floor(this.view.steps);
    if (steps !== this.lastStep && kind === 'walk' && !unit.isFlying && this.view.jump <= 0) {
      this.bridge.eventBus.emit('pilot:step', { unitId: unit.unitId, x, y });
    }
    this.lastStep = steps;
    pilotReadout.steps = this.view.steps;
    pilotReadout.speed = way.along < -0.1 ? -speed : speed;
    pilotReadout.share = speed / top;
    const isPushing = kind === 'drive' ? this.device.getDrive().throttle !== 0 : isMoving;
    pilotReadout.throttle = isPushing && !isRiding ? 1 : 0;
    pilotReadout.hull = normalizeAngle(this.heading - pilotBody.rotation);

    return {
      x,
      y,
      height: this.height,
      heading: this.heading,
      pitch: this.pitch,
      speed,
      aside,
      share: speed / top,
      isOnFeet: kind === 'walk',
      hull: pilotBody.rotation,
      seat,
      isTilting,
      view: this.getView(entity),
      isFromOutside,
      zoom: this.zoom,
    };
  }

  /** Whether its engine and its mode let it go anywhere, as the simulation sees it. */
  private canMove(unit: Unit): boolean {
    const { isDisabled, speed } = unit as unknown as { isDisabled: boolean; speed: number };
    return unit.state !== 'transforming' && !isDisabled && speed > 0;
  }

  /** Coming down after a jump, and running into something. */
  private feelImpact(unit: Unit, landing: number, speed: number): void {
    const lost = this.lastSpeed - speed;
    this.lastSpeed = speed;
    const crash = lost > CRASH ? Math.min(1, lost / 7) : 0;
    const strength = Math.max(crash, landing > 0.12 ? landing : 0);
    if (strength === 0) return;
    this.view.addShake(0.2 + strength * 0.5);
    const { x, y } = pilotBody;
    this.bridge.eventBus.emit('pilot:crash', { unitId: unit.unitId, x, y, strength });
  }

  /** The nose follows the view, and dips when it gets faster. */
  private turnAirframe(ahead: number, seconds: number): void {
    const share = follow(seconds, AIRFRAME_SECONDS);
    this.airframe += normalizeAngle(this.heading - this.airframe) * share;
    this.airframe = normalizeAngle(this.airframe);
    const pitch = this.pitch * 0.75 - ahead * FLYING_DIVE;
    this.airframePitch += (pitch - this.airframePitch) * share;
  }

  /** Those with hands see only these. All others see past themselves when they aim. */
  private isOutOfSight(entity: IEntity): boolean {
    return this.getView(entity).hands !== null || this.zoom > 0.5;
  }

  /** Close enough to the eyes not to see the head from the inside. */
  private isArriving(): boolean {
    return this.view.getProgress() > 0.82;
  }

  /** Up and down is for whoever flies it to enjoy. Range is measured on the ground. */
  private fly(unit: Unit, seconds: number): void {
    if (!unit.isFlying) return;
    const isSteering = usePilotStore.getState().phase === 'steering' && this.prediction !== null;
    const wanted = isSteering ? this.device.getClimb() * CLIMB_SPEED : 0;
    this.climb += (wanted - this.climb) * follow(seconds, 0.18);
    this.lift = THREE.MathUtils.clamp(this.lift + this.climb * seconds, LOWEST_LIFT, MOST_LIFT);
  }

  private findAim(entity: IEntity, unit: Unit, body: Body): AimResult {
    const { position, quaternion } = this.pose;
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);
    // From behind, what is between the camera and the unit is not meant
    const from = position.clone().addScaledVector(direction, this.view.getDistance());
    const off = normalizeAngle(this.gun - this.heading);
    const isComing = Math.abs(off) > GUN_TOLERANCE;
    if (isComing) {
      // Shots go where the gun points, and not yet where somebody looks
      const middle = new THREE.Vector3(body.x, 0, body.y);
      from.sub(middle).applyAxisAngle(Y_AXIS, off).add(middle);
      direction.applyAxisAngle(Y_AXIS, off);
    }
    const reach = getReach(unit) + getModelRadius(unit.unitId) + 0.3;
    return aim(this.world, from, direction, (x, y) => this.getGround(x, y), {
      ownId: entity.id,
      isHostile: (other) => {
        const owner = getOwner(other);
        return owner !== undefined && isHostilePlayer(owner) && canHit(unit, other);
      },
      isHidden: (other) => other.get<Unit>('Unit')?.state === 'loaded',
      meleeReach: isMelee(unit) ? Math.max(1.6, reach) : null,
    });
  }

  /** Tells the display where the shots go while the gun is still coming around. */
  private showGun(camera: THREE.PerspectiveCamera): void {
    pilotReadout.gun = null;
    const isComing = Math.abs(normalizeAngle(this.gun - this.heading)) > GUN_TOLERANCE;
    if (!isComing || !this.aimed) return;
    const { x, y, z } = this.aimed.point;
    const at = new THREE.Vector3(x, y, z).project(camera);
    if (at.z > 1) return;
    const halfHeight = window.innerHeight / 2;
    pilotReadout.gun = { x: at.x * halfHeight * camera.aspect, y: -at.y * halfHeight };
  }

  // ==================== SHOOTING AND ORDERS ====================

  /** The trigger, and telling the simulation what is wanted. */
  private operate(entity: IEntity, unit: Unit, body: Body, now: number): void {
    const { isRiding, phase } = usePilotStore.getState();
    const { interval: beat } = getPilotFire(unit.unitId, unit.attackSpeed || 1, isMelee(unit));
    const interval = beat * 1000;
    pilotReadout.reload = THREE.MathUtils.clamp((now - this.lastShotAt) / interval, 0, 1);
    const sinceShot = (now - this.lastShotAt) / 1000;
    pilotReadout.spread = Math.min(
      1,
      body.share * 0.4 + Math.exp(-sinceShot / 0.14) * 0.6 + (this.view.jump > 0 ? 0.4 : 0)
    );
    if (isRiding || !this.prediction || !this.aimed) return;

    const target = this.aimed.entity;
    const targetOwner = getOwner(target);
    const isEnemy = targetOwner !== undefined && isHostilePlayer(targetOwner);
    const use = target
      ? getUse(this.world, entity, target, targetOwner ?? getLocalPlayerId() ?? '')
      : null;
    let isFiring = phase === 'steering' && this.device.isFiring(now) && unit.attackDamage > 0;
    if (isFiring && use && !isEnemy && unit.isWorker) {
      this.use();
      return;
    }
    if (unit.state === 'transforming') isFiring = false;
    this.block(isMelee(unit) && phase === 'steering' && this.device.isZooming(), now);
    if (this.isBlocking) isFiring = false;

    const isInReach = isEnemy && target !== null && this.canReach(entity, target);
    if (isFiring && now - this.lastShotAt >= interval) {
      const { isSuicidal } = UNIT_DEFINITIONS[unit.unitId] ?? {};
      if (!isSuicidal || isInReach) this.shoot(entity, unit, body, isInReach, now);
    }

    const { kind } = getHandling(unit.unitId, unit.isFlying);
    const course = this.getCourse(kind);
    const input: PilotInput = {
      ...(phase === 'steering' ? course : { ...REST, facing: course.facing }),
      isFiring,
      targetId: isEnemy ? target!.id : null,
      aimX: this.aimed.ground.x,
      aimY: this.aimed.ground.y,
      isPrecise: isEnemy && this.aimed.isHead,
      isBlocking: this.isBlocking,
      dodges: this.dodges,
      calls: this.calls,
      sequence: this.sequence + 1,
    };
    if (now - this.lastSentAt < SEND_INTERVAL_MS || !this.isNews(input)) return;
    this.sequence++;
    this.lastSent = input;
    this.lastSentAt = now;
    this.prediction.recordInput(input.sequence, now);
    this.send({ type: 'PILOT', entityIds: [entity.id], pilot: input });
  }

  private block(isBlocking: boolean, now: number): void {
    if (isBlocking === this.isBlocking) return;
    this.isBlocking = isBlocking;
    pilotReadout.isBlocking = isBlocking;
    if (isBlocking) pilotReadout.blockAt = now;
  }

  /** Out of the way, for the blink of an eye. The simulation goes by the same rules. */
  private dodge(): void {
    const entity = this.getSelf();
    const unit = entity?.get<Unit>('Unit');
    const { isRiding, phase } = usePilotStore.getState();
    const now = performance.now();
    if (!unit || isRiding || !this.prediction || phase !== 'steering') return;
    if (now < this.dodgeReadyAt) return;
    const { kind } = getHandling(unit.unitId, unit.isFlying);
    const { seconds, cooldown } = getDodge(kind);
    const [fx, fy] = [Math.cos(this.heading), -Math.sin(this.heading)];
    const course = this.getCourse(kind);
    const hull = kind === 'drive' ? pilotBody.rotation : this.heading;
    const [ax, ay] = [Math.cos(hull), -Math.sin(hull)];
    const isBack = course.throttle < 0;
    this.dodgeWay =
      kind === 'drive'
        ? { x: isBack ? -ax : ax, y: isBack ? -ay : ay }
        : getDodgeDirection(course, ax, ay);
    this.dodges++;
    this.dodgeUntil = now + seconds * 1000;
    this.dodgeReadyAt = now + cooldown * 1000;
    pilotReadout.dodgeAt = now;
    pilotReadout.dodgeReadyAt = this.dodgeReadyAt;
    pilotReadout.dodgeSeconds = cooldown;
    const aside = kind === 'drive' ? 0 : this.dodgeWay.x * -fy + this.dodgeWay.y * fx;
    this.view.surge(aside);
    this.hands.surge(aside);
    const { x, y } = pilotBody;
    this.bridge.eventBus.emit('pilot:dodge', { unitId: unit.unitId, x, y, way: this.dodgeWay });
  }

  /** What good fighting has earned, right where somebody looks. */
  private callSupport(): void {
    if (!this.prediction || usePilotStore.getState().isRiding) return;
    if (this.charge < 1) {
      this.say(`Kills charge your support: ${Math.floor(this.charge * 100)} %`);
      return;
    }
    this.calls++;
    this.charge = 0;
    this.view.addShake(0.12);
    this.bridge.eventBus.emit('pilot:call', {});
  }

  /** What the simulation says about how well it goes. */
  private noticeSkill(entity: IEntity): void {
    const report = getLatest(entity)?.pilot;
    if (!report) return;
    if (report.focus >= 0.995 && pilotReadout.focus < 0.995) {
      this.bridge.eventBus.emit('pilot:focus', {});
    }
    pilotReadout.focus = report.focus;
    if (report.charge >= 1 && this.charge < 1 && this.charge > 0) {
      this.say('Support is ready: aim and press X');
      this.bridge.eventBus.emit('pilot:ready', {});
    }
    this.charge = report.charge;
    if (report.kills > this.seenKills) {
      // A kill gives the dodge back
      this.dodgeReadyAt = Math.min(this.dodgeReadyAt, performance.now());
      pilotReadout.dodgeReadyAt = this.dodgeReadyAt;
    }
    if (report.parries > this.seenParries) {
      pilotReadout.parryAt = performance.now();
      this.view.addShake(0.22);
      this.bridge.eventBus.emit('pilot:parry', {});
    }
    this.seenKills = report.kills;
    this.seenParries = report.parries;
  }

  private isNews(input: PilotInput): boolean {
    const last = this.lastSent;
    if (!last) return true;
    if (input.isFiring !== last.isFiring || input.targetId !== last.targetId) return true;
    if (input.isPrecise !== last.isPrecise || input.isBlocking !== last.isBlocking) return true;
    if (input.dodges !== last.dodges || input.isBraking !== last.isBraking) return true;
    if (input.calls !== last.calls) return true;
    if (input.throttle !== last.throttle || input.rudder !== last.rudder) return true;
    if (Math.hypot(input.moveX - last.moveX, input.moveY - last.moveY) > 0.004) return true;
    if (Math.abs(normalizeAngle(input.facing - last.facing)) > SMALLEST_TURN) return true;
    return input.isFiring && Math.hypot(input.aimX - last.aimX, input.aimY - last.aimY) > 0.15;
  }

  private shoot(entity: IEntity, unit: Unit, body: Body, hasTarget: boolean, now: number): void {
    this.lastShotAt = now;
    this.wasWeak = hasTarget && this.isWeakSpot(unit);
    const definition = UNIT_DEFINITIONS[unit.unitId];
    const projectileType = definition?.projectileType ?? 'bullet_rifle';
    const isBlow = isMelee(unit);
    const to = { ...this.aimed!.point };
    const from = this.getMuzzle(unit, body);
    // Shots end where the weapon does not reach any further
    const reach = getReach(unit) + getModelRadius(unit.unitId) + 1;
    const away = Math.hypot(to.x - from.x, to.z - from.z);
    if (!hasTarget && away > reach) {
      const share = reach / away;
      to.x = from.x + (to.x - from.x) * share;
      to.y = from.y + (to.y - from.y) * share;
      to.z = from.z + (to.z - from.z) * share;
    }
    const shot: PilotShot = {
      entityId: entity.id,
      unitId: unit.unitId,
      damageType: unit.damageType,
      projectileType,
      from,
      to,
      isMelee: isBlow,
      isFromOutside: body.isFromOutside,
      hasTarget,
      isFlesh: this.aimed!.entity?.get<Unit>('Unit')?.isBiological === true,
    };
    this.bridge.eventBus.emit('pilot:shot', shot);
    if (isBlow) pilotReadout.swingAt = now;
    const { share } = getPilotFire(unit.unitId, unit.attackSpeed || 1, isBlow);
    const strength = isBlow ? 0.3 : THREE.MathUtils.clamp((unit.attackDamage * share) / 5, 0.42, 2);
    const flash = FLASHES[definition?.faction ?? ''] ?? null;
    this.hands.shoot(strength, isBlow || definition?.isWorker ? null : flash);
    if (isBlow && !hasTarget) return;
    const force = THREE.MathUtils.clamp(0.0045 + unit.attackDamage * share * 0.0008, 0.0055, 0.045);
    const calm = body.isFromOutside ? 0.35 : 1 - this.zoom * 0.35;
    if (!isBlow) this.view.recoil(force * calm, (Math.random() - 0.5) * force * 0.45 * calm);
    if (unit.attackDamage > 30) this.view.addShake(Math.min(0.5, unit.attackDamage * 0.006));
  }

  /** Tells the display where to point out a head. */
  private showWeakSpot(unit: Unit, camera: THREE.PerspectiveCamera): void {
    pilotReadout.head = null;
    const target = this.aimed?.entity;
    const owner = getOwner(target ?? null);
    const isEnemy = owner !== undefined && isHostilePlayer(owner);
    pilotReadout.isOnWeakSpot = isEnemy && this.isWeakSpot(unit);
    if (!target || !isEnemy || isMelee(unit)) return;
    const head = getHead(target, (x, y) => this.getGround(x, y));
    if (!head) return;
    const at = new THREE.Vector3(head.x, head.y, head.z);
    const away = at.distanceTo(camera.position);
    at.project(camera);
    if (at.z > 1) return;
    const halfHeight = window.innerHeight / 2;
    const scale = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    pilotReadout.head = {
      x: at.x * halfHeight * camera.aspect,
      y: -at.y * halfHeight,
      radius: (head.radius / away) * scale,
    };
  }

  /** Whether a hit would hurt more than usual, as the simulation will see it. */
  private isWeakSpot(unit: Unit): boolean {
    const target = this.aimed?.entity;
    const other = target?.get<Unit>('Unit');
    const at = target?.get<Transform>('Transform');
    if (!other || !at || !this.aimed) return false;
    const isRear = isBehind(pilotBody, at);
    if (getWeakSpot(other.unitId, other.isBiological) === 'rear') return isRear;
    return this.aimed.isHead || (isMelee(unit) && isRear);
  }

  private getMuzzle(unit: Unit, body: Body): THREE.Vector3 {
    const held = this.hands.getMuzzle(this.camera.camera, new THREE.Vector3());
    if (held) return held;
    const { position, quaternion } = this.pose;
    const look = getUnitLook(unit);
    const size = getModelSize(look.modelId);
    const isSmall = Math.max(size.length, size.width) < 2 && !unit.isFlying;
    if (isSmall && !body.isFromOutside) {
      return new THREE.Vector3(0.2, -0.17, -0.95).applyQuaternion(quaternion).add(position);
    }
    const lift = unit.isFlying ? 0 : (MODELS[unit.unitId]?.hover ?? 0);
    const pitch = body.isTilting ? pilotBody.pitch : 0;
    const shift = getTiltShift();
    const hull = body.view.isVehicle ? body.hull : this.gun;
    this.side *= -1;
    const muzzle = getMuzzle({ ...look, pitch: look.pitch + pitch }, hull, this.gun, this.side);
    // Without a weapon to see, it comes out of the front
    const place = muzzle
      ? new THREE.Vector3().copy(muzzle)
      : new THREE.Vector3(size.length * 0.46, size.height * 0.62, 0)
          .applyAxisAngle(Z_AXIS, pitch)
          .applyAxisAngle(Y_AXIS, this.gun);
    return new THREE.Vector3(shift.ahead, shift.up, 0)
      .applyAxisAngle(Y_AXIS, this.gun)
      .add(place)
      .add(new THREE.Vector3(body.x, this.height + lift, body.y));
  }

  /** What the simulation shot in the meantime tells when it will shoot again. */
  private agreeOnShots(): void {
    if (!this.prediction || this.lastShotAt === -Infinity) return;
    const off = performance.now() - this.prediction.getDelay() - this.lastShotAt;
    if (Math.abs(off) < 220) this.lastShotAt += off * 0.25;
  }

  private act(action: PilotAction): void {
    const state = usePilotStore.getState();
    if (state.phase === 'dying') {
      if (action === 'leave') this.leave();
      else if (state.heir) this.enter(state.heir.entityId);
      return;
    }
    if (action === 'leave') this.leave();
    if (state.phase !== 'steering') return;
    if (action === 'next') this.goToNext();
    else if (action === 'dodge') this.dodge();
    else if (action === 'view') this.changeView();
    else if (action === 'swap') this.swap();
    else if (action === 'help') {
      usePilotStore.setState({ showsHelp: !state.showsHelp });
      if (state.showsHelp) rememberHelp();
    } else if (action === 'slower' || action === 'faster') this.setSensitivity(action);
    else if (action === 'use') this.use();
    else if (isSpectatorMode()) return;
    else if (action === 'attack' && this.aimed) {
      this.squad.attack(this.aimed.entity, this.aimed.ground);
      this.bridge.eventBus.emit('pilot:order', { mood: 'charge' });
    } else if (action === 'support') this.callSupport();
    else if (action === 'lead') {
      this.squad.toggleFollowing(this.heading);
      const { isLeading } = usePilotStore.getState();
      this.bridge.eventBus.emit('pilot:order', { mood: isLeading ? 'follow' : 'hold' });
    } else if (action === 'jump') this.jump();
    else if (typeof action === 'object') this.cast(action.ability);
  }

  private setSensitivity(change: 'slower' | 'faster'): void {
    const { pilotSensitivity, setPilotSensitivity } = useUIStore.getState();
    setPilotSensitivity(pilotSensitivity + (change === 'faster' ? 0.1 : -0.1));
    this.say(`Mouse speed ${Math.round(useUIStore.getState().pilotSensitivity * 100)} %`);
  }

  private jump(): void {
    const entity = this.getSelf();
    const unit = entity?.get<Unit>('Unit');
    if (!unit || !this.prediction || getHandling(unit.unitId, unit.isFlying).kind !== 'walk')
      return;
    if (unit.speed > 0) this.view.startJump();
  }

  private cast(index: number): void {
    const entity = this.getSelf();
    if (!entity || !this.aimed || isSpectatorMode()) return;
    const result = castAbility(entity, index, this.aimed);
    if (typeof result === 'string') this.say(result);
    else if (result) this.order(result);
  }

  /** What the crosshairs are on, for workers and passengers. They then do it by themselves. */
  private use(): void {
    const entity = this.getSelf();
    const target = this.aimed?.entity;
    const playerId = getLocalPlayerId();
    const use = entity && target && playerId && getUse(this.world, entity, target, playerId);
    if (!use) return;
    this.order(use.order);
    const isPickingUp = !use.order.entityIds.includes(entity.id);
    if (isPickingUp) return;
    this.handOver(entity);
    this.hasLooked = false;
  }

  /** It goes on by itself, and is seen a moment later than while it was steered. */
  private handOver(entity: IEntity): void {
    const { x, y } = entity.get<Transform>('Transform')!;
    this.drift.set(pilotBody.x - x, pilotBody.y - y);
    this.prediction = null;
    this.lastSent = null;
    usePilotStore.setState({ isRiding: true });
  }

  /** Right into whoever is in the crosshairs. */
  private swap(): void {
    const target = this.aimed?.entity;
    if (target && this.canSwapTo(target)) this.enter(target.id);
  }

  private canSwapTo(target: IEntity): boolean {
    const isOurs = isSpectatorMode() || getOwner(target) === getLocalPlayerId();
    return isPilotable(target) && isOurs;
  }

  /** From one to the next, starting with those close by. */
  private goToNext(): void {
    const next = this.findNext(this.selection.length > 1 ? this.selection : null);
    if (next) this.enter(next.id);
  }

  private findNext(among: readonly number[] | null): IEntity | null {
    const self = getPilotedId();
    const playerId = isSpectatorMode()
      ? this.getSelf()?.get<Selectable>('Selectable')?.playerId
      : getLocalPlayerId();
    const entities = this.world.getEntitiesWith('Unit').filter((entity) => {
      return entity.id !== self && isPilotable(entity) && getOwner(entity) === playerId;
    });
    const group = among ? entities.filter(({ id }) => among.includes(id)) : [];
    if (group.length > 0) return group.find(({ id }) => id > (self ?? 0)) ?? group[0];
    const score = (entity: IEntity): number => {
      const { x, y } = entity.get<Transform>('Transform')!;
      const { isWorker } = entity.get<Unit>('Unit')!;
      return Math.hypot(x - pilotBody.x, y - pilotBody.y) + (isWorker ? 1000 : 0);
    };
    const [closest] = [...entities].sort((a, b) => score(a) - score(b));
    return closest ?? null;
  }

  private order(order: Order): void {
    const playerId = getLocalPlayerId();
    if (!playerId) return;
    this.bridge.issueCommand({ ...order, tick: this.bridge.currentTick, playerId });
  }

  private send(order: Order): void {
    const playerId = getLocalPlayerId();
    if (!playerId) return;
    this.bridge.issueQuietly({ ...order, tick: this.bridge.currentTick, playerId });
  }

  private say(text: string): void {
    usePilotStore.setState({ message: { text, at: performance.now() } });
  }

  // ==================== WHAT HAPPENS TO IT ====================

  private noticeDamage({ attackerEntityId, targetId, damage, isRammed }: DamageEvent): void {
    const self = getPilotedId();
    if (self === null || !isPiloting()) return;
    const now = performance.now();
    if (attackerEntityId === self && targetId !== self) {
      pilotReadout.hitAt = now;
      if (this.wasWeak) pilotReadout.weakAt = now;
      this.victims.set(targetId, now);
      if (isRammed) {
        this.view.addShake(0.3);
        this.bridge.eventBus.emit('pilot:ram', {});
        return;
      }
      this.bridge.eventBus.emit('pilot:hit', { isWeak: this.wasWeak });
    }
    if (targetId !== self) return;
    const health = this.getSelf()?.get<Health>('Health');
    const strength = THREE.MathUtils.clamp((damage / (health?.max ?? 100)) * 5, 0.25, 1);
    this.view.addShake(strength * 0.35);
    const from =
      attackerEntityId === undefined
        ? undefined
        : this.world.getEntity(attackerEntityId)?.get<Transform>('Transform');
    if (from) {
      const towards = Math.atan2(-(from.y - pilotBody.y), from.x - pilotBody.x);
      const angle = normalizeAngle(this.heading - towards);
      pilotReadout.blows.push({ angle, at: now, strength });
      if (pilotReadout.blows.length > 6) pilotReadout.blows.shift();
      this.view.recoil(strength * 0.012, Math.sin(angle) * strength * 0.02);
    }
    this.bridge.eventBus.emit('pilot:hurt', { strength });
  }

  private noticeDeath(entityId: number | undefined): void {
    if (entityId === undefined || !isPiloting()) return;
    if (entityId === getPilotedId()) {
      this.die();
      return;
    }
    const hitAt = this.victims.get(entityId);
    if (hitAt === undefined || performance.now() - hitAt > 200) return;
    this.victims.delete(entityId);
    const now = performance.now();
    const isStreak = now - pilotReadout.killAt < STREAK_MS;
    pilotReadout.killAt = now;
    usePilotStore.setState(({ kills, streak }) => ({
      kills: kills + 1,
      streak: isStreak ? streak + 1 : 1,
    }));
    this.bridge.eventBus.emit('pilot:kill', { streak: usePilotStore.getState().streak });
  }

  private die(): void {
    const { phase, entityId } = usePilotStore.getState();
    if (phase === 'off' || phase === 'leaving' || phase === 'dying') return;
    const isFlying = UNIT_DEFINITIONS[this.lastUnitId]?.isFlying === true;
    this.grave.dig(this.camera.camera, {
      x: pilotBody.x,
      y: pilotBody.y,
      height: this.height,
      angle: this.heading + Math.PI,
      falls: !isFlying && getHandling(this.lastUnitId, false).kind === 'walk',
    });
    this.device.takeClicks();
    this.hands.hide();
    this.prediction = null;
    this.lastSent = null;
    this.squad.dismiss();
    this.phaseSeconds = 0;
    pilotBody.isInside = false;
    usePilotStore.setState({ phase: 'dying', target: null });
    this.findHeir(this.selection);
    this.bridge.eventBus.emit('pilot:died', { entityId });
  }

  private watchDeath(seconds: number, camera: THREE.PerspectiveCamera): void {
    this.grave.update(camera, seconds);
    this.environment.setGroundView(1);
    const { heir } = usePilotStore.getState();
    if (heir && !isPilotable(this.world.getEntity(heir.entityId))) this.findHeir(null);
    // A click goes on with the next one
    if (this.phaseSeconds < EARLIEST_HOP_SECONDS) this.device.takeClicks();
    else if (heir && this.device.takeClicks() > 0) {
      this.enter(heir.entityId);
      return;
    }
    if (this.phaseSeconds > DEATH_SECONDS) this.leave();
  }

  private findHeir(among: readonly number[] | null): void {
    const heir = this.findNext(among);
    usePilotStore.setState({
      heir: heir && { entityId: heir.id, name: heir.get<Unit>('Unit')!.name },
    });
  }

  private shakeFrom(entityId: number | undefined, strength: number): void {
    const at = entityId === undefined ? null : this.world.getEntity(entityId);
    const place = at?.get<Transform>('Transform');
    if (place) this.shakeAt(place, strength);
  }

  private shakeAt({ x, y }: Point, strength: number): void {
    if (!isPiloting()) return;
    const away = Math.hypot(x - this.focus.x, y - this.focus.z);
    this.view.addShake(strength / (1 + (away / 5) ** 2));
  }

  // ==================== WHAT THE DISPLAY SHOWS ====================

  private publish(entity: IEntity, unit: Unit, now: number): void {
    this.lastUnitId = unit.unitId;
    if (now - this.statusAt < STATUS_INTERVAL_MS) return;
    this.statusAt = now;
    const status = describeStatus(entity, unit, this.charge);
    const { entity: aimed = null } = this.aimed ?? {};
    const about = aimed && describeTarget(this.world, entity, aimed, this.canReach(entity, aimed));
    const target = about && { ...about, canSwap: this.canSwapTo(aimed) };
    const key = JSON.stringify([status, target]);
    if (key === this.statusKey) return;
    this.statusKey = key;
    usePilotStore.setState({ status, target });
  }

  // ==================== PLACES ====================

  private canReach(entity: IEntity, target: IEntity): boolean {
    return isInReach(pilotBody, entity, target, (x, y) => this.getGround(x, y));
  }

  private getSelf(): IEntity | null {
    const id = getPilotedId();
    return id === null ? null : this.world.getEntity(id);
  }

  private getView(entity: IEntity): PilotView {
    const unit = entity.get<Unit>('Unit')!;
    return getPilotView(unit.unitId, getUnitLook(unit).modelId, unit.isFlying);
  }

  private getSeat(entity: IEntity): Seat {
    const unit = entity.get<Unit>('Unit')!;
    const { modelId, scale } = getUnitLook(unit);
    const view = this.getView(entity);
    if (view.eyes !== null) {
      return { pivot: 0, ahead: view.ahead, height: view.eyes, outline: null, scale: 1 };
    }
    const turnsWithHull = getHandling(unit.unitId, unit.isFlying).kind === 'drive';
    const seat = getSeat(modelId, view.ahead, turnsWithHull);
    const lift = unit.isFlying ? 0 : (MODELS[modelId]?.hover ?? 0);
    return {
      pivot: seat.pivot * scale,
      ahead: seat.ahead * scale,
      height: seat.height * scale + Math.max(-seat.height * 0.5, lift),
      outline: seat.outline,
      scale,
    };
  }

  private getHeight(entity: IEntity, x: number, y: number): number {
    const unit = entity.get<Unit>('Unit')!;
    const { modelId, raise } = getUnitLook(unit);
    const altitude = getPilotAltitude(modelId, unit.isFlying) + (unit.isFlying ? this.lift : 0);
    const { water } = this.environment.terrain;
    const swell = unit.isNaval ? (water?.getSwell(x, y).height ?? 0) : 0;
    return this.getGround(x, y) + raise + altitude + swell;
  }

  private getGround(x: number, y: number): number {
    return this.environment.terrain.getHeightAt(x, y);
  }
}

const HELP_KEY = 'voidstrike-pilot-help';

function hasSeenHelp(): boolean {
  try {
    return localStorage.getItem(HELP_KEY) !== null;
  } catch {
    return true;
  }
}

function rememberHelp(): void {
  try {
    localStorage.setItem(HELP_KEY, 'seen');
  } catch {
    // Shown again next time
  }
}
