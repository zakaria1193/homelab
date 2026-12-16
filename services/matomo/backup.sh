#!/usr/bin/env bash
# Nightly MariaDB backup for the Matomo compose stack.
# Writes services/matomo/backups/matomo-<YYYY-MM-DD>.sql.gz, prunes dumps older
# than 14 days only after a successful dump, and logs [OK] / FAILED to
# services/matomo/backup.log (watched by the Cockpit logfile check).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="${STACK_DIR:-$HERE}"

# If STACK_DIR is inside a linked git worktree, resolve to the main checkout.
git_dir="$(git -C "$STACK_DIR" rev-parse --absolute-git-dir 2>/dev/null || true)"
common="$(git -C "$STACK_DIR" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
if [ -n "$git_dir" ] && [ -n "$common" ] && [ "$git_dir" != "$common" ]; then
	main="$(git -C "$STACK_DIR" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')"
	prefix="$(git -C "$STACK_DIR" rev-parse --show-prefix 2>/dev/null)"
	if [ -n "$main" ] && [ -d "$main/$prefix" ]; then
		STACK_DIR="${main%/}/${prefix%/}"
	fi
fi

PROJECT="${PROJECT:-matomo}"
BACKUP_DIR="${BACKUP_DIR:-$STACK_DIR/backups}"
LOG_FILE="${LOG_FILE:-$STACK_DIR/backup.log}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

DOCKER="${DOCKER_BIN:-}"
[ -z "$DOCKER" ] && DOCKER="$(command -v docker 2>/dev/null || true)"
[ -z "$DOCKER" ] && [ -x /snap/bin/docker ] && DOCKER=/snap/bin/docker

DATE_TAG="$(date +%Y-%m-%d)"
TIMESTAMP="$(date -Iseconds)"
OUT_FILE="$BACKUP_DIR/matomo-${DATE_TAG}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp.$$"

log_fail() {
	local reason="$1"
	mkdir -p "$(dirname "$LOG_FILE")"
	printf 'FAILED %s %s\n' "$TIMESTAMP" "$reason" >> "$LOG_FILE"
	echo "[FAIL] $reason" >&2
	exit 1
}

if [ -z "$DOCKER" ]; then
	log_fail "docker not found on PATH or at /snap/bin/docker"
fi

if ! "$DOCKER" info >/dev/null 2>&1; then
	log_fail "docker daemon not reachable"
fi

mkdir -p "$BACKUP_DIR"
trap 'rm -f "$TMP_FILE"' EXIT

if ! "$DOCKER" compose --project-directory "$STACK_DIR" -f "$STACK_DIR/docker-compose.yml" -p "$PROJECT" \
	exec -T db sh -c 'exec mariadb-dump --single-transaction -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
	| gzip > "$TMP_FILE"; then
	rm -f "$TMP_FILE"
	log_fail "mariadb-dump failed"
fi

mv "$TMP_FILE" "$OUT_FILE"
find "$BACKUP_DIR" -maxdepth 1 -name 'matomo-*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete

SIZE="$(du -h "$OUT_FILE" | cut -f1)"
mkdir -p "$(dirname "$LOG_FILE")"
printf '[OK] %s %s %s\n' "$TIMESTAMP" "$(basename "$OUT_FILE")" "$SIZE" >> "$LOG_FILE"
echo "[OK] Backed up to $OUT_FILE ($SIZE)"
