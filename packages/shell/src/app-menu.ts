/**
 * The application menu shared by both Lounge apps.
 *
 * Lounge never touches YouTube's own page UI (the three-dot menu and sidebar
 * are the page's DOM), so user-facing controls live here: a standard Electron
 * application menu. The bar is shown by default; a window whose `menu.autoHide`
 * setting is on sets `autoHideMenuBar`, so the bar stays out of the way until
 * Alt is pressed.
 *
 * The template is built from plain data (testable without Electron); the
 * installer wraps it with `Menu.buildFromTemplate`. Plugin commands live in the
 * settings dialog, and the page's right-click menu is built separately by
 * `@lounge/shell/context-menu`, so this menu only changes when the update
 * picture or the UI language changes (see `refreshAppMenu` in each app's
 * `index.ts`). Both apps pass their own identity, localized back label and
 * translator, so the shared template stays free of the i18n package.
 */
import type { MenuItemConstructorOptions } from "electron";

/** i18n keys the shared application menu renders. */
export type AppMenuMessageKey =
  | "menu.about"
  | "menu.file"
  | "menu.installUpdate"
  | "menu.settings"
  | "menu.view";

export interface AppMenuInput {
  /** App name shown as the first menu and in the About label. */
  readonly appName: string;
  /** Loads the app's home page in its window. */
  readonly backToApp: () => void;
  /** Stable id for the back-to-home entry; app-specific so tests can target it. */
  readonly backToAppId: string;
  /** Localized label for the back-to-home entry. */
  readonly backToAppLabel: string;
  /**
   * Whether the View menu carries the development entries (`forceReload`,
   * `toggleDevTools`). Required rather than defaulted: these entries open a
   * debugger on the signed-in session and bypass the app's own navigation
   * handling, so a caller has to say out loud that this is a development
   * build.
   */
  readonly debugEntries: boolean;
  /** Opens the in-page settings dialog. */
  readonly openSettings: () => void;
  /** Whether to use the macOS application-menu roles and File/Close menu. */
  readonly isMac?: boolean | undefined;
  /** Opens the About dialog; the template stays free of Electron dialogs. */
  readonly showAbout: () => void;
  /** App-supplied translator (`t` from `@lounge/i18n` in each app). */
  readonly translate: (
    key: AppMenuMessageKey,
    params?: Record<string, string>
  ) => string;
  /**
   * Version of the update the user can download, install and restart into.
   * `undefined` in the common case: the entry exists exactly when this has a
   * value, so a click can never act on nothing.
   */
  readonly updateVersion: string | undefined;
  /** Downloads, installs and restarts into that update. */
  readonly installUpdate: () => void;
}

/**
 * The View menu.
 *
 * `reload` always stays: it is an ordinary browser affordance. `forceReload`
 * and `toggleDevTools` are development-only, so they and the separators that
 * frame them are present exactly when {@link AppMenuInput.debugEntries} says
 * so — a packaged menu has no gap where they used to be.
 */
const viewMenu = (input: AppMenuInput): MenuItemConstructorOptions[] => [
  {
    id: input.backToAppId,
    label: input.backToAppLabel,
    click: (): void => {
      input.backToApp();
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

/** The "install update" entry, present only while a checked update is available. */
const updateMenuItems = (input: AppMenuInput): MenuItemConstructorOptions[] => {
  const version = input.updateVersion;
  return version === undefined
    ? []
    : [
        {
          id: "install-update",
          label: input.translate("menu.installUpdate", { version }),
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
    label: input.appName,
    submenu: [
      {
        label: input.translate("menu.settings"),
        accelerator: "CmdOrCtrl+,",
        click: (): void => {
          input.openSettings();
        },
      },
      ...updateMenuItems(input),
      { type: "separator" },
      {
        id: "about",
        label: input.translate("menu.about", { name: input.appName }),
        click: (): void => {
          input.showAbout();
        },
      },
      ...(input.isMac === true
        ? [
            { type: "separator" as const },
            { role: "services" as const },
            { type: "separator" as const },
            { role: "hide" as const },
            { role: "hideOthers" as const },
            { role: "unhide" as const },
          ]
        : []),
      { type: "separator" },
      { role: "quit" },
    ],
  },
  ...(input.isMac === true
    ? [
        {
          label: input.translate("menu.file"),
          submenu: [{ role: "close" as const }],
        },
      ]
    : []),
  { role: "editMenu" },
  {
    label: input.translate("menu.view"),
    submenu: viewMenu(input),
  },
  { role: "windowMenu" },
];
