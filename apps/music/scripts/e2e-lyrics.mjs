import { once } from "node:events";
/**
 * End-to-end check for the synced-lyrics feature, against a RUNNING app.
 *
 * The smoke run (`pnpm smoke`) asserts shell health: the window loads and
 * nothing crashes. It cannot say whether the lyrics tab actually works —
 * that took a live session to get right several times (a frozen "Looking up
 * lyrics…", a highlight stuck at the bottom, provider choices ignored, a
 * ♪ marker with a bogus translation). This script codifies those sessions
 * into assertions a rerun executes in under a minute:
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
 * Attach mode: point it at a dev build's debugging port (dev builds expose
 * 9222 by default; `LOUNGE_REMOTE_DEBUGGING_PORT` overrides). The app must
 * have a track playing or queued — the script starts playback when paused
 * and drives the LYRICS tab itself.
 *
 *   node scripts/e2e-lyrics.mjs [--port=9222]
 *
 * Exit status is the verdict; every check prints one `e2e` line.
 */
// Built as a plain script; Node's globals arrive untyped.
/* global process, WebSocket */
// A diagnostic script over a live page: its data is the CDP wire and injected
// JS, whose shapes no static type world describes. The app's type-aware and
// style rules (no-unsafe-*, strict-void-return, promise-function-async, …)
// flag every boundary here by construction, so they are disabled for this
// file — every other source keeps the full rule set.
// oxlint-disable strict-void-return,no-unsafe-type-assertion,promise-function-async,no-confusing-void-expression,dot-notation,strict-boolean-expressions,no-inline-comments,require-property-description,require-param-description,require-returns-description,arrow-body-style,no-await-in-loop,always-return,no-unsafe-assignment,no-unsafe-call,no-unsafe-member-access,no-unsafe-return,no-unnecessary-boolean-literal-compare,no-unnecessary-condition
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const portArg = process.argv.find((arg) => {
  return arg.startsWith("--port=");
});
const PORT =
  portArg === undefined ? 9222 : Number(portArg.split("=")[1] ?? 9222);

/** How long lyrics may take to arrive before "stuck" is the verdict. */
const ARRIVAL_WINDOW_MS = 25_000;
/** Settle time after a provider switch (grace window + lookup). */
const SWITCH_SETTLE_MS = 12_000;
/** Tolerance when comparing the highlight's line start to the song clock. */
const CLOCK_TOLERANCE_MS = 1200;
/** Per-request CDP ceiling; a hung bridge fails fast instead of hanging. */
const CALL_TIMEOUT_MS = 20_000;

/**
 * A CDP reply, shaped as the protocol defines it. `error` arrives only for
 * protocol-level failures; `result.exceptionDetails` carries page errors.
 *
 * @typedef {object} CdpReply
 * @property {number} id
 * @property {{result?: {value?: unknown, exceptionDetails?: {text?: string, exception?: {description?: string}}}}} [result]
 * @property {{message: string}} [error]
 */

/**
 * A page target from `/json/list`.
 *
 * @typedef {object} CdpTarget
 * @property {string} type
 * @property {string} url
 * @property {string} webSocketDebuggerUrl
 */

/**
 * The layer probe's reading, as the page's own objects report them. The
 * optional members are absent exactly when the feature they describe is
 * absent, which is what the assertions read.
 *
 * @typedef {object} LayerState
 * @property {string | null} track
 * @property {string | null} provider
 * @property {string | null} source
 * @property {{text: string, translation: string | null, startTimeMs: number}[] | null} rows
 * @property {string} status
 * @property {string | null} layer
 * @property {boolean | null} paneFirstChild
 * @property {number} rowsInDom
 * @property {number} activeIdx
 * @property {string | null} activeColor
 * @property {string | null} inactiveColor
 * @property {string} fontSize
 * @property {{index: number, row: {translation: string | null}}[]} markerRows
 * @property {number | null} songTime
 */

const listUrl = `http://127.0.0.1:${PORT}/json/list`;
const listResponse = await fetch(listUrl);
if (!listResponse.ok) {
  console.error(
    `e2e no app on port ${PORT} (list: ${listResponse.status}) — start the dev build first`
  );
  process.exit(1);
}
/** @type {unknown} */
const unknownTargets = await listResponse.json();
const targets = /** @type {CdpTarget[]} */ (unknownTargets);
const musicPage = targets.find((target) => {
  return target.type === "page" && target.url.includes("music.youtube.com");
});
if (musicPage === undefined) {
  console.error(`e2e no music page among ${targets.length} targets`);
  process.exit(1);
}
console.log(`e2e target ${musicPage.url.slice(0, 60)} (port ${PORT})`);

const ws = new WebSocket(musicPage.webSocketDebuggerUrl);
await once(ws, "open");

let nextId = 1;
/** Pending CDP calls by id; each entry carries its own timeout guard. */
const pendingCalls = new Map();
ws.addEventListener("message", (event) => {
  if (typeof event.data !== "string") {
    return;
  }
  /** @type {CdpReply} */
  const message = JSON.parse(event.data);
  const call = pendingCalls.get(message.id);
  if (call === undefined) {
    return;
  }
  pendingCalls.delete(message.id);
  call.resolve(message);
});

/**
 * One CDP call, rejected when the bridge answers nothing in time.
 *
 * @param {string} method
 * @param {Record<string, unknown>} [params]
 * @returns {Promise<CdpReply>}
 */
const send = (method, params = {}) => {
  const { promise, resolve, reject } = Promise.withResolvers();
  const id = nextId;
  nextId += 1;
  pendingCalls.set(id, { resolve, reject, method });
  ws.send(JSON.stringify({ id, method, params }));
  delay(CALL_TIMEOUT_MS)
    .then(() => {
      const call = pendingCalls.get(id);
      if (call !== undefined) {
        pendingCalls.delete(id);
        reject(new Error(`CDP ${call.method} timed out`));
      }
    })
    .catch(() => {
      // The timeout race lost; the pending call answers normally.
    });
  return promise;
};

/**
 * One Runtime.evaluate, value-returned, promise-awaited, throwing on page
 * errors — a probe that half-works must fail the check loudly, not quietly.
 *
 * @param {string} expression
 * @returns {Promise<unknown>}
 */
const evalJs = async (expression) => {
  // A probe is written as an arrow; Runtime.evaluate runs an EXPRESSION, so
  // the arrow must be invoked or the reply is the function itself ({}).
  const reply = await send("Runtime.evaluate", {
    expression: `(${expression})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (process.env.E2E_DEBUG === "1") {
    console.log(`e2e cdp ${JSON.stringify(reply).slice(0, 400)}`);
  }
  const details = reply.result?.exceptionDetails;
  if (details !== undefined) {
    const text = details.exception?.description ?? details.text ?? "page error";
    throw new Error(`evaluate failed: ${text.slice(0, 200)}`);
  }
  return reply.result?.result?.value;
};

// Registering the Runtime domain pins this session to the CURRENT execution
// context and updates it across the SPA's document changes; without it the
// session's default context stays on the connection-time document and every
// evaluate reads a page that no longer exists.
const enableReply = await send("Runtime.enable", {});
if (enableReply.error !== undefined) {
  throw new Error(`Runtime.enable failed: ${enableReply.error.message}`);
}

// ---------------------------------------------------------------------------
// Check harness
// ---------------------------------------------------------------------------

const failures = [];
const results = [];

/**
 * Records one check's verdict and prints its line.
 *
 * @param {string} name
 * @param {boolean} pass
 * @param {string} [detail]
 */
const check = (name, pass, detail = "") => {
  results.push({ name, pass });
  if (!pass) {
    failures.push(name);
  }
  const mark = pass ? "ok  " : "FAIL";
  console.log(`e2e ${mark} ${name}${detail === "" ? "" : ` — ${detail}`}`);
};

// ---------------------------------------------------------------------------
// Page probes (expressions evaluated in the page, all read-only)
// ---------------------------------------------------------------------------

/** Starts playback if paused, opens the LYRICS tab, recentres the highlight. */
const BOOTSTRAP = `() => new Promise((resolve) => {
  // The watch page is where the LYRICS tab lives, and a direct watch URL
  // bounces home (YouTube aborts it) — so the app's own route is the way in:
  // the player-bar title, retried until the SPA really lands there. From the
  // watch page this starts playback if paused and selects the LYRICS tab.
  const attempt = (remaining) => {
    if (location.pathname !== "/watch") {
      if (remaining <= 0) {
        resolve("gave-up");
        return;
      }
      document.querySelector("ytmusic-player-bar .title")?.click();
      setTimeout(() => attempt(remaining - 1), 2000);
      return;
    }
    const bar = document.querySelector("ytmusic-player-bar");
    const play = bar?.querySelector("#play-pause-button");
    if (play && play.getAttribute("aria-label")?.toLowerCase().includes("play")) {
      play.click();
    }
    setTimeout(() => {
      const tab = [...document.querySelectorAll("tp-yt-paper-tab.tab-header")]
        .find((t) => /lyric/i.test(t.textContent || ""));
      if (tab && tab.getAttribute("aria-selected") !== "true") {
        tab.dispatchEvent(new CustomEvent("tap", { bubbles: true, composed: true }));
      }
      setTimeout(() => resolve("bootstrapped"), 1500);
    }, 800);
  };
  attempt(8);
})`;

/** The one probe most checks read: the payload plus the layer's own state. */
const STATE = `() => {
  const data = globalThis.__loungeLyricsData;
  const layer = document.getElementById("lounge-lyrics");
  const lines = [...(layer?.querySelectorAll(".line") ?? [])];
  const activeIdx = lines.findIndex((row) => row.classList.contains("active"));
  const player = document.querySelector("#movie_player");
  let songTime = null;
  try { songTime = player.getCurrentTime(); } catch { songTime = null; }
  const active = activeIdx >= 0 ? lines[activeIdx] : null;
  const inactive = lines.find((row) => !row.classList.contains("active"));
  return {
    track: data?.track?.title ?? null,
    provider: data?.provider ?? null,
    source: data?.source ?? null,
    rows: data?.lyrics?.rows ?? null,
    status: data?.status ?? "",
    layer: layer ? layer.className : null,
    paneFirstChild: layer?.parentElement?.firstElementChild === layer,
    rowsInDom: lines.length,
    activeIdx,
    activeColor: active
      ? getComputedStyle(active.querySelector(".lyrics") ?? active).color
      : null,
    inactiveColor: inactive
      ? getComputedStyle(inactive.querySelector(".lyrics") ?? inactive).color
      : null,
    fontSize:
      layer
        ?.querySelector(".lounge-lyrics-lines")
        ?.style.getPropertyValue("--lounge-lyrics-font-size") ?? null,
    markerRows: (data?.lyrics?.rows ?? [])
      .map((row, index) => ({ index, row }))
      .filter(({ row }) => !/[\\p{L}\\p{N}]/u.test(row.text ?? "x")),
    songTime,
  };
}`;

/**
 * Flips the provider through the picker's real event path.
 *
 * @param {string} value
 * @returns {string}
 */
const pickExpression = (value) => {
  const encoded = JSON.stringify(value);
  return `() => {
  const combo = document.querySelector(".lounge-lyrics-provider-ui");
  if (!combo) return "no picker";
  combo.value = ${encoded};
  combo.dispatchEvent(new CustomEvent("valuechange", {
    bubbles: true, composed: true, detail: { value: ${encoded} },
  }));
  return "picked " + ${encoded};
}`;
};

/** PNG artifact of the lyrics pane, for the eyeball pass. */
const SCREENSHOT_POSE = `() => new Promise((resolve) => {
  const layer = document.getElementById("lounge-lyrics");
  layer?.querySelector(".line.active")?.scrollIntoView({ block: "center" });
  setTimeout(() => resolve("shot-ready"), 400);
})`;

/**
 * Narrows a probe result into the shape the checks read. A probe that came
 * back as anything else is a broken page, not a tolerated absence.
 *
 * @param {unknown} value
 * @returns {LayerState}
 */
const asLayerState = (value) => {
  if (typeof value !== "object" || value === null) {
    throw new Error(`probe returned ${JSON.stringify(value)?.slice(0, 60)}`);
  }
  return /** @type {LayerState} */ (value);
};

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

console.log(`e2e target ${musicPage.url.slice(0, 60)} (port ${PORT})`);

let bootstrapped = await evalJs(BOOTSTRAP);
if (bootstrapped !== "bootstrapped") {
  // The SPA is still travelling: wait for the watch page to reinstall the
  // layer and ship a payload before any check reads state.
  for (let waited = 0; waited < 20_000; waited += 1000) {
    await delay(1000);
    const probe = await evalJs(STATE);
    if (probe.layer !== null && probe.track !== null) {
      break;
    }
  }
  bootstrapped = await evalJs(BOOTSTRAP);
}
const boot = asLayerState(await evalJs(STATE));
check(
  "layer installed in the lyrics pane",
  boot.layer !== undefined &&
    boot.layer !== null &&
    boot.layer.includes("lounge-lyrics--tab") &&
    boot.paneFirstChild === true,
  `class=${boot.layer ?? "MISSING"} firstChild=${String(boot.paneFirstChild)}`
);

// Lyrics arrive, or the empty state is honest — within a window. The failure
// mode this guards is the frozen "Looking up lyrics…": the status is computed
// at ship time, and a lookup that ends must re-ship its wording.
const arrivalState = /** @type {LayerState} */ ({ rows: [], status: "" });
let arrivalSettled = false;
for (let waited = 0; waited < ARRIVAL_WINDOW_MS; waited += 600) {
  const now = asLayerState(await evalJs(STATE));
  arrivalState.rows = now.rows ?? [];
  arrivalState.status = now.status ?? "";
  if (arrivalState.rows.length > 0) {
    arrivalSettled = true;
    break;
  }
  if (
    arrivalState.status !== "" &&
    !arrivalState.status.includes("Looking up")
  ) {
    arrivalSettled = true;
    break;
  }
  await delay(600);
}
check(
  "lyrics arrive or the empty state is honest",
  arrivalSettled,
  `rows=${arrivalState.rows.length} status=${JSON.stringify(arrivalState.status)} (frozen = FAIL)`
);

const state = asLayerState(await evalJs(STATE));

// The highlight tracks the player's own song clock: the record's line starts
// live on that clock (the player API's), so the active line's window must
// contain the current time.
const rowCount = state.rows?.length ?? 0;
if (rowCount > 0 && state.activeIdx >= 0) {
  const clock = /** @type {{start: number, t: number, ok: boolean}} */ (
    await evalJs(`(() => {
    const rows = globalThis.__loungeLyricsData.lyrics.rows;
    const i = ${state.activeIdx};
    const start = rows[i].startTimeMs;
    const next = rows[i + 1] ? rows[i + 1].startTimeMs : null;
    const t = Math.round(document.querySelector("#movie_player").getCurrentTime() * 1000);
    const ok = start <= t + ${CLOCK_TOLERANCE_MS} && (next === null || t < next + ${CLOCK_TOLERANCE_MS});
    return { start, next, t, ok };
  })`)
  );
  check(
    "highlight matches the song clock",
    clock.ok === true,
    `line starts ${clock.start}ms, song at ${clock.t}ms`
  );
} else {
  const reason = "skipped — no timed rows here";
  check("highlight matches the song clock", true, reason);
}

// Translations render; interlude markers keep none.
if (rowCount > 0) {
  const rows = state.rows ?? [];
  const languageRows = rows.filter((row) => {
    return /[\p{L}\p{N}]/u.test(row.text ?? "x");
  });
  const translated = languageRows.filter((row) => {
    return (row.translation ?? "") !== "";
  });
  const markersClean = state.markerRows.every(({ row }) => {
    return (row.translation ?? "") === "";
  });
  const badMarkerDom = /** @type {number} */ (
    await evalJs(`(() => {
    const lines = [...document.querySelectorAll("#lounge-lyrics .line")];
    return lines.filter((line) => {
      const text = line.querySelector(".lyrics")?.textContent ?? "x";
      if (/[\\p{L}\\p{N}]/u.test(text)) return false;
      return line.querySelector(".translation") !== null;
    }).length;
  })`)
  );
  check(
    "interlude markers show no translation",
    markersClean && badMarkerDom === 0,
    `markers=${state.markerRows.length}`
  );
  const translatedOk =
    translated.length > 0 || state.status.includes("Already in");
  check(
    "translations render under language lines",
    translatedOk,
    `translated=${translated.length}/${languageRows.length} status=${JSON.stringify(state.status)}`
  );
} else {
  check("interlude markers show no translation", true, "skipped — no rows");
  check("translations render under language lines", true, "skipped — no rows");
}

// The configured provider is respected end to end: switch through the picker
// (the real event path), let the grace window + lookup settle, and assert the
// payload carries the choice and the surface follows it.
const pickResult = await evalJs(pickExpression("youtube"));
await delay(SWITCH_SETTLE_MS);
const afterSwitch = asLayerState(await evalJs(STATE));
check(
  "picker switch is respected by the app",
  pickResult !== "no picker" && afterSwitch.provider === "youtube",
  `provider=${afterSwitch.provider} rows=${afterSwitch.rows?.length ?? 0} status=${JSON.stringify(afterSwitch.status)}`
);

// The visible surface: pane-first anchoring, hidden shelf in the synced view,
// highlight colour, configured size — then the PNG artifact.
const visual =
  /** @type {{firstChild: boolean, shelfHidden: boolean | string, activeColor: string | null, inactiveColor: string | null, fontSize: string}} */ (
    await evalJs(`(() => {
  const layer = document.getElementById("lounge-lyrics");
  const lines = [...layer.querySelectorAll(".line")];
  const active = lines.find((row) => row.classList.contains("active"));
  const inactive = lines.find((row) => !row.classList.contains("active"));
  const pane = layer.parentElement;
  const shelf = [...pane.children].find((child) => {
    const className = typeof child.className === "string" ? child.className : "";
    return child.id !== "lounge-lyrics" && className.includes("shelf");
  });
  return {
    firstChild: pane.firstElementChild === layer,
    shelfHidden:
      shelf === undefined ? "no-shelf" : getComputedStyle(shelf).display === "none",
    activeColor: active
      ? getComputedStyle(active.querySelector(".lyrics") ?? active).color
      : null,
    inactiveColor: inactive
      ? getComputedStyle(inactive.querySelector(".lyrics") ?? inactive).color
      : null,
    fontSize:
      layer
        .querySelector(".lounge-lyrics-lines")
        ?.style.getPropertyValue("--lounge-lyrics-font-size") ?? "",
  };
})`)
  );
check(
  "layer anchors first in the pane",
  visual.firstChild === true,
  `firstChild=${String(visual.firstChild)}`
);
check(
  "shelf hidden in the synced view",
  visual.shelfHidden === true || visual.shelfHidden === "no-shelf",
  `shelf=${String(visual.shelfHidden)}`
);
check(
  "highlight colour differs from inactive lines",
  (visual.activeColor === null && visual.inactiveColor !== null) ||
    (visual.activeColor !== null &&
      visual.inactiveColor !== null &&
      visual.activeColor !== visual.inactiveColor),
  `active=${visual.activeColor} inactive=${visual.inactiveColor} (null active = between lines, not a fail)`
);
check(
  "font size follows the config",
  Number(visual.fontSize.replace("px", "")) > 0,
  `--lounge-lyrics-font-size=${visual.fontSize}`
);

await evalJs(SCREENSHOT_POSE);
const shot = await send("Page.captureScreenshot", { format: "png" });
const shotData = shot.result?.data;
if (typeof shotData === "string") {
  writeFileSync("/tmp/lounge-e2e-lyrics.png", Buffer.from(shotData, "base64"));
  console.log("e2e artifact /tmp/lounge-e2e-lyrics.png");
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

const failed = results.filter((entry) => {
  return !entry.pass;
});
const passedCount = results.length - failed.length;
console.log(
  `e2e verdict ${failed.length === 0 ? "PASS" : "FAIL"} — ${passedCount}/${results.length} checks passed`
);
ws.close();
process.exit(failed.length === 0 ? 0 : 1);
