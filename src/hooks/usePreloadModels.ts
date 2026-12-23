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
    const load = async (): Promise<void> => {
      await initializeDefinitions();
      if (!isCurrent) return;
      const { opening, later } = getMatchModels(races.split(','), findMap(mapId) ?? null);
      await loadModels(opening);
      // Somebody who is still choosing may not want these
      if (isCurrent) await loadModels(later);
    };
    void load();
    return () => {
      isCurrent = false;
    };
  }, [races, mapId]);
}
