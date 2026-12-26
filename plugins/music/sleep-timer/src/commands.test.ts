import { describe, expect, it, vi } from "vitest";

import {
  CANCEL_ACTION,
  handlePanelCommand,
  START_ACTION,
  subscribeToCommands,
} from "./commands";
import type { SleepTimerCommand } from "./commands";
import plugin from "./index";
import { createTestContext } from "./test-support";

/** Records every command a subscribed component would have received. */
const recorder = (): {
  readonly commands: readonly SleepTimerCommand[];
  readonly listener: (command: SleepTimerCommand) => void;
} => {
  const commands: SleepTimerCommand[] = [];
  return { commands, listener: (command) => commands.push(command) };
};

describe("sleep-timer panel commands", () => {
  it("publishes the requested length to the component", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const { commands, listener } = recorder();
    const release = subscribeToCommands(ctx, listener);

    handlePanelCommand(ctx, START_ACTION, 15);

    expect(commands).toStrictEqual([{ action: START_ACTION, minutes: 15 }]);

    release();
    await cleanup();
  });

  it("publishes a cancel with no value", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const { commands, listener } = recorder();
    const release = subscribeToCommands(ctx, listener);

    handlePanelCommand(ctx, CANCEL_ACTION, undefined);

    expect(commands).toStrictEqual([{ action: CANCEL_ACTION }]);

    release();
    await cleanup();
  });

  it("rejects a length outside 1..480", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    const release = subscribeToCommands(ctx, listener);

    for (const value of [0, -1, -60, 481, 1000]) {
      expect(() => {
        handlePanelCommand(ctx, START_ACTION, value);
      }).toThrow(/value must be 1\.\.480 minutes/u);
    }

    expect(listener).not.toHaveBeenCalled();

    release();
    await cleanup();
  });

  it("rejects a length that is not a number", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    const release = subscribeToCommands(ctx, listener);

    for (const value of ["15", null, undefined, Number.NaN, {}]) {
      expect(() => {
        handlePanelCommand(ctx, START_ACTION, value);
      }).toThrow(/value must be 1\.\.480 minutes/u);
    }

    expect(listener).not.toHaveBeenCalled();

    release();
    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    const release = subscribeToCommands(ctx, listener);

    expect(() => {
      handlePanelCommand(ctx, "pause", 15);
    }).toThrow(/unknown action/u);
    expect(listener).not.toHaveBeenCalled();

    release();
    await cleanup();
  });

  it("stops publishing once the component releases its subscription", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    const release = subscribeToCommands(ctx, listener);

    release();
    handlePanelCommand(ctx, START_ACTION, 15);

    expect(listener).not.toHaveBeenCalled();

    await cleanup();
  });

  it("publishes only to the context the command was aimed at", async () => {
    const mine = await createTestContext(plugin);
    const other = await createTestContext(plugin);
    const forMine = vi.fn<(...args: unknown[]) => unknown>();
    const forOther = vi.fn<(...args: unknown[]) => unknown>();
    const releaseMine = subscribeToCommands(mine.ctx, forMine);
    const releaseOther = subscribeToCommands(other.ctx, forOther);

    handlePanelCommand(mine.ctx, START_ACTION, 15);

    expect(forMine).toHaveBeenCalledExactlyOnceWith({
      action: START_ACTION,
      minutes: 15,
    });
    expect(forOther).not.toHaveBeenCalled();

    releaseMine();
    releaseOther();
    await mine.cleanup();
    await other.cleanup();
  });
});
