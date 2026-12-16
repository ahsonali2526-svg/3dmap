import { describe, expect, it } from 'vitest';
import type { CameraView } from '@/engine/types';
import {
  canonicalFragment,
  canonicalView,
  DEFAULT_MAP_URL_STATE,
  parseMapUrlState,
  sameView,
  serializeMapUrlState,
  type MapUrlState,
} from './url-state';

const K2: CameraView = {
  lon: 76.5133,
  lat: 35.8825,
  height: 12_500.5,
  heading: 312.25,
  pitch: -24.5,
  roll: 0,
};

const full: MapUrlState = {
  view: K2,
  basemap: 'streets',
  exaggeration: 2.5,
  layers: [
    { id: 'roads', opacity: 1 },
    { id: 'population-2020', opacity: 0.35 },
  ],
};

describe('serializeMapUrlState', () => {
  it('writes nothing for the default state', () => {
    expect(serializeMapUrlState(DEFAULT_MAP_URL_STATE)).toBe('');
  });

  it('writes a compact, readable fragment in a fixed key order', () => {
    expect(serializeMapUrlState(full)).toBe(
      'v=76.5133,35.8825,12500.5,312.25,-24.5&b=streets&x=2.5&l=roads,population-2020~0.35',
    );
  });

  it('leaves out trailing camera angles that are at their defaults', () => {
    const topDown = { ...K2, heading: 0, pitch: -90, roll: 0 };
    expect(serializeMapUrlState({ ...DEFAULT_MAP_URL_STATE, view: topDown })).toBe(
      'v=76.5133,35.8825,12500.5',
    );
    // A default pitch is kept when a later angle is not default.
    expect(serializeMapUrlState({ ...DEFAULT_MAP_URL_STATE, view: { ...topDown, roll: 3 } })).toBe(
      'v=76.5133,35.8825,12500.5,0,-90,3',
    );
  });

  it('never uses exponents or trailing zeros, and never prints -0', () => {
    const view = { lon: -0.0000001, lat: 0.1 + 0.2, height: 1e7, heading: 0, pitch: -90, roll: 0 };
    expect(serializeMapUrlState({ ...DEFAULT_MAP_URL_STATE, view })).toBe('v=0,0.3,10000000');
  });

  it('clamps and wraps out-of-range values so the result always parses back', () => {
    const wild: MapUrlState = {
      view: { lon: 190, lat: 95, height: -9999, heading: 725, pitch: -120, roll: 0 },
      basemap: 'dark',
      exaggeration: 80,
      layers: [
        { id: 'ok', opacity: 7 },
        { id: 'Not Valid', opacity: 1 },
        { id: 'ok', opacity: 0.2 },
      ],
    };
    const text = serializeMapUrlState(wild);
    expect(text).toBe('v=-170,90,-500,5&b=dark&x=5&l=ok');
    expect(serializeMapUrlState(parseMapUrlState(text))).toBe(text);
  });

  it('skips a view with non-finite numbers', () => {
    expect(
      serializeMapUrlState({ ...DEFAULT_MAP_URL_STATE, view: { ...K2, height: Number.NaN } }),
    ).toBe('');
  });
});

describe('parseMapUrlState', () => {
  it('round-trips a full state exactly', () => {
    const text = serializeMapUrlState(full);
    expect(parseMapUrlState(text)).toEqual(full);
    expect(parseMapUrlState(`#${text}`)).toEqual(full);
  });

  it('is stable: text -> state -> text is the identity for anything it wrote', () => {
    const samples: MapUrlState[] = [
      DEFAULT_MAP_URL_STATE,
      full,
      { ...full, basemap: 'terrain', exaggeration: 1, layers: [] },
      {
        ...full,
        view: {
          lon: 179.9999996,
          lat: -89.9999999,
          height: 0.04,
          heading: 359.996,
          pitch: 0,
          roll: -0.004,
        },
      },
      {
        ...full,
        view: { lon: 67.0011, lat: 24.8607, height: 250, heading: 90, pitch: -90, roll: 0 },
      },
    ];
    for (const sample of samples) {
      const once = serializeMapUrlState(sample);
      const twice = serializeMapUrlState(parseMapUrlState(once));
      expect(twice).toBe(once);
      expect(parseMapUrlState(twice)).toEqual(parseMapUrlState(once));
    }
  });

  it('survives many random states without drifting', () => {
    let seed = 42;
    const random = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let index = 0; index < 500; index += 1) {
      const state: MapUrlState = {
        view: {
          lon: random() * 360 - 180,
          lat: random() * 180 - 90,
          height: 10 ** (random() * 7.5),
          heading: random() * 360,
          pitch: random() * -90,
          roll: random() < 0.8 ? 0 : random() * 10 - 5,
        },
        basemap:
          (['terrain', 'satellite', 'streets', 'dark'] as const)[Math.floor(random() * 4)] ??
          'terrain',
        exaggeration: 1 + Math.round(random() * 40) / 10,
        layers:
          random() < 0.5
            ? []
            : [{ id: `layer-${index}`, opacity: Math.round(random() * 100) / 100 }],
      };
      const text = serializeMapUrlState(state);
      const parsed = parseMapUrlState(text);
      expect(serializeMapUrlState(parsed), text).toBe(text);
      expect(parsed.basemap).toBe(state.basemap);
      expect(parsed.exaggeration).toBe(state.exaggeration);
      expect(parsed.view?.lon).toBeCloseTo(state.view?.lon ?? 0, 5);
      expect(parsed.view?.lat).toBeCloseTo(state.view?.lat ?? 0, 5);
    }
  });

  it('returns defaults for an empty or missing fragment', () => {
    for (const text of ['', '#', '#&&', 'unrelated=1']) {
      expect(parseMapUrlState(text), text).toEqual(DEFAULT_MAP_URL_STATE);
    }
  });

  it('keeps the valid fields of a partly broken link', () => {
    expect(parseMapUrlState('#v=banana&b=dark&x=3')).toEqual({
      ...DEFAULT_MAP_URL_STATE,
      basemap: 'dark',
      exaggeration: 3,
    });
    expect(parseMapUrlState('#v=70,30,5000&b=moon&x=two').view).toEqual({
      lon: 70,
      lat: 30,
      height: 5000,
      heading: 0,
      pitch: -90,
      roll: 0,
    });
  });

  it.each([
    ['too few numbers', 'v=70,30'],
    ['too many numbers', 'v=70,30,5000,0,-90,0,1'],
    ['longitude out of range', 'v=181,30,5000'],
    ['latitude out of range', 'v=70,-91,5000'],
    ['height out of range', 'v=70,30,1e99'],
    ['exponent notation', 'v=7e1,30,5000'],
    ['hexadecimal', 'v=0x46,30,5000'],
    ['Infinity', 'v=70,30,Infinity'],
    ['NaN', 'v=NaN,30,5000'],
    ['empty parts', 'v=70,,5000'],
    ['spaces', 'v=70, 30, 5000'],
    ['pitch above the horizon limit', 'v=70,30,5000,0,120'],
    ['script injection', 'v=<script>alert(1)</script>'],
  ])('drops an invalid view: %s', (_name, text) => {
    expect(parseMapUrlState(text).view).toBeNull();
  });

  it.each(['x=0.5', 'x=5.1', 'x=-2', 'x=', 'x=abc', 'x=1e0', 'x=Infinity'])(
    'falls back to true scale for exaggeration %s',
    (text) => {
      expect(parseMapUrlState(text).exaggeration).toBe(1);
    },
  );

  it('falls back to the default basemap for an unknown one', () => {
    for (const text of ['b=', 'b=Streets', 'b=__proto__', 'b=satellite%00']) {
      expect(parseMapUrlState(text).basemap, text).toBe('terrain');
    }
  });

  it('keeps layer order, drops broken and duplicate entries', () => {
    expect(
      parseMapUrlState('l=roads~0.5,,BAD,rail~2,rail~abc,roads~0.1,rail,x~0.25~0.5,borders~0')
        .layers,
    ).toEqual([
      { id: 'roads', opacity: 0.5 },
      { id: 'rail', opacity: 1 },
      { id: 'borders', opacity: 0 },
    ]);
  });

  it('drops layers that are not registered when told which ones are', () => {
    const known = new Set(['roads']);
    expect(parseMapUrlState('l=roads,ghosts~0.5', { knownLayerIds: known }).layers).toEqual([
      { id: 'roads', opacity: 1 },
    ]);
    expect(parseMapUrlState('l=roads,ghosts', { knownLayerIds: new Set() }).layers).toEqual([]);
  });

  it('copes with hostile input without throwing', () => {
    const hostile = [
      '%',
      '%E0%A4%A',
      'v=%00,%00,%00',
      `l=${'a,'.repeat(5000)}`,
      `v=${'9'.repeat(400)},1,1`,
      'x'.repeat(10_000),
      'v=70,30,5000&v=0,0,0',
      '__proto__=1&constructor=2',
      'l=~~~~,~1,a~,~',
    ];
    for (const text of hostile) {
      expect(() => parseMapUrlState(text), text.slice(0, 40)).not.toThrow();
      const state = parseMapUrlState(text);
      expect(serializeMapUrlState(parseMapUrlState(serializeMapUrlState(state)))).toBe(
        serializeMapUrlState(state),
      );
    }
    expect(parseMapUrlState(`l=${'a,'.repeat(5000)}`)).toEqual(DEFAULT_MAP_URL_STATE);
  });

  it('accepts percent-encoded commas (links mangled by chat apps)', () => {
    expect(parseMapUrlState('v=70%2C30%2C5000&l=a%2Cb').view?.height).toBe(5000);
    expect(parseMapUrlState('v=70%2C30%2C5000&l=a%2Cb').layers).toHaveLength(2);
  });
});

describe('canonicalView / sameView', () => {
  it('wraps heading and longitude into range', () => {
    expect(canonicalView({ ...K2, heading: -90, lon: 436.5133 })).toEqual({
      ...K2,
      heading: 270,
      lon: 76.5133,
    });
    expect(canonicalView({ ...K2, heading: 359.999 }).heading).toBe(0);
    expect(canonicalView({ ...K2, lon: -180 }).lon).toBe(180);
  });

  it('treats views that differ below the URL precision as the same', () => {
    expect(sameView(K2, { ...K2, lon: K2.lon + 2e-7, height: K2.height + 0.02 })).toBe(true);
    expect(sameView(K2, { ...K2, lon: K2.lon + 2e-6 })).toBe(false);
    expect(sameView(K2, null)).toBe(false);
    expect(sameView(null, null)).toBe(true);
  });
});

describe('canonicalFragment', () => {
  it('normalises equivalent fragments to the same text', () => {
    expect(canonicalFragment('#b=dark&v=70.0,30.00,5000.0,0,-90,0&x=1')).toBe(
      'v=70,30,5000&b=dark',
    );
  });
});
