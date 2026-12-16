import { describe, expect, it } from 'vitest';
import { metersPerPixel } from '@/engine/view-math';
import { computeScaleBar, haversineDistance, roundLengthDown } from './scale-bar';

describe('roundLengthDown', () => {
  it.each([
    [1, 1],
    [1.9, 1],
    [2, 2],
    [4.99, 2],
    [5, 5],
    [9.99, 5],
    [10, 10],
    [137, 100],
    [999, 500],
    [1000, 1000],
    [2500, 2000],
    [73_000, 50_000],
    [0.3, 0.2],
    [0.07, 0.05],
  ])('%f m -> %f m', (input, expected) => {
    expect(roundLengthDown(input)).toBe(expected);
  });

  it('is exact at every power of ten (no 999.999 from floating point)', () => {
    for (let power = -3; power <= 8; power += 1) {
      const length = 10 ** power;
      expect(roundLengthDown(length)).toBeCloseTo(length, 12);
      expect(roundLengthDown(length * 2)).toBeCloseTo(length * 2, 12);
      expect(roundLengthDown(length * 5)).toBeCloseTo(length * 5, 12);
    }
  });

  it('rejects lengths that are not positive numbers', () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(roundLengthDown(bad)).toBeNull();
    }
  });
});

describe('computeScaleBar', () => {
  it('picks the longest round length that fits and draws it to scale', () => {
    // 30 m per pixel, 120 px available: 3600 m fits, so the bar is 2 km = 66.7 px.
    const bar = computeScaleBar(30, 120);
    expect(bar).toEqual({ meters: 2000, widthPx: 2000 / 30, value: 2, unit: 'km' });
  });

  it('switches to metres below one kilometre', () => {
    expect(computeScaleBar(2, 120)).toEqual({ meters: 200, widthPx: 100, value: 200, unit: 'm' });
    expect(computeScaleBar(8.4, 120)?.unit).toBe('km');
    expect(computeScaleBar(8.3, 120)).toMatchObject({ meters: 500, unit: 'm' });
  });

  it('always draws between 40 % and 100 % of the space it was given', () => {
    for (let exponent = -2; exponent <= 5; exponent += 0.013) {
      const mpp = 10 ** exponent;
      const bar = computeScaleBar(mpp, 120);
      expect(bar).not.toBeNull();
      expect(bar?.widthPx ?? 0, `mpp ${mpp}`).toBeLessThanOrEqual(120 + 1e-9);
      expect(bar?.widthPx ?? 0, `mpp ${mpp}`).toBeGreaterThanOrEqual(120 * 0.4 - 1e-9);
      // The bar is to scale: its drawn width times the scale is the labelled length.
      expect((bar?.widthPx ?? 0) * mpp).toBeCloseTo(bar?.meters ?? -1, 6);
    }
  });

  it('has no bar when there is no scale', () => {
    expect(computeScaleBar(null, 120)).toBeNull();
    expect(computeScaleBar(0, 120)).toBeNull();
    expect(computeScaleBar(Number.NaN, 120)).toBeNull();
    expect(computeScaleBar(10, 0)).toBeNull();
  });
});

describe('metersPerPixel', () => {
  const FOV_60 = Math.PI / 3;

  it('is the width of the view at that distance divided by its pixels', () => {
    // Looking straight down from 1000 m with a 60 degree vertical field of view,
    // the ground strip in view is 2 * 1000 * tan(30 deg) = 1154.7 m tall.
    expect(metersPerPixel(1000, FOV_60, 1000)).toBeCloseTo(1.1547, 4);
    expect(metersPerPixel(1000, FOV_60, 500)).toBeCloseTo(2.3094, 4);
  });

  it('scales linearly with distance', () => {
    const near = metersPerPixel(500, FOV_60, 800) ?? 0;
    expect(metersPerPixel(5000, FOV_60, 800)).toBeCloseTo(near * 10, 9);
  });

  it('agrees with the great-circle distance between two screen points on the ground', () => {
    // A camera 20 km above 30 N, 70 E looking straight down on an 800 px high
    // view. Two points 100 px apart across the screen are 100 * mpp metres
    // apart on the ground; place the second one that far east and measure it
    // independently with the haversine formula.
    const mpp = metersPerPixel(20_000, FOV_60, 800) ?? 0;
    const metersPerDegreeLon = (Math.PI / 180) * 6_371_008.8 * Math.cos((30 * Math.PI) / 180);
    const a = { lon: 70, lat: 30 };
    const b = { lon: 70 + (100 * mpp) / metersPerDegreeLon, lat: 30 };
    expect(haversineDistance(a, b)).toBeCloseTo(100 * mpp, 3);
    expect(computeScaleBar(mpp, 120)).toMatchObject({ meters: 2000, unit: 'km' });
  });

  it('has no scale for impossible input', () => {
    expect(metersPerPixel(0, FOV_60, 800)).toBeNull();
    expect(metersPerPixel(1000, 0, 800)).toBeNull();
    expect(metersPerPixel(1000, Math.PI, 800)).toBeNull();
    expect(metersPerPixel(1000, FOV_60, 0)).toBeNull();
    expect(metersPerPixel(Number.NaN, FOV_60, 800)).toBeNull();
  });
});

describe('haversineDistance', () => {
  it('measures known distances', () => {
    // One degree of latitude is about 111.2 km on the mean sphere.
    expect(haversineDistance({ lon: 70, lat: 30 }, { lon: 70, lat: 31 })).toBeCloseTo(111_195, -1);
    // Karachi to Islamabad is about 1,140 km.
    const km =
      haversineDistance({ lon: 67.0011, lat: 24.8607 }, { lon: 73.0479, lat: 33.6844 }) / 1000;
    expect(km).toBeGreaterThan(1130);
    expect(km).toBeLessThan(1150);
    expect(haversineDistance({ lon: 70, lat: 30 }, { lon: 70, lat: 30 })).toBe(0);
  });
});
