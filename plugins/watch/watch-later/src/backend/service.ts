/**
 * The Watch Later mirror service: owns the SQLite store, the InnerTube session,
 * the page's state/progress pushes and the sync/repair/outbox lifecycle.
 *
 * Ported from Watchdeck's backend plugin, but as a class with explicit
 * dependencies (directory, cookie reader, notification callbacks) so it never
 * imports Electron and can be driven by tests. The component in `../index.ts`
 * wires it to `ctx.pageBridge`, `ctx.cookies` and `ctx.stateStore`.
 */
import path from "node:path";

import { toJsonValue } from "@lounge/store";
import type { JsonValue } from "@lounge/store";

import type { WatchLaterConfig } from "../config";
import {
  emptyParamsSchema,
  queryParamsSchema,
  sessionIndexParamsSchema,
  videoParamsSchema,
} from "../page-protocol";
import { SITE_ORIGIN } from "../site";
import { DEFAULT_THRESHOLDS } from "../thresholds";
import type { WatchThresholds } from "../thresholds";
import type {
  WatchLaterAccount,
  WatchLaterMutationResult,
  WatchLaterProgressReport,
  WatchLaterQuery,
  WatchLaterState,
  WatchLaterSyncProgress,
} from "../types";
import { openNodeSqlite, WatchLaterStore } from "./db";
import {
  looksSignedIn,
  sessionCookieString,
  WatchLaterSession,
} from "./session";
import { WatchLaterSync } from "./sync";

export interface CookieLike {
  readonly name: string;
  readonly value: string;
}

export interface WatchLaterBackendOptions {
  /** Directory holding `watch-later.db`; ignored when `store` is supplied. */
  readonly directory?: string;
  /** Direct store injection for tests. */
  readonly store?: WatchLaterStore;
  readonly config: WatchLaterConfig;
  readonly readCookies: (url: string) => Promise<readonly CookieLike[]>;
  /** Pushed whenever accounts / sync progress / session state changes. */
  readonly notifyState?: (state: WatchLaterState) => void;
  /** Pushed per page of a running walk. */
  readonly notifyProgress?: (
    progress: WatchLaterSyncProgress & { readonly accountId: string }
  ) => void;
  readonly log?: (...args: unknown[]) => void;
  readonly thresholds?: WatchThresholds;
  /** Test seam for building the signed-in session. */
  readonly createSession?: (
    cookieString: string,
    accountIndex: number,
    options: WatchLaterSessionOptions
  ) => Promise<WatchLaterSession>;
}

interface WatchLaterSessionOptions {
  readonly renewCookies: () => Promise<string | undefined>;
}

const defaultLog = (...args: unknown[]): void => {
  console.info("[watch-later]", ...args);
};

const asJson = (value: unknown): JsonValue => toJsonValue(value) ?? null;

export class WatchLaterBackend {
  readonly #options: WatchLaterBackendOptions;
  readonly #store: WatchLaterStore;
  readonly #thresholds: WatchThresholds;
  readonly #log: (...args: unknown[]) => void;
  readonly #createSession: NonNullable<
    WatchLaterBackendOptions["createSession"]
  >;

  #config: WatchLaterConfig;
  #sync: WatchLaterSync;
  #session: WatchLaterSession | null = null;
  #accounts: WatchLaterAccount[] = [];
  #activeAccountId: string | null = null;
  #syncing = false;
  #needsAuth = false;
  #sessionIndex: number | null = null;
  #pageSignedIn = true;
  #syncReason: string | null = null;
  #expectedTotal: number | null = null;
  #repairedEntryIds = false;
  #syncingInterval: ReturnType<typeof setInterval> | undefined;
  #startupSyncPending = false;
  #startupTimer: ReturnType<typeof setTimeout> | undefined;
  /** Ids the user changed while a walk runs; the closing sweep protects them. */
  #mutatedDuringWalk = new Set<string>();
  #disposed = false;

  constructor(options: WatchLaterBackendOptions) {
    this.#options = options;
    this.#config = options.config;
    this.#log = options.log ?? defaultLog;
    this.#thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
    this.#store =
      options.store ??
      new WatchLaterStore(
        openNodeSqlite(path.join(options.directory ?? ".", "watch-later.db"))
      );
    this.#sync = new WatchLaterSync(this.#store, this.#config);
    this.#createSession =
      options.createSession ??
      ((cookieString, accountIndex, sessionOptions) =>
        WatchLaterSession.create(cookieString, accountIndex, sessionOptions));
  }

  // --- public lifecycle ---------------------------------------------------

  /** Opens the session and timers. Network probing runs in the background. */
  async start(): Promise<void> {
    try {
      await this.#connect();
      this.#broadcast();
    } catch (error) {
      this.#log("initial connect failed", error);
    }
    if (this.#disposed) {
      return;
    }
    this.#scheduleInterval();
    if (this.#config.syncOnStart) {
      // The page has not said which identity the session acts as yet; syncing
      // now would pull whichever account answers first. The page reports
      // `SESSION_INDEX` during install, and a 20s timer is the fallback.
      this.#startupSyncPending = true;
      this.#startupTimer = setTimeout(() => {
        this.#flushStartupSync("timeout");
      }, 20_000);
      this.#startupTimer.unref();
    }
    this.#log(
      this.#needsAuth
        ? "started; sign in to sync"
        : `started for ${this.#activeAccountId ?? "no account"}`
    );
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    if (this.#syncingInterval !== undefined) {
      clearInterval(this.#syncingInterval);
      this.#syncingInterval = undefined;
    }
    if (this.#startupTimer !== undefined) {
      clearTimeout(this.#startupTimer);
      this.#startupTimer = undefined;
    }
    if (this.#store !== undefined) {
      this.#store.close();
    }
    this.#log("stopped");
  }

  updateConfig(config: WatchLaterConfig): void {
    this.#config = config;
    this.#sync = new WatchLaterSync(this.#store, config);
    this.#scheduleInterval();
  }

  // --- state and queries --------------------------------------------------

  state(): WatchLaterState {
    const run =
      this.#activeAccountId !== null && this.#activeAccountId !== ""
        ? this.#store.lastSyncRun(this.#activeAccountId)
        : undefined;
    return {
      accounts: this.#accounts,
      activeAccountId: this.#activeAccountId,
      expectedTotal: this.#expectedTotal ?? undefined,
      lastSync: run
        ? {
            error: run.error ?? undefined,
            finishedAt: run.finished_at ?? undefined,
            items: run.items,
            pages: run.pages,
            startedAt: run.started_at,
            status: run.status,
          }
        : undefined,
      needsAuth: this.#needsAuth,
      syncReason: this.#syncReason ?? undefined,
      syncing: this.#syncing,
      totalEntries:
        this.#activeAccountId !== null && this.#activeAccountId !== ""
          ? this.#store.countEntries(this.#activeAccountId)
          : 0,
    };
  }

  membership(): string[] {
    return this.#activeAccountId !== null && this.#activeAccountId !== ""
      ? this.#store.membershipIds(this.#activeAccountId)
      : [];
  }

  query(params: WatchLaterQuery): ReturnType<WatchLaterStore["query"]> {
    return this.#store.query(
      { ...params, accountId: this.#activeAccountId ?? "" },
      this.#thresholds
    );
  }

  // --- mutations ----------------------------------------------------------

  async syncNow(reason = "manual"): Promise<WatchLaterState> {
    await this.#runSync({ reason });
    return this.state();
  }

  async add(videoId: string): Promise<WatchLaterMutationResult> {
    if (this.#session === null || this.#activeAccountId === null) {
      return { error: "not-signed-in", ok: false };
    }
    try {
      this.#noteMutation(videoId);
      await this.#sync.add(this.#session, this.#activeAccountId, videoId);
      this.#broadcast();
      return { inWatchLater: true, ok: true };
    } catch (error: unknown) {
      // A write that did not land gets one retry, and the retry is the walk that
      // replays the outbox. A write that did land needs no follow-up: `add` has
      // already read the top of the list and recorded what it found there.
      const timer = setTimeout(() => {
        void this.#runSync({
          maxPages: 1,
          reason: "reconcile",
          resume: false,
        });
      }, 15_000);
      timer.unref();
      return {
        error: error instanceof Error ? error.message : String(error),
        ok: false,
      };
    }
  }

  async remove(videoId: string): Promise<WatchLaterMutationResult> {
    if (this.#session === null || this.#activeAccountId === null) {
      return { error: "not-signed-in", ok: false };
    }
    try {
      this.#noteMutation(videoId);
      await this.#sync.remove(this.#session, this.#activeAccountId, videoId);
      this.#broadcast();
      return { inWatchLater: false, ok: true };
    } catch (error: unknown) {
      return {
        error: error instanceof Error ? error.message : String(error),
        ok: false,
      };
    }
  }

  recordLocalProgress(report: WatchLaterProgressReport): void {
    if (this.#activeAccountId === null || report.videoId === "") {
      return;
    }
    this.#store.recordLocalProgress(this.#activeAccountId, report.videoId, {
      durationSeconds: report.durationSeconds,
      ended: report.ended,
      positionSeconds: report.positionSeconds,
    });
  }

  // --- page-plugin request dispatch --------------------------------------

  async handlePageRequest(
    method: string,
    params: JsonValue | undefined
  ): Promise<JsonValue> {
    const raw: unknown = params;
    switch (method) {
      case "state": {
        emptyParamsSchema.parse(raw);
        return asJson(this.state());
      }
      case "membership": {
        emptyParamsSchema.parse(raw);
        return this.membership();
      }
      case "query": {
        const query = queryParamsSchema.parse(raw);
        return asJson(this.query(query));
      }
      case "add": {
        const { videoId } = videoParamsSchema.parse(raw);
        return asJson(await this.add(videoId));
      }
      case "remove": {
        const { videoId } = videoParamsSchema.parse(raw);
        return asJson(await this.remove(videoId));
      }
      case "sync": {
        emptyParamsSchema.parse(raw);
        return asJson(await this.syncNow("manual"));
      }
      case "session-index": {
        const report = sessionIndexParamsSchema.parse(raw);
        await this.#adoptSessionReport(report);
        return null;
      }
      default: {
        throw new Error(`watch-later accepts no page method "${method}"`);
      }
    }
  }

  // --- session / sync internals ------------------------------------------

  #broadcast(): void {
    const state = this.state();
    this.#options.notifyState?.(state);
    // `notifyState` takes the typed state; the page bridge serialises JSON in
    // its host callback. Nothing else to do.
  }

  async #currentCookies(): Promise<string | undefined> {
    try {
      const cookies = await this.#options.readCookies(SITE_ORIGIN);
      const cookieString = sessionCookieString(cookies);
      return looksSignedIn(cookieString) ? cookieString : undefined;
    } catch {
      return undefined;
    }
  }

  async #connect(): Promise<void> {
    const cookies = await this.#currentCookies();
    this.#needsAuth = cookies === undefined;
    if (cookies === undefined) {
      this.#log("no signed-in session yet; waiting for one");
      return;
    }
    try {
      this.#session = await this.#createSession(cookies, 0, {
        renewCookies: () => this.#currentCookies(),
      });
      const accounts = await this.#session.listAccounts();
      for (const account of accounts) {
        this.#store.upsertAccount(account);
      }
      this.#accounts = this.#store.listAccounts();
      const active =
        this.#accounts.find(
          (account) => account.index === this.#sessionIndex
        ) ?? this.#accounts[0];
      if (active !== undefined) {
        this.#activeAccountId = active.id;
        this.#session.setAccountIndex(active.index);
      }
    } catch (error: unknown) {
      this.#log(
        "could not reach the account list, falling back to what is stored",
        error
      );
      this.#accounts = this.#store.listAccounts();
      this.#activeAccountId = this.#accounts[0]?.id ?? null;
    }
  }

  #switchAccount(accountId: string): void {
    const account = this.#accounts.find((entry) => entry.id === accountId);
    if (account === undefined) {
      throw new Error(`unknown account ${accountId}`);
    }
    this.#session?.setAccountIndex(account.index);
    this.#activeAccountId = account.id;
    this.#log(`switched to ${account.name} (authuser ${account.index})`);
  }

  #noteMutation(videoId: string): void {
    if (this.#syncing) {
      this.#mutatedDuringWalk.add(videoId);
    }
  }

  async #runSync(options: {
    maxPages?: number;
    resume?: boolean;
    reason: string;
  }): Promise<void> {
    if (this.#disposed) {
      return;
    }
    if (this.#syncing) {
      this.#log("sync already running, skipping", options.reason);
      return;
    }
    if (this.#session === null || this.#activeAccountId === null) {
      await this.#connect();
    }
    if (this.#session === null || this.#activeAccountId === null) {
      this.#needsAuth = true;
      this.#broadcast();
      return;
    }
    this.#syncing = true;
    this.#syncReason = options.reason;
    this.#broadcast();
    const accountId = this.#activeAccountId;
    const session = this.#session;
    // Live set: a change made while the walk runs must be protected by the
    // closing sweep, even when the change happened before the walk started.
    this.#mutatedDuringWalk = new Set();
    const protectedDuringWalk = this.#mutatedDuringWalk;

    try {
      const result = await this.#sync.pull(session, {
        accountId,
        maxPages: options.maxPages,
        onProgress: (progress) => {
          this.#expectedTotal = progress.totalItems ?? this.#expectedTotal;
          this.#options.notifyProgress?.({ accountId, ...progress });
        },
        protectVideoIds: protectedDuringWalk,
        resume: options.resume ?? true,
      });
      this.#log(
        `sync ${options.reason}: ${result.status}`,
        result.items,
        "items"
      );
      if (result.status !== "error") {
        if (result.completed) {
          await this.#sync.enrich(session, accountId);
        }
        const replayed = await this.#sync.replayOutbox(session, accountId);
        if (replayed.replayed > 0 || replayed.pending > 0) {
          this.#log(
            `outbox: applied ${replayed.replayed} queued change(s), ${replayed.pending} still waiting`
          );
        }
      }
    } catch (error: unknown) {
      this.#log("sync failed", error);
    } finally {
      this.#syncing = false;
      this.#syncReason = null;
      this.#broadcast();
    }
  }

  #flushStartupSync(reason: string): void {
    if (!this.#startupSyncPending) {
      return;
    }
    this.#startupSyncPending = false;
    if (this.#startupTimer !== undefined) {
      clearTimeout(this.#startupTimer);
      this.#startupTimer = undefined;
    }
    void this.#runSync({ reason: `start/${reason}` });
  }

  #repairEntryIds(): void {
    if (this.#repairedEntryIds || this.#activeAccountId === null) {
      return;
    }
    this.#repairedEntryIds = true;
    if (
      this.#store.countEntriesMissingSetVideoId(this.#activeAccountId) === 0
    ) {
      return;
    }
    this.#log("entries without an entry id: checking the top of the list");
    void this.#runSync({
      maxPages: 1,
      reason: "repair",
      resume: false,
    });
  }

  async #adoptSessionReport(report: {
    readonly index: number | null;
    readonly loggedIn: boolean;
  }): Promise<void> {
    const signedIn = report.loggedIn;
    if (signedIn !== this.#pageSignedIn) {
      this.#pageSignedIn = signedIn;
      this.#log(
        signedIn
          ? "the page reports a signed-in session"
          : "the page reports no signed-in session"
      );
    }
    if (!signedIn) {
      // The page is one witness; the jar is the other, and the jar decides.
      const cookies = await this.#currentCookies();
      if (cookies !== undefined) {
        this.#log(
          "the page reports no session, but the jar still holds one; keeping it"
        );
        return;
      }
      this.#session = null;
      this.#needsAuth = true;
      this.#broadcast();
      return;
    }
    if (this.#session === null) {
      await this.#connect();
      this.#broadcast();
    }
    const { index } = report;
    if (index === null || !Number.isFinite(index)) {
      this.#log("session index report was not a number");
      return;
    }
    this.#sessionIndex = index;
    const account = this.#accounts.find((entry) => entry.index === index);
    if (account !== undefined && this.#activeAccountId !== account.id) {
      this.#switchAccount(account.id);
      this.#store.clearCursor(account.id);
      this.#broadcast();
    }
    this.#flushStartupSync("session-index");
    this.#repairEntryIds();
  }

  #scheduleInterval(): void {
    if (this.#syncingInterval !== undefined) {
      clearInterval(this.#syncingInterval);
      this.#syncingInterval = undefined;
    }
    const minutes = Number(this.#config.syncIntervalMinutes);
    if (minutes > 0) {
      this.#syncingInterval = setInterval(
        () => {
          void this.#runSync({ reason: "interval" });
        },
        minutes * 60 * 1000
      );
      this.#syncingInterval.unref();
    }
  }
}
