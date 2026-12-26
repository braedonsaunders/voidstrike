import { MusicPlayer } from './MusicPlayer';

/** Shots further away from what the player looks at than this are somebody else's fight. */
const EARSHOT = 38;
/** A shot counts for less and less. In seconds. */
const MEMORY = 3;
/** Shots within that time for the drums to begin, from above and in person. */
const HOT = { above: 13, inPerson: 4 };
/** Below this share of it, a fight is over. */
const COLD = 0.22;
/** For this long, because every fight has a moment in which nobody shoots. In seconds. */
const PEACE_SECONDS = 9;
/** Not again right away, or it would go back and forth. In seconds. */
const SHORTEST_BATTLE = 14;

interface Position {
  x: number;
  y: number;
}

/**
 * BattleMusic - Calm music for building, and drums as soon as the player is in the middle of a
 * fight. Every race has both, in the same key and tempo.
 */
export class BattleMusic {
  private heat = 0;
  private isBattle = false;
  private since = 0;
  private quietFor = 0;
  private race = '';

  /** `race` is that of the player, or of whom they steer. */
  public getCategory(race: string): string {
    return `${race}_${this.isBattle ? 'battle' : 'calm'}`;
  }

  public noteShot(at: Position, focus: Position): void {
    if (Math.hypot(at.x - focus.x, at.y - focus.y) < EARSHOT) this.heat++;
  }

  /** Something that nobody has to wait for, such as a strike from above. */
  public noteBlast(): void {
    this.heat += HOT.above;
  }

  public update(seconds: number, isInPerson: boolean, race: string): void {
    this.heat *= Math.exp(-seconds / MEMORY);
    this.since += seconds;
    const hot = isInPerson ? HOT.inPerson : HOT.above;
    this.quietFor = this.heat < hot * COLD ? this.quietFor + seconds : 0;
    const wasBattle = this.isBattle;
    if (!wasBattle && this.heat >= hot) this.isBattle = true;
    if (wasBattle && this.since > SHORTEST_BATTLE && this.quietFor > PEACE_SECONDS) {
      this.isBattle = false;
    }
    if (this.isBattle !== wasBattle) this.since = 0;
    if (this.isBattle === wasBattle && race === this.race) return;
    this.race = race;
    MusicPlayer.changeTo(this.getCategory(race));
  }
}
