/** How a unit is put together from models, which depends on what it is doing at the time. */
export interface UnitLook {
  /** Differs whenever something else has to be drawn. */
  id: string;
  modelId: string;
  scale: number;
  /** How far above its usual place the model is, in meters. */
  raise: number;
  /** Nose up, in radians. */
  pitch: number;
  /** Stays where it stands and only turns its turret. */
  isDugIn?: boolean;
  /** Where a pair of guns ends, in meters: ahead of the middle, above the ground, to each side. */
  muzzles?: { ahead: number; up: number; aside: number };
  /** Walks below the model. Only what is lower than `upTo` meters is drawn of these. */
  legs?: { modelId: string; scale: number; upTo: number };
}

const usual = (modelId: string): UnitLook => ({
  id: modelId,
  modelId,
  scale: 1,
  raise: 0,
  pitch: 0,
});

/** What to tell about guests who only stay for a while. */
export const VISITOR_TEXTS: Readonly<Record<string, { name: string; description: string }>> = {
  fabricator: {
    name: 'Mining Drone',
    description: 'Gathers four times as much as a worker, and leaves when its time is up.',
  },
};

/** Those guests, by the unit they are. */
const VISITORS: Record<string, UnitLook> = {
  fabricator: { ...usual('overseer'), id: 'mining_drone', scale: 1.05, raise: 2 },
};

const MODES: Record<string, UnitLook> = {
  payload: { ...usual('colossus_payload'), muzzles: { ahead: 1.65, up: 3.1, aside: 0.51 } },
  siege: { ...usual('devastator_siege'), isDugIn: true },
  assault: {
    ...usual('valkyrie'),
    id: 'valkyrie_assault',
    scale: 0.82,
    raise: 1.25,
    legs: { modelId: 'colossus', scale: 0.72, upTo: 1.45 },
  },
  inferno: {
    ...usual('scorcher'),
    id: 'scorcher_inferno',
    scale: 0.85,
    raise: 1,
    pitch: 0.32,
    legs: { modelId: 'colossus', scale: 0.66, upTo: 1.25 },
  },
};

const known = new Map<string, UnitLook>();

export function getUnitLook(unit: {
  unitId: string;
  currentMode?: string;
  timeLeft?: number | null;
}): UnitLook {
  const { unitId, currentMode, timeLeft } = unit;
  const special =
    MODES[currentMode ?? ''] ?? (typeof timeLeft === 'number' ? VISITORS[unitId] : undefined);
  if (special) return special;
  let look = known.get(unitId);
  if (!look) {
    look = usual(unitId);
    known.set(unitId, look);
  }
  return look;
}

/** What has to be loaded besides the model a unit is named after. */
export function getExtraModels(unitId: string, modes: readonly { id: string }[] = []): string[] {
  const looks = [VISITORS[unitId], ...modes.map(({ id }) => MODES[id])].filter(Boolean);
  return looks.flatMap(({ modelId, legs }) => (legs ? [modelId, legs.modelId] : [modelId]));
}
