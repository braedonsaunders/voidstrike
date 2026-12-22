import { DEFAULT_RACE, isRace } from '@/data/races';
import { useGameSetupStore } from '@/store/gameSetupStore';

/** The race whose console the player sees. Whoever only watches gets the default one. */
export function useConsoleRace(): string {
  const race = useGameSetupStore(
    ({ playerSlots, localPlayerId }) => playerSlots.find(({ id }) => id === localPlayerId)?.faction
  );
  return isRace(race) ? race : DEFAULT_RACE;
}
