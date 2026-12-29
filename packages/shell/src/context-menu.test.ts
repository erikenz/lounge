import { describe, expect, it, vi } from "vitest";

import {
  buildContextMenuTemplate,
  isSafeExternalUrl,
  togglePictureInPicture,
} from "./context-menu";
import type {
  ContextMenuInput,
  ContextMenuMessageKey,
  ContextMenuParams,
} from "./context-menu";

interface MenuLike {
  enabled?: boolean;
  id?: string;
  label?: string;
  role?: string;
  type?: string;
  click?: () => void;
}

const english: Readonly<Record<ContextMenuMessageKey, string>> = {
  "context.copy": "Copy",
  "context.copyAudioAddress": "Copy audio address",
  "context.copyImage": "Copy image",
  "context.copyImageAddress": "Copy image address",
  "context.copyLinkAddress": "Copy link address",
  "context.copyVideoAddress": "Copy video address",
  "context.cut": "Cut",
  "context.openLinkInBrowser": "Open link in browser",
  "context.paste": "Paste",
  "context.pictureInPicture": "Picture in picture",
  "context.redo": "Redo",
  "context.reload": "Reload",
  "context.resetZoom": "Reset Zoom",
  "context.saveAudioAs": "Save audio as…",
  "context.saveImageAs": "Save image as…",
  "context.saveVideoAs": "Save video as…",
  "context.selectAll": "Select All",
  "context.settings": "Settings…",
  "context.undo": "Undo",
  "context.zoomIn": "Zoom In",
  "context.zoomOut": "Zoom Out",
};

const spanish: Readonly<Record<ContextMenuMessageKey, string>> = {
  "context.copy": "Copiar",
  "context.copyAudioAddress": "Copiar dirección del audio",
  "context.copyImage": "Copiar imagen",
  "context.copyImageAddress": "Copiar dirección de la imagen",
  "context.copyLinkAddress": "Copiar dirección del enlace",
  "context.copyVideoAddress": "Copiar dirección del vídeo",
  "context.cut": "Cortar",
  "context.openLinkInBrowser": "Abrir enlace en el navegador",
  "context.paste": "Pegar",
  "context.pictureInPicture": "Imagen en imagen",
  "context.redo": "Rehacer",
  "context.reload": "Recargar",
  "context.resetZoom": "Restablecer zoom",
  "context.saveAudioAs": "Guardar audio como…",
  "context.saveImageAs": "Guardar imagen como…",
  "context.saveVideoAs": "Guardar vídeo como…",
  "context.selectAll": "Seleccionar todo",
  "context.settings": "Configuración…",
  "context.undo": "Deshacer",
  "context.zoomIn": "Acercar",
  "context.zoomOut": "Alejar",
};

const translator =
  (catalog: Readonly<Record<ContextMenuMessageKey, string>>) =>
  (key: ContextMenuMessageKey): string =>
    catalog[key];

const params = (
  overrides: Partial<ContextMenuParams> = {}
): ContextMenuParams => ({
  editFlags: {
    canCopy: true,
    canCut: true,
    canPaste: true,
    canRedo: true,
    canSelectAll: true,
    canUndo: true,
  },
  hasImageContents: false,
  isEditable: false,
  linkURL: "",
  mediaFlags: { canSave: true, canShowPictureInPicture: true },
  mediaType: "none",
  selectionText: "",
  srcURL: "",
  x: 10,
  y: 20,
  ...overrides,
});

const input = (
  overrides: Partial<ContextMenuInput> = {}
): ContextMenuInput => ({
  backToApp: vi.fn<(...args: unknown[]) => unknown>(),
  backToAppEnabled: true,
  backToAppId: "context-back-to-music",
  backToAppLabel: "Back to YouTube Music",
  copyImageAt: vi.fn<(...args: unknown[]) => unknown>(),
  copyText: vi.fn<(...args: unknown[]) => unknown>(),
  openExternal: vi.fn<(...args: unknown[]) => unknown>(),
  openSettings: vi.fn<(...args: unknown[]) => unknown>(),
  params: params(),
  saveUrl: vi.fn<(...args: unknown[]) => unknown>(),
  togglePictureInPicture: vi.fn<(...args: unknown[]) => unknown>(),
  translate: translator(english),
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
  it("offers back, reload, zoom and Settings with no contextual entries", () => {
    expect(labelsAndRoles(template())).toStrictEqual([
      "Back to YouTube Music",
      "Reload",
      "(separator)",
      "Reset Zoom",
      "Zoom In",
      "Zoom Out",
      "(separator)",
      "Settings…",
    ]);
    expect(template().at(-1)?.type).not.toBe("separator");
    expect(
      template().some(
        (item) => item.label?.toLowerCase().includes("panel") === true
      )
    ).toBe(false);
  });

  it("runs the back and settings callbacks on click", () => {
    const backToApp = vi.fn<(...args: unknown[]) => unknown>();
    const openSettings = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({ backToApp, openSettings });

    itemWithLabel(items, "Back to YouTube Music")?.click?.();

    itemWithLabel(items, "Settings…")?.click?.();

    expect(backToApp).toHaveBeenCalledOnce();
    expect(openSettings).toHaveBeenCalledOnce();
  });

  it("disables back-to-home while already on it", () => {
    const items = template({ backToAppEnabled: false });

    expect(items[0]?.enabled).toBe(false);
  });

  it("shows the standard edit roles for an editable field and honors edit flags", () => {
    const items = template({
      params: params({
        editFlags: {
          canCopy: true,
          canCut: false,
          canPaste: false,
          canRedo: false,
          canSelectAll: true,
          canUndo: true,
        },
        isEditable: true,
      }),
    });

    expect(labelsAndRoles(items.slice(0, 8))).toStrictEqual([
      "Undo",
      "Redo",
      "(separator)",
      "Cut",
      "Copy",
      "Paste",
      "Select All",
      "(separator)",
    ]);
    expect(
      items
        .filter((item) => item.role !== undefined)
        .map((item) => [item.role, item.enabled])
    ).toStrictEqual([
      ["undo", true],
      ["redo", false],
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

  it("adds copy for selected text outside editable fields", () => {
    const items = template({
      params: params({ selectionText: "selected words" }),
    });

    expect(labelsAndRoles(items.slice(0, 2))).toStrictEqual([
      "Copy",
      "(separator)",
    ]);
    expect(items[0]?.role).toBe("copy");
    expect(
      template({ params: params({ selectionText: "" }) }).some(
        (item) => item.role === "copy"
      )
    ).toBe(false);
  });

  it("adds open and copy for links", () => {
    const openExternal = vi.fn<(...args: unknown[]) => unknown>();
    const copyText = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({
      openExternal,
      params: params({ linkURL: "https://example.com/a" }),
      copyText,
    });

    itemWithLabel(items, "Open link in browser")?.click?.();

    itemWithLabel(items, "Copy link address")?.click?.();

    expect(openExternal).toHaveBeenCalledWith("https://example.com/a");
    expect(copyText).toHaveBeenCalledWith("https://example.com/a");
    expect(items[2]?.type).toBe("separator");
  });

  it("never opens non-http links externally but still copies them", () => {
    const openExternal = vi.fn<(...args: unknown[]) => unknown>();
    const copyText = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({
      openExternal,
      params: params({ linkURL: "data:text/html,link" }),
      copyText,
    });

    expect(itemWithLabel(items, "Open link in browser")).toBeUndefined();

    itemWithLabel(items, "Copy link address")?.click?.();

    expect(openExternal).not.toHaveBeenCalled();
    expect(copyText).toHaveBeenCalledWith("data:text/html,link");
  });

  it("adds image actions for an image", () => {
    const copyImageAt = vi.fn<(...args: unknown[]) => unknown>();
    const copyText = vi.fn<(...args: unknown[]) => unknown>();
    const saveUrl = vi.fn<(...args: unknown[]) => unknown>();
    const items = template({
      copyImageAt,
      copyText,
      params: params({
        hasImageContents: true,
        mediaType: "image",
        srcURL: "https://i.ytimg.com/a.jpg",
        x: 33,
        y: 44,
      }),
      saveUrl,
    });

    itemWithLabel(items, "Copy image")?.click?.();

    itemWithLabel(items, "Copy image address")?.click?.();

    itemWithLabel(items, "Save image as…")?.click?.();

    expect(copyImageAt).toHaveBeenCalledWith(33, 44);
    expect(copyText).toHaveBeenCalledWith("https://i.ytimg.com/a.jpg");
    expect(saveUrl).toHaveBeenCalledWith("https://i.ytimg.com/a.jpg");
  });

  it("omits image copy when the image has no contents and save for unsafe URLs", () => {
    const items = template({
      params: params({
        hasImageContents: false,
        mediaType: "image",
        srcURL: "blob:https://example.com/abc",
      }),
    });

    expect(itemWithLabel(items, "Copy image")).toBeUndefined();
    expect(itemWithLabel(items, "Copy image address")).toBeDefined();
    expect(itemWithLabel(items, "Save image as…")).toBeUndefined();
  });

  it("adds media actions for video and audio", () => {
    const copyText = vi.fn<(...args: unknown[]) => unknown>();
    const saveUrl = vi.fn<(...args: unknown[]) => unknown>();
    const togglePiP = vi.fn<(...args: unknown[]) => unknown>();
    const video = template({
      copyText,
      params: params({
        mediaType: "video",
        srcURL: "https://example.com/v.mp4",
      }),
      saveUrl,
      togglePictureInPicture: togglePiP,
    });

    itemWithLabel(video, "Copy video address")?.click?.();

    itemWithLabel(video, "Save video as…")?.click?.();

    itemWithLabel(video, "Picture in picture")?.click?.();

    expect(copyText).toHaveBeenCalledWith("https://example.com/v.mp4");
    expect(saveUrl).toHaveBeenCalledWith("https://example.com/v.mp4");
    expect(togglePiP).toHaveBeenCalledOnce();

    const audio = template({
      params: params({
        mediaFlags: { canSave: false, canShowPictureInPicture: false },
        mediaType: "audio",
        srcURL: "https://example.com/a.mp3",
      }),
    });

    expect(itemWithLabel(audio, "Copy audio address")).toBeDefined();
    expect(itemWithLabel(audio, "Save audio as…")).toBeUndefined();
    expect(itemWithLabel(audio, "Picture in picture")).toBeUndefined();
  });

  it("keeps link and image groups separated when both apply", () => {
    const items = template({
      params: params({
        hasImageContents: true,
        linkURL: "https://example.com/watch?v=1",
        mediaType: "image",
        srcURL: "https://i.ytimg.com/a.jpg",
      }),
    });

    const labels = labelsAndRoles(items);
    const openIndex = labels.indexOf("Open link in browser");
    const copyImageIndex = labels.indexOf("Copy image");

    expect(openIndex).toBeGreaterThanOrEqual(0);
    expect(copyImageIndex).toBeGreaterThan(openIndex);
    expect(labels[copyImageIndex - 1]).toBe("(separator)");
  });

  it("renders every label through the supplied translator", () => {
    const labels = labelsAndRoles(
      template({
        backToAppLabel: "Volver a YouTube Music",
        params: params({
          hasImageContents: true,
          mediaType: "image",
          srcURL: "https://i.ytimg.com/a.jpg",
        }),
        translate: translator(spanish),
      })
    );

    expect(labels).toContain("Copiar imagen");
    expect(labels).toContain("Copiar dirección de la imagen");
    expect(labels).toContain("Guardar imagen como…");
    expect(labels).toContain("Recargar");
    expect(labels).toContain("Configuración…");
  });
});

describe(isSafeExternalUrl, () => {
  it("accepts only http(s) URLs", () => {
    expect(isSafeExternalUrl("https://example.com")).toBe(true);
    expect(isSafeExternalUrl("http://example.com")).toBe(true);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeExternalUrl("data:text/html,hi")).toBe(false);
    expect(isSafeExternalUrl("not a url")).toBe(false);
  });
});

describe(togglePictureInPicture, () => {
  it("runs the toggle script with a user gesture", async () => {
    const executeJavaScript = vi.fn<
      (code: string, userGesture?: boolean) => Promise<unknown>
    >(() => Promise.resolve());

    togglePictureInPicture({ executeJavaScript });
    await Promise.resolve();

    expect(executeJavaScript).toHaveBeenCalledOnce();
    expect(executeJavaScript.mock.calls[0]?.[1]).toBe(true);
    expect(executeJavaScript.mock.calls[0]?.[0]).toContain(
      "requestPictureInPicture"
    );
  });
});
