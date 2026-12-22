import type { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { VISION_UNEXPLORED, VISION_VISIBLE } from '@/engine/systems/VisionSystem';

const UNEXPLORED_ALPHA = 235;
const EXPLORED_ALPHA = 105;

/** Keeps a small canvas with the fog of war, redrawn only when the fog changes. */
export class MinimapFog {
  private readonly canvas = document.createElement('canvas');
  private version = -1;

  public getImage(world: RenderStateWorldAdapter): HTMLCanvasElement | null {
    const fog = world.getFog();
    if (!fog) return null;
    if (fog.version === this.version) return this.canvas;
    this.version = fog.version;

    const { cells, gridWidth } = fog;
    const gridHeight = cells.length / gridWidth;
    if (this.canvas.width !== gridWidth || this.canvas.height !== gridHeight) {
      this.canvas.width = gridWidth;
      this.canvas.height = gridHeight;
    }
    const context = this.canvas.getContext('2d')!;
    const image = context.createImageData(gridWidth, gridHeight);
    for (let i = 0; i < cells.length; i++) {
      image.data[i * 4 + 3] =
        cells[i] === VISION_VISIBLE
          ? 0
          : cells[i] === VISION_UNEXPLORED
            ? UNEXPLORED_ALPHA
            : EXPLORED_ALPHA;
    }
    context.putImageData(image, 0, 0);
    return this.canvas;
  }
}
