#!/bin/bash

# Installs the Lounge Omarchy theme template and publisher hook.
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
theme_dir="$HOME/.config/omarchy/themed"

if ! command -v omarchy >/dev/null 2>&1; then
  echo "omarchy was not found on PATH; this setup script is for Omarchy systems." >&2
  exit 1
fi

install -d -m 755 "$theme_dir"
install -m 644 "$script_dir/lounge-theme.json.tpl" "$theme_dir/lounge-theme.json.tpl"
omarchy hook install theme-set "$script_dir/lounge-theme"

if [[ -f $HOME/.local/state/omarchy/current/theme.name ]]; then
  omarchy theme refresh
else
  echo "Template and hook installed. Run 'omarchy theme refresh' after selecting a theme."
fi

echo "Installed Omarchy Lounge theme template and hook."
