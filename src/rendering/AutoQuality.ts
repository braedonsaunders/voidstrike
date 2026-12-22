import type { GraphicsPresetName } from '@/data/graphicsSettings';

/** Everyone should see about 60, also in battle. */
const TOO_SLOW_FPS = 48;
const SECONDS_TOO_SLOW = 4;
/** The first seconds after a start or a change of settings are always slower. */
const SETTLING_SECONDS = 6;

const NEXT_LOWER: Partial<Record<GraphicsPresetName, GraphicsPresetName>> = {
  ultra: 'high',
  high: 'medium',
  medium: 'low',
};

/**
 * Finds graphics settings a machine can handle, for players who never chose any.
 */
export class AutoQuality {
  private settling = SETTLING_SECONDS;
  private slowSeconds = 0;

  constructor(private preset: GraphicsPresetName) {}

  /**
   * Call once per second. Returns the preset to switch to, or null to leave
   * things as they are.
   */
  public measure(fps: number, currentPreset: GraphicsPresetName | null): GraphicsPresetName | null {
    // Somebody changed the settings, so they know what they want
    if (currentPreset !== this.preset) return null;

    if (this.settling > 0) {
      this.settling--;
      return null;
    }
    this.slowSeconds = fps < TOO_SLOW_FPS ? this.slowSeconds + 1 : 0;
    const lower = NEXT_LOWER[this.preset];
    if (this.slowSeconds < SECONDS_TOO_SLOW || !lower) return null;

    this.preset = lower;
    this.settling = SETTLING_SECONDS;
    this.slowSeconds = 0;
    return lower;
  }
}
