import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs with the package directory (apps/web) as its working directory.
const SRC = join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(tsx|css)$/.test(entry.name) ? [path] : [];
  });
}

/**
 * Tailwind utilities tied to a physical side. In an app that runs both LTR and
 * RTL each has a logical twin (ms-/me-, ps-/pe-, start-/end-, text-start/-end,
 * border-s/-e, rounded-s/-e) that must be used instead.
 */
const PHYSICAL = new RegExp(
  [
    // margin / padding / scroll offsets on one side: ml-2, -mr-1, pl-4, scroll-pl-2
    String.raw`(?<![\w-])-?(?:scroll-)?[mp][lr]-[\w[]`,
    // positioning: left-0, -right-2
    String.raw`(?<![\w-])-?(?:left|right)-[\w[]`,
    // borders and radii on one side: border-l, border-r-2, rounded-l-md, rounded-tr-lg
    String.raw`(?<![\w-])(?:border-[lr]|rounded-[lr]|rounded-[tb][lr])(?![\w])`,
    // alignment and floats: text-left, float-right
    String.raw`(?<![\w-])(?:text|float|clear)-(?:left|right)(?![\w-])`,
  ].join('|'),
);

describe('logical CSS utilities', () => {
  it('finds source files to check', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(20);
  });

  it('recognises physical utilities', () => {
    for (const sample of ['ml-2', '-mr-1', 'pl-4', 'left-0', 'text-left', 'rounded-l-md']) {
      expect(sample).toMatch(PHYSICAL);
    }
    for (const sample of ['ms-2', 'pe-4', 'start-0', 'text-start', 'html', 'inset-x-0', 'xml-2']) {
      expect(sample).not.toMatch(PHYSICAL);
    }
  });

  it('uses no physical left/right utilities anywhere in src', () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          PHYSICAL.test(line) && !line.includes('safe-area-inset')
            ? [`${relative(SRC, file)}:${index + 1}: ${line.trim()}`]
            : [],
        ),
    );
    expect(offenders).toEqual([]);
  });
});
