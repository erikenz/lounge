import type { MainBridge } from "@lounge/ipc";
import { createFailure } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { WatchChannels } from "../../shared/channels";
import type { TransportWindowLike } from "./transport";
import { isTransportTarget, sendTransportCommand } from "./transport";

/** A window stand-in: only the guard inputs and `send` are observable. */
const fakeWindow = (
  options: {
    readonly destroyed?: boolean;
    readonly rendererDestroyed?: boolean;
    readonly url?: string;
  } = {}
): TransportWindowLike & { readonly sent: unknown[] } => {
  const sent: unknown[] = [];
  return {
    isDestroyed: () => options.destroyed ?? false,
    sent,
    webContents: {
      getURL: () => options.url ?? "https://www.youtube.com/watch?v=1",
      isDestroyed: () => options.rendererDestroyed ?? false,
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  };
};

const fakeBridge = (
  result: ReturnType<MainBridge<WatchChannels>["send"]>
): Pick<MainBridge<WatchChannels>, "send"> & {
  readonly calls: unknown[];
} => {
  const calls: unknown[] = [];
  return {
    calls,
    send: (target, channel, payload) => {
      calls.push({ channel, payload });
      if (result.ok) {
        // Same delegation the real bridge performs on an accepted payload.
        target.send(channel, payload);
      }
      return result;
    },
  };
};

/** The bridge answer for a payload it accepted. */
const accepted: ReturnType<MainBridge<WatchChannels>["send"]> = {
  ok: true,
  value: undefined,
};

describe(isTransportTarget, () => {
  it("targets a live window showing the music page", () => {
    expect(isTransportTarget(fakeWindow())).toBe(true);
    expect(
      isTransportTarget(fakeWindow({ url: "https://www.youtube.com/" }))
    ).toBe(true);
  });

  it("refuses a lookalike origin that merely starts with the music origin", () => {
    expect(
      isTransportTarget(
        fakeWindow({ url: "https://www.youtube.com.evil.test/watch?v=1" })
      )
    ).toBe(false);
  });

  it("refuses another origin, our local pages and an unparseable URL", () => {
    for (const url of [
      "https://example.com/",
      "https://www.youtube.com.evil.test/watch?v=1",
      "file:///app/out/renderer/debug/index.html",
      "data:text/html,panel",
      "about:blank",
      "",
    ]) {
      expect(isTransportTarget(fakeWindow({ url }))).toBe(false);
    }
  });

  it("refuses a destroyed window or a destroyed renderer", () => {
    expect(isTransportTarget(fakeWindow({ destroyed: true }))).toBe(false);
    expect(isTransportTarget(fakeWindow({ rendererDestroyed: true }))).toBe(
      false
    );
  });
});

describe(sendTransportCommand, () => {
  it("sends one typed transport command to the music window", () => {
    const window = fakeWindow();
    const bridge = fakeBridge(accepted);

    const delivered = sendTransportCommand(bridge, [window], "next");

    expect(delivered).toBe(1);
    expect(bridge.calls).toStrictEqual([
      { channel: "transport-command", payload: { action: "next" } },
    ]);
    expect(window.sent).toHaveLength(1);
  });

  it("never targets a window that is not the music page", () => {
    const bridge = fakeBridge(accepted);
    const overlay = fakeWindow({ url: "data:text/html,<p>panel</p>" });
    const settings = fakeWindow({
      url: "file:///app/out/renderer/debug/index.html",
    });

    const delivered = sendTransportCommand(bridge, [overlay, settings], "play");

    expect(delivered).toBe(0);
    expect(bridge.calls).toStrictEqual([]);
    expect(overlay.sent).toHaveLength(0);
    expect(settings.sent).toHaveLength(0);
  });

  it("skips a destroyed window instead of throwing on the quit path", () => {
    const bridge = fakeBridge(accepted);
    const destroyed = fakeWindow({ destroyed: true });
    const goneRenderer = fakeWindow({ rendererDestroyed: true });

    const delivered = sendTransportCommand(
      bridge,
      [destroyed, goneRenderer],
      "pause"
    );

    expect(delivered).toBe(0);
    expect(bridge.calls).toStrictEqual([]);
  });

  it("warns and keeps going when the bridge rejects a payload", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bridge = fakeBridge({
      error: createFailure(
        "invalid-payload",
        "transport-command",
        'Payload for "transport-command" failed validation.'
      ),
      ok: false,
    });

    const delivered = sendTransportCommand(bridge, [fakeWindow()], "previous");

    expect(delivered).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      "[lounge-watch] transport command rejected",
      "invalid-payload",
      'Payload for "transport-command" failed validation.'
    );

    warn.mockRestore();
  });
});
