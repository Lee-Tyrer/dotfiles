# ~/.bashrc: executed by bash(1) for non-login shells.
# see /usr/share/doc/bash/examples/startup-files (in the package bash-doc)
# for examples

# If not running interactively, don't do anything
case $- in
*i*) ;;
*) return ;;
esac

# Make user-installed tools available even in non-login terminal shells.
case ":$PATH:" in
*":$HOME/.local/bin:"*) ;;
*) export PATH="$HOME/.local/bin:$PATH" ;;
esac

# Machine-local exports and secrets stay outside the dotfiles repository.
if [ -f "$HOME/.bashrc.env" ]; then
  . "$HOME/.bashrc.env"
fi

# don't put duplicate lines or lines starting with space in the history.
# See bash(1) for more options
HISTCONTROL=ignoreboth:erasedups

# append to the history file, don't overwrite it
shopt -s histappend

# for setting history length see HISTSIZE and HISTFILESIZE in bash(1)
HISTSIZE=50000
HISTFILESIZE=100000
HISTTIMEFORMAT='%F %T  '

# check the window size after each command and, if necessary,
# update the values of LINES and COLUMNS.
shopt -s checkwinsize

# If set, the pattern "**" used in a pathname expansion context will
# match all files and zero or more directories and subdirectories.
#shopt -s globstar

# make less more friendly for non-text input files, see lesspipe(1)
[ -x /usr/bin/lesspipe ] && eval "$(SHELL=/bin/sh lesspipe)"

# set variable identifying the chroot you work in (used in the prompt below)
if [ -z "${debian_chroot:-}" ] && [ -r /etc/debian_chroot ]; then
  debian_chroot=$(cat /etc/debian_chroot)
fi

# set a fancy prompt (non-color, unless we know we "want" color)
case "$TERM" in
xterm-color | *-256color) color_prompt=yes ;;
esac

# uncomment for a colored prompt, if the terminal has the capability; turned
# off by default to not distract the user: the focus in a terminal window
# should be on the output of commands, not on the prompt
#force_color_prompt=yes

if [ -n "$force_color_prompt" ]; then
  if [ -x /usr/bin/tput ] && tput setaf 1 >&/dev/null; then
    # We have color support; assume it's compliant with Ecma-48
    # (ISO/IEC-6429). (Lack of such support is extremely rare, and such
    # a case would tend to support setf rather than setaf.)
    color_prompt=yes
  else
    color_prompt=
  fi
fi

# Show the branch, with * for unstaged and + for staged changes.
__bash_git_prompt() {
  local branch marker=''
  branch=$(git branch --show-current 2>/dev/null) || return
  [ -n "$branch" ] || branch=$(git rev-parse --short HEAD 2>/dev/null) || return
  git diff --quiet --ignore-submodules -- 2>/dev/null || marker='*'
  git diff --cached --quiet --ignore-submodules -- 2>/dev/null || marker='+'
  printf ' (%s%s)' "$branch" "$marker"
}

if [ "$color_prompt" = yes ]; then
  PS1='\[\e[1;34m\]\w\[\e[0;36m\]$(__bash_git_prompt)\[\e[0m\] \[\e[1;32m\]>\[\e[0m\] '
else
  PS1='\w$(__bash_git_prompt) > '
fi
unset color_prompt force_color_prompt

# If this is an xterm, set the title to the current directory.
case "$TERM" in
xterm* | rxvt*)
  PS1="\[\e]0;\w\a\]$PS1"
  ;;
*)
  ;;
esac

# enable color support of ls and also add handy aliases
if [ -x /usr/bin/dircolors ]; then
  test -r ~/.dircolors && eval "$(dircolors -b ~/.dircolors)" || eval "$(dircolors -b)"
  alias ls='ls --color=auto'
  #alias dir='dir --color=auto'
  #alias vdir='vdir --color=auto'

  alias grep='grep --color=auto'
  alias fgrep='fgrep --color=auto'
  alias egrep='egrep --color=auto'
fi

# colored GCC warnings and errors
#export GCC_COLORS='error=01;31:warning=01;35:note=01;36:caret=01;32:locus=01:quote=01'

# some more ls aliases
alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'

# Add an "alert" alias for long running commands. Use like so:
#   sleep 10; alert
alias alert='notify-send --urgency=low -i "$([ $? = 0 ] && echo terminal || echo error)" "$(history|tail -n1|sed -e '\''s/^\s*[0-9]\+\s*//;s/[;&|]\s*alert$//'\'')"'
alias vim=nvim
alias g='git'
alias gst='git status --short --branch'
alias gco='git checkout'

# Prefer a directory in the current location before looking under ~/dev.
CDPATH=".:$HOME/dev"

if [ -x "$HOME/.local/bin/mise" ]; then
  eval "$("$HOME/.local/bin/mise" activate bash)"
fi
# Save commands across open terminals without replacing mise's prompt hook.
if [[ ";${PROMPT_COMMAND[*]};" != *"history -a"* ]]; then
  PROMPT_COMMAND+=('history -a')
fi

# Alias definitions.
# You may want to put all your additions into a separate file like
# ~/.bash_aliases, instead of adding them here directly.
# See /usr/share/doc/bash-doc/examples in the bash-doc package.

if [ -f ~/.bash_aliases ]; then
  . ~/.bash_aliases
fi

# enable programmable completion features (you don't need to enable
# this, if it's already enabled in /etc/bash.bashrc and /etc/profile
# sources /etc/bash.bashrc).
if ! shopt -oq posix; then
  if [ -f /usr/share/bash-completion/bash_completion ]; then
    . /usr/share/bash-completion/bash_completion
  elif [ -f /etc/bash_completion ]; then
    . /etc/bash_completion
  fi
fi
if [ -r "$HOME/.cargo/env" ]; then
  . "$HOME/.cargo/env"
fi

# Rich command and option completion for CLI tools.
if command -v uv >/dev/null 2>&1; then
  eval "$(uv generate-shell-completion bash)"
fi
if command -v aws_completer >/dev/null 2>&1; then
  complete -C "$(command -v aws_completer)" aws
fi

# Use fzf's native Bash bindings and completion integration.
export FZF_DEFAULT_OPTS='--height 40% --layout=reverse --border'
if command -v fzf >/dev/null 2>&1; then
  eval "$(fzf --bash)"
fi

# Shell colourway. Set BASH_THEME to another file in ~/.config/bash/themes/ to switch.
BASH_THEME="${BASH_THEME:-kanso-zen}"
if [[ -r "$HOME/.config/bash/themes/$BASH_THEME.bash" ]]; then
  source -- "$HOME/.config/bash/themes/$BASH_THEME.bash"
fi

# Activate bashline after other shell initialization.
if [[ -r "$HOME/.local/share/bashline/init.bash" ]]; then
  source "$HOME/.local/share/bashline/init.bash"
fi

# herdr pane-resurrect: record running commands so herdr can rerun them after a restart
[[ -f ~/.config/herdr/plugins-local/pane-resurrect/pane-resurrect.bash ]] && source ~/.config/herdr/plugins-local/pane-resurrect/pane-resurrect.bash
