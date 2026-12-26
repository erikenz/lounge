/**
 * `debloat`: hides parts of the site's layout the user would rather not see.
 *
 * Starts with the Shorts shelf. The page half is a self-contained engine
 * injected through `ctx.inject.page`; config changes re-inject it.
 */
import { t } from "@lounge/i18n";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import { configSchema, HIDE_SHORTS_SHELF_PATH, readConfig } from "./config";
import { renderDebloatScript, renderDebloatTeardownScript } from "./script";

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: HIDE_SHORTS_SHELF_PATH,
      label: t("plugins.debloat.hideShortsShelf"),
      type: "boolean",
    },
  ],
});

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[debloat] no page-injection seam on this host; plugin inactive"
    );
    return undefined;
  }

  void inject.page(renderDebloatScript(readConfig(ctx)));
  const unsubscribe = ctx.onConfigChange(() => {
    void inject.page(renderDebloatScript(readConfig(ctx)));
  });

  return () => {
    unsubscribe();
    void inject.page(renderDebloatTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.debloat.description");
  },
  id: "debloat",
  get name() {
    return t("plugins.debloat.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export {
  configSchema,
  DEFAULT_CONFIG,
  HIDE_SHORTS_SHELF_PATH,
  readConfig,
} from "./config";
export type { DebloatConfig } from "./config";
export { renderDebloatScript, renderDebloatTeardownScript } from "./script";
