import { describe, expect, it, vi } from "vitest";

import { ensurePageUi, injectPageUi, resetPageUi } from "./page-ui";
import type { PageUiTarget } from "./page-ui";

const target = (overrides: Partial<PageUiTarget> = {}): PageUiTarget => ({
  executeJavaScript: vi.fn<(code: string) => Promise<unknown>>(() =>
    Promise.resolve()
  ),
  getURL: () => "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  isDestroyed: () => false,
  ...overrides,
});

describe(injectPageUi, () => {
  it("runs the bundle in a live YouTube document", async () => {
    const executeJavaScript = vi.fn<(code: string) => Promise<unknown>>(() =>
      Promise.resolve()
    );
    const result = await injectPageUi(
      target({ executeJavaScript }),
      "window.__ui = true"
    );

    expect(result).toBe(true);
    expect(executeJavaScript).toHaveBeenCalledWith("window.__ui = true");
  });

  it("skips destroyed documents and foreign origins", async () => {
    const executeJavaScript = vi.fn<(code: string) => Promise<unknown>>(() =>
      Promise.resolve()
    );

    await expect(
      injectPageUi(
        target({
          executeJavaScript,
          getURL: () => "https://music.youtube.com/",
        }),
        "x"
      )
    ).resolves.toBe(false);
    await expect(
      injectPageUi(
        target({
          executeJavaScript,
          getURL: () => "https://www.youtube.com/",
          isDestroyed: () => true,
        }),
        "x"
      )
    ).resolves.toBe(false);
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  it("reports a rejected script without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new Error("script refused");
    const result = await injectPageUi(
      target({
        executeJavaScript: vi.fn<(code: string) => Promise<unknown>>(() =>
          Promise.reject(failure)
        ),
      }),
      "x"
    );

    expect(result).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "[lounge-watch] page UI injection failed",
      failure
    );

    warn.mockRestore();
  });
});

describe(ensurePageUi, () => {
  it("injects once per document and resets for a new document", async () => {
    const executeJavaScript = vi.fn<(code: string) => Promise<unknown>>(() =>
      Promise.resolve()
    );
    const page = target({ executeJavaScript });

    const first = ensurePageUi(page, "window.__ui = true");
    const second = ensurePageUi(page, "window.__ui = true");

    expect(second).toBe(first);
    await expect(first).resolves.toBe(true);
    expect(executeJavaScript).toHaveBeenCalledOnce();

    resetPageUi(page);

    await expect(ensurePageUi(page, "window.__ui = true")).resolves.toBe(true);
    expect(executeJavaScript).toHaveBeenCalledTimes(2);
  });
});
