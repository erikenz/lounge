import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  applyThemeState,
  DEFAULT_THEME_STATE,
  effectiveThemeState,
  PAGE_THEME_CSS,
  PAGE_THEME_STYLE_ID,
  resolveThemeMode,
  themeStateFromFile,
  themeStateFromJson,
} from "./theme";
import type { LoungeThemeState } from "./theme";
import { readThemeFile, watchThemeFile } from "./theme-file";

const tokyoTheme = JSON.stringify({
  colors: {
    background: "#1a1b26",
    foreground: "#a9b1d6",
    card: "#24283b",
    primary: "#7aa2f7",
    radius: "8px",
  },
  mode: "dark",
});

const lightTheme = JSON.stringify({
  colors: {
    background: "#eff1f5",
    foreground: "#4c4f69",
    primary: "#1e66f5",
  },
  mode: "light",
});

const asDocument = (value: unknown): Document => value as Document;

interface FakeStyle {
  readonly length: number;
  item: (index: number) => string;
  removeProperty: (name: string) => void;
  setProperty: (name: string, value: string) => void;
}

const createFakeDocument = () => {
  const properties = new Map<string, string>([
    ["--ytmusic-background", "#030303"],
  ]);
  const style: FakeStyle = {
    get length() {
      return properties.size;
    },
    item: (index) => [...properties.keys()][index] ?? "",
    removeProperty: (name) => {
      properties.delete(name);
    },
    setProperty: (name, value) => {
      properties.set(name, value);
    },
  };
  let pageStyle: {
    id: string;
    textContent: string;
    remove: () => void;
  } | null = null;
  const head = {
    append: (node: { id: string; textContent: string }) => {
      pageStyle = {
        ...node,
        remove: () => {
          pageStyle = null;
        },
      };
    },
  };
  const document = {
    createElement: () => ({ id: "", textContent: "" }),
    documentElement: { style },
    head,
    querySelector: (selector: string) =>
      selector === `#${PAGE_THEME_STYLE_ID}` ? pageStyle : null,
  };
  return {
    document: asDocument(document),
    pageStyle: () => pageStyle,
    properties,
  };
};

const themeOf = (source: string): LoungeThemeState => {
  const state = themeStateFromFile(source);

  expect(state).toBeDefined();

  return state ?? DEFAULT_THEME_STATE;
};

describe(themeStateFromFile, () => {
  it("parses a partial theme and derives the missing tokens", () => {
    const theme = themeOf(tokyoTheme);

    expect(theme.mode).toBe("dark");
    expect(theme.variables["--lounge-theme-background"]).toBe("#1a1b26");
    expect(theme.variables["--lounge-theme-foreground"]).toBe("#a9b1d6");
    expect(theme.variables["--lounge-theme-card"]).toBe("#24283b");
    expect(theme.variables["--lounge-theme-primary"]).toBe("#7aa2f7");
    expect(theme.variables["--lounge-theme-ring"]).toBe("#7aa2f7");
    expect(theme.variables["--lounge-theme-radius"]).toBe("8px");
    expect(theme.variables["--lounge-theme-color-scheme"]).toBe("dark");
    expect(theme.variables["--lounge-theme-border"]).toBeTypeOf("string");
  });

  it("supports a light mode and camelCase or prefixed token names", () => {
    const state = themeStateFromJson({
      colors: {
        background: "#FFFFFF",
        mutedForeground: "#666666",
        "primary-foreground": "#ffffff",
        "--lounge-theme-card": "#f5f5f5",
        foreground: "#111111",
      },
      mode: "light",
    });

    expect(state?.mode).toBe("light");
    expect(state?.variables["--lounge-theme-muted-foreground"]).toBe("#666666");
    expect(state?.variables["--lounge-theme-card"]).toBe("#f5f5f5");
    expect(state?.variables["--lounge-theme-color-scheme"]).toBe("light");
  });

  it("rejects malformed or empty theme documents", () => {
    expect(themeStateFromFile("not json")).toBeUndefined();
    expect(themeStateFromJson(null)).toBeUndefined();
    expect(themeStateFromJson({ colors: {} })).toBeUndefined();
    expect(themeStateFromJson({ palette: {} })).toBeUndefined();

    const invalid = themeStateFromJson({ colors: { background: "red;}" } });

    expect(invalid).toBeUndefined();
  });

  it("maps a portable terminal palette and derives the semantic tokens", () => {
    const state = themeStateFromJson({
      mode: "dark",
      palette: {
        accent: "#7aa2f7",
        background: "#1a1b26",
        blue: "#7aa2f7",
        cyan: "#449dab",
        foreground: "#c0caf5",
        green: "#9ece6a",
        "lighter-background": "#24283b",
        magenta: "#ad8ee6",
        muted: "#414868",
        red: "#f7768e",
        selection: "#292e42",
        yellow: "#e0af68",
      },
    });

    expect(state?.mode).toBe("dark");
    expect(state?.source).toBe("file");

    const variables = state?.variables ?? {};

    expect(variables).toMatchObject({
      "--lounge-theme-accent": "#292e42",
      "--lounge-theme-background": "#1a1b26",
      "--lounge-theme-card": "#24283b",
      "--lounge-theme-chart-1": "#7aa2f7",
      "--lounge-theme-chart-2": "#9ece6a",
      "--lounge-theme-chart-3": "#e0af68",
      "--lounge-theme-chart-4": "#ad8ee6",
      "--lounge-theme-chart-5": "#449dab",
      "--lounge-theme-color-scheme": "dark",
      "--lounge-theme-destructive": "#f7768e",
      "--lounge-theme-foreground": "#c0caf5",
      "--lounge-theme-muted": "#292e42",
      "--lounge-theme-muted-foreground": "#414868",
      "--lounge-theme-popover": "#24283b",
      "--lounge-theme-primary": "#7aa2f7",
      "--lounge-theme-ring": "#7aa2f7",
      "--lounge-theme-secondary": "#292e42",
      "--lounge-theme-sidebar": "#24283b",
      "--lounge-theme-warning": "#e0af68",
    });
  });

  it("accepts palette aliases and lets colors override palette entries", () => {
    const state = themeStateFromJson({
      colors: { primary: "#8839ef", radius: "12px" },
      mode: "light",
      palette: {
        accent: "#1e66f5",
        bg: "#eff1f5",
        fg: "#4c4f69",
        muted: "#9ca0b0",
        red: "#d20f39",
        "selection-background": "#ccd0da",
        surface: "#e6e9ef",
      },
    });

    expect(state?.mode).toBe("light");

    const variables = state?.variables ?? {};

    expect(variables).toMatchObject({
      "--lounge-theme-background": "#eff1f5",
      "--lounge-theme-card": "#e6e9ef",
      "--lounge-theme-destructive": "#d20f39",
      "--lounge-theme-foreground": "#4c4f69",
      "--lounge-theme-muted-foreground": "#9ca0b0",
      "--lounge-theme-primary": "#8839ef",
      "--lounge-theme-radius": "12px",
      "--lounge-theme-ring": "#8839ef",
      "--lounge-theme-secondary": "#ccd0da",
    });
  });
});

describe(effectiveThemeState, () => {
  it("resolves system mode from the OS colour scheme", () => {
    expect(resolveThemeMode("system", true)).toBe("dark");
    expect(resolveThemeMode("system", false)).toBe("light");
    expect(resolveThemeMode("dark", false)).toBe("dark");
    expect(resolveThemeMode("light", true)).toBe("light");
  });

  it("uses a valid theme file only when custom theming is enabled", () => {
    const file = themeOf(tokyoTheme);
    const enabled = effectiveThemeState(file, {
      customTheme: true,
      mode: "system",
      systemDark: true,
    });

    expect(enabled).toBe(file);

    const disabled = effectiveThemeState(file, {
      customTheme: false,
      mode: "dark",
      systemDark: false,
    });

    expect(disabled.source).toBe("default");
    expect(disabled.variables).toStrictEqual({});
  });

  it("applies the built-in light palette when light is selected without custom theming", () => {
    const light = effectiveThemeState(DEFAULT_THEME_STATE, {
      customTheme: false,
      mode: "system",
      systemDark: false,
    });

    expect(light.mode).toBe("light");
    expect(light.source).toBe("default");
    expect(light.variables["--lounge-theme-background"]).toBe("#ffffff");
    expect(light.variables["--lounge-theme-foreground"]).toBe("#0f0f0f");
    expect(light.variables["--lounge-theme-color-scheme"]).toBe("light");

    const dark = effectiveThemeState(light, {
      customTheme: false,
      mode: "dark",
      systemDark: false,
    });

    expect(dark.mode).toBe("dark");
    expect(dark.variables).toStrictEqual({});
  });
});

describe(applyThemeState, () => {
  it("replaces previous theme variables and keeps unrelated styles", () => {
    const fake = createFakeDocument();
    const theme = themeOf(tokyoTheme);

    applyThemeState(fake.document, {
      variables: {
        "--lounge-theme-background": "#24283b",
        "--foreign-token": "#fff",
      },
    });
    applyThemeState(fake.document, theme);

    const applied = Object.fromEntries(fake.properties);

    expect(applied["--ytmusic-background"]).toBe("#030303");
    expect(applied["--foreign-token"]).toBeUndefined();
    expect(applied["--lounge-theme-background"]).toBe("#1a1b26");
    expect(applied["--lounge-theme-foreground"]).toBe("#a9b1d6");
    expect(fake.pageStyle()?.id).toBe(PAGE_THEME_STYLE_ID);
    expect(fake.pageStyle()?.textContent).toBe(PAGE_THEME_CSS);
  });

  it("removes the page override when the default theme applies", () => {
    const fake = createFakeDocument();

    applyThemeState(fake.document, themeOf(tokyoTheme));

    expect(fake.pageStyle()).not.toBeNull();

    applyThemeState(fake.document, DEFAULT_THEME_STATE);

    expect(fake.pageStyle()).toBeNull();
    expect(fake.properties.get("--lounge-theme-background")).toBeUndefined();
  });

  it("maps YouTube Music and legacy YouTube tokens to the theme", () => {
    expect(PAGE_THEME_CSS).toContain(
      "--ytmusic-background: var(--lounge-theme-background) !important"
    );
    expect(PAGE_THEME_CSS).toContain(
      "--ytmusic-player-bar-background: var(--lounge-theme-card) !important"
    );
    expect(PAGE_THEME_CSS).toContain(
      "--yt-spec-base-background: var(--lounge-theme-background) !important"
    );
  });
});

describe("theme file", () => {
  it("reads the active file and falls back when absent", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "lounge-theme-"));
    const file = path.join(dir, "theme.json");

    expect(readThemeFile(file)).toBe(DEFAULT_THEME_STATE);

    writeFileSync(file, tokyoTheme);

    const theme = readThemeFile(file);

    expect(theme.source).toBe("file");
    expect(theme.variables["--lounge-theme-background"]).toBe("#1a1b26");
  });

  it("notifies when the theme file is replaced", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "lounge-theme-watch-"));
    const file = path.join(dir, "theme.json");
    const next = path.join(dir, "theme-next.json");

    writeFileSync(file, tokyoTheme);

    const seen: string[] = [];
    const dispose = watchThemeFile(file, (theme) => {
      seen.push(theme.variables["--lounge-theme-background"] ?? "");
    });
    try {
      writeFileSync(next, lightTheme);
      rmSync(file);
      renameSync(next, file);

      await vi.waitFor(
        () => {
          expect(seen).toContain("#eff1f5");
        },
        { timeout: 3000 }
      );
    } finally {
      dispose();
    }
  });

  it("falls back when the file contains invalid JSON", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "lounge-theme-bad-"));
    const file = path.join(dir, "theme.json");
    const warn = vi.fn<(message: string) => void>();

    mkdirSync(dir, { recursive: true });
    writeFileSync(file, "{");

    expect(readThemeFile(file, { warn })).toBe(DEFAULT_THEME_STATE);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("keeps the last valid theme across a malformed replace", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "lounge-theme-keep-"));
    const file = path.join(dir, "theme.json");

    writeFileSync(file, tokyoTheme);

    const initial = readThemeFile(file);
    const seen: string[] = [];
    const warn = vi.fn<(message: string) => void>();
    const dispose = watchThemeFile(
      file,
      (theme) => {
        seen.push(theme.variables["--lounge-theme-background"] ?? "");
      },
      { initial, warn }
    );

    try {
      writeFileSync(file, "{");

      await vi.waitFor(
        () => {
          expect(warn).toHaveBeenCalledOnce();
        },
        { timeout: 3000 }
      );

      expect(seen).toStrictEqual([]);

      writeFileSync(file, lightTheme);

      await vi.waitFor(
        () => {
          expect(seen).toContain("#eff1f5");
        },
        { timeout: 3000 }
      );
    } finally {
      dispose();
    }
  });

  it("resets to the default theme when the file is deleted", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "lounge-theme-delete-"));
    const file = path.join(dir, "theme.json");

    writeFileSync(file, tokyoTheme);

    const seen: string[] = [];
    const dispose = watchThemeFile(
      file,
      (theme) => {
        seen.push(theme.variables["--lounge-theme-background"] ?? "");
      },
      { initial: readThemeFile(file) }
    );

    try {
      rmSync(file);

      await vi.waitFor(
        () => {
          expect(seen).toContain("");
        },
        { timeout: 3000 }
      );
    } finally {
      dispose();
    }
  });
});
