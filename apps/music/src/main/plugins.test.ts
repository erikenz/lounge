import type { PluginRuntime } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

// The module under test is Electron glue; only its shutdown policy is asserted
// here, and nothing in this file ever constructs a window.
vi.mock("electron", () => {
  const reason = "this test never creates a window";
  return {
    BrowserWindow: () => {
      throw new Error(reason);
    },
  };
});

const { disposePluginRuntime } = await import("./plugins");

interface RecordingRuntime {
  readonly calls: readonly string[];
  readonly runtime: PluginRuntime;
}

/**
 * A runtime that records what shutdown does to it. `dispose` is the only teardown
 * entry point shutdown may use: `disable` would drop the id from the persisted
 * enable list and lose the user's selection.
 */
const recordingRuntime = (
  options: { readonly failing?: boolean } = {}
): RecordingRuntime => {
  const calls: string[] = [];
  const runtime: PluginRuntime = {
    disable: (id: string) => {
      calls.push(`disable:${id}`);
    },
    dispose: () => {
      calls.push("dispose");
      if (options.failing === true) {
        throw new Error("Object has been destroyed");
      }
    },
    enable: () => Promise.resolve(),
    enabled: () => ["precise-volume", "volume-step"],
  };
  return { calls, runtime };
};

describe("disposePluginRuntime", () => {
  it("disposes without disabling, so the persisted enable list survives", () => {
    const recorded = recordingRuntime();

    disposePluginRuntime(recorded.runtime);

    expect(recorded.calls).toEqual(["dispose"]);
  });

  it("is best-effort: a failing dispose never throws out of shutdown", () => {
    const recorded = recordingRuntime({ failing: true });

    expect(() => disposePluginRuntime(recorded.runtime)).not.toThrow();
    expect(recorded.calls).toEqual(["dispose"]);
  });
});
