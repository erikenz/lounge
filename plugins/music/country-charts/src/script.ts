/** Serialising the country-charts page program and its uninstaller. */
import { YOUTUBE_SELECTORS } from "@lounge/core";
import { asListData, CHEVRON, createSelect, isStringValue } from "@lounge/ui";

import { installCountryCharts } from "./runtime";
import type { CountryChartsPayload } from "./runtime";

export const COUNTRY_CHARTS_STATE = "__loungeCountryCharts";

/**
 * The design-system factory pieces the page program needs.
 *
 * The layer is serialised, so imports cannot survive the trip; the factory is
 * pure DOM code and the page's registry already has the `ui-select` elements
 * (the app preload registers them before page scripts run).
 */
const designSystemSource = (): string =>
  [
    `const CHEVRON = ${JSON.stringify(CHEVRON)};`,
    `const asListData = ${asListData.toString()};`,
    `const isStringValue = ${isStringValue.toString()};`,
    `const createSelect = ${createSelect.toString()};`,
  ].join("\n");

export const renderCountryChartsScript = (
  payload: CountryChartsPayload
): string => {
  const data = JSON.stringify(payload).replaceAll("<", "\\u003c");
  const selectors = {
    events: YOUTUBE_SELECTORS.events,
    explore: YOUTUBE_SELECTORS.music.explore,
  };
  return [
    "(() => {",
    designSystemSource(),
    "const hooks = {",
    "  createSelect: createSelect,",
    `  selectors: ${JSON.stringify(selectors)},`,
    "};",
    `const payload = ${data};`,
    `(${installCountryCharts.toString()})(payload, hooks);`,
    "})();",
  ].join("\n");
};

export const renderCountryChartsTeardownScript = (): string =>
  [
    "(() => {",
    `  const state = globalThis[${JSON.stringify(COUNTRY_CHARTS_STATE)}];`,
    "  if (state && typeof state.teardown === 'function') {",
    "    state.teardown();",
    "  }",
    `  delete globalThis[${JSON.stringify(COUNTRY_CHARTS_STATE)}];`,
    "})();",
  ].join("\n");
