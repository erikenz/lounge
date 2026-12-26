import { describe, expect, it, vi } from "vitest";

import type { CountdownScheduler } from "./timer";
import {
  createCountdown,
  DEFAULT_MINUTES,
  isValidMinutes,
  MAX_MINUTES,
  MIN_MINUTES,
  minutesToMs,
} from "./timer";

/**
 * A fake clock and a fake scheduler in one object.
 *
 * `advance` moves the clock, `tick` performs the check the interval would have
 * performed; `counts` proves the countdown released its interval every time it
 * was supposed to.
 */
interface FakeClock {
  readonly now: () => number;
  readonly schedule: CountdownScheduler;
  readonly advance: (ms: number) => void;
  readonly tick: () => void;
  readonly scheduled: () => number;
  readonly stopped: () => number;
  readonly running: () => boolean;
}

const createFakeClock = (): FakeClock => {
  let clock = 0;
  let handler: (() => void) | undefined;
  const counts = { scheduled: 0, stopped: 0 };

  const schedule: CountdownScheduler = (check) => {
    counts.scheduled += 1;
    handler = check;
    return () => {
      counts.stopped += 1;
      if (handler === check) {
        handler = undefined;
      }
    };
  };

  return {
    advance: (ms) => {
      clock += ms;
    },
    now: () => clock,
    running: () => handler !== undefined,
    schedule,
    scheduled: () => counts.scheduled,
    stopped: () => counts.stopped,
    tick: () => {
      handler?.();
    },
  };
};

describe("sleep timer countdown", () => {
  it("counts down from the requested length", () => {
    const clock = createFakeClock();
    const countdown = createCountdown({
      now: clock.now,
      onExpire: vi.fn<(...args: unknown[]) => unknown>(),
      schedule: clock.schedule,
    });

    countdown.start(15);

    expect(countdown.isActive()).toBe(true);
    expect(countdown.remainingMs()).toBe(minutesToMs(15));

    clock.advance(60_000);

    expect(countdown.remainingMs()).toBe(minutesToMs(14));
  });

  it("expires exactly at the deadline, once, and resets itself", () => {
    const clock = createFakeClock();
    const onExpire = vi.fn<(...args: unknown[]) => unknown>();
    const countdown = createCountdown({
      now: clock.now,
      onExpire,
      schedule: clock.schedule,
    });

    countdown.start(1);
    clock.advance(59_999);
    clock.tick();

    expect(onExpire).not.toHaveBeenCalled();

    clock.advance(1);
    clock.tick();

    expect(onExpire).toHaveBeenCalledOnce();
    expect(countdown.isActive()).toBe(false);
    expect(countdown.remainingMs()).toBe(0);
    // The interval is gone, so a later tick cannot expire a second time.
    expect(clock.running()).toBe(false);

    clock.advance(600_000);
    clock.tick();

    expect(onExpire).toHaveBeenCalledOnce();
  });

  it("cancels without expiring", () => {
    const clock = createFakeClock();
    const onExpire = vi.fn<(...args: unknown[]) => unknown>();
    const countdown = createCountdown({
      now: clock.now,
      onExpire,
      schedule: clock.schedule,
    });

    countdown.start(1);
    countdown.cancel();

    expect(countdown.isActive()).toBe(false);
    expect(countdown.remainingMs()).toBe(0);
    expect(clock.stopped()).toBe(1);
    expect(clock.running()).toBe(false);

    clock.advance(600_000);
    clock.tick();

    expect(onExpire).not.toHaveBeenCalled();
  });

  it("restarts from the new length and releases the old interval", () => {
    const clock = createFakeClock();
    const onExpire = vi.fn<(...args: unknown[]) => unknown>();
    const countdown = createCountdown({
      now: clock.now,
      onExpire,
      schedule: clock.schedule,
    });

    countdown.start(1);
    clock.advance(30_000);
    countdown.start(30);

    expect(clock.scheduled()).toBe(2);
    expect(clock.stopped()).toBe(1);
    expect(countdown.remainingMs()).toBe(minutesToMs(30));

    // Past the first deadline, ten seconds short of the second.
    clock.advance(1_790_000);
    clock.tick();

    expect(onExpire).not.toHaveBeenCalled();

    clock.advance(10_000);
    clock.tick();

    expect(onExpire).toHaveBeenCalledOnce();
  });

  it("clears the interval when disposed", () => {
    const clock = createFakeClock();
    const countdown = createCountdown({
      now: clock.now,
      onExpire: vi.fn<(...args: unknown[]) => unknown>(),
      schedule: clock.schedule,
    });

    countdown.start(30);
    countdown.dispose();

    expect(clock.stopped()).toBe(1);
    expect(clock.running()).toBe(false);
    expect(countdown.isActive()).toBe(false);
  });

  it("rejects a length outside the range instead of setting a deadline", () => {
    const clock = createFakeClock();
    const countdown = createCountdown({
      now: clock.now,
      onExpire: vi.fn<(...args: unknown[]) => unknown>(),
      schedule: clock.schedule,
    });

    for (const minutes of [0, -1, MAX_MINUTES + 1, Number.NaN, Infinity]) {
      expect(() => {
        countdown.start(minutes);
      }).toThrow(RangeError);
    }

    expect(countdown.isActive()).toBe(false);
    expect(clock.scheduled()).toBe(0);
  });

  it("describes the range it accepts", () => {
    expect(MIN_MINUTES).toBe(1);
    expect(MAX_MINUTES).toBe(480);
    expect(DEFAULT_MINUTES).toBe(30);

    for (const value of [1, 15, 30, 480]) {
      expect(isValidMinutes(value)).toBe(true);
    }
    for (const value of [
      0,
      -1,
      481,
      Number.NaN,
      Infinity,
      "15",
      null,
      undefined,
    ]) {
      expect(isValidMinutes(value)).toBe(false);
    }
  });
});
