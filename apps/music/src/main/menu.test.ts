import type { SettingsCommand } from "@lounge/ipc";
import type { PluginDefinition } from "@lounge/plugin-kit";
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

const rejectingDispatch = (): Promise<void> =>
  Promise.reject(new Error("boom"));

const input = (
  enabled: readonly string[],
  dispatch: (command: SettingsCommand) => Promise<void> = () =>
    Promise.resolve()
) => ({
  definitions: [definition("a", "Alpha"), definition("b", "Beta")],
  dispatch,
  enabledIds: () => enabled,
  openSettings: vi.fn(),
});

const pluginItems = (
  enabled: readonly string[],
  dispatch?: (command: SettingsCommand) => Promise<void>
): MenuLike[] => {
  const [, plugins] = buildAppMenuTemplate(input(enabled, dispatch));
  const submenu = (plugins as { submenu: MenuItemConstructorOptions[] })
    .submenu as MenuLike[];
  return submenu.filter((item) => item.checked !== undefined);
};

const itemWithLabel = (
  items: readonly MenuLike[],
  label: string
): MenuLike | undefined => items.find((item) => item.label === label);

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
});
