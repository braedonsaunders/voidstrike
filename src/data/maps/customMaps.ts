/**
 * Maps made in the editor: saved in this browser, or received from the host of
 * a multiplayer lobby.
 */

import { create } from 'zustand';
import { getLargeData, setLargeData } from '@/utils/storage';
import { getMapById } from './json';
import type { MapData } from './MapTypes';
import { validateMapJson, type MapJson } from './schema/MapJsonSchema';
import { jsonToMapData } from './serialization/deserialize';
import { mapDataToJson } from './serialization/serialize';

const STORAGE_KEY = 'voidstrike_custom_maps';

interface CustomMapState {
  isLoaded: boolean;
  /** Maps saved in this browser, most recently saved first. */
  saved: MapData[];
  /** Maps other players shared for this session. */
  shared: MapData[];

  load: () => Promise<void>;
  save: (map: MapData) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Accept a map from another player. Throws when it is not a valid map. */
  receive: (json: unknown) => void;
}

let loading: Promise<void> | null = null;

export const useCustomMaps = create<CustomMapState>((set, get) => {
  const store = async (saved: MapData[]): Promise<void> => {
    const result = await setLargeData(STORAGE_KEY, saved.map(mapDataToJson));
    if (!result.success) {
      throw new Error(
        result.error === 'quota_exceeded'
          ? 'This browser is out of storage. Delete a saved map and try again.'
          : 'The map could not be saved in this browser.'
      );
    }
    set({ saved });
  };

  return {
    isLoaded: false,
    saved: [],
    shared: [],

    load: () =>
      (loading ??= getLargeData<MapJson[]>(STORAGE_KEY).then(({ data }) => {
        set({ isLoaded: true, saved: (data ?? []).filter(validateMapJson).map(jsonToMapData) });
      })),

    save: async (map) => {
      await get().load();
      await store([map, ...get().saved.filter(({ id }) => id !== map.id)]);
    },

    remove: async (id) => {
      await get().load();
      await store(get().saved.filter((map) => map.id !== id));
    },

    receive: (json) => {
      if (!validateMapJson(json)) throw new Error('Received an invalid map');
      const map = jsonToMapData(json);
      set({ shared: [map, ...get().shared.filter(({ id }) => id !== map.id)] });
    },
  };
});

/** Find a map by id, wherever it came from. */
export function findMap(id: string): MapData | undefined {
  const { saved, shared } = useCustomMaps.getState();
  return getMapById(id) ?? [...shared, ...saved].find((map) => map.id === id);
}

export function isBuiltInMap(id: string): boolean {
  return getMapById(id) !== undefined;
}
