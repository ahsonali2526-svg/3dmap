import { describe, expect, it } from 'vitest';
import { clientRateLimitKey } from './client-key';

describe('clientRateLimitKey', () => {
  it('keys an IPv4 client on its address', () => {
    expect(clientRateLimitKey('203.0.113.7')).toBe('203.0.113.7');
  });

  it('keys every address of one IPv6 /64 the same', () => {
    const a = clientRateLimitKey('2001:db8:12:3400::1');
    const b = clientRateLimitKey('2001:0db8:0012:3400:ffff:ffff:ffff:fffe');
    expect(a).toBe('2001:db8:12:3400::/64');
    expect(b).toBe(a);
  });

  it('keeps different /64s apart', () => {
    expect(clientRateLimitKey('2001:db8:12:3401::1')).not.toBe(
      clientRateLimitKey('2001:db8:12:3400::1'),
    );
  });

  it('expands "::" wherever it stands', () => {
    expect(clientRateLimitKey('::1')).toBe('0:0:0:0::/64');
    expect(clientRateLimitKey('2001:db8::')).toBe('2001:db8:0:0::/64');
    expect(clientRateLimitKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('keys an IPv4-mapped IPv6 address as the IPv4 address', () => {
    expect(clientRateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientRateLimitKey('::ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('passes through anything that is not an address', () => {
    expect(clientRateLimitKey('unknown')).toBe('unknown');
    expect(clientRateLimitKey('')).toBe('');
  });
});
