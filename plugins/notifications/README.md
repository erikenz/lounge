# Notifications

One desktop toast per track change.

## What it does

- **Component (main process).** Follows the store and treats a changed `videoId` as a track change. On one it calls `ctx.notify.show(track.title, body)`: the track is the title, the channel is the body (or nothing, when `showAuthor` is off).
- **No overlay.** A toast is the OS's own window; there is no panel, no HTML and no geometry.
- **Seam, not IPC.** Electron's `Notification` is main-process only, so the plugin never imports Electron. The host implements the optional `ctx.notify` seam (`packages/plugin-kit`), the app wires it (`apps/music/src/main/plugins.ts`), and a host without it leaves the plugin silent after one `console.info`.

## Config

| Key          | Type    | Default | Meaning                                         |
| ------------ | ------- | ------- | ----------------------------------------------- |
| `showAuthor` | boolean | `true`  | Put the channel in the notification body.       |
| `enabled`    | boolean | `true`  | Mute track toasts without disabling the plugin. |

`settings` describes both to the app's settings UI as booleans ("Show track notifications", "Include the channel in the notification").

`enabled` is a mute, not the switch: disabling the plugin also silences it but removes it from the persisted enable list, which is a heavier choice than "not right now". Leaving `showAuthor` off gives a title-only toast, which is a legitimate notification rather than a broken one.

## Tests

`pnpm -F @lounge/plugin-notifications test` covers the descriptor and config defaults, one toast per track change, no toast for the track already playing, no second toast for a later patch on the same track, the mute, the author-less body, a context with no seam (no-op, no throw) and the disposer.
