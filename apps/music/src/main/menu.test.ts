import type { SettingsCommand } from "@lounge/ipc";
import type { PluginDefinition } from "@lounge/plugin-kit";
import sleepTimer from "@lounge/plugin-sleep-timer";
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { buildAppMenuTemplate } from "./menu";

interface MenuLike {
  label?: string;
  checked?: boolean;
  click?: () => void;
}

const definition = (id: string, name: string): PluginDefinition => ({
  id,
  name,
});

/** A definition that owns a panel, i.e. one the menu can open. */
const panelDefinition = (
  id: string,
  name: string,
  openPanel: () => void = () => null
): PluginDefinition => ({
  id,
  name,
  openPanel,
});

const rejectingDispatch = (): Promise<void> =>
  Promise.reject(new Error("boom"));

const input = (
  enabled: readonly string[],
  dispatch: (command: SettingsCommand) => Promise<void> = () =>
    Promise.resolve()
) => ({
  about: {
    name: "Lounge Music",
    repository: "https://github.com/erikenz/lounge",
    version: "0.5.0",
  },
  // Development default: the View menu's debug entries are on unless a test
  // says otherwise, so every other expectation below reads as in dev.
  debugEntries: true,
  definitions: [definition("a", "Alpha"), definition("b", "Beta")],
  dispatch,
  enabledIds: () => enabled,
  installUpdate: vi.fn(),
  openPanel: vi.fn(),
  openSettings: vi.fn(),
  backToMusic: vi.fn(),
  showAbout: vi.fn(),
  updateVersion: undefined,
});

type PanelInput = ReturnType<typeof input>;

const panelInput = (
  openPanel: PanelInput["openPanel"] = vi.fn()
): PanelInput => ({
  ...input([]),
  definitions: [
    definition("a", "Alpha"),
    panelDefinition("p", "Precise"),
    panelDefinition("q", "Lyrics"),
  ],
  openPanel,
});

const submenuOf = (template: MenuItemConstructorOptions[]): MenuLike[] => {
  const [, plugins] = template;
  return (plugins as { submenu: MenuItemConstructorOptions[] })
    .submenu as MenuLike[];
};

const pluginItems = (
  enabled: readonly string[],
  dispatch?: (command: SettingsCommand) => Promise<void>
): MenuLike[] => {
  const submenu = submenuOf(buildAppMenuTemplate(input(enabled, dispatch)));
  return submenu.filter((item) => item.checked !== undefined);
};

/** The "Open … panel" entries, in menu order. */
const panelItems = (openPanel?: PanelInput["openPanel"]): MenuLike[] => {
  const submenu = submenuOf(buildAppMenuTemplate(panelInput(openPanel)));
  return submenu.filter((item) => item.label?.startsWith("Open ") === true);
};

const itemWithLabel = (
  items: readonly MenuLike[],
  label: string
): MenuLike | undefined => items.find((item) => item.label === label);

/** The View submenu, as plain data, for a packaged (`false`) or dev menu. */
const viewSubmenu = (
  debugEntries: boolean,
  overrides: Partial<MenuInput> = {}
): MenuItemConstructorOptions[] => {
  const view = buildAppMenuTemplate({
    ...input([]),
    debugEntries,
    ...overrides,
  }).find((item) => item.label === "&View");
  return (view as { submenu: MenuItemConstructorOptions[] }).submenu;
};

type MenuInput = Parameters<typeof buildAppMenuTemplate>[0];

/** The Lounge submenu (settings, update, About, quit), with overrides applied. */
const loungeItems = (overrides: Partial<MenuInput> = {}): MenuLike[] => {
  const [lounge] = buildAppMenuTemplate({ ...input([]), ...overrides });
  return (lounge as { submenu: MenuLike[] }).submenu;
};

/** The roles a View submenu carries, separators omitted. */
const viewRoles = (debugEntries: boolean): (string | undefined)[] =>
  viewSubmenu(debugEntries).map((item) => item.role);

describe("buildAppMenuTemplate", () => {
  it("has the Lounge, Plugins, Edit, View and Window menus", () => {
    const labels = buildAppMenuTemplate(input([])).map(
      (item) => item.label ?? "(role)"
    );
    expect(labels).toEqual([
      "&Lounge",
      "&Plugins",
      "(role)",
      "&View",
      "(role)",
    ]);
  });

  it("reflects current enablement on the plugin checkboxes", () => {
    expect(pluginItems(["a"])).toMatchObject([
      { checked: true, label: "Alpha" },
      { checked: false, label: "Beta" },
    ]);
  });

  it("dispatches disable for an enabled plugin on click", async () => {
    const dispatch = vi.fn<(command: SettingsCommand) => Promise<void>>();
    const alpha = itemWithLabel(pluginItems(["a"], dispatch), "Alpha");
    alpha?.click?.();
    await Promise.resolve();
    expect(dispatch).toHaveBeenCalledWith({
      action: "disable",
      pluginId: "a",
    });
  });

  it("dispatches enable for a disabled plugin on click", async () => {
    const dispatch = vi.fn<(command: SettingsCommand) => Promise<void>>();
    const beta = itemWithLabel(pluginItems([], dispatch), "Beta");
    beta?.click?.();
    await Promise.resolve();
    expect(dispatch).toHaveBeenCalledWith({
      action: "enable",
      pluginId: "b",
    });
  });

  it("keeps going when the dispatch rejects", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
    const alpha = itemWithLabel(pluginItems(["a"], rejectingDispatch), "Alpha");
    expect(() => {
      alpha?.click?.();
    }).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("lists an Open-panel entry only for plugins that own a panel", () => {
    expect(panelItems().map((item) => item.label)).toEqual([
      "Open Precise panel",
      "Open Lyrics panel",
    ]);
  });

  it("asks the runtime to open the panel that was clicked", () => {
    const openPanel = vi.fn();
    const entry = itemWithLabel(panelItems(openPanel), "Open Precise panel");

    entry?.click?.();

    expect(openPanel).toHaveBeenCalledWith("p");
  });

  // Regression for issue #71: sleep-timer's overlay is now gated behind
  // autoOpenPanel, but the menu entry must survive — it keys on openPanel.
  it("derives the real sleep-timer panel entry from its opener", () => {
    const submenu = submenuOf(
      buildAppMenuTemplate({ ...panelInput(), definitions: [sleepTimer] })
    );
    const items = submenu.filter(
      (item) => item.label?.startsWith("Open ") === true
    );

    expect(items.map((item) => item.label)).toEqual(["Open Sleep timer panel"]);
    expect(itemWithLabel(items, "Open Sleep timer panel")?.click).toBeDefined();
  });

  it("keeps DevTools and force-reload out of a packaged menu", () => {
    expect(viewRoles(false)).toEqual([
      undefined,
      "reload",
      undefined,
      "resetZoom",
      "zoomIn",
      "zoomOut",
      undefined,
      "togglefullscreen",
    ]);
  });

  it("offers a way back to the music page", () => {
    const backToMusic = vi.fn();
    const entry = itemWithLabel(
      viewSubmenu(false, { backToMusic }) as MenuLike[],
      "Back to YouTube Music"
    );

    entry?.click?.();

    expect(backToMusic).toHaveBeenCalledOnce();
  });

  it("leaves no separator gap where the debug entries were", () => {
    const submenu = viewSubmenu(false);
    expect(submenu.at(0)?.type).not.toBe("separator");
    expect(submenu.at(-1)?.type).not.toBe("separator");
    expect(submenu.filter((item) => item.type === "separator")).toHaveLength(2);
  });

  it("includes DevTools and force-reload when the debug entries are on", () => {
    expect(viewRoles(true)).toEqual([
      undefined,
      "reload",
      "forceReload",
      undefined,
      "resetZoom",
      "zoomIn",
      "zoomOut",
      undefined,
      "togglefullscreen",
      undefined,
      "toggleDevTools",
    ]);
  });
});

describe("the Lounge menu", () => {
  it("carries an About entry that opens the About dialog", () => {
    const showAbout = vi.fn();
    const entry = itemWithLabel(
      loungeItems({ showAbout }),
      "About Lounge Music"
    );

    entry?.click?.();

    expect(showAbout).toHaveBeenCalledOnce();
  });

  it("offers no restart while no update is downloaded", () => {
    expect(
      loungeItems().some((item) => item.label?.startsWith("Restart") === true)
    ).toBe(false);
  });

  it("offers the restart, naming the version, once one is downloaded", () => {
    const installUpdate = vi.fn();
    const entry = itemWithLabel(
      loungeItems({ installUpdate, updateVersion: "0.6.0" }),
      "Restart to update to 0.6.0"
    );

    entry?.click?.();

    expect(installUpdate).toHaveBeenCalledOnce();
  });
});
