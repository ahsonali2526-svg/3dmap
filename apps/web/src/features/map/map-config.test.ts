import { describe, expect, it } from 'vitest';
import { mockMapConfig } from '@/test/map';
import {
  attributionLines,
  basemapOptions,
  resolveBasemap,
  thumbnailUrl,
  tileUrl,
  toBasemapSource,
} from './map-config';

describe('basemapOptions', () => {
  it('lists every basemap of the product in a fixed order', () => {
    expect(
      basemapOptions(mockMapConfig()).map((option) => [option.id, option.available, option.reason]),
    ).toEqual([
      ['terrain', true, null],
      ['satellite', false, 'missing_key'],
      ['streets', true, null],
      ['dark', true, null],
    ]);
  });

  it('shows a basemap the server did not mention as not built', () => {
    const config = mockMapConfig();
    const options = basemapOptions({
      ...config,
      basemaps: config.basemaps.filter((basemap) => basemap.id !== 'dark'),
    });
    expect(options.find((option) => option.id === 'dark')).toEqual({
      id: 'dark',
      config: null,
      available: false,
      reason: 'not_built',
    });
  });
});

describe('resolveBasemap', () => {
  it('draws the requested basemap when it is available', () => {
    const resolved = resolveBasemap(mockMapConfig(), 'streets');
    expect(resolved.active?.id).toBe('streets');
    expect(resolved.unavailableRequest).toBeNull();
  });

  it('falls back to the first available basemap and says which request failed', () => {
    const resolved = resolveBasemap(mockMapConfig(), 'satellite');
    expect(resolved.active?.id).toBe('terrain');
    expect(resolved.unavailableRequest).toBe('satellite');
  });

  it('draws nothing when no basemap is available at all', () => {
    const config = mockMapConfig();
    const none = {
      ...config,
      basemaps: config.basemaps.map((basemap) => ({
        ...basemap,
        available: false,
        reason: 'not_built' as const,
      })),
    };
    expect(resolveBasemap(none, 'terrain')).toEqual({
      active: null,
      unavailableRequest: 'terrain',
    });
    expect(resolveBasemap({ ...config, basemaps: [] }, 'dark').active).toBeNull();
  });
});

describe('toBasemapSource', () => {
  it('passes the tile set through and marks only our relief as pre-shaded', () => {
    const [terrain, , streets] = mockMapConfig().basemaps;
    if (terrain === undefined || streets === undefined) throw new Error('fixture');
    expect(toBasemapSource(terrain)).toMatchObject({
      id: 'terrain',
      urlTemplate: '/tiles/relief/{z}/{x}/{y}.webp',
      maxZoom: 11,
      worldMaxZoom: 6,
      detailBounds: [60, 23, 79, 39],
      shadedRelief: true,
    });
    expect(toBasemapSource(streets)).toMatchObject({
      retinaUrlTemplate: '/tiles/basemap/v1/streets/{z}/{x}/{y}@2x.png',
      shadedRelief: false,
    });
  });
});

describe('thumbnails', () => {
  it('uses a real tile of the basemap over northern Pakistan', () => {
    const [terrain, satellite] = mockMapConfig().basemaps;
    if (terrain === undefined || satellite === undefined) throw new Error('fixture');
    expect(thumbnailUrl(terrain)).toBe('/tiles/relief/5/22/12.webp');
    // Nothing is requested, and so nothing can be shown, for a basemap that is off.
    expect(thumbnailUrl(satellite)).toBeNull();
    expect(thumbnailUrl({ ...terrain, minZoom: 6 })).toBeNull();
  });

  it('fills every placeholder', () => {
    expect(tileUrl('/t/{z}/{x}/{y}.png?z={z}', 3, 5, 2)).toBe('/t/3/5/2.png?z=3');
  });
});

describe('attributionLines', () => {
  it('drops blanks, repeats, and a credit contained in a longer one', () => {
    expect(
      attributionLines([
        'Relief: Copernicus DEM; world backdrop: Terrain Tiles',
        'Copernicus DEM',
        '',
        null,
        undefined,
        '  © OpenStreetMap contributors ',
        '© OpenStreetMap contributors',
      ]),
    ).toEqual([
      'Relief: Copernicus DEM; world backdrop: Terrain Tiles',
      '© OpenStreetMap contributors',
    ]);
  });
});
