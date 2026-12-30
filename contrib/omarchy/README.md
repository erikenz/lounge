# Omarchy integration

Lounge reads a cross-platform `theme.json` from each app's user-data directory
(`~/.config/lounge-music/theme.json` and `~/.config/lounge-watch/theme.json`).
Nothing in the apps is Omarchy-specific; this directory ships an optional
Omarchy template and hook that generate those files from the active Omarchy
theme.

## Install

```bash
./contrib/omarchy/setup.sh
```

Launch each Lounge app once before running the setup script (or before
`omarchy theme refresh`) so its config directory exists. The hook only writes
to apps whose config directory is already present; it never creates state for
an app that has not been opened.

`setup.sh` installs:

- `~/.config/omarchy/themed/lounge-theme.json.tpl` — user template rendered by
  `omarchy-theme-set-templates` on every theme change.
- `~/.config/omarchy/hooks/theme-set.d/lounge-theme` — publisher hook that
  copies the rendered theme into each existing Lounge app.

Then it runs `omarchy theme refresh` to render the current theme and generate
the initial `theme.json` files.

## How it works

Omarchy resolves the active `colors.toml` and renders the template into
`~/.local/state/omarchy/current/theme/lounge-theme.json`. The template uses
Lounge's portable `palette` block, so it passes terminal-style roles
(`background`, `foreground`, `accent`, `selection`, `muted`, ANSI colors)
without duplicating Lounge's semantic token mapping; the app derives card,
border, input, sidebar and chart tokens from them.

The hook follows Omarchy's app-publisher conventions: it takes the theme-set
lock, rejects unresolved placeholders or invalid JSON, skips missing app
directories, compares before replacing, and writes atomically via `mktemp` +
`mv`. Lounge watches `theme.json`, so changes apply live without restarting.

## Uninstall

```bash
rm -f ~/.config/omarchy/themed/lounge-theme.json.tpl
rm -f ~/.config/omarchy/hooks/theme-set.d/lounge-theme
omarchy theme refresh
```

The generated app `theme.json` files stay until you remove them or turn off
**Use custom theme** in Settings → Appearance.
