import { describe, expect, it } from 'vitest';
import { boundariesLayer, boundaryLevelsForHeight, OUTLINE_STYLES } from './boundaries';
import { layerRegistry } from './index';

describe('boundaries layer', () => {
  it('is registered after place names, with no fixed badge (the dataset says provisional or official)', () => {
    expect(layerRegistry.ids()).toEqual(['places', 'boundaries']);
    expect(layerRegistry.get('boundaries')).toBe(boundariesLayer);
    expect(boundariesLayer.badge).toBeUndefined();
  });

  it('adds districts and then tehsils as the camera comes down', () => {
    expect(boundaryLevelsForHeight(8_000_000)).toEqual([0, 1]);
    expect(boundaryLevelsForHeight(1_000_000)).toEqual([0, 1, 2]);
    expect(boundaryLevelsForHeight(100_000)).toEqual([0, 1, 2, 3]);
    expect(boundaryLevelsForHeight(Number.NaN)).toEqual([0, 1]);
  });

  it('draws bigger units thicker', () => {
    const widths = OUTLINE_STYLES.map((style) => style.width);
    expect([...widths].sort((a, b) => b - a)).toEqual(widths);
  });
});
