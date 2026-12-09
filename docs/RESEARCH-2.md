# RESEARCH-2 — Plugin frame: upstream YouTube Music vs Lounge

Status: closed. Decision: first-party plugins only, shipped in-repo, configured in the app's editor tab, no dynamic loading or registry in v1.0.0.

This document records how the open-source YouTube Music desktop app (`th-ch/youtube-music`, MIT) structures plugins, what its plugin system buys it, and why Lounge deliberately does not copy it.

## Upstream: how YouTube Music's plugin system works

Facts verified against the upstream repository (MIT, TypeScript, Electron + Vite).

**Plugins live inside the app's own source tree.** Built-in plugins are folders under `src/plugins/<plugin-id>/` (dozens of them: `precise-volume`, `synced-lyrics`, `sponsorblock`, `downloader`, `discord`, `scrobbler`, `equalizer`, `picture-in-picture`, `playback-speed`, …). There is no separate SDK package you install: a third-party plugin is a patch to the app's source.

**Each plugin is one entry module with a definition object.** Historically `plugin.js` (plus a `plugin.config.js` for its default config), registered in a checked-in `registry.js`. Current revisions use `src/plugins/<id>/index.ts` whose default export is `createPlugin({...})`, and the registry is generated at build time by a Vite plugin (`vite-plugins/plugin-importer.mts`) that globs `src/plugins/*/index.{js,ts,jsx,tsx}` into a `virtual:plugins` module. Same concept, generated instead of hand-maintained.

**The definition describes a plugin across all three processes.** The verified shape is: `name`, optional `description`/`authors`/`addedVersion`/`platform`, `config` (an object that includes `enabled: boolean`), `stylesheets`, `restartNeeded`, an optional Electron `menu` builder, and `backend` / `preload` / `renderer` sections. Each section may be a plain function or an object with `start` / `stop` / `onConfigChange` (renderer also gets `onPlayerApiReady`). The runtime calls `start` on enable and `stop` on disable, so runtime enable/disable is a real feature there too.

**Configuration is per-plugin and IPC-mediated.** The renderer context exposes `getConfig()` / `setConfig()` that go through `ipcRenderer.invoke` to `peard:get-config` / `peard:set-config`; the main process owns the config file and a settings UI renders each plugin's config. Defaults come from the plugin definition and are deep-merged with stored values.

**Plugins are privileged page-world code.** The `renderer` section in a plugin mutates the YouTube Music DOM directly, injects CSS through adopted stylesheets, and reaches into YouTube's in-page player API. The `backend` section receives the Electron `BrowserWindow` and full main-process APIs. `menu` plugs into the native menu. In practice a plugin is an ordinary patch to the application with the same authority as the app itself.

**Distribution is a community registry.** A separate registry site, `plugins.youtube-music.dev`, lists community plugins. Adding one means cloning its repository into `src/plugins/`, rebuilding the app, or using a fork that bundles it. The registry is a catalogue of patches, not a loader: the app does not download and execute plugin code at runtime.

## Lounge: what we build instead

- **First-party only.** Plugins are authored and reviewed in this repository, under `plugins/<id>`, and ship with the app. There is no third-party plugin install path and no plugin download at runtime.
- **A small, deliberate contract.** `@lounge/plugin-kit` defines `PluginDefinition { id, name, description?, component?, overlay?, config? }` and a `ctx` that provides the integration core's reactive store plus `ctx.get`/`ctx.set` for plugin-scoped config. Two surfaces, no process matrix: `component` is main-process logic, `overlay` is one thin OS window. See `plugins/README.md`.
- **Editor-tab configuration.** A plugin's `config` schema drives a basic form in the app's editor tab; the user is the final owner of what runs. No native menu contributions, no per-plugin settings pages.
- **Overlays own their DOM; the YouTube page stays untouched.** A video-controlled overlay such as `precise-volume` renders its own `<video>` element and controls into its own frameless, always-on-top, transparent-capable window. Plugins do not inject markup, CSS or selectors into `music.youtube.com` unless they declare the DOM-injection capability (see `plugins/README.md` and DECISIONS entry 12) and never depend on YouTube's DOM.
- **YouTube data arrives through the core, not the page.** The integration core reads InnerTube traffic over CDP in the main process and publishes immutable state snapshots; plugins subscribe. No plugin attaches its own CDP session (a second `Debugger.attach` on the same target throws).
- **Runtime enable/disable, reload to change code.** Same interaction as upstream, without the reload machinery: editing a plugin requires an app reload; hot-reloading plugin changes is future scope.

## Comparison

| Axis             | Upstream YouTube Music                                             | Lounge v1.0.0                                                                 |
| ---------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Plugin origin    | Mostly in-tree; community patches applied to source                | In-tree only, reviewed in this repo                                           |
| Distribution     | Registry catalogue + rebuild/fork                                  | Ships with the app release                                                    |
| Plugin authority | Full main process, Electron `BrowserWindow`, page DOM, native menu | Store reads/writes, `ctx.get`/`ctx.set`, one overlay window                   |
| YouTube page DOM | Read and written by plugins                                        | Never touched; network-derived state only                                     |
| Config           | Main-process file via IPC, per-plugin settings UI                  | `plugins.<id>` in `@lounge/store`, editor-tab basic form, `ctx.get`/`ctx.set` |
| Enable/disable   | Runtime                                                            | Runtime                                                                       |
| Code changes     | Rebuild (or dev server)                                            | Reload the app                                                                |
| Trust model      | Trust the patch (and its source)                                   | Trust the repo you already audited                                            |

## Why the divergence

1. **First-party trust.** A plugin with main-process and page-world authority is the whole attack surface of the app. Keeping plugins in-repo means every line that runs is code reviewed under the same rules as the app, installed through the same lockfile with the workspace's supply-chain policy (`minimumReleaseAge`, `blockExoticSubdeps`, `trustPolicy: no-downgrade`), and shipped as a signed build. Nothing is fetched at runtime.
2. **No registry protocol v1.0.0.** Upstream's registry is a catalogue; it does not define a manifest with a name, version, permissions, entry point, integrity hash or publisher identity — the things a loader would need to install and sandbox code safely. Protocol v1.0.0 does not exist, so there is nothing to implement against.
3. **The security baseline would have to be given up.** The app runs the YouTube Music page sandboxed with `contextIsolation`, `nodeIntegration` off and no cross-origin navigation. Arbitrary third-party plugin code either runs in that page (breaking the baseline) or in the main process (breaking isolation entirely). A permission model, per-plugin capability gating and process separation would be prerequisites, and each is a project of its own.
4. **Surface we do not need.** The plugin set we ship — precise volume, skip clipboard, channel defaults, volume step — needs the store, config and an overlay window. None of it needs page DOM access, native menus, or cross-process plugin sections. The smaller contract is the correct model for the correct behaviour.
5. **Reversibility.** Starting narrow is cheap to widen later; starting wide is expensive to narrow once users and plugins depend on it.

## What would have to exist before third-party plugins

Documented, not scheduled. If the need appears after v1.0.0, the minimum prerequisite set is:

- a registry protocol with a versioned manifest: id, semver, compatible app range, declared capabilities, entry point, integrity hash, publisher signature;
- a capability model (store read, store write, config, overlay window, network) that is enforced, not documented;
- process separation so plugin code never shares a context with the YouTube page or the main process's privileged objects;
- an install/update/uninstall path with revocation and a trust UI that states plainly what a plugin may do;
- a pinned compatibility story: plugin changes must never silently break a user's player.

Until all of that exists, the extension point is: open a PR against this repository.
