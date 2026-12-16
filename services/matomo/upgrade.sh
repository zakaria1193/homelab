#!/usr/bin/env bash
# Wraps tools/compose-upgrade.sh for Matomo: if the `web` container was
# recreated with a new image, runs `console core:update --yes` so the DB
# schema matches the new code, then runs compose-verify.sh.
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STACK_DIR="${1:-$HERE}"
PROJECT="${2:-matomo}"

git_dir="$(git -C "$STACK_DIR" rev-parse --absolute-git-dir 2>/dev/null || true)"
common="$(git -C "$STACK_DIR" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
if [ -n "$git_dir" ] && [ -n "$common" ] && [ "$git_dir" != "$common" ]; then
	main="$(git -C "$STACK_DIR" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')"
	prefix="$(git -C "$STACK_DIR" rev-parse --show-prefix 2>/dev/null)"
	if [ -n "$main" ] && [ -d "$main/$prefix" ]; then
		STACK_DIR="${main%/}/${prefix%/}"
	fi
fi

DOCKER="${DOCKER_BIN:-}"
[ -z "$DOCKER" ] && DOCKER="$(command -v docker 2>/dev/null || true)"
[ -z "$DOCKER" ] && [ -x /snap/bin/docker ] && DOCKER=/snap/bin/docker
if [ -z "$DOCKER" ]; then
	echo "[FAIL] docker is not on PATH or at /snap/bin/docker"
	exit 1
fi

compose() {
	"$DOCKER" compose --project-directory "$STACK_DIR" -f "$STACK_DIR/docker-compose.yml" -p "$PROJECT" "$@"
}

old_web_id="$(compose ps -q web 2>/dev/null || true)"

if ! DOCKER_BIN="$DOCKER" "$ROOT/tools/compose-upgrade.sh" "$STACK_DIR" "$PROJECT"; then
	exit 1
fi

new_web_id="$(compose ps -q web 2>/dev/null || true)"
if [ -n "$new_web_id" ] && [ "$new_web_id" != "$old_web_id" ]; then
	echo "=== Running Matomo database upgrade (web container recreated) ==="
	if ! compose exec -T --user www-data web php /var/www/html/console core:update --yes; then
		echo "[FAIL] $PROJECT: console core:update --yes failed"
		exit 1
	fi
fi

DOCKER_BIN="$DOCKER" "$ROOT/tools/compose-verify.sh" "$STACK_DIR" "$PROJECT"
