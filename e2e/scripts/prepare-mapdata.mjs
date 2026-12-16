#!/usr/bin/env node
// Assembles the map data directory the end-to-end stack mounts:
//   e2e/fixtures/mapdata  (committed TEST FIXTURE)  ->  e2e/.mapdata  (git-ignored)
// and fills in what is not worth committing: an empty glyph file for every
// font range the fixture leaves out. tileserver-gl answers 500 for a tile whose
// label needs a range file that does not exist; with an empty range the label
// is drawn without those characters, which is fine for a fixture.
//
//   node e2e/scripts/prepare-mapdata.mjs
//
// Safe to run again: the target is rebuilt from scratch each time.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SOURCE = join(E2E, 'fixtures/mapdata');
const TARGET = join(E2E, '.mapdata');

if (!existsSync(join(SOURCE, 'terrain/tiles/mesh/layer.json'))) {
  console.error(`no fixture at ${SOURCE}`);
  process.exit(1);
}

rmSync(TARGET, { recursive: true, force: true });
mkdirSync(TARGET, { recursive: true });
cpSync(SOURCE, TARGET, { recursive: true });

/** Length-delimited protobuf field with a one-byte tag and a length below 128. */
function field(tag, bytes) {
  if (bytes.length > 127) throw new Error('field too long for this encoder');
  return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
}

/**
 * An empty glyph range in the format MapLibre reads (glyphs.proto):
 * glyphs { stacks = 1 { name = 1, range = 2 } } with no glyph entries.
 */
function emptyRange(stack, range) {
  return field(
    0x0a,
    Buffer.concat([field(0x0a, Buffer.from(stack)), field(0x12, Buffer.from(range))]),
  );
}

const fonts = join(TARGET, 'tiles/fonts');
let added = 0;
for (const entry of readdirSync(fonts, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (let start = 0; start < 65_536; start += 256) {
    const range = `${start}-${start + 255}`;
    const path = join(fonts, entry.name, `${range}.pbf`);
    if (existsSync(path)) continue;
    writeFileSync(path, emptyRange(entry.name, range));
    added += 1;
  }
}
console.log(`map data fixture ready at ${TARGET} (${added} empty glyph ranges added)`);
