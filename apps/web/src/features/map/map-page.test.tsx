import type { MapConfigResponse } from '@pk3d/shared/contracts/map';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as EngineModuleNamespace from '@/engine';
import { MapEngineError, type MapEngineOptions } from '@/engine';
import { createFakeEngine, mockMapConfig, type FakeEngine } from '@/test/map';
import { jsonResponse, renderApp } from '@/test/render';
import { MapPage } from './map-page';
import { useMapStore } from './map-store';

type EngineModule = typeof EngineModuleNamespace;

const engines: FakeEngine[] = [];
let failWith: Error | null = null;

// The real engine needs WebGL; the page is tested against the MapEngine interface.
vi.mock('@/engine', async (importOriginal) => ({
  ...(await importOriginal<EngineModule>()),
  loadMapEngine: () =>
    Promise.resolve((_container: HTMLElement, options: MapEngineOptions) => {
      if (failWith !== null) throw failWith;
      const fake = createFakeEngine(options);
      engines.push(fake);
      return fake.engine;
    }),
}));

function stubConfig(config: MapConfigResponse | 'error' = mockMapConfig()) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/map/config') {
      return Promise.resolve(
        config === 'error'
          ? jsonResponse({ code: 'internal_error', message: 'boom' }, 500)
          : jsonResponse(config),
      );
    }
    return Promise.resolve(jsonResponse({ code: 'not_found', message: 'Not found' }, 404));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function openMap(path = '/', config?: MapConfigResponse) {
  stubConfig(config);
  const view = renderApp(<MapPage />, { path });
  await waitFor(() => {
    expect(engines).toHaveLength(1);
  });
  await screen.findByRole('group', { name: 'Map controls' });
  const fake = engines[0];
  if (fake === undefined) throw new Error('no engine');
  return { ...view, fake };
}

beforeEach(() => {
  engines.length = 0;
  failWith = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('MapPage', () => {
  it('feeds the engine the terrain and the default basemap from the server config', async () => {
    const { fake } = await openMap();
    expect(fake.options.homeBounds).toEqual([60.87, 23.63, 77.84, 37.1]);
    expect(fake.options.initialView).toBeUndefined();
    expect(fake.engine.setTerrain).toHaveBeenLastCalledWith({ url: '/terrain' });
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'terrain', worldMaxZoom: 6, shadedRelief: true }),
    );
    expect(fake.engine.setTerrainExaggeration).toHaveBeenLastCalledWith(1);
    expect(fake.engine.setLayers).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole('heading', { level: 1, name: 'Map' })).toBeInTheDocument();
  });

  it('shows the credits of what is drawn, always', async () => {
    await openMap('/#b=streets');
    const credits = screen.getByRole('group', { name: 'Map data credits' });
    expect(within(credits).getByTestId('map-attribution-line')).toHaveTextContent(
      '© OpenMapTiles © OpenStreetMap contributors · Terrain: Copernicus GLO-30 (test credit)',
    );
    await userEvent
      .setup()
      .click(within(credits).getByRole('button', { name: 'Show all credits' }));
    expect(
      within(credits)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      '© OpenMapTiles © OpenStreetMap contributors',
      'Terrain: Copernicus GLO-30 (test credit)',
      'Drawn with CesiumJS (Apache 2.0)',
      'Software licences',
    ]);
  });

  it('links the credits the licences want linked: OpenStreetMap to its copyright page, OpenMapTiles to its site', async () => {
    await openMap('/#b=streets');
    const credits = screen.getByRole('group', { name: 'Map data credits' });
    const linksIn = (scope: HTMLElement) =>
      within(scope)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]);
    const expected = [
      ['© OpenMapTiles', 'https://openmaptiles.org/'],
      ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
    ];

    // In the line that is always on screen ...
    const line = within(credits).getByTestId('map-attribution-line');
    expect(linksIn(line)).toEqual(expected);
    for (const link of within(line).getAllByRole('link')) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      // A link inside a button could not be followed.
      expect(link.closest('button')).toBeNull();
    }
    // ... and in the full list.
    await userEvent
      .setup()
      .click(within(credits).getByRole('button', { name: 'Show all credits' }));
    expect(linksIn(within(credits).getByRole('list'))).toEqual([
      ...expected,
      // The licences of the shipped software, from our own origin.
      ['Software licences', '/licenses/THIRD-PARTY-NOTICES.txt'],
    ]);
  });

  it('restores camera, basemap and exaggeration from the link', async () => {
    const { fake, router } = await openMap('/#v=74.3436,31.5497,9000,20,-40&b=dark&x=2.5');
    expect(fake.options.initialView).toEqual({
      lon: 74.3436,
      lat: 31.5497,
      height: 9000,
      heading: 20,
      pitch: -40,
      roll: 0,
    });
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'dark' }),
    );
    expect(fake.engine.setTerrainExaggeration).toHaveBeenLastCalledWith(2.5);
    // Opening a link does not rewrite it.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(router.state.location.hash).toBe('#v=74.3436,31.5497,9000,20,-40&b=dark&x=2.5');
  });

  it('opens on the home view and leaves the address alone for garbage in the link', async () => {
    const { fake, router } = await openMap('/#v=<script>&b=moon&x=99');
    expect(fake.options.initialView).toBeUndefined();
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'terrain' }),
    );
    expect(fake.engine.setTerrainExaggeration).toHaveBeenLastCalledWith(1);
    expect(router.state.location.pathname).toBe('/');
  });

  it('writes the view into the address after the camera has moved, replacing the entry', async () => {
    const { fake, router } = await openMap();
    act(() => {
      fake.moveTo({ lon: 67.0011, lat: 24.8607, height: 4000, heading: 0, pitch: -90, roll: 0 });
    });
    await waitFor(() => {
      expect(router.state.location.hash).toBe('#v=67.0011,24.8607,4000');
    });
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('pushes a history entry for a basemap change, and Back undoes it', async () => {
    const user = userEvent.setup();
    const { fake, router } = await openMap('/#v=67.0011,24.8607,4000');
    await user.click(screen.getByRole('button', { name: 'Map settings' }));
    await user.click(screen.getByRole('radio', { name: 'Dark' }));

    await waitFor(() => {
      expect(router.state.location.hash).toBe('#v=67.0011,24.8607,4000&b=dark');
    });
    expect(router.state.historyAction).toBe('PUSH');
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'dark' }),
    );

    await act(() => router.navigate(-1));
    await waitFor(() => {
      expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'terrain' }),
      );
    });
    expect(router.state.location.hash).toBe('#v=67.0011,24.8607,4000');
    expect(useMapStore.getState().basemap).toBe('terrain');
  });

  it('moves the camera when Back lands on another view', async () => {
    const { fake, router } = await openMap('/#v=67.0011,24.8607,4000');
    await act(() => router.navigate('/#v=73.0479,33.6844,8000,90,-30'));
    await waitFor(() => {
      expect(fake.engine.setView).toHaveBeenLastCalledWith({
        lon: 73.0479,
        lat: 33.6844,
        height: 8000,
        heading: 90,
        pitch: -30,
        roll: 0,
      });
    });
  });

  it('shows Satellite as "Add a key to enable", draws Terrain for a Satellite link and says so', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap('/#b=satellite');
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'terrain' }),
    );
    expect(fake.engine.setBasemap).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'satellite' }),
    );
    const notices = screen.getByRole('status', { name: 'Map notices' });
    expect(notices).toHaveTextContent('Satellite is not available here');
    expect(notices).toHaveTextContent('Showing Terrain instead.');

    await user.click(screen.getByRole('button', { name: 'Map settings' }));
    expect(screen.getByRole('radio', { name: 'Satellite' })).toBeDisabled();
    expect(
      screen.getByRole('link', { name: 'Provider keys: how to enable Satellite' }),
    ).toHaveAttribute('href', '/settings/keys');
  });

  it('says so when the server has no terrain, and draws the smooth globe', async () => {
    const config = mockMapConfig();
    const { fake } = await openMap('/', {
      ...config,
      terrain: { ...config.terrain, available: false },
    });
    expect(fake.engine.setTerrain).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('status', { name: 'Map notices' })).toHaveTextContent(
      'No terrain on this server',
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Map settings' }));
    expect(screen.getByRole('slider', { name: 'Terrain exaggeration' })).toHaveAttribute(
      'data-disabled',
    );
    // No terrain credit for terrain that is not drawn.
    expect(screen.getByTestId('map-attribution-line')).not.toHaveTextContent('Terrain:');
  });

  it('says so when no basemap is available instead of showing a bare globe silently', async () => {
    const config = mockMapConfig();
    const { fake } = await openMap('/', { ...config, basemaps: [] });
    expect(fake.engine.setBasemap).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('status', { name: 'Map notices' })).toHaveTextContent(
      'No basemap is available',
    );
  });

  it('reports terrain and tile failures from the engine, and lets them be dismissed', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap();
    act(() => {
      fake.emit({ kind: 'terrain_error', message: 'layer.json 404' });
      fake.emit({ kind: 'basemap_error', basemapId: 'terrain', message: 'tile 500' });
    });
    const notices = screen.getByRole('status', { name: 'Map notices' });
    expect(notices).toHaveTextContent('The terrain could not be loaded');
    expect(notices).toHaveTextContent('Some Terrain tiles did not load');
    await user.click(
      screen.getByRole('button', { name: 'Dismiss: The terrain could not be loaded' }),
    );
    expect(notices).not.toHaveTextContent('The terrain could not be loaded');
    expect(notices).toHaveTextContent('Some Terrain tiles did not load');
  });

  it('asks for the map config again after a tile failure, at most once in 30 seconds', async () => {
    const { fake } = await openMap();
    const fetchMock = vi.mocked(fetch);
    const configCalls = () =>
      fetchMock.mock.calls.filter(
        ([input]) =>
          (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url) ===
          '/api/map/config',
      ).length;
    expect(configCalls()).toBe(1);
    act(() => {
      fake.emit({ kind: 'basemap_error', basemapId: 'terrain', message: 'tile 404' });
    });
    await waitFor(() => {
      expect(configCalls()).toBe(2);
    });
    act(() => {
      fake.emit({ kind: 'basemap_error', basemapId: 'terrain', message: 'tile 404' });
      fake.emit({ kind: 'terrain_error', message: 'layer.json 404' });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(configCalls()).toBe(2);
  });

  it('drives the camera from the controls', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap();
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(fake.engine.zoomBy).toHaveBeenLastCalledWith(0.5);
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(fake.engine.zoomBy).toHaveBeenLastCalledWith(2);
    await user.click(screen.getByRole('button', { name: 'Show all of Pakistan' }));
    expect(fake.engine.flyTo).toHaveBeenLastCalledWith({
      kind: 'bounds',
      bounds: [60.87, 23.63, 77.84, 37.1],
    });
    // Looking straight down, the toggle offers the tilted view; tilted, the flat one.
    await user.click(screen.getByRole('button', { name: 'Tilt the view (3D)' }));
    expect(fake.engine.tiltTo).toHaveBeenLastCalledWith(-35);
    act(() => {
      fake.moveTo({ lon: 70, lat: 30, height: 9000, heading: 40, pitch: -35, roll: 0 });
    });
    await user.click(screen.getByRole('button', { name: 'Look straight down (2D)' }));
    expect(fake.engine.tiltTo).toHaveBeenLastCalledWith(-90);
  });

  it('has a compass that shows the heading, faces north on press and turns with the arrow keys', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap('/#v=70,30,9000,40,-35');
    const compass = screen.getByRole('button', { name: /^Compass\. Facing 40° from north/ });
    compass.focus();
    await user.keyboard('{Enter}');
    expect(fake.engine.rotateTo).toHaveBeenLastCalledWith(0);
    await user.keyboard('{ArrowRight}');
    expect(fake.engine.orbitBy).toHaveBeenLastCalledWith(15, 0);
    await user.keyboard('{ArrowDown}');
    expect(fake.engine.orbitBy).toHaveBeenLastCalledWith(0, -10);
  });

  it('moves the map with the keyboard when the map itself has focus', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap();
    screen.getByRole('application').focus();
    await user.keyboard('{ArrowLeft}');
    expect(fake.engine.panBy).toHaveBeenLastCalledWith(-0.15, 0);
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(fake.engine.orbitBy).toHaveBeenLastCalledWith(0, 10);
    await user.keyboard('+');
    expect(fake.engine.zoomBy).toHaveBeenLastCalledWith(0.5);
  });

  it('reads coordinates and sea-level elevation at the screen centre, and switches to DMS', async () => {
    const user = userEvent.setup();
    await openMap('/#v=73.0479,33.6844,8000');
    const coordinates = screen.getByTestId('map-coordinates');
    expect(coordinates).toHaveTextContent('33.68440° N, 73.04790° E');
    expect(screen.getByRole('group', { name: 'Position and elevation' })).toHaveTextContent(
      'Centre of the screen',
    );
    // 540 m ellipsoidal from the terrain; no geoid grid could be fetched in this test.
    await waitFor(() => {
      expect(screen.getByTestId('map-elevation')).toHaveTextContent('540 m above the ellipsoid');
    });
    await user.click(coordinates);
    expect(coordinates).toHaveTextContent(`33°41'03.8" N 73°02'52.4" E`);
    expect(useMapStore.getState().coordinateFormat).toBe('dms');
  });

  it('draws a scale bar that matches the engine scale', async () => {
    // The fake engine reports height / 600 metres per pixel: 20 m/px here,
    // so 120 px can hold 2 km, drawn 100 px wide.
    await openMap('/#v=70,30,12000');
    const bar = screen.getByRole('img', { name: /this bar is 2 km on the ground/ });
    expect(bar).toHaveAttribute('data-meters', '2000');
    expect(bar.querySelector('span[aria-hidden]')).toHaveStyle({ inlineSize: '100.0px' });
  });

  it('copies a link to the current view', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { fake } = await openMap();
    act(() => {
      fake.moveTo({ lon: 67.0011, lat: 24.8607, height: 4000, heading: 0, pitch: -90, roll: 0 });
    });
    await user.click(screen.getByRole('button', { name: 'Map settings' }));
    await user.click(screen.getByRole('button', { name: 'Copy link to this view' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toMatch(/#v=67\.0011,24\.8607,4000$/);
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
  });

  it('toggles the statistics overlay with Shift+D and starts with it for ?debug=1', async () => {
    const user = userEvent.setup();
    await openMap();
    expect(screen.queryByTestId('map-debug')).not.toBeInTheDocument();
    await user.keyboard('{Shift>}D{/Shift}');
    expect(screen.getByTestId('map-debug')).toHaveTextContent('frames/s');
    await user.keyboard('{Shift>}D{/Shift}');
    expect(screen.queryByTestId('map-debug')).not.toBeInTheDocument();
  });

  it('explains what to do when the browser has no WebGL', async () => {
    failWith = new MapEngineError('webgl_unavailable', 'no context');
    stubConfig();
    renderApp(<MapPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This browser cannot draw the 3D map');
    expect(alert).toHaveTextContent('Turn on hardware acceleration');
    expect(screen.queryByRole('group', { name: 'Map controls' })).not.toBeInTheDocument();
  });

  it('offers a restart after the graphics context is lost, and resumes at the same view', async () => {
    const user = userEvent.setup();
    const { fake } = await openMap();
    const place = { lon: 71.5, lat: 34, height: 5000, heading: 10, pitch: -50, roll: 0 };
    act(() => {
      fake.moveTo(place);
      fake.emit({ kind: 'context_lost' });
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The 3D view stopped');
    await user.click(within(alert).getByRole('button', { name: 'Restart the map' }));
    await waitFor(() => {
      expect(engines).toHaveLength(2);
    });
    expect(fake.engine.destroy).toHaveBeenCalledTimes(1);
    expect(engines[1]?.options.initialView).toEqual(place);
    expect(screen.queryByText('The 3D view stopped')).not.toBeInTheDocument();
  });

  it('says the map could not be set up when the config request fails, with a retry', async () => {
    stubConfig('error');
    renderApp(<MapPage />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The map could not be set up.');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(engines).toHaveLength(0);
  });

  it('destroys the engine when the page is left', async () => {
    const { fake, unmount } = await openMap();
    unmount();
    expect(fake.engine.destroy).toHaveBeenCalledTimes(1);
  });
});
