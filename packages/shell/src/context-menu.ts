/**
 * The page's right-click context menu, shared by both Lounge apps.
 *
 * The menu belongs to the page itself: right-clicking offers the actions a
 * browser shell owes a page — edit and selection actions, link, image and
 * media actions when the click hit one, plus the app's own back-to-home,
 * reload, zoom and settings entries. Plugin enablement and plugin panels stay
 * in the settings dialog; nothing from the plugin runtime belongs here.
 *
 * Built from plain data at popup time, like the application menu, so the
 * template is unit-testable without Electron. The app supplies its own
 * localized back label and id, the platform callbacks (clipboard, external
 * browser, image copy, downloads, picture-in-picture) and its translator, so
 * this package stays free of the i18n package.
 */
import type { MenuItemConstructorOptions } from "electron";

/** i18n keys the shared context menu renders. */
export type ContextMenuMessageKey =
  | "context.copy"
  | "context.copyAudioAddress"
  | "context.copyImage"
  | "context.copyImageAddress"
  | "context.copyLinkAddress"
  | "context.copyVideoAddress"
  | "context.cut"
  | "context.openLinkInBrowser"
  | "context.paste"
  | "context.pictureInPicture"
  | "context.redo"
  | "context.reload"
  | "context.resetZoom"
  | "context.saveAudioAs"
  | "context.saveImageAs"
  | "context.saveVideoAs"
  | "context.selectAll"
  | "context.settings"
  | "context.undo"
  | "context.zoomIn"
  | "context.zoomOut";

/** The renderer edit flags the editable-field entries honor. */
export interface ContextMenuEditFlags {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canCut: boolean;
  readonly canCopy: boolean;
  readonly canPaste: boolean;
  readonly canSelectAll: boolean;
}

/** The media flags the media entry honors. */
export interface ContextMenuMediaFlags {
  readonly canSave: boolean;
  readonly canShowPictureInPicture: boolean;
}

/** The subset of Electron's `context-menu` params the template reads. */
export interface ContextMenuParams {
  readonly isEditable: boolean;
  readonly editFlags: ContextMenuEditFlags;
  readonly selectionText: string;
  readonly linkURL: string;
  readonly srcURL: string;
  readonly mediaType: string;
  readonly mediaFlags: ContextMenuMediaFlags;
  readonly hasImageContents: boolean;
  readonly x: number;
  readonly y: number;
}

export interface ContextMenuInput {
  readonly params: ContextMenuParams;
  /** App-specific back-to-home entry. */
  readonly backToAppId: string;
  readonly backToAppLabel: string;
  readonly backToAppEnabled: boolean;
  readonly backToApp: () => void;
  readonly openSettings: () => void;
  /** App-supplied translator (`t` from `@lounge/i18n` in each app). */
  readonly translate: (key: ContextMenuMessageKey) => string;
  /** Opens an already-validated http(s) URL in the user's default browser. */
  readonly openExternal: (url: string) => void;
  /** Copies text to the system clipboard. */
  readonly copyText: (text: string) => void;
  /** Copies the image at the clicked coordinates. */
  readonly copyImageAt: (x: number, y: number) => void;
  /** Starts a save/download flow for an already-validated http(s) URL. */
  readonly saveUrl: (url: string) => void;
  /** Toggles picture-in-picture for the page's playing video. */
  readonly togglePictureInPicture: () => void;
}

/** Whether `candidate` is an http(s) URL safe to open or download. */
export const isSafeExternalUrl = (candidate: string): boolean => {
  try {
    const { protocol } = new URL(candidate);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

type MenuGroup = MenuItemConstructorOptions[];

/** Joins non-empty groups with single separators and no leading/trailing one. */
const joinGroups = (
  groups: readonly MenuGroup[]
): MenuItemConstructorOptions[] => {
  const items: MenuItemConstructorOptions[] = [];
  for (const group of groups) {
    if (group.length === 0) {
      continue;
    }
    if (items.length > 0) {
      items.push({ type: "separator" });
    }
    items.push(...group);
  }
  return items;
};

/** Edit entries for an editable field, honoring every renderer edit flag. */
const editMenuItems = (input: ContextMenuInput): MenuGroup => {
  const { editFlags } = input.params;
  if (!input.params.isEditable) {
    return [];
  }
  return [
    {
      enabled: editFlags.canUndo,
      label: input.translate("context.undo"),
      role: "undo",
    },
    {
      enabled: editFlags.canRedo,
      label: input.translate("context.redo"),
      role: "redo",
    },
    { type: "separator" },
    {
      enabled: editFlags.canCut,
      label: input.translate("context.cut"),
      role: "cut",
    },
    {
      enabled: editFlags.canCopy,
      label: input.translate("context.copy"),
      role: "copy",
    },
    {
      enabled: editFlags.canPaste,
      label: input.translate("context.paste"),
      role: "paste",
    },
    {
      enabled: editFlags.canSelectAll,
      label: input.translate("context.selectAll"),
      role: "selectAll",
    },
  ];
};

/** Copy for a non-editable text selection; absent inside editable fields. */
const selectionMenuItems = (input: ContextMenuInput): MenuGroup => {
  const { params } = input;
  if (params.isEditable || params.selectionText.length === 0) {
    return [];
  }
  return [
    {
      enabled: params.editFlags.canCopy,
      label: input.translate("context.copy"),
      role: "copy",
    },
  ];
};

/** Link entries; opening externally is limited to http(s) URLs. */
const linkMenuItems = (input: ContextMenuInput): MenuGroup => {
  const { linkURL } = input.params;
  if (linkURL === "") {
    return [];
  }
  const items: MenuGroup = [];
  if (isSafeExternalUrl(linkURL)) {
    items.push({
      click: (): void => {
        input.openExternal(linkURL);
      },
      id: "context-open-link",
      label: input.translate("context.openLinkInBrowser"),
    });
  }
  items.push({
    click: (): void => {
      input.copyText(linkURL);
    },
    id: "context-copy-link-address",
    label: input.translate("context.copyLinkAddress"),
  });
  return items;
};

/** Image entries; save is limited to http(s) sources. */
const imageMenuItems = (input: ContextMenuInput): MenuGroup => {
  const { hasImageContents, mediaType, srcURL, x, y } = input.params;
  if (mediaType !== "image") {
    return [];
  }
  const items: MenuGroup = [];
  if (hasImageContents) {
    items.push({
      click: (): void => {
        input.copyImageAt(x, y);
      },
      id: "context-copy-image",
      label: input.translate("context.copyImage"),
    });
  }
  if (srcURL !== "") {
    items.push({
      click: (): void => {
        input.copyText(srcURL);
      },
      id: "context-copy-image-address",
      label: input.translate("context.copyImageAddress"),
    });
    if (isSafeExternalUrl(srcURL)) {
      items.push({
        click: (): void => {
          input.saveUrl(srcURL);
        },
        id: "context-save-image",
        label: input.translate("context.saveImageAs"),
      });
    }
  }
  return items;
};

/** Video/audio entries; save and PiP follow the element's own media flags. */
const mediaMenuItems = (input: ContextMenuInput): MenuGroup => {
  const { mediaFlags, mediaType, srcURL } = input.params;
  if (mediaType !== "video" && mediaType !== "audio") {
    return [];
  }
  const isVideo = mediaType === "video";
  const items: MenuGroup = [];
  if (srcURL !== "") {
    items.push({
      click: (): void => {
        input.copyText(srcURL);
      },
      id: "context-copy-media-address",
      label: input.translate(
        isVideo ? "context.copyVideoAddress" : "context.copyAudioAddress"
      ),
    });
    if (mediaFlags.canSave && isSafeExternalUrl(srcURL)) {
      items.push({
        click: (): void => {
          input.saveUrl(srcURL);
        },
        id: "context-save-media",
        label: input.translate(
          isVideo ? "context.saveVideoAs" : "context.saveAudioAs"
        ),
      });
    }
  }
  if (mediaFlags.canShowPictureInPicture) {
    items.push({
      click: (): void => {
        input.togglePictureInPicture();
      },
      id: "context-picture-in-picture",
      label: input.translate("context.pictureInPicture"),
    });
  }
  return items;
};

/** The app's own entries: back home, reload, zoom and settings. */
const appMenuItems = (input: ContextMenuInput): MenuGroup => [
  {
    click: (): void => {
      input.backToApp();
    },
    enabled: input.backToAppEnabled,
    id: input.backToAppId,
    label: input.backToAppLabel,
  },
  { label: input.translate("context.reload"), role: "reload" },
  { type: "separator" },
  { label: input.translate("context.resetZoom"), role: "resetZoom" },
  { label: input.translate("context.zoomIn"), role: "zoomIn" },
  { label: input.translate("context.zoomOut"), role: "zoomOut" },
  { type: "separator" },
  {
    click: (): void => {
      input.openSettings();
    },
    id: "context-settings",
    label: input.translate("context.settings"),
  },
];

/** The plain-data template; `Menu.buildFromTemplate` turns this into the menu. */
export const buildContextMenuTemplate = (
  input: ContextMenuInput
): MenuItemConstructorOptions[] =>
  joinGroups([
    editMenuItems(input),
    selectionMenuItems(input),
    linkMenuItems(input),
    imageMenuItems(input),
    mediaMenuItems(input),
    appMenuItems(input),
  ]);

/** The tiny web-contents surface the picture-in-picture action needs. */
export interface JavaScriptRunner {
  readonly executeJavaScript: (
    code: string,
    userGesture?: boolean
  ) => Promise<unknown>;
}

const PICTURE_IN_PICTURE_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return;
  }
  const videos = Array.from(document.querySelectorAll("video"));
  const video =
    videos.find((candidate) => !candidate.paused && candidate.readyState > 0) ??
    videos[0];
  if (video !== undefined) {
    await video.requestPictureInPicture();
  }
})()`;

/**
 * Toggles picture-in-picture on the page's playing video (or first video).
 *
 * Runs with a user gesture so Chromium accepts `requestPictureInPicture()` on
 * a menu click; failures (no video, unsupported) are swallowed because the
 * entry is only a convenience.
 */
export const togglePictureInPicture = (webContents: JavaScriptRunner): void => {
  void webContents
    .executeJavaScript(PICTURE_IN_PICTURE_SCRIPT, true)
    .catch(() => null);
};
