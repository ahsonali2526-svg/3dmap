import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraView } from '@/engine';
import { nearlySameView, type MapUrlState } from './url-state';
import { MapUrlSync, type HistoryMode, type MapSettings } from './url-sync';

const LAHORE: CameraView = {
  lon: 74.3436,
  lat: 31.5497,
  height: 9000,
  heading: 20,
  pitch: -40,
  roll: 0,
};

function setup(initialFragment = '') {
  const world = {
    view: null as CameraView | null,
    settings: { basemap: 'terrain', exaggeration: 1, layers: [] } as MapSettings,
    fragment: initialFragment.replace(/^#/, ''),
    writes: [] as { fragment: string; mode: HistoryMode }[],
    applied: [] as MapUrlState[],
  };
  const sync = new MapUrlSync(
    {
      getView: () => world.view,
      getSettings: () => world.settings,
      navigate: (fragment, mode) => {
        world.fragment = fragment;
        world.writes.push({ fragment, mode });
      },
      applyExternal: (state) => {
        world.applied.push(state);
        world.view = state.view;
        world.settings = {
          basemap: state.basemap,
          exaggeration: state.exaggeration,
          layers: state.layers,
        };
      },
      viewDebounceMs: 300,
      sliderDebounceMs: 600,
    },
    initialFragment,
  );
  return { world, sync };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MapUrlSync', () => {
  it('replaces the URL once, after the camera has been quiet', () => {
    const { world, sync } = setup();
    for (let step = 0; step < 20; step += 1) {
      world.view = { ...LAHORE, lon: LAHORE.lon + step * 0.01 };
      sync.viewChanged();
      vi.advanceTimersByTime(100);
    }
    expect(world.writes).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(world.writes).toEqual([{ fragment: 'v=74.5336,31.5497,9000,20,-40', mode: 'replace' }]);
  });

  it('does not write when the camera comes to rest where the URL already says', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000,20,-40');
    world.view = LAHORE;
    sync.viewChanged();
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
  });

  it('keeps a restored link exact when the engine reads back a rounding step away', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000,20,-40');
    world.view = { ...LAHORE, lon: 74.3436004, height: 9000.06, heading: 20.006 };
    sync.viewChanged();
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
    expect(sync.fragment()).toBe('v=74.3436,31.5497,9000,20,-40');
  });

  it('pushes a basemap change at once and keeps the camera in the link', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    world.settings = { ...world.settings, basemap: 'dark' };
    sync.settingChanged('discrete');
    expect(world.writes).toEqual([
      { fragment: 'v=74.3436,31.5497,9000,20,-40&b=dark', mode: 'push' },
    ]);
  });

  it('pushes one entry for a whole slider drag', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    for (const exaggeration of [1.1, 1.5, 2, 2.4]) {
      world.settings = { ...world.settings, exaggeration };
      sync.settingChanged('continuous');
      vi.advanceTimersByTime(200);
    }
    expect(world.writes).toEqual([]);
    vi.advanceTimersByTime(600);
    expect(world.writes).toEqual([
      { fragment: 'v=74.3436,31.5497,9000,20,-40&x=2.4', mode: 'push' },
    ]);
  });

  it('does not downgrade a pending push when the camera also moves', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    world.settings = { ...world.settings, exaggeration: 3 };
    sync.settingChanged('continuous');
    sync.viewChanged();
    vi.advanceTimersByTime(1000);
    expect(world.writes.map((write) => write.mode)).toEqual(['push']);
  });

  it('for Home: saves the current view, then pushes the new one when the flight ends', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.beginDiscreteMove();
    expect(world.writes).toEqual([{ fragment: 'v=74.3436,31.5497,9000,20,-40', mode: 'replace' }]);

    // The flight: many view changes, then rest.
    for (let step = 1; step <= 10; step += 1) {
      world.view = { ...LAHORE, height: 9000 + step * 100_000, pitch: -90, heading: 0 };
      sync.viewChanged();
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(300);
    expect(world.writes).toHaveLength(2);
    expect(world.writes[1]).toEqual({ fragment: 'v=74.3436,31.5497,1009000', mode: 'push' });

    // Afterwards, ordinary movement replaces again.
    world.view = { ...LAHORE, height: 500_000, pitch: -90, heading: 0 };
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    expect(world.writes[2]?.mode).toBe('replace');
  });

  it('for Home on the home view: nothing moves, nothing is pushed, and the next drag replaces as usual', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000,20,-40');
    world.view = LAHORE;

    // Home is pressed where the camera already is: the flight ends without a view change.
    sync.beginDiscreteMove();
    sync.endDiscreteMove();
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);

    // Minutes later, an ordinary drag.
    vi.advanceTimersByTime(5 * 60_000);
    world.view = { ...LAHORE, lon: LAHORE.lon + 0.5 };
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    expect(world.writes).toEqual([{ fragment: 'v=74.8436,31.5497,9000,20,-40', mode: 'replace' }]);
  });

  it('for Home as a jump (reduced motion): the arrival is pushed although the view change comes after the flight ended', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.beginDiscreteMove();
    expect(world.writes).toHaveLength(1);

    // The camera is already there when the flight reports its end; the frame
    // that announces the new view is drawn afterwards.
    world.view = { ...LAHORE, height: 2_000_000, pitch: -90, heading: 0 };
    sync.endDiscreteMove();
    expect(world.writes[1]).toEqual({ fragment: 'v=74.3436,31.5497,2000000', mode: 'push' });
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    expect(world.writes).toHaveLength(2);

    // And the push does not linger.
    world.view = { ...LAHORE, height: 500_000, pitch: -90, heading: 0 };
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    expect(world.writes[2]?.mode).toBe('replace');
  });

  it('for Home interrupted in flight: the scheduled push is kept', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.beginDiscreteMove();
    world.view = { ...LAHORE, height: 300_000 };
    sync.viewChanged();
    sync.endDiscreteMove(); // the person grabbed the map
    vi.advanceTimersByTime(300);
    expect(world.writes[1]?.mode).toBe('push');
  });

  it('applies Back and Forward to the map and writes nothing back', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000,20,-40&b=dark');
    world.view = LAHORE;
    world.settings = { ...world.settings, basemap: 'dark' };

    sync.locationChanged('#v=67.0011,24.8607,4000&b=streets&x=2');
    expect(world.applied).toEqual([
      {
        view: { lon: 67.0011, lat: 24.8607, height: 4000, heading: 0, pitch: -90, roll: 0 },
        basemap: 'streets',
        exaggeration: 2,
        layers: [],
      },
    ]);
    // The engine reports the jump; that must not produce a write.
    sync.viewChanged();
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
  });

  it('goes home when Back lands on a link without a view', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000');
    sync.locationChanged('');
    expect(world.applied).toHaveLength(1);
    expect(world.applied[0]?.view).toBeNull();
    expect(world.applied[0]?.basemap).toBe('terrain');
  });

  it('ignores the echo of its own writes, even when the router re-encodes them', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    sync.locationChanged(`#${world.fragment}`);
    sync.locationChanged(`#${world.fragment.replaceAll(',', '%2C')}`);
    expect(world.applied).toEqual([]);
  });

  it('cancels a pending write when the location changes from outside', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.locationChanged('#b=dark');
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
    expect(world.applied).toHaveLength(1);
  });

  it('flush writes what is pending and returns the link text', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    expect(sync.flush()).toBe('v=74.3436,31.5497,9000,20,-40');
    expect(world.writes).toEqual([{ fragment: 'v=74.3436,31.5497,9000,20,-40', mode: 'replace' }]);
    vi.advanceTimersByTime(1000);
    expect(world.writes).toHaveLength(1);
    expect(sync.flush()).toBe('v=74.3436,31.5497,9000,20,-40');
  });

  it("Copy link in the first frame of the Home flight keeps the flight's push", () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.beginDiscreteMove();
    expect(world.writes).toHaveLength(1);

    // Copy link before the camera has reported moving: nothing new to write.
    expect(sync.flush()).toBe('v=74.3436,31.5497,9000,20,-40');
    expect(world.writes).toHaveLength(1);

    // The flight then arrives; its arrival is still pushed, so Back returns.
    world.view = { ...LAHORE, height: 2_000_000, pitch: -90, heading: 0 };
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    sync.endDiscreteMove();
    expect(world.writes[1]).toEqual({ fragment: 'v=74.3436,31.5497,2000000', mode: 'push' });
    expect(world.writes).toHaveLength(2);
  });

  it('describes the map before the engine exists from the link alone', () => {
    const { world, sync } = setup('#v=74.3436,31.5497,9000,20,-40');
    world.settings = { ...world.settings, basemap: 'streets' };
    sync.settingChanged('discrete');
    expect(world.writes).toEqual([
      { fragment: 'v=74.3436,31.5497,9000,20,-40&b=streets', mode: 'push' },
    ]);
  });

  it('normalises a garbage fragment on the first real change, not before', () => {
    const { world, sync } = setup('#v=banana&b=moon&zzz');
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
    world.view = LAHORE;
    sync.viewChanged();
    vi.advanceTimersByTime(300);
    expect(world.writes).toEqual([{ fragment: 'v=74.3436,31.5497,9000,20,-40', mode: 'replace' }]);
  });

  it('does nothing after dispose', () => {
    const { world, sync } = setup();
    world.view = LAHORE;
    sync.viewChanged();
    sync.dispose();
    sync.settingChanged('discrete');
    sync.locationChanged('#b=dark');
    vi.advanceTimersByTime(1000);
    expect(world.writes).toEqual([]);
    expect(world.applied).toEqual([]);
  });
});

describe('nearlySameView', () => {
  it('accepts read-back noise and rejects a real move', () => {
    expect(nearlySameView(LAHORE, { ...LAHORE, lat: LAHORE.lat + 1e-6, heading: 20.02 })).toBe(
      true,
    );
    expect(nearlySameView(LAHORE, { ...LAHORE, lat: LAHORE.lat + 1e-5 })).toBe(false);
    expect(nearlySameView(LAHORE, { ...LAHORE, height: 9001 })).toBe(false);
    expect(nearlySameView(LAHORE, { ...LAHORE, heading: 20.1 })).toBe(false);
    expect(nearlySameView({ ...LAHORE, heading: 359.99 }, { ...LAHORE, heading: 0.01 })).toBe(true);
    // From orbit, a metre of height is noise.
    const orbit = { ...LAHORE, height: 20_000_000 };
    expect(nearlySameView(orbit, { ...orbit, height: 20_000_005 })).toBe(true);
  });
});
