import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { pilotBody, pilotReadout, usePilotStore } from '@/store/pilotStore';
import { AudioManager } from './AudioManager';

interface Engine {
  /** Pitch at rest and at full speed, compared to the recording. */
  slow: number;
  fast: number;
  volume: number;
  /** Shifts up on the way to full speed, and drops back every time. */
  gears?: number;
  /** Heard when it slides over the ground. */
  skids?: boolean;
}

/** Each has a recording of its own, `engine_<unit>`. Large ones hardly change their pitch. */
const small = (volume = 0.75): Engine => ({ slow: 0.72, fast: 1.35, volume });
const large = (volume = 0.9): Engine => ({ slow: 0.85, fast: 1.12, volume });

const ENGINES: Record<string, Engine> = {
  scorcher: { slow: 0.6, fast: 1.3, gears: 4, volume: 0.75, skids: true },
  devastator: { slow: 0.72, fast: 1.25, gears: 3, volume: 1, skids: true },
  lancer: small(),
  monolith: large(),
  mariner: small(),
  stingray: small(0.7),
  corsair: large(0.8),
  leviathan: large(),
  hunter: large(0.7),
  kraken: small(0.85),
  skimmer: small(0.7),
  prism: large(0.75),
  citadel: large(),
  lifter: small(0.7),
  valkyrie: small(0.7),
  specter: small(0.7),
  overseer: small(0.5),
  wisp: small(0.45),
  seraph: small(0.7),
  eclipse: large(0.85),
  dreadnought: large(),
  halo: large(),
  empyrean: large(),
};

const INTERVAL_MS = 33;
const SKID = 'vehicle_skid';
/** How much of its range each gear drops back when the next one takes over. */
const GEAR_DROP = 0.62;
const REVS_PER_UPDATE = 0.22;
const LOUD_PER_UPDATE = 0.15;

/** The engine of whatever somebody drives, higher and louder the more it has to do. */
export class EngineSound {
  private timer: ReturnType<typeof setInterval> | null = null;
  private engine: Engine | null = null;
  private sound = '';
  private revs = 0;
  private loudness = 0;

  public start(unitId: string): void {
    this.stop();
    this.engine = ENGINES[unitId] ?? null;
    this.sound = `engine_${unitId}`;
    if (!this.engine) return;
    this.revs = this.loudness = 0;
    this.timer = setInterval(() => this.update(), INTERVAL_MS);
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.engine) AudioManager.stop(this.sound);
    AudioManager.stop(SKID);
    this.engine = null;
  }

  private update(): void {
    const { engine } = this;
    if (!engine) return;
    const { phase } = usePilotStore.getState();
    if (phase === 'dying' || phase === 'off') {
      this.stop();
      return;
    }
    const share = Math.min(1.5, pilotReadout.share);
    const effort = pilotReadout.throttle;
    this.revs += (getRevs(share, engine.gears ?? 1, effort) - this.revs) * REVS_PER_UPDATE;
    const loud = 0.34 + Math.min(1, share) * 0.36 + effort * 0.3;
    this.loudness += (loud - this.loudness) * LOUD_PER_UPDATE;
    const rate = engine.slow + (engine.fast - engine.slow) * this.revs;
    AudioManager.sustain(this.sound, this.loudness * engine.volume, rate);
    if (!engine.skids) return;
    const slip = pilotBody.isAirborne ? 0 : pilotBody.slip;
    if (slip > 0.03) AudioManager.sustain(SKID, slip, 0.85 + slip * 0.3);
    else AudioManager.stop(SKID);
  }
}

/** How fast the engine turns, with 0 for idle and 1 for all it has. */
function getRevs(share: number, gears: number, effort: number): number {
  const lift = effort * 0.12;
  if (gears <= 1 || share >= 1) return share + lift;
  const gear = Math.floor(share * gears);
  const within = share * gears - gear;
  const from = gear === 0 ? 0 : 1 - GEAR_DROP + gear * 0.05;
  return from + (0.95 - from) * within + lift;
}

/** What it sounds like when somebody gets out of the way. */
export function getDodgeSound(unitId: string): string {
  const isVehicle = unitId in ENGINES;
  return isVehicle ? `vehicle_boost_${UNIT_DEFINITIONS[unitId]?.faction}` : 'pilot_dodge';
}
