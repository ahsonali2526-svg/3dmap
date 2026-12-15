import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const THEMES = ['system', 'light', 'dark'] as const;

export type ThemePreference = (typeof THEMES)[number];

export type ResolvedTheme = 'light' | 'dark';

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** Browser chrome colour per theme. Keep in sync with public/boot.js and vite.config.ts. */
export const THEME_COLOR: Record<ResolvedTheme, string> = {
  dark: '#0b141c',
  light: '#f7f5ef',
};

interface UiPrefsState {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
}

/**
 * Interface preferences that belong to this browser, not to the account.
 * (The language is persisted by i18next under its own key.)
 * Storage key "pk3d-ui" is also read by public/boot.js before first paint.
 */
export const useUiPrefs = create<UiPrefsState>()(
  persist(
    (set) => ({
      theme: 'system',
      setTheme: (theme) => {
        set({ theme });
      },
    }),
    {
      name: 'pk3d-ui',
      version: 1,
      partialize: (state) => ({ theme: state.theme }),
      merge: (persisted, current) => {
        const saved =
          typeof persisted === 'object' && persisted !== null && 'theme' in persisted
            ? persisted.theme
            : undefined;
        return { ...current, theme: isThemePreference(saved) ? saved : current.theme };
      },
    },
  ),
);

/** The app is dark-first: without a stated preference for light, it is dark. */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersLight: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersLight ? 'light' : 'dark';
  return preference;
}

/** Put the theme on `<html>` and on the browser chrome. */
export function applyTheme(theme: ResolvedTheme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}
