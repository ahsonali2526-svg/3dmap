#!/usr/bin/env node
// The basemap version: one short fingerprint of everything that decides what a
// Streets or Dark tile looks like.
//
//   styles/*.json, config.json      the drawing rules (full contents)
//   <data>/sprites/*                icons (full contents)
//   <data>/fonts/**                 glyph files (names and sizes)
//   <data>/<name>.pmtiles           the vector tiles named in config.json
//                                   (size and the first 16 KiB: the PMTiles
//                                   header and root directory, which change
//                                   whenever the archive is rebuilt)
//
// It is the {version} in /tiles/basemap/{version}/{style}/{z}/{x}/{y}, and ONE
// function computes it for the three parties that must agree:
//
//   the renderer   (start-renderer.sh) serves a style only under the
//                  fingerprint of the files it has actually loaded, and
//                  restarts itself when they change;
//   the manifest   (pipeline/osm/06-manifest.sh) publishes it to the API;
//   the test stack (e2e/scripts/prepare-mapdata.mjs).
//
// So a tile address always names the exact inputs the picture was drawn from:
// a renderer that has not picked up a new style or new data cannot answer for
// the new version (it answers 404), and an address with any other version is
// never drawn or cached.
//
//   node fingerprint.mjs --styles DIR --config FILE --data DIR
//       prints the fingerprint (12 hex digits)
//   node fingerprint.mjs ... --write-config OUT
//       also writes the renderer's config with every style id suffixed
//       "-<fingerprint>"
//
// Node standard library only: it runs inside the tileserver-gl image.

import { createHash } from 'node:crypto';
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FINGERPRINT_LENGTH = 12;
export const FINGERPRINT_PATTERN = /^[0-9a-f]{12}$/;

const PMTILES_HEAD_BYTES = 16_384;

function sorted(names) {
  // Plain code-unit order: the same on every machine, whatever its locale.
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function head(path, bytes) {
  const buffer = Buffer.alloc(bytes);
  const fd = openSync(path, 'r');
  try {
    const read = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/**
 * Throws when something the renderer needs is missing (the caller then waits
 * for the data to be built).
 */
export function fingerprint({ stylesDir, configFile, dataDir }) {
  const hash = createHash('sha256');
  const add = (label, bytes) => {
    hash.update(`${label}\0${bytes.length}\0`);
    hash.update(bytes);
  };

  const configBytes = readFileSync(configFile);
  add('config', configBytes);
  const config = JSON.parse(configBytes.toString('utf8'));

  for (const name of sorted(readdirSync(stylesDir).filter((file) => file.endsWith('.json')))) {
    add(`style/${name}`, readFileSync(join(stylesDir, name)));
  }

  const sprites = join(dataDir, 'sprites');
  for (const name of sorted(readdirSync(sprites))) {
    add(`sprite/${name}`, readFileSync(join(sprites, name)));
  }

  const fonts = join(dataDir, 'fonts');
  const listing = sorted(
    walk(fonts).map(
      (path) => `${relative(fonts, path).replaceAll('\\', '/')}\t${statSync(path).size}`,
    ),
  );
  add('fonts', Buffer.from(listing.join('\n')));

  for (const id of sorted(Object.keys(config.data ?? {}))) {
    const file = config.data[id]?.pmtiles;
    if (typeof file !== 'string') continue;
    const path = join(dataDir, file);
    add(`pmtiles/${file}/${statSync(path).size}`, head(path, PMTILES_HEAD_BYTES));
  }

  return hash.digest('hex').slice(0, FINGERPRINT_LENGTH);
}

/** The renderer's config: the same file with each style served as "<id>-<version>". */
export function versionedConfig(configFile, version) {
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  config.styles = Object.fromEntries(
    Object.entries(config.styles ?? {}).map(([id, style]) => [`${id}-${version}`, style]),
  );
  return config;
}

function main(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith('--') || value === undefined) {
      console.error(
        'usage: fingerprint.mjs --styles DIR --config FILE --data DIR [--write-config OUT]',
      );
      return 2;
    }
    options[key.slice(2)] = value;
  }
  if (!options.styles || !options.config || !options.data) {
    console.error(
      'usage: fingerprint.mjs --styles DIR --config FILE --data DIR [--write-config OUT]',
    );
    return 2;
  }
  let version;
  try {
    version = fingerprint({
      stylesDir: options.styles,
      configFile: options.config,
      dataDir: options.data,
    });
  } catch (error) {
    console.error(`fingerprint: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (options['write-config']) {
    const out = options['write-config'];
    writeFileSync(`${out}.tmp`, JSON.stringify(versionedConfig(options.config, version), null, 2));
    renameSync(`${out}.tmp`, out);
  }
  console.log(version);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
