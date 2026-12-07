import type { OverlayOptions, PluginContext } from "@lounge/plugin-kit";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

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
  it("opens one 360x420 panel with translation off by default", async () => {
    const { ctx, overlays } = createContext();

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(1);
    const [overlay] = overlays;
    expect(overlay?.name).toBe("panel");
    expect(overlay?.options.width).toBe(PANEL_WIDTH);
    expect(overlay?.options.height).toBe(PANEL_HEIGHT);
    expect(overlay?.options.html).toContain('"translate":false');
    expect(overlay?.options.html).toContain('"targetLang":"en"');
  });

  it("bakes a configured translation into the panel it opens", async () => {
    const { ctx, overlays } = createContext({
      targetLang: "de",
      translate: true,
    });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain('"translate":true');
    expect(overlays[0]?.options.html).toContain('"targetLang":"de"');
  });

  it("bakes the settings string of known languages as the stored array", async () => {
    const { ctx, overlays } = createContext({
      knownLanguages: "en, es, DE",
      translate: true,
    });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain(
      '"knownLanguages":["en","es","de"]'
    );
  });

  it("bakes the lyric font size into the panel it opens", async () => {
    const { ctx, overlays } = createContext({ fontSize: 24 });

    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.html).toContain('"fontSize":24');
  });
});
