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
3. **Overlay windows own their DOM.** A video-controlled overlay such as `precise-volume` renders its own `<video>` element and custom controls into its own window document, which the kit renders from inline HTML as a `data:` URL. Plugins never inject markup, CSS or selectors into the YouTube page and never depend on its internals — the same no-DOM-coupling rule the core already follows.
4. **`ctx.get` / `ctx.set` is the only config path.** Plugin config lives under `plugins.<id>` in `@lounge/store`; `set` validates against the plugin's `config` schema when provided. Direct store or file access from a plugin is a contract violation.
5. **Runtime enable/disable; editing a plugin requires an app reload.** Hot-reloading plugin changes is future scope, not v1.0.0.
6. **Cleanup is part of the contract.** Anything a plugin subscribes to, opens or timers must be released when it is disabled; the store's writer seam is the only write path, so snapshots stay immutable.

Consequences: the plugin set is small and auditable, the YouTube page stays untouched and sandboxed with `contextIsolation`, and configuration flows through one validated path. The cost is that third-party plugins are impossible in v1.0.0 — deliberately, until a protocol that can be enforced exists.
