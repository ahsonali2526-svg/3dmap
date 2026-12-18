/**
 * Read a typed position: "33.6844, 73.0479", "33.6844 73.0479",
 * "33.6844 N 73.0479 E", "33°41′4″N 73°2′52″E", "73.0479 E, 33.6844 N".
 *
 * Without hemisphere letters the order is latitude, longitude (as phones and
 * most maps copy it). Hemisphere letters, where given, decide the axis and
 * the sign, so the order does not matter then. Urdu digits are read too.
 * Returns `null` for anything that is not clearly a position.
 */
export interface ParsedPosition {
  lat: number;
  lon: number;
}

const DIGITS: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

// degrees [° or space] [minutes ['′] [seconds ["″]]] [hemisphere]
const PART =
  /^\s*([+-]?\d+(?:\.\d+)?)\s*(?:°|º|d|\s)?\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*(?:(\d+(?:\.\d+)?)\s*(?:"|″|”|'')\s*)?)?([NSEW])?\s*$/i;

interface Part {
  value: number;
  axis: 'lat' | 'lon' | null;
}

function readPart(text: string): Part | null {
  const match = PART.exec(text);
  if (match === null) return null;
  const [, deg, min, sec, hemi] = match;
  if (deg === undefined) return null;
  const degrees = Number(deg);
  const minutes = min === undefined ? 0 : Number(min);
  const seconds = sec === undefined ? 0 : Number(sec);
  if (minutes >= 60 || seconds >= 60) return null;
  // Decimal degrees with minutes after them is not a position anyone writes.
  if (min !== undefined && deg.includes('.')) return null;
  const magnitude = Math.abs(degrees) + minutes / 60 + seconds / 3600;
  const letter = hemi?.toUpperCase();
  if (letter !== undefined && degrees < 0) return null;
  const negative = degrees < 0 || deg.startsWith('-') || letter === 'S' || letter === 'W';
  return {
    value: negative ? -magnitude : magnitude,
    axis:
      letter === 'N' || letter === 'S' ? 'lat' : letter === 'E' || letter === 'W' ? 'lon' : null,
  };
}

/** Split "a, b" or "a b" into two parts, trying each plausible split. */
function splitTwo(text: string): [string, string][] {
  const comma = text.split(/[,;،]/);
  if (comma.length === 2) return [[comma[0] ?? '', comma[1] ?? '']];
  if (comma.length > 2) return [];
  const candidates: [string, string][] = [];
  // After a hemisphere letter, or between two plain numbers.
  const letter = /^(.*?[NSEW])\s+(.*)$/i.exec(text);
  if (letter?.[1] !== undefined && letter[2] !== undefined) candidates.push([letter[1], letter[2]]);
  const plain = /^\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (plain?.[1] !== undefined && plain[2] !== undefined) candidates.push([plain[1], plain[2]]);
  return candidates;
}

export function parseCoordinates(input: string): ParsedPosition | null {
  const text = input.replace(/[۰-۹٠-٩]/g, (digit) => DIGITS[digit] ?? digit).trim();
  if (!/\d/.test(text) || /[^\d\s.,;،+\-°º'′’"″”NSEWnsewdD]/.test(text)) return null;
  for (const [first, second] of splitTwo(text)) {
    const a = readPart(first);
    const b = readPart(second);
    if (a === null || b === null) continue;
    let lat: number;
    let lon: number;
    if (a.axis === null && b.axis === null) {
      [lat, lon] = [a.value, b.value];
    } else if (a.axis === 'lon' || b.axis === 'lat') {
      if (a.axis === 'lat' || b.axis === 'lon') continue;
      [lat, lon] = [b.value, a.value];
    } else {
      [lat, lon] = [a.value, b.value];
    }
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  }
  return null;
}
