// oxlint-disable no-await-in-loop -- consent/failure dialogs and extension install retries are sequential by user interaction.
/**
 * `sponsorblock`: skips sponsor segments using the official SponsorBlock
 * extension (downloaded at runtime after consent and pinned by SHA-256) or the
 * built-in client against the public skipSegments API.
 */
import { t } from "@lounge/i18n";
import type { MessageKey } from "@lounge/i18n";
import type {
  ExtensionLoadFailure,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import {
  API_URL_PATH,
  CATEGORIES_PATH,
  configSchema,
  CONSENT_PATH,
  MODE_PATH,
  readConfig,
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_MODES,
} from "./config";
import type { SponsorBlockCategory } from "./config";
import {
  sponsorBlockExtension,
  SPONSORBLOCK_PINNED_TAG,
  SPONSORBLOCK_SHA256,
} from "./extension";
import { sponsorBlockReleasePage } from "./links";
import { startNativeSkipper } from "./native";

const CATEGORY_LABEL_KEYS: Readonly<Record<SponsorBlockCategory, MessageKey>> =
  {
    interaction: "plugins.sponsorblock.category.interaction",
    intro: "plugins.sponsorblock.category.intro",
    music_offtopic: "plugins.sponsorblock.category.musicOfftopic",
    outro: "plugins.sponsorblock.category.outro",
    selfpromo: "plugins.sponsorblock.category.selfpromo",
    sponsor: "plugins.sponsorblock.category.sponsor",
  };

const MODE_LABEL_KEYS: Readonly<Record<"extension" | "native", MessageKey>> = {
  extension: "plugins.sponsorblock.settings.modeExtension",
  native: "plugins.sponsorblock.settings.modeNative",
};

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: MODE_PATH,
      label: t("plugins.sponsorblock.settings.mode"),
      options: SPONSORBLOCK_MODES.map((value) => ({
        label: t(MODE_LABEL_KEYS[value]),
        value,
      })),
      type: "select",
    },
    {
      key: CATEGORIES_PATH,
      label: t("plugins.sponsorblock.settings.categories"),
      options: SPONSORBLOCK_CATEGORIES.map((value) => ({
        label: t(CATEGORY_LABEL_KEYS[value]),
        value,
      })),
      type: "multi-select",
    },
    {
      key: API_URL_PATH,
      label: t("plugins.sponsorblock.settings.apiURL"),
      type: "string",
    },
  ],
});

const log = (...args: unknown[]): void => {
  console.info("[sponsorblock]", ...args);
};

const logError = (...args: unknown[]): void => {
  console.error("[sponsorblock]", ...args);
};

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { dialogs, extensions } = ctx;
  let config = readConfig(ctx);
  let loadedExtensionId: string | null = null;
  let installing: Promise<void> | null = null;
  let stopNative: (() => void) | undefined;
  let disposed = false;

  const askConsent = async (): Promise<boolean> => {
    if (dialogs === undefined) {
      return false;
    }
    const releasePage = sponsorBlockReleasePage(SPONSORBLOCK_PINNED_TAG);
    for (;;) {
      const response = await dialogs.message({
        buttons: [
          t("plugins.sponsorblock.consent.buttons.download"),
          t("plugins.sponsorblock.consent.buttons.releasePage"),
          t("plugins.sponsorblock.consent.buttons.decline"),
        ],
        cancelId: 2,
        defaultId: 0,
        detail: t("plugins.sponsorblock.consent.detail", {
          sha256: SPONSORBLOCK_SHA256,
          tag: SPONSORBLOCK_PINNED_TAG,
          url: releasePage,
        }),
        message: t("plugins.sponsorblock.consent.message"),
        title: t("plugins.sponsorblock.consent.title"),
        type: "question",
      });
      if (response === 1) {
        try {
          await dialogs.openExternal(releasePage);
        } catch (error: unknown) {
          logError("could not open the SponsorBlock release page", error);
        }
        continue;
      }
      return response === 0;
    }
  };

  const reportFailure = async (
    failure: ExtensionLoadFailure
  ): Promise<boolean> => {
    if (dialogs === undefined) {
      return false;
    }
    const releasePage = sponsorBlockReleasePage(SPONSORBLOCK_PINNED_TAG);
    const response = await dialogs.message({
      buttons: [
        t("plugins.sponsorblock.failed.buttons.retry"),
        t("plugins.sponsorblock.failed.buttons.close"),
      ],
      cancelId: 1,
      defaultId: 0,
      detail: t(`plugins.sponsorblock.failed.${failure}`),
      message: t("plugins.sponsorblock.failed.message", {
        tag: SPONSORBLOCK_PINNED_TAG,
        url: releasePage,
      }),
      title: t("plugins.sponsorblock.failed.title"),
      type: "error",
    });
    return response === 0;
  };

  const unloadExtension = (): void => {
    if (loadedExtensionId === null || extensions === undefined) {
      return;
    }
    const id = loadedExtensionId;
    loadedExtensionId = null;
    if (extensions.unload(id)) {
      log(`extension unloaded (${id})`);
      extensions.reload();
    }
  };

  const installExtension = async (): Promise<void> => {
    if (extensions === undefined) {
      logError("host has no extension seam; official SponsorBlock unavailable");
      return;
    }
    if (!config.consentGiven) {
      if (dialogs === undefined) {
        logError(
          "host has no dialog seam; SponsorBlock consent cannot be asked"
        );
        return;
      }
      const agreed = await askConsent();
      if (disposed || config.mode !== "extension") {
        return;
      }
      if (!agreed) {
        log("download declined; SponsorBlock stays off");
        ctx.disableSelf?.();
        return;
      }
      ctx.set(CONSENT_PATH, true);
      config = readConfig(ctx);
    }

    for (;;) {
      if (disposed || config.mode !== "extension") {
        return;
      }
      const result = await extensions.load(sponsorBlockExtension);
      if (result.ok) {
        loadedExtensionId = result.id;
        log(`extension loaded (${result.id}, ${SPONSORBLOCK_PINNED_TAG})`);
        if (disposed || config.mode !== "extension") {
          unloadExtension();
          return;
        }
        extensions.reload();
        return;
      }
      logError(`extension could not be installed (${result.failure})`);
      if (!(await reportFailure(result.failure))) {
        return;
      }
    }
  };

  const ensureExtensionLoaded = (): void => {
    if (disposed || config.mode !== "extension") {
      return;
    }
    if (loadedExtensionId !== null || installing !== null) {
      return;
    }
    if (extensions === undefined) {
      logError("host has no extension seam; official SponsorBlock unavailable");
      return;
    }
    const runInstall = async (): Promise<void> => {
      try {
        await installExtension();
      } catch (error: unknown) {
        logError("installing the extension failed", error);
      } finally {
        installing = null;
      }
    };
    installing = runInstall();
  };

  const startNative = (): void => {
    if (stopNative !== undefined) {
      return;
    }
    if (ctx.playback === undefined) {
      logError("host has no playback seam; native SponsorBlock client is off");
      return;
    }
    stopNative = startNativeSkipper({
      apiURL: config.apiURL,
      categories: config.categories,
      playback: ctx.playback,
      stateStore: ctx.stateStore,
      warn: (...args: unknown[]) => {
        logError(...args);
      },
    });
  };

  const stopNativeMode = (): void => {
    stopNative?.();
    stopNative = undefined;
  };

  const applyMode = (): void => {
    if (config.mode === "native") {
      unloadExtension();
      startNative();
    } else {
      stopNativeMode();
      ensureExtensionLoaded();
    }
  };

  applyMode();

  const unsubscribe = ctx.onConfigChange(() => {
    const next = readConfig(ctx);
    const modeChanged = next.mode !== config.mode;
    const nativeChanged =
      next.apiURL !== config.apiURL ||
      JSON.stringify(next.categories) !== JSON.stringify(config.categories);
    config = next;
    if (config.mode === "native") {
      unloadExtension();
      if (modeChanged || nativeChanged || stopNative === undefined) {
        stopNativeMode();
        startNative();
      }
      return;
    }
    stopNativeMode();
    ensureExtensionLoaded();
  });

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    unsubscribe();
    stopNativeMode();
    unloadExtension();
  };
};

const plugin: PluginDefinition = {
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.sponsorblock.description");
  },
  id: "sponsorblock",
  get name() {
    return t("plugins.sponsorblock.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export {
  configSchema,
  DEFAULT_CONFIG,
  readConfig,
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_MODES,
} from "./config";
export type { SponsorBlockConfig, SponsorBlockMode } from "./config";
export {
  sponsorBlockExtension,
  SPONSORBLOCK_PINNED_TAG,
  SPONSORBLOCK_SHA256,
} from "./extension";
export { sortSegments } from "./segments";
