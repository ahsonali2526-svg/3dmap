import { describe, expect, it } from 'vitest';
import { mapConfigResponseSchema, type MapConfigResponse } from './map';

const valid: MapConfigResponse = {
  terrain: {
    url: '/terrain',
    attribution: 'Copernicus',
    maxZoom: 13,
    available: true,
    coverageNote: 'Detailed inside 60-79 E, 23-39 N.',
    geoidUrl: '/terrain/geoid.json',
  },
  basemaps: [
    {
      id: 'terrain',
      available: true,
      urlTemplate: '/tiles/relief/{z}/{x}/{y}.webp',
      minZoom: 0,
      maxZoom: 11,
      attribution: 'Copernicus',
      tileSize: 256,
      worldMaxZoom: 6,
      detailBounds: [60, 23, 79, 39],
    },
    {
      id: 'satellite',
      available: false,
      reason: 'missing_key',
      urlTemplate: '/api/imagery/satellite/{z}/{x}/{y}',
      minZoom: 0,
      maxZoom: 19,
      attribution: '',
      tileSize: 256,
    },
  ],
  bounds: { pakistan: [60.87, 23.63, 77.84, 37.1] },
};

function withBasemap(patch: Record<string, unknown>): unknown {
  return { ...valid, basemaps: [{ ...valid.basemaps[0], ...patch }] };
}

describe('mapConfigResponseSchema', () => {
  it('accepts a full config', () => {
    expect(mapConfigResponseSchema.parse(valid)).toEqual(valid);
  });

  it('accepts a terrain block without the optional geoid URL', () => {
    const { geoidUrl: _geoidUrl, ...terrain } = valid.terrain;
    expect(mapConfigResponseSchema.safeParse({ ...valid, terrain }).success).toBe(true);
  });

  it('ties `reason` to `available`', () => {
    expect(mapConfigResponseSchema.safeParse(withBasemap({ available: false })).success).toBe(
      false,
    );
    expect(mapConfigResponseSchema.safeParse(withBasemap({ reason: 'not_built' })).success).toBe(
      false,
    );
    expect(
      mapConfigResponseSchema.safeParse(withBasemap({ available: false, reason: 'not_built' }))
        .success,
    ).toBe(true);
  });

  it('rejects tile templates without placeholders and URLs that could leave the origin by accident', () => {
    for (const urlTemplate of [
      '/tiles/relief/{z}/{x}.webp',
      'tiles/{z}/{x}/{y}.png',
      '//tiles.example.org/{z}/{x}/{y}.png',
      'javascript:alert(1)//{z}{x}{y}',
    ]) {
      expect(
        mapConfigResponseSchema.safeParse(withBasemap({ urlTemplate })).success,
        urlTemplate,
      ).toBe(false);
    }
    expect(
      mapConfigResponseSchema.safeParse({ ...valid, terrain: { ...valid.terrain, url: 'terrain' } })
        .success,
    ).toBe(false);
  });

  it('requires worldMaxZoom and detailBounds together, below maxZoom', () => {
    expect(
      mapConfigResponseSchema.safeParse(withBasemap({ detailBounds: undefined })).success,
    ).toBe(false);
    expect(mapConfigResponseSchema.safeParse(withBasemap({ worldMaxZoom: 11 })).success).toBe(
      false,
    );
  });

  it('rejects inverted bounds and duplicate basemap ids', () => {
    expect(
      mapConfigResponseSchema.safeParse({ ...valid, bounds: { pakistan: [78, 23, 60, 37] } })
        .success,
    ).toBe(false);
    expect(
      mapConfigResponseSchema.safeParse({
        ...valid,
        basemaps: [valid.basemaps[0], valid.basemaps[0]],
      }).success,
    ).toBe(false);
  });
});
