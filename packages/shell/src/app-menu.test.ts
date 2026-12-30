import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { buildAppMenuTemplate } from "./app-menu";
import type { AppMenuInput, AppMenuMessageKey } from "./app-menu";

interface MenuLike {
  id?: string;
  label?: string;
  click?: () => void;
  role?: string;
  type?: string;
}

const english: Readonly<Record<AppMenuMessageKey, string>> = {
  "menu.about": "About {name}",
  "menu.file": "File",
  "menu.installUpdate": "Download and install update {version}",
  "menu.settings": "Settings…",
  "menu.view": "View",
};

const spanish: Readonly<Record<AppMenuMessageKey, string>> = {
  "menu.about": "Acerca de {name}",
  "menu.file": "Archivo",
  "menu.installUpdate": "Descargar e instalar la actualización {version}",
  "menu.settings": "Configuración…",
  "menu.view": "Ver",
};

const translator =
  (catalog: Readonly<Record<AppMenuMessageKey, string>>) =>
  (key: AppMenuMessageKey, params?: Record<string, string>): string => {
    let message = catalog[key];
    for (const [name, value] of Object.entries(params ?? {})) {
      message = message.replace(`{${name}}`, value);
    }
    return message;
  };

const input = (overrides: Partial<AppMenuInput> = {}): AppMenuInput => ({
  appName: "Lounge Music",
  backToApp: vi.fn<(...args: unknown[]) => unknown>(),
  backToAppId: "back-to-music",
  backToAppLabel: "Back to YouTube Music",
  // Development default: the View menu's debug entries are on unless a test
  // says otherwise, so every other expectation below reads as in dev.
  debugEntries: true,
  installUpdate: vi.fn<(...args: unknown[]) => unknown>(),
  openSettings: vi.fn<(...args: unknown[]) => unknown>(),
  showAbout: vi.fn<(...args: unknown[]) => unknown>(),
  translate: translator(english),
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
  }).find((item) => item.label === "View");
  return (view as { submenu: MenuItemConstructorOptions[] }).submenu;
};

/** The app submenu (settings, update, About, quit), with overrides applied. */
const appItems = (overrides: Partial<AppMenuInput> = {}): MenuLike[] => {
  const [app] = buildAppMenuTemplate({ ...input(), ...overrides });
  return (app as { submenu: MenuLike[] }).submenu;
};

/** The roles a View submenu carries, separators omitted. */
const viewRoles = (debugEntries: boolean): (string | undefined)[] =>
  viewSubmenu(debugEntries).map((item) => item.role);

describe(buildAppMenuTemplate, () => {
  it("has only the app, Edit, View and Window menus", () => {
    const labels = buildAppMenuTemplate(input()).map(
      (item) => item.label ?? "(role)"
    );

    expect(labels).toStrictEqual(["Lounge Music", "(role)", "View", "(role)"]);
    expect(labels.some((label) => label.toLowerCase().includes("plugin"))).toBe(
      false
    );
  });

  it("opens the in-page settings dialog from Settings…", () => {
    const openSettings = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(appItems({ openSettings }), "Settings…");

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

  it("offers the app-specific way back to its home page", () => {
    const backToApp = vi.fn<(...args: unknown[]) => unknown>();
    const view = viewSubmenu(false, {
      backToApp,
      backToAppId: "back-to-youtube",
      backToAppLabel: "Back to YouTube",
    }) as MenuLike[];

    expect(view[0]?.id).toBe("back-to-youtube");

    itemWithLabel(view, "Back to YouTube")?.click?.();

    expect(backToApp).toHaveBeenCalledOnce();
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

  it("carries an About entry named after the app", () => {
    const showAbout = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(appItems({ showAbout }), "About Lounge Music");

    entry?.click?.();

    expect(showAbout).toHaveBeenCalledOnce();
  });

  it("offers no install while no update is available", () => {
    expect(
      appItems().some((item) => item.label?.startsWith("Download") === true)
    ).toBe(false);
  });

  it("offers the install, naming the version, once one is available", () => {
    const installUpdate = vi.fn<(...args: unknown[]) => unknown>();
    const entry = itemWithLabel(
      appItems({ installUpdate, updateVersion: "0.6.0" }),
      "Download and install update 0.6.0"
    );

    entry?.click?.();

    expect(installUpdate).toHaveBeenCalledOnce();
  });

  it("uses the macOS app-menu roles and a File/Close menu on macOS", () => {
    const template = buildAppMenuTemplate(input({ isMac: true }));
    const labels = template.map((item) => item.label ?? "(role)");

    expect(labels).toStrictEqual([
      "Lounge Music",
      "File",
      "(role)",
      "View",
      "(role)",
    ]);

    const macAppItems = (template[0] as { submenu: MenuLike[] }).submenu;

    expect(macAppItems.map((item) => item.role).filter(Boolean)).toStrictEqual([
      "services",
      "hide",
      "hideOthers",
      "unhide",
      "quit",
    ]);

    const file = template[1] as { submenu: MenuLike[] };

    expect(file.submenu.map((item) => item.role)).toStrictEqual(["close"]);
  });

  it("renders every label through the supplied translator", () => {
    const spanishInput = input({
      appName: "Lounge Watch",
      backToAppLabel: "Volver a YouTube",
      translate: translator(spanish),
    });
    const labels = buildAppMenuTemplate(spanishInput).map(
      (item) => item.label ?? "(role)"
    );

    expect(labels).toStrictEqual(["Lounge Watch", "(role)", "Ver", "(role)"]);
    expect(
      itemWithLabel(appItems(spanishInput), "Configuración…")
    ).toBeDefined();
    expect(
      itemWithLabel(appItems(spanishInput), "Acerca de Lounge Watch")
    ).toBeDefined();
    expect(
      itemWithLabel(
        appItems({ ...spanishInput, updateVersion: "1.0.0" }),
        "Descargar e instalar la actualización 1.0.0"
      )
    ).toBeDefined();
  });
});
