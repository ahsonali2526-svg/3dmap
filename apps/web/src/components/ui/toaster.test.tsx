import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { useToastStore } from '@/stores/toasts';

/** jsdom has no full screen: say which element is "full screen" and announce the change. */
function setFullscreenElement(element: Element | null): void {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element });
  act(() => {
    document.dispatchEvent(new Event('fullscreenchange'));
  });
}

afterEach(() => {
  setFullscreenElement(null);
  act(() => {
    useToastStore.setState({ toasts: [] });
  });
});

describe('Toaster (mounted by the app providers)', () => {
  it('shows a toast inside the element that is full screen, where the browser draws it', async () => {
    // renderApp mounts the app's providers, and with them the one Toaster.
    renderApp(<div data-testid="map-surface" />);
    const surface = screen.getByTestId('map-surface');
    // Normally the toasts are outside the map.
    expect(within(surface).queryByTestId('toast-viewport')).not.toBeInTheDocument();
    expect(screen.getByTestId('toast-viewport')).toBeInTheDocument();

    // The map goes full screen: the browser now shows that element only.
    setFullscreenElement(surface);
    expect(within(surface).getByTestId('toast-viewport')).toBeInTheDocument();
    act(() => {
      useToastStore.getState().push({ title: 'Link copied', variant: 'success' });
    });
    expect(await within(surface).findByText('Link copied')).toBeInTheDocument();

    // Leaving full screen puts them back; a toast that is still open stays visible.
    setFullscreenElement(null);
    expect(within(surface).queryByTestId('toast-viewport')).not.toBeInTheDocument();
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
  });
});
