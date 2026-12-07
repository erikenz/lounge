import type { LoungeChannels, MainBridge } from "@lounge/ipc";
import { createFailure } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { TransportWindowLike } from "./transport";
import { sendTransportCommand } from "./transport";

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
      getURL: () => options.url ?? "https://music.youtube.com/watch?v=1",
      isDestroyed: () => options.rendererDestroyed ?? false,
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload });
      },
    },
  };
};

const fakeBridge = (
  result: ReturnType<MainBridge<LoungeChannels>["send"]>
): Pick<MainBridge<LoungeChannels>, "send"> & {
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
const accepted: ReturnType<MainBridge<LoungeChannels>["send"]> = {
  ok: true,
  value: undefined,
};

describe("sendTransportCommand", () => {
  it("sends one typed transport command to the music window", () => {
    const window = fakeWindow();
    const bridge = fakeBridge(accepted);

    const delivered = sendTransportCommand(bridge, [window], "next");

    expect(delivered).toBe(1);
    expect(bridge.calls).toEqual([
      { channel: "transport-command", payload: { action: "next" } },
    ]);
    expect(window.sent).toHaveLength(1);
  });

  it("never targets a window that is not the music page", () => {
    const bridge = fakeBridge(accepted);
    const overlay = fakeWindow({ url: "data:text/html,<p>panel</p>" });
    const settings = fakeWindow({
      url: "file:///app/out/renderer/settings/index.html",
    });

    const delivered = sendTransportCommand(bridge, [overlay, settings], "play");

    expect(delivered).toBe(0);
    expect(bridge.calls).toEqual([]);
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
    expect(bridge.calls).toEqual([]);
  });

  it("warns and keeps going when the bridge rejects a payload", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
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
      "[lounge-music] transport command rejected",
      "invalid-payload",
      'Payload for "transport-command" failed validation.'
    );
    warn.mockRestore();
  });
});
