# Dotfiles

Personal configuration managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Packages

- `bash` - Bash prompt, completion, history, bashline and fzf integration
- `alacritty` — terminal configuration
- `git` — Git configuration
- `herdr` — Herdr keybindings, theme, and inspection popups (`prefix+d` diff review with comments sent to the focused agent, `prefix+f` find file, `prefix+/` search text, `prefix+g` lazygit)
- `herdr-app` — Herdr desktop app settings, keys, the `workbench` layout, the `sumi`/`washi` themes, and the `sidebar`, `diff-tool` and `equal-split` mods. Not a Stow package: see [Herdr app](#herdr-app).
- `ado-review` — Azure DevOps PR scripts (`ado-assigned-prs`, `ado-review`) and their organisation list. The Herdr app sidebar uses them.
- `lazygit` — Lazygit configuration
- `nvim` — Neovim/LazyVim configuration
- `pi` — Pi coding-agent settings, keybindings, skills, and extensions

## Install

On Pop!_OS or Ubuntu 24.04 x86-64, clone the repository and run the installer as your normal user (it prompts for `sudo` when installing system packages):

```sh
sudo apt-get update && sudo apt-get install -y git curl
git clone https://github.com/Lee-Tyrer/dotfiles.git "$HOME/dotfiles"
cd "$HOME/dotfiles"
./setup.sh
```

`setup.sh` installs Bash completion, Neovim, Alacritty, LazyGit, Herdr, fzf, bat, delta, the configured font, mise runtimes, uv, Pi and Codex, builds bashline, then stows the configs. Pinned prebuilt downloads are checksum-verified; Alacritty is built from its tagged source with a pinned Rust toolchain. It backs up a regular `~/.bashrc` and stops on other Stow conflicts instead of overwriting configs. Re-running it skips matching binary versions; building Alacritty on a fresh machine can take time. See [SETUP.md](SETUP.md) for manual commands and version details.

Use `stow -R -t "$HOME" <package>` to restow a package after changing its layout, and `stow -D -t "$HOME" <package>` to unlink it.

Bash loads [bashline](bash/.local/share/bashline/README.md) automatically for inline history suggestions (Right Arrow to accept) and an fzf completion menu (Tab).

## Herdr app

The Herdr desktop app reads `~/.config/herdr-app`. On WSL, the app runs on Windows and reads `%USERPROFILE%\.config\herdr-app`. Windows cannot follow WSL symlinks, so `herdr-app/sync.sh` copies the files instead of Stow:

```sh
herdr-app/sync.sh pull   # app config -> repository, before you commit
herdr-app/sync.sh push   # repository -> app config, on a new machine
```

The script copies only the personal files. Herdr writes the shipped layouts, mods and themes again on each start. Set `HERDR_APP_HOME` to use a different app config folder.

## Secrets

Never commit API keys, tokens, `.env` files, or decrypted secret files. Bash optionally loads `~/.bashrc.env` for machine-local exports and secrets; this file lives outside the repository. Create it with `touch ~/.bashrc.env && chmod 600 ~/.bashrc.env`, then add only the exports you need. `.bashrc.env` is also ignored by Git in case a copy ends up in the repository. Gitignore does not protect secrets that were already committed or force-added.

Git identity and credential-helper settings live in `~/.gitconfig.local`, which the tracked Git config includes. Keep this file outside the repository.

See [SETUP.md](SETUP.md) for the workstation tool setup.
