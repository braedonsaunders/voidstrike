import * as THREE from 'three/webgpu';
import type { BiomeType } from './Biomes';
import { createTextureLoader } from './textureLoader';

/** What the layers of the ground textures show. */
export const GROUND_LAYER = { ground: 0, patches: 1, slope: 2, cliff: 3, platform: 4 } as const;

/** Scans of all materials of a biome, as the layers of two textures. */
export interface GroundTextures {
  /** Color, and height in the alpha channel. */
  color: THREE.Texture;
  /** Normal, and roughness in the alpha channel. */
  surface: THREE.Texture;
}

let loaded: { biome: BiomeType; textures: GroundTextures } | null = null;

/** Has to be done before a map with this biome is drawn. */
export async function loadGroundTextures(biome: BiomeType): Promise<void> {
  if (loaded?.biome === biome) return;
  const loader = await createTextureLoader();
  const load = async (name: string): Promise<THREE.Texture> => {
    const texture = await loader.loadAsync(`/textures/ground/${biome}_${name}.ktx2`);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  };
  const [color, surface] = await Promise.all([load('color'), load('normal')]);
  loader.dispose();
  loaded?.textures.color.dispose();
  loaded?.textures.surface.dispose();
  loaded = { biome, textures: { color, surface } };
}

export function getGroundTextures(biome: BiomeType): GroundTextures {
  if (loaded?.biome !== biome) throw new Error(`The ground of ${biome} has not been loaded`);
  return loaded.textures;
}
