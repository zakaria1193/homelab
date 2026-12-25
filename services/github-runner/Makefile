# GitHub Actions self-hosted runners: private-repo CI on this machine instead of
# GitHub-hosted minutes. One unit (github-runners) supervises one runner per
# private repo. With passwordless sudo, jobs run as `gh-runner`, a user with no
# sudo that cannot read your home directory.
SERVICE_NAME = github-runners
UNIT_TEMPLATE = github-runners.service.template
# The system python: gh-runner cannot run one installed under your home.
PYTHON_BIN ?= /usr/bin/python3

HAS_SUDO = $(shell sudo -n true 2>/dev/null && echo 1)
ifeq ($(HAS_SUDO),1)
RUNNER_USER ?= gh-runner
RUNNER_HOME ?= /var/lib/github-runner
RUNNER_USER_LINE = User=$(RUNNER_USER)
else
RUNNER_USER ?= $(shell whoami)
RUNNER_HOME ?= $(HOME)/.local/share/github-runner
RUNNER_USER_LINE =
endif
export RUNNER_USER RUNNER_HOME

PLAYWRIGHT_DIR ?= $(HOME)/.cache/github-runner-playwright
UNIT_SED = -e "s|{{PYTHON_BIN}}|$(PYTHON_BIN)|g" -e "s|{{RUNNER_HOME}}|$(RUNNER_HOME)|g" \
	-e "s|{{RUNNER_USER_LINE}}|$(RUNNER_USER_LINE)|g"
.DEFAULT_GOAL := help
include $(dir $(abspath $(lastword $(MAKEFILE_LIST))))../common.mk

.PHONY: deps help install start stop restart status logs upgrade clean env-setup test test-tokens list print-units

help:
	@echo "GitHub Actions self-hosted runners"
	@echo "=================================="
	@echo "  make install     - Create the gh-runner user and its directory"
	@echo "  make deps        - Install system packages CI jobs need"
	@echo "  make start       - Register runners and start the service"
	@echo "  make status      - Service status"
	@echo "  make logs        - Live logs"
	@echo "  make upgrade     - Pick up new or removed repos, then restart"
	@echo "  make stop        - Stop the service and unregister every runner"
	@echo "  make list        - Show the repos that would get a runner"
	@echo "  make test-tokens - Verify GH_TOKEN_ADMIN"

print-units:
	@echo $(SERVICE_NAME)

env-setup:
	@if [ ! -f .env ]; then cp .env.example .env; echo "Created .env from .env.example"; fi

install: unit-dir-guard env-setup
ifeq ($(HAS_SUDO),1)
	@id $(RUNNER_USER) >/dev/null 2>&1 || \
		sudo useradd --system --create-home --home-dir $(RUNNER_HOME) --shell /usr/sbin/nologin $(RUNNER_USER)
	@sudo install -d -m 755 -o $(RUNNER_USER) $(RUNNER_HOME)
	@sudo install -m 644 runner.py $(RUNNER_HOME)/runner.py
	@$(MAKE) --no-print-directory deps
else
	@if [ "$(ALLOW_OWN_USER)" != 1 ]; then \
		echo "[ERROR] No passwordless sudo: CI jobs would run as $(RUNNER_USER) and could read your files."; \
		echo "        Run 'sudo -v' first, or accept that with ALLOW_OWN_USER=1."; exit 1; \
	fi
	@mkdir -p $(RUNNER_HOME) && install -m 644 runner.py $(RUNNER_HOME)/runner.py
endif

# What CI jobs expect from a GitHub-hosted machine but cannot install without sudo.
deps:
	sudo apt-get update -qq
	sudo apt-get install -y -qq curl git gh jq unzip xz-utils zstd
	@# Not `sudo npx`: it failed with "playwright: Permission denied" on the server.
	npm install --silent --no-audit --no-fund --prefix $(PLAYWRIGHT_DIR) playwright
	sudo "$$(command -v node)" $(PLAYWRIGHT_DIR)/node_modules/playwright/cli.js install-deps chromium

list:
	@$(PYTHON_BIN) runner.py list

start: install
	@$(PYTHON_BIN) runner.py sync
	@$(MAKE) --no-print-directory systemd-setup

upgrade: start

stop: env-setup
	@$(MAKE) --no-print-directory systemd-stop
	@$(PYTHON_BIN) runner.py remove

clean: stop
restart: systemd-restart
status: systemd-status
logs: systemd-logs

test-tokens: env-setup
	@$(PYTHON_BIN) $(CURR_DIR)/../status/test_tokens.py --env $(CURR_DIR)/../github/.env --strict

test:
	@$(PYTHON_BIN) -m unittest discover -s tests -v
