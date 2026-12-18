#!/usr/bin/env node
// Cuts the places TEST FIXTURE from the real gazetteer (data/places, built by
// pipeline/places/build.sh): the 440 most important places (rank 1: cities,
// the highest peaks, the main rivers and airports), unchanged, so search and
// place labels have real data to work on in the end-to-end stack.
//
//   node e2e/fixtures/build-places.mjs
//
// Writes e2e/fixtures/mapdata/places/{places.ndjson.gz,manifest.json}.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const IN = join(REPO, 'data/places');
const OUT = join(REPO, 'e2e/fixtures/mapdata/places');
const MAX_RANK = 1;

const source = JSON.parse(readFileSync(join(IN, 'manifest.json'), 'utf8'));
const lines = gunzipSync(readFileSync(join(IN, source.file)))
  .toString('utf8')
  .split('\n')
  .filter((line) => line !== '');
const kept = lines.filter((line) => JSON.parse(line).rank <= MAX_RANK);

const body = gzipSync(Buffer.from(kept.join('\n') + '\n'), { level: 9, mtime: 0 });
const sha256 = createHash('sha256').update(body).digest('hex');
const kinds = {};
for (const line of kept) {
  const { kind } = JSON.parse(line);
  kinds[kind] = (kinds[kind] ?? 0) + 1;
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'places.ndjson.gz'), body);
writeFileSync(
  join(OUT, 'manifest.json'),
  JSON.stringify(
    {
      ...source,
      title: `${source.title} (TEST FIXTURE: rank ${MAX_RANK} only)`,
      version: sha256.slice(0, 12),
      sha256,
      records: kept.length,
      kinds,
    },
    null,
    2,
  ) + '\n',
);
console.log(`places fixture: ${kept.length} of ${lines.length} records`);
