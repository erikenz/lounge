/**
 * `dim-viewed`: fades thumbnails of videos the site marks as watched.
 *
 * The settings field is a three-level select; the component resolves it to an
 * opacity and serialises the page-world engine through `ctx.inject.page`.
 */
import { t } from "@lounge/i18n";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import { configSchema, DIM_LEVELS, LEVEL_PATH, readConfig } from "./config";
import { renderDimViewedScript, renderDimViewedTeardownScript } from "./script";

const LEVEL_LABEL_KEYS = {
  medium: "plugins.dimViewed.level.medium",
  slight: "plugins.dimViewed.level.slight",
  strong: "plugins.dimViewed.level.strong",
} as const;

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: LEVEL_PATH,
      label: t("plugins.dimViewed.level"),
      options: DIM_LEVELS.map((level) => ({
        label: t(LEVEL_LABEL_KEYS[level]),
        value: level,
      })),
      type: "select",
    },
  ],
});

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[dim-viewed] no page-injection seam on this host; plugin inactive"
    );
    return undefined;
  }

  void inject.page(renderDimViewedScript(readConfig(ctx)));
  const unsubscribe = ctx.onConfigChange(() => {
    void inject.page(renderDimViewedScript(readConfig(ctx)));
  });

  return () => {
    unsubscribe();
    void inject.page(renderDimViewedTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.dimViewed.description");
  },
  id: "dim-viewed",
  get name() {
    return t("plugins.dimViewed.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export {
  configSchema,
  DEFAULT_CONFIG,
  DIM_LEVELS,
  LEVEL_OPACITY,
  readConfig,
} from "./config";
export type { DimLevel, DimViewedConfig } from "./config";
export { renderDimViewedScript, renderDimViewedTeardownScript } from "./script";
