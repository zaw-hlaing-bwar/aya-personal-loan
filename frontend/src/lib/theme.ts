import { useCallback, useState } from 'react';

/** Dark is the default look; the choice is remembered in the browser. */
export type Theme = 'dark' | 'light';
const KEY = 'los.theme';

const stored = (): Theme => (localStorage.getItem(KEY) === 'light' ? 'light' : 'dark');

/** Call once before the first render so the page does not flash the other theme. */
export function initTheme() {
  document.documentElement.dataset.theme = stored();
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(stored);
  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem(KEY, t);
    document.documentElement.dataset.theme = t;
    setThemeState(t);
  }, []);
  return { theme, setTheme };
}
