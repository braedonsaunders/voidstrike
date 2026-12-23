import { VOICE_COOLDOWN_CONFIG } from '@/data/audio.config';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { AudioManager } from './AudioManager';

export type VoiceAction = 'select' | 'move' | 'attack' | 'ready';

/** Selecting the same unit this often in a row gets on its nerves. */
const PATIENCE = 4;
const PATIENCE_LASTS_MS = 4000;

/** What units say when they are selected, ordered around, or fed up. */
export class UnitVoices {
  private readonly lastTimes: Partial<Record<VoiceAction, number>> = {};
  /** The last line of each kind, since hearing it twice in a row sounds like a machine. */
  private readonly lastLines = new Map<string, string>();
  private pesteredId: number | null = null;
  private pesteredAt = 0;
  private pesterings = 0;
  private playing: string | null = null;

  /** Returns whether it said something. */
  public speak(unitType: string, action: VoiceAction, unitId?: number): boolean {
    const now = performance.now();
    const lines = AudioManager.getVoiceLines(
      UNIT_DEFINITIONS[unitType]?.audio?.voiceGroupId ?? unitType
    );
    if (action === 'select' && unitId !== undefined && this.isAnnoyed(unitId, now)) {
      const line = this.pick(`${unitType}:annoyed`, lines.annoyed);
      if (line) return this.say(line);
    }
    if (now - (this.lastTimes[action] ?? -Infinity) < VOICE_COOLDOWN_CONFIG[action]) return false;

    const line = this.pick(`${unitType}:${action}`, lines[action]);
    if (!line) return false;
    this.lastTimes[action] = now;
    return this.say(line);
  }

  private isAnnoyed(unitId: number, now: number): boolean {
    const isSame = unitId === this.pesteredId && now - this.pesteredAt < PATIENCE_LASTS_MS;
    this.pesterings = isSame ? this.pesterings + 1 : 0;
    this.pesteredId = unitId;
    this.pesteredAt = now;
    // Lets it finish its sentence before the next complaint
    return this.pesterings >= PATIENCE && this.pesterings % 2 === 0;
  }

  private pick(kind: string, lines: readonly string[]): string | undefined {
    const last = this.lastLines.get(kind);
    const choices = lines.length > 1 ? lines.filter((line) => line !== last) : lines;
    const line = choices[Math.floor(Math.random() * choices.length)];
    if (line) this.lastLines.set(kind, line);
    return line;
  }

  /** Only one unit speaks at a time: the newest order counts. */
  private say(line: string): boolean {
    if (this.playing) AudioManager.stop(this.playing);
    this.playing = line;
    AudioManager.play(line);
    return true;
  }
}
