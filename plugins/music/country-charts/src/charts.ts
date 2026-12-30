/**
 * Parsing for YouTube Music's chart browse responses.
 *
 * The chart endpoint returns renderer trees rather than a stable DTO. Every
 * lookup here is defensive: a missing section becomes "unavailable" so the
 * page can keep working while another section for the same country updates.
 */
import { deepFindAll, isRecord, readString, readText } from "@lounge/core";
import type { ChartCountryOption, JsonValue } from "@lounge/core";

interface ChartTopSongs {
  readonly items: readonly JsonValue[];
  readonly playlistId?: string;
}

export interface ParsedChart {
  readonly options: readonly ChartCountryOption[];
  readonly topSongs?: ChartTopSongs;
  readonly topSongsPlaylistId?: string;
  readonly trendingItems?: readonly JsonValue[];
  readonly trendingPlaylistId?: string;
}

const COUNTRY_CODE = /^[A-Z]{2}$/u;

type RawNode = JsonValue | undefined;

const child = (value: unknown, key: string): RawNode => {
  const found = isRecord(value) ? value[key] : undefined;
  // SAFETY: the response is JSON parsed by the HTTP layer; `RawNode` is the
  // recursive JSON value type this module reads through.
  return found as RawNode;
};

const children = (value: unknown, key: string): readonly unknown[] => {
  const found = child(value, key);
  return Array.isArray(found) ? found : [];
};

const sortOptions = (
  options: readonly ChartCountryOption[]
): readonly ChartCountryOption[] => {
  const unique = new Map<string, string>();
  for (const option of options) {
    if (!unique.has(option.value)) {
      unique.set(option.value, option.label);
    }
  }
  return [...unique.entries()]
    .map(([value, label]) => ({ label, value }))
    .toSorted((left, right) => {
      if (left.value === "ZZ") {
        return -1;
      }
      if (right.value === "ZZ") {
        return 1;
      }
      return left.label.localeCompare(right.label);
    });
};

const tokensByEntityKey = (data: unknown): Map<string, string> => {
  const tokens = new Map<string, string>();
  for (const mutations of deepFindAll(data, "mutations")) {
    if (!Array.isArray(mutations)) {
      continue;
    }
    for (const mutation of mutations) {
      if (!isRecord(mutation)) {
        continue;
      }
      const entityKey = readString(mutation, "entityKey");
      const choice = child(
        child(mutation, "payload"),
        "musicFormBooleanChoice"
      );
      const token = child(choice, "opaqueToken");
      if (
        entityKey !== null &&
        typeof token === "string" &&
        COUNTRY_CODE.test(token)
      ) {
        tokens.set(entityKey, token);
      }
    }
  }
  return tokens;
};

/** Reads the country menu and its opaque tokens from a chart response. */
export const parseCountryOptions = (
  data: unknown
): readonly ChartCountryOption[] => {
  const tokens = tokensByEntityKey(data);
  const options: ChartCountryOption[] = [];
  for (const raw of deepFindAll(data, "musicMultiSelectMenuItemRenderer")) {
    if (!isRecord(raw)) {
      continue;
    }
    const entityKey = readString(raw, "formItemEntityKey");
    const token = entityKey === null ? undefined : tokens.get(entityKey);
    const label = readText(raw.title).trim();
    if (token !== undefined && label.length > 0) {
      options.push({ label, value: token });
    }
  }
  return sortOptions(options);
};

const rowsFromSection = (section: unknown): readonly JsonValue[] => {
  const rows: JsonValue[] = [];
  for (const entry of children(section, "contents")) {
    const renderer = child(entry, "musicResponsiveListItemRenderer");
    if (isRecord(entry) && isRecord(renderer)) {
      // SAFETY: the entry is a JSON response node; `JsonValue` is its full
      // recursive shape.
      rows.push(entry as JsonValue);
    }
  }
  return rows;
};

const headerTitle = (section: unknown): string => {
  const header = child(section, "header");
  return readText(
    child(child(header, "musicCarouselShelfBasicHeaderRenderer"), "title")
  ).trim();
};

const playlistIdIn = (value: unknown): string | undefined => {
  for (const watch of deepFindAll(value, "watchEndpoint")) {
    if (!isRecord(watch)) {
      continue;
    }
    const playlistId = readString(watch, "playlistId");
    if (
      playlistId !== null &&
      playlistId.length > 0 &&
      !playlistId.startsWith("RD")
    ) {
      return playlistId;
    }
  }
  return undefined;
};

const browseIdIn = (value: unknown): string | undefined => {
  for (const endpoint of deepFindAll(value, "browseEndpoint")) {
    if (!isRecord(endpoint)) {
      continue;
    }
    const browseId = readString(endpoint, "browseId");
    if (browseId !== null && browseId.startsWith("VL")) {
      return browseId;
    }
  }
  return undefined;
};

const findTopSongs = (data: unknown): ChartTopSongs | undefined => {
  for (const raw of deepFindAll(data, "musicShelfRenderer")) {
    const rows = rowsFromSection(raw);
    if (rows.length > 0) {
      const playlistId = playlistIdIn(rows[0]);
      return {
        items: rows,
        ...(playlistId === undefined ? {} : { playlistId }),
      };
    }
  }
  for (const raw of deepFindAll(data, "musicCarouselShelfRenderer")) {
    if (!/^top songs?\b/iu.test(headerTitle(raw))) {
      continue;
    }
    const rows = rowsFromSection(raw);
    if (rows.length > 0) {
      const playlistId = playlistIdIn(rows[0]);
      return {
        items: rows,
        ...(playlistId === undefined ? {} : { playlistId }),
      };
    }
  }
  return undefined;
};

const findTopSongsPlaylist = (data: unknown): string | undefined => {
  for (const raw of deepFindAll(data, "musicTwoRowItemRenderer")) {
    const title = readText(child(raw, "title")).trim();
    if (!/\btop \d+ songs\b/iu.test(title) || /shorts/iu.test(title)) {
      continue;
    }
    const playlistId = browseIdIn(raw);
    if (playlistId !== undefined) {
      return playlistId;
    }
  }
  return undefined;
};

interface TrendingMatch {
  readonly items?: readonly JsonValue[];
  readonly playlistId?: string;
}

const findTrending = (data: unknown): TrendingMatch => {
  for (const raw of deepFindAll(data, "musicCarouselShelfRenderer")) {
    if (!/^trending\b/iu.test(headerTitle(raw))) {
      continue;
    }
    const rows = rowsFromSection(raw);
    if (rows.length === 0) {
      continue;
    }
    const header = child(raw, "header");
    const headerTitleNode = child(
      child(header, "musicCarouselShelfBasicHeaderRenderer"),
      "title"
    );
    const playlistId = browseIdIn(headerTitleNode);
    return {
      items: rows,
      ...(playlistId === undefined ? {} : { playlistId }),
    };
  }
  for (const raw of deepFindAll(data, "musicTwoRowItemRenderer")) {
    const title = readText(child(raw, "title")).trim();
    if (!/^trending\b/iu.test(title)) {
      continue;
    }
    const playlistId = browseIdIn(raw);
    if (playlistId !== undefined) {
      return { playlistId };
    }
  }
  return {};
};

/** Parses one `FEmusic_charts` response for a country. */
export const parseChartResponse = (data: unknown): ParsedChart => {
  const options = parseCountryOptions(data);
  const topSongs = findTopSongs(data);
  const topSongsPlaylistId = topSongs?.playlistId ?? findTopSongsPlaylist(data);
  const trending = findTrending(data);
  return {
    options,
    ...(topSongs === undefined ? {} : { topSongs }),
    ...(topSongsPlaylistId === undefined ? {} : { topSongsPlaylistId }),
    ...(trending.items === undefined ? {} : { trendingItems: trending.items }),
    ...(trending.playlistId === undefined
      ? {}
      : { trendingPlaylistId: trending.playlistId }),
  };
};

/** Reads the song rows from a chart playlist browse response. */
export const parsePlaylistItems = (data: unknown): readonly JsonValue[] => {
  for (const raw of deepFindAll(data, "musicPlaylistShelfRenderer")) {
    const rows = rowsFromSection(raw);
    if (rows.length > 0) {
      return rows;
    }
  }
  for (const raw of deepFindAll(data, "musicShelfRenderer")) {
    const rows = rowsFromSection(raw);
    if (rows.length > 0) {
      return rows;
    }
  }
  return [];
};
const TWO_LINE_STACK =
  "MUSIC_RESPONSIVE_LIST_ITEM_FLEX_COLUMN_DISPLAY_STYLE_TWO_LINE_STACK";
const MEDIUM_COMPACT = "MUSIC_RESPONSIVE_LIST_ITEM_HEIGHT_MEDIUM_COMPACT";

/**
 * Adapts playlist-page rows to the Explore carousel's row shape.
 *
 * Playlist rows carry a duration fixed column and no row-height/display-style
 * fields; dropped into an Explore shelf unchanged, the renderer squeezes the
 * flexible columns into the fixed column's width. Explore's own chart rows are
 * two-line stacked rows without a fixed column, so the playlist rows are
 * normalised to match.
 */
export const normalizePlaylistRows = (
  rows: readonly JsonValue[]
): readonly JsonValue[] =>
  rows.map((entry) => {
    if (!isRecord(entry)) {
      return entry;
    }
    const renderer = entry.musicResponsiveListItemRenderer;
    if (!isRecord(renderer)) {
      return entry;
    }
    const {
      fixedColumns: _fixedColumns,
      multiSelectCheckbox: _checkbox,
      ...rest
    } = renderer;
    return {
      ...entry,
      musicResponsiveListItemRenderer: {
        ...rest,
        flexColumnDisplayStyle: TWO_LINE_STACK,
        itemHeight: MEDIUM_COMPACT,
      },
    };
  });
