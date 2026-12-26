/**
 * Gives every model file a version, which becomes part of its address. Without it, a browser
 * that knows an older file would combine it with newer code: `npm run model-versions`
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { MODELS } from '../src/data/models';

const versions = Object.fromEntries(
  Object.entries(MODELS).map(([id, { kind }]) => {
    const file = readFileSync(`public/models/${kind}/${id}.glb`);
    return [id, createHash('sha256').update(file).digest('hex').slice(0, 8)];
  })
);
writeFileSync('src/data/modelVersions.json', `${JSON.stringify(versions, null, 2)}\n`);
