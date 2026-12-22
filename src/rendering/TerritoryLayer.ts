import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import type { MapData } from '@/data/maps';
import type { Building } from '@/engine/components/Building';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { TerritoryArea } from '@/engine/systems/TerritorySystem';
import { getLocalPlayerId, isSpectatorMode } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import type { EnvironmentManager } from './EnvironmentManager';

const REFRESH_SECONDS = 0.2;
/** Meters over which an area fades out towards its edge. */
const EDGE = 3;
/** Channels of the picture. */
const GROWTH = 0;
const POWER = 1;

/**
 * TerritoryLayer - Paints the living growth of the Swarm onto the ground, and the
 * power fields of the Synthesis while they matter: when placing something that
 * needs one, or with a building selected that makes one.
 */
export class TerritoryLayer {
  private readonly pixels: Uint8Array;
  private readonly texture: THREE.DataTexture;
  private secondsUntilRefresh = 0;
  private drawn = '';

  constructor(
    private readonly map: MapData,
    private readonly environment: EnvironmentManager,
    private readonly world: IWorldProvider,
    private readonly getAreas: () => readonly TerritoryArea[]
  ) {
    this.pixels = new Uint8Array(map.width * map.height * 2);
    this.texture = new THREE.DataTexture(this.pixels, map.width, map.height, THREE.RGFormat);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.unpackAlignment = 1;
  }

  public update(deltaSeconds: number): void {
    this.secondsUntilRefresh -= deltaSeconds;
    if (this.secondsUntilRefresh > 0) return;
    this.secondsUntilRefresh = REFRESH_SECONDS;

    const isPowerShown = this.isPowerShown();
    const owner = getLocalPlayerId();
    const areas = this.getAreas().filter(
      ({ kind, playerId }) =>
        kind === 'growth' || (isPowerShown && (playerId === owner || isSpectatorMode()))
    );
    const signature = areas.map(({ id, radius }) => `${id}:${radius.toFixed(1)}`).join();
    if (signature === this.drawn) return;
    this.drawn = signature;
    this.pixels.fill(0);
    for (const area of areas) this.paint(area);
    this.texture.needsUpdate = true;
    this.environment.setTerritory(areas.length > 0 ? this.texture : null);
  }

  private isPowerShown(): boolean {
    const { buildingType, selectedUnits } = useGameStore.getState();
    if (buildingType) return usesPower(buildingType);
    return selectedUnits.some((id) => {
      const building = this.world.getEntity(id)?.get<Building>('Building');
      return building !== undefined && usesPower(building.buildingId);
    });
  }

  private paint({ kind, x, y, radius }: TerritoryArea): void {
    const { width, height } = this.map;
    const channel = kind === 'growth' ? GROWTH : POWER;
    const top = Math.max(0, Math.floor(y - radius));
    const bottom = Math.min(height - 1, Math.ceil(y + radius));
    const left = Math.max(0, Math.floor(x - radius));
    const right = Math.min(width - 1, Math.ceil(x + radius));
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        if (this.map.terrain[row][column].terrain === 'unwalkable') continue;
        const distance = Math.hypot(column + 0.5 - x, row + 0.5 - y);
        const depth = THREE.MathUtils.clamp((radius - distance) / EDGE, 0, 1) * 255;
        const pixel = (row * width + column) * 2 + channel;
        if (depth > this.pixels[pixel]) this.pixels[pixel] = depth;
      }
    }
  }

  public dispose(): void {
    this.environment.setTerritory(null);
    this.texture.dispose();
  }
}

function usesPower(buildingId: string): boolean {
  const definition = BUILDING_DEFINITIONS[buildingId];
  return definition?.needsTerritory === 'power' || definition?.territory?.kind === 'power';
}
