import type { OverlayOptions, PluginContext } from "@lounge/plugin-kit";
import { describeSettings } from "@lounge/plugin-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import plugin from "./index";

interface RecordedOverlay {
  readonly name: string;
  readonly options: OverlayOptions;
}

interface TestContext {
  readonly ctx: PluginContext;
  readonly overlays: readonly RecordedOverlay[];
}

/**
 * A context with only the two surfaces this plugin touches: `ctx.get` (config)
 * and `ctx.overlay` (the panel window). No store, no Electron, no seams — the
 * plugin needs none of them.
 */
const createContext = (stored: Record<string, unknown> = {}): TestContext => {
  const overlays: RecordedOverlay[] = [];
  const ctx = {
    get: <T = unknown>(path: string): T | undefined =>
      stored[path] as T | undefined,
    overlay: (name: string, options: OverlayOptions) => {
      overlays.push({ name, options });
      return { close: () => null, focus: () => null, name };
    },
  };
  // SAFETY: this fake is a partial context on purpose — the plugin only reads
  // `get` and calls `overlay`, and both are real implementations above.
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
    expect(typeof plugin.component).toBe("function");
    expect(plugin.dependencies).toBeUndefined();
  });

  it("offers the provider, the two translation settings, the known languages and the size", () => {
    const descriptor = describeSettings(plugin);

    expect(descriptor?.fields).toEqual([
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
        label: "Lyrics provider",
        options: [{ label: "LRCLIB (lrclib.net)", value: "lrclib" }],
        type: "select",
      },
      {
        key: "translate",
        label: "Translate lyrics (sends lyric text to Google Translate)",
        type: "boolean",
      },
      {
        key: "targetLang",
        label: "Target language (e.g. en, pt-BR)",
        type: "string",
      },
      {
        key: "knownLanguages",
        label: "Languages you speak (comma-separated codes)",
        type: "string",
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
 * A context for the component: a mutable config, one recorded overlay and one
 * recording page seam. The store is empty on purpose — the component's lyric
 * lookup is not what these tests are about, and a trackless snapshot is a state
 * it already handles.
 */
interface ComponentContext {
  readonly closed: () => number;
  readonly config: Record<string, unknown>;
  readonly ctx: PluginContext;
  readonly injections: readonly string[];
  readonly overlays: readonly RecordedOverlay[];
  readonly tick: () => void;
}

const createComponentContext = (
  stored: Record<string, unknown> = {}
): ComponentContext => {
  const overlays: RecordedOverlay[] = [];
  const injections: string[] = [];
  const config: Record<string, unknown> = { ...stored };
  let closes = 0;

  const ctx = {
    get: <T = unknown>(path: string): T | undefined =>
      config[path] as T | undefined,
    inject: {
      page: (script: string) => {
        injections.push(script);
        return Promise.resolve();
      },
    },
    overlay: (name: string, options: OverlayOptions) => {
      overlays.push({ name, options });
      return {
        close: () => {
          closes += 1;
        },
        focus: () => null,
        name,
      };
    },
    set: (path: string, value: unknown) => {
      config[path] = value;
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
    config,
    ctx: ctx as unknown as PluginContext,
    injections,
    overlays,
    tick: () => {
      vi.advanceTimersByTime(1000);
    },
  };
};

describe("synced-lyrics display changes while it runs", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("installs the in-page layer for the lyrics tab and opens no window", () => {
    vi.useFakeTimers();
    const harness = createComponentContext({ display: "tab" });

    const dispose = plugin.component?.(harness.ctx);

    expect(harness.injections).toHaveLength(1);
    expect(harness.injections[0]).toContain('"mode":"tab"');
    expect(harness.overlays).toHaveLength(0);
    dispose?.();
  });

  it("moves to the floating window when the display changes to it", () => {
    vi.useFakeTimers();
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    // What the picker's pop-out button does from the page: one config write.
    harness.config.display = "window";
    harness.tick();

    expect(harness.overlays).toHaveLength(1);
    expect(harness.overlays[0]?.name).toBe("panel");
    // The layer is torn down, and the seam is left holding the uninstaller.
    const [last = ""] = harness.injections.slice(-1);
    expect(last).toContain("__loungeLyricsTeardown");
    dispose?.();
  });

  it("comes back to the page, and closes the panel, when the display leaves it", () => {
    vi.useFakeTimers();
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    harness.config.display = "window";
    harness.tick();
    harness.config.display = "tab";
    harness.tick();

    expect(harness.closed()).toBe(1);
    // install, teardown, install again: the layer is rebuilt, not resurrected.
    expect(harness.injections).toHaveLength(3);
    expect(harness.injections[2]).toContain('"mode":"tab"');
    dispose?.();
  });

  it("opens nothing at start-up for display=window, which the overlay hook owns", async () => {
    vi.useFakeTimers();
    const harness = createComponentContext({ display: "window" });

    const dispose = plugin.component?.(harness.ctx);
    harness.tick();
    await plugin.overlay?.(harness.ctx);

    // One window, opened once: the component does not race the startup path.
    expect(harness.overlays).toHaveLength(1);
    expect(harness.injections).toHaveLength(0);
    dispose?.();
  });

  it("stops watching once it is disposed", () => {
    vi.useFakeTimers();
    const harness = createComponentContext({ display: "tab" });
    const dispose = plugin.component?.(harness.ctx);

    dispose?.();
    harness.config.display = "window";
    harness.tick();

    expect(harness.overlays).toHaveLength(0);
  });
});
