import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLIGHT_SECONDS,
  flightDuration,
  lightElevationForHeight,
  lookPitch,
  normalizeHeading,
  normalizeLongitude,
  unexaggerateHeight,
  exaggerateHeight,
  needsAimCorrection,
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

describe('flightDuration', () => {
  it('uses the default, or what the caller asked for', () => {
    expect(flightDuration(undefined, false)).toBe(DEFAULT_FLIGHT_SECONDS);
    expect(flightDuration(3, false)).toBe(3);
    expect(flightDuration(0, false)).toBe(0);
  });

  it('is always a jump for someone who asked for reduced motion', () => {
    expect(flightDuration(undefined, true)).toBe(0);
    expect(flightDuration(3, true)).toBe(0);
  });

  it('turns nonsense into a jump rather than a flight that never ends', () => {
    expect(flightDuration(-1, false)).toBe(0);
    expect(flightDuration(Number.NaN, false)).toBe(0);
    expect(flightDuration(Number.POSITIVE_INFINITY, false)).toBe(0);
  });
});

describe('lookPitch (tilting in place, when the screen centre shows sky)', () => {
  const FLATTEST = -8;

  it('comes down from above the horizon', () => {
    expect(lookPitch(10, -10, FLATTEST)).toBe(0);
    expect(lookPitch(10, -30, FLATTEST)).toBe(-20);
    expect(lookPitch(10, -200, FLATTEST)).toBe(-90);
  });

  it('is never pushed further up than it already is', () => {
    expect(lookPitch(10, 10, FLATTEST)).toBe(10);
    expect(lookPitch(-3, 10, FLATTEST)).toBe(-3);
  });

  it('below the flattest pitch the usual limit applies', () => {
    expect(lookPitch(-40, 10, FLATTEST)).toBe(-30);
    expect(lookPitch(-10, 10, FLATTEST)).toBe(FLATTEST);
  });
});

describe('exaggerateHeight', () => {
  it('is the inverse of unexaggerateHeight', () => {
    expect(exaggerateHeight(4000, 3, 0)).toBe(12_000);
    expect(exaggerateHeight(4000, 1, 0)).toBe(4000);
    expect(unexaggerateHeight(exaggerateHeight(8611, 2.5, 100), 2.5, 100)).toBeCloseTo(8611, 9);
  });
});

describe('needsAimCorrection', () => {
  it('corrects a miss that would move the centre noticeably', () => {
    // K2 seen from 12 km: aimed at 5,200 m of coarse terrain, the summit is at 8,611 m.
    expect(needsAimCorrection(5200, 8611, 12_000)).toBe(true);
  });
  it('leaves small misses alone', () => {
    expect(needsAimCorrection(210, 230, 12_000)).toBe(false);
    expect(needsAimCorrection(0, 900, 200_000)).toBe(false);
  });
  it('never corrects on a missing height', () => {
    expect(needsAimCorrection(Number.NaN, 8611, 12_000)).toBe(false);
  });
});
