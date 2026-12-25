import type { PilotController } from './PilotController';

let current: PilotController | null = null;

export function setPilotController(controller: PilotController | null): void {
  current = controller;
}

/** For buttons and keys that let somebody jump into a unit. Null while no match is on. */
export const getPilotController = (): PilotController | null => current;
