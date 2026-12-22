/**
 * GameAudio - Plays what happens in a match: weapons, deaths, alerts, unit
 * voices and music.
 *
 * Sound ids refer to public/audio/sounds.config.json, and units name their own
 * sounds in their definitions.
 */

import * as THREE from 'three/webgpu';
import { VOICE_COOLDOWN_CONFIG } from '@/data/audio.config';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { GameCommand, GameCommandType } from '@/engine/core/GameCommand';
import type {
  BuildingCompleteEvent,
  BuildingDestroyedEvent,
  CombatAttackEvent,
  ProjectileImpactEvent,
  UnitDiedEvent,
} from '@/engine/workers/types';
import type { WorkerBridge } from '@/engine/workers/WorkerBridge';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { useUIStore } from '@/store/uiStore';
import { AudioManager } from './AudioManager';
import { MusicPlayer } from './MusicPlayer';

type VoiceAction = keyof typeof VOICE_COOLDOWN_CONFIG;

const LISTENER_INTERVAL_MS = 100;

/** Weapons of structures, which have no unit definition. */
const STRUCTURE_WEAPON_SOUNDS: Record<string, string> = {
  defense_turret: 'attack_missile',
};
const DEFAULT_WEAPON_SOUND = 'attack_rifle';

/** What units say when given an order. Other orders are carried out in silence. */
const ORDER_VOICES: Partial<Record<GameCommandType, VoiceAction>> = {
  MOVE: 'move',
  PATROL: 'move',
  GATHER: 'move',
  LOAD: 'move',
  ATTACK: 'attack',
  ATTACK_MOVE: 'attack',
};

/** Sounds only the player concerned gets to hear. */
const PERSONAL_SOUNDS: Record<string, string> = {
  'alert:underAttack': 'alert_under_attack',
  'alert:notEnoughMinerals': 'alert_not_enough_minerals',
  'alert:notEnoughPlasma': 'alert_not_enough_plasma',
  'warning:supplyBlocked': 'alert_additional_population_required',
  'research:complete': 'alert_research_complete',
  'research:started': 'production_start',
  'production:started': 'production_start',
  'building:placed': 'building_place',
  'ui:error': 'ui_error',
};

export class GameAudio {
  private readonly subscriptions: Array<() => void> = [];
  private readonly lastVoiceTimes: Partial<Record<VoiceAction, number>> = {};
  private readonly position = new THREE.Vector3();
  private listenerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly bridge: WorkerBridge,
    private localPlayerId: string | null
  ) {
    this.subscribe<CombatAttackEvent>('combat:attack', ({ attackerType, attackerPos }) => {
      const sound =
        UNIT_DEFINITIONS[attackerType]?.audio?.weaponSound ??
        STRUCTURE_WEAPON_SOUNDS[attackerType] ??
        DEFAULT_WEAPON_SOUND;
      this.playAt(sound, attackerPos);
    });
    this.subscribe<ProjectileImpactEvent>('projectile:impact', (impact) => {
      if (impact.damageType === 'psionic') this.playAt('hit_energy', impact.position);
      else if (impact.splashRadius > 0) this.playAt('explosion_medium', impact.position);
      else if (impact.damageType === 'explosive') this.playAt('explosion_small', impact.position);
      else this.playAt('hit_impact', impact.position);
    });
    this.subscribe<UnitDiedEvent>('unit:died', ({ unitType, position }) => {
      this.playAt(UNIT_DEFINITIONS[unitType]?.audio?.deathSound ?? 'unit_death', position);
    });
    this.subscribe<BuildingDestroyedEvent>('building:destroyed', ({ playerId, position }) => {
      this.playAt('explosion_building', position);
      if (this.isLocal(playerId)) AudioManager.play('alert_building_lost');
    });
    this.subscribe<BuildingCompleteEvent>('building:complete', ({ playerId }) => {
      if (this.isLocal(playerId)) AudioManager.play('alert_building_complete');
    });
    this.subscribe<{ position: { x: number; y: number } }>('ability:nuke_impact', ({ position }) =>
      this.playAt('explosion_large', position)
    );
    this.subscribe<{ unitType: string; playerId?: string }>('production:complete', (event) => {
      if (event.playerId && !this.isLocal(event.playerId)) return;
      AudioManager.play('unit_ready');
      this.speak(event.unitType, 'ready');
    });
    for (const [event, sound] of Object.entries(PERSONAL_SOUNDS)) {
      this.subscribe<{ playerId?: string }>(event, ({ playerId }) => {
        if (!playerId || this.isLocal(playerId)) AudioManager.play(sound);
      });
    }

    this.subscribe<{ entityIds: number[] }>('selection:changed', ({ entityIds }) => {
      if (entityIds.length === 0) return;
      AudioManager.play('ui_select');
      this.speakFor(entityIds, 'select');
    });
    this.subscribe<GameCommand>('command:issued', ({ type, entityIds }) => {
      const action = ORDER_VOICES[type];
      if (action) this.speakFor(entityIds ?? [], action);
    });
  }

  /** Changes when a player who lost goes on as a spectator. */
  public setLocalPlayerId(playerId: string | null): void {
    this.localPlayerId = playerId;
  }

  /** Load every sound. Needs the camera to know where the player is listening from. */
  public async initialize(camera: THREE.Camera | undefined, biome: string): Promise<void> {
    await AudioManager.initialize(camera);

    const settings = useUIStore.getState();
    for (const category of ['combat', 'ui', 'unit', 'building', 'ambient'] as const) {
      AudioManager.setCategoryVolume(category, settings.soundVolume);
    }
    AudioManager.setCategoryVolume('music', settings.musicVolume);
    AudioManager.setCategoryVolume('voice', settings.voicesEnabled ? settings.voiceVolume : 0);
    AudioManager.setCategoryVolume('alert', settings.alertsEnabled ? settings.alertVolume : 0);
    AudioManager.setMuted(!settings.soundEnabled);

    // Sounds not loaded yet play straight from their file, so this need not hold up the match
    void AudioManager.preload(AudioManager.getPreloadSoundIds());

    const ambient = AudioManager.getBiomeAmbient()[biome];
    if (ambient) AudioManager.play(ambient);

    if (camera) {
      const update = (): void => AudioManager.updateListenerPosition(camera.position);
      update();
      this.listenerTimer = setInterval(update, LISTENER_INTERVAL_MS);
    }
  }

  public async startMusic(): Promise<void> {
    const { musicEnabled, musicVolume } = useUIStore.getState();
    await MusicPlayer.initialize();
    MusicPlayer.setVolume(musicVolume);
    MusicPlayer.setMuted(!musicEnabled);
    await MusicPlayer.discoverTracks();
    if (musicEnabled) await MusicPlayer.play('gameplay');
    else MusicPlayer.switchToCategory('gameplay');
  }

  public dispose(): void {
    if (this.listenerTimer) clearInterval(this.listenerTimer);
    for (const unsubscribe of this.subscriptions) unsubscribe();
    AudioManager.stopAll();
    MusicPlayer.stop();
  }

  private subscribe<T>(event: string, handler: (data: T) => void): void {
    this.subscriptions.push(this.bridge.eventBus.on<T>(event, handler));
  }

  private isLocal(playerId: string): boolean {
    return playerId === this.localPlayerId;
  }

  /** Play a sound on the ground. Nothing is heard from under the fog of war. */
  private playAt(sound: string, { x, y }: { x: number; y: number }): void {
    if (!RenderStateWorldAdapter.getInstance().isVisible(x, y)) return;
    AudioManager.playAt(sound, this.position.set(x, 0, y));
  }

  private speakFor(entityIds: readonly number[], action: VoiceAction): void {
    const world = RenderStateWorldAdapter.getInstance();
    for (const id of entityIds) {
      const unit = world.getEntity(id)?.get<{ unitId: string }>('Unit');
      const owner = world.getEntity(id)?.get<{ playerId: string }>('Selectable');
      if (!unit || !owner) continue;
      // Enemy units can be looked at, but do not report for duty
      if (this.isLocal(owner.playerId)) this.speak(unit.unitId, action);
      return;
    }
  }

  private speak(unitType: string, action: VoiceAction): void {
    const now = performance.now();
    if (now - (this.lastVoiceTimes[action] ?? -Infinity) < VOICE_COOLDOWN_CONFIG[action]) return;

    const lines = AudioManager.getVoiceLines(
      UNIT_DEFINITIONS[unitType]?.audio?.voiceGroupId ?? unitType
    );
    const choices = action === 'ready' ? [lines.ready] : lines[action];
    const line = choices[Math.floor(Math.random() * choices.length)];
    if (!line) return;
    this.lastVoiceTimes[action] = now;
    AudioManager.play(line);
  }
}
