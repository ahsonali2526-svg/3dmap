import { useEffect, useSyncExternalStore } from 'react';
import { applyTheme, resolveTheme, useUiPrefs, type ResolvedTheme } from '@/stores/ui-prefs';

const LIGHT_QUERY = '(prefers-color-scheme: light)';

function subscribeToSystemTheme(onChange: () => void): () => void {
  const query = window.matchMedia(LIGHT_QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

function systemPrefersLight(): boolean {
  return window.matchMedia(LIGHT_QUERY).matches;
}

/** Applies the chosen theme to the document and follows the device when set to "system". */
export function useApplyTheme(): ResolvedTheme {
  const preference = useUiPrefs((state) => state.theme);
  const prefersLight = useSyncExternalStore(subscribeToSystemTheme, systemPrefersLight);
  const resolved = resolveTheme(preference, prefersLight);

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  return resolved;
}
