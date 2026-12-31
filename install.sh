#!/usr/bin/env bash
# Metaframe Task Factory on this computer: Linux, macOS, Windows inside WSL. No sudo, nothing of the system is changed.
#   install.sh             install; run again: update and start
#   install.sh start       start what is installed
#   install.sh stop        stop it, the agents at work too
#   install.sh uninstall   remove the program, keep the data (--data removes the data too)
# Piped from the network it first puts the code into ~/metaframe-task-factory (SDLC_DIR). What it brings (Node, the log) is in
# .install there; the data and the agents' programs are in ~/.local/share/metaframe-task-factory (SDLC_DATA).
# SDLC_PORT: 5182. What was installed or kept in metaframe-sdlc, the name before, stays there and is gone on with.
# For bash 3.2 and the BSD tools of a Mac. Everything is a function: a download cut halfway does nothing.
set -euo pipefail

REPO=https://github.com/Sprytin/metaframe-task-factory.git

say() { printf '%s\n' "$*"; }
die() { printf '\n%s\n' "$*" >&2; exit 1; }

# One phrase about everything that is missing, with the command of this system.
needs() {
  local lack='' t by=''
  case $(uname -s) in
    Linux) ;;
    Darwin) # a Mac's git with no tools behind it only opens a window
      [ "$(command -v git)" != /usr/bin/git ] || xcode-select -p >/dev/null 2>&1 || lack=' git' ;;
    *) die 'On Windows this works inside WSL. Run "wsl --install" in PowerShell, open Ubuntu and repeat the command there.' ;;
  esac
  for t in git curl tar gzip; do command -v "$t" >/dev/null || lack="$lack $t"; done
  [ -n "$lack" ] || return 0
  if [ "$(uname -s)" = Darwin ]; then by='xcode-select --install'
  elif command -v apt-get >/dev/null; then by="apt-get update && ${SUDO}apt-get install -y$lack"
  elif command -v dnf >/dev/null; then by="dnf install -y$lack"
  elif command -v pacman >/dev/null; then by="pacman -S --noconfirm$lack"
  elif command -v zypper >/dev/null; then by="zypper install -y$lack"
  elif command -v apk >/dev/null; then by="apk add$lack"
  fi
  [ -n "$by" ] || die "Missing here:$lack. Install it and repeat."
  [ "$(uname -s)" = Darwin ] || by=$SUDO$by
  die "Missing here:$lack. Install it and repeat:
  $by"
}

# The folders when nobody names them. The same rule for the data: server/env.ts.
code_home() { if [ -e "$HOME/metaframe-sdlc/.install/ours" ]; then echo "$HOME/metaframe-sdlc"; else echo "$HOME/metaframe-task-factory"; fi; }
data_home() { local d=$HOME/.local/share; if [ -e "$d/metaframe-sdlc/sdlc.db" ]; then echo "$d/metaframe-sdlc"; else echo "$d/metaframe-task-factory"; fi; }

# From the network: the code first, then its own install.sh does the rest.
fetch() {
  local to=${SDLC_DIR:-$(code_home)}
  if [ -f "$to/install.sh" ] && [ -f "$to/server/main.ts" ]; then exec bash "$to/install.sh" "$@" </dev/null; fi
  [ $# = 0 ] || die "Not installed in $to."
  if [ -e "$to" ] && [ -n "$(ls -A "$to")" ]; then die "$to is taken by something else. Name another folder: SDLC_DIR=~/sdlc"; fi
  say "Getting the code into $to"
  GIT_TERMINAL_PROMPT=0 git clone --quiet --depth 1 "$REPO" "$to" || die "The code did not come from $REPO. Check the network and repeat."
  mkdir -p "$to/.install"; touch "$to/.install/ours"
  exec bash "$to/install.sh" start </dev/null
}

fits() { node -e 'process.exit(process.versions.node.split(".")[0] >= 24 ? 0 : 1)' 2>/dev/null && command -v npm >/dev/null; }

# Node 24 from nodejs.org into .install/node, when there is none that fits.
get_node() {
  local p from line sum new=$own/node.new
  if fits; then return; fi
  PATH=$own/node/bin:$PATH
  if fits; then return; fi
  case $(uname -s)-$(uname -m) in
    Linux-x86_64) p=linux-x64 ;; Linux-aarch64 | Linux-arm64) p=linux-arm64 ;;
    Darwin-arm64) p=darwin-arm64 ;; Darwin-x86_64) p=darwin-x64 ;;
    *) die "nodejs.org has no Node for this computer ($(uname -sm)). Install Node 24 yourself and repeat." ;;
  esac
  # a terminal under Rosetta says x86_64 on an Apple chip
  if [ $p = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then p=darwin-arm64; fi
  case $(ldd /bin/ls 2>&1 || :) in *musl*) p=$p-musl ;; esac
  say "Getting Node 24 from nodejs.org into $own/node"
  from=https://nodejs.org/dist/latest-v24.x
  rm -rf "$new"; mkdir -p "$new"
  line=$(curl -fsSL "$from/SHASUMS256.txt" | grep -E "^[0-9a-f]{64}  node-v[0-9.]+-$p\.tar\.gz$") || die "nodejs.org did not give Node 24 for $p. Check the network and repeat, or install Node 24 yourself."
  curl -fsSL "$from/${line##* }" -o "$new/tgz" || die 'Node did not download. Check the network and repeat.'
  sum=$({ sha256sum "$new/tgz" 2>/dev/null || shasum -a 256 "$new/tgz"; } | cut -d' ' -f1)
  [ "$sum" = "${line%% *}" ] || { rm -rf "$new"; die 'The Node that came is not the one nodejs.org lists (its checksum differs), so it was thrown away. Repeat.'; }
  tar -xzf "$new/tgz" --strip-components=1 -C "$new"
  rm -rf "$new/tgz" "$own/node"; mv "$new" "$own/node"; hash -r
  fits || die "Node 24 does not start here: $("$own/node/bin/node" --version 2>&1 | head -1)"
}

# npm with its cache here, so that nothing of it stays in the home folder
quiet_npm() { npm_config_cache=$own/npm npm_config_update_notifier=false npm_config_audit=false npm_config_fund=false npm_config_loglevel=error npm "$@"; }

# The programs agents think through. Beside the data, where the page's own «Install» button puts them too.
get_engine() {
  if [ -n "$(PATH=$engines/bin:$PATH; command -v claude || command -v codex)" ]; then return; fi
  say 'Getting Claude Code and Codex: agents work through them, by your subscription'
  quiet_npm install --global --prefix "$engines" @anthropic-ai/claude-code @openai/codex >/dev/null || die 'Claude Code and Codex did not install (the reason is above). Repeat.'
}

# What the built page was made of: the commit and the edits over it.
state() { git rev-parse HEAD; git diff HEAD | git hash-object --stdin; }

command_of() { if [ -r "/proc/$1/cmdline" ]; then tr '\0' ' ' <"/proc/$1/cmdline"; else ps -p "$1" -o command= 2>/dev/null; fi; }
# The number may belong to another program after a reboot, so its command is looked at.
running() { pid=$(cat "$own/pid" 2>/dev/null) && kill -0 "$pid" 2>/dev/null && case $(command_of "$pid") in *"$root/server/main.ts"*) ;; *) false ;; esac; }

# TERM leaves the agents at work for the next server, INT ends them.
halt() {
  local i=0
  running || return 0
  kill "-$1" "$pid"
  while running; do
    i=$((i + 1)); [ $i -lt 150 ] || die "It does not stop (process $pid). See $own/log"
    sleep 0.2
  done
  rm -f "$own/pid"
}

taken() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# Another studio on the same data would run the same tasks twice.
in_use() {
  [ -e "$data/sdlc.db" ] || return 1
  if [ -d /proc/self/fd ]; then [ -n "$(find /proc/[0-9]*/fd -lname "$data/sdlc.db" 2>/dev/null | head -1)" ]
  else [ -n "$(lsof -t "$data/sdlc.db" 2>/dev/null)" ]; fi
}

free_place() {
  local p=5190
  if in_use; then die "Another Metaframe Task Factory is at work on the data in $data. Stop it, or give this one its own:
  SDLC_DATA=~/sdlc-data SDLC_PORT=5190 $me"; fi
  taken "$port" || return 0
  while taken $p; do p=$((p + 1)); done
  die "Port $port is taken by another program. Start on another one, it will be remembered:
  SDLC_PORT=$p $me"
}

build() {
  say 'Building, about a minute'
  rm -f "$own/built"
  quiet_npm ci --include=dev >/dev/null || die 'The packages did not install (the reason is above). Repeat.'
  quiet_npm run build >"$own/build.log" 2>&1 || { tail -20 "$own/build.log" >&2; die 'The build failed.'; }
  rm -rf "$own/npm"
  printf '%s\n' "$1" >"$own/built"
}

launch() {
  local i=0 with=''
  ! command -v setsid >/dev/null || with=setsid   # the terminal's window may be closed; a Mac has only nohup
  printf '%s\n' "$port" >"$own/port"; printf '%s\n' "$data" >"$own/data"
  SDLC_PORT=$port SDLC_DATA=$data nohup $with node "$root/server/main.ts" >"$own/log" 2>&1 </dev/null &
  echo $! >"$own/pid"
  until curl -fs --noproxy '*' -o /dev/null "$url"; do
    i=$((i + 1))
    if [ $i -gt 150 ] || { [ $i -gt 5 ] && ! running; }; then tail -20 "$own/log" >&2; die "It did not start. The whole log: $own/log"; fi
    sleep 0.2
  done
}

show() {
  say "
Metaframe Task Factory is open at $url

  update     $me
  start      $me start
  stop       $me stop
  uninstall  $me uninstall"
  [ -t 1 ] || return 0
  if [ "$(uname -s)" = Darwin ]; then open "$url"
  elif grep -qi microsoft /proc/version 2>/dev/null && command -v explorer.exe >/dev/null; then explorer.exe "$url"
  elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null; then xdg-open "$url" >/dev/null 2>&1
  fi || :   # no browser: the address is above
}

start() {
  local now was_port was_data
  was_port=$(cat "$own/port" 2>/dev/null || :) was_data=$(cat "$own/data" 2>/dev/null || :)
  if running && { [ "$port" != "$was_port" ] || [ "$data" != "$was_data" ]; }; then halt TERM; fi
  (umask 077; mkdir -p "$data")
  running || free_place
  get_node; get_engine
  now=$(state)
  if [ "$now" != "$(cat "$own/built" 2>/dev/null)" ] || [ ! -d node_modules ] || [ ! -d dist ]; then halt TERM; build "$now"; fi
  running || launch
  show
}

update() {
  if [ ! -e "$own/built" ]; then start; return; fi
  say 'Looking for a new version'
  GIT_TERMINAL_PROMPT=0 git pull --quiet --ff-only || say 'No new version was taken (the reason is above). Going on with this one.'
  exec bash "$root/install.sh" start
}

uninstall() {
  local edits='' commits=''
  halt INT
  data=$(cat "$own/data" 2>/dev/null || :)   # only the data this copy worked on
  if [ -n "$data" ]; then
    ! in_use || die "Another Metaframe Task Factory is at work on the data in $data. Stop it first; nothing is removed."
    rm -rf "$data/here/engines"
  fi
  # the folder goes when this script made it and nobody worked in it
  edits=$(git status --porcelain); commits=$(git log --all --not --remotes --format=%h)
  if [ -e "$own/ours" ] && [ -z "$edits$commits" ]; then cd /; rm -rf "$root"; say "Removed: $root"
  else rm -rf "$own" node_modules dist; say "Removed what was installed. The code is left in $root"; fi
  [ -n "$data" ] || return 0
  if [ "${1:-}" != --data ]; then say "Your data is kept: $data"
  elif [ -f "$data/sdlc.db" ] && [ "$data" != "$HOME" ]; then rm -rf "$data"; say "Removed the data: $data"
  else say "No data of Metaframe Task Factory in $data, so it is left alone."; fi
}

main() {
  SUDO='sudo '; [ "$(id -u)" != 0 ] || SUDO=''
  case ${1:-} in '' | update | start | stop | uninstall) ;; *) die 'Usage: install.sh [start | stop | update | uninstall [--data]]' ;; esac
  case ${2:-} in '') ;; --data) [ "$1" = uninstall ] || die "--data goes with uninstall only" ;; *) die "Unknown: $2" ;; esac
  needs
  root=$(cd "$(dirname "${self:-/}")" && pwd -P)
  if [ -z "$self" ] || [ ! -f "$root/server/main.ts" ]; then fetch "$@"; fi
  from=$PWD; cd "$root"
  me=$root/install.sh own=$root/.install
  mkdir -p "$own"
  port=${SDLC_PORT:-$(cat "$own/port" 2>/dev/null || echo 5182)}
  data=${SDLC_DATA:-$(cat "$own/data" 2>/dev/null || data_home)}
  case $data in /*) ;; *) data=$from/$data ;; esac   # meant from where the person stands
  [ ! -d "$data" ] || data=$(cd "$data" && pwd -P)
  engines=$data/here/engines url=http://127.0.0.1:$port
  case ${1:-} in
    '' | update) update ;;
    start) start ;;
    stop) halt INT; say 'Stopped.' ;;
    uninstall) uninstall "${2:-}" ;;
  esac
}

self=${BASH_SOURCE[0]:-}
main "$@"; exit
