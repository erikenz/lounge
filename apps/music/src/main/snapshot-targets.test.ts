import path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import type { SnapshotWindowLike } from "./snapshot-targets";
import {
  isMusicWindowTarget,
  isSnapshotTarget,
  selectSnapshotTargets,
} from "./snapshot-targets";

type FakeWindow = SnapshotWindowLike & { readonly id: string };

const fakeWindow = (
  id: string,
  options: {
    readonly destroyed?: boolean;
    readonly rendererDestroyed?: boolean;
    readonly url?: string;
  } = {}
): FakeWindow => ({
  id,
  isDestroyed: () => options.destroyed ?? false,
  webContents: {
    getURL: () => options.url ?? "https://music.youtube.com/watch?v=1",
    isDestroyed: () => options.rendererDestroyed ?? false,
    // The interface grew for the push helpers; targeting itself never calls
    // these, so the fakes only need to satisfy the shape.
    on: () => null,
    send: () => null,
  },
});

const RENDERER_ROOT = path.resolve("/app/out/renderer");
const fileUrl = (target: string): string =>
  pathToFileURL(path.resolve(target)).href;
const MUSIC = "https://music.youtube.com/watch?v=1";
const DEBUG_PAGE = fileUrl("/app/out/renderer/debug/index.html");
const OVERLAY = "data:text/html;charset=utf-8,%3Cp%3Epanel%3C%2Fp%3E";
const FOREIGN_FILE = fileUrl("/etc/passwd");
const ESCAPED_FILE = fileUrl("/app/out/renderer/../../etc/passwd");
const PDF = "data:application/pdf;base64,JVBERi0=";

describe(isSnapshotTarget, () => {
  it("targets the music page, our file: pages and data: overlays", () => {
    for (const url of [MUSIC, DEBUG_PAGE, OVERLAY]) {
      expect(isSnapshotTarget(fakeWindow("w", { url }), RENDERER_ROOT)).toBe(
        true
      );
    }
  });

  it("never targets a document that is not ours", () => {
    for (const url of [
      "",
      "about:blank",
      "https://example.com/",
      "https://music.youtube.com.evil.test/watch?v=1",
      FOREIGN_FILE,
      ESCAPED_FILE,
      PDF,
    ]) {
      expect(isSnapshotTarget(fakeWindow("w", { url }), RENDERER_ROOT)).toBe(
        false
      );
    }
  });

  it("skips a destroyed window or a destroyed renderer", () => {
    expect(
      isSnapshotTarget(fakeWindow("w", { destroyed: true }), RENDERER_ROOT)
    ).toBe(false);
    expect(
      isSnapshotTarget(
        fakeWindow("w", { rendererDestroyed: true }),
        RENDERER_ROOT
      )
    ).toBe(false);
  });
});

describe(isMusicWindowTarget, () => {
  it("accepts only the music page", () => {
    expect(isMusicWindowTarget(fakeWindow("music"))).toBe(true);
    expect(isMusicWindowTarget(fakeWindow("music", { url: MUSIC }))).toBe(true);
  });

  it("refuses our local documents, overlays, lookalikes and foreign pages", () => {
    for (const url of [
      DEBUG_PAGE,
      OVERLAY,
      "https://music.youtube.com.evil.test/watch?v=1",
      "https://example.com/",
      FOREIGN_FILE,
      ESCAPED_FILE,
      PDF,
      "about:blank",
      "",
    ]) {
      expect(isMusicWindowTarget(fakeWindow("w", { url }))).toBe(false);
    }
  });

  it("skips a destroyed window or a destroyed renderer", () => {
    expect(isMusicWindowTarget(fakeWindow("music", { destroyed: true }))).toBe(
      false
    );
    expect(
      isMusicWindowTarget(fakeWindow("music", { rendererDestroyed: true }))
    ).toBe(false);
  });
});

describe(selectSnapshotTargets, () => {
  it("keeps only live windows showing one of our documents, in order", () => {
    const music = fakeWindow("music");
    const overlay = fakeWindow("overlay", { url: OVERLAY });
    const debug = fakeWindow("debug", { url: DEBUG_PAGE });
    const foreign = fakeWindow("foreign", { url: "https://example.com/" });
    const gone = fakeWindow("gone", { destroyed: true });

    expect(
      selectSnapshotTargets(
        [music, foreign, overlay, gone, debug],
        RENDERER_ROOT
      ).map((window) => window.id)
    ).toStrictEqual(["music", "overlay", "debug"]);
  });

  it("returns nothing when no window is a target", () => {
    expect(selectSnapshotTargets([], RENDERER_ROOT)).toStrictEqual([]);
    expect(
      selectSnapshotTargets(
        [fakeWindow("blank", { url: "about:blank" })],
        RENDERER_ROOT
      )
    ).toStrictEqual([]);
  });
});
