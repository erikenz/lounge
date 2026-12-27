/**
 * One lyric row, painted the same way in both places it is shown.
 *
 * The plugin renders lyrics twice: in the floating overlay panel (`./panel`,
 * a `data:` document) and in the in-page layer (`./layer-runtime`, injected into
 * the music page's own world). The two must not drift — a translated line has to
 * look like a translated line in both — so the row painter and the
 * known-language rule live here and are serialised into each program with
 * `Function.prototype.toString`.
 *
 * That serialisation is the constraint on this module: every function below is
 * self-contained (no imports, no module-scope values, no closures) and types are
 * erased before it reaches a page. {@link LyricsPayload} is the one wire shape
 * both programs read: it is computed in the main process, next to the store and
 * the network, so a page script never has to fetch anything (see `./page`).
 *
 * A row is two elements when a translation exists: the original lyric as the
 * primary text (the line the listener reads) and the translation under it,
 * smaller and dimmer. Otherwise the row holds only the original text, so the
 * untranslated view is exactly what it always was.
 */

/** One rendered lyric line: the text, its timing, and its translation. */
export interface LyricRow {
  /** Milliseconds into the track; `0` for a static (untimed) set. */
  readonly startTimeMs: number;
  readonly text: string;
  /** The translated line, or `null` when there is none to show. */
  readonly translation: string | null;
}

/** The lyric set a page script renders, already finished by the main process. */
export type PayloadLyrics =
  | { readonly kind: "timed"; readonly rows: readonly LyricRow[] }
  | { readonly kind: "static"; readonly rows: readonly LyricRow[] }
  | null;

/**
 * Everything a page script needs, and nothing it must look up.
 *
 * The translation is already resolved per row: the main process owns the fetch,
 * so the injected script is a pure renderer plus the video clock. That is also
 * why the script has no network origin in it at all.
 */
export interface LyricsPayload {
  /** Lyric line size in CSS pixels (the `fontSize` config). */
  readonly fontSize: number;
  readonly lyrics: PayloadLyrics;
  /**
   * Which surface the layer draws: inside YouTube's lyrics tab (`tab`), or as
   * the fixed box over the page (`page`). It is part of the payload rather than
   * of the install step because a config change re-ships the payload, and that
   * is what moves an already-installed layer between the two.
   */
  readonly mode: LyricsPayloadMode;
  /**
   * The configured default provider, as the config carries it (`auto`,
   * `lrclib`, `netease` or `youtube`). The layer's automatic choice resolves
   * it: a named timed provider shows that provider's set, `auto` shows the
   * timed set when one exists and YouTube's own shelf otherwise.
   */
  readonly provider: "auto" | "lrclib" | "netease" | "youtube";
  /**
   * The provider the DISPLAYED timed set came from, or `youtube` when the
   * shelf is what the listener is reading. The picker shows this — the
   * effective source, not the configured default.
   */
  readonly source: "lrclib" | "netease" | "youtube";
  /** The one line of explanation under the list ("No lyrics" or a failure). */
  readonly status: string;
  /**
   * The empty state's guidance line, shown only when no rows fill the pane:
   * what the listener can do about it (pick another provider, allow
   * fallback). Empty when rows exist or a lookup is still running.
   */
  readonly emptyHint: string;
  readonly track: {
    readonly author: string;
    readonly title: string;
  } | null;
}

/** The two surfaces the in-page layer can draw itself on. */
export type LyricsPayloadMode = "tab" | "page";

/**
 * Paints one row: the original lyric as the primary text, the translation
 * beneath it when there is one, and the original alone otherwise.
 *
 * The pair is rebuilt rather than patched because both texts change together:
 * the row is either translated or not, never half of each. Setting a block's
 * `textContent` also drops its children, so the two paths stay in sync.
 */
export const fillLyricRow = (
  row: HTMLElement,
  original: string,
  translation: string | null
): void => {
  const lead = document.createElement("span");
  lead.className = "lyrics";
  lead.textContent = original;
  row.replaceChildren();
  row.append(lead);

  if (translation === null) {
    return;
  }
  const secondary = document.createElement("span");
  secondary.className = "translation";
  secondary.textContent = translation;
  row.append(secondary);
};

/**
 * Whether the lyrics are already in a language the listener does not need
 * translated: one they speak, or the translation target itself (an en→en
 * "translation" would just duplicate every line).
 */
export const isKnownLanguage = (
  detected: string | null,
  knownLanguages: readonly string[],
  targetLang: string
): boolean => {
  if (detected === null) {
    return false;
  }
  const base = detected.trim().toLowerCase().split("-")[0] ?? "";
  const target = targetLang.trim().toLowerCase().split("-")[0] ?? "";
  return (
    knownLanguages.some(
      (code) => (code.trim().toLowerCase().split("-")[0] ?? "") === base
    ) || base === target
  );
};

/**
 * Whether a lyric line is language at all: it carries a letter or a digit.
 *
 * Records mark instrumental breaks with a bare musical note ("♪", "♫") or
 * similar punctuation, and a translation service happily "translates" those
 * right back — which rendered as a second, dimmer note under the first. A line
 * with no language in it keeps `translation: null` and shows the marker alone.
 */
export const isTranslatable = (text: string): boolean =>
  /[\p{L}\p{N}]/u.test(text);
