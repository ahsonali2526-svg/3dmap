import { describe, expect, it } from 'vitest';
import {
  lightElevationForHeight,
  normalizeHeading,
  normalizeLongitude,
  unexaggerateHeight,
} from './view-math';

describe('normalizeHeading', () => {
  it('wraps into 0 <= heading < 360', () => {
    expect(normalizeHeading(0)).toBe(0);
    expect(normalizeHeading(360)).toBe(0);
    expect(normalizeHeading(-90)).toBe(270);
    expect(normalizeHeading(725)).toBe(5);
    expect(normalizeHeading(-1e-14)).toBe(0);
  });
});

describe('normalizeLongitude', () => {
  it('wraps into -180 <= lon < 180', () => {
    expect(normalizeLongitude(190)).toBe(-170);
    expect(normalizeLongitude(-190)).toBe(170);
    expect(normalizeLongitude(180)).toBe(-180);
    expect(normalizeLongitude(73.05)).toBeCloseTo(73.05, 12);
  });
});

describe('unexaggerateHeight', () => {
  it('undoes exaggeration about the reference height', () => {
    // A 4000 m summit drawn at 3x about sea level sits at 12000 m.
    expect(unexaggerateHeight(12_000, 3, 0)).toBe(4000);
    expect(unexaggerateHeight(-90, 2, 0)).toBe(-45);
    expect(unexaggerateHeight(7000, 2, 1000)).toBe(4000);
  });

  it('leaves the height alone at true scale or for a nonsense factor', () => {
    expect(unexaggerateHeight(1234, 1, 0)).toBe(1234);
    expect(unexaggerateHeight(1234, 0, 0)).toBe(1234);
  });
});

describe('lightElevationForHeight', () => {
  it('is 45 degrees near the ground, overhead from orbit, and rises steadily between', () => {
    expect(lightElevationForHeight(500)).toBe(45);
    expect(lightElevationForHeight(200_000)).toBe(45);
    expect(lightElevationForHeight(6_000_000)).toBe(90);
    expect(lightElevationForHeight(20_000_000)).toBe(90);
    let previous = 45;
    for (let height = 250_000; height < 6_000_000; height *= 1.5) {
      const elevation = lightElevationForHeight(height);
      expect(elevation).toBeGreaterThan(previous);
      expect(elevation).toBeLessThan(90);
      previous = elevation;
    }
  });
});
