import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import de from "./de.json";
import en from "./en.json";

export type Locale = "de" | "en";
export type MessageKey = keyof typeof de;
export const LOCALE_KEY = "schichtlohn-check.locale";

const DICTS: Record<Locale, Record<MessageKey, string>> = { de, en };

const MONTHS: Record<Locale, readonly string[]> = {
  de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

export function formatMonthLabel(month: string, locale: Locale): string {
  const [y, m] = month.split("-");
  const name = MONTHS[locale][Number(m) - 1] ?? m;
  return `${name} ${y}`;
}

export function loadLocale(): Locale {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(LOCALE_KEY) : null;
    if (raw === "de" || raw === "en") return raw;
  } catch {
    // ignore storage errors
  }
  return "de";
}

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  let text = DICTS[locale][key] ?? DICTS.de[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "de",
  setLocale: () => {},
  t: (key, vars) => translate("de", key, vars),
});

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? loadLocale());

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(LOCALE_KEY, next);
    } catch {
      // ignore storage errors
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
  }, []);

  const t = useCallback((key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars), [locale]);
  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
