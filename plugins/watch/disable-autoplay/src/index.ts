/**
 * `disable-autoplay`: keeps YouTube from playing videos by itself.
 *
 * The plugin owns no data path. On enable it serialises the page-world guard
 * and hands it to `ctx.inject.page`; every config change re-injects the guard
 * with the new settings; on disable it delivers the teardown program that the
 * inject seam re-runs if the page reloads later.
 */
import { t } from "@lounge/i18n";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import {
  APPLY_ONCE_PATH,
  BLOCK_ON_LOAD_PATH,
  BLOCK_ON_NAVIGATION_PATH,
  configSchema,
  ENFORCE_AUTONAV_PATH,
  readConfig,
} from "./config";
import {
  renderDisableAutoplayScript,
  renderDisableAutoplayTeardownScript,
} from "./script";

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: BLOCK_ON_LOAD_PATH,
      label: t("plugins.disableAutoplay.blockOnLoad"),
      type: "boolean",
    },
    {
      key: BLOCK_ON_NAVIGATION_PATH,
      label: t("plugins.disableAutoplay.blockOnNavigation"),
      type: "boolean",
    },
    {
      key: ENFORCE_AUTONAV_PATH,
      label: t("plugins.disableAutoplay.enforceAutonav"),
      type: "boolean",
    },
    {
      key: APPLY_ONCE_PATH,
      label: t("plugins.disableAutoplay.applyOnce"),
      type: "boolean",
    },
  ],
});

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[disable-autoplay] no page-injection seam on this host; plugin inactive"
    );
    return undefined;
  }

  void inject.page(renderDisableAutoplayScript(readConfig(ctx)));
  const unsubscribe = ctx.onConfigChange(() => {
    void inject.page(renderDisableAutoplayScript(readConfig(ctx)));
  });

  return () => {
    unsubscribe();
    void inject.page(renderDisableAutoplayTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.disableAutoplay.description");
  },
  id: "disable-autoplay",
  get name() {
    return t("plugins.disableAutoplay.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export { configSchema, DEFAULT_CONFIG, readConfig } from "./config";
export type { DisableAutoplayConfig } from "./config";
export {
  renderDisableAutoplayScript,
  renderDisableAutoplayTeardownScript,
} from "./script";
