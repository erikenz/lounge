# Decisions

Architecture decisions for Lounge, in the order they were made. Each entry records the context, the decision and what it costs, so a later reader can see why the code looks the way it does and what would have to change to revisit it.

Status values: **accepted** (in force), **superseded** (replaced by a later entry), **noted** (documented fact, no action). Where a later entry revises or amends only part of an earlier one, the status names the part and links to the revision.

## Index

| #               | Decision                                                                                    | Status                                                                               |
| --------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [1](#entry-1)   | Node 26.13.1 for local development, Node 22 pinned in CI                                    | Accepted                                                                             |
| [2](#entry-2)   | CI uses current stable action majors pinned to SHAs, not the v4 majors in the spec          | Accepted                                                                             |
| [3](#entry-3)   | CommonJS main and preload bundles; renderer builds only the local pages                     | Accepted                                                                             |
| [4](#entry-4)   | Bundle the workspace `@lounge/*` packages into the app                                      | Accepted                                                                             |
| [5](#entry-5)   | Source-only packages, and the contracts they carry                                          | Accepted                                                                             |
| [6](#entry-6)   | Fixture recording: redaction, local-only fixtures, synthetic naming                         | Accepted                                                                             |
| [7](#entry-7)   | Recorded fixtures were purged from git history                                              | Noted                                                                                |
| [8](#entry-8)   | Plugin framework: first-party plugins, overlays own their DOM, config access                | Accepted (revised by [12](#entry-12), [17](#entry-17), amended by [20](#entry-20))   |
| [9](#entry-9)   | Packaging: electron-builder, Linux-only targets, signed artifacts, generated icon           | Accepted (amended by [13](#entry-13))                                                |
| [10](#entry-10) | Release flow: tag push → full turbo gate → Linux artifacts → GitHub release                 | Accepted                                                                             |
| [11](#entry-11) | Picture-in-picture is page-triggered only                                                   | Noted                                                                                |
| [12](#entry-12) | Revision of entry 8: DOM injection is a declared, per-plugin capability                     | Accepted (revised by [17](#entry-17); first-party clause amended by [20](#entry-20)) |
| [13](#entry-13) | Self-update: AppImage only, one check per start, download then install on quit              | Accepted (amends [9](#entry-9); revised by [17](#entry-17))                          |
| [14](#entry-14) | Update UI: a settings toggle and a corner toast                                             | Accepted (extends [13](#entry-13); amended by [17](#entry-17))                       |
| [15](#entry-15) | Google sign-in: the navigation boundary is two origins wide, not one                        | Accepted                                                                             |
| [16](#entry-16) | Dependencies: update to latest, then pin exact — no carets                                  | Accepted                                                                             |
| [17](#entry-17) | Revision of entries 12, 13 and 14: consent and trust enforced in the main process           | Accepted                                                                             |
| [18](#entry-18) | Revision of the macOS-activate core rebuild: the interceptor re-targets, the core persists  | Accepted                                                                             |
| [19](#entry-19) | Push targeting: subscriptions narrow delivery inside the trust rule, never outside it       | Accepted                                                                             |
| [20](#entry-20) | Local user plugins: user-installed means user-trusted, no signing, process separation later | Accepted (design; no loader in this tree yet)                                        |

---

<a id="entry-1"></a>

## 1. Node 26.13.1 for local development, Node 22 pinned in CI

**Status:** Accepted (Stage 1).

**Context:** The development machine runs Node 26.13.1; the repository declares `engines.node >= 22` and CI pins `node-version: "22"` with `pnpm install --frozen-lockfile`. The toolchain (electron-vite 6 / Vite 8, rolldown, `tsgo`, Vitest 5) runs on both, and 22 is the lowest version the feature set targets.

**Decision:** Develop on 26.13.1, declare `>= 22` as the floor, and prove the floor in CI by pinning Node 22 with a frozen lockfile.

**Consequences:** A real incompatibility with either version surfaces either in CI (22) or immediately in local development (26). This is documented and not a blocker. Raising the floor is a one-line change in `package.json` plus the CI workflow, and should happen only when a dependency requires it.

---

<a id="entry-2"></a>

## 2. CI uses current stable action majors, not the v4 majors in the spec

**Status:** Accepted (Stage 1).

**Context:** The spec sketched `actions/checkout@v4`, `actions/setup-node@v4` and `pnpm/action-setup@v4`. The workflows use the current stable majors instead: `actions/checkout@v7`, `actions/setup-node@v7`, `pnpm/action-setup@v6`, each pinned to a commit SHA with the release in a trailing comment. The point of the step is a reproducible install and a test run, not a specific action release; old majors are the thing that rots, while a moved tag would change what runs with repository permissions.

**Decision:** Use the current stable action majors, pinned by commit SHA in both `ci.yml` and `release.yml`. `pnpm/action-setup` additionally sets `version: 12.28.0`, matching `packageManager` in the root `package.json`.

**Consequences:** The workflow differs from the spec text on purpose. Because the actions run with repository permissions, upgrades are explicit reviewable changes to a SHA and its version comment; the pnpm version stays in lockstep with `packageManager`.

---

<a id="entry-3"></a>

## 3. CommonJS main and preload bundles; the renderer builds only the local pages

**Status:** Accepted (Stage 1).

**Context:** The app's product surface is a remote site plus a main-process integration layer. Local renderer code is the debug state monitor, the settings window and later the plugin overlays that load their own local documents. The update toast is not a renderer entry: it is a DOM component the preload builds into the music page (entry 14).

**Decision:**

- Main and preload are bundled as CommonJS by electron-vite 6.
- The preload **must** be CJS: a sandboxed renderer cannot load an ESM preload. This is a hard Electron constraint, not a preference, which is why the preload build sets `output: { format: "cjs" }` explicitly.
- The renderer build has exactly two entries: `debug/index.html` (opened when `LOUNGE_DEBUG_STATE=1`) and `settings/index.html` (opened by `Ctrl+,` or `LOUNGE_SETTINGS=1`). They land at `out/renderer/debug/index.html` and `out/renderer/settings/index.html`.
- The music window loads `https://music.youtube.com` directly, so no renderer bundle is ever injected into it. Plugin overlays load their own `data:` documents.

**Consequences:** No renderer framework, no renderer entry for the music window, and no build-time coupling to YouTube's page. Adding a local renderer surface means adding an entry and a `BrowserWindow` that loads it — never injecting into the music window. (Entry 12's per-plugin page injection and entry 14's toast are the two narrow, documented exceptions.)

---

<a id="entry-4"></a>

## 4. Bundle the workspace `@lounge/*` packages into the app

**Status:** Accepted (Stage 2; supersedes the earlier `externalizeDeps` exclusion approach).

**Context:** First iteration: `externalizeDeps: { exclude: ["@lounge/core", "@lounge/ipc", "@lounge/store"] }` so electron-vite bundled the workspace packages rather than leaving `require("@lounge/core")` in the output. Problem: the bundled packages are source-only TypeScript packages whose relative imports are extensionless (`./json`, not `./json.js`). That is valid for a bundler with Bundler-style resolution and invalid for real Node ESM, so leaving them external produced runtime module-resolution failures.

**Decision:** Both main and preload declare the external set directly and bundle everything else:

```ts
rolldownOptions: {
  external: ["electron", /^node:/],
}
```

`externalizeDeps.exclude` remains as a belt-and-braces declaration of the workspace packages, but the authority is the explicit `external` list: only `electron` and Node builtins stay external. Everything else — the workspace packages and their dependencies (including `zod`) — is bundled into the app. Build target is `node24`, because electron-vite 6 has no Electron 45 entry in its node-target table and would otherwise pick a needlessly old target. Production main and preload bundles are minified.

**Consequences:** The app output is self-contained; no `node_modules` resolution at runtime for workspace code. Adding a new workspace dependency requires it to be bundled by the explicit rule or kept out of the app bundle deliberately.

---

<a id="entry-5"></a>

## 5. Source-only packages, and the contracts they carry

**Status:** Accepted (Stage 2).

**Context:** The workspace packages are private TypeScript packages consumed directly by the app bundler and by typechecking.

**Decision:**

- `@lounge/core`, `@lounge/ipc`, `@lounge/plugin-kit` and `@lounge/testing` are consumed as TypeScript source: `"type": "module"`, `types`/`exports` pointing at `./src/index.ts`, `build` a no-op that explains itself.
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

- **Lyric timestamps** — `startTimeMs` is sanitised in the core parser, not at the IPC boundary: it must be finite and non-negative, then it is rounded to an integer. The wire contract requires non-negative integers, and a junk timestamp drops the line rather than producing an invalid lyric. Timed lines are also capped in the parser (1000 lines, issue #87), so a malformed payload cannot grow an unbounded lyrics array.

**Consequences:** No emitted JS to keep in sync for the source-only packages, so typecheck plus the bundler are the only correctness gates. A downstream consumer that needs emitted JavaScript means adding an emit step and repointing `exports` — not a change to the code.

---

<a id="entry-6"></a>

## 6. Fixture recording: redaction, local-only fixtures, synthetic naming

**Status:** Accepted (Stage 2).

**Context:** `tools/fixture-recorder` launches the built app with `LOUNGE_RECORD_FIXTURES=<dir>`; the app's fixture sink writes one JSON file per watched InnerTube request (`player`, `heartbeat`, `next`, `browse`, `get_lyrics`, `get_transcript`). Recording is off unless the env var is set, and the env switch is ignored in a packaged build.

**Decision:** Redaction before anything reaches disk:

- header **values** for `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-goog-authuser`, `x-goog-api-key`, `x-goog-visitor-id`, `x-youtube-identity` → `[redacted]`, at any depth;
- any URL query value ≥ 16 characters (`?token=…`, `ctoken`, `continuation`, `itct`, `key`) → `[redacted]`; the token character class includes unencoded base64 `+/=`; the params fixtures actually need (`v`, `prettyPrint`) are short;
- body keys in the token family (`token`, `ctoken`, `continuation`, `itct`, `atoken`, `key`, `visitorData`) when the value is a string ≥ 16 characters → `[redacted]`.

Defense in depth: after the app exits, the CLI rescans every recorded file for surviving `Authorization`/`Cookie` header values and exits non-zero on a leak.

Recorded fixtures are **gitignored** (`packages/testing/fixtures/recorded/`). They are the user's own session: the account's view of YouTube Music, including identifiers that survive redaction. A personal session recording does not belong in a public repository, even redacted. Replay tests skip when the directory is absent.

Synthetic fixtures stay in the repository and are genericized: invented "Example Artist" / "Sample Song" naming, no real channel or video identities, no session-derived values. They prove shape resilience; recorded traffic proves real-world coverage.

**Consequences:** CI never needs credentials or personal data, and contributors can run the full suite without a recording. Real-traffic validation is a local, human-in-the-loop step (a human must sign in once).

---

<a id="entry-7"></a>

## 7. Recorded fixtures were purged from git history

**Status:** Noted (Stage 2).

**Context:** `packages/testing/fixtures/recorded` had been committed before the local-only policy in entry 6. After token material was found in that directory, the path was purged from history.

**Decision:** Purge the path with `git filter-branch` and force-push the rewritten history (done by the user).

**Consequences:** History is rewritten; every existing clone must re-clone or hard reset. The `.gitignore` entry landed in the same change so the directory cannot be committed again by accident. Any future history surgery involving session data follows the same sequence: remove from the working tree, rewrite, force push, then verify no remote ref still reaches the blob.

---

<a id="entry-8"></a>

## 8. Plugin framework: first-party plugins, overlays own their DOM, config access

**Status:** Accepted (Stage 3; decision 3 revised by [entry 12](#entry-12), first-party-only rule amended by [entry 20](#entry-20), decision 4 rewritten after the audit).

**Context:** The open-source YouTube Music desktop app distributes plugins as patches to its own source, with community plugins catalogued at `plugins.youtube-music.dev`, and its plugin contract grants page-DOM and full main-process authority. Lounge does not copy that (see `docs/RESEARCH-2.md`).

**Decision:**

1. **First-party only, shipped in-repo (v1.0.0).** Plugins live under `plugins/<id>`, are reviewed like app code, and ship with the release. There is no dynamic loading, no download-at-runtime path and no registry in v1.0.0. A registry protocol with a versioned manifest, capability model and process separation would be the prerequisite for a download/registry path; local user-installed plugins follow the model in [entry 20](#entry-20).
2. **Two surfaces: `component` and `overlay`.** `component` is main-process logic against the integration core's reactive store. `overlay` opens OS overlay windows through `ctx.overlay(name, options)`; each overlay is one thin window (frameless, always-on-top, transparent-capable, non-resizable, no taskbar entry), and a plugin normally owns exactly one. Panels can also be opened on demand from the app menu.
3. **Overlay windows own their DOM.** A video-controlled overlay such as `precise-volume` renders its own `<video>` element and custom controls into its own window document, which the kit renders from inline HTML as a `data:` URL. Plugins never inject markup, CSS or selectors into the YouTube page and never depend on its internals — the same no-DOM-coupling rule the core already follows. _Revised by [entry 12](#entry-12): the no-injection rule is now per-plugin opt-in._
4. **Config access: `ctx.get` / `ctx.set` is the conventional path, not the only one.** Plugin config lives under `plugins.<id>` in `@lounge/store`; `ctx.set` merges the value at a dotted path and validates the resulting config against the plugin's `config` schema, which is mandatory (`ComponentConfig.schema` is required in the type, and a definition with no `config` block at all is rejected with `invalid-config` — issue #43 closed the unvalidated-write gap). But `PluginContext` also exposes `ctx.configStore`, and plugins may edit config — their own slice, another plugin's slice, and app keys the store accepts (`updates.checkOnStart`, `volume`, `window`, `plugins.*`) — as a supported power-tool. Direct store access is therefore not a contract violation. Every write still goes through `@lounge/store`'s root config schema validation on commit; the root schema constrains the app keys, while plugin slices remain opaque JSON under `plugins` and get their own plugin schema validation only when the write goes through `ctx.set` / `setPluginConfig(..., schema)`. The enforcement point is the config schema on write, not a monopoly on the API; trust rests on review of the in-repo code (and, for local plugins, the user-trusted statement in [entry 20](#entry-20)).
5. **Runtime enable/disable; editing a plugin requires an app reload.** Hot-reloading plugin changes is future scope, not v1.0.0.
6. **Cleanup is part of the contract.** Anything a plugin subscribes to, opens or timers must be released when it is disabled; the store's writer seam is the only write path for state, so snapshots stay immutable.

**Consequences:** The plugin set is small and auditable, the YouTube page stays untouched and sandboxed with `contextIsolation`, and config writes remain schema-checked at the store boundary. Direct config editing can bypass another plugin's own schema (the accepted cost of the power-tool), and third-party plugins from a registry or download path are impossible in v1.0.0 — deliberately, until a protocol that can be enforced exists. Local user-installed plugins are covered by entry 20.

---

<a id="entry-9"></a>

## 9. Packaging: electron-builder, Linux-only targets, signed artifacts, generated icon

**Status:** Accepted (Stage 5; AppImage artifact name amended by [entry 13](#entry-13)).

**Context:** Lounge ships as a Linux desktop app; artifacts need to be reproducible, inspectable and verifiable.

**Decision:**

- **Packager**: electron-builder configured in `apps/music/package.json` under `build`; `appId` is `com.loungemusic.app`, `productName` is `Lounge Music`, and output goes to `apps/music/release/`.
- **Targets**: `AppImage`, `deb` and `pacman`, built by `pnpm -F lounge-music dist` (`electron-vite build && electron-builder --linux --publish never`). `dist:dir` produces an unpacked directory for smoke-testing without packaging. Linux is the only target for v1; macOS and Windows would each need their own signing story first.
- **Signing**: the workflow signs every artifact, the update feed, and `SHA256SUMS` with the Lounge Releases GPG key (`*.sig` next to each file) whenever the `GPG_PRIVATE_KEY` secret is set, and publishes unsigned when it is not. The release body is registered as _no_ hand-written text at all — it is exactly GitHub's generated notes — so no release can claim a signature state it does not have, and none of it goes stale when the CI setup changes. Verification instructions and the key fingerprint live in `README.md`. (The update feed additionally carries a separate Ed25519 sidecar checked by the app; see [entry 17](#entry-17).)
- **Icon**: generated programmatically from original artwork by a generator script in `apps/music/build/`, so the icon is reproducible from source and carries no third-party licence obligation. There is no hand-edited binary asset in the tree that a later reader has to guess the provenance of.
- **Window class**: `StartupWMClass=com.loungemusic.app` in the `.desktop` entry, so the packaged window keeps matching the user's existing Hyprland/window-manager rules. Changing `appId` without changing `StartupWMClass` silently breaks those rules.

**Consequences:** Reproducible, licence-clean packaging on one platform, a verifiable signature chain from key fingerprint to bytes, and a release page that contains only the changelog. The cost is key custody — the private key lives in CI as a secret, so a leaked key needs a new identity, not a re-sign — and desktop warnings on machines that do not verify the signature.

---

<a id="entry-10"></a>

## 10. Release flow: tag push → full turbo gate → Linux artifacts → GitHub release

**Status:** Accepted (Stage 5).

**Context:** A tag is cheap to push and expensive to retract. Gating on the same command CI runs means a release cannot contain code that CI would have rejected, so the workflow duplicates the gate rather than trusting that CI ran on the tagged commit.

**Decision:** `.github/workflows/release.yml` triggers on `push` of tags matching `v*` (and `workflow_dispatch`), has `contents: write` (the only workflow that has it) and a per-tag `concurrency` group so two pushes cannot race. The order is deliberate:

1. `checkout@v7` (pinned by SHA, with `persist-credentials: false` — the job holds `contents: write`, so the checked-out token leaves disk once the tree is in place; `ci.yml` keeps the default since it has no write scope), `pnpm/action-setup@v6` (pinned by SHA; pnpm version `12.28.0` in the workflow and in `packageManager`), `setup-node@v7` (Node 22; `package-manager-cache: false` — a poisoned Actions cache entry would taint the build that becomes the published release, and a gated tag job can afford a cold pnpm store), `pnpm install --frozen-lockfile`.
2. `pnpm turbo lint typecheck test build` — the full gate, before any packaging step.
3. Install `libarchive-tools` (`bsdtar` for the pacman target) and `pnpm -F lounge-music dist` — AppImage, deb, pacman into `apps/music/release/`; assert `latest-linux*.yml` exists; write `SHA256SUMS`.
4. Sign: when `GPG_PRIVATE_KEY` is set, import it and detach-sign every artifact, the update feed and `SHA256SUMS` as `<file>.sig`; when `ED25519_PRIVATE_KEY` is set, sign each `latest-linux*.yml` as `<file>.ed25519` and verify the signature round-trip before upload.
5. `softprops/action-gh-release@v2` creates the release as a **draft** and uploads the artifacts, feed and checksums; a second upload adds the `.sig`/`.ed25519` files; a final step flips the draft to published. A signing failure therefore leaves an unpublished draft instead of a live release with unsigned assets.

Both workflows pin actions to commit SHAs with the release in a comment.

**Note:** `package.json` has an `e2e` script and `turbo.json` defines an `e2e` task (`dependsOn: ["build"]`, `cache: false`), but `ci.yml` has no e2e job. That is a known gap, not an oversight to paper over: the e2e task is not yet wired to a stable, headless-runnable suite, so neither CI nor the release workflow invokes it. Adding it is a workflow change once the suite is dependable; inventing a job that cannot pass would only hide the gap.

**Consequences:** One command (`git tag vX.Y.Z && git push --tags`) produces a reviewable release, and a failed signing step never publishes. The cost is a duplicated gate run and a workflow that must be kept in step with `ci.yml` — the gate step list is intentionally identical so drift is visible.

---

<a id="entry-11"></a>

## 11. Picture-in-picture is page-triggered only

**Status:** Noted (Stage 5).

**Context:** Chromium gates `requestPictureInPicture()` behind transient user activation: the call must happen in the same task as a real user gesture on that document. A main-process or overlay-window caller has no such activation, so the `picture-in-picture` plugin cannot open PiP by itself.

**Decision:** The plugin renders a panel button that asks the page to enter PiP, and the actual activation is the user's click in the page context. This is a documented plugin limitation, not a bug to work around — the alternatives (synthetic events, injecting a click, running in the page world) all break the no-page-DOM, no-injection boundary in entry 8.

**Consequences:** PiP works when the user triggers it, and the plugin advertises that honestly instead of promising a global toggle it cannot deliver.

---

<a id="entry-12"></a>

## 12. Revision of entry 8: DOM injection is a declared, per-plugin capability

**Status:** Accepted (Stage 6; revises [entry 8](#entry-8), decision 3; revised by [entry 17](#entry-17) for consent enforcement; first-party-only clause amended by [entry 20](#entry-20)).

**Context:** Entry 8 forbade page-DOM coupling outright. That rule is honest but not free — it makes a whole class of features users demonstrably want (visualizers, ambient effects, page-UI tweaks) impossible to ship without pretending the rule is bent. The wider ecosystem's chronic plugin-breakage reports are also evidence that injection is not free, so the choice was never "safe features" versus "risky features": it is whether the risk is labelled or hidden.

**Decision:** A plugin may declare `capabilities: { dom: true }` in its definition (`@lounge/plugin-kit`). Declaring is allowed and reviewed like any other first-party plugin code. Nothing about the window policy or sandbox changes; the kit's runtime is untouched. What changes is honesty:

1. **The user decides.** Only they enable a plugin, so only they can accept the risk. The settings window renders the capability declaration as a warning on the plugin's card and requires a second click on the toggle, on every enable — stateless, never remembered, so a later enable is as deliberate as the first. [Entry 17](#entry-17) moved the enforcement of that second click into main (`confirmedWarning`), so the gate is no longer only a UI convention.
2. **The risk is labelled, once, in one place.** The kit owns the standard warning text ("injects into the page — more likely to break when YouTube changes; open an issue if it breaks") and derives it in `describeSettings`, so the UI, the docs and a future plugin list cannot drift into three different promises. The issue link gives breakage a path instead of a shrug.
3. **A typo cannot hide a capability.** Unknown capability keys are rejected at registration (`unknown-capability`), because an ignored `{ DOM: true }` would mean an injecting plugin labelled plain — the one failure mode a labelling decision must not have.
4. **First-party in-repo plugins remain the only plugins in v1.0.0.** No dynamic loading, no registry, no download-at-runtime path, no new supply chain. The capability model entry 8 named as a prerequisite for a registry path does not exist and is not implied by this: a declaration nobody can enforce is a label, and labels only work for code that is reviewed. Local user-installed plugins follow the model in [entry 20](#entry-20).

**Consequences:** The no-injection rule becomes per-plugin opt-in rather than a global rule, and an injecting plugin is now a documented, accepted cost: it is more likely to break when YouTube changes the page, and breakage is reported as an issue rather than prevented. A plugin that injects without declaring is a review failure, not a runtime error — the app cannot detect it, and this entry does not pretend otherwise. Two plugins in the repository today declare `capabilities: { dom: true }` — `synced-lyrics` and `vim-mode`, both using the `ctx.inject.page` seam for user-facing page layers — so their cards carry the warning and the per-enable confirmation; every other plugin declares nothing. Nothing changes for a user who keeps such plugins off: their window, their risk surface and their app are exactly as before.

---

<a id="entry-13"></a>

## 13. Self-update: AppImage only, one check per start, download then install on quit

**Status:** Accepted (Stage 7; amends [entry 9](#entry-9) for the AppImage artifact name; revised by [entry 17](#entry-17) for feed trust, UI added by [entry 14](#entry-14)).

**Context:** `apps/music/src/main/updater.ts` shipped check-only — `autoDownload` and `autoInstallOnAppQuit` were both switched off, so a new version produced one log line and nothing else. An app distributed as a single file has no package manager to update it, so detection without installation is a feature only its author reads.

**Decision, in four parts:**

1. **One check per session, ten seconds after startup.** The delay keeps the check off the path of the first window, the CDP attach and the plugin startup; a failed check (offline, a GitHub hiccup) is logged and retried next session, never surfaced as an error dialog. `updates.checkOnStart` (entry 14) can turn the check off.
2. **Download in the background, install on quit.** `autoDownload` is on; `autoInstallOnAppQuit` starts off and is turned on only when the downloaded release verifies (entry 17). The update never restarts the app by itself — a relaunch in the middle of a track is the one thing an update must not do — so the next launch is the new version, and `install` (`quitAndInstall`) exists for a user who wants it now. That is the "Restart to update to x.y.z" entry in the Lounge menu, which exists exactly while a download is complete and disappears with it. The download is differential against the running AppImage, so a small version step is a small transfer.
3. **AppImage only, gated on `process.env.APPIMAGE`.** `electron-updater`'s `AppImageUpdater` replaces a file the user owns, which needs no elevation. A deb or pacman install belongs to the system package manager, where "install" means a root prompt; `electron-updater` 6.8 does ship `DebUpdater`/`PacmanUpdater`, but shipping a password prompt as a side effect of a startup check is a different feature with a different owner, so it is not enabled. The gate is the same variable the AppImage runtime exports and the one `electron-updater` itself refuses to run without, so a deb build logs one line and checks nothing.
4. **`appImage.artifactName` drops `${version}`.** `electron-updater` installs by moving the downloaded file over the running AppImage, and it only does that in place when the running file's name carries no version; with `lounge-music-0.5.0-x86_64.AppImage` it would write `lounge-music-0.6.0-x86_64.AppImage` _beside_ it, and whatever started the app (a menu entry, a shell alias) would keep starting 0.5.0 — discovering the update again every session and never applying it. The AppImage is therefore `lounge-music-x86_64.AppImage` (`appImage.artifactName` `lounge-music-${arch}.${ext}`) and is replaced in place; deb and pacman keep the versioned name from `linux.artifactName`, because a package file name is a label for a human, not an install path.

**Consequences:**

- The update path verifies trust in two layers: `electron-updater` checks the downloaded artifact against the feed's `sha512`, and since [entry 17](#entry-17) the app additionally verifies the feed's own Ed25519 signature sidecar against a public key pinned in `updater.ts`, refusing a download whose feed does not verify. The GPG `.sig` files CI writes next to the artifacts remain for humans verifying a download by hand (README), and the app never checks them or claims otherwise.
- A user who installed a pre-0.5.x AppImage whose file name carried the version keeps launching that old file; one rename to the new stable name (or one manual re-download) puts them on the self-updating path. Pre-1.0 one-time cost, not worth a migration mechanism that renames a user's file behind an update check.
- The cost of a session is one small HTTPS request when up to date; the visible surface is the menu entry while something is ready to install, plus the toast from entry 14.
- `updater.test.ts` covers the pure signature/URL helpers and the controller's fail-closed lifecycle (verification in flight, verified, refused, refused-then-verified), and `menu.test.ts` covers the menu entry. The install mechanics themselves live in `electron-updater` and are not faked meaningfully.

---

<a id="entry-14"></a>

## 14. Update UI: a settings toggle and a corner toast

**Status:** Accepted (Stage 7; adds the surface [entry 13](#entry-13) deliberately left out; amended by [entry 17](#entry-17)).

**Context:** Entry 13 made the AppImage check, download and install itself. That left two gaps a user can feel: no way to turn the check off, and no way to learn a version is waiting except a log line and a menu item that appears only once the download finishes.

**Decision, in six parts:**

1. **`updates.checkOnStart` is a config key, default on.** One boolean under a new root key (`updates`), so it rides the existing validated store instead of a second settings file. No `CONFIG_VERSION` bump and no migration: the schema supplies the default, so a document written before the key existed parses to it (pinned in `store.test.ts`, and in `@lounge/testing`'s API-drift test for the new exports). The settings window renders it in a new _App_ section above the plugin list. Turning it back on checks immediately — a toggle that appears to do nothing until the next launch is a toggle people click twice — and turning it off never cancels a completed download or a pending install, because dropping those would make the toggle a trap.
2. **The toast is a DOM component in the music page, not a window.** A first pass made it a frameless `BrowserWindow` parented to the music window. It was dropped for three reasons: a ~200px card does not deserve a second OS window; a client cannot place a window under native Wayland, so the computed bottom-right corner was only ever a request; and the window needed its own renderer entry, its own position arithmetic, and listener bookkeeping on the parent's move/resize. The component instead is one element the preload appends to `document.body` with `position: fixed` at the bottom-right, styled in a **shadow root** so page CSS cannot reach it and `all: initial` so inherited page properties cannot leak into it. It is created on the first ready state, so a session with nothing to announce adds nothing to the page, and dismissing removes the element.
3. **This is the app's one sanctioned injection, and it reads nothing.** Entry 3 says the page stays the page; entry 12 makes page injection a per-plugin capability behind a warning. This toast is the exception, and it is narrow on purpose: it creates one host element, never queries YouTube's DOM or CSS, and holds no reference to anything the page owns. The music page is where the user is, so it is where the announcement belongs. The costs are real and accepted: it renders over the page (the player bar's right end, at the default 20px offset), and a page reload recreates the DOM and re-shows a toast the user had dismissed.
4. **Two command channels, one per trust boundary.** `update-state` pushes `{ checkOnStart, ready: { version, changelogUrl } | null }` to the settings window and to the music page. `update-command` (trusted to a local app document) carries `set-check-on-start` and nothing else; `update-toast-command` (trusted to the music origin) carries `install` and `changelog`. Splitting them is what keeps the trust table one channel to one sender class: the settings window may not launch a browser or a relaunch, and a page frame may not change a persisted setting. The changelog URL is composed in main (`release-links.ts`) and arrives validated, so the page cannot ask the OS to open a link it invented. Entry 17 later time-boxed the page's `install` to five minutes after the ready push while keeping the menu's trusted install path separate.
5. **Dismissing is page state, not main state.** The card removes itself and remembers the version it was dismissed for, so a later push (a settings toggle, a reload) cannot bring it back for that version. Main keeps no "already announced" bookkeeping; the update still installs on quit, and the menu keeps its "Restart to update" entry as the way back.
6. **`LOUNGE_FAKE_UPDATE=<version>` previews all of it.** With the flag set, the controller arms nothing and checks nothing; it publishes the state a finished download would produce, so the toast, the menu entry and the settings line can be seen without waiting for a release. It works in dev and in a packaged build alike, and `install` / `changelog` log instead of acting, so a preview cannot relaunch the app or open a `v0.0.0` 404. This is the "no second code path" objection to a test-only updater answered cheaply: the flag feeds the same `ready` state, it does not replace the updater.

**Consequences:** The app now has one element of its own inside the music page, which is a real dent in the "the page stays the page" rule — small, reviewed, and documented here and in the README's security model rather than left for a reader to discover. It also means the toast inherits the page's constraints: it is drawn over YouTube's layout, a full-screen video can cover it, and a reload resets a dismissal. In exchange, placement is one CSS rule that works on every compositor, the toast costs no window, no renderer entry and no position arithmetic, and the update surface is previewable with a single environment variable instead of waiting for a release.

---

<a id="entry-15"></a>

## 15. Google sign-in: the navigation boundary is two origins wide, not one

**Status:** Accepted (widens the "music page only" rule by exactly the pages sign-in needs, and by nothing else).

**Context:** The _Sign in_ button in the music page did nothing at all. It is not a dialog — it is an ordinary link to `accounts.google.com/ServiceLogin`, which after adding the account redirects through YouTube back to `music.youtube.com`. The window refused both shapes of that navigation: `will-navigate` cancelled any URL off the music origin, and `setWindowOpenHandler` denied every popup, so the click landed nowhere. Nothing in the docs said sign-in was unsupported, which is why it read as a bug rather than a policy. "No accounts" in the README means the app has none of its own; the YouTube session belongs to the user and lives in the app's Chromium profile, and `docs/PRIVACY.md` already says so.

**Decision, in six parts:**

1. **An allowlist of sign-in pages, matched by parsed origin.** `accounts.google.com`, `accounts.youtube.com`, `consent.google.com` and `consent.youtube.com`, plus one path-scoped exception: `www.youtube.com/signin`, the hand-off page `continue` points at, which answers with a redirect to the music page. Admitting all of `www.youtube.com` would hand the window the entire video site, so the host is admitted only on that exact path. As with the music origin, comparison is by parsed origin, never by prefix: `accounts.google.com.evil.test` is a different origin, which is the whole point of a rule (`shared/sign-in-origin.ts`).
2. **The transition is checked, not just the target.** The music page is always reachable — it is home, and a window that drifted must be able to come back. A sign-in page is reachable only FROM the music page or from another sign-in page. That is what stops the exception being used to walk a foreign document into the window (`main/navigation-policy.ts`). The rule applies to page-initiated top-level navigations (`will-navigate`) and to server-side redirects (`will-redirect`, added for issue #32); in-page SPA route changes never emit those events and are untouched.
3. **Popups stay denied; a sign-in popup is steered into the music window instead.** The same steering takes a same-origin music popup into the tracked window. Taking the popup over keeps the flow in the session that holds the cookies, and avoids a second `BrowserWindow` the app does not track, which the snapshot, transport and video rules would all have to learn about.
4. **Nothing else in the app learns about Google.** The preload is origin-gated, so the bridge, the page transport and the video hook simply do not run on a Google page. The CDP interceptor attaches to the `webContents`, not to a document, so it survives the round trip and re-issues `Network.enable` on the way back. No new channel, no new sender class, no second trust table.
5. **There is a way back, because the window has no address bar.** Abandoning Google's login form would otherwise strand the window on a page whose only affordance is a Google login form; _View → Back to YouTube Music_ loads the music page from any state.
6. **The cost is stated plainly.** While the window is on a Google page the app has no tracked page: state snapshots skip the window, and the now-playing panel and plugin overlays show the last state until the music page returns. A minute of stale player state during sign-in is a fair price for a button that works.

Not done on purpose: **no user-agent spoofing.** Google can refuse sign-in from an embedded browser with `disallowed_useragent`, which arrives as an error page, not as a dead button. The plain `ServiceLogin` form used here does not consult the user agent, so a spoof would be a change with no observed failure behind it; it belongs in its own entry if someone ever sees that page.

**Consequences:** The security model is now a closed set — the music window shows the music page or Google's sign-in pages, and the other app windows show only the app's own local documents — which a reader can check against two files, and the rule that a page cannot navigate the window anywhere else is unchanged. It is also the second place where the app's own definition of "the page" had to be widened after reality disagreed with it (entry 12 was the first), so a future feature that needs a third origin should expect the same treatment rather than a broader wildcard.

---

<a id="entry-16"></a>

## 16. Dependencies: update to latest, then pin exact — no carets

**Status:** Accepted.

**Context:** The same audit that introduced the workspace supply-chain policy (`pnpm-workspace.yaml`: `minimumReleaseAge: 1440`, `blockExoticSubdeps: true`, `trustPolicy: no-downgrade`) left one hole — a caret range still lets any registry publish decide what a fresh clone builds with. A `^45.6.1` that resolved to `45.6.5` last week is a different build than it resolves to next week, and the lockfile only holds that line on machines that keep it. The later trust-hardening work (issue #86, PR #92) also showed that some advisories in the transitive graph are actually reachable and need exact overrides, not just reachability triage.

**Decision, in four parts:**

1. **Exact specifiers everywhere.** `pnpm update --save-exact` writes the lockfile-resolved version into the manifest, so "pinned" means pinned to the version the audit actually tested, not to an arbitrary floor. New dependencies are added with `-E`.
2. **Upgrading is an explicit command** (`pnpm -r update --latest`), then the gate (`pnpm turbo lint typecheck test build`) decides whether it lands. The lockfile diff in a PR now says exactly what changed — the same audit discipline applied to the app's own code, extended to its inputs.
3. **Transitive audit findings are triaged by reachability, not patched blind; reachable ones get exact overrides.** The two reachable advisories found by the trust-hardening audit are pinned globally in `pnpm-workspace.yaml` (`semver` for update-feed parsing, `xml2js` for D-Bus introspection XML). The rest of the advisory chain lives in the denied-build `dbus-next > usocket > node-gyp@7.1.2 > request` subtree and its overrides (`tar`, `glob`, `form-data`, `qs`, `tough-cookie`, `uuid`) are scoped to that subtree so electron-builder's own tar/form-data/uuid chain is left intact. Their build scripts (`usocket`, `electron-winstaller`) are denied in `pnpm-workspace.yaml`, so the chain never executes in the app. When a chain refreshes upstream, its findings are re-triaged.
4. **`@types/node` deliberately stays on the 24 line while CI runs Node 22.** The 26 typings declare APIs Node 22 does not have, so typecheck would stop being a gate for exactly the cross-version mistakes the two-runtime setup can produce. It moves when the CI pin moves.

**Consequences:** Upgrades no longer arrive silently, and a stale dependency is a visible decision instead of an accident. The cost is paid by whoever wants a patch: `pnpm -r update --latest` plus the gate, instead of nothing. That is the point.

---

<a id="entry-17"></a>

## 17. Revision of entries 12, 13 and 14: consent and trust enforced in the main process

**Status:** Accepted (amends [entry 12](#entry-12), [entry 13](#entry-13) and [entry 14](#entry-14); fail-closed completion in PR #92 / issue #86).

**Context:** The repo audit found the consent and update guarantees were enforced only by convention. The DOM-injection confirmation existed solely in the settings window's renderer; the page could ask `update-toast-command` to relaunch the app at any moment; and the update feed's only integrity check was a checksum carried inside the feed itself — a compromised feed vouches for its own payload. The first implementation also armed `autoInstallOnAppQuit = true` as soon as `electron-updater` loaded, before the feed signature verified, so a quit during verification could still install an unverified AppImage, and a refused feed never re-enabled install-on-quit after a later verified download.

**Decision, in three parts:**

1. **The DOM-injection confirmation is enforced in main.** `settings-command` `enable` for a plugin with `capabilities: { dom: true }` is refused unless the command carries `confirmedWarning: true` (new optional field on the wire schema), which only the settings renderer's second click sets. Entry 12's "nothing is gated" is thus no longer literally true: the gate is the same two-click consent, now held where a renderer bug or a second IPC surface cannot skip it.
2. **A relaunch needs a recent announcement.** The page's `install` is honored only within five minutes of the ready push (the lifetime of the toast it belongs to); the menu's _Restart to update_ uses a separate trusted entry with no time window. Beyond the window nothing relaunches mid-session — the pending update still installs on quit.
3. **The feed has a signature the app checks.** `electron-updater` verifies only the feed-carried `sha512` and offers no update-manifest key in electron-builder 26, so `updater.ts` pins an Ed25519 public key (`UPDATE_FEED_PUBLIC_KEY`) and refuses to treat a download as `ready` until a sidecar `latest-linux.yml.ed25519` verifies with Node's crypto. The release workflow produces that sidecar from the repository secret `ED25519_PRIVATE_KEY` (raw Ed25519 over the feed, verified round-trip before upload). Fail-closed is completed by PR #92 (issue #86): `activateUpdater()` initializes `autoInstallOnAppQuit` to `false`, and `offerReady()` flips it `true` only on the verified path before publishing; a refusal clears/leaves it false, so a quit during the verification window cannot install an unverified AppImage and a refused-then-verified session recovers. An empty key still means one explicit log line and the old checksum-only behavior, kept for forks/tests; the current tree pins the key.

**Consequences:** The two-click flow, the toast and the menu keep their UX, but their authority now lives in main. The cost is key custody again (the trade-off from entry 9, extended to the feed): a leaked key is a re-pin, and an unsigned or mismatched feed is a visible refusal rather than a silent acceptance. `updater.test.ts` covers the pure verifier and the controller lifecycle (in-flight, verified, refused, refused-then-verified).

---

<a id="entry-18"></a>

## 18. Revision of the macOS-activate core rebuild: the interceptor re-targets, the core persists

**Status:** Accepted (replaces the rebuild-on-activate fix from issue #45's follow-up; issue #53).

**Context:** `activate` used to rebuild the core because the first core's CDP interceptor was bound to the closed window's `webContents`. The rebuild left three holders bound to the first core's store — the plugin runtime, MPRIS (its store and its `raise` closure over the first window), and the window-geometry binding — so plugin state and MPRIS read a dead store for the rest of the session, and geometry stopped persisting.

**Decision, in two parts:**

1. **The interceptor gains `retarget`** (and the core exposes it): detach from the dead target, rebind the debugger, re-attach and re-enable the Network domain on the fresh page. The store, the resolver and every subscriber built on them stay live — exactly what makes the store holders valid without re-pointing. The volume loop (issue #51) and the push service (issue #52) hold no per-core wiring that a rebuild would have stranded, and the store the plugins, MPRIS and the loop write through never changes identity.
2. **The per-window seams are rebound per window, not per core**: geometry persistence moves into `bindWindowGeometry`, called for every music window, and MPRIS's `raise` reads the app's tracked music window per call instead of closing over the one it started with.

**Consequences:** After close + activate, plugin state, MPRIS and the volume loop read the live core's store with no re-pointing logic to forget, and the store's state (track, queue, volume) survives the window swap instead of resetting. The cost: a retargeted core keeps the previous session's state on a fresh page until the new page's own facts arrive, which is the same behavior a reload already has.

---

<a id="entry-19"></a>

## 19. Push targeting: subscriptions narrow delivery inside the trust rule, never outside it

**Status:** Accepted.

**Context:** `state-snapshot` was pushed to every open window on every store update, so each non-subscribing window (the music window, overlay panels) multiplied the build, the schema validation and the IPC clone per tick — several full snapshot builds per second of playback even when nothing listened. Delivery could not simply stop, though: subscribed views (debug overlay, floating lyrics) must converge immediately, including on reload. The report needs a targeting rule that saves the work without ever widening who may receive state.

**Decision, in three parts:**

1. **The bridge reports subscriptions, main decides targeting.** The preload bridge fires a `subscription-command` invoke on every `subscribe()` and on the unsubscribe it returns; main records per-`webContents` refcounts (`snapshot-subscriptions`). The push service's target selection becomes `selectSnapshotTargets` ∩ subscribed: a record may only NARROW delivery among windows the origin-trust rule already accepts, and `apply` re-checks `isSnapshotDocumentUrl` so an untrusted origin gains nothing by subscribing. After PR #92, `isSnapshotDocumentUrl` shares the strict `isAppDocumentUrl` predicate (`file:` under `rendererRoot` or `data:text/html`) plus the music origin.
2. **Records never outlive their document.** A main-frame navigation or reload drops the record (the fresh document re-subscribes and is primed then; in-place SPA navigations keep the record), a destroyed `webContents` drops it, and the watcher pair that observes those events is disposed when the record goes (issue #83), so cycles never stack stale listeners.
3. **Payload work is per broadcast, not per window.** The push service resolves targets first (zero targets ⇒ no build at all), builds the payload once, and validates it once at the IPC boundary (`bridge.sendAll`) before fanning out. Validation never moves out of the trust boundary.

**Consequences:** Windows that never subscribe cost zero snapshot work per tick; subscribing windows are primed on registration and converge immediately; and the trust model is unchanged — subscriptions ride the same renderer→main invoke gate as everything else, and every delivery decision is still the origin-trust rule's to make first. The cost: a subscribing window's state is one registration behind a `did-finish-load` it cannot observe, which priming closes, and each new broadcast channel must decide explicitly whether its delivery is subscription-narrowed.

---

<a id="entry-20"></a>

## 20. Local user plugins: user-installed means user-trusted, no signing, no process separation in v1

**Status:** Accepted (design model; no local plugin loader ships in this tree yet, so [entry 8](#entry-8) decision 1 and [entry 12](#entry-12) decision 4 remain what the code enforces today). The model supersedes the first-party-only rule for local user plugins when the loader lands.

**Context:** Built-in plugins are reviewed in this repository and ship with the release. Local user plugins let a user run a plugin they wrote or installed themselves from a local directory, with no registry, download service or remote update path. The trust boundary is different from a registry: there is no publisher to authenticate and no review to rely on, only the user's decision to install and enable the code. Entry 8 named a versioned manifest, an enforced capability model and process separation as prerequisites for third-party plugins through a distribution path; none of that creates trust in a local file the user put on their own disk, and pretending otherwise would be ceremony. Plugin code still runs with main-process authority and access to the signed-in YouTube session, so the model has to say so plainly.

**Decision:**

1. **Local files only, no distribution path.** A local user plugin is code the user installs locally (a local plugin directory or file the app loads); there is no download-at-runtime, no registry, no remote update or fetch path. The loader is not in the current tree; this entry records the model it must follow.
2. **Same capabilities as built-in plugins.** A local user plugin gets the same `PluginDefinition` contract, surfaces (`component`, `overlay`, panels, seams), config access (including `ctx.configStore` per entry 8.4) and page-injection capability (`capabilities.dom`) as a built-in plugin. There is no sandbox, no reduced API and no separate capability grant. A malicious local plugin has the app's main-process authority and the signed-in session — that is the explicit threat statement, not a side note.
3. **Per-enable consent.** Each local plugin starts disabled and is enabled only by an explicit user action. The settings UI identifies it as a user-installed, unsigned plugin and requires a consent step for each enable (stateless, not a remembered blanket trust). Enabling is the user saying they trust this code on their machine.
4. **No signing; user-installed = user-trusted.** Local plugin code is not signed, has no publisher identity, no manifest signature and no verification chain. There is no gatekeeper between a plugin on disk and the app: installing and enabling a local plugin is the trust statement, and the only safety net is the user reading the code they run.
5. **Process separation is the future change of threat model, not v1.** Running plugins outside the main process behind enforced IPC and capability boundaries would change what a bad plugin can do, but it is a separate architectural project (enforced capability model, process lifecycle, IPC boundary, manifest), not part of local loading v1. Until then local plugins share the main process and the built-in plugin threat model; capability declarations remain labels and consent gates, not sandboxes.

**Consequences:** Users can extend Lounge with locally installed plugins without standing up a registry or a code-signing PKI. The cost is that any local plugin is equivalent to patching the app: it can read and write config (including other plugins' slices and app keys), register global shortcuts, open overlay windows, request blocked URLs, and inject into the page if it declares `dom` — and it can access whatever the main process can. There is no signing, revocation, publisher identity or automatic update; uninstalling means removing the plugin from disk and clearing its config if desired. Process separation, if it ever ships, is a new decision that supersedes this entry's threat-model statement; until then, do not describe capability declarations as a sandbox.
