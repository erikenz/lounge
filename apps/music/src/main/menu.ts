/**
 * The application menu.
 *
 * Lounge never touches YouTube's own page UI (the three-dot menu and sidebar
 * are the page's DOM), so user-facing controls live here: a standard Electron
 * application menu. The bar is shown by default; a window whose `menu.autoHide`
 * setting is on sets `autoHideMenuBar`, so the bar stays out of the way until
 * Alt is pressed.
 *
 * The template is built from plain data (testable without Electron); the
 * installer wraps it with `Menu.buildFromTemplate`. Plugin checkboxes are
 * rebuilt whenever enablement changes (see `refreshAppMenu` in index.ts).
 */

import type { SettingsCommand } from "@lounge/ipc";
import type { PluginDefinition } from "@lounge/plugin-kit";
import type { MenuItemConstructorOptions } from "electron";

import type { AboutInfo } from "./about";

export interface AppMenuInput {
  /** Name, version and repository the About entry shows. */
  readonly about: AboutInfo;
  /** Registered plugin definitions, in registration (display) order. */
  readonly definitions: readonly PluginDefinition[];
  /** Ids of the plugins that are running right now. */
  readonly enabledIds: () => readonly string[];
  /** Runs an enable/disable settings command; rejections are logged, not surfaced. */
  readonly dispatch: (command: SettingsCommand) => Promise<void>;
  /** Opens the in-page settings dialog. */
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
  /**
   * Loads the music page in the music window.
   *
   * The window has no address bar and no back button, and the sign-in flow it
   * may now follow (`./navigation-policy`) can be abandoned: a user who closes
   * Google's page without finishing is left on a document that only offers a
   * Google login form. This is the way back, so there is one.
   */
  readonly backToMusic: () => void;
  /**
   * Whether the View menu carries the development entries (`forceReload`,
   * `toggleDevTools`).
   *
   * Required rather than defaulted: these entries open a debugger on the
   * signed-in session and bypass the app's own navigation handling, so a caller
   * has to say out loud that this is a development build. `index.ts` passes
   * `!app.isPackaged` (or an explicit debug env); a packaged build ships the
   * clean menu.
   */
  readonly debugEntries: boolean;
  /** Opens the About dialog; the template stays free of Electron dialogs. */
  readonly showAbout: () => void;
  /**
   * Version of a downloaded update waiting for a restart, if there is one.
   *
   * `undefined` in the common case. The entry that installs the update exists
   * exactly when this has a value, so a click can never install nothing.
   */
  readonly updateVersion: string | undefined;
  /** Installs the downloaded update and relaunches the app. */
  readonly installUpdate: () => void;
}

/**
 * The View menu.
 *
 * `reload` always stays: it is an ordinary browser affordance. `forceReload`
 * and `toggleDevTools` are development-only, so they and the separators that
 * frame them are present exactly when {@link AppMenuInput.debugEntries} says so
 * — a packaged menu has no gap where they used to be.
 */
const viewMenu = (input: AppMenuInput): MenuItemConstructorOptions[] => [
  {
    id: "back-to-music",
    label: "Back to YouTube Music",
    click: (): void => {
      input.backToMusic();
    },
  },
  { role: "reload" },
  ...(input.debugEntries ? [{ role: "forceReload" as const }] : []),
  { type: "separator" },
  { role: "resetZoom" },
  { role: "zoomIn" },
  { role: "zoomOut" },
  { type: "separator" },
  { role: "togglefullscreen" },
  ...(input.debugEntries
    ? [{ type: "separator" as const }, { role: "toggleDevTools" as const }]
    : []),
];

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

/**
 * The "restart to update" entry, present only while an update is downloaded.
 *
 * The update also installs on quit (see `updater.ts`), so this is for a user who
 * wants the new version without waiting to close the app — the only place the
 * app is allowed to restart itself is a click that says so.
 */
const updateMenuItems = (input: AppMenuInput): MenuItemConstructorOptions[] => {
  const version = input.updateVersion;
  return version === undefined
    ? []
    : [
        {
          id: "install-update",
          label: `Restart to update to ${version}`,
          click: (): void => {
            input.installUpdate();
          },
        },
      ];
};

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
      ...updateMenuItems(input),
      { type: "separator" },
      {
        id: "about",
        label: `About ${input.about.name}`,
        click: (): void => {
          input.showAbout();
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
    submenu: viewMenu(input),
  },
  { role: "windowMenu" },
];
