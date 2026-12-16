# Matomo stack (docker compose): matomo:5-apache + mariadb:11.4.
# Wraps `docker compose` and systemd timers following AGENTS.md §2. See README.md.

SHELL := /bin/bash
HERE := $(shell cd "$(dir $(lastword $(MAKEFILE_LIST)))" && pwd)
ROOT := $(shell cd "$(HERE)/../.." && pwd)
PROJECT := matomo

TIMER_UNIT ?= matomo-backup
include $(HERE)/../common.mk

# When invoked from a linked worktree, resolve compose files and bind mounts to
# the main repository checkout so containers do not point at a temporary worktree.
COMPOSE_DIR ?= $(shell \
	git_dir=$$(git -C $(HERE) rev-parse --absolute-git-dir 2>/dev/null); \
	common=$$(git -C $(HERE) rev-parse --path-format=absolute --git-common-dir 2>/dev/null); \
	if [ -n "$$git_dir" ] && [ "$$git_dir" != "$$common" ]; then \
		main=$$(git -C $(HERE) worktree list --porcelain | sed -n '1s/^worktree //p'); \
		prefix=$$(git -C $(HERE) rev-parse --show-prefix); \
		echo "$$main/$${prefix%/}"; \
	else \
		echo "$(HERE)"; \
	fi)

# Docker on this host is the snap, at /snap/bin/docker; cron/systemd PATH
# may not include it.
DOCKER := $(shell command -v docker 2>/dev/null || { [ -x /snap/bin/docker ] && echo /snap/bin/docker; })
COMPOSE = $(DOCKER) compose --project-directory $(COMPOSE_DIR) -f $(COMPOSE_DIR)/docker-compose.yml -p $(PROJECT)

.PHONY: help install start status logs upgrade stop clean verify backup archive test env-setup

help:
	@echo "Matomo stack (docker compose) - $(PROJECT)"
	@echo "=========================================="
	@echo "  make install  - check docker/compose, validate the compose file, pull images"
	@echo "  make start    - docker compose up -d and install backup/archive timers"
	@echo "  make status   - docker compose ps and timer status"
	@echo "  make logs     - docker compose logs -f"
	@echo "  make upgrade  - pull images, recreate changed containers, run core:update if needed, verify"
	@echo "  make stop     - docker compose down and remove backup/archive timers"
	@echo "  make clean    - alias of stop"
	@echo "  make verify   - assert every service has a running, healthy container"
	@echo "  make backup   - dump MariaDB to backups/matomo-YYYY-MM-DD.sql.gz (>14d pruned on OK)"
	@echo "  make archive  - run Matomo console core:archive inside web container"
	@echo "  make test     - run offline tests"

env-setup:
	@if [ ! -f $(HERE)/.env ]; then \
		cp $(HERE)/.env.example $(HERE)/.env; \
		echo "Created .env from .env.example (fill in secrets before starting)"; \
	fi

install: env-setup
	@if [ -z "$(DOCKER)" ]; then echo "Error: docker not found on PATH."; exit 1; fi
	@$(DOCKER) compose version >/dev/null || { echo "Error: 'docker compose' plugin not available."; exit 1; fi
	@command -v mariadb-dump >/dev/null 2>&1 || true
	@$(COMPOSE) config -q
	@$(COMPOSE) pull
	@echo "[OK] Install complete (no containers started)."

start: env-setup
	@$(COMPOSE) up -d
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-backup timer-setup
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-archive timer-setup

status:
	@$(COMPOSE) ps
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-backup timer-status
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-archive timer-status

logs:
	@$(COMPOSE) logs -f

upgrade:
	@DOCKER_BIN="$(DOCKER)" $(HERE)/upgrade.sh $(HERE) $(PROJECT)

stop:
	@$(COMPOSE) down
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-backup timer-stop
	@$(MAKE) --no-print-directory TIMER_UNIT=matomo-archive timer-stop

clean: stop

verify:
	@DOCKER_BIN="$(DOCKER)" $(ROOT)/tools/compose-verify.sh $(HERE) $(PROJECT)

backup:
	@DOCKER_BIN="$(DOCKER)" $(HERE)/backup.sh

archive:
	@$(COMPOSE) exec -T --user www-data web php /var/www/html/console core:archive

test:
	@bash $(HERE)/tests/test_matomo.sh
