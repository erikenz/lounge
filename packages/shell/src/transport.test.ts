import type { TransportCommand } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { TransportVideoTarget } from "./transport";
import { applyTransportCommand } from "./transport";

const createWarn = () => vi.fn<(message: string) => void>();

/** A "page" whose media session answers for the actions it was given. */
const createPage = (handled: readonly string[] = []) => {
  const actions: string[] = [];
  return {
    actions,
    page: (action: string) => {
      actions.push(action);
      return handled.includes(action);
    },
  };
};

/** A video element stand-in plus the two standard methods the fallback calls. */
const fakeVideo = (
  overrides: Partial<TransportVideoTarget> = {}
): {
  readonly pause: ReturnType<typeof vi.fn>;
  readonly play: ReturnType<typeof vi.fn>;
  readonly video: TransportVideoTarget;
} => {
  const play = vi.fn<(...args: unknown[]) => unknown>((): unknown => undefined);
  const pause = vi.fn<(...args: unknown[]) => unknown>(
    (): unknown => undefined
  );
  return { pause, play, video: { pause, play, ...overrides } };
};

describe(applyTransportCommand, () => {
  it("routes play and pause to the page's own handler", () => {
    const { actions, page } = createPage(["play"]);
    const { play, video } = fakeVideo();

    applyTransportCommand({ action: "play" }, { page, video }, createWarn());

    expect(actions).toStrictEqual(["play"]);
    expect(play).not.toHaveBeenCalled();
  });

  it("maps next/previous onto the page's track actions", () => {
    const { actions, page } = createPage(["nexttrack", "previoustrack"]);
    const { video } = fakeVideo();
    const warn = createWarn();

    applyTransportCommand({ action: "next" }, { page, video }, warn);
    applyTransportCommand({ action: "previous" }, { page, video }, warn);

    expect(actions).toStrictEqual(["nexttrack", "previoustrack"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the element methods for play/pause", () => {
    const page = createPage();
    const { pause, play, video } = fakeVideo();
    const warn = createWarn();

    applyTransportCommand({ action: "play" }, { page: page.page, video }, warn);
    applyTransportCommand(
      { action: "pause" },
      { page: page.page, video },
      warn
    );

    expect(play).toHaveBeenCalledOnce();
    expect(pause).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it("uses the element when no page bridge was installed at all", () => {
    const { play, video } = fakeVideo();

    applyTransportCommand(
      { action: "play" },
      { page: null, video },
      createWarn()
    );

    expect(play).toHaveBeenCalledOnce();
  });

  it("reports next/previous as unavailable when the page has no handler", () => {
    const { page } = createPage();
    const { pause, play, video } = fakeVideo();
    const warn = createWarn();

    for (const command of [
      { action: "next" },
      { action: "previous" },
    ] satisfies TransportCommand[]) {
      applyTransportCommand(command, { page, video }, warn);
    }

    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'transport "next" unavailable: the page registered no media-session handler'
    );
  });

  it("drops play/pause when no video element is hooked", () => {
    const warn = createWarn();

    applyTransportCommand(
      { action: "play" },
      { page: null, video: null },
      warn
    );

    expect(warn).toHaveBeenCalledWith(
      'no video element hooked; dropped "play" transport command'
    );
  });

  it("turns a refused play() into a warning, never an unhandled rejection", async () => {
    const warn = createWarn();
    const { video } = fakeVideo({
      play: () => Promise.reject(new Error("blocked")),
    });

    applyTransportCommand({ action: "play" }, { page: null, video }, warn);

    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith('the page refused "play"');
  });
});
