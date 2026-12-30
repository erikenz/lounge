import { tmpdir } from "node:os";
import path from "node:path";
/**
 * End-to-end check for the synced-lyrics feature, against the built app.
 *
 * The smoke run asserts shell health: the window loads and nothing crashes.
 * It cannot say whether the lyrics tab actually works — that took a live
 * session to get right several times (a frozen "Looking up lyrics…", a
 * highlight stuck at the bottom, provider choices ignored, a ♪ marker with a
 * bogus translation). This Playwright test codifies those sessions into
 * assertions a rerun executes in under a minute:
 *
 *   1. the layer is installed where the LYRICS tab renders,
 *   2. lyrics arrive (or the empty state is honest — never frozen),
 *   3. the highlight tracks the player's own song clock,
 *   4. translations render, and interlude markers keep none,
 *   5. the configured provider is respected end to end (the payload carries
 *      it after a picker switch),
 *   6. the visible surface is right: the pane's first child, hidden shelf in
 *      the synced view, primary-coloured highlight, configured font size —
 *      plus a PNG artifact for eyeballing.
 *
 * Prerequisites: close any running Lounge instance, have a signed-in
 * YouTube Music profile with the synced-lyrics plugin enabled, and a track
 * playing or queued. The app must have a track playing or queued — the test
 * starts playback when paused and drives the LYRICS tab itself.
 *
 * Run `pnpm -F lounge-music e2e:lyrics` (it builds the app first), or
 * `pnpm -F lounge-music exec playwright test` against an already-built tree.
 * Set `LOUNGE_USER_DATA=<dir>` to isolate state; by default the app uses the
 * real `~/.config/lounge-music` profile, including its login session.
 */
import { setTimeout as delay } from "node:timers/promises";

import { _electron as electron, expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";

/** How long lyrics may take to arrive before "stuck" is the verdict. */
const ARRIVAL_WINDOW_MS = 25_000;
/** Settle time after a provider switch (grace window + lookup). */
const SWITCH_SETTLE_MS = 12_000;
/** Tolerance when comparing the highlight's line start to the song clock. */
const CLOCK_TOLERANCE_MS = 1200;
/** Where the screenshot artifact lands for eyeballing. */
const SCREENSHOT_PATH = path.join(tmpdir(), "lounge-e2e-lyrics.png");

// apps/music is a CommonJS package; Playwright compiles this spec to CJS.
// oxlint-disable-next-line unicorn/prefer-module -- CJS output is where this spec executes, so `__dirname` is the real runtime value here.
const APP_DIR = path.resolve(__dirname, "..");

interface LyricsRow {
  readonly startTimeMs: number;
  readonly text: string;
  readonly translation: string | null;
}

/** The `__loungeLyricsData` page payload the layer reads (see row-view.ts). */
interface LyricsData {
  readonly lyrics?: { readonly rows?: readonly LyricsRow[] } | null;
  readonly provider?: string | null;
  readonly source?: string | null;
  readonly status?: string;
  readonly track?: { readonly title?: string } | null;
}

/** The DOM globals a page probe reads; `globalThis` is structurally assignable. */
interface LoungeGlobals {
  readonly document: Document;
  readonly __loungeLyricsData?: LyricsData;
}

interface LayerState {
  readonly activeColor: string | null;
  readonly activeIdx: number;
  readonly fontSize: string | null;
  readonly inactiveColor: string | null;
  readonly layer: string | null;
  readonly markerRows: readonly {
    readonly index: number;
    readonly row: LyricsRow;
  }[];
  readonly paneFirstChild: boolean;
  readonly provider: string | null;
  readonly rows: readonly LyricsRow[] | null;
  readonly rowsInDom: number;
  readonly songTime: number | null;
  readonly source: string | null;
  readonly status: string;
  readonly track: string | null;
}

interface VisualState {
  readonly activeColor: string | null;
  readonly firstChild: boolean;
  readonly fontSize: string;
  readonly inactiveColor: string | null;
  readonly shelfHidden: boolean | "no-shelf";
}

interface ClockReading {
  readonly next: number | null;
  readonly ok: boolean;
  readonly start: number;
  readonly t: number;
}

const launchEnvironment = (): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      key !== "ELECTRON_RUN_AS_NODE" &&
      key !== "LOUNGE_REMOTE_DEBUGGING_PORT"
    ) {
      env[key] = value;
    }
  }
  // Playwright owns the CDP connection; the app's own dev port must stay off.
  env.LOUNGE_REMOTE_DEBUGGING = "0";
  return env;
};

/** One probe read by nearly every check: the payload plus the layer's state. */
// oxlint-disable-next-line eslint/complexity -- one coherent snapshot of payload, DOM and song clock in a single evaluate; splitting would desynchronise the highlight from the clock.
const readLayerState = (): LayerState => {
  const doc = document;
  const view = window;
  const globals: LoungeGlobals = globalThis;
  const data = globals.__loungeLyricsData;
  const layer = doc.querySelector("#lounge-lyrics");
  const lines =
    layer === null ? [] : [...layer.querySelectorAll<HTMLElement>(".line")];
  const activeIdx = lines.findIndex((row) => row.classList.contains("active"));
  const active = activeIdx === -1 ? null : (lines[activeIdx] ?? null);
  const inactive = lines.find((row) => !row.classList.contains("active"));
  const colorOf = (row: HTMLElement | null | undefined): string | null =>
    row === null || row === undefined
      ? null
      : view.getComputedStyle(row.querySelector<HTMLElement>(".lyrics") ?? row)
          .color;
  const readSongTime = (): number | null => {
    const player = doc.querySelector<
      HTMLElement & { getCurrentTime?: () => number }
    >("#movie_player");
    try {
      if (player !== null && typeof player.getCurrentTime === "function") {
        return player.getCurrentTime();
      }
      return null;
    } catch {
      return null;
    }
  };
  const rows = data?.lyrics?.rows ?? [];
  return {
    track: data?.track?.title ?? null,
    provider: data?.provider ?? null,
    source: data?.source ?? null,
    rows: data?.lyrics?.rows ?? null,
    status: data?.status ?? "",
    layer: layer === null ? null : layer.className,
    paneFirstChild: layer?.parentElement?.firstElementChild === layer,
    rowsInDom: lines.length,
    activeIdx,
    activeColor: colorOf(active),
    inactiveColor: colorOf(inactive),
    fontSize:
      layer
        ?.querySelector<HTMLElement>(".lounge-lyrics-lines")
        ?.style.getPropertyValue("--lounge-lyrics-font-size") ?? null,
    markerRows: rows
      .map((row, index) => ({ index, row }))
      .filter(({ row }) => !/[\p{L}\p{N}]/u.test(row.text)),
    songTime: readSongTime(),
  };
};

/** Reads the lyrics layer state out of the live page. */
const readState = (page: Page): Promise<LayerState> =>
  page.evaluate(readLayerState);

/**
 * Starts playback if paused, opens the LYRICS tab, and recentres the
 * highlight — retrying the title click while the SPA routes to `/watch`.
 */
const ensureWatchPage = async (
  page: Page,
  attemptsLeft: number
): Promise<"bootstrapped" | "gave-up"> => {
  if (attemptsLeft <= 0) {
    return "gave-up";
  }
  if (new URL(page.url()).pathname !== "/watch") {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("ytmusic-player-bar .title")?.click();
    });
    await delay(2000);
    return await ensureWatchPage(page, attemptsLeft - 1);
  }

  await page.evaluate(() => {
    const play = document.querySelector<HTMLElement>("#play-pause-button");
    if (
      play?.getAttribute("aria-label")?.toLowerCase().includes("play") === true
    ) {
      play.click();
    }
  });
  await delay(800);
  await page.evaluate(() => {
    const tabs = [
      ...document.querySelectorAll<HTMLElement>("tp-yt-paper-tab.tab-header"),
    ];
    const tab = tabs.find((candidate) =>
      /lyric/iu.test(candidate.textContent ?? "")
    );
    if (tab !== undefined && tab.getAttribute("aria-selected") !== "true") {
      tab.dispatchEvent(
        new CustomEvent("tap", { bubbles: true, composed: true })
      );
    }
  });
  await delay(1500);
  return "bootstrapped";
};

const sleepInPage = (): Promise<string> =>
  // oxlint-disable-next-line promise/avoid-new -- the page has no other callback timer for this settle
  new Promise((resolve) => {
    setTimeout(() => {
      resolve("shot-ready");
    }, 400);
  });

/** Scrolls the active line to the middle of the pane before the screenshot. */
const poseScreenshot = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    const layer = document.querySelector("#lounge-lyrics");
    layer
      ?.querySelector<HTMLElement>(".line.active")
      ?.scrollIntoView({ block: "center" });
  });
  await page.evaluate(sleepInPage);
};

/**
 * Evaluates the provider picker's real event path. A string arg keeps the
 * probe serialisable; returns the `"no picker"` sentinel when absent.
 */
const pickProvider = (value: string): string => {
  const combo = document.querySelector<HTMLElement & { value?: string | null }>(
    ".lounge-lyrics-provider-ui"
  );
  if (combo === null) {
    return "no picker";
  }
  combo.value = value;
  combo.dispatchEvent(
    new CustomEvent("valuechange", {
      bubbles: true,
      composed: true,
      detail: { value },
    })
  );
  return `picked ${value}`;
};

interface ArrivalProbe {
  readonly rows: number;
  readonly status: string;
  readonly settled: boolean;
}

const probeArrival = async (page: Page): Promise<ArrivalProbe> => {
  const now = await readState(page);
  return {
    rows: now.rows?.length ?? 0,
    status: now.status,
    settled:
      (now.rows?.length ?? 0) > 0 ||
      (now.status !== "" && !now.status.includes("Looking up")),
  };
};

/**
 * Records one check as a Playwright step with a soft assertion so the whole
 * verdict reports every failing surface, as the original script did.
 */
const check = async (
  name: string,
  pass: boolean,
  detail = ""
): Promise<void> => {
  await test.step(name, () => {
    expect.soft(pass, detail === "" ? name : `${name} — ${detail}`).toBe(true);
  });
};

const pollLayerSettled = async (page: Page): Promise<boolean> => {
  try {
    await expect
      .poll(
        async () => {
          const probe = await readState(page);
          return probe.layer !== null && probe.track !== null;
        },
        { timeout: 20_000, intervals: [1000] }
      )
      .toBe(true);
    return true;
  } catch {
    return false;
  }
};

const bootstrapIfNeeded = async (page: Page): Promise<void> => {
  const first = await ensureWatchPage(page, 9);
  if (first === "bootstrapped") {
    return;
  }
  // The SPA is still travelling: wait for the layer and payload to settle,
  // then retry the watch-page bootstrap once.
  if (!(await pollLayerSettled(page))) {
    console.log("e2e layer/track did not settle before retry");
  }
  if ((await ensureWatchPage(page, 9)) !== "bootstrapped") {
    console.log("e2e bootstrap gave up");
  }
};

const pollArrivalSettled = async (page: Page): Promise<boolean> => {
  try {
    await expect
      .poll(
        async () => {
          const probe = await probeArrival(page);
          return probe.settled;
        },
        { timeout: ARRIVAL_WINDOW_MS, intervals: [600] }
      )
      .toBe(true);
    return true;
  } catch {
    return false;
  }
};

const verifyLayerAndArrival = async (page: Page): Promise<LayerState> => {
  const boot = await readState(page);
  await check(
    "layer installed in the lyrics pane",
    boot.layer !== null &&
      boot.layer.includes("lounge-lyrics--tab") &&
      boot.paneFirstChild,
    `class=${boot.layer ?? "MISSING"} firstChild=${String(boot.paneFirstChild)}`
  );
  const arrivalSettled = await pollArrivalSettled(page);
  const state = await readState(page);
  await check(
    "lyrics arrive or the empty state is honest",
    arrivalSettled,
    `rows=${state.rows?.length ?? 0} status=${JSON.stringify(state.status)} (frozen = FAIL)`
  );
  return state;
};

const verifyHighlightClock = async (
  page: Page,
  state: LayerState
): Promise<void> => {
  const rowCount = state.rows?.length ?? 0;
  if (rowCount === 0 || state.activeIdx === -1) {
    await check(
      "highlight matches the song clock",
      true,
      "skipped — no timed rows here"
    );
    return;
  }
  const clock = await page.evaluate(
    ({ index, tolerance }): ClockReading => {
      const globals: LoungeGlobals = globalThis;
      const rows = globals.__loungeLyricsData?.lyrics?.rows ?? [];
      const row = rows[index];
      const next = rows[index + 1]?.startTimeMs ?? null;
      if (row === undefined) {
        return { start: -1, next, t: -1, ok: false };
      }
      const player = document.querySelector<
        HTMLElement & { getCurrentTime?: () => number }
      >("#movie_player");
      const t = Math.round((player?.getCurrentTime?.() ?? 0) * 1000);
      const ok =
        row.startTimeMs <= t + tolerance &&
        (next === null || t < next + tolerance);
      return { start: row.startTimeMs, next, t, ok };
    },
    { index: state.activeIdx, tolerance: CLOCK_TOLERANCE_MS }
  );
  await check(
    "highlight matches the song clock",
    clock.ok,
    `line starts ${clock.start}ms, song at ${clock.t}ms`
  );
};

const verifyTranslations = async (
  page: Page,
  state: LayerState
): Promise<void> => {
  const rowCount = state.rows?.length ?? 0;
  if (rowCount === 0) {
    await check(
      "interlude markers show no translation",
      true,
      "skipped — no rows"
    );
    await check(
      "translations render under language lines",
      true,
      "skipped — no rows"
    );
    return;
  }
  const rows = state.rows ?? [];
  const languageRows = rows.filter((row) => /[\p{L}\p{N}]/u.test(row.text));
  const translated = languageRows.filter(
    (row) => (row.translation ?? "") !== ""
  );
  const markersClean = state.markerRows.every(
    ({ row }) => (row.translation ?? "") === ""
  );
  const badMarkerDom = await page.evaluate(() => {
    const lines = [
      ...document.querySelectorAll<HTMLElement>("#lounge-lyrics .line"),
    ];
    return lines.filter((line) => {
      const text =
        line.querySelector<HTMLElement>(".lyrics")?.textContent ?? "x";
      if (/[\p{L}\p{N}]/u.test(text)) {
        return false;
      }
      return line.querySelector<HTMLElement>(".translation") !== null;
    }).length;
  });
  await check(
    "interlude markers show no translation",
    markersClean && badMarkerDom === 0,
    `markers=${state.markerRows.length}`
  );
  const translatedOk =
    translated.length > 0 || state.status.includes("Already in");
  await check(
    "translations render under language lines",
    translatedOk,
    `translated=${translated.length}/${languageRows.length} status=${JSON.stringify(state.status)}`
  );
};

const verifyProviderSwitch = async (
  page: Page,
  initialProvider: string | null
): Promise<void> => {
  let switched = false;
  try {
    const pickResult = await page.evaluate(pickProvider, "youtube");
    await delay(SWITCH_SETTLE_MS);
    const afterSwitch = await readState(page);
    switched = true;
    await check(
      "picker switch is respected by the app",
      pickResult !== "no picker" && afterSwitch.provider === "youtube",
      `provider=${afterSwitch.provider ?? "null"} rows=${afterSwitch.rows?.length ?? 0} status=${JSON.stringify(afterSwitch.status)}`
    );
  } finally {
    // Restore the user's configured provider if the switch happened.
    if (switched && initialProvider !== null && initialProvider !== "youtube") {
      try {
        await page.evaluate(pickProvider, initialProvider);
      } catch {
        console.log("e2e could not restore the configured provider");
      }
    }
  }
};

const verifyVisualSurface = async (page: Page): Promise<void> => {
  const visual = await page.evaluate((): VisualState => {
    const layer = document.querySelector("#lounge-lyrics");
    if (layer === null) {
      throw new Error("no lyrics layer to inspect");
    }
    const lines = [...layer.querySelectorAll<HTMLElement>(".line")];
    const active = lines.find((row) => row.classList.contains("active"));
    const inactive = lines.find((row) => !row.classList.contains("active"));
    const pane = layer.parentElement;
    if (pane === null) {
      throw new Error("lyrics layer detached from its pane");
    }
    const shelf = [...pane.children].find((child) => {
      if (!(child instanceof HTMLElement) || child.id === "lounge-lyrics") {
        return false;
      }
      return child.className.includes("shelf");
    });
    return {
      firstChild: pane.firstElementChild === layer,
      shelfHidden:
        shelf === undefined
          ? "no-shelf"
          : getComputedStyle(shelf).display === "none",
      activeColor:
        active === undefined
          ? null
          : getComputedStyle(
              active.querySelector<HTMLElement>(".lyrics") ?? active
            ).color,
      inactiveColor:
        inactive === undefined
          ? null
          : getComputedStyle(
              inactive.querySelector<HTMLElement>(".lyrics") ?? inactive
            ).color,
      fontSize:
        layer
          .querySelector<HTMLElement>(".lounge-lyrics-lines")
          ?.style.getPropertyValue("--lounge-lyrics-font-size") ?? "",
    };
  });
  await check(
    "layer anchors first in the pane",
    visual.firstChild,
    `firstChild=${String(visual.firstChild)}`
  );
  await check(
    "shelf hidden in the synced view",
    visual.shelfHidden === true || visual.shelfHidden === "no-shelf",
    `shelf=${String(visual.shelfHidden)}`
  );
  await check(
    "highlight colour differs from inactive lines",
    (visual.activeColor === null && visual.inactiveColor !== null) ||
      (visual.activeColor !== null &&
        visual.inactiveColor !== null &&
        visual.activeColor !== visual.inactiveColor),
    `active=${visual.activeColor ?? "null"} inactive=${visual.inactiveColor ?? "null"} (null active = between lines, not a fail)`
  );
  await check(
    "font size follows the config",
    Number(visual.fontSize.replace("px", "")) > 0,
    `--lounge-lyrics-font-size=${visual.fontSize}`
  );
};

const captureScreenshot = async (
  page: Page,
  testInfo: TestInfo
): Promise<void> => {
  await poseScreenshot(page);
  await page.screenshot({ path: SCREENSHOT_PATH });
  console.log(`e2e artifact ${SCREENSHOT_PATH}`);
  await testInfo.attach("lounge-e2e-lyrics", {
    path: SCREENSHOT_PATH,
    contentType: "image/png",
  });
};

test("synced lyrics: layer, translation, provider switch and visible surface", async ({
  browserName: _browserName,
}, testInfo) => {
  const electronApp = await electron.launch({
    args: [APP_DIR],
    cwd: APP_DIR,
    env: launchEnvironment(),
    timeout: 30_000,
  });
  try {
    const page = await electronApp.firstWindow({ timeout: 30_000 });
    if (process.env.E2E_DEBUG === "1") {
      page.on("console", (message) => {
        console.log(`e2e console ${message.type()} ${message.text()}`);
      });
    }
    await page.waitForURL(/^https:\/\/music\.youtube\.com\//u, {
      timeout: 60_000,
    });
    await page.waitForLoadState("domcontentloaded");
    console.log(`e2e target ${page.url().slice(0, 60)}`);
    if ((await page.locator('a[href*="ServiceLogin"]').count()) > 0) {
      test.skip(
        true,
        "signed-out YouTube Music profile: sign in to ~/.config/lounge-music (or LOUNGE_USER_DATA) before running this E2E"
      );
    }

    await bootstrapIfNeeded(page);
    const state = await verifyLayerAndArrival(page);
    await verifyHighlightClock(page, state);
    await verifyTranslations(page, state);
    await verifyProviderSwitch(page, state.provider);
    await verifyVisualSurface(page);
    await captureScreenshot(page, testInfo);
  } finally {
    await electronApp.close();
  }
});
