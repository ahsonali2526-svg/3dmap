import { describe, expect, it } from 'vitest';
import { browserCacheControl } from './cache-control';

const DAY = 86_400;
const policy = { defaultMaxAgeSeconds: 0, maxAgeCapSeconds: DAY };

describe('browserCacheControl', () => {
  it('is always private, whatever the provider says', () => {
    expect(browserCacheControl('public, max-age=600', policy)).toBe('private, max-age=600');
    expect(browserCacheControl('public, max-age=600, s-maxage=99999', policy)).toBe(
      'private, max-age=600',
    );
  });

  it('never grants more than the cap', () => {
    expect(browserCacheControl('max-age=31536000, immutable', policy)).toBe(
      `private, max-age=${DAY}`,
    );
  });

  it('keeps no-store, and turns no-cache or a missing header into "revalidate every time"', () => {
    expect(browserCacheControl('no-store', policy)).toBe('private, no-store');
    expect(browserCacheControl('no-cache, max-age=600', policy)).toBe('private, no-cache');
    expect(browserCacheControl('max-age=0', policy)).toBe('private, no-cache');
    expect(browserCacheControl(null, policy)).toBe('private, no-cache');
    expect(browserCacheControl('', policy)).toBe('private, no-cache');
  });

  it('uses the default only when the provider states no max-age', () => {
    const withDefault = { defaultMaxAgeSeconds: 3_600, maxAgeCapSeconds: DAY };
    expect(browserCacheControl(undefined, withDefault)).toBe('private, max-age=3600');
    expect(browserCacheControl('public', withDefault)).toBe('private, max-age=3600');
    expect(browserCacheControl('max-age=60', withDefault)).toBe('private, max-age=60');
  });

  it('passes must-revalidate on and ignores a malformed max-age', () => {
    expect(browserCacheControl('Max-Age=120, Must-Revalidate', policy)).toBe(
      'private, max-age=120, must-revalidate',
    );
    expect(browserCacheControl('max-age=abc', policy)).toBe('private, no-cache');
    expect(browserCacheControl('max-age=-5', policy)).toBe('private, no-cache');
  });
});
