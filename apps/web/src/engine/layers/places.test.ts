import type { PlaceLabel } from '@pk3d/shared/contracts/search';
import { describe, expect, it } from 'vitest';
import { layerRegistry } from './index';
import { declutter, labelStyle, labelText, maxRankForHeight, placesLayer } from './places';

const label = (overrides: Partial<PlaceLabel>): PlaceLabel => ({
  id: 'n1',
  kind: 'city',
  name: 'لاہور',
  nameEn: 'Lahore',
  nameUr: 'لاہور',
  lon: 74.34,
  lat: 31.55,
  rank: 1,
  ...overrides,
});

describe('place names layer', () => {
  it('is registered, with the OpenStreetMap credit and no source badge', () => {
    expect(layerRegistry.get('places')).toBe(placesLayer);
    expect(placesLayer.attribution).toBe('© OpenStreetMap contributors');
    expect(placesLayer.badge).toBeUndefined();
  });

  it('asks for fewer, bigger places the higher the camera is', () => {
    expect(maxRankForHeight(10_000_000)).toBe(1);
    expect(maxRankForHeight(2_000_000)).toBe(2);
    expect(maxRankForHeight(800_000)).toBe(3);
    expect(maxRankForHeight(300_000)).toBe(4);
    expect(maxRankForHeight(100_000)).toBe(5);
    expect(maxRankForHeight(30_000)).toBe(6);
    expect(maxRankForHeight(5_000)).toBe(8);
    expect(maxRankForHeight(Number.NaN)).toBe(1);
  });

  it("uses the reader's language when the data has it, else the local name", () => {
    expect(labelText(label({}), 'en')).toBe('Lahore');
    expect(labelText(label({}), 'ur')).toBe('لاہور');
    expect(labelText(label({ nameEn: null }), 'en')).toBe('لاہور');
    expect(labelText(label({ nameUr: '  ', name: 'Lahore' }), 'ur')).toBe('Lahore');
  });

  it('draws water in blue italics, mountains in sand and big cities larger', () => {
    expect(labelStyle(label({ kind: 'lake', rank: 6 }))).toMatchObject({
      italic: true,
      fill: '#9fd3ff',
    });
    expect(labelStyle(label({ kind: 'peak', rank: 6 })).fill).toBe('#f3dfb4');
    expect(labelStyle(label({ rank: 1 })).size).toBeGreaterThan(
      labelStyle(label({ rank: 6 })).size,
    );
  });
});

describe('declutter', () => {
  const box = (x: number, y: number, width = 60, height = 20) => ({ x, y, width, height });

  it('keeps names that do not touch', () => {
    expect(declutter([box(0, 0), box(100, 0), box(0, 40)])).toEqual([true, true, true]);
  });

  it('hides a less important name that covers a kept one', () => {
    expect(declutter([box(0, 0), box(30, 5)])).toEqual([true, false]);
  });

  it('keeps the gap between names', () => {
    // 60 wide boxes 62 apart leave 2 px, less than the 4 px gap on each side.
    expect(declutter([box(0, 0), box(62, 0)])).toEqual([true, false]);
    expect(declutter([box(0, 0), box(68, 0)])).toEqual([true, true]);
  });

  it('lets a hidden name take no room', () => {
    // The second covers the first and is hidden, so the third, which only
    // covers the second, is kept.
    expect(declutter([box(0, 0), box(50, 0), box(100, 0)])).toEqual([true, false, true]);
  });

  it('hides places behind the camera', () => {
    expect(declutter([null, box(0, 0)])).toEqual([false, true]);
  });
});
