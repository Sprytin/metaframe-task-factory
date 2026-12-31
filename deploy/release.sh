#!/usr/bin/env bash
# Production release: builds a commit of the repo into its own folder and points the service at it, so design work
# in the checkout (vite dev on :5181) never changes what the product serves.
#
#   deploy/release.sh [ref]        default ref: main
#
# Layout: $SDLC_APP/releases/<sha>/ (sources at that commit, node_modules, dist/), $SDLC_APP/current -> the live one.
# The unit (deploy/sdlc-server.service) runs $SDLC_APP/current/server/main.ts, which serves current/dist and the API.
# Keeps the last 3 releases; rollback: ln -sfn $SDLC_APP/releases/<older-sha> $SDLC_APP/current && systemctl --user restart sdlc-server
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
ref=${1:-main}
app=${SDLC_APP:-$HOME/.local/share/metaframe-sdlc-app}
sha=$(git -C "$repo" rev-parse --short=12 "$ref^{commit}")
rel="$app/releases/$sha"

if [ ! -f "$rel/dist/index.html" ]; then
  rm -rf "$rel.tmp"; mkdir -p "$rel.tmp"
  git -C "$repo" archive "$sha" | tar -x -C "$rel.tmp"
  (cd "$rel.tmp" && npm ci --no-audit --no-fund --loglevel=error && npm run build --silent && npm test --silent >/dev/null)
  echo "$sha" > "$rel.tmp/RELEASE"
  rm -rf "$rel"; mv "$rel.tmp" "$rel"
fi

ln -sfn "$rel" "$app/current.new" && mv -Tf "$app/current.new" "$app/current"
if systemctl --user cat sdlc-server >/dev/null 2>&1; then
  systemctl --user restart sdlc-server
  for _ in $(seq 1 30); do curl -fs "http://127.0.0.1:${SDLC_PORT:-5182}/api/health" >/dev/null && break; sleep 0.5; done
  curl -fs "http://127.0.0.1:${SDLC_PORT:-5182}/api/health" >/dev/null || { echo "release $sha: server did not come up" >&2; exit 1; }
fi
ls -1dt "$app"/releases/*/ 2>/dev/null | tail -n +4 | xargs -r rm -rf
echo "released $sha -> $app/current"
