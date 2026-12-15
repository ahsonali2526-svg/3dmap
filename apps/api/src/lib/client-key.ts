import { isIPv4, isIPv6 } from 'node:net';

/** Expand an IPv6 address to its eight 16-bit groups, or null when it is not one. */
function ipv6Groups(address: string): number[] | null {
  // Drop a zone index ("fe80::1%eth0").
  let text = address.split('%')[0] ?? '';
  if (!isIPv6(text)) return null;

  // A trailing dotted quad ("::ffff:192.0.2.1") is two groups.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (isIPv4(tail)) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.split('.').map(Number);
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const [head = '', rest] = text.split('::');
  const parse = (part: string): number[] =>
    part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16));
  const left = parse(head);
  if (rest === undefined) return left.length === 8 ? left : null;
  const right = parse(rest);
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/**
 * The key a client address is rate-limited under.
 *
 * An IPv4 address is its own key. An IPv6 client is keyed on its /64: one
 * subscriber is normally handed a whole /64 (or more) and can use any address
 * in it, so limiting single addresses would limit nothing. IPv4-mapped IPv6
 * addresses ("::ffff:192.0.2.1") are keyed as the IPv4 address they carry.
 * Anything unparseable is used as it is.
 */
export function clientRateLimitKey(ip: string): string {
  if (isIPv4(ip)) return ip;
  const groups = ipv6Groups(ip);
  if (groups === null) return ip;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
  if (mapped) return `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
  return `${[g0, g1, g2, g3].map((group) => group.toString(16)).join(':')}::/64`;
}
