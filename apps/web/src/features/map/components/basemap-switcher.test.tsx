import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { mockMapConfig } from '@/test/map';
import { renderApp } from '@/test/render';
import { BasemapSwitcher } from './basemap-switcher';

function item(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-basemap="${id}"]`);
  if (element === null) throw new Error(`no basemap item ${id}`);
  return element;
}

describe('BasemapSwitcher', () => {
  it('lists all four basemaps and marks the active one', () => {
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId="streets" onSelect={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Basemap' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('value')),
    ).toEqual(['terrain', 'satellite', 'streets', 'dark']);
    expect(screen.getByRole('radio', { name: 'Streets' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Terrain' })).not.toBeChecked();
  });

  it('shows Satellite disabled with "Add a key to enable" and a link to the keys page when the key is missing', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId="terrain" onSelect={onSelect} />);

    const satellite = screen.getByRole('radio', { name: 'Satellite' });
    expect(satellite).toBeDisabled();
    expect(satellite).toHaveAccessibleDescription('Add a key to enable');

    const link = within(item('satellite')).getByRole('link', {
      name: 'Provider keys: how to enable Satellite',
    });
    expect(link).toHaveAttribute('href', '/settings/keys');
    expect(link).toHaveTextContent('Add a key to enable');

    await user.click(satellite);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows Satellite disabled for the provider terms (the key is there) and points at the keys page', () => {
    const config = mockMapConfig();
    renderApp(
      <BasemapSwitcher
        config={{
          ...config,
          basemaps: config.basemaps.map((basemap) =>
            basemap.id === 'satellite'
              ? { ...basemap, reason: 'provider_terms' as const }
              : basemap,
          ),
        }}
        activeId="terrain"
        onSelect={vi.fn()}
      />,
    );
    const satellite = screen.getByRole('radio', { name: 'Satellite' });
    expect(satellite).toBeDisabled();
    expect(satellite).toHaveAccessibleDescription('Not enabled: provider terms');
    expect(item('satellite')).not.toHaveTextContent('Add a key to enable');
    expect(within(item('satellite')).getByRole('link')).toHaveAttribute('href', '/settings/keys');
  });

  it('never requests imagery for a basemap that is switched off', () => {
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId="terrain" onSelect={vi.fn()} />);
    const sources = [...document.querySelectorAll('img')].map((image) => image.getAttribute('src'));
    expect(sources).toEqual([
      '/tiles/relief/5/22/12.webp',
      '/tiles/basemap/v1/streets/5/22/12.png',
      '/tiles/basemap/v1/dark/5/22/12.png',
    ]);
    expect(item('satellite').querySelector('img')).toBeNull();
  });

  it('says "not built" without a keys link for tiles that are not on the server', () => {
    const config = mockMapConfig();
    renderApp(
      <BasemapSwitcher
        config={{
          ...config,
          basemaps: config.basemaps.map((basemap) =>
            basemap.id === 'dark' ? { ...basemap, available: false, reason: 'not_built' } : basemap,
          ),
        }}
        activeId="terrain"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeDisabled();
    expect(within(item('dark')).getByText('Not built on this server yet')).toBeInTheDocument();
    expect(within(item('dark')).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows a basemap the server left out as not built', () => {
    const config = mockMapConfig();
    renderApp(
      <BasemapSwitcher
        config={{ ...config, basemaps: config.basemaps.slice(0, 1) }}
        activeId="terrain"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Streets' })).toBeDisabled();
    expect(screen.getAllByText('Not built on this server yet')).toHaveLength(3);
  });

  it('selects an available basemap by click and by keyboard', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId="terrain" onSelect={onSelect} />);

    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onSelect).toHaveBeenLastCalledWith('dark');

    // Arrow keys move through the enabled radios only (Satellite is skipped).
    screen.getByRole('radio', { name: 'Terrain' }).focus();
    await user.keyboard('{ArrowDown}');
    expect(onSelect).toHaveBeenLastCalledWith('streets');
  });

  it('marks nothing as chosen when no basemap is being drawn', () => {
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId={null} onSelect={vi.fn()} />);
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
  });

  it('is translated into Urdu', async () => {
    await i18n.changeLanguage('ur');
    renderApp(<BasemapSwitcher config={mockMapConfig()} activeId="terrain" onSelect={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'بنیادی نقشہ' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'سیٹلائٹ' })).toHaveAccessibleDescription(
      'فعال کرنے کے لیے کلید شامل کریں',
    );
  });

  it('makes the drawn fallback the chosen basemap when it is clicked, so a copied link matches the map', async () => {
    const onSelect = vi.fn();
    renderApp(
      <BasemapSwitcher
        config={mockMapConfig()}
        activeId="terrain"
        requestedId="satellite"
        onSelect={onSelect}
      />,
    );
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Terrain' }));
    expect(onSelect).toHaveBeenCalledWith('terrain');
  });

  it('does nothing when the basemap already chosen is clicked again', async () => {
    const onSelect = vi.fn();
    renderApp(
      <BasemapSwitcher
        config={mockMapConfig()}
        activeId="terrain"
        requestedId="terrain"
        onSelect={onSelect}
      />,
    );
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Terrain' }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});
