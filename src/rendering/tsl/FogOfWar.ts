/**
 * TSL Fog of War - Vision texture for the fog of war post-processing pass.
 *
 * Turns the vision grid published by the simulation into a texture and fades
 * cells in and out so that the fog moves smoothly between updates.
 */

import * as THREE from 'three/webgpu';
import type { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { VISION_CELL_SIZE, VISION_UNEXPLORED, VISION_VISIBLE } from '@/engine/systems/VisionSystem';
import { isSpectatorMode } from '@/store/gameSetupStore';

/** Time for a cell to fade most of the way to its new state. */
const FADE_TIME_CONSTANT_MS = 180;
/** A fade closer to its target than this is finished. */
const FADE_EPSILON = 0.004;

export interface TSLFogOfWarConfig {
  mapWidth: number;
  mapHeight: number;
}

export class TSLFogOfWar {
  private readonly texture: THREE.DataTexture;
  /** RGBA per cell: explored, visible, rate of change, faded visibility. */
  private readonly pixels: Uint8Array;
  private readonly faded: Float32Array;
  private shownVersion = -1;
  private isFading = false;
  private enabled = true;
  private hasFog = true;

  constructor(config: TSLFogOfWarConfig) {
    const width = Math.ceil(config.mapWidth / VISION_CELL_SIZE);
    const height = Math.ceil(config.mapHeight / VISION_CELL_SIZE);
    this.pixels = new Uint8Array(width * height * 4);
    this.faded = new Float32Array(width * height);

    this.texture = new THREE.DataTexture(this.pixels, width, height, THREE.RGBAFormat);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  public update(world: RenderStateWorldAdapter, deltaTimeMs: number): void {
    const fog = world.getFog();
    this.hasFog = fog !== null;
    if (!this.isShown() || !fog || fog.cells.length !== this.faded.length) return;
    // Nothing to do, nor to upload, while the fog stands still
    if (fog.version === this.shownVersion && !this.isFading) return;
    this.shownVersion = fog.version;

    const { pixels, faded } = this;
    const step = 1 - Math.exp(-deltaTimeMs / FADE_TIME_CONSTANT_MS);
    let isFading = false;
    for (let i = 0, p = 0; i < faded.length; i++, p += 4) {
      const state = fog.cells[i];
      const target = state === VISION_VISIBLE ? 1 : 0;
      const difference = target - faded[i];
      if (Math.abs(difference) > FADE_EPSILON) {
        faded[i] += difference * step;
        isFading = true;
      } else {
        faded[i] = target;
      }
      pixels[p] = state === VISION_UNEXPLORED ? 0 : 255;
      pixels[p + 1] = target * 255;
      pixels[p + 2] = 127.5 + difference * 127.5;
      pixels[p + 3] = faded[i] * 255;
    }
    this.isFading = isFading;
    this.texture.needsUpdate = true;
  }

  private isShown(): boolean {
    return this.enabled && this.hasFog && !isSpectatorMode();
  }

  /** The vision texture, or null when the whole map should be visible. */
  public getVisionTexture(): THREE.Texture | null {
    return this.isShown() ? this.texture : null;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
