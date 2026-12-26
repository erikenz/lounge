import { describe, expect, it, vi } from "vitest";

import { injectSettingsPage } from "./settings-page";
import type { SettingsPageTarget } from "./settings-page";

const target = (
  overrides: Partial<SettingsPageTarget> = {}
): SettingsPageTarget => ({
  executeJavaScript: vi.fn<(code: string) => Promise<unknown>>(() =>
    Promise.resolve()
  ),
  getURL: () => "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  isDestroyed: () => false,
  ...overrides,
});

describe(injectSettingsPage, () => {
  it("runs the bundle in a live YouTube document", async () => {
    const executeJavaScript = vi.fn<(code: string) => Promise<unknown>>(() =>
      Promise.resolve()
    );
    const result = await injectSettingsPage(
      target({ executeJavaScript }),
      "window.__injected = true"
    );

    expect(result).toBe(true);
    expect(executeJavaScript).toHaveBeenCalledWith("window.__injected = true");
  });

  it("skips destroyed documents, foreign origins, and missing urls", async () => {
    const urls = [
      "about:blank",
      "https://music.youtube.com/",
      "https://youtube.com.evil.test/",
      "not a url",
    ];
    const spies = urls.map(() =>
      vi.fn<(code: string) => Promise<unknown>>(() => Promise.resolve())
    );
    const results = await Promise.all(
      urls.map((url, index) =>
        injectSettingsPage(
          target({
            executeJavaScript: spies[index],
            getURL: () => url,
          }),
          "x"
        )
      )
    );

    expect(results).toStrictEqual(urls.map(() => false));

    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }

    const executeJavaScript = vi.fn<(code: string) => Promise<unknown>>(() =>
      Promise.resolve()
    );

    await expect(
      injectSettingsPage(
        target({ executeJavaScript, isDestroyed: () => true }),
        "x"
      )
    ).resolves.toBe(false);
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  it("reports a rejected script without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new Error("script refused");
    const result = await injectSettingsPage(
      target({
        executeJavaScript: vi.fn<(code: string) => Promise<unknown>>(() =>
          Promise.reject(failure)
        ),
      }),
      "x"
    );

    expect(result).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "[lounge-watch] settings page injection failed",
      failure
    );

    warn.mockRestore();
  });
});
