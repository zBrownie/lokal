import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import ptBR from "../locales/pt-BR.json";
import en from "../locales/en.json";
import { tauriApi } from "./tauri";

export type AppLanguage = "pt-BR" | "en";

type LeafKeys<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends Record<string, unknown>
    ? LeafKeys<T[K], `${Prefix}${K}.`>
    : `${Prefix}${K}`;
}[keyof T & string];

export type TranslationKey = LeafKeys<typeof ptBR>;

const DICTIONARIES: Record<AppLanguage, Record<string, unknown>> = {
  "pt-BR": ptBR,
  en,
};

const LANGUAGE_STORAGE_KEY = "lokal.language";

function normalizeLanguage(raw: string | null | undefined): AppLanguage {
  if (raw && raw.toLowerCase().startsWith("en")) return "en";
  return "pt-BR";
}

function detectInitialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === "pt-BR" || saved === "en") return saved;
  } catch {
    // ignore storage errors
  }
  return normalizeLanguage(
    typeof navigator !== "undefined" ? navigator.language : "pt-BR"
  );
}

function lookup(dict: Record<string, unknown>, key: string): string | null {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : null;
}

function interpolate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : ""
  );
}

interface I18nContextValue {
  lang: AppLanguage;
  locale: string;
  setLang: (next: AppLanguage) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(detectInitialLanguage);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    document.documentElement.lang = next;
    void tauriApi.setAppLanguage(next).catch(() => {});
  }, []);

  // Sincroniza idioma inicial com o backend Rust (bandeja do sistema)
  useEffect(() => {
    document.documentElement.lang = lang;
    void tauriApi.setAppLanguage(lang).catch(() => {});
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      const raw =
        lookup(DICTIONARIES[lang], key) ??
        lookup(DICTIONARIES["pt-BR"], key) ??
        key;
      return interpolate(raw, vars);
    },
    [lang]
  );

  const locale = lang === "en" ? "en-US" : "pt-BR";

  return (
    <I18nContext.Provider value={{ lang, locale, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within I18nProvider");
  }
  return ctx;
}
