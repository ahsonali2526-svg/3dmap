import type { MapConfigResponse } from '@pk3d/shared/contracts/map';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as EngineModuleNamespace from '@/engine';
import type { MapEngineOptions } from '@/engine';
import { createFakeEngine, mockMapConfig, type FakeEngine } from '@/test/map';
import { jsonResponse, renderApp } from '@/test/render';
import { MapPage } from '../map-page';
import { MAP_STORE_DEFAULTS, useMapStore } from '../map-store';

type EngineModule = typeof EngineModuleNamespace;

const engines: FakeEngine[] = [];

vi.mock('@/engine', async (importOriginal) => ({
  ...(await importOriginal<EngineModule>()),
  loadMapEngine: () =>
    Promise.resolve((_container: HTMLElement, options: MapEngineOptions) => {
      const fake = createFakeEngine(options);
      engines.push(fake);
      return fake.engine;
    }),
}));

async function openPanel(config: MapConfigResponse = mockMapConfig()) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === '/api/map/config') return Promise.resolve(jsonResponse(config));
      return Promise.resolve(jsonResponse({ code: 'not_found', message: 'Not found' }, 404));
    }),
  );
  const user = userEvent.setup();
  renderApp(<MapPage />, { path: '/' });
  await waitFor(() => {
    expect(engines).toHaveLength(1);
  });
  await user.click(await screen.findByRole('button', { name: 'Map settings' }));
  const section = screen.getByRole('region', { name: 'Layers' });
  const fake = engines[0];
  if (fake === undefined) throw new Error('no engine');
  return { user, section, fake };
}

beforeEach(() => {
  engines.length = 0;
  useMapStore.setState({ ...MAP_STORE_DEFAULTS });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('LayersControl', () => {
  it('switches place names on with its dataset named, and off again', async () => {
    const { user, section, fake } = await openPanel();
    const checkbox = within(section).getByRole('checkbox', { name: 'Place names' });
    expect(checkbox).toBeEnabled();
    expect(checkbox).toHaveAccessibleDescription(
      'Data: \u2068OpenStreetMap places\u2069 (3 records)',
    );

    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(fake.engine.setLayers).toHaveBeenLastCalledWith([{ id: 'places', opacity: 1 }]);
    expect(within(section).getByRole('list', { name: 'Key for Place names' })).toHaveTextContent(
      'Lakes, rivers, glaciers',
    );
    expect(within(section).getByRole('slider', { name: 'Opacity of Place names' })).toBeVisible();

    await user.click(checkbox);
    expect(fake.engine.setLayers).toHaveBeenLastCalledWith([]);
  });

  it('lists the boundary layer as not built, with the command that builds it', async () => {
    const { section } = await openPanel();
    const checkbox = within(section).getByRole('checkbox', { name: 'Administrative boundaries' });
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAccessibleDescription(
      'Not built on this server yet. An administrator can build it with: \u2068bash pipeline/boundaries/build.sh\u2069',
    );
  });

  it('marks a loaded boundary dataset provisional and names it in the map credits', async () => {
    const config = mockMapConfig();
    const { user, section } = await openPanel({
      ...config,
      layers: [
        ...config.layers.filter((layer) => layer.id !== 'boundaries'),
        {
          id: 'boundaries',
          available: true,
          dataset: {
            id: 'geoboundaries-gbopen-pak',
            title: 'geoBoundaries gbOpen Pakistan',
            status: 'provisional',
            version: '8ce2700',
            records: 688,
            loadedAt: '2026-12-18T05:00:00.000Z',
          },
          attribution: 'Boundaries: geoBoundaries gbOpen (Runfola et al. 2020), provisional.',
        },
      ],
    });
    const row = section.querySelector<HTMLElement>('[data-layer="boundaries"]');
    if (row === null) throw new Error('no boundaries row');
    expect(within(row).getByText('Provisional')).toBeInTheDocument();
    await user.click(within(row).getByRole('checkbox', { name: 'Administrative boundaries' }));
    expect(
      within(row).getByRole('list', { name: 'Key for Administrative boundaries' }),
    ).toHaveTextContent('Tehsils');
    expect(
      screen.getAllByText((_, element) =>
        (element?.textContent ?? '').includes(
          '\u2068geoBoundaries gbOpen Pakistan\u2069 (provisional boundaries)',
        ),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('keeps a layer that is not built switched off and says how to build it', async () => {
    const config = mockMapConfig();
    const { section } = await openPanel({
      ...config,
      layers: [
        {
          id: 'places',
          available: false,
          reason: 'not_built',
          buildCommand: 'bash pipeline/places/build.sh',
          dataset: null,
        },
      ],
    });
    const checkbox = within(section).getByRole('checkbox', { name: 'Place names' });
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAccessibleDescription(
      'Not built on this server yet. An administrator can build it with: \u2068bash pipeline/places/build.sh\u2069',
    );
  });

  it('shows a failure when the layer cannot load its data, and clears it when it loads', async () => {
    const { user, section, fake } = await openPanel();
    await user.click(within(section).getByRole('checkbox', { name: 'Place names' }));
    act(() => {
      fake.emit({ kind: 'layer_status', layerId: 'places', status: 'error', message: 'HTTP 500' });
    });
    expect(await screen.findByText('Place names could not be loaded')).toBeInTheDocument();
    expect(
      within(section).getByText(
        'The data could not be loaded. The map will try again when you move it.',
      ),
    ).toBeInTheDocument();
    act(() => {
      fake.emit({ kind: 'layer_status', layerId: 'places', status: 'ok' });
    });
    await waitFor(() => {
      expect(screen.queryByText('Place names could not be loaded')).not.toBeInTheDocument();
    });
  });

  it('credits the layer dataset on the map while it is on', async () => {
    const { user, section } = await openPanel();
    await user.click(within(section).getByRole('checkbox', { name: 'Place names' }));
    expect(
      screen.getAllByText((_, element) =>
        (element?.textContent ?? '').includes('© OpenStreetMap contributors'),
      ).length,
    ).toBeGreaterThan(0);
  });
});
