import { describe, expect, it } from 'vitest';
import { parseCoordinates } from './parse-coordinates';

describe('parseCoordinates', () => {
  it.each([
    ['33.6844, 73.0479', 33.6844, 73.0479],
    ['33.6844 73.0479', 33.6844, 73.0479],
    ['  33.6844,73.0479  ', 33.6844, 73.0479],
    ['33.6844 N 73.0479 E', 33.6844, 73.0479],
    ['33.6844N, 73.0479E', 33.6844, 73.0479],
    ['73.0479 E, 33.6844 N', 33.6844, 73.0479],
    ['35°52′57″N 76°30′48″E', 35 + 52 / 60 + 57 / 3600, 76 + 30 / 60 + 48 / 3600],
    ['35°52\'57"N, 76°30\'48"E', 35 + 52 / 60 + 57 / 3600, 76 + 30 / 60 + 48 / 3600],
    ['-33.9, 18.4', -33.9, 18.4],
    ['33.9 S 18.4 E', -33.9, 18.4],
    ['۳۳٫۶۸۴۴، ۷۳٫۰۴۷۹'.replace(/٫/g, '.'), 33.6844, 73.0479],
  ])('reads %s', (input, lat, lon) => {
    const parsed = parseCoordinates(input);
    expect(parsed).not.toBeNull();
    expect(parsed?.lat).toBeCloseTo(lat, 6);
    expect(parsed?.lon).toBeCloseTo(lon, 6);
  });

  it.each([
    'Lahore',
    'K2',
    '33.6844',
    '95, 73',
    '33, 190',
    '1, 2, 3',
    'N E',
    '33°75′N 73°E',
    'Chak 5 12',
  ])('ignores %s', (input) => {
    expect(parseCoordinates(input)).toBeNull();
  });
});
