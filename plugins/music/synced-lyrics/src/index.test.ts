import type { OverlayOptions, PluginContext } from "@lounge/plugin-kit";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import type { StoredConfig } from "./config";
import plugin from "./index";
import { KNOWN_LANGUAGE_OPTIONS, TARGET_LANGUAGE_OPTIONS } from "./languages";

interface RecordedOverlay {
  readonly name: string;
  readonly options: OverlayOptions;
}

/** Unsubscriber for a fake handle nobody watches. */
const noop = (): void => undefined;

interface TestContext {
  readonly ctx: PluginContext;
  readonly overlays: readonly RecordedOverlay[];
}

/**
 * A context with only the two surfaces this plugin touches: `ctx.get` (config)
 * and `ctx.overlay` (the panel window). No store, no Electron, no seams — the
 * plugin needs none of them.
 */
const createContext = (stored: StoredConfig = {}): TestContext => {
  const overlays: RecordedOverlay[] = [];
  const ctx = {
    get: (path: string): unknown => stored[path],
    overlay: (name: string, options: OverlayOptions) => {
      overlays.push({ name, options });
      return { close: () => null, focus: () => null, name, onClosed: noop };
    },
  };
  // SAFETY: this fake is a partial context on purpose — the plugin only reads
  // `get` and calls `overlay`, and both are real implementations above.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; a partial context is the point.
  return { ctx: ctx as unknown as PluginContext, overlays };
};

const PANEL_WIDTH = 360;
const PANEL_HEIGHT = 420;

describe("synced-lyrics definition", () => {
  it("has a stable id the kit accepts", () => {
    expect(plugin.id).toBe("synced-lyrics");
    expect(plugin.id).toMatch(/^[a-z0-9][a-z0-9._-]*$/u);
    expect(plugin.name).toBe("Synced lyrics");
  });

  it("has a component that fetches lyrics, and no dependencies", () => {
    expect(plugin.component).toBeTypeOf("function");
    expect(plugin.dependencies).toBeUndefined();
  });

  it("offers the provider, the two translation settings, the known languages and the size", () => {
    const descriptor = describeSettings(plugin);

    // The two language fields are selects, not free text: a typo there is
    // rejected only as a status line, so the control must offer real values
    // instead (see the options test below).
    expect(descriptor?.fields).toStrictEqual([
      {
        key: "display",
        label: "Lyrics display",
        options: [
          { label: "In lyrics tab", value: "tab" },
          { label: "Fixed overlay", value: "page" },
          { label: "Floating window", value: "window" },
        ],
        type: "select",
      },
      {
        key: "provider",
        label: "Default lyrics provider",
        options: [
          { label: "Auto", value: "auto" },
          { label: "LRCLIB", value: "lrclib" },
          { label: "NetEase", value: "netease" },
          { label: "YouTube Music", value: "youtube" },
        ],
        type: "select",
      },
      {
        key: "fallback",
        label:
          "Fall back to other providers when the default has no synced lyrics",
        type: "boolean",
      },
      {
        key: "translate",
        label: "Translate lyrics (sends lyric text to the selected provider)",
        type: "boolean",
      },
      {
        key: "translateMixedLanguage",
        label: "Translate mixed-language lines",
        type: "boolean",
      },
      {
        key: "translationProvider",
        label: "Translation provider",
        options: [
          { label: "Google Translate", value: "google" },
          { label: "DeepL", value: "deepl" },
          { label: "LibreTranslate", value: "libretranslate" },
        ],
        type: "select",
      },
      {
        key: "deeplApiKey",
        label: "DeepL API key",
        type: "string",
      },
      {
        key: "libreTranslateUrl",
        label: "LibreTranslate URL (e.g. http://localhost:5000)",
        type: "string",
      },
      {
        key: "libreTranslateApiKey",
        label: "LibreTranslate API key (optional)",
        type: "string",
      },
      {
        key: "targetLang",
        label: "Translation target language",
        options: TARGET_LANGUAGE_OPTIONS,
        searchable: true,
        type: "select",
      },
      {
        key: "knownLanguages",
        label: "Languages you speak",
        options: KNOWN_LANGUAGE_OPTIONS,
        type: "multi-select",
      },
      {
        key: "fontSize",
        label: "Lyrics font size (px)",
        max: 28,
        min: 10,
        step: 1,
        type: "number",
      },
    ]);
  });

  it("emits language options the endpoint accepts and the schema passes", () => {
    const fields = Object.fromEntries(
      describeSettings(plugin)?.fields.map((field) => [field.key, field]) ?? []
    );
    const { targetLang, knownLanguages } = fields;

    if (
      targetLang?.type !== "select" ||
      knownLanguages?.type !== "multi-select"
    ) {
      throw new Error("language settings must be selects");
    }

    // Every target option must survive the plugin's own config schema — the
    // select offers exactly what a write accepts, so a pick can never be
    // rejected on arrival.
    for (const option of targetLang.options) {
      expect(option.value).toMatch(/^[a-z]{2,3}(?:-[a-z]{2,8})?$/u);
      expect(
        plugin.config?.schema?.safeParse({ targetLang: option.value }).success
      ).toBe(true);
    }

    // The known-language control emits base codes only: the endpoint reports a
    // regional source reduced to its base, and that is what knownLanguages is
    // compared against.
    for (const option of knownLanguages.options) {
      expect(option.value).toMatch(/^[a-z]{2}$/u);
      expect(
        plugin.config?.schema?.safeParse({ knownLanguages: [option.value] })
          .success
      ).toBe(true);
    }

    // The defaults stay reachable through the lists: a reset or a first render
    // must find the schema default among the offered options.
    expect(targetLang.options.some((option) => option.value === "en")).toBe(
      true
    );
  });

  it("validates config through its own schema", () => {
    expect(plugin.config?.schema?.safeParse({ translate: true }).success).toBe(
      true
    );
    expect(
      plugin.config?.schema?.safeParse({ targetLang: "english" }).success
    ).toBe(false);
    expect(
      plugin.config?.schema?.safeParse({ provider: "lyricsgenius" }).success
    ).toBe(false);
    expect(plugin.config?.schema?.safeParse({ fontSize: 40 }).success).toBe(
      false
    );
  });
});

describe("synced-lyrics overlay", () => {
  it("opens no window at all in the default in-page display", async () => {
    const { ctx, overlays } = createContext();

    await plugin.overlay?.(ctx);

    // The layer lives in the music page; a floating panel on top of the
    // interface the user is watching is exactly what `page` replaced.
    expect(overlays).toHaveLength(0);
  });

  it("opens one 360x420 panel with translation off when asked for a window", async () => {
    const { ctx, overlays } = createContext({ display: "window" });

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(1);
    expect(overlays[0]?.options.html).toContain('"display":"window"');

    const [overlay] = overlays;

    expect(overlay?.name).toBe("panel");
    expect(overlay?.options.width).toBe(PANEL_WIDTH);
    expect(overlay?.options.height).toBe(PANEL_HEIGHT);
    expect(overlay?.options.html).toContain('"translate":false');
    expect(overlay?.options.html).toContain('"targetLang":"en"');
  });

  it("bakes a configured translation into the panel it opens", async () => {
    const { ctx, overlays } = createContext({
      display: "window",
      targetLang: "de",
      translate: true,
    });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain('"translate":true');
    expect(overlays[0]?.options.html).toContain('"targetLang":"de"');
  });

  it("bakes the settings string of known languages as the stored array", async () => {
    const { ctx, overlays } = createContext({
      display: "window",
      knownLanguages: "en, es, DE",
      translate: true,
    });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain(
      '"knownLanguages":["en","es","de"]'
    );
  });

  it("bakes the lyric font size into the panel it opens", async () => {
    const { ctx, overlays } = createContext({
      display: "window",
      fontSize: 24,
    });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain('"fontSize":24');
  });
});

/**
 * A context for the component: a mutable config, a fleet of recorded overlay
 * windows and one recording page seam. The store is empty on purpose — the
 * component's lyric lookup is not what these tests are about, and a trackless
 * snapshot is a state it already handles.
 */
interface ComponentContext {
  readonly closed: () => number;
  readonly config: StoredConfig;
  readonly ctx: PluginContext;
  /** Simulates the user dismissing the newest floating window. */
  readonly closeWindow: () => void;
  readonly focuses: () => number;
  readonly injections: readonly string[];
  readonly overlays: readonly RecordedOverlay[];
  /**
   * Writes one config path the way a real store write does: the value lands,
   * and — when it actually changed — the plugin's config subscription fires.
   */
  readonly setConfig: (path: string, value: unknown) => void;
}

const createComponentContext = (
  stored: StoredConfig = {}
): ComponentContext => {
  const overlays: RecordedOverlay[] = [];
  const injections: string[] = [];
  const config: StoredConfig = { ...stored };
  /** The component's config subscription, as the real kit would register it. */
  const configListeners = new Set<() => void>();
  /** One closer per window, newest last: the OS close button of that window. */
  const windows: { listeners: Set<() => void> }[] = [];
  let closes = 0;
  let focuses = 0;

  /** Fires the config subscription, as the store does after a real mutation. */
  const notifyConfig = (): void => {
    // Copy first: a listener may subscribe or unsubscribe while notifying.
    for (const listener of new Set(configListeners)) {
      listener();
    }
  };

  const ctx = {
    get: (path: string): unknown => config[path],
    onConfigChange: (listener: () => void) => {
      configListeners.add(listener);
      return () => {
        configListeners.delete(listener);
      };
    },
    inject: {
      page: (script: string) => {
        injections.push(script);
        return Promise.resolve();
      },
    },
    overlay: (name: string, options: OverlayOptions) => {
      overlays.push({ name, options });
      const entry = { listeners: new Set<() => void>() };
      windows.push(entry);
      // The real seam destroys the window on close, so both paths meet the same
      // listener; the fake does the same.
      const destroy = (): void => {
        for (const listener of entry.listeners) {
          listener();
        }
      };
      return {
        close: () => {
          closes += 1;
          destroy();
        },
        focus: () => {
          focuses += 1;
        },
        name,
        onClosed: (listener: () => void) => {
          entry.listeners.add(listener);
          return () => {
            entry.listeners.delete(listener);
          };
        },
      };
    },
    set: (path: string, value: unknown) => {
      // Like the real config store: a write that lands on the value already
      // stored is not a mutation, so the subscription stays silent.
      if (config[path] === value) {
        return;
      }
      config[path] = value;
      notifyConfig();
    },
    stateStore: {
      get: () => ({
        lyrics: null,
        playback: { duration: 0 },
        track: null,
      }),
      subscribe: () => () => null,
    },
  };

  // SAFETY: a partial context on purpose — the surfaces above are the only ones
  // this plugin reads, and each is a real implementation.
  return {
    closed: () => closes,
    closeWindow: () => {
      const last = windows.at(-1);
      if (last === undefined) {
        return;
      }
      for (const listener of last.listeners) {
        listener();
      }
    },
    config,
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the fake implements the three surfaces this plugin touches; the rest is never read.
    ctx: ctx as unknown as PluginContext,
    focuses: () => focuses,
    injections,
    overlays,
    setConfig: (path, value) => {
      // The component's own `ctx.set` is the writer this fake mirrors; a direct
      // write of the same path with a changed value is indistinguishable.
      ctx.set(path, value);
    },
  };
};

/** What the picker's pop-out button does from the page: one config write. */
const popOut = (harness: ComponentContext): void => {
  harness.setConfig("display", "window");
};

/**
 * The display switch is followed through `ctx.onConfigChange`, so these tests
 * write the config and let the synchronous notification land — no fake timers,
 * which is exactly how the change reaches the running component.
 */
describe("synced-lyrics display changes while it runs", () => {
  it("installs the in-page layer for the lyrics tab and opens no window", () => {
    const harness = createComponentContext({ display: "tab" });

    const dispose = plugin.component?.(harness.ctx);

    expect(harness.injections).toHaveLength(1);
    expect(harness.injections[0]).toContain('"mode":"tab"');
    expect(harness.overlays).toHaveLength(0);

    dispose?.();
  });

  it("moves to the floating window when the display changes to it", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    // What the picker's pop-out button does from the page: one config write,
    // and the notification that follows it lands immediately.
    popOut(harness);

    expect(harness.overlays).toHaveLength(1);
    expect(harness.overlays[0]?.name).toBe("panel");

    // The layer is torn down, and the seam is left holding the uninstaller.
    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain("__loungeLyricsTeardown");

    dispose?.();
  });

  it("comes back to the page, and closes the panel, when the display leaves it", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    popOut(harness);
    harness.setConfig("display", "tab");

    expect(harness.closed()).toBe(1);
    // install, teardown, install again: the layer is rebuilt, not resurrected.
    expect(harness.injections).toHaveLength(3);
    expect(harness.injections[2]).toContain('"mode":"tab"');

    dispose?.();
  });

  it("opens nothing at start-up for display=window, which the overlay hook owns", async () => {
    const harness = createComponentContext({ display: "window" });

    const dispose = plugin.component?.(harness.ctx);
    await plugin.overlay?.(harness.ctx);

    // One window, opened once: the component does not race the startup path.
    expect(harness.overlays).toHaveLength(1);
    expect(harness.injections).toHaveLength(0);

    dispose?.();
  });

  it("returns the lyrics to the tab when the floating window is closed", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);
    popOut(harness);

    expect(harness.overlays).toHaveLength(1);

    // The window's own close button — not a config write.
    harness.closeWindow();

    // Reverted on the spot: the setting and the pane have to agree again before
    // the next ⧉ click can be made from the layer that is back on screen.
    expect(harness.config.display).toBe("tab");
    expect(harness.injections).toHaveLength(3);

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain('"mode":"tab"');

    dispose?.();
  });

  it("opens a fresh window on the pop-out after a close", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    popOut(harness);
    harness.closeWindow();
    popOut(harness);

    expect(harness.overlays).toHaveLength(2);
    expect(harness.overlays[1]?.name).toBe("panel");

    dispose?.();
  });

  it("focuses the window that is already open instead of opening a second one", async () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);
    popOut(harness);

    // The startup hook asking for the same panel: `ctx.overlay` would refuse a
    // second window under one name, so the open one is raised instead.
    await plugin.overlay?.(harness.ctx);

    expect(harness.overlays).toHaveLength(1);
    expect(harness.focuses()).toBe(1);

    dispose?.();
  });

  it("does not undo a display the user already moved off the window", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);
    popOut(harness);

    harness.setConfig("display", "page");

    expect(harness.closed()).toBe(1);

    // A window that is already gone cannot drag the setting back to `tab`.
    harness.closeWindow();

    expect(harness.config.display).toBe("page");

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain('"mode":"page"');

    dispose?.();
  });

  it("re-creates the in-page layer when a translation setting changes", () => {
    const harness = createComponentContext({
      display: "tab",
      translate: true,
      translationProvider: "google",
    });
    const dispose = plugin.component?.(harness.ctx);

    expect(harness.injections).toHaveLength(1);

    harness.setConfig("translationProvider", "deepl");

    // A fresh layer instance reads the new provider and re-applies its payload.
    expect(harness.injections).toHaveLength(3);
    expect(harness.injections[2]).toContain('"mode":"tab"');

    dispose?.();
  });

  it("does not write config for a plugin that was disabled with the window open", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);
    popOut(harness);

    dispose?.();
    harness.closeWindow();

    expect(harness.config.display).toBe("window");

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain("__loungeLyricsTeardown");
  });

  it("stops watching once it is disposed", () => {
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    dispose?.();
    // The write still lands, but the subscription was released on disable.
    harness.setConfig("display", "window");

    expect(harness.overlays).toHaveLength(0);
  });
});
