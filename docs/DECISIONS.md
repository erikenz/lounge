# Decisions

Architecture decisions for Lounge, in the order they were made. Each entry records the context, the decision and what it costs, so a later reader can see why the code looks the way it does and what would have to change to revisit it.

Status values: **accepted** (in force), **superseded** (replaced by a later entry), **noted** (documented fact, no action).

---

## 1. Node 26.13.1 for local development, Node 22 pinned in CI

**Stage 1. Accepted.**

The development machine runs Node 26.13.1; the repository declares `engines.node >= 22` and CI pins `node-version: "22"` with `pnpm install --frozen-lockfile`.

Context: the toolchain (electron-vite 6 / Vite 8, rolldown, `tsgo`, Vitest 5) runs on both, and 22 is the lowest version the feature set targets. Pinning CI to the floor means CI proves the floor works; developing on 26 means the newer runtime gets exercised too.

Consequences: a real incompatibility with either version surfaces either in CI (22) or immediately in local development (26). This is documented and not a blocker. Raising the floor is a one-line change in `package.json` plus the CI workflow, and should happen only when a dependency requires it.

---

## 2. CI uses current stable action majors, not the v4 majors in the spec

**Stage 1. Accepted.**

The spec sketched `actions/checkout@v4`, `actions/setup-node@v4` and `pnpm/action-setup@v4`. The workflow uses the current stable majors instead: `actions/checkout@v7`, `actions/setup-node@v7`, `pnpm/action-setup@v6`.

Context: the point of the step is a reproducible install and a test run, not a specific action release. Old majors are the thing that rots; runner images move their bundled Node and the old action majors stop being maintained.

Consequences: the workflow differs from the spec text on purpose. The action versions are part of the security surface (they run with repo permissions), so they are pinned by major and reviewed like any dependency. `pnpm/action-setup` additionally pins `version: 12.23.0`, matching `packageManager` in the root `package.json`.

---

## 3. CommonJS main and preload bundles; the renderer build is debug-overlay only

**Stage 1. Accepted.**

- Main and preload are bundled as CommonJS by electron-vite 6.
- The preload **must** be CJS: a sandboxed renderer cannot load an ESM preload. This is a hard Electron constraint, not a preference, which is why the preload build sets `output: { format: "cjs" }` explicitly.
- The renderer build has exactly one entry, `debug/index.html`, which lands at `out/renderer/debug/index.html` and is opened when `LOUNGE_DEBUG_STATE=1`. The music window loads `https://music.youtube.com` directly, so no renderer bundle is ever injected into it.

Context: the app's product surface is a remote site plus a main-process integration layer. The only local renderer code is the state monitor, and later the plugin overlays, which load their own local documents.

Consequences: no renderer framework, no renderer entry for the music window, and no build-time coupling to YouTube's page. Adding a local renderer surface means adding an entry and a `BrowserWindow` that loads it — never injecting into the music window.

---

## 4. Bundle the workspace `@lounge/*` packages into the app

**Stage 2. Accepted. Supersedes the earlier `externalizeDeps` exclusion.**

First iteration: `externalizeDeps: { exclude: ["@lounge/core", "@lounge/ipc", "@lounge/store"] }` so electron-vite bundled the workspace packages rather than leaving `require("@lounge/core")` in the output.

Problem: the bundled packages are source-only TypeScript packages whose relative imports are extensionless (`./json`, not `./json.js`). That is valid for a bundler with Bundler-style resolution and invalid for real Node ESM, so leaving them external produced runtime module-resolution failures.

Decision: both main and preload now declare the external set directly and bundle everything else:

```ts
rolldownOptions: {
  external: ["electron", /^node:/],
}
```

`externalizeDeps.exclude` remains as a belt-and-braces declaration, but the authority is the explicit `external` list: only `electron` and Node builtins stay external. Everything else — the workspace packages and their dependencies (including `zod`) — is bundled into the app.

Consequences: the app output is self-contained; no `node_modules` resolution at runtime for workspace code. Build target is `node24`, because electron-vite 6 has no Electron 45 entry in its node-target table and would otherwise pick a needlessly old target.

---

## 5. Source-only packages, and the contracts they carry

**Stage 2. Accepted.**

- `@lounge/core`, `@lounge/ipc` and `@lounge/testing` are consumed as TypeScript source: `"type": "module"`, `types`/`exports` pointing at `./src/index.ts`, `build` a no-op that explains itself.
- `@lounge/store` is the exception: it emits real output (`tsgo -p tsconfig.build.json` → `dist/` with JS, declarations and maps) and exports the compiled entry, so it stays usable outside the bundler. The app still bundles it (entry 4).
- All packages are private workspace packages; nothing is published.
- Resolution is Bundler-style everywhere (`moduleResolution: "Bundler"` in `tsconfig.base.json`), matching what Vite/electron-vite do.

Two contracts are unified here:

- **Lyrics** — one wrapped discriminated union, identical in `@lounge/core` and on the wire:

  ```ts
  type Lyrics =
    | { kind: "timed"; lines: readonly { text: string; startTimeMs: number }[] }
    | { kind: "static"; text: string }
    | null;
  ```

  `@lounge/ipc`'s `lyricsSchema` is the single source of truth; core mirrors it verbatim, so no mapping layer can drift.

- **Lyric timestamps** — `startTimeMs` is sanitised in the core parser, not at the IPC boundary: it must be finite and non-negative, then it is rounded to an integer. The wire contract requires non-negative integers, and a junk timestamp drops the line rather than producing an invalid lyric.

Consequences: no emitted JS to keep in sync for the source-only packages, so typecheck plus the bundler are the only correctness gates. A downstream consumer that needs emitted JavaScript means adding an emit step and repointing `exports` — not a change to the code.

---

## 6. Fixture recording: redaction, local-only fixtures, synthetic naming

**Stage 2. Accepted.**

`tools/fixture-recorder` launches the built app with `LOUNGE_RECORD_FIXTURES=<dir>`; the app's fixture sink writes one JSON file per watched InnerTube request (`player`, `heartbeat`, `next`, `browse`, `get_lyrics`, `get_transcript`). Recording is off unless the env var is set.

Redaction before anything reaches disk:

- header **values** for `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-goog-authuser`, `x-goog-api-key`, `x-youtube-identity` → `[redacted]`, at any depth;
- any URL query value ≥ 16 characters (`?token=…`, `ctoken`, `continuation`, `itct`, `key`) → `[redacted]`; the params fixtures actually need (`v`, `prettyPrint`) are short;
- body keys in the token family (`token`, `ctoken`, `continuation`, `itct`, `atoken`, `key`) when the value is a string ≥ 16 characters → `[redacted]`.

Defense in depth: after the app exits, the CLI rescans every recorded file for surviving `Authorization`/`Cookie` header values and exits non-zero on a leak.

Decision: **recorded fixtures are gitignored** (`packages/testing/fixtures/recorded/`). They are the user's own session: the account's view of YouTube Music, including identifiers that survive redaction. A personal session recording does not belong in a public repository, even redacted. Replay tests skip when the directory is absent.

Synthetic fixtures stay in the repository and are genericized: invented "Example Artist" / "Sample Song" naming, no real channel or video identities, no session-derived values. They prove shape resilience; recorded traffic proves real-world coverage.

Consequences: CI never needs credentials or personal data, and contributors can run the full suite without a recording. Real-traffic validation is a local, human-in-the-loop step (a human must sign in once).

---

## 7. Note: recorded fixtures were purged from git history

**Stage 2. Noted.**

`packages/testing/fixtures/recorded` had been committed before the local-only policy in entry 6. After token material was found in that directory, the path was purged from history with `git filter-branch` and the rewritten history was force-pushed by the user.

Consequences: history is rewritten; every existing clone must re-clone or hard reset. The `.gitignore` entry landed in the same change so the directory cannot be committed again by accident. Any future history surgery involving session data follows the same sequence: remove from the working tree, rewrite, force push, then verify no remote ref still reaches the blob.

---

## 8. Plugin framework: first-party plugins, overlays own their DOM, `ctx` is the only config path

**Stage 3. Accepted.**

Context: the open-source YouTube Music desktop app distributes plugins as patches to its own source, with community plugins catalogued at `plugins.youtube-music.dev`, and its plugin contract grants page-DOM and full main-process authority. Lounge does not copy that (see `docs/RESEARCH-2.md`).

Decisions:

1. **First-party only, shipped in-repo.** Plugins live under `plugins/<id>`, are reviewed like app code, and ship with the release. There is no dynamic loading, no download-at-runtime path and no registry in v1.0.0. A registry protocol with a versioned manifest, capability model and process separation would be the prerequisite for anything else.
2. **Two surfaces: `component` and `overlay`.** `component` is main-process logic against the integration core's reactive store. `overlay` opens OS overlay windows through `ctx.overlay(name, options)`; each overlay is one thin window (frameless, always-on-top, transparent-capable, non-resizable, no taskbar entry), and a plugin normally owns exactly one.
3. **Overlay windows own their DOM.** A video-controlled overlay such as `precise-volume` renders its own `<video>` element and custom controls into its own window document, which the kit renders from inline HTML as a `data:` URL. Plugins never inject markup, CSS or selectors into the YouTube page and never depend on its internals — the same no-DOM-coupling rule the core already follows. _(Revised by entry 12: the no-injection rule is now per-plugin opt-in.)_
4. **`ctx.get` / `ctx.set` is the only config path.** Plugin config lives under `plugins.<id>` in `@lounge/store`; `set` validates against the plugin's `config` schema, which is mandatory (`ComponentConfig.schema` is required in the type, and a definition with no `config` block at all is rejected with `invalid-config`) — issue #43 closed the unvalidated-write gap. Direct store or file access from a plugin is a contract violation.
5. **Runtime enable/disable; editing a plugin requires an app reload.** Hot-reloading plugin changes is future scope, not v1.0.0.
6. **Cleanup is part of the contract.** Anything a plugin subscribes to, opens or timers must be released when it is disabled; the store's writer seam is the only write path, so snapshots stay immutable.

Consequences: the plugin set is small and auditable, the YouTube page stays untouched and sandboxed with `contextIsolation`, and configuration flows through one validated path. The cost is that third-party plugins are impossible in v1.0.0 — deliberately, until a protocol that can be enforced exists.

---

## 9. Packaging: electron-builder, Linux-only targets, signed artifacts, generated icon

**Stage 5. Accepted.**

- **Packager**: electron-builder, latest stable, configured in `apps/music/package.json` under `build`; `appId` is `com.loungemusic.app`, `productName` is `Lounge Music`, and output goes to `apps/music/release/`.
- **Targets**: `AppImage`, `deb` and `pacman`, built by `pnpm -F lounge-music dist` (`electron-builder --linux`). `dist:dir` produces an unpacked directory for smoke-testing without packaging. Linux is the only target for v1; macOS and Windows would each need their own signing story first.
- **Signing**: the workflow signs every artifact and `SHA256SUMS` with the Lounge Releases GPG key (`*.sig` next to each file) whenever the `GPG_PRIVATE_KEY` secret is set, and publishes unsigned when it is not. The release body is registered as _no_ hand-written text at all — it is exactly GitHub's generated notes — so no release can claim a signature state it does not have, and none of it goes stale when the CI setup changes. Verification instructions and the key fingerprint live in `README.md`.
- **Icon**: generated programmatically from original artwork by a generator script in `apps/music/build/`, so the icon is reproducible from source and carries no third-party licence obligation. There is no hand-edited binary asset in the tree that a later reader has to guess the provenance of.
- **Window class**: `StartupWMClass=com.loungemusic.app` in the `.desktop` entry, so the packaged window keeps matching the user's existing Hyprland/window-manager rules. Changing `appId` without changing `StartupWMClass` silently breaks those rules.

Consequences: reproducible, licence-clean packaging on one platform, a verifiable signature chain from key fingerprint to bytes, and a release page that contains only the changelog. The cost is key custody — the private key lives in CI as a secret, so a leaked key needs a new identity, not a re-sign — and desktop warnings on machines that do not verify the signature.

---

## 10. Release flow: tag push → full turbo gate → Linux artifacts → GitHub release

**Stage 5. Accepted.**

`.github/workflows/release.yml` triggers on `push` of tags matching `v*`, with `contents: write` (the only workflow that has it) and a per-tag `concurrency` group so two pushes cannot race.

Order is deliberate:

1. `checkout@v7` (with `persist-credentials: false` — the job holds `contents: write`, so the checked-out token leaves disk once the tree is in place; `ci.yml` keeps the default since it has no write scope), `pnpm/action-setup@v6` (pnpm, version pinned in the workflow and in `packageManager`), `setup-node@v7` (Node 22; `package-manager-cache: false` — a poisoned Actions cache entry would taint the build that becomes the published release, and a gated tag job can afford a cold pnpm store), `pnpm install --frozen-lockfile`.
2. `pnpm turbo lint typecheck test build` — the full gate, before any packaging step.
3. `pnpm -F lounge-music dist` — AppImage, deb, pacman into `apps/music/release/`.
4. `softprops/action-gh-release@v2` — creates the release for the tag and uploads the artifacts, the `latest-linux*` metadata files when the builder emits them, and `SHA256SUMS`.

Context: a tag is cheap to push and expensive to retract. Gating on the same command CI runs means a release cannot contain code that CI would have rejected, so the workflow duplicates the gate rather than trusting that CI ran on the tagged commit.

Note: `package.json` has an `e2e` script and `turbo.json` defines an `e2e` task (`dependsOn: ["build"]`, `cache: false`), but `ci.yml` has no e2e job. That is a known gap, not an oversight to paper over: the e2e task is not yet wired to a stable, headless-runnable suite, so neither CI nor the release workflow invokes it. Adding it is a workflow change once the suite is dependable; inventing a job that cannot pass would only hide the gap.

Consequences: one command (`git tag vX.Y.Z && git push --tags`) produces a reviewable release. The cost is a duplicated gate run and a workflow that must be kept in step with `ci.yml` — the step list is intentionally identical so the drift is visible.

---

## 11. Note: picture-in-picture is page-triggered only

**Stage 5. Noted.**

Chromium gates `requestPictureInPicture()` behind transient user activation: the call must happen in the same task as a real user gesture on that document. A main-process or overlay-window caller has no such activation, so the `picture-in-picture` plugin cannot open PiP by itself.

Decision: the plugin renders a panel button that asks the page to enter PiP, and the actual activation is the user's click in the page context. This is a documented plugin limitation, not a bug to work around — the alternatives (synthetic events, injecting a click, running in the page world) all break the no-page-DOM, no-injection boundary in entry 8.

Consequences: PiP works when the user triggers it, and the plugin advertises that honestly instead of promising a global toggle it cannot deliver.

---

## 12. Revision of entry 8: DOM injection is a declared, per-plugin capability

**Stage 6. Accepted. Revises entry 8, decision 3.**

Context: entry 8 forbade page-DOM coupling outright. That rule is honest but not free — it makes a whole class of features users demonstrably want (visualizers, ambient effects, page-UI tweaks) impossible to ship without pretending the rule is bent. The wider ecosystem's chronic plugin-breakage reports are also evidence that injection is not free, so the choice was never "safe features" versus "risky features": it is whether the risk is labelled or hidden.

Decision: a plugin may declare `capabilities: { dom: true }` in its definition (`@lounge/plugin-kit`). Declaring is allowed and reviewed like any other first-party plugin code. Nothing is gated: no runtime permission check, no new IPC message, no different window policy, no sandbox change. The kit's runtime is untouched. What changes is honesty:

1. **The user decides.** Only they enable a plugin, so only they can accept the risk. The settings window renders the capability declaration as a warning on the plugin's card and requires a second click on the toggle, on every enable — stateless, never remembered, so a later enable is as deliberate as the first.
2. **The risk is labelled, once, in one place.** The kit owns the standard warning text ("injects into the page — more likely to break when YouTube changes; open an issue if it breaks") and derives it in `describeSettings`, so the UI, the docs and a future plugin list cannot drift into three different promises. The issue link gives breakage a path instead of a shrug.
3. **A typo cannot hide a capability.** Unknown capability keys are rejected at registration (`unknown-capability`), because an ignored `{ DOM: true }` would mean an injecting plugin labelled plain — the one failure mode a labelling decision must not have.
4. **First-party in-repo plugins remain the only plugins.** No dynamic loading, no registry, no download-at-runtime path, no new supply chain. The capability model entry 8 named as a prerequisite does not exist and is not implied by this: a declaration nobody can enforce is a label, and labels only work for code that is reviewed.

Consequences: the no-injection rule becomes per-plugin opt-in rather than a global rule, and an injecting plugin is now a documented, accepted cost: it is more likely to break when YouTube changes the page, and breakage is reported as an issue rather than prevented. A plugin that injects without declaring is a review failure, not a runtime error — the app cannot detect it, and this entry does not pretend otherwise. Nothing changes for a user who keeps such plugins off: every plugin in the repo today declares nothing, so their window, their risk surface and their app are exactly as before.

---

## 13. Self-update: AppImage only, one check per start, download then install on quit

**Stage 7. Accepted. Amends entry 9 for the AppImage artifact name.**

Context: `apps/music/src/main/updater.ts` shipped check-only — `autoDownload` and `autoInstallOnAppQuit` were both switched off, so a new version produced one log line and nothing else. An app distributed as a single file has no package manager to update it, so detection without installation is a feature only its author reads.

Decision, in four parts:

1. **One check per session, ten seconds after startup.** The delay keeps the check off the path of the first window, the CDP attach and the plugin startup; a failed check (offline, a GitHub hiccup) is logged and retried next session, never surfaced as an error dialog.
2. **Download in the background, install on quit.** `autoDownload` and `autoInstallOnAppQuit` are the two `electron-updater` defaults this entry turns back on. The update never restarts the app by itself — a relaunch in the middle of a track is the one thing an update must not do — so the next launch is the new version, and `install` (`quitAndInstall`) exists for a user who wants it now. That is the "Restart to update to x.y.z" entry in the Lounge menu, which exists exactly while a download is complete and disappears with it. The download is differential against the running AppImage, so a small version step is a small transfer.
3. **AppImage only, gated on `process.env.APPIMAGE`.** `electron-updater`'s `AppImageUpdater` replaces a file the user owns, which needs no elevation. A deb or pacman install belongs to the system package manager, where "install" means a root prompt; `electron-updater` 6.8 does ship `DebUpdater`/`PacmanUpdater`, but shipping a password prompt as a side effect of a startup check is a different feature with a different owner, so it is not enabled. The gate is the same variable the AppImage runtime exports and the one `electron-updater` itself refuses to run without, so a deb build logs one line and checks nothing.
4. **`appImage.artifactName` drops `${version}`.** `electron-updater` installs by moving the downloaded file over the running AppImage, and it only does that in place when the running file's name carries no version; with `lounge-music-0.5.0-x86_64.AppImage` it would write `lounge-music-0.6.0-x86_64.AppImage` _beside_ it, and whatever started the app (a menu entry, a shell alias) would keep starting 0.5.0 — discovering the update again every session and never applying it. The AppImage is therefore `lounge-music-x86_64.AppImage` and is replaced in place; deb and pacman keep the versioned name from `linux.artifactName`, because a package file name is a label for a human, not an install path.

Consequences:

- The update path trusts exactly what a `curl -O` of the release does: `latest-linux.yml` and the binary arrive over HTTPS from the GitHub release, and `electron-updater` checks the feed's `sha512`, but it does not check the GPG `.sig` files CI writes next to the artifacts. Those signatures remain for humans verifying a download by hand (README), and the app does not claim otherwise.
- A user who installed a pre-0.5.x AppImage whose file name carried the version keeps launching that old file; one rename to the new stable name (or one manual re-download) puts them on the self-updating path. Pre-1.0 one-time cost, not worth a migration mechanism that renames a user's file behind an update check.
- The cost of a session is one small HTTPS request when up to date; the visible surface is one menu entry that exists only while there is something to install.
- Nothing here needs a test beyond the menu (entry covered by `menu.test.ts`): the module is event forwarding, and the install mechanics live in `electron-updater`, which cannot be faked meaningfully.

---

## 14. Update UI: a settings toggle and a corner toast

**Stage 7. Accepted. Adds the surface entry 13 deliberately left out.**

Context: entry 13 made the AppImage check, download and install itself. That left two gaps a user can feel: no way to turn the check off, and no way to learn a version is waiting except a log line and a menu item that appears only once the download finishes.

Decision, in five parts:

1. **`updates.checkOnStart` is a config key, default on.** One boolean under a new root key (`updates`), so it rides the existing validated store instead of a second settings file. No `CONFIG_VERSION` bump and no migration: the schema supplies the default, so a document written before the key existed parses to it (pinned in `store.test.ts`, and in `@lounge/testing`'s API-drift test for the new exports). The settings window renders it in a new _App_ section above the plugin list. Turning it back on checks immediately — a toggle that appears to do nothing until the next launch is a toggle people click twice — and turning it off never cancels a completed download or a pending install, because dropping those would make the toggle a trap.
2. **The toast is a DOM component in the music page, not a window.** A first pass made it a frameless `BrowserWindow` parented to the music window. It was dropped for three reasons: a ~200px card does not deserve a second OS window; a client cannot place a window under native Wayland, so the computed bottom-right corner was only ever a request; and the window needed its own renderer entry, its own position arithmetic, and listener bookkeeping on the parent's move/resize. The component instead is one element the preload appends to `document.body` with `position: fixed` at the bottom-right, styled in a **shadow root** so page CSS cannot reach it and `all: initial` so inherited page properties cannot leak into it. It is created on the first ready state, so a session with nothing to announce adds nothing to the page, and dismissing removes the element.
3. **This is the one sanctioned injection, and it reads nothing.** Entry 3 says the page stays the page; entry 12 makes page injection a per-plugin capability behind a warning. This toast is the exception, and it is narrow on purpose: it creates one host element, never queries YouTube's DOM or CSS, and holds no reference to anything the page owns. The music page is where the user is, so it is where the announcement belongs. The costs are real and accepted: it renders over the page (the player bar's right end, at the default 20px offset), and a page reload recreates the DOM and re-shows a toast the user had dismissed.
4. **Two command channels, one per trust boundary.** `update-state` pushes `{ checkOnStart, ready: { version, changelogUrl } | null }` to the settings window and to the music page. `update-command` (trusted to a local app document) carries `set-check-on-start` and nothing else; `update-toast-command` (trusted to the music origin) carries `install` and `changelog`. Splitting them is what keeps the trust table one channel to one sender class: the settings window may not launch a browser or a relaunch, and a page frame may not change a persisted setting. The changelog URL is composed in main (`release-links.ts`) and arrives validated, so the page cannot ask the OS to open a link it invented.
5. **Dismissing is page state, not main state.** The card removes itself and remembers the version it was dismissed for, so a later push (a settings toggle, a reload) cannot bring it back for that version. Main keeps no "already announced" bookkeeping; the update still installs on quit, and the menu keeps its "Restart to update" entry as the way back.
6. **`LOUNGE_FAKE_UPDATE=<version>` previews all of it.** With the flag set, the controller arms nothing and checks nothing; it publishes the state a finished download would produce, so the toast, the menu entry and the settings line can be seen without waiting for a release. It works in dev and in a packaged build alike, and `install` / `changelog` log instead of acting, so a preview cannot relaunch the app or open a `v0.0.0` 404. This is the "no second code path" objection to a test-only updater answered cheaply: the flag feeds the same `ready` state, it does not replace the updater.

Consequences: the app now has one element of its own inside the music page, which is a real dent in the "the page stays the page" rule — small, reviewed, and documented here and in the README's security model rather than left for a reader to discover. It also means the toast inherits the page's constraints: it is drawn over YouTube's layout, a full-screen video can cover it, and a reload resets a dismissal. In exchange, placement is one CSS rule that works on every compositor, the toast costs no window, no renderer entry and no position arithmetic, and the update surface is previewable with a single environment variable instead of waiting for a release.

## 15. Google sign-in: the navigation boundary is two origins wide, not one

**Accepted. Widens the "music page only" rule by exactly the pages sign-in needs, and by nothing else.**

Context: the _Sign in_ button in the music page did nothing at all. It is not a dialog — it is an ordinary link to `accounts.google.com/ServiceLogin`, which after adding the account redirects through YouTube back to `music.youtube.com`. The window refused both shapes of that navigation: `will-navigate` cancelled any URL off the music origin, and `setWindowOpenHandler` denied every popup, so the click landed nowhere. Nothing in the docs said sign-in was unsupported, which is why it read as a bug rather than a policy. "No accounts" in the README means the app has none of its own; the YouTube session belongs to the user and lives in the app's Chromium profile, and `docs/PRIVACY.md` already says so.

Decision, in six parts:

1. **An allowlist of sign-in pages, matched by parsed origin.** `accounts.google.com`, `accounts.youtube.com`, `consent.google.com` and `consent.youtube.com`, plus one path-scoped exception: `www.youtube.com/signin`, the hand-off page `continue` points at, which answers with a redirect to the music page. Admitting all of `www.youtube.com` would hand the window the entire video site, so the host is admitted only on that exact path. As with the music origin, comparison is by parsed origin, never by prefix: `accounts.google.com.evil.test` is a different origin, which is the whole point of a rule (`shared/sign-in-origin.ts`).
2. **The transition is checked, not just the target.** The music page is always reachable — it is home, and a window that drifted must be able to come back. A sign-in page is reachable only FROM the music page or from another sign-in page. That is what stops the exception being used to walk a foreign document into the window (`main/navigation-policy.ts`).
3. **Popups stay denied; a sign-in popup is steered into the music window instead.** Taking the popup over keeps the flow in the session that holds the cookies, and avoids a second `BrowserWindow` the app does not track, which the snapshot, transport and video rules would all have to learn about.
4. **Nothing else in the app learns about Google.** The preload is origin-gated, so the bridge, the page transport and the video hook simply do not run on a Google page. The CDP interceptor attaches to the `webContents`, not to a document, so it survives the round trip and re-issues `Network.enable` on the way back. No new channel, no new sender class, no second trust table.
5. **There is a way back, because the window has no address bar.** Abandoning Google's login form would otherwise strand the window on a page whose only affordance is a Google login form; _View → Back to YouTube Music_ loads the music page from any state.
6. **The cost is stated plainly.** While the window is on a Google page the app has no tracked page: state snapshots skip the window, and the now-playing panel and plugin overlays show the last state until the music page returns. A minute of stale player state during sign-in is a fair price for a button that works.

Not done on purpose: **no user-agent spoofing.** Google can refuse sign-in from an embedded browser with `disallowed_useragent`, which arrives as an error page, not as a dead button. The plain `ServiceLogin` form used here does not consult the user agent, so a spoof would be a change with no observed failure behind it; it belongs in its own entry if someone ever sees that page.

Consequences: the security model is now "the window shows the music page, Google's sign-in pages, or one of our own local documents", which is still a closed set a reader can check against two files, and the rule that a page cannot navigate the window anywhere else is unchanged. It is also the second place where the app's own definition of "the page" had to be widened after reality disagreed with it (entry 12 was the first), so a future feature that needs a third origin should expect the same treatment rather than a broader wildcard.

## 16. Dependencies: update to latest, then pin exact — no carets

**Accepted. Every version specifier in every workspace `package.json` is exact; upgrades are deliberate events, not side effects of `pnpm install`.**

Context: the same audit that introduced the workspace supply-chain policy (`pnpm-workspace.yaml`: minimum release age, exotic-subdep blocking, no downgrades) left one hole — a caret range still lets any registry publish decide what a fresh clone builds with. A `^45.6.1` that resolved to `45.6.5` last week is a different build than it resolves to next week, and the lockfile only holds that line on machines that keep it.

Decision, in four parts:

1. **Exact specifiers everywhere.** `pnpm update --save-exact` writes the lockfile-resolved version into the manifest, so "pinned" means pinned to the version the audit actually tested, not to an arbitrary floor. New dependencies are added with `-E`.
2. **Upgrading is an explicit command** (`pnpm -r update --latest`), then the gate (`pnpm turbo lint typecheck test build`) decides whether it lands. The lockfile diff in a PR now says exactly what changed — the same audit discipline applied to the app's own code, extended to its inputs.
3. **Transitive audit findings are triaged by reachability, not patched blind.** The known advisory set lives entirely in build-time tooling (`dbus-next`'s denied optional `usocket` native chain and `electron-builder`'s packagers), processing repo-local input on a maintainer machine; none of it ships in the app. Forcing major-bumped `pnpm.overrides` into a chain that never executes adds churn to every future resolution for no reachable risk reduction. When a chain refreshes upstream, its findings are re-triaged.
4. **`@types/node` deliberately stays on the 24 line while CI runs Node 22.** The 26 typings declare APIs Node 22 does not have, so typecheck would stop being a gate for exactly the cross-version mistakes the two-runtime setup can produce. It moves when the CI pin moves.

Consequences: upgrades no longer arrive silently, and a stale dependency is a visible decision instead of an accident. The cost is paid by whoever wants a patch: `pnpm -r update --latest` plus the gate, instead of nothing. That is the point.

## 17. Revision of entries 12/13: consent and trust enforced in the main process

**Accepted. Tightens entries 12 and 13 from UI promises to main-process enforcement, and gives the self-update feed a trust anchor the app verifies itself.**

Context: the repo audit found the consent and update guarantees were enforced only by convention. The DOM-injection confirmation existed solely in the settings window's renderer; the page could ask `update-toast-command` to relaunch the app at any moment; and the update feed's only integrity check was a checksum carried inside the feed itself — a compromised feed vouches for its own payload.

Decision, in three parts:

1. **The DOM-injection confirmation is enforced in main.** `settings-command` `enable` for a plugin with `capabilities: { dom: true }` is refused unless the command carries `confirmedWarning: true` (new optional field on the wire schema), which only the settings renderer's second click sets. Entry 12's "nothing is gated" is thus no longer literally true: the gate is the same two-click consent, now held where a renderer bug or a second IPC surface cannot skip it.
2. **A relaunch needs a recent announcement.** The page's `install` is honored only within five minutes of the ready push (the lifetime of the toast it belongs to); the menu's _Restart to update_ uses a separate trusted entry with no time window. Beyond the window nothing relaunches mid-session — the pending update still installs on quit.
3. **The feed has a signature the app checks.** electron-updater verifies only the feed-carried `sha512` and offers no update-manifest key in electron-builder 26, so `updater.ts` pins an Ed25519 public key and refuses to treat a download as `ready` until a sidecar `latest-linux.yml.ed25519` verifies with Node's crypto (fail-closed once a key is pinned: a refusal also clears `autoInstallOnAppQuit`, or the refusal would be cosmetic). No key pinned means one explicit log line and the old behavior — the pin, and producing the sidecar signature in the release workflow, are maintainer tasks tracked outside the code.

Consequences: the two-click flow, the toast and the menu keep their UX, but their authority now lives in main. The cost is key custody again (entry 16's trade-off, extended to the feed): a leaked key is a re-pin, and an unsigned feed is a visible refusal rather than a silent acceptance.

## 18. Revision of the macOS-activate core rebuild: the interceptor re-targets, the core persists

**Accepted. Replaces the rebuild-on-activate fix (#45's follow-up) with retargeting: the integration core survives a music-window close + activate, and the fresh window is handed to its interceptor instead of building a second core.**

Context: `activate` used to rebuild the core because the first core's CDP interceptor was bound to the closed window's `webContents`. The rebuild left three holders bound to the first core's store — the plugin runtime, MPRIS (its store and its `raise` closure over the first window), and the window-geometry binding — so plugin state and MPRIS read a dead store for the rest of the session, and geometry stopped persisting.

Decision, in two parts:

1. **The interceptor gains `retarget`** (and the core exposes it): detach from the dead target, rebind the debugger, re-attach and re-enable the Network domain on the fresh page. The store, the resolver and every subscriber built on them stay live — exactly what makes the store holders valid without re-pointing. The volume loop (#51) and the push service (#52) hold no per-core wiring that a rebuild would have stranded, and the store the plugins, MPRIS and the loop write through never changes identity.
2. **The per-window seams are rebound per window, not per core**: geometry persistence moves into `bindWindowGeometry`, called for every music window, and MPRIS's `raise` reads the app's tracked music window per call instead of closing over the one it started with.

Consequences: after close + activate, plugin state, MPRIS and the volume loop read the live core's store with no re-pointing logic to forget, and the store's state (track, queue, volume) survives the window swap instead of resetting. The cost: a retargeted core keeps the previous session's state on a fresh page until the new page's own facts arrive, which is the same behavior a reload already has.

## 19. Push targeting: subscriptions narrow delivery inside the trust rule, never outside it

**Accepted. Broadcast channels may declare themselves subscription-targeted (`state-snapshot` first): main keeps per-window subscription records and cuts delivery down to subscribed windows, but only among windows the origin-trust rule already accepts.**

Context: `state-snapshot` was pushed to every open window on every store update, so each non-subscribing window (the music window, overlay panels) multiplied the build, the schema validation and the IPC clone per tick — several full snapshot builds per second of playback even when nothing listened. Delivery could not simply stop, though: subscribed views (debug overlay, floating lyrics) must converge immediately, including on reload. The report needs a targeting rule that saves the work without ever widening who may receive state.

Decision, in three parts:

1. **The bridge reports subscriptions, main decides targeting.** The preload bridge fires a `subscription-command` invoke on every `subscribe()` and on the unsubscribe it returns; main records per-`webContents` refcounts (`snapshot-subscriptions`). The push service's target selection becomes `selectSnapshotTargets` ∩ subscribed: a record may only NARROW delivery among windows the origin-trust rule already accepts, and `apply` re-checks `isSnapshotDocumentUrl` so an untrusted origin gains nothing by subscribing.
2. **Records never outlive their document.** A main-frame navigation or reload drops the record (the fresh document re-subscribes and is primed then; in-place SPA navigations keep the record), a destroyed `webContents` drops it, and the watcher pair that observes those events is disposed when the record goes, so cycles never stack stale listeners.
3. **Payload work is per broadcast, not per window.** The push service resolves targets first (zero targets ⇒ no build at all), builds the payload once, and validates it once at the IPC boundary (`bridge.sendAll`) before fanning out. Validation never moves out of the trust boundary.

Consequences: windows that never subscribe cost zero snapshot work per tick; subscribing windows are primed on registration and converge immediately; and the trust model is unchanged — subscriptions ride the same renderer→main invoke gate as everything else, and every delivery decision is still the origin-trust rule's to make first. The cost: a subscribing window's state is one registration behind a `did-finish-load` it cannot observe, which priming closes, and each new broadcast channel must decide explicitly whether its delivery is subscription-narrowed.
