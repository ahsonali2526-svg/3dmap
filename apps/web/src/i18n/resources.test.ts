import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ur from './locales/ur.json';

interface Tree {
  [key: string]: string | Tree;
}

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (typeof value === 'string') result.set(path, value);
    else for (const [childPath, text] of flatten(value, path)) result.set(childPath, text);
  }
  return result;
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1] ?? '').sort();
}

const english = flatten(en);
const urdu = flatten(ur);

/** Strings that are legitimately the same in both languages. */
const SAME_IN_BOTH = new Set(['notFound.code', 'forbidden.code']);

describe('translation resources', () => {
  it('has exactly the same keys in English and Urdu', () => {
    expect([...urdu.keys()].sort()).toEqual([...english.keys()].sort());
  });

  it('has no empty strings', () => {
    for (const [key, text] of [...english, ...urdu]) {
      expect(text.trim(), key).not.toBe('');
    }
  });

  it('uses the same interpolation variables in both languages', () => {
    for (const [key, text] of english) {
      expect(placeholders(urdu.get(key) ?? ''), key).toEqual(placeholders(text));
    }
  });

  it('translates every Urdu string into Arabic script', () => {
    for (const [key, text] of urdu) {
      if (SAME_IN_BOTH.has(key)) continue;
      expect(text, key).toMatch(/[؀-ۿ]/);
      expect(text, key).not.toBe(english.get(key));
    }
  });
});
