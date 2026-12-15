import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The app's own translation files, so tests assert the text the app really
 * shows instead of a copy that can go stale.
 */
interface Messages {
  readonly [key: string]: string | Messages;
}

function load(language: 'en' | 'ur'): Messages {
  const file = fileURLToPath(
    new URL(`../../../apps/web/src/i18n/locales/${language}.json`, import.meta.url),
  );
  return JSON.parse(readFileSync(file, 'utf8')) as Messages;
}

const MESSAGES = { en: load('en'), ur: load('ur') } as const;

/** The text for a dotted key such as `login.title`. Throws when the key is missing. */
export function text(language: 'en' | 'ur', key: string): string {
  let node: string | Messages | undefined = MESSAGES[language];
  for (const part of key.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined;
  }
  if (typeof node !== 'string') throw new Error(`No "${language}" translation for "${key}"`);
  return node;
}
