/**
 * Writes `licenses/THIRD-PARTY-NOTICES.txt` into the build: one entry for
 * every npm package whose code, styles or fonts end up in the shipped bundle,
 * with its version, its declared licence and the full text of its licence
 * file. Many of these licences (MIT, BSD, Apache 2.0, SIL OFL) ask that the
 * notice travel with the copy; this file is how it travels. The packages are
 * read from the bundle itself, so a dependency that is added or dropped is
 * added or dropped here without anyone editing a list.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { Plugin } from 'vite';

export const NOTICES_FILE = 'licenses/THIRD-PARTY-NOTICES.txt';

const LICENCE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

interface PackageNotice {
  name: string;
  version: string;
  license: string;
  texts: string[];
}

/** The package directory of a module path inside node_modules, or null. */
export function packageDirOf(modulePath: string): string | null {
  const path = modulePath.replace(/^\0/, '').split('?')[0] ?? '';
  const marker = `${sep}node_modules${sep}`;
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = path.slice(at + marker.length).split(sep);
  const first = rest[0];
  if (first === undefined || first === '' || first.startsWith('.')) return null;
  const nameParts = first.startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1);
  if (nameParts.length === 0 || nameParts.some((part) => part === '')) return null;
  return path.slice(0, at + marker.length) + nameParts.join(sep);
}

function readNotice(dir: string): PackageNotice | null {
  const manifestPath = join(dir, 'package.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    name?: string;
    version?: string;
    license?: string | { type?: string };
  };
  if (manifest.name === undefined) return null;
  const declared =
    typeof manifest.license === 'string' ? manifest.license : (manifest.license?.type ?? '');
  const texts = readdirSync(dir)
    .filter((file) => LICENCE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(join(dir, file), 'utf8').trim());
  return {
    name: manifest.name,
    version: manifest.version ?? '',
    license: declared === '' ? 'not declared' : declared,
    texts,
  };
}

/** The notices text for a set of package directories, sorted by package name. */
export function renderNotices(packageDirs: Iterable<string>): string {
  const notices = new Map<string, PackageNotice>();
  for (const dir of packageDirs) {
    const notice = readNotice(dir);
    if (notice !== null) notices.set(`${notice.name}@${notice.version}`, notice);
  }
  const entries = [...notices.values()].sort((a, b) => a.name.localeCompare(b.name));
  const rule = '='.repeat(78);
  const parts = [
    'Third-party software in the Pakistan 3D Map web app',
    '',
    'Every package below is part of the code, styles or fonts this site sends to',
    'your browser. Each is listed with its version, its licence and the licence',
    'text it ships with. Map data credits are shown on the map and listed in',
    'SOURCES.md in the source repository.',
    '',
  ];
  for (const entry of entries) {
    parts.push(rule, `${entry.name} ${entry.version}`, `Licence: ${entry.license}`, rule, '');
    if (entry.texts.length === 0) {
      parts.push('(The package ships no licence file; its declared licence is above.)', '');
    } else {
      for (const text of entry.texts) parts.push(text, '');
    }
  }
  return `${parts.join('\n').trimEnd()}\n`;
}

export function thirdPartyNotices(): Plugin {
  return {
    name: 'pk3d-third-party-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      const dirs = new Set<string>();
      for (const id of this.getModuleIds()) {
        const dir = packageDirOf(id);
        if (dir !== null) dirs.add(dir);
      }
      // Fonts and other files the CSS pulls in are assets, not modules.
      for (const output of Object.values(bundle)) {
        if (output.type !== 'asset') continue;
        for (const name of output.originalFileNames) {
          const dir = packageDirOf(name);
          if (dir !== null) dirs.add(dir);
        }
      }
      if (dirs.size === 0) this.error('third-party notices: no packages found in the bundle');
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: renderNotices(dirs) });
    },
  };
}
