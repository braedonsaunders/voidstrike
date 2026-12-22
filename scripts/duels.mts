/**
 * Lets equally expensive groups of units fight and prints what is left of them.
 *
 * Usage: npx tsx scripts/duels.mts <race> <race> [budget]
 *
 * Rows are the first race. 60 means it won with 60% of its army, -60 that it lost
 * and the other side kept that much.
 */

import { Health } from '../src/engine/components/Health';
import type { Entity } from '../src/engine/ecs/Entity';
import type { UnitDefinition } from '../src/engine/components/unit/types';
import { UNIT_DEFINITIONS } from '../src/data/units/dominion';
import { createSandbox } from '../tests/simulation/headlessMatch';

const [, , first = 'dominion', second = 'swarm', budget = '1200'] = process.argv;
const PLASMA_VALUE = 1.5;
const MAX_SECONDS = 90;

const price = ({ mineralCost, plasmaCost, broodSize = 1 }: UnitDefinition): number =>
  (mineralCost + plasmaCost * PLASMA_VALUE) / broodSize;

const fighters = (faction: string): UnitDefinition[] =>
  Object.values(UNIT_DEFINITIONS).filter(
    (unit) => unit.faction === faction && !unit.isWorker && !unit.isNaval && unit.attackDamage > 0
  );

async function duel(a: UnitDefinition, b: UnitDefinition): Promise<number | null> {
  const canHit = (from: UnitDefinition, to: UnitDefinition): boolean =>
    to.isFlying ? from.canAttackAir === true : from.canAttackGround !== false;
  if (!canHit(a, b) && !canHit(b, a)) return null;

  const { spawnUnit, order, seconds, arena } = await createSandbox();
  const line = (unit: UnitDefinition, player: string, x: number): Entity[] => {
    const count = Math.max(1, Math.round(Number(budget) / price(unit)));
    const spacing = Math.min(1.6, 18 / count);
    return Array.from({ length: count }, (_, i) =>
      spawnUnit(unit.id, player, x, (i - (count - 1) / 2) * spacing)
    );
  };
  const armies = [line(a, 'player1', -8), line(b, 'player2', 8)];
  const health = (army: Entity[]): number =>
    army.reduce((sum, entity) => {
      const body = entity.get<Health>('Health');
      return sum + (body && !body.isDead() ? Math.max(0, body.getTotalHealthPercent()) : 0);
    }, 0) / army.length;

  for (let second = 0; second < MAX_SECONDS; second++) {
    if (second % 3 === 0) {
      armies.forEach((army, index) => {
        const entityIds = army.filter((e) => !e.get<Health>('Health')?.isDead()).map((e) => e.id);
        const targetPosition = { x: arena.x + (index === 0 ? 8 : -8), y: arena.y };
        order(`player${index + 1}`, { type: 'ATTACK_MOVE', entityIds, targetPosition });
      });
    }
    seconds(1);
    if (health(armies[0]) === 0 || health(armies[1]) === 0) break;
  }
  return Math.round((health(armies[0]) - health(armies[1])) * 100);
}

const [rows, columns] = [fighters(first), fighters(second)];
const cell = (value: unknown): string => String(value).slice(0, 7).padStart(8);
console.log(cell(''), columns.map(({ id }) => cell(id)).join(''));
for (const row of rows) {
  const results: (number | null)[] = [];
  for (const column of columns) results.push(await duel(row, column));
  const known = results.filter((value): value is number => value !== null);
  const average = known.reduce((sum, value) => sum + value, 0) / Math.max(1, known.length);
  console.log(
    row.id.padEnd(9).slice(0, 9),
    results.map((value) => cell(value ?? '-')).join(''),
    ` avg ${average.toFixed(0)}`
  );
}
process.exit(0);
