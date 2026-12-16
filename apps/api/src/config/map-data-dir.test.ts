import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveMapDataDir } from './env';

describe('resolveMapDataDir', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'pk3d-root-'));
    await writeFile(join(root, 'pnpm-workspace.yaml'), '');
    await mkdir(join(root, 'apps/api'), { recursive: true });
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('defaults to data/ in the repository, wherever in it the API was started', () => {
    expect(resolveMapDataDir(undefined, join(root, 'apps/api'))).toBe(join(root, 'data'));
    expect(resolveMapDataDir(undefined, root)).toBe(join(root, 'data'));
  });

  it('takes a relative path from the repository root and an absolute one as it is', () => {
    expect(resolveMapDataDir('e2e/fixtures/mapdata', join(root, 'apps/api'))).toBe(
      join(root, 'e2e/fixtures/mapdata'),
    );
    expect(resolveMapDataDir('/mapdata', join(root, 'apps/api'))).toBe('/mapdata');
  });

  it('falls back to the working directory outside a repository (the container image)', () => {
    expect(resolveMapDataDir(undefined, '/')).toBe('/data');
  });
});
