import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  createMainBridge,
  defineChannels,
  videoEventSchema,
} from "@lounge/ipc";
import type { InvokeHandler, IpcInvokeListener } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { SenderFrame } from "./ipc-senders";
import {
  CHANNEL_SENDER_TRUST,
  isAllowedSender,
  withSenderPolicy,
} from "./ipc-senders";

/** The renderer output directory the app ships (`out/renderer`). */
const RENDERER_ROOT = path.resolve("/app/out/renderer");
const fileUrl = (target: string): string =>
  pathToFileURL(path.resolve(target)).href;
const options = { rendererRoot: RENDERER_ROOT };

const MUSIC = "https://www.youtube.com/watch?v=1";
const LOCAL_PAGE = pathToFileURL(
  path.join(RENDERER_ROOT, "debug/index.html")
).href;
const PANEL = "data:text/html;charset=utf-8,%3Cp%3Epanel%3C%2Fp%3E";
const FOREIGN = "https://example.com/";
/** Starts with the music origin; a different origin all the same. */
const LOOKALIKE = "https://www.youtube.com.evil.test/watch?v=1";

const mainFrame = (url: string): SenderFrame => ({ isMainFrame: true, url });
const subFrame = (url: string): SenderFrame => ({ isMainFrame: false, url });

/** An invoke event as Electron shapes it: the frame is the top document. */
const event = (frame: SenderFrame) => ({
  senderFrame: { parent: null, url: frame.url },
});

/** Panel commands: the app's own overlay documents and the music page. */
const PANEL_CHANNELS = ["plugin-command"];
/** Settings dialog, update toast and video reports: the music page and nothing else. */
const MUSIC_CHANNELS = [
  "app-command",
  "plugin-page-request",
  "settings-command",
  "update-command",
  "update-toast-command",
  "video-event",
  "video-health",
];
/** The channels that accept both an overlay document and the music page. */
const LOCAL_OR_MUSIC_CHANNELS = [...PANEL_CHANNELS];

describe(isAllowedSender, () => {
  it("accepts each channel only from the document it belongs to", () => {
    for (const channel of LOCAL_OR_MUSIC_CHANNELS) {
      expect(isAllowedSender(channel, mainFrame(LOCAL_PAGE), options)).toBe(
        true
      );
      expect(isAllowedSender(channel, mainFrame(PANEL), options)).toBe(true);
      // The lyrics layer's picker writes its provider from the music page: the
      // same trust the settings dialog already holds.
      expect(isAllowedSender(channel, mainFrame(MUSIC), options)).toBe(true);
      expect(isAllowedSender(channel, mainFrame(FOREIGN), options)).toBe(false);
    }

    for (const channel of MUSIC_CHANNELS) {
      expect(isAllowedSender(channel, mainFrame(MUSIC), options)).toBe(true);
      expect(isAllowedSender(channel, mainFrame(LOCAL_PAGE), options)).toBe(
        false
      );
      expect(isAllowedSender(channel, mainFrame(PANEL), options)).toBe(false);
      expect(isAllowedSender(channel, mainFrame(FOREIGN), options)).toBe(false);
    }
  });

  it("refuses a lookalike music origin on either kind of channel", () => {
    for (const channel of [...PANEL_CHANNELS, ...MUSIC_CHANNELS]) {
      expect(isAllowedSender(channel, mainFrame(LOOKALIKE), options)).toBe(
        false
      );
    }
  });

  it("refuses a file: document outside the app's renderer output", () => {
    for (const url of [
      fileUrl("/app/out/main/index.js"),
      fileUrl("/etc/passwd"),
      fileUrl("/app/out/renderer/../../etc/passwd"),
      fileUrl("/somewhere/renderer/debug/index.html"),
      pathToFileURL(RENDERER_ROOT).href,
    ]) {
      expect(isAllowedSender("plugin-command", mainFrame(url), options)).toBe(
        false
      );
    }
  });

  it("refuses a data: document that is not an html panel", () => {
    for (const url of [
      "data:text/plain,panel",
      "data:application/pdf;base64,JVBERi0=",
    ]) {
      expect(isAllowedSender("plugin-command", mainFrame(url), options)).toBe(
        false
      );
    }
  });

  it("refuses a document nested in a frame, however trusted its URL", () => {
    for (const channel of PANEL_CHANNELS) {
      for (const url of [LOCAL_PAGE, PANEL]) {
        expect(isAllowedSender(channel, subFrame(url), options)).toBe(false);
      }
    }
    for (const channel of MUSIC_CHANNELS) {
      expect(isAllowedSender(channel, subFrame(MUSIC), options)).toBe(false);
    }
  });

  it("refuses a sender with no readable frame or URL", () => {
    for (const frame of [
      undefined,
      mainFrame(""),
      mainFrame("not a url"),
      mainFrame("about:blank"),
    ]) {
      for (const channel of [...PANEL_CHANNELS, ...MUSIC_CHANNELS]) {
        expect(isAllowedSender(channel, frame, options)).toBe(false);
      }
    }
  });

  it("refuses a channel that never declared its trust", () => {
    expect(CHANNEL_SENDER_TRUST["plugin-state"]).toBeUndefined();
    expect(isAllowedSender("plugin-state", mainFrame(MUSIC), options)).toBe(
      false
    );
    expect(
      isAllowedSender("delete-everything", mainFrame(MUSIC), options)
    ).toBe(false);
  });

  it("accepts the subscription report from any document a snapshot could reach", () => {
    const channel = "subscription-command";

    expect(isAllowedSender(channel, mainFrame(LOCAL_PAGE), options)).toBe(true);
    expect(isAllowedSender(channel, mainFrame(PANEL), options)).toBe(true);
    expect(isAllowedSender(channel, mainFrame(MUSIC), options)).toBe(true);
    // The narrowing rule never widens: a foreign document, a lookalike origin
    // and a nested frame — however trusted its URL — may not report either.
    expect(isAllowedSender(channel, mainFrame(FOREIGN), options)).toBe(false);
    expect(isAllowedSender(channel, mainFrame(LOOKALIKE), options)).toBe(false);
    expect(isAllowedSender(channel, subFrame(MUSIC), options)).toBe(false);
  });
});

describe(withSenderPolicy, () => {
  const bridgeChannels = defineChannels([
    {
      channel: "video-event",
      direction: "renderer->main",
      payload: videoEventSchema,
    },
  ]);

  const setup = () => {
    const registered = new Map<string, IpcInvokeListener>();
    const handler =
      vi.fn<InvokeHandler<(typeof bridgeChannels)["video-event"]>>();
    const bridge = createMainBridge(
      withSenderPolicy(
        {
          handle: (channel, listener) => {
            registered.set(channel, listener);
          },
        },
        options
      ),
      bridgeChannels,
      { "video-event": handler }
    );
    const listener = registered.get("video-event");

    if (listener === undefined) {
      throw new Error("the bridge did not register the channel");
    }

    return { bridge, handler, listener };
  };

  /** An invoke event as Electron shapes it: the frame is the top document. */
  const payload = { currentTime: 1, type: "play" as const };

  it("calls the payload handler for a frame the channel trusts", async () => {
    const { handler, listener } = setup();

    const invokeEvent = event(mainFrame(MUSIC));
    const result = await listener(invokeEvent, payload);

    // The payload, plus the invoke event the bridge now hands through for
    // handlers that read the sender.
    expect(handler).toHaveBeenCalledWith(payload, invokeEvent);
    expect(result).toStrictEqual({ ok: true, value: undefined });
  });

  it("rejects a foreign frame before the payload handler runs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, listener } = setup();

    const result = await listener(event(mainFrame(FOREIGN)), payload);

    expect(handler).not.toHaveBeenCalled();
    expect(result).toStrictEqual({
      error: {
        channel: "video-event",
        code: "unknown-channel",
        message: 'Channel "video-event" is not available to this sender.',
      },
      ok: false,
    });
    expect(warn).toHaveBeenCalledWith(
      "[lounge-watch] refused IPC sender",
      "video-event",
      FOREIGN
    );

    warn.mockRestore();
  });

  it("answers an invalid payload from a foreign frame as a refusal, not a validation error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, listener } = setup();

    const result = await listener(event(mainFrame(LOOKALIKE)), {
      nonsense: true,
    });

    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ error: { code: "unknown-channel" } });

    warn.mockRestore();
  });

  it("still validates the payload for a frame the channel trusts", async () => {
    const { handler, listener } = setup();

    const result = await listener(event(mainFrame(MUSIC)), { nonsense: true });

    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      error: { channel: "video-event", code: "invalid-payload" },
    });
  });

  it("rejects an event whose frame is gone or unreadable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, listener } = setup();

    const gone = await listener({ senderFrame: null }, payload);
    const unreadable = await listener(
      {
        get senderFrame(): never {
          throw new Error("frame navigated away");
        },
      },
      payload
    );

    expect(handler).not.toHaveBeenCalled();
    expect(gone).toMatchObject({ error: { code: "unknown-channel" } });
    expect(unreadable).toMatchObject({ error: { code: "unknown-channel" } });
    expect(warn).toHaveBeenCalledWith(
      "[lounge-watch] refused IPC sender",
      "video-event",
      "(no sender frame)"
    );

    warn.mockRestore();
  });

  it("rejects a data: panel iframe a page embeds", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, listener } = setup();

    const result = await listener(
      { senderFrame: { parent: {}, url: PANEL } },
      payload
    );

    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ error: { code: "unknown-channel" } });

    warn.mockRestore();
  });
});
