# Homelab — Setup, Deployment & Operating Manual

This repository is the whole homelab as code: every service is a directory with
a `Makefile`, a `.env.example`, a systemd unit template and a README, and every
running thing is listed on one page (the **cockpit**). This file is what an
agent needs to rebuild or operate it; [AGENTS.md](AGENTS.md) holds the full
standards those services are written to.

---

## 1. Standards (mandatory — see [AGENTS.md](AGENTS.md))

- **Self-Contained & Reproducible Service Makefiles** (`make install`,
  `make start`, `make status`, `make logs`, `make upgrade`, `make stop`).
- **Full Visual Web UI Standard**: `make start` must launch the real web
  frontend, not a headless API binary.
- **Native systemd, not Docker**, unless the service already ships as a
  compose stack (`services/media`, `services/karakeep`).
- **Systemd User Service Fallback**: fall back to `systemctl --user` when
  passwordless `sudo` is unavailable, so setup never blocks on a password.
- **Cloudflare Tunnelling (`cloudflared`)** for remote and cross-LAN access;
  bind services to `0.0.0.0` and check `ss -tuln` before picking a port.
- **Environment Secrets & `.env.example` Standards**.
- **Encrypted `.env` Commits via `git-crypt`**: service `.env` files ARE
  committed, as ciphertext. Register the path in `/.gitattributes` (one line
  per file, never a `*.env` glob), un-ignore it with `!.env` in the service's
  `.gitignore`, then `git add -f` it — and always verify the staged blob starts
  with the `\0GITCRYPT\0` header before committing, since this repo is public.
- **Mandatory Service Decommissioning & Removal Protocol** (stop the unit,
  remove the unit file, `daemon-reload`, clean artifacts, `git rm` + commit).
- **Cockpit Registration**: every service MUST have a section in
  `services/status/services.conf`, carrying both its LAN `link` and its
  Cloudflare `remote` hostname, a `dir` pointing at its `Makefile` (or, for
  containers, at its `docker-compose.yml`), and it MUST be removed from that
  file as part of decommissioning. The cockpit is an *operating* console —
  quick links and terminals up front, diagnostics folded — so use `pinned = 1`
  sparingly and `type = shell` for pure terminal launchers.

---

## 2. Topology

| Host | Address | Runs |
|---|---|---|
| **dell** (primary server) | `192.168.1.10` | everything below unless noted; this repo lives at `~/my_repos/homelab` |
| **pi** (Raspberry Pi 4) | `192.168.1.11` | Home Assistant, the `cloudflared` tunnel origin |

Public hostnames are `*.zakariafadli.com`, served through one Cloudflare
Tunnel. The cockpit page leads with LAN URLs when you reach it by IP and with
tunnel URLs when you reach it by hostname, so one page works from both sides.

## 3. Repository map

```
AGENTS.md                     standards every service is written to
Makefile                       `make test` - every service's tests, tools/tests/*.sh,
                               test_cron_manager.py, offline, from one target
services/status/              THE COCKPIT - start here (port 8300)
services/AI/                  natively-installed AI daemons, one dir each
  Makefile                      `make status|summary|upgrade` across all of them
  pjmAI/                        pjm project manager (code in ~/my_repos/pjm)
  arrMcpAI/  playwrightMcpAI/  aiJobSearchAI/
  claudeRcAI/                   Claude Remote Control, one instance per workspace
  antigravityRcAI/              Antigravity Remote Control, one daemon per machine
  aicliAI/                      aicli - one place every caller reaches claude/agy
                                 (code in ~/my_repos/aicli; here: the aicli-ai
                                 unit, .env and aicli.toml - the tracked class/
                                 client/project defaults; live overrides are an
                                 untracked state file, ~/.local/state/aicli/
                                 routes.json, written only by the cockpit's AI
                                 Routes tab or `aicli route`). The service is
                                 the chat-completions front end (port 8500; a
                                 key is required from anything but loopback)
services/github-runner/       GitHub Actions self-hosted runners, one per private repo
services/media/               docker compose: jellyfin, sonarr, radarr, chaptarr,
                              prowlarr, transmission
                                `make -C services/media start|status|upgrade|verify`
services/karakeep/            docker compose: karakeep + meilisearch + chrome
                                `make -C services/karakeep start|status|upgrade|verify`
services/matomo/              docker compose: matomo + mariadb (multi-site web analytics)
                                `make -C services/matomo start|status|upgrade|verify|backup`
```

## 4. Bootstrapping a fresh machine

Do it in this order. Each step is verifiable before the next one starts.

**4.1 Prerequisites**

```bash
sudo apt update && sudo apt install -y git git-crypt make curl python3
# Node >= 24 - some AI services refuse to run below it, and the distro/older
# NodeSource lines are too old. Take it from the NodeSource 24.x repo:
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs                         # ships its own npm
sudo snap install docker                           # this host runs the snap
                                                   # (unit: snap.docker.dockerd)
curl -fsSL https://claude.ai/install.sh | bash     # the `claude` CLI
loginctl enable-linger "$USER"                     # user units survive logout
```

Node is a shared floor, not a per-service detail: a `make -C services/AI
upgrade` can pull a release whose minimum Node is above the host's, and the
service will then upgrade cleanly and refuse to start. `make -C services/AI
verify` is what catches that - it asserts every installed unit is actually
running and exits non-zero if not, and `upgrade` ends by calling it.

`services/AI/Makefile` builds its unit registry (`AI_SERVICE_UNITS`) by
running `make print-units` in every directory listed in `AI_SERVICE_DIRS`,
not by guessing from `SERVICE_NAME`. Each directory's `print-units` prints
every bare unit it owns, one per line - a single-unit service prints just its
`SERVICE_NAME`; an instance service (`claudeRcAI`, `playwrightMcpAI`,
`antigravityRcAI`) prints the default unit plus one per named instance
(`.env.<name>` / `.env.<name>.example` found in that directory); `pjmAI`
prints `pjm`. `summary`, `verify`, `status` and `upgrade` all walk this list,
so named instances and pjm are covered the same as every other service. A new
AI service joins by adding itself to `AI_SERVICE_DIRS` and adding its own
`print-units` target - nothing else in the top-level Makefile changes.

`sudo -n true` deciding the systemd scope is the single most important
environment fact: with passwordless sudo the Makefiles install **system** units
in `/etc/systemd/system`, without it **user** units in
`~/.config/systemd/user`. Both are supported everywhere; just know which one
you got, because `systemctl status <unit>` needs `--user` in the second case.

**4.2 Clone and unlock the secrets**

```bash
git clone <this repo> ~/my_repos/homelab && cd ~/my_repos/homelab
git-crypt unlock            # or `git-crypt unlock <keyfile>` - without this,
                            # committed .env files stay ciphertext on disk
git-crypt status -e         # lists the paths that must be encrypted
```

Every service `.env` travels with the repo as git-crypt ciphertext, so an
unlocked clone comes up configured; `git-crypt status -e` lists them. A service
whose directory is a submodule that does not track its own `.env` would keep
it in `services/AI/env/` instead, symlinked back by
`./tools/link-service-envs.sh` (none does today; see that directory's README).

A service still gets its `.env.example` for the keys nobody else can supply
(API tokens tied to your accounts) — the table in §5 says which.

**4.3 Bring up the cockpit first**

```bash
make -C services/status install
make -C services/status start        # http://<host>:8300
make -C services/status status
```

It is stdlib-only Python and depends on nothing else, so it comes up on a bare
machine and then *shows you* what the rest of the bootstrap is doing.

**4.4 AI services**

Each directory is independent and follows the same interface:

```bash
cd services/AI/<service>
cp .env.example .env && $EDITOR .env    # fill in the keys from §5
make install && make start && make status
```

`make -C services/AI summary` prints one line per AI service (unit, scope,
active, enabled, uptime) and never needs sudo — the fastest way to see where a
bootstrap stands.

**4.5 Docker stacks**

```bash
make -C services/media start      # or: cd services/media    && docker compose up -d
make -C services/karakeep start   # or: cd services/karakeep && docker compose up -d
```

Each stack's Makefile (`help`, `start`, `status`, `logs`, `upgrade`, `stop`,
`clean`, `verify`) wraps `docker compose` so the stacks follow the same
interface as the AI services; `make upgrade` pulls and recreates only the
containers whose image changed, `make verify` asserts every service in the
compose file has a running, healthy container.

**4.6 Claude Remote Control instances**

The default instance serves this repo; extra instances serve other workspaces.
Create them from the cockpit — **Claude sessions** (`/claude-rc`) — which
validates the workspace path, writes `.env.<name>` and `.env.<name>.example`,
starts `claude-rc-ai-<name>` and registers it on the page. From a terminal the
same thing is `make -C services/AI/claudeRcAI start INSTANCE=<name>` after
writing `.env.<name>.example` by hand. Commit the `.example`; the real
`.env.<name>` is git-ignored.

Remote Control reuses the login in `~/.claude`, so run `claude` once
interactively on a fresh machine and sign in before starting any instance. Each
workspace must also be trusted once (open it with `claude` and accept the
prompt), and `worktree` spawn mode requires the workspace to be a git repo.

**4.7 Cloudflare Tunnel**

On the tunnel host (the Pi), `/etc/cloudflared/config.yml` maps each hostname to
a LAN origin; the current routes are tabulated in
`services/status/README.md` → *Published routes*. Add a route with:

```bash
cloudflared tunnel route dns <tunnel-name> <hostname>
sudo systemctl restart cloudflared
```

Keep that table, the tunnel config and the `remote =` values in
`services.conf` in sync — the cockpit is what makes a drift visible.

Cloudflare tokens and DNS: use the API with the token-creation token
`CLOUDFLARE_CREATE_ADDITIONAL_TOKENS_2026_FROM_HOME_IP_ONLY` in
`~/my_repos/homelab/services/cloudflare/.env`, never Claude in Chrome. Calls:
`templates/claude/cloudflare.md` in the pjm repo.

**4.8 Scheduled maintenance**

```cron
0 4 * * 0 make -C ~/my_repos/homelab/services/AI upgrade >> ~/my_repos/homelab/services/AI/upgrade.log 2>&1
```

The weekly run upgrades the AI services one at a time, then the Docker
compose stacks (`services/media`, `services/karakeep`, `services/matomo` — pulled through
`tools/compose-upgrade.sh`, which skips a stack stopped on purpose and leaves
a failed pull's old containers running rather than calling `up -d` on top of
it; pinned tags such as `meilisearch:v1.13.3` never move), checks both the
systemd units and the containers, and - only when everything is running -
prunes dangling images (`docker image prune -f`). A failed sub-upgrade does
not stop the ones after it; each one's exit status is recorded, and
`upgrade` prints a pass/fail summary and warns `#homelab-alerts` by name for
every sub-upgrade that failed, then exits non-zero if any sub-upgrade or the
closing verify failed. If a unit or container is still down after the run,
`tools/auto-heal-and-notify.sh` is called with it before its own (separate)
error-level Slack alert fires.

The cockpit watches that log (`type = logfile`) and turns amber if the weekly
run fails or stops happening.

**4.9 Verify**

```bash
make -C services/AI summary                  # every AI unit active
curl -fsS http://localhost:8300/healthz      # cockpit alive
python3 services/status/status_server.py --once | head -20   # one full probe sweep
docker compose -f services/media/docker-compose.yml ps
```

Then open `http://<host>:8300/` — green across every group *is* the definition
of a finished bootstrap, because a service that is not on that page does not
exist (AGENTS.md §6).

## 5. Service inventory

| Service | Directory | Unit / container | Port | Public hostname | Keys needed |
|---|---|---|---|---|---|
| Cockpit | `services/status` | `homelab-status` | 8300 | `homelab.` | `STATUS_USER`/`STATUS_PASSWORD` (committed, git-crypt) |
| pjm | `services/AI/pjmAI` *(code in `~/my_repos/pjm`)* | `pjm` | 8400 | — *(`pjm.` once the tunnel route exists)* | `PJM_SLACK_*` (committed, git-crypt) |
| AI job search | `services/AI/aiJobSearchAI` *(code in `~/my_repos/ai-job-search`)* | `ai-job-search` | 8200 | `chloejobs.` | see its README |
| arr-mcp | `services/AI/arrMcpAI` | `arr-mcp-backend` | 10938 | `arr-mcp.` *(Access, MCP OAuth)* | `*_API_KEY` for each *arr |
| Playwright MCP | `services/AI/playwrightMcpAI` | `playwright-mcp` | 9012 | `playwright.` *(Access, MCP OAuth)* | none |
| aicli | `services/AI/aicliAI` *(code in `~/my_repos/aicli`)* | `aicli-ai` | 8500 (key off loopback) | — | `AICLI_API_KEY` (committed, git-crypt; karakeep's `OPENAI_API_KEY` must match) |
| Claude Remote Control | `services/AI/claudeRcAI` | `claude-rc-ai[-<name>]` | — | claude.ai/code | none (`~/.claude` login) |
| Antigravity Remote Control | `services/AI/antigravityRcAI` | `antigravity-cli-daemon` *(user)*, `agy-remote-control-<name>` for instances | — | antigravity.google.com/remote?path=%2Fview%2Fremote-control | none (one-time Google sign-in) |
| Jellyfin | `services/media` | `jellyfin` | 8096 | `media.` | — |
| Sonarr / Radarr / Chaptarr / Prowlarr | `services/media` | same names | 8989 / 7878 / 8789 / 9696 | `sonarr.` etc. | — |
| Transmission | `services/media` | `transmission` | 9091 | — | — |
| Karakeep | `services/karakeep` | `karakeep-web-1` (+ `-meilisearch-1`, `-chrome-1`) | 3000 | `keep.` | see its compose file |
| Matomo | `services/matomo` | `matomo-web-1` (+ `-db-1`) | 8600 | `stats.` *(Access; `/matomo.js` & `/matomo.php` bypassed)* | DB + super-user creds (committed, git-crypt) |
| GitHub runners | `services/github-runner` | `github-runners` | — | — | `GH_TOKEN_ADMIN` (from `services/github/.env`) |
| Home Assistant | *(on the Pi)* | — | 8123 | `hass.` | — |

## 6. Day-2 operations

- **See everything**: the cockpit, or `make -C services/AI summary`.
- **Run every offline test**: `make test` at the repo root — every service
  directory whose `Makefile` has a `test:` rule, every `tools/tests/test_*.sh`,
  and `tools/cron-manager/test_cron_manager.py`. Offline, never restarts a
  live service, keeps going after a failure, prints a pass/fail summary, and
  exits non-zero if any suite failed.
- **Slack health alerts**: `homelab-status-notify.timer` (installed by
  `make -C services/status start`) sweeps every 5 minutes and posts to
  `#homelab-alerts` when a `services.conf` entry is bad two sweeps running,
  and again when it recovers. Silence one entry with `notify = 0` in its
  section; `type = shell` launchers are never probed. The `[health-notify]`
  card (Maintenance) watches the sweep's own log and goes amber if it stops or
  fails — see `services/status/README.md` → *Slack Health Alerts*.
- **One service**: `make -C services/<path> status | logs | restart`.
- **Remote MCP servers** (arr-mcp, Playwright, behind Cloudflare Access + MCP
  OAuth): how to connect claude.ai or Claude Code to them is in
  [services/cloudflare/REMOTE_MCP.md](services/cloudflare/REMOTE_MCP.md).
- **Upgrade everything AI**: `make -C services/AI upgrade` (also the weekly cron).
  It upgrades the AI services (ai-job-search, arrmcp,
  playwright-mcp, claude-rc, antigravity-rc, aicli, pjm), then the `media`/`karakeep`/`matomo`
  Docker stacks (each stack stopped on purpose is skipped, not restarted),
  records every sub-upgrade's exit status, and ends by calling
  `make -C services/AI verify AUTO_HEAL=1 PRUNE=1`, which asserts every
  installed unit *and* every stack's containers are running. The run prints a
  pass/fail summary, sends one warn Slack message to `#homelab-alerts` naming
  any sub-upgrade that failed, and **exits non-zero if any sub-upgrade or
  verify failed** - so the cron and `upgrade.log` fail loudly instead of
  printing `[OK]` over a dead service, a dead container, or a sub-upgrade that
  silently left the old version running. Inside `claudeRcAI`, `playwrightMcpAI`
  and `antigravityRcAI`, `make upgrade` restarts every active unit from that
  service's own `print-units` (default plus every named instance), not only
  the default unit - a named instance no longer sits on the old binary until
  the next reboot. pjm is in this weekly run too (`upgrade-pjm`, between
  `upgrade-aicli` and `upgrade-media`): it git-pulls pjm, runs its tests and
  restarts the `pjm` unit, under whatever agent run is going on at the time —
  the owner's choice. A failing pjm upgrade shows up as `upgrade-pjm FAIL` in
  the summary and the Slack warn, like any other sub-upgrade.
- **Is anything down?**: `make -C services/AI verify` (cheap, no sudo, exit code
  is the answer). It walks the same unit registry as `summary` and `upgrade`
  (every directory in `AI_SERVICE_DIRS`, including named instances and pjm),
  so there is no `SKIP (no Makefile)` row for a unit that is actually running.
  It only looks: agy healing, the Slack alert and the image prune run only in
  `make upgrade` (`verify AUTO_HEAL=1 PRUNE=1`). Units and stacks that are
  absent or deliberately disabled are skipped. For one stack alone:
  `make -C services/media verify` / `make -C services/karakeep verify` / `make -C services/matomo verify`.
- **After editing `services.conf`**: `make -C services/status upgrade` — it
  validates the config with a probe sweep before restarting the daemon.
- **Claude sessions**: `/claude-rc` on the cockpit for start/stop/restart/create,
  or `make -C services/AI/claudeRcAI <target> INSTANCE=<name>`.
- **Adding a service**: AGENTS.md §1–§3 for the service itself, §6 for its
  cockpit entry — both in the same commit.
- **Removing one**: AGENTS.md §5, and delete its `services.conf` section.
- **Agents and ideas**: pjm (`services/AI/pjmAI`) runs claude and agy on
  tickets and holds the ideas boards; `claude-rc-ai-pjm` keeps an always-on
  Remote Control session on its repo. pjm is upgraded weekly along with the
  other AI services (`upgrade-pjm`). Kandev and the cockpit's Ideas board were
  retired on 2026-10-09; a copy of every Kandev agent's instructions is kept in
  the notes vault under `~/Documents/notes_perso/AI agents (from Kandev)/`. Paperclip, which ran
  them before, was decommissioned on 2026-09-29; its instance data was not
  kept (the decisions it produced live in the notes vault).
