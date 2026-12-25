import { MODELS } from '@/data/models';
import type { Terrain } from '../Terrain';

/** Water this deep, in meters, is enough for the lower part of a hull to be in it. */
const ENOUGH = 0.7;

/** How far above the ground something is. What swims lies on the beach once it has left the water. */
export function getHover(terrain: Terrain, modelId: string, x: number, y: number): number {
  const hover = MODELS[modelId]?.hover ?? 0;
  if (hover >= 0) return hover;
  return hover * Math.min(1, terrain.getWaterDepth(x, y) / ENOUGH);
}
