import { ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { MY } from './my';

/**
 * English / Myanmar interface text. The English text is the key, so a screen that has not
 * been translated yet simply shows English. Data (names, addresses, server messages) is
 * shown as entered.
 */
export type Lang = 'en' | 'my';
const KEY = 'los.lang';

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
}
const Ctx = createContext<I18n>({ lang: 'en', setLang: () => {} });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem(KEY) === 'my' ? 'my' : 'en'));
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(KEY, l);
    setLangState(l);
  }, []);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);

export type T = (text: string, vars?: Record<string, string | number | undefined | null>) => string;

/** Translates interface text; `{name}` placeholders are filled from `vars`. */
export function translate(lang: Lang, text: string, vars?: Record<string, string | number | undefined | null>): string {
  const out = (lang === 'my' && MY[text]) || text;
  return vars ? out.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : out;
}

export function useT(): T {
  const { lang } = useContext(Ctx);
  return useCallback((text, vars) => translate(lang, text, vars), [lang]);
}

export function LangSwitch({ dark }: { dark?: boolean }) {
  const { lang, setLang } = useLang();
  return (
    <span className={`lang-switch${dark ? ' dark' : ''}`} role="group" aria-label="Language / ဘာသာစကား">
      <button type="button" className={lang === 'en' ? 'on' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
      <button type="button" className={lang === 'my' ? 'on' : ''} aria-pressed={lang === 'my'} onClick={() => setLang('my')} lang="my">မြန်မာ</button>
    </span>
  );
}
