import { AudioManager } from './AudioManager';

/** Those that wait longer than this are old news. */
const MAX_WAIT_MS = 5000;
const MAX_WAITING = 2;
const PAUSE_MS = 250;

/**
 * The voice that reports what happens to the player, in the manner of their race.
 * Says one thing at a time, and never twice in a row what is still waiting to be said.
 */
export class Announcer {
  private queue: Array<{ sound: string; askedAt: number }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly getRace: () => string) {}

  public announce(line: string): void {
    const sound = `announce_${this.getRace()}_${line}`;
    if (this.queue.length >= MAX_WAITING || this.queue.some((next) => next.sound === sound)) return;
    this.queue.push({ sound, askedAt: performance.now() });
    if (!this.timer) this.next();
  }

  /** Forget everything else, for news that leaves nothing more to say. */
  public announceLast(line: string): void {
    this.stop();
    this.announce(line);
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
  }

  private next(): void {
    this.timer = null;
    const line = this.queue.shift();
    if (!line) return;
    const isNews = performance.now() - line.askedAt < MAX_WAIT_MS;
    // The sound may refuse because it was played a moment ago
    const seconds = isNews ? AudioManager.play(line.sound) : 0;
    this.timer = setTimeout(() => this.next(), seconds > 0 ? seconds * 1000 + PAUSE_MS : 0);
  }
}
