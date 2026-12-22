/**
 * Check every bundled map for problems that would break a match.
 *
 * Usage: npm run validate-maps
 */

import { getAllMaps } from '../src/data/maps/json';
import { findMapProblems } from '../src/data/maps/validation';

let errorCount = 0;
for (const map of getAllMaps()) {
  if (map.isSpecialMode) continue;
  const problems = await findMapProblems(map);
  const errors = problems.filter(({ severity }) => severity === 'error');
  errorCount += errors.length;
  console.log(`${errors.length === 0 ? 'OK  ' : 'FAIL'} ${map.name} (${map.width}x${map.height})`);
  for (const { severity, message, x, y } of problems) {
    console.log(`     ${severity}: ${message} at (${x.toFixed(0)}, ${y.toFixed(0)})`);
  }
}
process.exit(errorCount > 0 ? 1 : 0);
