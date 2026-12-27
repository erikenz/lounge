/** Pure duplicate detection over a playlist's parsed entries. */
export interface PlaylistItem {
  readonly author: string;
  readonly durationText?: string;
  readonly title: string;
  readonly videoId: string;
  readonly setVideoId?: string;
}

export interface DuplicateEntry extends PlaylistItem {
  /** One-based position in the playlist, for the dialog's labels. */
  readonly index: number;
}

export interface DuplicateGroup {
  readonly entries: readonly DuplicateEntry[];
  readonly key: string;
  readonly label: string;
}

export interface DuplicateReport {
  readonly exact: readonly DuplicateGroup[];
  readonly variants: readonly DuplicateGroup[];
}

const VERSION_PATTERNS: readonly RegExp[] = [
  /\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/gu,
  /\s[-–—]\s.*\b(?:remaster(?:ed)?|live|radio edit|edit|acoustic|unplugged|demo|mono|stereo|single version|album version|deluxe|anniversary|feat\.?|ft\.?|featuring|session|instrumental|karaoke)\b.*$/giu,
];

const VERSION_WORDS =
  /\b(?:remaster(?:ed)?|live|radio edit|edit|acoustic|unplugged|demo|mono|stereo|single version|album version|deluxe|anniversary|feat\.?|ft\.?|featuring|session|instrumental|karaoke|version)\b/giu;

/** Lowercase title with version markers and bracketed qualifiers stripped. */
export const normalizeTitle = (title: string): string => {
  let cleaned = title.toLowerCase();
  for (const pattern of VERSION_PATTERNS) {
    cleaned = cleaned.replaceAll(pattern, " ");
  }
  return cleaned
    .replaceAll(VERSION_WORDS, " ")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
};

/** Lowercase artist without featured credits or punctuation. */
export const normalizeArtist = (author: string): string =>
  author
    .toLowerCase()
    .replace(/\s[-–—]\s*topic$/u, "")
    .replace(/\b(?:feat\.?|ft\.?|featuring)\b.*$/u, "")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** All duplicate groups, exact (same video id) and variant (same base song). */
export const buildDuplicateReport = (
  entries: readonly DuplicateEntry[]
): DuplicateReport => {
  const byVideoId = new Map<string, DuplicateEntry[]>();
  const byVariantKey = new Map<string, DuplicateEntry[]>();

  for (const entry of entries) {
    const exact = byVideoId.get(entry.videoId) ?? [];
    exact.push(entry);
    byVideoId.set(entry.videoId, exact);

    const title = normalizeTitle(entry.title);
    const artist = normalizeArtist(entry.author);
    if (title === "") {
      continue;
    }
    const key = `${artist}|${title}`;
    const variant = byVariantKey.get(key) ?? [];
    variant.push(entry);
    byVariantKey.set(key, variant);
  }

  const exact: DuplicateGroup[] = [];
  for (const [videoId, group] of byVideoId) {
    if (group.length < 2) {
      continue;
    }
    const [first] = group;
    exact.push({
      entries: group,
      key: `exact:${videoId}`,
      label:
        [first?.title, first?.author].filter(Boolean).join(" — ") || videoId,
    });
  }

  const variants: DuplicateGroup[] = [];
  for (const [key, group] of byVariantKey) {
    const distinctVideoIds = new Set(group.map((entry) => entry.videoId));
    if (group.length < 2 || distinctVideoIds.size < 2) {
      continue;
    }
    const [first] = group;
    variants.push({
      entries: group,
      key: `variant:${key}`,
      label: [first?.title, first?.author].filter(Boolean).join(" — ") || key,
    });
  }

  exact.sort((a, b) => (a.entries[0]?.index ?? 0) - (b.entries[0]?.index ?? 0));
  variants.sort(
    (a, b) => (a.entries[0]?.index ?? 0) - (b.entries[0]?.index ?? 0)
  );

  return { exact, variants };
};
