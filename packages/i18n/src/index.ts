/**
 * `@lounge/i18n` — the shared UI translation layer for the Lounge apps.
 *
 * The catalogs are flat, dotted keys typed from the English source of truth:
 * adding a key there requires the same key in every other language catalog, so
 * a missing translation is a compile error rather than an English fallback
 * someone notices in production.
 *
 * The default instance is module-global on purpose. A bundled main process
 * shares this module between the app shell and the installed plugins, so
 * `setLanguage()` in main switches the language plugin definitions read through
 * `t()` as well. Renderers bundle their own copy and are told the language by
 * the app (`app-state`), so each process owns one instance and nothing crosses
 * the bridge for a translation lookup.
 */
import en from "./messages/en";
import es from "./messages/es";

/** Languages the UI currently ships translations for. */
export type Language = "en" | "es";

/** One entry in the language picker, written in its own language. */
export interface LanguageOption {
  readonly code: Language;
  readonly label: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = Object.freeze([
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
]);

export const DEFAULT_LANGUAGE: Language = "en";

/** Every valid message key: the keys of the English catalog. */
export type MessageKey = keyof typeof en;

/** Interpolation values; numbers are stringified, everything else is text. */
export type MessageParams = Readonly<
  Record<string, string | number | undefined>
>;

/**
 * Message catalogs, complete for every language.
 *
 * The assignment of `es` to this shape is the compile-time parity check: a key
 * missing from Spanish (or a stray one not in English) fails typecheck here.
 */
const CATALOGS: Readonly<
  Record<Language, Readonly<Record<MessageKey, string>>>
> = {
  en,
  es,
};

/** Whether an untrusted value names a language the UI has messages for. */
export const isLanguage = (value: unknown): value is Language =>
  typeof value === "string" &&
  SUPPORTED_LANGUAGES.some((option) => option.code === value);

/**
 * Resolves a stored/user-provided language tag to a supported one.
 *
 * BCP 47 tags are case-insensitive and may carry a region (`es-MX`), so the
 * primary subtag is matched first; anything unknown falls back to English.
 */
export const resolveLanguage = (value: unknown): Language => {
  if (typeof value !== "string") {
    return DEFAULT_LANGUAGE;
  }
  const [primary] = value.trim().toLowerCase().split("-");
  return isLanguage(primary) ? primary : DEFAULT_LANGUAGE;
};

const INTERPOLATION_PATTERN = /\{(?<name>[A-Za-z0-9_]+)\}/gu;

/** Fills `{name}` placeholders; a missing parameter is left as written. */
const interpolate = (template: string, params?: MessageParams): string => {
  if (params === undefined) {
    return template;
  }
  let result = "";
  let cursor = 0;
  for (const match of template.matchAll(INTERPOLATION_PATTERN)) {
    const { index } = match;
    const name = match.groups?.name;
    if (name === undefined || index === undefined) {
      continue;
    }
    const value = params[name];
    result += template.slice(cursor, index);
    result += value === undefined ? match[0] : String(value);
    cursor = index + match[0].length;
  }
  return result + template.slice(cursor);
};

/** Translates one key in one explicit language, without touching global state. */
export const translate = (
  language: Language,
  key: MessageKey,
  params?: MessageParams
): string => interpolate(CATALOGS[language][key], params);

let currentLanguage: Language = DEFAULT_LANGUAGE;
const listeners = new Set<(language: Language) => void>();

/** The active language of this process's module instance. */
export const getLanguage = (): Language => currentLanguage;

/**
 * Sets the active language; returns the resolved value.
 *
 * An unsupported tag falls back to English instead of storing something no
 * catalog can answer. Change listeners are notified only on a real change.
 */
export const setLanguage = (language: unknown): Language => {
  const resolved = resolveLanguage(language);
  if (resolved === currentLanguage) {
    return resolved;
  }
  currentLanguage = resolved;
  for (const listener of new Set(listeners)) {
    try {
      listener(resolved);
    } catch (error: unknown) {
      console.warn("[lounge-i18n] language listener failed", error);
    }
  }
  return resolved;
};

/** Notified when the active language changes; returns the unsubscribe. */
export const subscribeLanguage = (
  listener: (language: Language) => void
): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Translates a message key in the active language. */
export const t = (key: MessageKey, params?: MessageParams): string =>
  translate(currentLanguage, key, params);

export type { MessageKey as I18nMessageKey };
