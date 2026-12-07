/**
 * The keymap: what each vim action is bound to, and how a typed sequence is
 * resolved against it.
 *
 * Two audiences share this module. The main-process side resolves the user's
 * overrides into one complete keymap and validates every key; the page-world
 * engine matches keystrokes against that resolved keymap. The matcher is
 * serialised into the page (`./script`), so it must stay self-contained: no
 * module constants, no imports — only its own parameters and locals.
 */

/** The actions the engine knows. Config keys, settings keys and keymap keys. */
export const VIM_ACTIONS = [
  "scrollDown",
  "scrollUp",
  "halfPageDown",
  "halfPageUp",
  "top",
  "bottom",
  "focusSearch",
  "hints",
] as const;

export type VimAction = (typeof VIM_ACTIONS)[number];

/** One complete keymap: every action bound to a one- or two-character sequence. */
export type VimKeymap = Readonly<Record<VimAction, string>>;

/** The vim defaults, one line per action. */
export const DEFAULT_KEYMAP: VimKeymap = {
  bottom: "G",
  focusSearch: "/",
  halfPageDown: "d",
  halfPageUp: "u",
  hints: "f",
  scrollDown: "j",
  scrollUp: "k",
  top: "gg",
};

/** A key sequence as the engine matches it: an action, a prefix, or nothing. */
export type KeyMatch =
  | { readonly kind: "action"; readonly action: string }
  | { readonly kind: "prefix" }
  | { readonly kind: "none" };

/**
 * Whether one configured sequence is a legal binding.
 *
 * One or two non-space characters, and never a digit or `?`: the digits are the
 * count prefix (`5j`) and `?` toggles the HUD, so binding either would make the
 * same keystroke mean two things. Returning a reason instead of a boolean is
 * what lets the schema message and the panel legend say something useful.
 */
export const validateKeySequence = (value: string): string | undefined => {
  if (!/^\S{1,2}$/u.test(value)) {
    return "Use one or two characters, without spaces";
  }
  if (/^\d/u.test(value)) {
    return "Digits are reserved for the count prefix (e.g. 5j)";
  }
  if (value.startsWith("?")) {
    return "? is reserved for the HUD toggle";
  }
  return undefined;
};

/** A candidate override, as `ctx.get` returns it. */
export type KeymapOverrides = Partial<Record<VimAction, string>>;

/**
 * Merges overrides onto the defaults, dropping values that fail validation.
 *
 * A stored key the schema would reject (hand-edited `config.json`) falls back to
 * the default per action: one bad binding must not disable the whole engine, and
 * the engine must never receive a sequence it cannot match.
 */
export const resolveKeymap = (overrides: KeymapOverrides): VimKeymap => {
  const pick = (action: VimAction): string => {
    const candidate = overrides[action];
    if (
      typeof candidate === "string" &&
      validateKeySequence(candidate) === undefined
    ) {
      return candidate;
    }
    return DEFAULT_KEYMAP[action];
  };

  return {
    bottom: pick("bottom"),
    focusSearch: pick("focusSearch"),
    halfPageDown: pick("halfPageDown"),
    halfPageUp: pick("halfPageUp"),
    hints: pick("hints"),
    scrollDown: pick("scrollDown"),
    scrollUp: pick("scrollUp"),
    top: pick("top"),
  };
};

/**
 * Matches typed characters against a keymap.
 *
 * `buffer` is what the user has typed since the last resolved action. An exact
 * sequence wins; otherwise a buffer that some longer sequence starts with is a
 * `prefix` (the engine keeps collecting); anything else is `none` and the engine
 * drops the buffer.
 *
 * Self-contained: serialised into the page world by `./script`.
 */
export const matchKeySequence = (
  keymap: Readonly<Record<string, string>>,
  buffer: string
): KeyMatch => {
  let isPrefix = false;
  for (const [action, sequence] of Object.entries(keymap)) {
    if (sequence === buffer) {
      return { action, kind: "action" };
    }
    if (sequence.length > buffer.length && sequence.startsWith(buffer)) {
      isPrefix = true;
    }
  }
  return isPrefix ? { kind: "prefix" } : { kind: "none" };
};

/**
 * Hint labels: home-row-first, one keystroke short when they can be.
 *
 * Self-contained, like {@link matchKeySequence}: the engine serialises it.
 *
 * The algorithm is the idea behind Vimium's `AlphabetHints.hintStrings`
 * (MIT-licensed, read for reference — no code taken), reduced to what this
 * engine's matching rules allow: fewer keystrokes for small activations, and a
 * scattering that keeps neighbouring markers visually distinct.
 *
 * Two rules make the labels safe to type:
 *
 * 1. **One length per activation.** Up to one label per letter, every label is a
 *    single character; beyond that, every label is two. The engine resolves an
 *    exact match before it looks at longer ones, so mixing lengths would let a
 *    short label shadow the long label that starts with it.
 * 2. **No doubled letters, no shared prefix.** A letter is never repeated
 *    ("aa" reads like a typo in an overlay), and the trailing character cycles
 *    slowest, so consecutive markers begin with different letters — the same
 *    scatter Vimium gets by sorting its hints.
 */
export const hintLabels = (count: number): readonly string[] => {
  const alphabet = "asdfghjklqwertyuiopzxcvbnm".split("");
  if (count <= 0) {
    return [];
  }
  if (count <= alphabet.length) {
    return alphabet.slice(0, count);
  }
  const labels: string[] = [];
  for (const last of alphabet) {
    for (const first of alphabet) {
      if (first === last) {
        continue;
      }
      labels.push(first + last);
      if (labels.length >= count) {
        return labels;
      }
    }
  }
  return labels;
};
