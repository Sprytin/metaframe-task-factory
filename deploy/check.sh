#!/usr/bin/env bash
# The project's checks, once per state of the code: types, lint of the changed files, tests. A green run leaves a receipt
# named by the git tree of the working files, so the developer, the checker and a release do not repeat it on the
# same code (one task once started the suite 8 times). Any changed file is another tree and runs everything again.
#   deploy/check.sh          run, or say these files are already green
#   deploy/check.sh --again  run anyway
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
# joined by &&: `set -e` does not reach into $(tree), and a failed `git add` would name the last commit's tree, green or not
tree() { cp "$(git rev-parse --git-path index)" "$tmp/index" && GIT_INDEX_FILE=$tmp/index git add -A && GIT_INDEX_FILE=$tmp/index git write-tree; }

done=$(git rev-parse --absolute-git-dir)/checks   # the worktree's own: Codex may not write the shared one
now=$(tree) || { echo "checks: git could not record the files, so nothing was checked" >&2; exit 1; }
if [ "${1:-}" != "--again" ] && [ -f "$done/$now" ]; then echo "checks: already green on this code ($(cat "$done/$now"))"; exit 0; fi
# one at a time over all worktrees (the lock is the shared .git folder itself, which Codex may only read): a run takes about 1 GB and every core, and two at once made a test too slow to pass.
# Taken only now: code already green answers without waiting for another worktree's run, and under the lock it is asked again
[ -n "${CHECK_ALONE:-}" ] || { rm -rf "$tmp"; CHECK_ALONE=1 exec flock -o "$(git rev-parse --path-format=absolute --git-common-dir)" deploy/check.sh "$@"; }

[ -d node_modules ] || npm ci --no-audit --no-fund --loglevel=error
npm run --silent typecheck
base=$(git merge-base origin/main HEAD 2>/dev/null || git rev-parse HEAD)
mapfile -t files < <({ git diff --name-only --diff-filter=d "$base"; git ls-files --others --exclude-standard; } | grep -E '\.(ts|tsx)$' | sort -u)
[ ${#files[@]} = 0 ] || npx oxlint --quiet "${files[@]}" >"$tmp/lint" 2>&1 || { cat "$tmp/lint" >&2; echo "checks: lint failed" >&2; exit 1; }
npm test >"$tmp/log" 2>&1 || { grep -E "^✖|^ℹ (pass|fail)" "$tmp/log" | head -30 >&2 || true; tail -40 "$tmp/log" >&2; echo "checks: tests failed" >&2; exit 1; }
said="types, lint and $(sed -n 's/^ℹ pass //p' "$tmp/log") tests, $(date '+%F %H:%M')"
after=$(tree) || { echo "checks: passed, but git could not record the files after it, so the result is not known to be about them" >&2; exit 1; }
# the files may have changed while the tests ran: then nothing is known about them
[ "$after" != "$now" ] || { mkdir -p "$done"; find "$done" -type f -mtime +14 -delete; echo "$said" >"$done/$now"; }
echo "checks: green: $said"
