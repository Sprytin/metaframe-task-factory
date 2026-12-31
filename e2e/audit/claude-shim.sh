#!/usr/bin/env bash
# Logging shim for SDLC_CLAUDE_BIN: records argv, cwd, env (secret-like values redacted) and the whole stream-json
# of every `claude` run the runner starts, then runs the real CLI unchanged. Needs AUDITCAP_DIR (a directory).
# Use: AUDITCAP_DIR=/tmp/cap SDLC_CLAUDE_BIN=$PWD/e2e/audit/claude-shim.sh <anything that starts the server>
# (not an SDLC_* name: the runner strips those from the engine env)
REAL=${AUDITCAP_REAL:-$(PATH=${PATH//$(dirname "$0"):/} command -v claude)}
if [ "$1" = auth ] || [ -z "$AUDITCAP_DIR" ]; then exec "$REAL" "$@"; fi
mkdir -p "$AUDITCAP_DIR"
id="$(date +%s%N)-$$"
node "$(dirname "$0")/dump-invocation.mjs" "$AUDITCAP_DIR/$id.invocation.json" "$@"
set -o pipefail
"$REAL" "$@" 2> >(tee "$AUDITCAP_DIR/$id.stderr.txt" >&2) | tee "$AUDITCAP_DIR/$id.stream.jsonl"
exit ${PIPESTATUS[0]}
