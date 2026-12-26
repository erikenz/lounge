import { describe, expect, it } from "vitest";

import { startMusicSession } from "./startup-sequence";

/**
 * A recording pair of seams: what ran, in what order, plus a configurable
 * failure in the plugin startup.
 */
const createSeams = (options?: {
  readonly failPlugins?: boolean;
}): {
  readonly calls: string[];
  readonly seams: Parameters<typeof startMusicSession>[0];
} => {
  const calls: string[] = [];
  return {
    calls,
    seams: {
      loadMusicPage: async () => {
        calls.push("loadMusicPage");
        // A real load is awaited; the ordering guarantee has to hold for it.
        await Promise.resolve();
      },
      startPlugins: async () => {
        calls.push("startPlugins:begin");
        if (options?.failPlugins === true) {
          throw new Error("plugin enable failed");
        }
        // Not a single await: a real enable is several awaited steps. The
        // ordering guarantee has to hold across them.
        await Promise.resolve();
        calls.push("startPlugins:end");
      },
    },
  };
};

describe(startMusicSession, () => {
  it("starts plugins — and the request blocking they install — before the first music navigation", async () => {
    const { calls, seams } = createSeams();

    await startMusicSession(seams);

    // The persisted request-blocking rules must be registered on the session
    // before the load that could send a matching request.
    expect(calls).toStrictEqual([
      "startPlugins:begin",
      "startPlugins:end",
      "loadMusicPage",
    ]);
  });

  it("does not begin the music load when plugin startup fails", async () => {
    const { calls, seams } = createSeams({ failPlugins: true });

    await expect(startMusicSession(seams)).rejects.toThrow(
      "plugin enable failed"
    );

    // No navigation on a broken startup: `bootstrap`'s catch-all quits instead.
    expect(calls).toStrictEqual(["startPlugins:begin"]);
  });
});
