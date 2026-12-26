/**
 * The music page's right-click context menu.
 *
 * The application menu lives in the window chrome (`./menu`), while this menu
 * belongs to the page itself: right-clicking the player opens the handful of
 * actions a browser shell owes a page — back to the music page, reload, zoom,
 * the settings dialog, and shortcuts to the panels of plugins that are running
 * right now. Plugin enable/disable toggles deliberately live only in the
 * settings dialog.
 *
 * Built from plain data at popup time, like the application menu, so the
 * template is unit-testable without Electron. Panel entries are resolved from
 * the live runtime enabled set on every popup, so a plugin enabled or disabled
 * after startup shows up or disappears without any cached menu state.
 */
import { t } from "@lounge/i18n";
import type { PluginDefinition } from "@lounge/plugin-kit";
import type { MenuItemConstructorOptions } from "electron";

/** The renderer edit flags the editable-field entries honor. */
export interface ContextMenuEditFlags {
  readonly canCopy: boolean;
  readonly canCut: boolean;
  readonly canPaste: boolean;
  readonly canSelectAll: boolean;
}

export interface ContextMenuInput {
  /**
   * Whether the click landed in an editable field. Only then are cut, copy,
   * paste and select-all offered; the renderer supplies what each may do via
   * {@link editFlags}.
   */
  readonly isEditable: boolean;
  readonly editFlags: ContextMenuEditFlags;
  /** Registered plugin definitions, in registration (display) order. */
  readonly definitions: readonly PluginDefinition[];
  /** Ids of the plugins that are running right now. */
  readonly enabledIds: () => readonly string[];
  /** Opens one running plugin's panel on demand. */
  readonly openPanel: (pluginId: string) => void;
  /** Opens the in-page settings dialog. */
  readonly openSettings: () => void;
  /** Steers the music window back to YouTube Music. */
  readonly backToWatch: () => void;
}

/**
 * The edit entries, present only for an editable field.
 *
 * Each role is enabled from the renderer's own edit flags, so an empty input
 * greys out cut/copy and a read-only field cannot advertise an edit it would
 * refuse. The separator that follows belongs to this group so there is never a
 * leading divider on a non-editable click.
 */
const editMenuItems = (input: ContextMenuInput): MenuItemConstructorOptions[] =>
  input.isEditable
    ? [
        { enabled: input.editFlags.canCut, role: "cut" },
        { enabled: input.editFlags.canCopy, role: "copy" },
        { enabled: input.editFlags.canPaste, role: "paste" },
        { enabled: input.editFlags.canSelectAll, role: "selectAll" },
        { type: "separator" },
      ]
    : [];

/**
 * "Open … panel" entries for the plugins that are running and own a panel.
 *
 * Both conditions matter: a plugin with no opener cannot be opened at all, and
 * a disabled plugin has no live context to open a panel with. The owner test is
 * `openPanel`, matching the settings dialog's `hasPanel` flag.
 */
const panelMenuItems = (
  input: ContextMenuInput
): MenuItemConstructorOptions[] => {
  const enabled = input.enabledIds();
  return input.definitions
    .filter(
      (definition) =>
        definition.openPanel !== undefined && enabled.includes(definition.id)
    )
    .map((definition) => ({
      id: `context-panel-${definition.id}`,
      label: t("context.openPanel", { name: definition.name }),
      click: (): void => {
        input.openPanel(definition.id);
      },
    }));
};

/** The plain-data template; `Menu.buildFromTemplate` turns this into the menu. */
export const buildContextMenuTemplate = (
  input: ContextMenuInput
): MenuItemConstructorOptions[] => {
  const panelItems = panelMenuItems(input);
  return [
    ...editMenuItems(input),
    {
      id: "context-back-to-youtube",
      label: t("context.backToYouTube"),
      click: (): void => {
        input.backToWatch();
      },
    },
    { role: "reload" },
    { type: "separator" },
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    {
      id: "context-settings",
      label: t("context.settings"),
      click: (): void => {
        input.openSettings();
      },
    },
    ...(panelItems.length === 0
      ? []
      : [{ type: "separator" as const }, ...panelItems]),
  ];
};
