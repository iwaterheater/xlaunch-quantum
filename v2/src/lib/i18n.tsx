import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

// The English text is the key: t("Launch a token"). Other languages map English to theirs
// (src/i18n/<lang>.ts) and load only when chosen. Anything missing falls back to English.
// {name} in a string is replaced from vars: t('Hello {name}', { name }).

export const LANGS = [
  { code: "en", name: "English" },
  { code: "ko", name: "한국어" },
  { code: "zh", name: "中文" },
  { code: "ja", name: "日本語" },
  { code: "es", name: "Español" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "ru", name: "Русский" },
] as const;
export type Lang = (typeof LANGS)[number]["code"];

type Dict = Record<string, string>;
const loaders: Record<Exclude<Lang, "en">, () => Promise<{ default: Dict }>> = {
  ko: () => import("@/i18n/ko"),
  zh: () => import("@/i18n/zh"),
  ja: () => import("@/i18n/ja"),
  es: () => import("@/i18n/es"),
  vi: () => import("@/i18n/vi"),
  ru: () => import("@/i18n/ru"),
};

function initialLang(): Lang {
  try {
    const q = new URLSearchParams(location.search).get("lang");
    const s = q || localStorage.getItem("xl-lang");
    if (s && LANGS.some((l) => l.code === s)) return s as Lang;
  } catch {}
  // a first visit is in English whatever the browser's language; the switch in the header remembers a choice
  return "en";
}

// The words of the saved language are asked for before the first paint, so that the page doesn't open in English and
// then change. They have two seconds: a slow connection gets the page anyway and the words when they come.
const first = initialLang();
let firstWords: Dict = {};
if (typeof document !== "undefined") document.documentElement.lang = first;
export const wordsReady: Promise<unknown> =
  first === "en"
    ? Promise.resolve()
    : Promise.race([
        loaders[first]().then(
          (m) => (firstWords = m.default),
          () => {},
        ),
        new Promise((r) => setTimeout(r, 2000)),
      ]);

export type T = (text: string, vars?: Record<string, string | number>) => string;
interface Ctx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: T;
}

const fill = (s: string, vars?: Record<string, string | number>) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

const I18n = createContext<Ctx>({ lang: "en", setLang: () => {}, t: fill });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(first);
  const [dict, setDict] = useState<Dict>(() => firstWords);

  useEffect(() => {
    document.documentElement.lang = lang;
    if (lang === "en") {
      setDict({});
      return;
    }
    let live = true;
    loaders[lang]().then((m) => live && setDict(m.default));
    return () => {
      live = false;
    };
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("xl-lang", l);
    } catch {}
  }, []);

  const t = useCallback<T>((text, vars) => fill(dict[text] ?? text, vars), [dict]);
  return <I18n.Provider value={{ lang, setLang, t }}>{children}</I18n.Provider>;
}

export const useI18n = () => useContext(I18n);
export const useT = () => useContext(I18n).t;
