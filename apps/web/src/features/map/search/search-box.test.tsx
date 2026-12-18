import type { SearchResponse, SearchResult } from '@pk3d/shared/contracts/search';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as EngineModuleNamespace from '@/engine';
import type { MapEngineOptions } from '@/engine';
import { createFakeEngine, mockMapConfig, type FakeEngine } from '@/test/map';
import { jsonResponse, renderApp } from '@/test/render';
import { MapPage } from '../map-page';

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

const result = (
  overrides: Partial<SearchResult> & Pick<SearchResult, 'id' | 'kind' | 'name'>,
): SearchResult => ({
  source: 'places',
  nameEn: null,
  nameUr: null,
  lon: 74.3436,
  lat: 31.5497,
  bounds: null,
  population: null,
  ele: null,
  rank: 1,
  dataset: 'osm-places',
  datasetTitle: 'OpenStreetMap places',
  datasetStatus: 'reference',
  ...overrides,
});

const LAHORE = result({
  id: 'osm-places:n1',
  kind: 'city',
  name: 'لاہور',
  nameEn: 'Lahore',
  nameUr: 'لاہور',
  population: 13_004_135,
});
const PUNJAB = result({
  id: 'geoboundaries-gbopen-pak:1:P1',
  source: 'admin',
  kind: 'province',
  name: 'Punjab',
  lon: 72.5,
  lat: 30.8,
  bounds: [69.3, 27.7, 75.4, 34.0],
  rank: 2,
  dataset: 'geoboundaries-gbopen-pak',
  datasetTitle: 'geoBoundaries gbOpen Pakistan',
  datasetStatus: 'provisional',
});

function stubApi(search: SearchResponse) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/map/config') return Promise.resolve(jsonResponse(mockMapConfig()));
    if (url.startsWith('/api/search?')) return Promise.resolve(jsonResponse(search));
    return Promise.resolve(jsonResponse({ code: 'not_found', message: 'Not found' }, 404));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function openMap(search: SearchResponse) {
  const fetchMock = stubApi(search);
  renderApp(<MapPage />, { path: '/' });
  await waitFor(() => {
    expect(engines).toHaveLength(1);
  });
  const input = await screen.findByRole('combobox', { name: 'Search places' });
  const fake = engines[0];
  if (fake === undefined) throw new Error('no engine');
  return { fake, input, fetchMock };
}

beforeEach(() => {
  engines.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('SearchBox', () => {
  it('finds a city, and Enter flies there and drops a pin', async () => {
    const user = userEvent.setup();
    const { fake, input, fetchMock } = await openMap({
      available: true,
      results: [LAHORE, PUNJAB],
    });
    await user.type(input, 'lahore');
    const list = await screen.findByRole('listbox', { name: 'Places found' });
    const options = await within(list).findAllByRole('option');
    expect(options[0]).toHaveTextContent('Lahore');
    expect(options[0]).toHaveTextContent('لاہور');
    expect(options[0]).toHaveTextContent('City · population 13,004,135');
    expect(options[1]).toHaveTextContent(
      'Provisional boundary: \u2068geoBoundaries gbOpen Pakistan\u2069',
    );
    expect(
      fetchMock.mock.calls.some(
        ([url]) => typeof url === 'string' && url.startsWith('/api/search?q=lahore'),
      ),
    ).toBe(true);

    await user.keyboard('{Enter}');
    expect(fake.engine.flyTo).toHaveBeenLastCalledWith({
      kind: 'point',
      lon: 74.3436,
      lat: 31.5497,
      range: 60_000,
      height: undefined,
    });
    expect(fake.engine.setMarker).toHaveBeenLastCalledWith({
      lon: 74.3436,
      lat: 31.5497,
      label: 'Lahore',
    });
    expect(input).toHaveValue('Lahore');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('flies to the extent of a province, with room around it', async () => {
    const user = userEvent.setup();
    const { fake, input } = await openMap({ available: true, results: [LAHORE, PUNJAB] });
    await user.type(input, 'pun');
    const list = await screen.findByRole('listbox');
    await within(list).findAllByRole('option');
    await user.keyboard('{ArrowDown}');
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    const target = fake.engine.flyTo.mock.lastCall?.[0];
    expect(target?.kind).toBe('bounds');
    if (target?.kind !== 'bounds') throw new Error('expected bounds');
    expect(target.bounds[0]).toBeLessThan(69.3);
    expect(target.bounds[3]).toBeGreaterThan(34.0);
  });

  it('says so when search is not built, instead of "no results"', async () => {
    const user = userEvent.setup();
    const { input } = await openMap({ available: false, results: [] });
    await user.type(input, 'lahore');
    expect(
      await screen.findByText(/Place search is not built on this server yet/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No places match/)).not.toBeInTheDocument();
  });

  it('understands a typed position without asking the server', async () => {
    const user = userEvent.setup();
    const { fake, input, fetchMock } = await openMap({ available: true, results: [] });
    await user.type(input, '35.8825, 76.5133');
    const option = await screen.findByRole('option', { name: /Go to this position/ });
    await user.click(option);
    expect(fake.engine.flyTo).toHaveBeenLastCalledWith({
      kind: 'point',
      lon: 76.5133,
      lat: 35.8825,
      range: 8000,
    });
    expect(fake.engine.setMarker).toHaveBeenLastCalledWith(
      expect.objectContaining({ lon: 76.5133, lat: 35.8825 }),
    );
    expect(
      fetchMock.mock.calls.some(
        ([url]) => typeof url === 'string' && url.startsWith('/api/search'),
      ),
    ).toBe(false);
  });

  it('Escape closes the list, then clears the search and the pin', async () => {
    const user = userEvent.setup();
    const { fake, input } = await openMap({ available: true, results: [LAHORE] });
    await user.type(input, 'lahore');
    await screen.findByRole('option');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(fake.engine.setMarker).toHaveBeenLastCalledWith(null);
  });
});
