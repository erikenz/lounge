/* oxlint-disable eslint/no-new-func, typescript/no-implied-eval -- these tests execute the serialized page script to verify its runtime behavior. */
import { describe, expect, it } from "vitest";

import {
  renderTogetherPageScript,
  renderTogetherTeardownScript,
} from "./page-script";

describe("together page script", () => {
  it("is valid JavaScript with and without a target", () => {
    for (const script of [
      renderTogetherPageScript(),
      renderTogetherPageScript("dQw4w9WgXcQ"),
      renderTogetherTeardownScript(),
    ]) {
      expect(() => new Function(script)).not.toThrow();
    }

    expect(renderTogetherPageScript("dQw4w9WgXcQ")).toContain("dQw4w9WgXcQ");
    expect(renderTogetherPageScript("dQw4w9WgXcQ")).toContain("page-ended");
    expect(renderTogetherPageScript("dQw4w9WgXcQ")).toContain("/watch?v=");
  });

  it("navigates only when the target is not already loaded", () => {
    const navigations: string[] = [];
    const listeners: (() => void)[] = [];
    const fakeWindow = {};
    const fakeDocument = {
      addEventListener: (_event: string, listener: () => void): void => {
        listeners.push(listener);
      },
      removeEventListener: (): void => undefined,
    };
    const fakeLocation = {
      assign: (url: string): void => {
        navigations.push(url);
      },
      hostname: "music.youtube.com",
      pathname: "/watch",
      search: "?v=dQw4w9WgXcQ",
    };
    class FakeURLSearchParams {
      readonly #query: string;

      constructor(query: string) {
        this.#query = query;
      }

      get(key: string): string | null {
        return key === "v" ? this.#query.replace("?v=", "") : null;
      }
    }
    const run = new Function(
      "window",
      "document",
      "location",
      "URLSearchParams",
      renderTogetherPageScript("dQw4w9WgXcQ")
    ) as (
      window: unknown,
      document: unknown,
      location: unknown,
      search: unknown
    ) => void;
    run(fakeWindow, fakeDocument, fakeLocation, FakeURLSearchParams);

    expect(navigations).toStrictEqual([]);
    expect(listeners).toHaveLength(1);

    const otherLocation = { ...fakeLocation, search: "?v=other" };
    run({}, fakeDocument, otherLocation, FakeURLSearchParams);

    expect(navigations).toStrictEqual([
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
    ]);
  });
});
