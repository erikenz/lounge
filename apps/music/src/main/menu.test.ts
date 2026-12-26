import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { buildAppMenuTemplate } from "./menu";
import type { AppMenuInput } from "./menu";

interface MenuLike {
  label?: string;
  click?: () => void;
}

const input = (overrides: Partial<AppMenuInput> = {}): AppMenuInput => ({
  about: {
    name: "Lounge Music",
    repository: "https://github.com/erikenz/lounge",
    version: "0.5.0",
  },
  // Development default: the View menu's debug entries are on unless a test
  // says otherwise, so every other expectation below reads as in dev.
  debugEntries: true,
  installUpdate: vi.fn<(...args: unknown[]) => unknown>(),
  openSettings: vi.fn<(...args: unknown[]) => unknown>(),
  backToMusic: vi.fn<(...args: unknown[]) => unknown>(),
  showAbout: vi.fn<(...args: unknown[]) => unknown>(),
  updateVersion: undefined,
  ...overrides,
});

const itemWithLabel = (
  items: readonly MenuLike[],
  label: string
): MenuLike | undefined => items.find((item) => item.label === label);

/** The View submenu, as plain data, for a packaged (`false`) or dev menu. */
const viewSubmenu = (
  debugEntries: boolean,
  overrides: Partial<AppMenuInput> = {}
): MenuItemConstructorOptions[] => {
  const view = buildAppMenuTemplate({
    ...input(),
    debugEntries,
    ...overrides,
  }).find((item) => item.label === "&View");
  return (view as { submenu: MenuItemConstructorOptions[] }).submenu;
};

/** The Lounge submenu (settings, update, About, quit), with overrides applied. */
const loungeItems = (overrides: Partial<AppMenuInput> = {}): MenuLike[] => {
  const [lounge] = buildAppMenuTemplate({ ...input(), ...overrides });
  return (lounge as { submenu: MenuLike[] }).submenu;
};

/** The roles a View submenu carries, separators omitted. */
const viewRoles = (debugEntries: boolean): (string | undefined)[] =>
  viewSubmenu(debugEntries).map((item) => item.role);

describe(buildAppMenuTemplate, () => {
  it("has only the Lounge, Edit, View and Window menus", () => {
    const labels = buildAppMenuTemplate(input()).map(
      (item) => item.label ?? "(role)"
    );

    expect(labels).toStrictEqual(["&Lounge", "(role)", "&View", "(role)"]);
    expect(labels.some((label) => label.toLowerCase().includes("plugin"))).toBe(
      false
    );
  });

  it("opens the in-page settings dialog from Settings…", () => {
    const openSettings = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(loungeItems({ openSettings }), "&Settings…");

    entry?.click?.();

    expect(openSettings).toHaveBeenCalledOnce();
  });

  it("keeps DevTools and force-reload out of a packaged menu", () => {
    expect(viewRoles(false)).toStrictEqual([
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
    const backToMusic = vi.fn<(...args: unknown[]) => unknown>();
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
    expect(viewRoles(true)).toStrictEqual([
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
    const showAbout = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(
      loungeItems({ showAbout }),
      "About Lounge Music"
    );

    entry?.click?.();

    expect(showAbout).toHaveBeenCalledOnce();
  });

  it("offers no install while no update is available", () => {
    expect(
      loungeItems().some((item) => item.label?.startsWith("Download") === true)
    ).toBe(false);
  });

  it("offers the install, naming the version, once one is available", () => {
    const installUpdate = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(
      loungeItems({ installUpdate, updateVersion: "0.6.0" }),
      "Download and install update 0.6.0"
    );

    entry?.click?.();

    expect(installUpdate).toHaveBeenCalledOnce();
  });
});
