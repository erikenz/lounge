# @lounge/plugin-kit

Plugin framework for Lounge: the §3.6 contract, a registry, a runtime and the OS overlay window seam. Pure TypeScript source (Bundler resolution) and **no Electron import** — the app injects a window constructor and a config store.

## Plugin contract

A plugin is a source-only ESM TS package under `plugins/<id>` whose default export is a `PluginDefinition`:

```ts
export default {
  id: "video-overlay",
  name: "Video overlay",
  description: "Floating video window with its own controls",
  config: { schema }, // optional; a zod object works (structural `safeParse`)
  component: (ctx) => {
    // main-process logic; return a disposer to clean up on disable
    const unsubscribe = ctx.stateStore.subscribe(render);
    return unsubscribe;
  },
  overlay: async (ctx) => {
    const handle = ctx.overlay("player", { width: 480, height: 270, html });
    // …
  },
} satisfies PluginDefinition;
```

`ctx` exposes `get`/`set` (plugin-scoped config), `overlay` (own OS window), `stateStore` (playback state) and `configStore`.

### Ownership rules

- **Config**: `ctx.get` / `ctx.set` are the only legal way to read or write a plugin's config. Going around them (e.g. `ctx.configStore.setPluginConfig`) is a contract violation; the kit owns path validation, schema validation and persistence.
- **DOM**: a plugin renders only into the overlay window it owns via `ctx.overlay`. Plugins never read or mutate YouTube's DOM; playback facts arrive through `ctx.stateStore`.
- **Cleanup**: timers, listeners and subscriptions must be released on disable. Return a disposer from `component`; the kit closes the plugin's overlays.

## Modules

| Module | Responsibility |
| --- | --- |
| `types` | `PluginDefinition`, `PluginContext`, `ComponentConfig` (§3.6) |
| `registry` | id uniqueness, dependency resolution, cycle detection |
| `runtime` | `enable`/`disable`/`enabled`/`dispose`, dependency-first activation, disposable tracking, persisted enable list |
| `overlay` | `OverlayWindowLike` seam, `createOverlayWindowFactory`, per-plugin overlay bookkeeping |
| `context` | plugin-scoped config paths and schema validation |

## API

```ts
createPluginRegistry(): PluginRegistry
// register(definition) | get(id) | list() | dependencies(id)

createPluginRuntime({
  registry,
  configStore,          // @lounge/store ConfigStore
  stateStore,           // @lounge/core LoungeStore
  overlayFactory,       // optional; ctx.overlay throws without it
  ctxFactory,           // optional override of createPluginContext
  onOverlayError,       // optional
}): PluginRuntime
// enable(id): Promise<void> | disable(id): void | enabled(): string[] | dispose(): void

createOverlayWindowFactory((options) => new BrowserWindow({
  ...options,
  webPreferences: { preload, sandbox: true, contextIsolation: true },
}))
```

The kit always creates overlays frameless, always-on-top, transparent, non-resizable, hidden from the taskbar, shown on load, and with popups denied. The app supplies `webPreferences` (preload path, sandbox) because that is app configuration.

## Decisions and extensions

- **Idempotent enable.** Enabling an already-enabled plugin is a no-op; concurrent enables of the same id share one activation. `disable` on a plugin that is not enabled is a no-op.
- **`dependencies?: string[]` (extension).** Not in §3.6, kept because it costs one graph walk. Dependencies must be registered before the dependent (a broken order fails loudly with `unknown-dependency`), are enabled first, and are not auto-disabled when the dependent is disabled.
- **Disposer return (extension).** §3.6 types `component` as returning `void`; the kit also honours a returned function so components have a cleanup channel. Returning nothing stays valid and overlays are always closed on disable.
- **Enable list persistence.** The enable list lives at `plugins["plugin-kit"]` as `{ enabled: string[] }`; read it with `readEnabledPluginIds(configStore)` to restore the user's selection at startup. `dispose()` tears everything down but leaves the list alone, so a preference survives shutdown.
- **No zod dependency.** `ComponentConfig.schema` is structural (`{ safeParse }`), so plugins hand over their own zod schema.
- **Hot reload.** Enabling/disabling at runtime is supported; hot-swapping plugin _code_ is out of scope for this stage.

## Scripts

```bash
pnpm -F @lounge/plugin-kit lint       # ultracite check
pnpm -F @lounge/plugin-kit typecheck  # tsgo --noEmit
pnpm -F @lounge/plugin-kit test       # vitest run
pnpm -F @lounge/plugin-kit build      # no-op (source-only package)
```

`@lounge/store` is consumed from its `dist` build, so build it first (Turbo does this through `typecheck`'s `^build` dependency).

## Tests

37 tests against a real `@lounge/store` config store in a temp directory and a fake window factory:

- registry: registration order, duplicate id, invalid id, unknown dependency, self-dependency, declared dependencies;
- runtime: component + overlay activation, injected context factory, idempotent enable, dependency-first activation, disposer order, overlay close on disable/dispose, persisted enable list, rollback on a throwing component, missing overlay factory;
- overlay: window options, popup denial, data-URL loading, idempotent close, focus, per-plugin name uniqueness, scoped teardown;
- context: config round-trips, nested paths, plugin isolation, schema validation (valid stored, invalid rejected), path-pollution rejection, non-JSON rejection.
