import type { GraphicsPresetName } from '@/data/graphicsSettings';
import type { Stamina } from './FramePacer';

/** What drawing costs, measured over a second. */
export interface Workload {
  fps: number;
  /** How much of the time the graphics chip was busy, 0-1. Null where nobody can tell. */
  gpu: number | null;
  /** Laptops on their own battery should last, and those without a fan stay cool. */
  isFrugal: boolean;
}

/**
 * A chip that is busy nearly all of the time gets hot and loud, however well the game runs.
 * There also has to be something left for the next battle.
 */
const TOO_BUSY = 0.75;
const TOO_BUSY_FRUGAL = 0.55;
/** With so little to do, a better picture costs nothing that anybody would notice. */
const HARDLY_BUSY = 0.2;
/** Where the load is unknown, only the speed tells. */
const TOO_SLOW_FPS: Record<GraphicsPresetName, number> = {
  ultra: 48,
  high: 48,
  medium: 40,
  low: 0,
};
/** Nobody can play like this, so there is no need to be sure. */
const UNPLAYABLE_FPS = 22;

/** Something else may be keeping the machine busy for a moment. */
const SECONDS_TOO_MUCH = 6;
const SECONDS_UNPLAYABLE = 2;
const SECONDS_TOO_LITTLE = 20;
/** The first seconds after a start or a change of settings are always slower. */
const SETTLING_SECONDS = 4;

const ORDER: readonly GraphicsPresetName[] = ['low', 'medium', 'high', 'ultra'];
/** Ultra is for those who ask for it. */
const HIGHEST = ORDER.indexOf('high');

/** Finds graphics settings that a machine can handle with ease, for players who never chose any. */
export class AutoQuality {
  private settling = SETTLING_SECONDS;
  private strained = 0;
  private bored = 0;
  /** What turned out to be too much, so that it does not go up and down forever. */
  private ceiling = HIGHEST;
  private stamina: Stamina = 'usual';

  constructor(private preset: GraphicsPresetName) {}

  /** How many frames per second to ask for. */
  public getStamina(): Stamina {
    return this.stamina;
  }

  /**
   * Call once per second. Returns the preset to switch to, or null to leave
   * things as they are.
   */
  public measure(
    { fps, gpu, isFrugal }: Workload,
    currentPreset: GraphicsPresetName | null
  ): GraphicsPresetName | null {
    // Somebody changed the settings, so they know what they want
    if (currentPreset !== this.preset) return null;
    if (this.settling > 0) {
      this.settling--;
      return null;
    }

    const isTooMuch =
      gpu === null
        ? fps < TOO_SLOW_FPS[this.preset]
        : gpu > (isFrugal ? TOO_BUSY_FRUGAL : TOO_BUSY);
    this.strained = isTooMuch ? this.strained + 1 : 0;
    this.bored = gpu !== null && gpu < HARDLY_BUSY ? this.bored + 1 : 0;

    const level = ORDER.indexOf(this.preset);
    const patience = fps < UNPLAYABLE_FPS ? SECONDS_UNPLAYABLE : SECONDS_TOO_MUCH;
    if (this.strained >= patience) {
      if (this.stamina === 'strong') return this.settle('usual');
      if (level > 0) {
        this.ceiling = level - 1;
        return this.change(level - 1);
      }
      return this.settle('tired');
    }
    if (this.bored >= SECONDS_TOO_LITTLE) {
      if (this.stamina === 'tired') return this.settle('usual');
      if (level < this.ceiling) return this.change(level + 1);
      if (!isFrugal) return this.settle('strong');
    }
    return null;
  }

  private change(level: number): GraphicsPresetName {
    this.preset = ORDER[level];
    this.settle(this.stamina);
    return this.preset;
  }

  private settle(stamina: Stamina): null {
    this.stamina = stamina;
    this.settling = SETTLING_SECONDS;
    this.strained = 0;
    this.bored = 0;
    return null;
  }
}
