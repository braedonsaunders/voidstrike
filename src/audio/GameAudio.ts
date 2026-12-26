/**
 * GameAudio - Plays what happens in a match: weapons, deaths, abilities, alerts,
 * unit voices and music.
 *
 * Sound ids refer to public/audio/sounds.config.json, and units and buildings name
 * the sounds of their weapons in their definitions.
 */

import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { sortByLeadership } from '@/data/selectionLeader';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { GameCommand, GameCommandType } from '@/engine/core/GameCommand';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import type {
  AbilityUsedEvent,
  BuildingCompleteEvent,
  BuildingDestroyedEvent,
  CombatAttackEvent,
  ProjectileImpactEvent,
  UnitDiedEvent,
} from '@/engine/workers/types';
import type { WorkerBridge } from '@/engine/workers/WorkerBridge';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { isBattleSimulatorMode } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import {
  getPilotedId,
  isPiloting,
  isSteered,
  usePilotStore,
  type PilotShot,
} from '@/store/pilotStore';
import { useUIStore } from '@/store/uiStore';
import { Announcer } from './Announcer';
import { AudioManager } from './AudioManager';
import { MusicPlayer } from './MusicPlayer';
import { UnitVoices, type VoiceAction } from './UnitVoices';
import { BattleMusic } from './BattleMusic';
import { EngineSound, getDodgeSound } from './EngineSound';
import { FieldVoices, type FieldMood } from './FieldVoices';
import { WorkSounds } from './WorkSounds';

/** Of help from above, by effect. */
const SUPPORT_SOUNDS: Record<string, string> = {
  artillery_launch: 'shell_whistle',
  artillery: 'explosion_medium',
  acid_rain: 'hit_acid',
  lance: 'hit_plasma',
  brood: 'brood_hatches',
};

interface Position {
  x: number;
  y: number;
}

interface BuildingPlacedEvent {
  playerId: string;
  buildingType: string;
  position: Position;
  workerId?: number;
  isAddon?: boolean;
}

/** Who is playing, and as what. */
export interface AudioPlayers {
  getRace(playerId: string | null): string;
  races: ReadonlySet<string>;
  /** Those whose units the player gets to command, and to hear. */
  commanded: ReadonlySet<string>;
}

const WORK_INTERVAL_MS = 100;
const BEATS_PER_LOOK = 3;
const GREETING_DELAY_MS = 1400;
const LONGEST_STREAK = 6;
/** The next shell goes in after every shot. */
const AUTOLOADERS = new Set(['devastator', 'kraken', 'leviathan']);
const RELOAD_DELAY_MS = 420;
const DEFAULT_WEAPON_SOUND = 'attack_rifle';
/** Meters from one of the player's buildings to minerals that count as theirs. */
const BASE_RADIUS = 14;
const COUNTDOWN_BEATS = 3;

/** What units say when given an order. Other orders are carried out in silence. */
const ORDER_VOICES: Partial<Record<GameCommandType, Exclude<VoiceAction, 'ready'>>> = {
  MOVE: 'move',
  PATROL: 'move',
  GATHER: 'move',
  LOAD: 'move',
  ATTACK: 'attack',
  ATTACK_MOVE: 'attack',
};

/** What the announcer says to the player concerned. */
const ANNOUNCEMENTS: Record<string, string> = {
  'alert:notEnoughMinerals': 'not_enough_minerals',
  'alert:notEnoughPlasma': 'not_enough_plasma',
  'warning:supplyBlocked': 'supply',
  'research:complete': 'research_complete',
};

/** Sounds only the player concerned gets to hear. */
const PERSONAL_SOUNDS: Record<string, string> = {
  'research:started': 'production_start',
  'production:started': 'production_start',
  'rally:set': 'building_rally',
  'ui:error': 'ui_error',
};

export class GameAudio {
  private readonly subscriptions: Array<() => void> = [];
  private readonly timers: Array<ReturnType<typeof setTimeout>> = [];
  private readonly position = new THREE.Vector3();
  private readonly announcer = new Announcer(() => this.players.getRace(this.localPlayerId));
  private readonly voices = new UnitVoices();
  private readonly work = new WorkSounds();
  private readonly engine = new EngineSound();
  private readonly field = new FieldVoices();
  private readonly music = new BattleMusic();
  private getFocus: () => Position = () => ({ x: 0, y: 0 });
  private workTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly bridge: WorkerBridge,
    private localPlayerId: string | null,
    private readonly players: AudioPlayers
  ) {
    this.subscribeToBattle();
    this.subscribeToBase();
    this.subscribeToMatch();
    this.subscribeToOrders();
    this.subscribeToPilot();
  }

  /** Changes when a player who lost goes on as a spectator. */
  public setLocalPlayerId(playerId: string | null): void {
    this.localPlayerId = playerId;
  }

  /**
   * Prepare every sound of the match. Needs to know what the player looks at, to hear
   * the base at work.
   */
  public async initialize(getFocus: () => Position, biome: string): Promise<void> {
    await AudioManager.initialize();

    const settings = useUIStore.getState();
    for (const category of ['combat', 'ui', 'unit', 'building', 'ambient'] as const) {
      AudioManager.setCategoryVolume(category, settings.soundVolume);
    }
    AudioManager.setCategoryVolume('music', settings.musicVolume);
    AudioManager.setCategoryVolume('voice', settings.voicesEnabled ? settings.voiceVolume : 0);
    AudioManager.setCategoryVolume('alert', settings.alertsEnabled ? settings.alertVolume : 0);
    AudioManager.setMuted(!settings.soundEnabled);

    // Sounds not loaded yet play straight from their file, so this need not hold up the match
    const ambient = AudioManager.getBiomeAmbient()[biome];
    void AudioManager.preload(ambient ? [ambient] : []).then(() => {
      if (ambient) AudioManager.play(ambient);
      return AudioManager.preload(
        AudioManager.getPreloadSoundIds(this.players.races, this.players.commanded)
      );
    });

    this.getFocus = getFocus;
    let beats = 0;
    this.workTimer = setInterval(() => {
      this.work.update(getFocus());
      if (++beats % BEATS_PER_LOOK !== 0) return;
      const seconds = (WORK_INTERVAL_MS * BEATS_PER_LOOK) / 1000;
      this.field.update(seconds);
      this.music.update(seconds, isPiloting(), this.getMusicRace());
    }, WORK_INTERVAL_MS);
  }

  public async startMusic(): Promise<void> {
    const { musicEnabled, musicVolume } = useUIStore.getState();
    await MusicPlayer.initialize();
    MusicPlayer.setVolume(musicVolume);
    MusicPlayer.setMuted(!musicEnabled);
    await MusicPlayer.discoverTracks();
    const category = this.music.getCategory(this.getMusicRace());
    if (musicEnabled) await MusicPlayer.play(category);
    else MusicPlayer.switchToCategory(category);
  }

  /** In the simulator, it is that of whoever somebody steers. */
  private getMusicRace(): string {
    return usePilotStore.getState().status?.faction ?? this.players.getRace(this.localPlayerId);
  }

  public dispose(): void {
    if (this.workTimer) clearInterval(this.workTimer);
    for (const timer of this.timers) clearTimeout(timer);
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.announcer.stop();
    this.engine.stop();
    AudioManager.stopAll();
    MusicPlayer.stop();
  }

  private subscribeToBattle(): void {
    this.subscribe<CombatAttackEvent>('combat:attack', (attack) => {
      const { attackerId, attackerPos, targetUnitType, targetPos } = attack;
      this.music.noteShot(attackerPos, this.getFocus());
      const sound =
        UNIT_DEFINITIONS[attackerId]?.audio?.weaponSound ??
        BUILDING_DEFINITIONS[attackerId]?.weaponSound ??
        DEFAULT_WEAPON_SOUND;
      // What somebody fires by hand is heard at once, and not when the simulation knows of it
      if (!isSteered(attack.attackerEntityId)) this.playAt(sound, attackerPos);
      // Projectiles are heard when they arrive
      if (attack.damage > 0) this.playAt(getHitSound(targetUnitType), targetPos);
      // Bullets that were meant for whoever is out there
      if (attack.targetId !== undefined && attack.targetId === getPilotedId()) {
        AudioManager.play('near_miss');
      }
    });
    this.subscribe<ProjectileImpactEvent>('projectile:impact', (impact) => {
      const { faction, damageType, splashRadius, position } = impact;
      if (faction === 'swarm') this.playAt('hit_acid', position);
      else if (damageType === 'psionic') this.playAt('hit_energy', position);
      else if (faction === 'synthesis') this.playAt('hit_plasma', position);
      else if (splashRadius > 0) this.playAt('explosion_medium', position);
      else if (damageType === 'explosive') this.playAt('explosion_small', position);
      else this.playAt('hit_impact', position);
    });
    this.subscribe<UnitDiedEvent>('unit:died', ({ unitType, position, playerId }) => {
      this.field.noteDeath(playerId, position);
      this.playAt(UNIT_DEFINITIONS[unitType]?.audio?.deathSound ?? 'death_vehicle', position);
    });
    this.subscribe<AbilityUsedEvent>('ability:used', ({ abilityId, casterId, position }) => {
      // Creatures have already dug themselves in or out by the time this arrives
      const isBuried = this.getUnit(casterId)?.isCloaked;
      const isSurfacing = abilityId === 'burrow' && isBuried === false;
      this.playAt(isSurfacing ? 'ability_unburrow' : `ability_${abilityId}`, position);
    });
    this.subscribe<{ entityId: number }>('unit:cloakToggle', ({ entityId }) =>
      this.playAtEntity('ability_cloak', entityId)
    );
    this.subscribe('ability:nuke_incoming', () => {
      AudioManager.play('nuke_siren');
      this.announcer.announce('nuke');
    });
    this.subscribe<{ position: Position }>('ability:nuke_impact', ({ position }) =>
      this.playAt('nuke_blast', position)
    );
  }

  private subscribeToBase(): void {
    this.subscribe<BuildingPlacedEvent>('building:placed', (event) => {
      // Buildings that are there from the start have no worker
      if (!this.isLocal(event.playerId) || (event.workerId === undefined && !event.isAddon)) return;
      this.playAt(`place_${getBuildingRace(event.buildingType)}`, event.position);
    });
    this.subscribe<BuildingCompleteEvent>('building:complete', (event) => {
      this.playAt(`done_${getBuildingRace(event.buildingType)}`, event.position);
      if (this.isLocal(event.playerId)) this.announcer.announce('building_complete');
    });
    this.subscribe<BuildingDestroyedEvent>('building:destroyed', (event) => {
      this.playAt(`building_down_${getBuildingRace(event.buildingType)}`, event.position);
      if (this.isLocal(event.playerId)) this.announcer.announce('building_lost');
    });
    this.subscribe<{ playerId?: string; position: Position }>(
      'building:cancelled',
      ({ position }) => this.playAt('building_cancel', position)
    );
    this.subscribe<{ parentId: number }>('building:addon_complete', ({ parentId }) =>
      this.playAtEntity('building_addon', parentId)
    );
    this.subscribe<{ buildingId: number }>('building:liftOffStart', ({ buildingId }) =>
      this.playAtEntity('building_lift_off', buildingId)
    );
    this.subscribe<{ position: Position }>('building:landingStart', ({ position }) =>
      this.playAt('building_landing', position)
    );
    this.subscribe<{ playerId: string }>('building:upgraded', ({ playerId }) => {
      if (this.isLocal(playerId)) this.announcer.announce('upgrade_complete');
    });
    this.subscribe<{ resourceType: string; position: Position }>('resource:depleted', (event) => {
      if (event.resourceType === 'minerals' && this.isOwnBase(event.position)) {
        this.announcer.announce('minerals_depleted');
      }
    });
    this.subscribe<{ buildingId: number; unitType: string; playerId?: string }>(
      'production:complete',
      ({ buildingId, unitType, playerId }) => {
        const race = UNIT_DEFINITIONS[unitType]?.faction;
        if (race) this.playAtEntity(`arrive_${race}`, buildingId);
        if (playerId && this.isLocal(playerId)) this.voices.speak(unitType, 'ready');
      }
    );
  }

  private subscribeToMatch(): void {
    this.subscribe('game:countdown', () => {
      for (let beat = 0; beat <= COUNTDOWN_BEATS; beat++) {
        const sound = beat < COUNTDOWN_BEATS ? 'ui_countdown' : 'ui_go';
        this.timers.push(setTimeout(() => AudioManager.play(sound), beat * 1000));
      }
      if (this.localPlayerId === null) return;
      const greeting = (COUNTDOWN_BEATS + 1.2) * 1000;
      this.timers.push(setTimeout(() => this.announcer.announce('start'), greeting));
    });
    this.subscribe<{ playerId: string; isBuilding?: boolean }>('alert:underAttack', (alert) => {
      // Whoever is out there with them, or has set up the battle, knows
      if (!alert.isBuilding && (isPiloting() || isBattleSimulatorMode())) return;
      if (!this.isLocal(alert.playerId)) return;
      this.announcer.announce(alert.isBuilding ? 'under_attack' : 'forces_attacked');
    });
    this.subscribe<{ playerId: string; gameOver?: boolean }>('game:playerEliminated', (event) => {
      if (this.isLocal(event.playerId)) this.announcer.announceLast('defeat');
      else if (!event.gameOver) this.announcer.announce('eliminated');
    });
    this.subscribe<{ winningPlayers: string[] }>('game:victory', ({ winningPlayers }) => {
      if (this.localPlayerId === null) return;
      const hasWon = winningPlayers.includes(this.localPlayerId);
      this.announcer.announceLast(hasWon ? 'victory' : 'defeat');
    });
    this.subscribe<{ unitType: string }>('simulator:placed', ({ unitType }) =>
      this.voices.speak(unitType, 'ready')
    );
    for (const [event, line] of Object.entries(ANNOUNCEMENTS)) {
      this.subscribePersonal(event, () => this.announcer.announce(line));
    }
    for (const [event, sound] of Object.entries(PERSONAL_SOUNDS)) {
      this.subscribePersonal(event, () => AudioManager.play(sound));
    }
  }

  private subscribeToOrders(): void {
    this.subscribe<{ entityIds: number[] }>('selection:changed', ({ entityIds }) => {
      const leader = this.getLeader(entityIds);
      if (!leader) return;
      const building = leader.get<{ buildingId: string; state: string }>('Building');
      if (building) {
        const isReady = building.state === 'complete';
        AudioManager.play(isReady ? `select_${building.buildingId}` : 'ui_select');
        return;
      }
      AudioManager.play('ui_select');
      this.speakFor(leader, 'select');
    });
    this.subscribe<GameCommand>('command:issued', ({ type, entityIds }) => {
      const action = ORDER_VOICES[type];
      const leader = action && this.getLeader(entityIds ?? []);
      if (!leader) return;
      // Nobody repeats "yes" to every click, but every order is heard
      if (!this.speakFor(leader, action)) AudioManager.play('ui_order');
    });
    this.subscriptions.push(
      useGameStore.subscribe(({ controlGroups }, previous) => {
        if (controlGroups !== previous.controlGroups) AudioManager.play('ui_group');
      })
    );
  }

  /** For whoever looks through the eyes of one of their units. */
  private subscribeToPilot(): void {
    this.subscribe<PilotShot>('pilot:shot', ({ unitId, from, isMelee, hasTarget }) => {
      const weapon = UNIT_DEFINITIONS[unitId]?.audio?.weaponSound ?? DEFAULT_WEAPON_SOUND;
      // Whoever holds it hears it from much closer
      const own = `own_${weapon.replace('attack_', '')}`;
      if (isMelee && !hasTarget) AudioManager.play('pilot_swing');
      else if (AudioManager.getSoundConfig(own)) AudioManager.play(own);
      else AudioManager.playAt(weapon, this.position.set(from.x, from.y, from.z));
      if (AUTOLOADERS.has(unitId)) {
        this.timers.push(setTimeout(() => AudioManager.play('reload_tank'), RELOAD_DELAY_MS));
      }
    });
    this.subscribe<{ unitId: string; x: number; y: number }>('pilot:step', ({ unitId, x, y }) =>
      this.playAt(getStepSound(unitId), { x, y })
    );
    this.subscribe<{ unitId: string; isFirst: boolean }>('pilot:enter', ({ unitId, isFirst }) => {
      if (isFirst) this.announcer.announce('taken_over');
      this.timers.push(setTimeout(() => this.field.say('joined'), GREETING_DELAY_MS));
      AudioManager.play(`pilot_enter_${UNIT_DEFINITIONS[unitId]?.faction ?? 'dominion'}`);
      this.engine.start(unitId);
    });
    this.subscribe('pilot:leave', () => {
      AudioManager.play('pilot_leave');
      this.engine.stop();
    });
    this.subscribe<Position & { strength: number }>('pilot:crash', ({ strength }) =>
      AudioManager.play('vehicle_crash', 0.4 + strength * 0.6)
    );
    this.subscribe('pilot:ram', () => AudioManager.play('vehicle_ram'));
    this.subscribe('pilot:ready', () => {
      AudioManager.play('pilot_support_ready');
      this.announcer.announce('support_ready');
    });
    this.subscribe('pilot:call', () => {
      AudioManager.play('pilot_support_call');
      this.announcer.announce('support_called');
      this.music.noteBlast();
      this.timers.push(setTimeout(() => this.field.say('support'), GREETING_DELAY_MS));
    });
    this.subscribe<{ mood: FieldMood }>('pilot:order', ({ mood }) => this.field.say(mood));
    this.subscribe('pilot:died', () => this.announcer.announceLast('signal_lost'));
    this.subscribe<{ type: string; position: Position }>('ability:effect', ({ type, position }) => {
      const sound = SUPPORT_SOUNDS[type];
      if (sound) this.playAt(sound, position);
    });
    this.subscribe<{ isWeak?: boolean }>('pilot:hit', ({ isWeak }) =>
      AudioManager.play(isWeak ? 'pilot_weak' : 'pilot_hit')
    );
    this.subscribe<{ unitId: string }>('pilot:dodge', ({ unitId }) =>
      AudioManager.play(getDodgeSound(unitId))
    );
    this.subscribe('pilot:parry', () => AudioManager.play('pilot_parry'));
    this.subscribe('pilot:focus', () => AudioManager.play('pilot_focus'));
    this.subscribe<{ streak: number }>('pilot:kill', ({ streak }) => {
      AudioManager.play('pilot_kill');
      if (streak > 1) {
        AudioManager.play('pilot_streak');
        this.announcer.announce(`streak_${Math.min(streak, LONGEST_STREAK)}`);
      } else {
        this.field.say('kill');
      }
    });
    this.subscribe('pilot:hurt', () => AudioManager.play('pilot_hurt'));
  }

  private subscribe<T>(event: string, handler: (data: T) => void): void {
    this.subscriptions.push(this.bridge.eventBus.on<T>(event, handler));
  }

  private subscribePersonal(event: string, handler: () => void): void {
    this.subscribe<{ playerId?: string }>(event, ({ playerId }) => {
      if (!playerId || this.isLocal(playerId)) handler();
    });
  }

  private isLocal(playerId: string): boolean {
    return playerId === this.localPlayerId;
  }

  private isOwnBase({ x, y }: Position): boolean {
    const buildings = RenderStateWorldAdapter.getInstance().getEntitiesWith('Building');
    return buildings.some((entity) => {
      const owner = entity.get<{ playerId: string }>('Selectable')?.playerId;
      const at = entity.get<Position>('Transform');
      if (!at || !owner || !this.isLocal(owner)) return false;
      return Math.hypot(at.x - x, at.y - y) < BASE_RADIUS;
    });
  }

  private getUnit(id: number): { unitId: string; isCloaked: boolean } | undefined {
    return RenderStateWorldAdapter.getInstance().getEntity(id)?.get('Unit');
  }

  /** Play a sound on the ground. Nothing is heard from under the fog of war. */
  private playAt(sound: string, { x, y }: Position): void {
    if (!RenderStateWorldAdapter.getInstance().isVisible(x, y)) return;
    AudioManager.playAt(sound, this.position.set(x, 0, y));
  }

  private playAtEntity(sound: string, id: number): void {
    const at = RenderStateWorldAdapter.getInstance().getEntity(id)?.get<Position>('Transform');
    if (at) this.playAt(sound, at);
  }

  private getLeader(entityIds: readonly number[]): IEntity | undefined {
    const world = RenderStateWorldAdapter.getInstance();
    const { leadingKind } = useGameStore.getState();
    return sortByLeadership(
      entityIds.flatMap((id) => world.getEntity(id) ?? []),
      leadingKind
    )[0];
  }

  /**
   * Returns whether it said something. Enemies can be looked at, but only report for
   * duty to those who take no side.
   */
  private speakFor(entity: IEntity, action: VoiceAction): boolean {
    const unit = entity.get<{ unitId: string }>('Unit');
    const owner = entity.get<{ playerId: string }>('Selectable');
    const isListening = this.localPlayerId === null || (owner && this.isLocal(owner.playerId));
    if (!unit || !isListening) return false;
    return this.voices.speak(unit.unitId, action, entity.id);
  }
}

const getBuildingRace = (buildingType: string): string =>
  BUILDING_DEFINITIONS[buildingType]?.faction ?? 'dominion';

/** Large enough to shake the ground. */
const GIANTS: Record<string, string> = {
  colossus: 'step_mech',
  aegis: 'step_mech',
  monolith: 'step_mech',
  behemoth: 'step_beast',
  ravager: 'step_beast',
  matriarch: 'step_beast',
};
const STEPS: Record<string, string> = { synthesis: 'step_synth', swarm: 'step_claws' };

const getStepSound = (unitId: string): string =>
  `pilot_${GIANTS[unitId] ?? STEPS[UNIT_DEFINITIONS[unitId]?.faction ?? ''] ?? 'step_boots'}`;

/** What it sounds like to be hit, which depends on what somebody is made of. */
function getHitSound(targetType: string | undefined): string {
  const unit = targetType ? UNIT_DEFINITIONS[targetType] : undefined;
  const race = unit?.faction ?? (targetType && BUILDING_DEFINITIONS[targetType]?.faction);
  if (race === 'swarm') return 'hit_flesh';
  if (race === 'synthesis') return 'hit_shield';
  return unit?.isBiological ? 'hit_impact' : 'hit_armor';
}
