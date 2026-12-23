import { useEffect } from 'react';
import { findMap } from '@/data/maps';
import { initializeDefinitions } from '@/engine/definitions/bootstrap';
import { getMatchModels } from '@/rendering/models/matchModels';
import { loadModels } from '@/rendering/models/ModelLibrary';
import { getPlayedRaces, useGameSetupStore } from '@/store/gameSetupStore';

/** Downloads what the match will need while players still make up their minds. */
export function usePreloadModels(): void {
  const races = useGameSetupStore(({ playerSlots }) =>
    [...new Set(getPlayedRaces(playerSlots))].sort().join()
  );
  const mapId = useGameSetupStore((state) => state.selectedMapId);
  useEffect(() => {
    let isCurrent = true;
    void initializeDefinitions().then(() => {
      if (isCurrent) void loadModels(getMatchModels(races.split(','), findMap(mapId) ?? null));
    });
    return () => {
      isCurrent = false;
    };
  }, [races, mapId]);
}
