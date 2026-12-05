#!/usr/bin/env bash
# Copies the personal Herdr app files between this repository and the Windows app config.
# The Windows app cannot follow WSL symlinks, so Stow cannot link these files.
set -euo pipefail

usage() {
  printf 'Usage: %s pull|push\n' "$0"
  printf '  pull  copy the app config into the repository\n'
  printf '  push  copy the repository files into the app config\n'
}

[[ $# -eq 1 && ( $1 == pull || $1 == push ) ]] || { usage >&2; exit 2; }

repo_dir="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/config"
if [[ -n ${HERDR_APP_HOME:-} ]]; then
  app_dir=$HERDR_APP_HOME
elif command -v cmd.exe >/dev/null 2>&1; then
  # WSL: the app runs on Windows.
  win_home=$(cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')
  app_dir="$(wslpath "$win_home")/.config/herdr-app"
else
  # Native Linux: the app runs on this machine.
  app_dir=$HOME/.config/herdr-app
fi

files=(settings.json keys.json layouts/workbench.json themes/sumi.json themes/washi.json)
mods=(sidebar diff-tool equal-split)
# Herdr writes these files into each mod folder. Backups stay local.
excludes=(--exclude gpui-kit.d.ts --exclude jsconfig.json --exclude '*.bak-*')

if [[ $1 == pull ]]; then src=$app_dir dst=$repo_dir; else src=$repo_dir dst=$app_dir; fi
[[ -d $src ]] || { echo "Missing directory: $src" >&2; exit 1; }

for f in "${files[@]}"; do
  mkdir -p "$dst/$(dirname "$f")"
  install -m 644 -- "$src/$f" "$dst/$f"
done
for m in "${mods[@]}"; do
  mkdir -p "$dst/mods/$m"
  rsync -rt --delete --chmod=D755,F644 "${excludes[@]}" "$src/mods/$m/" "$dst/mods/$m/"
done
echo "Copied Herdr app config: $src -> $dst"
