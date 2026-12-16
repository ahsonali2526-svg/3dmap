import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import i18n from '@/i18n';
import { MAP_STORE_DEFAULTS, useMapStore } from '@/features/map/map-store';
import { useToastStore } from '@/stores/toasts';
import { useUiPrefs } from '@/stores/ui-prefs';

// jsdom does not implement these browser APIs that the app and Radix rely on.
function installMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (
      query: string,
    ): Pick<MediaQueryList, 'matches' | 'media' | 'addEventListener' | 'removeEventListener'> => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

class ResizeObserverStub implements ResizeObserver {
  observe(): void {
    /* layout never changes in jsdom */
  }
  unobserve(): void {
    /* nothing observed */
  }
  disconnect(): void {
    /* nothing observed */
  }
}

installMatchMedia();
vi.stubGlobal('ResizeObserver', ResizeObserverStub);
Element.prototype.scrollIntoView = () => undefined;
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => undefined;
Element.prototype.releasePointerCapture = () => undefined;

beforeEach(async () => {
  installMatchMedia();
  window.localStorage.clear();
  useUiPrefs.setState({ theme: 'system' });
  useToastStore.setState({ toasts: [] });
  useMapStore.setState({ ...MAP_STORE_DEFAULTS, layers: [] });
  await i18n.changeLanguage('en');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});
