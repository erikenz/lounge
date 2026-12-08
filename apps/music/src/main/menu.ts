/**
 * The application menu.
 *
 * Lounge never touches YouTube's own page UI (the three-dot menu and sidebar
 * are the page's DOM), so user-facing controls live here: a standard Electron
 * application menu. The window sets `autoHideMenuBar`, so the bar stays out of
 * the way until Alt is pressed.
 *
 * The template is built from plain data (testable without Electron); the
 * installer wraps it with `Menu.buildFromTemplate`. Plugin checkboxes are
 * rebuilt whenever enablement changes (see `refreshAppMenu` in index.ts).
 */

import type { SettingsCommand } from "@lounge/ipc";
import type { PluginDefinition } from "@lounge/plugin-kit";
import type { MenuItemConstructorOptions } from "electron";

export interface AppMenuInput {
  /** Registered plugin definitions, in registration (display) order. */
  readonly definitions: readonly PluginDefinition[];
  /** Ids of the plugins that are running right now. */
  readonly enabledIds: () => readonly string[];
  /** Runs an enable/disable settings command; rejections are logged, not surfaced. */
  readonly dispatch: (command: SettingsCommand) => Promise<void>;
  /** Opens (or focuses) the settings window. */
  readonly openSettings: () => void;
  /**
   * Opens one plugin's panel window on demand.
   *
   * Panels do not open at startup (their plugins' `autoOpenPanel` config is off
   * by default), and a panel cannot open itself: `plugin-command` only travels
   * FROM an open panel. The menu is therefore the one entry point that does not
   * need a panel to exist first.
   */
  readonly openPanel: (pluginId: string) => void;
}

const pluginMenuItems = (input: AppMenuInput): MenuItemConstructorOptions[] =>
  input.definitions.map((definition) => {
    const enabled = input.enabledIds().includes(definition.id);
    return {
      id: `plugin-${definition.id}`,
      label: definition.name,
      type: "checkbox" as const,
      checked: enabled,
      click: (): void => {
        const command: SettingsCommand = {
          action: enabled ? "disable" : "enable",
          pluginId: definition.id,
        };
        // Electron's MenuItem `click` is callback-shaped by API contract, so
        // the async dispatch is wrapped instead of awaited.
        void (async (): Promise<void> => {
          try {
            await input.dispatch(command);
          } catch (error: unknown) {
            console.warn(
              `[lounge-music] menu toggle failed: ${definition.id}`,
              error
            );
          }
        })();
      },
    };
  });

/**
 * One "Open … panel" entry per plugin that owns a panel.
 *
 * The owner test is `openPanel`, not `overlay`: a plugin whose `overlay` is
 * gated (or absent) still owns a panel window, while one with no opener cannot
 * be opened from here at all — and a menu entry that does nothing is worse than
 * no entry.
 */
const panelMenuItems = (input: AppMenuInput): MenuItemConstructorOptions[] =>
  input.definitions
    .filter((definition) => definition.openPanel !== undefined)
    .map((definition) => ({
      id: `plugin-panel-${definition.id}`,
      label: `Open ${definition.name} panel`,
      click: (): void => {
        input.openPanel(definition.id);
      },
    }));

/** The plain-data template; `Menu.buildFromTemplate` turns this into the menu. */
export const buildAppMenuTemplate = (
  input: AppMenuInput
): MenuItemConstructorOptions[] => [
  {
    label: "&Lounge",
    submenu: [
      {
        label: "&Settings…",
        accelerator: "CmdOrCtrl+,",
        click: (): void => {
          input.openSettings();
        },
      },
      { type: "separator" },
      { role: "quit" },
    ],
  },
  {
    label: "&Plugins",
    submenu: [
      ...pluginMenuItems(input),
      { type: "separator" },
      ...panelMenuItems(input),
      { type: "separator" },
      {
        label: "Manage in settings…",
        click: (): void => {
          input.openSettings();
        },
      },
    ],
  },
  { role: "editMenu" },
  {
    label: "&View",
    submenu: [
      { role: "reload" },
      { role: "forceReload" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
      { role: "toggleDevTools" },
    ],
  },
  { role: "windowMenu" },
];
