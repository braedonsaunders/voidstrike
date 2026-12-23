import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import type { MapData } from '@/data/maps';
import type { Building } from '@/engine/components/Building';
import type { Transform } from '@/engine/components/Transform';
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
const WORN = 2;
const CHANNELS = 4;
/** How far around a building the ground is trampled, in meters. */
const WORN_MARGIN = 1.7;
/** Of the ground that workers trample around crystals and geysers. */
const MINE_SIZE = 1.6;

interface Site {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * TerritoryLayer - Paints worn earth around buildings, the living growth of the Swarm onto the ground, and the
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
    this.pixels = new Uint8Array(map.width * map.height * CHANNELS);
    this.texture = new THREE.DataTexture(this.pixels, map.width, map.height);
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
    const sites = this.getSites();
    const signature =
      areas.map(({ id, radius }) => `${id}:${radius.toFixed(1)}`).join() +
      sites.map(({ id }) => id).join();
    if (signature === this.drawn) return;
    this.drawn = signature;
    this.pixels.fill(0);
    for (const area of areas) this.paint(area);
    for (const site of sites) this.wearDown(site);
    this.texture.needsUpdate = true;
    this.environment.setTerritory(areas.length + sites.length > 0 ? this.texture : null);
  }

  /**
   * Where the ground is worn: around mines and below buildings, except those of the
   * Swarm, which have their own ground around them.
   */
  private getSites(): Site[] {
    const mines = this.world.getEntitiesWith('Resource', 'Transform').map((entity) => {
      const { x, y } = entity.get<Transform>('Transform')!;
      return { id: entity.id, x, y, width: MINE_SIZE, height: MINE_SIZE };
    });
    const buildings = this.world.getEntitiesWith('Building', 'Transform').flatMap((entity) => {
      const { buildingId, state, width, height } = entity.get<Building>('Building')!;
      const { x, y } = entity.get<Transform>('Transform')!;
      const isOnGround = state !== 'flying' && state !== 'waiting_for_worker';
      const isGrown = BUILDING_DEFINITIONS[buildingId]?.faction === 'swarm';
      return isOnGround && !isGrown ? [{ id: entity.id, x, y, width, height }] : [];
    });
    return [...buildings, ...mines];
  }

  private wearDown({ x, y, width, height }: Site): void {
    const { map, pixels } = this;
    const [reachX, reachY] = [width / 2 + WORN_MARGIN, height / 2 + WORN_MARGIN];
    for (let row = Math.floor(y - reachY); row <= y + reachY; row++) {
      for (let column = Math.floor(x - reachX); column <= x + reachX; column++) {
        if (row < 0 || column < 0 || row >= map.height || column >= map.width) continue;
        const outX = Math.max(0, Math.abs(column + 0.5 - x) - width / 2);
        const outY = Math.max(0, Math.abs(row + 0.5 - y) - height / 2);
        const share = Math.max(0, 1 - Math.hypot(outX, outY) / WORN_MARGIN);
        const offset = (row * map.width + column) * CHANNELS + WORN;
        pixels[offset] = Math.max(pixels[offset], share * 255);
      }
    }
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
        const pixel = (row * width + column) * CHANNELS + channel;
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
