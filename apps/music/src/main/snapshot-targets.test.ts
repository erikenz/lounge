import { describe, expect, it } from "vitest";

import type { SnapshotWindowLike } from "./snapshot-targets";
import {
  isPluginStateTarget,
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

const RENDERER_ROOT = "/app/out/renderer";
const MUSIC = "https://music.youtube.com/watch?v=1";
const SETTINGS = "file:///app/out/renderer/settings/index.html";
const OVERLAY = "data:text/html;charset=utf-8,%3Cp%3Epanel%3C%2Fp%3E";
const FOREIGN_FILE = "file:///etc/passwd";
const PDF = "data:application/pdf;base64,JVBERi0=";

describe("isSnapshotTarget", () => {
  it("targets the music page, our file: pages and data: overlays", () => {
    for (const url of [MUSIC, SETTINGS, OVERLAY]) {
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
      "file:///app/out/renderer/../../etc/passwd",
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

describe("isPluginStateTarget", () => {
  it("accepts our settings document only", () => {
    expect(
      isPluginStateTarget(
        fakeWindow("settings", { url: SETTINGS }),
        RENDERER_ROOT
      )
    ).toBe(true);
  });

  it("leaves a settings window on a foreign document unselected", () => {
    for (const url of [
      "https://example.com/",
      FOREIGN_FILE,
      "file:///app/out/renderer/../../etc/passwd",
      PDF,
    ]) {
      expect(
        isPluginStateTarget(fakeWindow("settings", { url }), RENDERER_ROOT)
      ).toBe(false);
    }
  });

  it("skips a destroyed settings window or renderer", () => {
    expect(
      isPluginStateTarget(
        fakeWindow("settings", { destroyed: true, url: SETTINGS }),
        RENDERER_ROOT
      )
    ).toBe(false);
    expect(
      isPluginStateTarget(
        fakeWindow("settings", { rendererDestroyed: true, url: SETTINGS }),
        RENDERER_ROOT
      )
    ).toBe(false);
  });
});

describe("selectSnapshotTargets", () => {
  it("keeps only live windows showing one of our documents, in order", () => {
    const music = fakeWindow("music");
    const overlay = fakeWindow("overlay", { url: OVERLAY });
    const settings = fakeWindow("settings", { url: SETTINGS });
    const foreign = fakeWindow("foreign", { url: "https://example.com/" });
    const gone = fakeWindow("gone", { destroyed: true });

    expect(
      selectSnapshotTargets(
        [music, foreign, overlay, gone, settings],
        RENDERER_ROOT
      ).map((window) => window.id)
    ).toEqual(["music", "overlay", "settings"]);
  });

  it("returns nothing when no window is a target", () => {
    expect(selectSnapshotTargets([], RENDERER_ROOT)).toEqual([]);
    expect(
      selectSnapshotTargets(
        [fakeWindow("blank", { url: "about:blank" })],
        RENDERER_ROOT
      )
    ).toEqual([]);
  });
});
