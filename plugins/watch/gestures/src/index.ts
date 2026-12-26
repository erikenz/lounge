/**
 * `gestures`: right-button drag and wheel gestures on the YouTube player.
 *
 * The page half is a self-contained engine serialised through
 * `ctx.inject.page`; this module only owns config wiring, settings labels and
 * re-injection on config changes.
 */
import { t } from "@lounge/i18n";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import {
  configSchema,
  readConfig,
  SEEK_PATH,
  SEEK_SECONDS_PER_100PX_PATH,
  SPEED_PATH,
  SPEED_PER_100PX_PATH,
  VOLUME_PATH,
  VOLUME_PER_100PX_PATH,
  WHEEL_VOLUME_PATH,
  WHEEL_VOLUME_STEP_PATH,
} from "./config";
import { renderGesturesScript, renderGesturesTeardownScript } from "./script";

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: VOLUME_PATH,
      label: t("plugins.gestures.volume"),
      type: "boolean",
    },
    {
      key: SEEK_PATH,
      label: t("plugins.gestures.seek"),
      type: "boolean",
    },
    {
      key: SPEED_PATH,
      label: t("plugins.gestures.speed"),
      type: "boolean",
    },
    {
      key: WHEEL_VOLUME_PATH,
      label: t("plugins.gestures.wheelVolume"),
      type: "boolean",
    },
    {
      key: VOLUME_PER_100PX_PATH,
      label: t("plugins.gestures.volumePer100Px"),
      max: 100,
      min: 1,
      step: 1,
      type: "number",
    },
    {
      key: SEEK_SECONDS_PER_100PX_PATH,
      label: t("plugins.gestures.seekSecondsPer100Px"),
      max: 300,
      min: 1,
      step: 1,
      type: "number",
    },
    {
      key: SPEED_PER_100PX_PATH,
      label: t("plugins.gestures.speedPer100Px"),
      max: 4,
      min: 0.05,
      step: 0.05,
      type: "number",
    },
    {
      key: WHEEL_VOLUME_STEP_PATH,
      label: t("plugins.gestures.wheelVolumeStep"),
      max: 100,
      min: 1,
      step: 1,
      type: "number",
    },
  ],
});

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[gestures] no page-injection seam on this host; plugin inactive"
    );
    return undefined;
  }

  void inject.page(renderGesturesScript(readConfig(ctx)));
  const unsubscribe = ctx.onConfigChange(() => {
    void inject.page(renderGesturesScript(readConfig(ctx)));
  });

  return () => {
    unsubscribe();
    void inject.page(renderGesturesTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  get description() {
    return t("plugins.gestures.description");
  },
  id: "gestures",
  get name() {
    return t("plugins.gestures.name");
  },
  get settings() {
    return settings();
  },
};

export default plugin;

export { configSchema, DEFAULT_CONFIG, readConfig } from "./config";
export type { GesturesConfig } from "./config";
export { renderGesturesScript, renderGesturesTeardownScript } from "./script";
