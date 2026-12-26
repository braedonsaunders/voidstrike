import * as THREE from 'three/webgpu';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { isHostilePlayer } from '@/store/gameSetupStore';
import { getPilotedId, pilotBody, usePilotStore } from '@/store/pilotStore';
import { AudioManager } from './AudioManager';

/** What somebody shouts who fights next to the player. */
export type FieldMood =
  | 'contact'
  | 'kill'
  | 'hurt'
  | 'lost'
  | 'follow'
  | 'hold'
  | 'support'
  | 'joined'
  | 'clear'
  | 'charge';

/** In meters. Those with a radio are heard from anywhere on the battlefield. */
const EARSHOT = 26;
const RADIO_RANGE = 90;
/** Swarms do not speak. Their mother does it for them, right in the head of the player. */
const MOTHER = 'mother';
const PAUSE_MS = 2600;
/** Before the same is said again. */
const PATIENCE_MS: Record<FieldMood, number> = {
  contact: 22_000,
  kill: 11_000,
  hurt: 16_000,
  lost: 15_000,
  follow: 2000,
  hold: 2000,
  support: 4000,
  joined: 30_000,
  clear: 20_000,
  charge: 4000,
};
/** Nobody comments on everything. The rest is always worth it. */
const CHANCE: Partial<Record<FieldMood, number>> = { kill: 0.45, lost: 0.7, joined: 0.8 };
const LOW_HEALTH = 0.4;
/** Voices have to be heard over the guns. */
const LOUDNESS = 2.1;

const SIGHT = 24;
const CROWD = 3;
const CLEAR_AFTER_SECONDS = 3;
const QUIET_BEFORE_SECONDS = 6;

interface Placed {
  playerId: string;
}

/** The voices of those around whoever is out there in person. */
export class FieldVoices {
  private readonly position = new THREE.Vector3();
  private readonly lastTimes = new Map<FieldMood, number>();
  private readonly lastLines = new Map<string, string>();
  private busyUntil = 0;
  private quietFor = 0;
  private isInContact = false;

  public say(mood: FieldMood): void {
    const now = performance.now();
    if (now < this.busyUntil) return;
    if (now - (this.lastTimes.get(mood) ?? -Infinity) < PATIENCE_MS[mood]) return;
    if (Math.random() > (CHANCE[mood] ?? 1)) return;
    const speaker = this.findSpeaker(mood);
    const line = speaker && this.pick(speaker.group, mood);
    if (!line) return;
    this.lastTimes.set(mood, now);
    this.busyUntil = now + PAUSE_MS;
    if (speaker.at) AudioManager.playAt(line, speaker.at, LOUDNESS);
    else AudioManager.play(line);
  }

  /** Looks around for enemies. Call it a few times a second. */
  public update(seconds: number): void {
    const { phase, status } = usePilotStore.getState();
    if (phase !== 'steering' || !status) {
      this.isInContact = false;
      this.quietFor = 0;
      return;
    }
    const enemies = this.getUnits(SIGHT).filter(({ owner }) => isHostilePlayer(owner)).length;
    if (enemies > 0) {
      if (enemies >= CROWD && !this.isInContact && this.quietFor > QUIET_BEFORE_SECONDS) {
        this.say('contact');
      }
      this.isInContact ||= enemies >= CROWD;
      this.quietFor = 0;
    } else {
      this.quietFor += seconds;
      if (this.isInContact && this.quietFor > CLEAR_AFTER_SECONDS) {
        this.isInContact = false;
        this.say('clear');
      }
    }
    if (status.health / status.maxHealth < LOW_HEALTH && enemies > 0) this.say('hurt');
  }

  /** `owner` is whose unit it was. */
  public noteDeath(owner: string | undefined, at: { x: number; y: number }): void {
    if (!usePilotStore.getState().status || !owner || isHostilePlayer(owner)) return;
    if (Math.hypot(at.x - pilotBody.x, at.y - pilotBody.y) < EARSHOT) this.say('lost');
  }

  private getUnits(range: number): { entity: IEntity; owner: string; away: number }[] {
    const own = getPilotedId();
    return RenderStateWorldAdapter.getInstance()
      .getEntitiesWith('Unit', 'Transform')
      .flatMap((entity) => {
        const { x, y } = entity.get<{ x: number; y: number }>('Transform')!;
        const away = Math.hypot(x - pilotBody.x, y - pilotBody.y);
        const { state } = entity.get<{ state: string }>('Unit')!;
        if (entity.id === own || away > range || state === 'dead' || state === 'loaded') return [];
        return [{ entity, away, owner: entity.get<Placed>('Selectable')?.playerId ?? '' }];
      });
  }

  /** One of the closest who has something to say to that. */
  private findSpeaker(mood: FieldMood): { group: string; at: THREE.Vector3 | null } | null {
    if (usePilotStore.getState().status?.faction === 'swarm') return { group: MOTHER, at: null };
    const comrades = this.getUnits(RADIO_RANGE)
      .filter(({ owner }) => owner !== '' && !isHostilePlayer(owner))
      .flatMap(({ entity, away }) => {
        const { unitId } = entity.get<{ unitId: string }>('Unit')!;
        const group = UNIT_DEFINITIONS[unitId]?.audio?.voiceGroupId ?? unitId;
        if (AudioManager.getFieldLines(group, mood).length === 0) return [];
        const hasRadio = AudioManager.hasRadio(group);
        return hasRadio || away < EARSHOT ? [{ entity, away, group, hasRadio }] : [];
      })
      .sort((a, b) => a.away - b.away)
      .slice(0, 4);
    const speaker = comrades[Math.floor(Math.random() * comrades.length)];
    if (!speaker) return null;
    if (speaker.hasRadio) return { group: speaker.group, at: null };
    const { x, y } = speaker.entity.get<{ x: number; y: number }>('Transform')!;
    return { group: speaker.group, at: this.position.set(x, 1.5, y) };
  }

  private pick(group: string, mood: FieldMood): string | undefined {
    const lines = AudioManager.getFieldLines(group, mood);
    const last = this.lastLines.get(mood);
    const choices = lines.length > 1 ? lines.filter((line) => line !== last) : lines;
    const line = choices[Math.floor(Math.random() * choices.length)];
    if (line) this.lastLines.set(mood, line);
    return line;
  }
}
