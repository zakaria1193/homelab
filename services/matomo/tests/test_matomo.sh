#!/usr/bin/env bash
# Offline tests for services/matomo: Makefile dry-runs, timer rendering,
# backup.sh (success + pruning + failure handling), and upgrade.sh (stopped,
# unchanged web, recreated web -> core:update --yes, failed core:update).
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

FAILED=0
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; FAILED=1; }

echo "=== services/matomo offline tests ==="

# 1. Makefile targets dry-run
for t in help install start status logs upgrade stop clean verify backup archive; do
	if make -C "$HERE" --no-print-directory -n "$t" >/dev/null 2>&1; then
		pass "make -n $t"
	else
		fail "make -n $t"
	fi
done

# 2. docker-compose.yml validation (if docker is installed)
if command -v docker >/dev/null 2>&1 || [ -x /snap/bin/docker ]; then
	DOCKER_REAL="$(command -v docker 2>/dev/null || echo /snap/bin/docker)"
	if "$DOCKER_REAL" compose -f "$HERE/docker-compose.yml" config -q 2>/dev/null; then
		pass "docker compose config -q"
	else
		fail "docker compose config -q"
	fi
fi

# 3. Timer template rendering (sandboxed in TMP_DIR via cp)
SANDBOX="$TMP_DIR/render"
mkdir -p "$SANDBOX"
cp "$HERE/../common.mk" "$TMP_DIR/common.mk"
cp "$HERE"/*.template "$SANDBOX/"
cp "$HERE/Makefile" "$SANDBOX/"
for unit in matomo-backup matomo-archive; do
	if make -C "$SANDBOX" --no-print-directory CURR_DIR="$SANDBOX" TIMER_UNIT="$unit" timer-render >/dev/null 2>&1; then
		if grep -q '{{' "$SANDBOX/$unit.service" "$SANDBOX/$unit.timer"; then
			fail "$unit template has unexpanded placeholders"
		else
			pass "$unit template renders cleanly"
		fi
	else
		fail "$unit timer-render failed"
	fi
done

# 4. Stub docker for backup.sh and upgrade.sh
STUB="$TMP_DIR/stub-docker"
cat > "$STUB" <<'EOF'
#!/usr/bin/env bash
set -u
echo "$*" >> "${STUB_LOG:?}"
case "$1" in
info)
	exit "${STUB_INFO_RC:-0}"
	;;
inspect)
	echo "running"
	exit 0
	;;
compose)
	shift
	while [ $# -gt 0 ]; do
		case "$1" in
		--project-directory|-f|-p) shift 2 ;;
		*) break ;;
		esac
	done
	cmd="${1:-}"; shift || true
	case "$cmd" in
	config)
		printf 'web\ndb\n'
		;;
	ps)
		if [ "${1:-}" = "-a" ] && [ "${2:-}" = "-q" ]; then
			if [ -n "${STUB_RUNNING:-}" ]; then
				echo "cid-web-1"
				echo "cid-db-1"
			fi
		elif [ "${1:-}" = "-q" ] && [ "${2:-}" = "web" ]; then
			if [ -f "${STUB_WEB_ID_FILE:-/dev/null}" ]; then
				cat "$STUB_WEB_ID_FILE"
			fi
		fi
		;;
	pull)
		exit "${STUB_PULL_RC:-0}"
		;;
	up)
		if [ -n "${STUB_NEXT_WEB_ID:-}" ] && [ -n "${STUB_WEB_ID_FILE:-}" ]; then
			printf '%s\n' "$STUB_NEXT_WEB_ID" > "$STUB_WEB_ID_FILE"
		fi
		exit 0
		;;
	exec)
		if echo "$*" | grep -q "mariadb-dump"; then
			if [ "${STUB_DUMP_RC:-0}" -ne 0 ]; then
				exit "$STUB_DUMP_RC"
			fi
			echo "-- fake mariadb dump"
			exit 0
		elif echo "$*" | grep -q "core:update"; then
			exit "${STUB_CORE_UPDATE_RC:-0}"
		fi
		;;
	esac
	;;
esac
exit 0
EOF
chmod +x "$STUB"

# 4a. backup.sh success + pruning
BDIR="$TMP_DIR/backups"
BLOG="$TMP_DIR/backup.log"
STUB_LOG="$TMP_DIR/stub.log"
mkdir -p "$BDIR"
touch -d '20 days ago' "$BDIR/matomo-2020-01-01.sql.gz"
touch -d '2 days ago' "$BDIR/matomo-2026-12-15.sql.gz"
TODAY_DUMP="$BDIR/matomo-$(date +%Y-%m-%d).sql.gz"

if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STACK_DIR="$HERE" BACKUP_DIR="$BDIR" LOG_FILE="$BLOG" \
	"$HERE/backup.sh" >/dev/null 2>&1; then
	pass "backup.sh exits 0 on success"
else
	fail "backup.sh failed on happy path"
fi
[ -s "$TODAY_DUMP" ] && pass "backup.sh wrote today's .sql.gz" || fail "missing today's .sql.gz"
[ ! -e "$BDIR/matomo-2020-01-01.sql.gz" ] && pass "backup.sh pruned >14d dump" || fail "old dump was not pruned"
[ -e "$BDIR/matomo-2026-12-15.sql.gz" ] && pass "backup.sh kept 2d-old dump" || fail "recent dump was deleted"
grep -q '^\[OK\] ' "$BLOG" && pass "backup.sh logged [OK]" || fail "backup.log missing [OK] line"

# 4b. backup.sh failure does NOT prune old dumps and logs FAILED
rm -f "$TODAY_DUMP"
touch -d '20 days ago' "$BDIR/matomo-2020-01-02.sql.gz"
if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STUB_DUMP_RC=2 STACK_DIR="$HERE" BACKUP_DIR="$BDIR" LOG_FILE="$BLOG" \
	"$HERE/backup.sh" >/dev/null 2>&1; then
	fail "backup.sh should exit non-zero when mariadb-dump fails"
else
	pass "backup.sh exits non-zero on dump failure"
fi
[ ! -e "$TODAY_DUMP" ] && pass "backup.sh did not leave partial dump on failure" || fail "partial dump left on failure"
[ -e "$BDIR/matomo-2020-01-02.sql.gz" ] && pass "backup.sh did not prune old dumps on failure" || fail "old dump pruned despite failure"
grep -q '^FAILED ' "$BLOG" && pass "backup.sh logged FAILED" || fail "backup.log missing FAILED line"

# 5. upgrade.sh tests
WEB_ID_FILE="$TMP_DIR/web_id"

# 5a. Stopped stack -> SKIP, no core:update
: > "$STUB_LOG"
: > "$WEB_ID_FILE"
if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STUB_RUNNING="" STUB_WEB_ID_FILE="$WEB_ID_FILE" VERIFY_SETTLE_SECS=1 \
	"$HERE/upgrade.sh" "$HERE" matomo >/dev/null 2>&1; then
	pass "upgrade.sh exits 0 on stopped stack"
else
	fail "upgrade.sh failed on stopped stack"
fi
if grep -q "core:update" "$STUB_LOG"; then
	fail "upgrade.sh ran core:update on stopped stack"
else
	pass "upgrade.sh skipped core:update on stopped stack"
fi

# 5b. Running stack, web ID unchanged -> no core:update
: > "$STUB_LOG"
echo "web-111" > "$WEB_ID_FILE"
if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STUB_RUNNING="1" STUB_WEB_ID_FILE="$WEB_ID_FILE" STUB_NEXT_WEB_ID="web-111" VERIFY_SETTLE_SECS=1 \
	"$HERE/upgrade.sh" "$HERE" matomo >/dev/null 2>&1; then
	pass "upgrade.sh exits 0 when web unchanged"
else
	fail "upgrade.sh failed when web unchanged"
fi
if grep -q "core:update" "$STUB_LOG"; then
	fail "upgrade.sh ran core:update when web unchanged"
else
	pass "upgrade.sh skipped core:update when web unchanged"
fi

# 5c. Running stack, web recreated -> runs core:update --yes
: > "$STUB_LOG"
echo "web-111" > "$WEB_ID_FILE"
if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STUB_RUNNING="1" STUB_WEB_ID_FILE="$WEB_ID_FILE" STUB_NEXT_WEB_ID="web-222" VERIFY_SETTLE_SECS=1 \
	"$HERE/upgrade.sh" "$HERE" matomo >/dev/null 2>&1; then
	pass "upgrade.sh exits 0 when web recreated"
else
	fail "upgrade.sh failed when web recreated"
fi
if grep -q "core:update --yes" "$STUB_LOG"; then
	pass "upgrade.sh ran core:update --yes when web recreated"
else
	fail "upgrade.sh did not run core:update --yes when web recreated"
fi

# 5d. Running stack, web recreated, core:update fails -> exits non-zero
: > "$STUB_LOG"
echo "web-111" > "$WEB_ID_FILE"
if DOCKER_BIN="$STUB" STUB_LOG="$STUB_LOG" STUB_RUNNING="1" STUB_WEB_ID_FILE="$WEB_ID_FILE" STUB_NEXT_WEB_ID="web-222" STUB_CORE_UPDATE_RC=1 VERIFY_SETTLE_SECS=1 \
	"$HERE/upgrade.sh" "$HERE" matomo >/dev/null 2>&1; then
	fail "upgrade.sh should exit non-zero when core:update fails"
else
	pass "upgrade.sh exits non-zero when core:update fails"
fi

exit "$FAILED"
