import type { PluginDefinition } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import { buildContextMenuTemplate } from "./context-menu";
import type { ContextMenuInput } from "./context-menu";

interface MenuLike {
  enabled?: boolean;
  id?: string;
  label?: string;
  role?: string;
  type?: string;
  click?: () => void;
}

const definition = (id: string, name: string): PluginDefinition => ({
  id,
  name,
});

const panelDefinition = (id: string, name: string): PluginDefinition => ({
  id,
  name,
  openPanel: () => null,
});

const input = (
  overrides: Partial<ContextMenuInput> = {}
): ContextMenuInput => ({
  backToMusic: vi.fn<(...args: unknown[]) => unknown>(),
  definitions: [definition("plain", "Plain")],
  editFlags: {
    canCopy: true,
    canCut: true,
    canPaste: true,
    canSelectAll: true,
  },
  enabledIds: () => [],
  isEditable: false,
  openPanel: vi.fn<(...args: unknown[]) => unknown>(),
  openSettings: vi.fn<(...args: unknown[]) => unknown>(),
  ...overrides,
});

const template = (overrides: Partial<ContextMenuInput> = {}): MenuLike[] =>
  buildContextMenuTemplate(input(overrides)) as MenuLike[];

const labelsAndRoles = (items: readonly MenuLike[]): string[] =>
  items.map((item) => item.label ?? item.role ?? `(${item.type ?? "item"})`);

const itemWithLabel = (
  items: readonly MenuLike[],
  label: string
): MenuLike | undefined => items.find((item) => item.label === label);

describe(buildContextMenuTemplate, () => {
  it("offers back, reload, zoom and Settings with no edit or panel entries", () => {
    expect(labelsAndRoles(template())).toStrictEqual([
      "Back to YouTube Music",
      "reload",
      "(separator)",
      "resetZoom",
      "zoomIn",
      "zoomOut",
      "(separator)",
      "Settings…",
    ]);
    // No trailing separator when no panel entries follow.
    expect(template().at(-1)?.type).not.toBe("separator");
  });

  it("runs the back and settings callbacks on click", () => {
    const backToMusic = vi.fn<(...args: unknown[]) => unknown>();
    const openSettings = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({ backToMusic, openSettings });

    itemWithLabel(items, "Back to YouTube Music")?.click?.();
    itemWithLabel(items, "Settings…")?.click?.();

    expect(backToMusic).toHaveBeenCalledOnce();
    expect(openSettings).toHaveBeenCalledOnce();
  });

  it("adds the standard edit roles only for an editable field", () => {
    const items = template({ isEditable: true });

    expect(labelsAndRoles(items.slice(0, 5))).toStrictEqual([
      "cut",
      "copy",
      "paste",
      "selectAll",
      "(separator)",
    ]);
    expect(
      items.filter((item) =>
        ["cut", "copy", "paste", "selectAll"].includes(item.role ?? "")
      )
    ).toHaveLength(4);
    expect(
      template().some((item) =>
        ["cut", "copy", "paste", "selectAll"].includes(item.role ?? "")
      )
    ).toBe(false);
  });

  it("honors the renderer edit flags on the edit roles", () => {
    const items = template({
      editFlags: {
        canCopy: true,
        canCut: false,
        canPaste: false,
        canSelectAll: true,
      },
      isEditable: true,
    });

    expect(
      items
        .filter((item) => item.role !== undefined)
        .map((item) => [item.role, item.enabled])
    ).toStrictEqual([
      ["cut", false],
      ["copy", true],
      ["paste", false],
      ["selectAll", true],
      ["reload", undefined],
      ["resetZoom", undefined],
      ["zoomIn", undefined],
      ["zoomOut", undefined],
    ]);
  });

  it("lists Open-panel entries only for running panel owners, in definition order", () => {
    const items = template({
      definitions: [
        definition("plain", "Plain"),
        panelDefinition("lyrics", "Lyrics"),
        panelDefinition("off", "Off panel"),
        panelDefinition("sleep", "Sleep timer"),
      ],
      enabledIds: () => ["plain", "sleep", "lyrics"],
    });

    expect(
      items.filter((item) => item.label?.startsWith("Open ") === true)
    ).toMatchObject([
      { label: "Open Lyrics panel" },
      { label: "Open Sleep timer panel" },
    ]);
    // The panel group is framed by a separator once it exists.
    expect(items.at(-3)?.type).toBe("separator");
  });

  it("opens the panel whose entry was clicked", () => {
    const openPanel = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({
      definitions: [panelDefinition("p", "Precise")],
      enabledIds: () => ["p"],
      openPanel,
    });

    itemWithLabel(items, "Open Precise panel")?.click?.();

    expect(openPanel).toHaveBeenCalledWith("p");
  });

  it("leaves out plugin enable/disable toggles entirely", () => {
    const items = template({
      definitions: [
        definition("plain", "Plain"),
        panelDefinition("p", "Panel"),
      ],
      enabledIds: () => ["plain", "p"],
    });

    expect(
      items.some(
        (item) => (item as { checked?: boolean }).checked !== undefined
      )
    ).toBe(false);
    expect(
      items.some((item) => (item as { type?: string }).type === "checkbox")
    ).toBe(false);
    expect(
      items.some((item) => item.label === "Plain" || item.label === "Panel")
    ).toBe(false);
  });
});
