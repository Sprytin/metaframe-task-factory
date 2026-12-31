#!/bin/bash
# One person's cloud on the shared server: a gVisor container that is root inside, reaches the internet, and nothing
# else.
#
# The server asks for it by itself (server/cloud.ts) and has neither root nor docker: it writes one line into
# /run/sdlc-boxes.sock and systemd runs this script on it (a socket unit with Accept=yes). Two things can be asked, no more:
#   create <id> <runtime code>    answers: ok | full | fail
#   remove <id>                   answers: ok | fail
# Everything else is fixed here: paths, the image, the server's address, the limits, how many there may be.
# By hand it is the same: sudo sdlc-user-box.sh remove <id>. `image` builds the image, a release does that.
set -euo pipefail
export LC_ALL=C
root=${SDLC_BOXES_DIR:-/srv/sdlc-boxes} fstab=${SDLC_BOXES_FSTAB:-/etc/fstab} url=${SDLC_BOXES_URL:-http://10.213.0.1:5190} max=${SDLC_BOXES_MAX:-5}
image=sdlc-user-box

if [ $# -gt 0 ]; then what=$1 id=${2:-} code=${3:-} more=${4:-}; else IFS=' ' read -r -t 10 -n 100 what id code more || true; fi

build() {
  docker build -q -t $image - >/dev/null <<'END'
FROM node:24-bookworm
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends git curl ca-certificates ripgrep python3 build-essential >/dev/null \
 && rm -rf /var/lib/apt/lists/* && npm i -g --silent @anthropic-ai/claude-code @openai/codex
# every engine is in the image, or there is no image and the release stops
RUN curl -fsSL https://antigravity.google/cli/install.sh | HOME=/tmp/agy bash -s -- --dir /usr/local/bin >/dev/null; rm -rf /tmp/agy \
 && for c in claude codex agy; do $c --version </dev/null || exit 1; done
# root inside, as on one's own machine (sudo does not work under gVisor); Claude Code allows it in a sandbox
ENV IS_SANDBOX=1
WORKDIR /root
END
}
if [ $# -gt 0 ] && [ "$what" = image ]; then build; exit; fi

no() { echo "user-box: $1" >&2; echo fail; exit 1; }
# the server makes the id of random bytes: no person's word, no path and no address gets here
[[ ${id:-} =~ ^[0-9a-f]{16}$ && -z ${more:-} ]] || no 'a wrong id'
box=sdlc-$id dir=$root/$id img=$root/$id.img
mkdir -p "$root"; chmod 700 "$root"
exec 9>"$root/.lock"; flock 9   # one at a time, so the count below is true

# the disk goes with the container: the next person gets a new, empty one
remove() {
  docker rm -f "$box" >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5; do mountpoint -q "$dir" || break; umount "$dir" || sleep 1; done
  ! mountpoint -q "$dir" || return 1
  [ ! -e "$fstab" ] || sed -i "\|^$img |d" "$fstab"
  rm -f "$img"; [ ! -d "$dir" ] || rmdir "$dir"
}

case ${what:-} in
  remove) [ -z "${code:-}" ] || no 'a wrong request'; remove >&2 || no "$box is still there"; echo ok ;;
  create)
    [[ ${code:-} =~ ^[A-Za-z0-9_-]{24}$ ]] || no 'a wrong code'
    [ ! -e "$img" ] && ! docker inspect "$box" >/dev/null 2>&1 || no "$box is there already"
    shopt -s nullglob; have=("$root"/*.img)
    if [ ${#have[@]} -ge "$max" ]; then echo "user-box: all $max places are taken" >&2; echo full; exit; fi
    trap 'remove >&2 || true; echo fail' EXIT
    {
      docker image inspect $image >/dev/null 2>&1 || build
      # its own disk: 20 GB, so one person cannot fill the server. nofail: a lost image must not stop the host from booting
      mkdir "$dir"; (umask 077; truncate -s 20G "$img"); mkfs.ext4 -q "$img"
      echo "$img $dir ext4 loop,nosuid,nodev,nofail,x-systemd.before=docker.service 0 2" >> "$fstab"
      mount -T "$fstab" "$dir"
      docker run -d --init --restart unless-stopped --runtime "${SDLC_BOXES_RUNTIME:-runsc}" --network "${SDLC_BOXES_NET:-sdlc-users}" \
        -v /etc/sdlc-resolv.conf:/etc/resolv.conf:ro -v "$dir":/root \
        --cpus 2 --memory 3g --pids-limit 2048 --hostname "$box" --name "$box" $image sh -c "
r=\$HOME/.sdlc-runtime/run.sh
[ -e \"\$r\" ] || curl -fsS $url/r/$code | SDLC_RUNTIME_SERVICE=no sh
[ -e \"\$r\" ] && sh \"\$r\"
exec sleep infinity" 9>&-
    } >&2
    trap - EXIT; echo ok ;;
  *) no 'a wrong request' ;;
esac
