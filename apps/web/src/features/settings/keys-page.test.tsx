import { FEATURE_IDS, featureDisabled, featureEnabled } from '@pk3d/shared/features';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { jsonResponse, renderApp } from '@/test/render';
import { KeysPage } from './keys-page';

function stubStatus(...responses: (() => Promise<Response>)[]) {
  const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>();
  for (const respond of responses) fetchMock.mockImplementationOnce(respond);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** A 200 from `GET /api/providers/status` listing `providers`. */
const ok = (providers: unknown) => () => Promise.resolve(jsonResponse({ providers }));

describe('KeysPage', () => {
  it('says the page is read-only and that keys live in the server .env', async () => {
    stubStatus(ok([]));
    renderApp(<KeysPage />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('This page is read-only');
    expect(note).toHaveTextContent("Keys are set in the server's .env file");
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await screen.findByRole('list', { name: 'Provider services' });
  });

  it('shows a loading state while the status is requested', async () => {
    let resolve: (response: Response) => void = () => undefined;
    const fetchMock = stubStatus(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    renderApp(<KeysPage />);

    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/providers/status');

    resolve(jsonResponse({ providers: [] }));
    await screen.findByRole('list', { name: 'Provider services' });
    expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
  });

  it('shows "Add a key to enable" with the variable to set for every missing key', async () => {
    stubStatus(ok(FEATURE_IDS.map((id) => featureDisabled(id, 'missing_key'))));
    renderApp(<KeysPage />);

    const list = await screen.findByRole('list', { name: 'Provider services' });
    const cards = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list);
    expect(cards).toHaveLength(FEATURE_IDS.length);
    for (const card of cards) {
      expect(within(card).getByText('Add a key to enable')).toBeInTheDocument();
      expect(within(card).queryByText('Enabled')).not.toBeInTheDocument();
    }

    const tomtom = screen.getByRole('heading', { name: 'TomTom traffic' }).closest('li');
    expect(tomtom).not.toBeNull();
    expect(tomtom).toHaveTextContent('No key has been set for this service.');
    expect(tomtom).toHaveTextContent('TOMTOM_API_KEY');
    expect(screen.getByText('ANTHROPIC_API_KEY')).toBeInTheDocument();
    expect(screen.getByText('GOOGLE_MAPS_API_KEY')).toBeInTheDocument();
  });

  it('distinguishes enabled, missing-key and not-configured services', async () => {
    stubStatus(
      ok([
        featureEnabled('google_maps'),
        featureDisabled('satellite_imagery', 'not_configured'),
        featureDisabled('mapillary', 'missing_key'),
      ]),
    );
    renderApp(<KeysPage />);

    const google = (await screen.findByRole('heading', { name: 'Google Map Tiles' })).closest('li');
    expect(google).toHaveTextContent('Enabled');
    expect(google).not.toHaveTextContent('Add a key to enable');
    expect(google).not.toHaveTextContent('GOOGLE_MAPS_API_KEY');

    const satellite = screen.getByRole('heading', { name: 'Satellite imagery' }).closest('li');
    expect(satellite).toHaveTextContent('Add a key to enable');
    expect(satellite).toHaveTextContent('This service has not been configured yet.');
    expect(satellite).toHaveTextContent('SATELLITE_PROVIDER');
    expect(satellite).toHaveTextContent('SATELLITE_API_KEY');

    const mapillary = screen.getByRole('heading', { name: 'Mapillary' }).closest('li');
    expect(mapillary).toHaveTextContent('MAPILLARY_ACCESS_TOKEN');
  });

  it('a provider that is off for its terms: no "add a key", the reason, the override variable and the note', async () => {
    stubStatus(
      ok([
        {
          ...featureDisabled('satellite_imagery', 'terms_not_met'),
          note: 'Google also requires its logo, which is NOT implemented. This provider stays off until SATELLITE_ALLOW_UNVERIFIED=true is set on the server.',
        },
      ]),
    );
    renderApp(<KeysPage />);

    const card = (await screen.findByRole('heading', { name: 'Satellite imagery' })).closest('li');
    expect(card).toHaveTextContent('Off: provider terms');
    expect(card).not.toHaveTextContent('Add a key to enable');
    expect(card).toHaveTextContent("this build does not meet this provider's terms");
    expect(card).toHaveTextContent('SATELLITE_ALLOW_UNVERIFIED');
    expect(card).not.toHaveTextContent('SATELLITE_API_KEY');
    expect(screen.getByTestId('provider-note')).toHaveTextContent(
      'About this provider: Google also requires its logo',
    );
  });

  it('shows the satellite tile budget counters, and says when a budget is spent', async () => {
    stubStatus(
      ok([
        {
          ...featureEnabled('satellite_imagery'),
          note: 'Not run against the live service.',
          usage: {
            day: { used: 6000, limit: 6000 },
            month: { used: 41234, limit: 90000 },
            perUserPerDay: 1500,
          },
        },
        featureEnabled('assistant'),
      ]),
    );
    renderApp(<KeysPage />);

    const usage = await screen.findByTestId('imagery-usage');
    expect(usage).toHaveTextContent('Tiles fetched (each one is billed by the provider)');
    expect(usage).toHaveTextContent('Today (UTC)6,000 of 6,000Budget spent');
    expect(usage).toHaveTextContent('This month (UTC)41,234 of 90,000');
    expect(usage).toHaveTextContent('one person may fetch 1,500 tiles a day');
    expect(screen.getByTestId('provider-note')).toHaveTextContent(
      'Not run against the live service.',
    );
    // Only the metered service has counters.
    expect(screen.getAllByTestId('imagery-usage')).toHaveLength(1);
  });

  it('shows the server error and recovers on retry', async () => {
    const user = userEvent.setup();
    const fetchMock = stubStatus(
      () =>
        Promise.resolve(jsonResponse({ code: 'internal_error', message: 'Database is down' }, 500)),
      ok([featureEnabled('assistant')]),
    );
    renderApp(<KeysPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Provider status could not be loaded.');
    expect(alert).toHaveTextContent('The server ran into a problem. Try again.');
    expect(screen.queryByRole('list', { name: 'Provider services' })).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Map assistant' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a network failure', async () => {
    stubStatus(() => Promise.reject(new TypeError('Failed to fetch')));
    renderApp(<KeysPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The server could not be reached. Check your connection.',
    );
  });

  it('rejects a response that does not match the shared schema', async () => {
    stubStatus(ok([{ id: 'google_maps', enabled: true, reason: 'missing_key' }]));
    renderApp(<KeysPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The server sent a response this app did not expect.',
    );
  });

  it('renders in Urdu', async () => {
    await i18n.changeLanguage('ur');
    stubStatus(ok([featureDisabled('tomtom_traffic', 'missing_key')]));
    renderApp(<KeysPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('فراہم کنندگان کی کلیدیں');
    const card = (await screen.findByRole('heading', { name: 'ٹام ٹام ٹریفک' })).closest('li');
    expect(card).toHaveTextContent('فعال کرنے کے لیے کلید شامل کریں');
    expect(card).toHaveTextContent('TOMTOM_API_KEY');
  });
});
