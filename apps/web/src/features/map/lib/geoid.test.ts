import { describe, expect, it } from 'vitest';
import { elevationAt, geoidGridSchema, geoidUndulation, type GeoidGrid } from './geoid';

// 3 x 2 grid, one degree apart, from 60 E 20 N. Centimetres.
const grid: GeoidGrid = {
  model: 'TEST',
  unit: 'cm',
  region: {
    west: 60,
    south: 20,
    step: 1,
    nx: 3,
    ny: 2,
    values: [/* lat 20 */ -1000, -2000, -4000, /* lat 21 */ -3000, -4000, -6000],
  },
};

describe('geoidUndulation', () => {
  it('returns the grid value at a node, in metres', () => {
    expect(geoidUndulation(grid, 60, 20)).toBe(-10);
    expect(geoidUndulation(grid, 62, 21)).toBe(-60);
  });

  it('interpolates bilinearly between nodes', () => {
    expect(geoidUndulation(grid, 60.5, 20)).toBeCloseTo(-15, 9);
    expect(geoidUndulation(grid, 60, 20.5)).toBeCloseTo(-20, 9);
    expect(geoidUndulation(grid, 60.5, 20.5)).toBeCloseTo(-25, 9);
    expect(geoidUndulation(grid, 61.25, 20.75)).toBeCloseTo(-40, 9);
  });

  it('covers the east and north edges and nothing beyond them', () => {
    expect(geoidUndulation(grid, 62, 20.5)).toBeCloseTo(-50, 9);
    expect(geoidUndulation(grid, 62.0001, 20.5)).toBeNull();
    expect(geoidUndulation(grid, 59.9999, 20.5)).toBeNull();
    expect(geoidUndulation(grid, 61, 21.0001)).toBeNull();
    expect(geoidUndulation(grid, Number.NaN, 20)).toBeNull();
  });
});

describe('elevationAt', () => {
  it('subtracts the undulation inside the grid: orthometric = ellipsoidal - N', () => {
    // The pipeline's own check: K2 at 8544.87 m ellipsoidal with N = -25.69 m is 8570.56 m.
    const k2: GeoidGrid = {
      ...grid,
      region: { ...grid.region, values: [-2569, -2569, -2569, -2569, -2569, -2569] },
    };
    const elevation = elevationAt(k2, { lon: 61, lat: 20.5, height: 8544.87 });
    expect(elevation?.datum).toBe('sea_level');
    expect(elevation?.meters).toBeCloseTo(8570.56, 6);
  });

  it('says the height is ellipsoidal where it cannot convert it', () => {
    expect(elevationAt(grid, { lon: 10, lat: 50, height: 300 })).toEqual({
      meters: 300,
      datum: 'ellipsoid',
    });
    expect(elevationAt(null, { lon: 61, lat: 20.5, height: 300 })).toEqual({
      meters: 300,
      datum: 'ellipsoid',
    });
  });

  it('has no elevation where no terrain is loaded', () => {
    expect(elevationAt(grid, { lon: 61, lat: 20.5, height: null })).toBeNull();
  });
});

describe('geoidGridSchema', () => {
  it('accepts the pipeline format and rejects a grid of the wrong size', () => {
    expect(geoidGridSchema.safeParse({ ...grid, order: 'row-major', usage: 'x' }).success).toBe(
      true,
    );
    expect(
      geoidGridSchema.safeParse({ ...grid, region: { ...grid.region, values: [1, 2, 3] } }).success,
    ).toBe(false);
    expect(geoidGridSchema.safeParse({ ...grid, unit: 'm' }).success).toBe(false);
  });
});
