import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packageDirOf, renderNotices } from '../scripts/third-party-notices';

const p = (...parts: string[]) => parts.join(sep);

describe('third-party notices', () => {
  it('finds the package of a module path, scoped or not, through pnpm', () => {
    expect(
      packageDirOf(
        p('', 'r', 'node_modules', '.pnpm', 'react@19.2.0', 'node_modules', 'react', 'index.js'),
      ),
    ).toBe(p('', 'r', 'node_modules', '.pnpm', 'react@19.2.0', 'node_modules', 'react'));
    expect(
      packageDirOf(
        p('', 'r', 'node_modules', '@fontsource-variable', 'space-grotesk', 'files', 'a.woff2'),
      ),
    ).toBe(p('', 'r', 'node_modules', '@fontsource-variable', 'space-grotesk'));
    expect(packageDirOf(`\0${p('', 'r', 'node_modules', 'cesium', 'index.js')}?commonjs`)).toBe(
      p('', 'r', 'node_modules', 'cesium'),
    );
    expect(packageDirOf(p('', 'r', 'apps', 'web', 'src', 'main.tsx'))).toBeNull();
    expect(packageDirOf(p('', 'r', 'node_modules', '.vite', 'deps', 'x.js'))).toBeNull();
  });

  it('lists each package once, by name, with its licence text', () => {
    const root = mkdtempSync(join(tmpdir(), 'notices-'));
    const make = (name: string, license: string, files: Record<string, string>) => {
      const dir = join(root, 'node_modules', ...name.split('/'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }));
      for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
      return dir;
    };
    const zeta = make('zeta', 'MIT', { LICENSE: 'MIT text for zeta' });
    const font = make('@fontsource-variable/font', 'OFL-1.1', { 'LICENSE.md': 'OFL text' });
    const bare = make('bare', 'ISC', {});

    const text = renderNotices([zeta, font, bare, zeta]);
    expect(text.indexOf('@fontsource-variable/font 1.0.0')).toBeLessThan(
      text.indexOf('bare 1.0.0'),
    );
    expect(text.indexOf('bare 1.0.0')).toBeLessThan(text.indexOf('zeta 1.0.0'));
    expect(text.match(/^zeta 1\.0\.0$/gm)).toHaveLength(1);
    expect(text).toContain('Licence: OFL-1.1');
    expect(text).toContain('OFL text');
    expect(text).toContain('MIT text for zeta');
    expect(text).toContain('ships no licence file');
  });
});
