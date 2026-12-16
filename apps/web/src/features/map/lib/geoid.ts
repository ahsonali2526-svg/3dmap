import { z } from 'zod';

/**
 * The geoid grid written by the terrain pipeline (`geoid.json`): EGM2008
 * undulation N on a regular grid over the detailed region. Terrain heights
 * are above the ellipsoid; height above mean sea level = ellipsoidal - N.
 */
export const geoidGridSchema = z.object({
  model: z.string(),
  unit: z.literal('cm'),
  region: z
    .object({
      west: z.number(),
      south: z.number(),
      step: z.number().positive(),
      nx: z.number().int().min(2),
      ny: z.number().int().min(2),
      /** Row-major, row 0 at the south edge, column 0 at the west edge; centimetres. */
      values: z.array(z.number()),
    })
    .refine((region) => region.values.length === region.nx * region.ny, {
      error: 'values must hold nx * ny entries',
    }),
});

export type GeoidGrid = z.infer<typeof geoidGridSchema>;

/**
 * Undulation N in metres at a point, by bilinear interpolation.
 * `null` outside the grid: the caller must then say the height is ellipsoidal
 * instead of guessing a sea-level height.
 */
export function geoidUndulation(grid: GeoidGrid, lon: number, lat: number): number | null {
  const { west, south, step, nx, ny, values } = grid.region;
  const col = (lon - west) / step;
  const row = (lat - south) / step;
  if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
  if (col < 0 || row < 0 || col > nx - 1 || row > ny - 1) return null;

  const c0 = Math.min(Math.floor(col), nx - 2);
  const r0 = Math.min(Math.floor(row), ny - 2);
  const fc = col - c0;
  const fr = row - r0;
  const at = (r: number, c: number): number | undefined => values[r * nx + c];
  const v00 = at(r0, c0);
  const v01 = at(r0, c0 + 1);
  const v10 = at(r0 + 1, c0);
  const v11 = at(r0 + 1, c0 + 1);
  if (v00 === undefined || v01 === undefined || v10 === undefined || v11 === undefined) return null;

  const southEdge = v00 + (v01 - v00) * fc;
  const northEdge = v10 + (v11 - v10) * fc;
  return (southEdge + (northEdge - southEdge) * fr) / 100;
}

export interface Elevation {
  meters: number;
  /** `sea_level`: above mean sea level (EGM2008). `ellipsoid`: above the WGS 84 ellipsoid. */
  datum: 'sea_level' | 'ellipsoid';
}

/** The best elevation we can honestly state for a terrain height. */
export function elevationAt(
  grid: GeoidGrid | null | undefined,
  position: { lon: number; lat: number; height: number | null },
): Elevation | null {
  if (position.height === null || !Number.isFinite(position.height)) return null;
  const undulation = grid == null ? null : geoidUndulation(grid, position.lon, position.lat);
  return undulation === null
    ? { meters: position.height, datum: 'ellipsoid' }
    : { meters: position.height - undulation, datum: 'sea_level' };
}
