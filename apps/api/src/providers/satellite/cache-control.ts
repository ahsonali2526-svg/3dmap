import type { BrowserCachePolicy } from './types';

/**
 * The `Cache-Control` a proxied imagery tile is sent to the browser with.
 *
 * Rules, the same for every provider:
 * - always `private`: the tile was fetched with our key for a signed-in
 *   person, so no shared cache (CDN, corporate proxy) may keep it;
 * - the provider's own header is honoured: `no-store` stays `no-store`,
 *   `no-cache` / `must-revalidate` / `max-age=0` mean "revalidate every time",
 *   and a `max-age` is passed on, but never beyond the provider's cap;
 * - nothing is ever stored on the server, so there is no `s-maxage`.
 */
export function browserCacheControl(
  upstream: string | null | undefined,
  policy: BrowserCachePolicy,
): string {
  const directives = new Map<string, string | null>();
  for (const part of (upstream ?? '').split(',')) {
    const [rawName, ...rest] = part.trim().split('=');
    const name = (rawName ?? '').trim().toLowerCase();
    if (name === '') continue;
    const value = rest.join('=').trim().replace(/^"|"$/g, '');
    directives.set(name, rest.length === 0 ? null : value);
  }

  if (directives.has('no-store')) return 'private, no-store';

  let maxAge = policy.defaultMaxAgeSeconds;
  const stated = directives.get('max-age');
  if (typeof stated === 'string' && /^\d{1,10}$/.test(stated)) maxAge = Number(stated);
  if (directives.has('no-cache')) maxAge = 0;
  maxAge = Math.max(0, Math.min(maxAge, policy.maxAgeCapSeconds));

  if (maxAge === 0) return 'private, no-cache';
  return directives.has('must-revalidate')
    ? `private, max-age=${maxAge}, must-revalidate`
    : `private, max-age=${maxAge}`;
}
