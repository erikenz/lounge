/**
 * `watch-later`: mirrors YouTube's Watch Later list into a local SQLite mirror
 * and adds the save button, the `w` shortcut, the enhanced Watch Later page and
 * saved-card dimming to the watch page.
 *
 * The main-process component owns the backend (database, InnerTube session,
 * sync/outbox), the page-plugin request methods and the page injection. The
 * in-page UI is a self-contained serialized engine that talks to this component
 * exclusively through `plugin-page-request` / `plugin-page-event`.
 */
import { t, subscribeLanguage } from "@lounge/i18n";
import type { MessageKey } from "@lounge/i18n";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";
import { toJsonValue } from "@lounge/store";

import { attachProgressTracker } from "./backend/progress";
import { WatchLaterBackend } from "./backend/service";
import {
  configSchema,
  DIM_SAVED_PATH,
  ENHANCE_PAGE_PATH,
  ENRICH_METADATA_PATH,
  readConfig,
  REQUESTS_PER_SECOND_PATH,
  SAVED_OPACITY_OPTIONS,
  SAVED_OPACITY_PATH,
  SHOW_HOVER_BUTTON_PATH,
  SYNC_INTERVAL_OPTIONS,
  SYNC_INTERVAL_PATH,
  SYNC_ON_START_PATH,
} from "./config";
import type { SyncIntervalOption } from "./config";
import { PAGE_METHODS } from "./page-protocol";
import {
  renderWatchLaterScript,
  renderWatchLaterTeardownScript,
} from "./page/script";
import { readPageStrings } from "./strings";

const INTERVAL_LABEL_KEYS: Readonly<Record<SyncIntervalOption, MessageKey>> = {
  "0": "plugins.watchLater.settings.interval.0",
  "15": "plugins.watchLater.settings.interval.15",
  "60": "plugins.watchLater.settings.interval.60",
  "360": "plugins.watchLater.settings.interval.360",
  "1440": "plugins.watchLater.settings.interval.1440",
};

const OPACITY_LABEL_KEYS = {
  medium: "plugins.watchLater.settings.level.medium",
  slight: "plugins.watchLater.settings.level.slight",
  strong: "plugins.watchLater.settings.level.strong",
} as const;

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: SYNC_ON_START_PATH,
      label: t("plugins.watchLater.settings.syncOnStart"),
      type: "boolean",
    },
    {
      key: SYNC_INTERVAL_PATH,
      label: t("plugins.watchLater.settings.interval"),
      options: SYNC_INTERVAL_OPTIONS.map((value) => ({
        label: t(INTERVAL_LABEL_KEYS[value]),
        value,
      })),
      type: "select",
    },
    {
      key: REQUESTS_PER_SECOND_PATH,
      label: t("plugins.watchLater.settings.requestsPerSecond"),
      max: 10,
      min: 0,
      step: 0.5,
      type: "number",
    },
    {
      key: ENRICH_METADATA_PATH,
      label: t("plugins.watchLater.settings.enrichMetadata"),
      type: "boolean",
    },
    {
      key: SHOW_HOVER_BUTTON_PATH,
      label: t("plugins.watchLater.settings.showHoverButton"),
      type: "boolean",
    },
    {
      key: ENHANCE_PAGE_PATH,
      label: t("plugins.watchLater.settings.enhancePage"),
      type: "boolean",
    },
    {
      key: DIM_SAVED_PATH,
      label: t("plugins.watchLater.settings.dimSaved"),
      type: "boolean",
    },
    {
      key: SAVED_OPACITY_PATH,
      label: t("plugins.watchLater.settings.savedOpacity"),
      options: SAVED_OPACITY_OPTIONS.map((option) => ({
        label: t(OPACITY_LABEL_KEYS[option.level]),
        value: option.value,
      })),
      type: "select",
    },
  ],
});

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject, pageBridge } = ctx;
  if (inject === undefined || pageBridge === undefined) {
    console.warn(
      "[watch-later] host lacks page seams; Watch Later is inactive"
    );
    return undefined;
  }

  const pageInject = inject;
  let config = readConfig(ctx);

  const backend = new WatchLaterBackend({
    config,
    directory: ctx.configStore.directory,
    notifyProgress: (progress) => {
      const payload = toJsonValue(progress);
      if (payload !== undefined) {
        pageBridge.push("sync-progress", payload);
      }
    },
    notifyState: (state) => {
      const payload = toJsonValue(state);
      if (payload !== undefined) {
        pageBridge.push("state-changed", payload);
      }
    },
    readCookies: async (url) => {
      if (ctx.cookies === undefined) {
        return [];
      }
      try {
        return await ctx.cookies.read(url);
      } catch {
        return [];
      }
    },
  });

  const installPage = (): void => {
    void pageInject.page(
      renderWatchLaterScript(
        {
          dimSaved: config.dimSaved,
          enhancePage: config.enhancePage,
          savedOpacity: Number(config.savedOpacity),
          showHoverButton: config.showHoverButton,
        },
        readPageStrings()
      )
    );
  };

  const unregisters = PAGE_METHODS.map((method) =>
    pageBridge.handle(
      method,
      async (params) => await backend.handlePageRequest(method, params)
    )
  );

  const unsubscribeConfig = ctx.onConfigChange(() => {
    config = readConfig(ctx);
    backend.updateConfig(config);
    installPage();
  });
  const unsubscribeLanguage = subscribeLanguage(() => {
    installPage();
  });
  const stopProgress = attachProgressTracker(ctx.stateStore, (report) => {
    backend.recordLocalProgress(report);
  });

  installPage();
  const startBackend = async (): Promise<void> => {
    try {
      await backend.start();
    } catch (error: unknown) {
      console.warn("[watch-later] backend start failed", error);
    }
  };
  void startBackend();

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    unsubscribeConfig();
    unsubscribeLanguage();
    stopProgress();
    for (const unregister of unregisters) {
      unregister();
    }
    backend.dispose();
    void pageInject.page(renderWatchLaterTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.watchLater.description");
  },
  id: "watch-later",
  get name() {
    return t("plugins.watchLater.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export { configSchema, readConfig } from "./config";
export type { WatchLaterConfig } from "./config";
export type {
  WatchLaterAccount,
  WatchLaterBucket,
  WatchLaterEntry,
  WatchLaterQuery,
  WatchLaterState,
} from "./types";
