# Writing a Lounge plugin

This is the authoring guide for the plugin contract implemented in `@lounge/plugin-kit`. It describes what a plugin may do, what it must not do, and how configuration flows.

Plugins are **first-party**: they live in this repository under `plugins/<id>`, they are reviewed like application code, and they ship with the app. There is no dynamic plugin loading, no remote registry and no download-at-runtime path in v1.0.0 (see `docs/RESEARCH-2.md` for why).

## The plugin set

Twelve plugins ship with the app, in registration order. Together they exercise every surface the contract has: `component`, `overlay`, `config`, `settings`, the panel-command path and each optional seam. The list lives in `firstPartyPluginDefinitions` (`apps/music/src/main/plugins.ts`); this table is the map from that list to what each plugin proves, and the plugin count follows the directories under `plugins/`.

| Plugin id            | Contract surface it exercises                                        | Injects into page |
| -------------------- | -------------------------------------------------------------------- | ----------------- |
| `precise-volume`     | `component` + `overlay` (video-controlled overlays) + panel commands | no                |
| `skip-clipboard`     | `component` + `config`                                               | no                |
| `channel-defaults`   | `component` + `overlay` + `config`                                   | no                |
| `volume-step`        | `component` + `overlay` + `config`                                   | no                |
| `shortcuts`          | `component` + `overlay` + `keys` and `transport` seams               | no                |
| `adblocker`          | `component` + `overlay` + `requests` seam                            | no                |
| `picture-in-picture` | `overlay` only + `playback` seam                                     | no                |
| `playback-speed`     | `component` + `overlay` + `playback` seam                            | no                |
| `synced-lyrics`      | `component` + `overlay` + `settings` + `inject` seam                 | no                |
| `vim-mode`           | `component` + `settings` + `inject` seam (page-world key engine)     | no                |
| `notifications`      | `component` + `notify` seam, no overlay                              | no                |
| `sleep-timer`        | `component` + `overlay` + `transport` seam                           | no                |

The `Injects into page` column is the convention, not decoration: a plugin that declares `capabilities: { dom: true }` is marked `yes` in the table and gets the standard warning in the settings UI. No plugin declares it today, so every row says `no`.

A plugin's own `plugins/<id>/README.md` and its `config` schema are the authority on its specific behaviour. This document is the authority on the contract every plugin obeys.

## Package shape

A plugin is a source-only ESM TypeScript workspace package:

```
plugins/
  precise-volume/
    package.json      name: @lounge/plugin-precise-volume, type: module,
                      exports: { ".": "./src/index.ts" }
    src/
      index.ts        default export: the PluginDefinition
      ...             implementation modules
```

- Source-only, like `@lounge/core`: `exports` points at `./src/index.ts` and the app bundles it. There is no build step for a plugin package, and no emitted JavaScript to keep in sync.
- The workspace root already includes `plugins/*` in `pnpm-workspace.yaml`.
- The default export is the whole plugin. Nothing else is discovered, named or read by the host.

## The plugin definition

From `@lounge/plugin-kit`:

```ts
interface PluginDefinition {
  readonly id: string; // stable, /^[a-z0-9][a-z0-9._-]*$/i
  readonly name: string; // human-readable label
  readonly description?: string; // one sentence, shown in the plugin list
  readonly component?: PluginComponent; // main-process logic
  readonly overlay?: PluginOverlaySetup; // owns one OS window
  readonly config?: ComponentConfig; // editor-tab config schema
  readonly settings?: SettingsDescriptor; // what a settings UI renders (data only)
  readonly dependencies?: readonly string[]; // plugin ids that must be enabled first
  readonly capabilities?: { readonly dom?: boolean }; // what the plugin declares it does
}

type PluginComponent = (
  ctx: PluginContext
) => PluginDisposer | undefined | void;
type PluginOverlaySetup = (ctx: PluginContext) => Promise<void>;
type PluginDisposer = () => void;
```

`id` is load-bearing: it is the config namespace (`plugins.<id>`), the `plugin-storage/<id>.json` file name and the enable/disable key. Renaming it strands the user's config.

`dependencies` are plugin ids that must already be registered, and are enabled before the dependent. The registry validates the graph and fails loudly on a cycle or an unknown id rather than starting half a plugin.

`capabilities` is what a plugin says about itself beyond its id and name. It is a label, not a permission: nothing is gated, refused or sandboxed differently. The one capability today is `dom` — see [Declaring DOM injection](#declaring-dom-injection).

`component` and `overlay` are both optional, but a plugin with neither does nothing and should not ship.

### `component(ctx)`

Main-process logic that lives alongside the integration core. This is where a plugin reacts to playback and writes the state it owns.

- It reads the reactive store (`ctx.stateStore`, the `@lounge/core` snapshot: track, playability, playback, queue, lyrics, video hook health).
- It writes shared state **only** through the store's writer seam. Snapshots are immutable: replace a slice, never mutate an object you received.
- It subscribes reactively: state arrives as a store notification, not as something to re-read on a timer. A config read is the one exception — `@lounge/store`'s config store has no change event, so a value that must apply while the plugin is running has to be re-read. `synced-lyrics` does exactly that once a second for its `display` setting, and clears the interval in its disposer like any other resource.
- It returns a disposer (`PluginDisposer`) or nothing. The disposer runs when the plugin is disabled and on app shutdown. Every subscription, timer, IPC handler and listener the component creates must be released there. The kit closes the plugin's overlays itself; the component owns everything else.
- `component` is synchronous by contract. Start-up work is synchronous; long asynchronous work belongs in a task the disposer can cancel.

`component` is not a place to reach around the host: no direct store construction, no filesystem access, no Electron globals.

### `overlay(ctx)`

A thin OS window that a plugin owns. Opens windows through `ctx.overlay(name, options)` and resolves once setup is done:

```ts
interface OverlayOptions {
  readonly width: number;
  readonly height: number;
  readonly html?: string; // inline HTML rendered in the overlay
}

interface OverlayHandle {
  readonly name: string;
  close: () => void;
  focus: () => void;
}
```

The kit owns the window policy. Every overlay is frameless, always-on-top, non-resizable, transparent, hidden from the taskbar, shown on load, and has popup windows denied. The app owns `webPreferences` (preload, sandbox); the kit never imports Electron.

The overlay document comes from `options.html`, rendered as a `data:` URL. It is our code, loaded from our bundle: no file on disk, no remote origin, no network access of its own.

- **Video-controlled overlays (`precise-volume` style) render their own `<video>` element and their own custom controls into their own overlay window DOM.** They never render into YouTube's DOM and never depend on YouTube's CSS.
- Full DOM access inside the overlay's own document is allowed and expected.
- Overlay names are namespaced per plugin: two plugins may both own an overlay called `"editor"`, but one plugin owning the same name twice is a bug and throws `duplicate-overlay`.
- Overlays are closed by the kit when the plugin is disabled. A handle's `close` is for a plugin that wants to close one earlier.

Markup or selectors reach YouTube's own DOM only through a plugin that declares `capabilities: { dom: true }` — see [Declaring DOM injection](#declaring-dom-injection); none exists today. The other sanctioned way to touch the page is the optional `inject` seam (`ctx.inject.page`): a plugin may run its own interaction engine in the music page's world — `vim-mode` does, and draws a HUD and hint markers it creates itself — and only for user-facing interaction, never for reading state. Everything the app knows about playback still arrives through CDP and standard `<video>` events, and such an engine reports nothing back.

## Reading and writing plugin config

```ts
ctx.get<T>(path: string): T | undefined
ctx.set(path: string, value: unknown): void
```

- `path` is a dotted path inside the plugin's own config object, e.g. `"step"`, `"overlay.opacity"`. Empty segments and `__proto__` / `constructor` / `prototype` are rejected with `invalid-path`.
- `set` merges the value at `path` and validates the **resulting config object** against the plugin's schema. An invalid value throws `invalid-config` and the stored config is left untouched. The parsed result is what gets stored, so schema defaults apply on write.
- The plugin's config lives under `plugins.<id>` in the app config (`@lounge/store`), so it is namespaced, atomic-written and validated on load like everything else.
- **Every config read and write goes through `ctx`.** Direct access to the `@lounge/store` config store, to `config.json`, or to another plugin's config is a contract violation and is treated as a bug, not a shortcut. The context type exposes the underlying stores for host wiring and tests; plugin code uses `ctx.get` / `ctx.set` and `ctx.stateStore` only.

Config is versioned by convention: an object with an integer `version` field and the plugin's own migrations (`migrateConfig` from `@lounge/store`). A plugin carries its own migration history; there is no central migration table.

### Declaring the schema

`config` is `{ schema?: ConfigSchemaLike }`, where `ConfigSchemaLike` is structural: anything with `safeParse(value) → { success, data? }`. A zod object satisfies it, and `@lounge/plugin-kit` stays free of a zod dependency.

```ts
import { z } from "zod";

const plugin: PluginDefinition = {
  id: "volume-step",
  name: "Volume step",
  config: {
    schema: z.object({
      step: z.number().min(0.01).max(0.5).default(0.05),
    }),
  },
  // ...
};
```

That schema drives the basic config form in the editor tab as well as `ctx.set` validation.

### Declaring settings

`settings` tells the app's settings UI which scalar fields to render. It is **data only** (plain JSON, no validator): `config.schema` remains the only thing that accepts or rejects a value.

```ts
settings: {
  fields: [
    { key: "step", label: "Step size", type: "number", min: 0.01, max: 0.5, step: 0.01 },
    { key: "cap", label: "Limit", type: "number", min: 1, max: 1000 },
    { key: "notify", label: "Notify", type: "boolean" },
    { key: "label", label: "Label", type: "string" },
    { key: "mode", label: "Mode", type: "select", options: [{ value: "a", label: "A" }] },
  ],
}
```

- `key` is the same dotted path `ctx.set(key, value)` takes, so a UI write lands where the plugin reads.
- `min` / `max` / `step` describe the UI range; keep them inside what the schema accepts, or a value the UI offers will fail validation when it is written.
- Omit `settings` when the plugin has nothing to edit (state that lives in its own panel).
- The app reads it through `describeSettings(definition)` from `@lounge/plugin-kit`.

### Declaring DOM injection

A plugin that has to touch the page — a visualizer, an ambient effect, a page-UI tweak — declares it:

```ts
capabilities: { dom: true },
```

Declaring is allowed and reviewed like any other first-party plugin code. It buys **honesty, not permission**:

- The settings window shows the standard warning ("injects into the page — more likely to break when YouTube changes; open an issue if it breaks") on that plugin's card, and enabling it takes a second click on the toggle, every time.
- The plugin is marked `yes` in the table above.
- Nothing else changes: no gate, no new IPC message, no different window policy, no sandbox change. A plugin that injects **without** declaring `dom` is a review failure — a typo such as `{ DOM: true }` is rejected at registration (`unknown-capability`), so it cannot be silently labelled plain.
- An injected plugin is the most fragile thing in the app: YouTube's DOM is not a contract and changes without notice. That is the documented, accepted cost of running one (see `docs/DECISIONS.md` entry 12).
- Do not read playback state through the injected code. State still arrives through `ctx.stateStore`; injection is for the user-facing effect only.

No plugin in this repository declares it yet; the first one ships with its own spec.

### Panels read config at open time

A panel document is built inside `overlay(ctx)` and loaded as a `data:` URL, so config values baked into it (`step`, …) are captured when the panel opens. Changing such a setting later applies to the next open; a re-render would need a new window, since one plugin owning the same overlay name twice throws `duplicate-overlay`.

## Lifecycle

- **Enable and disable at runtime.** The host starts and stops plugins without restarting the app. `component` runs first, then `overlay` is awaited; if either throws, whatever was set up is torn down, the plugin's overlays are closed and the enable attempt rejects. A plugin never half-starts.
- Enabling is idempotent, and a plugin's declared `dependencies` are enabled first (in parallel, since they are independent of each other).
- Disabling runs the recorded disposers in reverse order (teardown mirrors setup) and then closes every overlay the plugin owned. Anything left behind is a leak.
- The enable list persists through the kit's own config slot (`plugins.plugin-kit.enabled`), so the user's selection survives a restart. `dispose()` tears everything down but leaves that list untouched.
- **Editing a plugin requires a reload.** Changed source is picked up on app restart. Hot-reloading plugin changes is explicitly out of scope for v1.0.0.
- Failures are loud, not silent: `PluginKitError` carries a machine-readable code (`invalid-id`, `duplicate-id`, `unknown-dependency`, `dependency-cycle`, `duplicate-overlay`, `invalid-config`, `invalid-path`, `overlay-unavailable`, `unknown-plugin`, `unknown-capability`, `disposed`), so a broken plugin is a logged startup error the app can skip, never a half-started plugin.
- `ctx.overlay` throws `overlay-unavailable` when the app did not inject an overlay window factory. That is a wiring bug, not a plugin bug.

## Ownership rules

1. State is read through `ctx` only. No second path to the store, the config file or the network layer.
2. Shared state is written through the store's writer only. No snapshot mutation.
3. A hook or component that mutates state must clean up on disable.
4. An overlay owns exactly one window and only its own document.
5. A plugin never attaches its own CDP session. A second `Debugger.attach` on the same target throws, and detaching breaks the integration core's interceptor. YouTube data arrives through the core's store.
6. No plugin may read or write another plugin's config or storage.

## Config flow, end to end

```
user -> editor tab (basic plugin config form, generated from `config.schema`)
     -> host validates and writes plugins.<id> via @lounge/store
     -> ctx.get in component/overlay observes it
     -> plugin applies the change
```

There is no hidden configuration channel. The editor tab is the user's surface; `ctx.get`/`ctx.set` is the plugin's. The user is the final owner of what runs in their player: nothing is enabled, downloaded or executed without their action.

## Skeleton

The shape of a video-controlled overlay plugin, trimmed to the contract:

```ts
import type {
  PluginDefinition,
  PluginDisposer,
  PluginContext,
} from "@lounge/plugin-kit";
import { z } from "zod";

const component = (ctx: PluginContext): PluginDisposer => {
  // React to the core's state. Writes go through the store's writer, never
  // by mutating the snapshot you received.
  const unsubscribe = ctx.stateStore.subscribe((state) => {
    void state.playback.paused;
  });

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowUp") {
      return;
    }
    const step = ctx.get<number>("step") ?? 0.05;
    const playback = ctx.stateStore.get().playback;
    ctx.stateStore.update({
      playback: { ...playback, volume: Math.min(1, playback.volume + step) },
    });
  };
  globalThis.addEventListener("keydown", onKey);

  return () => {
    unsubscribe();
    globalThis.removeEventListener("keydown", onKey);
  };
};

const overlay = async (ctx: PluginContext): Promise<void> => {
  // One frameless, always-on-top, transparent-capable window whose document is
  // ours. The overlay renders its own <video> + custom controls there; the
  // YouTube page is never touched.
  ctx.overlay("player", {
    width: 420,
    height: 240,
    html: "<!doctype html><html><body><video controls></video></body></html>",
  });
};

const plugin: PluginDefinition = {
  id: "precise-volume",
  name: "Precise volume",
  description: "Fine-grained volume with a player surface of its own.",
  config: {
    schema: z.object({
      step: z.number().min(0.01).max(0.5).default(0.05),
      overlay: z.boolean().default(true),
    }),
  },
  component,
  overlay,
};

export default plugin;
```

The authority is always the type exported by `@lounge/plugin-kit`, not this excerpt.

## DO / DON'T

| Do                                                               | Don't                                                                                        |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Read state from `ctx.stateStore` / `ctx.get`                     | Import the config store, read `config.json`, or construct your own store                     |
| Write through the store's writer                                 | Mutate a snapshot object, or keep state in module scope that nobody cleans up                |
| Render the overlay's video and controls in your own overlay HTML | Inject into the page without declaring `capabilities: { dom: true }`                         |
| Own your overlay windows by name via `ctx.overlay`               | Reuse a window name twice, share a window with another plugin, or attach to the music window |
| Return a disposer from `component` and close your handles        | Leave listeners, timers or IPC handlers behind when disabled                                 |
| Validate config through `config.schema`                          | Accept any JSON and hope; store non-JSON-serialisable values                                 |
| Consume YouTube data from `ctx.stateStore`                       | Attach a second CDP session, call YouTube endpoints yourself, or scrape the page             |
| Keep the plugin self-contained in `plugins/<id>`                 | Reach into another plugin's config or `plugin-storage/<other>.json`                          |
| Ship first-party code in this repo                               | Add a download/registry path, a remote plugin URL, or a postinstall fetch                    |

## Checklist before opening a PR

- [ ] `plugins/<id>` is a source-only ESM TS package with `exports: {".": "./src/index.ts"}`.
- [ ] Default export is a `PluginDefinition`; `id` is stable and matches `/^[a-z0-9][a-z0-9._-]*$/i`.
- [ ] `config.schema` provided and is the only validation path for config.
- [ ] Every `ctx.get`/`ctx.set` path is inside this plugin's namespace.
- [ ] `component` returns a disposer that releases everything it created.
- [ ] `dependencies`, if any, are registered and acyclic.
- [ ] No DOM coupling to the YouTube page and no second CDP attach — or, if the plugin really injects, `capabilities: { dom: true }` declared and the table above marked `yes`.
- [ ] `pnpm -F @lounge/plugin-<id> lint typecheck test` passes.
