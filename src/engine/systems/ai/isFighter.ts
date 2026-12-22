import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { Unit } from '../../components/Unit';

/** Whether a unit goes along when the AI sends its army somewhere. */
export function isFighter({ isWorker, unitId }: Unit): boolean {
  return !isWorker && !UNIT_DEFINITIONS[unitId]?.staysHome;
}
