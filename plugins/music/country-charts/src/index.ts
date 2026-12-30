/**
 * `country-charts`: adds a country selector next to the More button of
 * Explore's Top songs and Trending shelves and swaps those shelves to the
 * selected country's charts without changing the account location.
 *
 * Chart reads go through YouTube Music's InnerTube charts endpoint with the
 * chart's own `formData.selectedValues` country filter, using the signed-in
 * session cookies. The page script owns the DOM work and sends the selected
 * country back through the shared bridge.
 */
import { CHART_COUNTRY_OPTIONS } from "@lounge/core";
import type { ChartCountryOption, JsonValue } from "@lounge/core";
import { createInnerTubeSession, sessionCookieString } from "@lounge/innertube";
import type {
  PanelCommandHandler,
  PluginComponent,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";
import { z } from "zod";

import {
  normalizePlaylistRows,
  parseChartResponse,
  parsePlaylistItems,
} from "./charts";
import type { ParsedChart } from "./charts";
import type { CountryChartsPayload, ShelfPayload } from "./runtime";
import {
  renderCountryChartsScript,
  renderCountryChartsTeardownScript,
} from "./script";

const MUSIC_ORIGIN = "https://music.youtube.com";
const PLUGIN_ID = "country-charts";
const SELECT_ACTION = "select-country";
const COUNTRY_CODE = /^[A-Z]{2}$/u;

const TOP_SONGS_UNAVAILABLE = "Top songs not available for this country.";
const TRENDING_UNAVAILABLE = "Trending not available for this country.";
const CHARTS_FAILED = "Could not load charts for this country.";

export interface CountryChartsOptions {
  readonly fetch?: typeof fetch;
}

interface LoadedCountry {
  readonly options: readonly ChartCountryOption[];
  readonly topSongs?: ShelfPayload;
  readonly trending?: ShelfPayload;
}

interface Controller {
  readonly dispose: () => void;
  readonly select: (country: string) => void;
}

export const configSchema = z.object({
  country: z
    .string()
    .regex(/^(?:[A-Z]{2})?$/u)
    .default(""),
});

const readCountry = (ctx: PluginContext): string => {
  const value = ctx.get("country");
  return typeof value === "string" && COUNTRY_CODE.test(value) ? value : "";
};

const readCountryValue = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  if (value === "" || COUNTRY_CODE.test(value)) {
    return value;
  }
  return undefined;
};

const cookieStringFor = async (ctx: PluginContext): Promise<string> => {
  const { cookies } = ctx;
  if (cookies === undefined) {
    return "";
  }
  try {
    return sessionCookieString(await cookies.read(MUSIC_ORIGIN));
  } catch {
    return "";
  }
};

const playlistIdFrom = (browseId: string): string =>
  browseId.startsWith("VL") ? browseId.slice(2) : browseId;

const optionsFrom = (chart: ParsedChart): readonly ChartCountryOption[] =>
  chart.options.length > 0 ? chart.options : CHART_COUNTRY_OPTIONS;

const PLAYLIST_TOP_SONGS_LIMIT = 40;

const loadPlaylistRows = async (
  session: Awaited<ReturnType<typeof createInnerTubeSession>>,
  browseId: string,
  limit: number
): Promise<readonly JsonValue[]> => {
  const response = await session.execute("/browse", { browseId });
  if (response.statusCode >= 400) {
    return [];
  }
  return normalizePlaylistRows(parsePlaylistItems(response.data)).slice(
    0,
    limit
  );
};

const loadTopSongs = async (
  session: Awaited<ReturnType<typeof createInnerTubeSession>>,
  chart: ParsedChart
): Promise<ShelfPayload> => {
  if (chart.topSongs !== undefined && chart.topSongs.items.length > 0) {
    return {
      items: chart.topSongs.items.slice(0, PLAYLIST_TOP_SONGS_LIMIT),
      ...(chart.topSongs.playlistId === undefined
        ? {}
        : { playlistId: chart.topSongs.playlistId }),
    };
  }
  if (chart.topSongsPlaylistId === undefined) {
    return { items: [], unavailableMessage: TOP_SONGS_UNAVAILABLE };
  }
  const rows = await loadPlaylistRows(
    session,
    chart.topSongsPlaylistId,
    PLAYLIST_TOP_SONGS_LIMIT
  );
  return rows.length === 0
    ? { items: [], unavailableMessage: TOP_SONGS_UNAVAILABLE }
    : {
        items: rows,
        playlistId: playlistIdFrom(chart.topSongsPlaylistId),
      };
};

const loadTrending = async (
  session: Awaited<ReturnType<typeof createInnerTubeSession>>,
  chart: ParsedChart
): Promise<ShelfPayload> => {
  if (chart.trendingItems !== undefined && chart.trendingItems.length > 0) {
    return {
      items: chart.trendingItems,
      ...(chart.trendingPlaylistId === undefined
        ? {}
        : { playlistId: playlistIdFrom(chart.trendingPlaylistId) }),
    };
  }
  if (chart.trendingPlaylistId === undefined) {
    return { items: [], unavailableMessage: TRENDING_UNAVAILABLE };
  }
  const rows = await loadPlaylistRows(session, chart.trendingPlaylistId, 20);
  return rows.length === 0
    ? { items: [], unavailableMessage: TRENDING_UNAVAILABLE }
    : {
        items: rows,
        playlistId: playlistIdFrom(chart.trendingPlaylistId),
      };
};

const loadCountry = async (
  ctx: PluginContext,
  country: string,
  options: CountryChartsOptions
): Promise<LoadedCountry> => {
  const session = await createInnerTubeSession(await cookieStringFor(ctx), {
    client: "music",
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const response = await session.execute(
    "/browse",
    country.length === 0
      ? { browseId: "FEmusic_charts" }
      : {
          browseId: "FEmusic_charts",
          formData: { selectedValues: [country] },
        }
  );
  if (response.statusCode >= 400) {
    throw new Error(`chart request failed with ${response.statusCode}`);
  }
  const chart = parseChartResponse(response.data);
  const countryOptions = optionsFrom(chart);
  if (country.length === 0) {
    return { options: countryOptions };
  }
  const topSongs = await loadTopSongs(session, chart);
  const trending = await loadTrending(session, chart);
  return {
    options: countryOptions,
    topSongs,
    trending,
  };
};

const failedCountry = (
  country: string,
  options: readonly ChartCountryOption[]
): LoadedCountry => ({
  options,
  ...(country.length === 0
    ? {}
    : {
        topSongs: { items: [], unavailableMessage: CHARTS_FAILED },
        trending: { items: [], unavailableMessage: CHARTS_FAILED },
      }),
});

const buildPayload = (
  country: string,
  loaded: LoadedCountry
): CountryChartsPayload => ({
  country,
  options: loaded.options,
  ...(country.length === 0
    ? {}
    : {
        ...(loaded.topSongs === undefined ? {} : { topSongs: loaded.topSongs }),
        ...(loaded.trending === undefined ? {} : { trending: loaded.trending }),
      }),
});

export const createDefinition = (
  options: CountryChartsOptions = {}
): PluginDefinition => {
  const controllers = new WeakMap<PluginContext, Controller>();
  const cache = new Map<string, LoadedCountry>();
  let lastOptions: readonly ChartCountryOption[] = CHART_COUNTRY_OPTIONS;

  const loadWithCache = async (
    ctx: PluginContext,
    country: string
  ): Promise<LoadedCountry> => {
    const cached = cache.get(country);
    if (cached !== undefined) {
      return cached;
    }
    try {
      const loaded = await loadCountry(ctx, country, options);
      if (loaded.options.length > 0) {
        lastOptions = loaded.options;
      }
      cache.set(country, loaded);
      return loaded;
    } catch {
      return failedCountry(country, lastOptions);
    }
  };

  const component: PluginComponent = (ctx): PluginDisposer | undefined => {
    const { inject } = ctx;
    if (inject === undefined) {
      console.warn(
        `[${PLUGIN_ID}] host has no page-injection seam; country charts is inactive`
      );
      return undefined;
    }
    controllers.get(ctx)?.dispose();
    let currentCountry = readCountry(ctx);
    let generation = 0;
    let disposed = false;

    const push = async (country: string): Promise<void> => {
      generation += 1;
      const token = generation;
      const loaded = await loadWithCache(ctx, country);
      if (disposed || token !== generation) {
        return;
      }
      await inject.page(
        renderCountryChartsScript(buildPayload(country, loaded))
      );
    };

    void push(currentCountry);
    const unsubscribe = ctx.onConfigChange(() => {
      const next = readCountry(ctx);
      if (next === currentCountry) {
        return;
      }
      currentCountry = next;
      void push(next);
    });

    const controller: Controller = {
      dispose: () => {
        if (disposed) {
          return;
        }
        disposed = true;
        unsubscribe();
        controllers.delete(ctx);
        void inject.page(renderCountryChartsTeardownScript());
      },
      select: (country) => {
        if (disposed) {
          return;
        }
        currentCountry = country;
        ctx.set("country", country);
        void push(country);
      },
    };
    controllers.set(ctx, controller);

    return () => {
      controller.dispose();
    };
  };

  const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
    if (action !== SELECT_ACTION) {
      rejectPanelCommand(action, "unknown action");
      return;
    }
    const country = readCountryValue(value);
    if (country === undefined) {
      rejectPanelCommand(
        action,
        'value must be "" or a two-letter country code'
      );
      return;
    }
    const controller = controllers.get(ctx);
    if (controller === undefined) {
      rejectPanelCommand(action, "plugin is not running");
      return;
    }
    controller.select(country);
  };

  return {
    capabilities: { dom: true },
    component,
    config: { schema: configSchema },
    description:
      "Adds a country selector to Explore's Top songs and Trending shelves and shows the selected country's charts without changing the account location.",
    handlePanelCommand,
    id: PLUGIN_ID,
    name: "Country charts",
  };
};

const plugin = createDefinition();

export default plugin;
