# Homelab Cockpit

An always-on web page for **operating** the homelab: the things you actually
click — a Claude session terminal, the web UI of whatever is up — sit in
an always-visible row per group, and the per-service diagnostics (state, logs,
shells) stay folded away behind *logs & shells* until you need them.

Every group renders the same way:

```
AI                                    4 up
  [ ● pjm ] [ ● hermes-ai WAN ] [ ● openhands-ai WAN ] …
  ▸ 4 services · logs & shells                                   ← folded by default
```

Above all of that, the header always carries a **plan-usage health bar** per
CLI. Both cards report the exact same metric the same way - "% of the limit
used", rising and turning amber/red as a period runs out - and the row says so
once so neither card has to:

```
plan limits · % used
[ Claude  5h ████████░░ 88% used   wk ██░░░░░░░░ 7% used  ]
[ Antigravity  5h n/a   wk ██████████ 100% used ]
```

Links follow how you reached the page: over `homelab.zakariafadli.com` the
chips lead with the Cloudflare hostnames, over `192.168.1.10:8300` they lead
with the LAN addresses, and the other one is always the small `LAN` / `WAN`
button next to it. Fold state is remembered per group in `localStorage`.

- **Cockpit:** <http://192.168.1.10:8300/> · <https://homelab.zakariafadli.com/>
- **Claude sessions:** `/claude-rc` · `/api/claude-rc`
- Projects live in pjm; the tab and `/projects` open pjm's Projects page.
- **tmux sessions:** `/tmux` · `/api/tmux`
- **Tokens & Credentials:** `/tokens` · `/api/tokens` (on-demand verification: `/api/tokens/test`)
- **JSON API:** `/api/status`
- **Logs:** `/logs?service=<name>` (HTML) · `/api/logs?service=<name>&lines=500` (plain text)
- **Shell:** `/terminal?service=<name>` or `/terminal?session=<name>` — persistent named tmux sessions (`cockpit-<service>`), surviving reloads/disconnects
  (`&where=host` opens the container's *compose* directory on the host instead)
- **Sign in:** `/login` · `/logout`
- **Health probe:** `/healthz` (never requires auth, for uptime checks)

It depends on the **Python standard library only** — no pip installs, no
containers, no build step — so it comes up clean on a fresh machine.

## Design

Every page in this service (including the pages it embeds by iframe —
`/cron`, `/media`, `/tokens`, `/ai-routes`, `/ai-usage`, `/github-limits`) is a small HTML shell in
`cockpit/templates/`, plus its own `cockpit/static/<page>.css` and
`cockpit/static/<page>.js`. Every shell links `/static/theme.css` first — the
one shared stylesheet of colour tokens, fonts, spacing and base components
(`.btn`, `.card`, `.tabs`, inputs, status dots, badges, the message banner,
the modal) — then its own page CSS, then `/static/common.js` (`esc`,
`postJSON`, the `pageConfig()` reader), then its own page JS. A page's own
CSS adds only what is specific to that page; none re-declares the shared
button system, `.status-dot`, or an old GitHub-dark colour literal
(`tests/test_theme.py` greps for both). The cockpit is light-only: every
shell declares `color-scheme: light` and none has a `prefers-color-scheme`
block, so a device in dark mode still sees the light page (homelab-0005).

Server values a page's JS needs (`__REFRESH__`, a terminal's session/service/
cmd, an RC page's `__MANAGE__`) arrive as `data-*` attributes on `<body>`,
filled in by `cockpit/handler.py` and escaped with `html.escape(..., quote=
True)`; the page's JS reads them back with `pageConfig()`. No static `.css`
or `.js` file ever holds a `__X__` placeholder — those only ever live in the
`templates/*.html` shell.

`cockpit/handler.py` serves `GET /static/<name>` (flat `.css`/`.js` file
names only, under `cockpit/static/`) before the cockpit's own login check,
the same way `/healthz` and `/login` are public: every request reaching this
service from outside the LAN already passed Cloudflare Access at the edge,
and the static files hold no secrets. Routing otherwise goes through the
`GET_ROUTES` / `POST_ROUTES` dicts in `handler.py` — an exact path to a bound
handler method — and `_send_json()` is the one place that writes
`application/json; charset=utf-8`.

The look follows the `apple-ui-skills` skill installed at
`.claude/skills/apple-ui-skills/` (see its `SOURCE.md` for the source URL,
commit and licence) — a system-font stack stands in for Inter so the page
never makes an outbound font request.

## Directory Structure

| File | Purpose |
|---|---|
| `Makefile` | Standard homelab automation (`install`, `start`, `status`, `logs`, `upgrade`, `stop`) |
| `test_tokens.py` | CLI in front of `cockpit/tokens.py`'s `TOKEN_DEFS` — every service's `make test-tokens` runs this against its own `.env` (see "Token Checks" below) |
| `status_server.py` | Entry point: `--once` prints one probe sweep, otherwise serves the cockpit |
| `cockpit/config.py` | Every `STATUS_*` setting, and `services.conf` parsing |
| `cockpit/probes.py` | One probe per check type (systemd, docker, http, port, logfile), log sources, working dirs |
| `cockpit/snapshot.py` | The cached status payload behind `/api/status` |
| `cockpit/actions.py` | Enable/disable a unit; add/remove a preconfigured AI session |
| `cockpit/conf_edit.py` | The only code that writes `services.conf`: lock, value validation, temp file, re-parse, commit |
| `cockpit/auth.py` | Cloudflare Access, the login cookie, terminal tickets |
| `cockpit/handler.py` | HTTP routing (`GET_ROUTES`/`POST_ROUTES`), `/static/` serving, the JSON API |
| `cockpit/notify.py` | The Slack health-alert sweep (`status_server.py --notify`, run by `homelab-status-notify.timer`) |
| `cockpit/tokens.py` | Credential checks behind the Tokens tab and `make test-tokens` |
| `cockpit/workspaces.py` | One row per AI workspace: its terminals and its Remote Control servers |
| `cockpit/pages/` | Route glue and placeholder-filling, one module each (`main.py` is the cockpit itself) |
| `cockpit/templates/` | One HTML shell per page, read once at import, `__X__` placeholders filled by `handler.py` |
| `cockpit/static/` | Served at `/static/` without login: `theme.css` + `common.js` (shared), then one `<page>.css`/`<page>.js` per page |
| `cockpit/external.py` | Loads `cron_manager` and `aicli` by file path, since they live outside this package |
| `cockpit/terminal.py` | WebSocket + PTY bridge behind the per-service shells |
| `cockpit/tmux_manager.py` | Inventory, lifecycle and persistent session management for named tmux sessions |
| `cockpit/rc_instances.py` | Shared Remote Control lifecycle (inventory, validation, create/delete, `services.conf` registration), configured per kind |
| `cockpit/claude_rc.py` | Configures `rc_instances` for the Claude Remote Control instances |
| `cockpit/antigravity_rc.py` | Same, for the Antigravity Remote Control instances |
| `cockpit/media_autopilot.py` | The cockpit's side of the media autopilot's hopping/maintained lists |
| `cockpit/usage.py` | Polls `claude`/`agy` `/usage` (through aicli) for the plan-usage bars, and keeps their history |
| `cockpit/aicli_usage.py` | Adds up aicli's usage log for the AI Usage page |
| `cockpit/github_limits.py` | Counts GitHub Actions minutes and storage per repo for the GitHub Limits page |
| `cockpit/obsidian_sync.py` | Triggers Obsidian's Remotely Save sync and records when it last ran (used by `obsidian_sync_daemon.py` and the obsidian-sync card) |
| `services.conf` | Inventory of monitored services — **this is the file you edit** |
| `.env.example` | Environment template (port, auth, refresh intervals, tmux prefix) |
| `.env` | Local settings (`STATUS_USER`/`STATUS_PASSWORD` among them), committed encrypted with git-crypt; `make env-setup` creates it on a machine that has none |
| `homelab-status.service.template` | Reference systemd unit |
| `tmux-server.service.template` | Reference unit for the tmux server that owns the shells |
| `homelab-status-notify.{service,timer}.template` | The 5-minute Slack health-alert sweep, installed by `make start` |
| `tests/test_tmux_persistence.sh` | Asserts a cockpit restart does not kill the shells (`make test-live`) |

## Quick Start

```bash
make install     # verify python3 / systemctl / docker are present
make start       # generate the systemd unit, enable it, serve on :8300
make status      # daemon status
make logs        # follow this service's own logs
make check       # one-shot snapshot printed to the terminal as JSON
```

## Make Targets

| Target | Description |
|---|---|
| `make install` | Verifies prerequisites (python3 ≥ 3.11; warns if docker/systemctl are missing) |
| `make start` | Writes the unit, enables and starts it (system scope via sudo, user scope as fallback) |
| `make status` | `systemctl status homelab-status --no-pager` |
| `make logs` | `journalctl -u homelab-status -f` |
| `make upgrade` | Validates `services.conf`, then restarts the daemon to pick up changes |
| `make stop` | Stops, disables, and removes the unit from both scopes |
| `make check` | Runs every probe once and prints the JSON snapshot |
| `make test` | Unit tests and the shell checks, without restarting the cockpit |
| `make test-live` | The same, plus a real cockpit restart to prove the shells survive it |
| `make attach` | Lists the sessions, or attaches to one: `make attach SESSION=<name>` |
| `make tmux-setup` | Installs and starts `tmux-server.service`; runs as part of `make start` |
| `make tmux-adopt` | Hands a running tmux server over to that unit — **kills every session first** |
| `make tmux-status` | The unit's status plus `tmux ls` |
| `make tmux-stop` | Stops, disables and removes the unit — **kills every session** |
| `make notify-setup` | Installs and enables the Slack health-alert timer; runs as part of `make start` |
| `make notify-stop` | Stops and removes that timer |
| `make test-tokens` | Checks every configured API token and credential, `--strict` |
| `make clean` | Alias for `make stop` |

## Token Checks (`test_tokens.py`)

`cockpit/tokens.py` holds `TOKEN_DEFS`, the one list of every token this
homelab checks — the cockpit's Tokens tab and every service's
`make test-tokens` both read it; nothing else defines a token check.
`services/status/test_tokens.py` is the CLI in front of it:

```bash
python3 services/status/test_tokens.py                 # every TOKEN_DEFS entry
python3 services/status/test_tokens.py --env services/github/.env --strict
```

| Flag | Meaning |
|---|---|
| (none) | Check every entry in `TOKEN_DEFS` |
| `--env <path>` | Check only the entries whose `env_path` resolves to this file (paths are compared after resolving against the repo root) |
| `--strict` | Exit non-zero when a checked token fails |

Exit codes: `0` nothing failed (or `--strict` was not given), `1` at least one
failure under `--strict`, `2` a usage error or an `--env` that matched no
entry. A result "fails" only when its `status` is `error` — a `Missing`
value (no `.env`, empty, placeholder) or an `Offline` local service stays a
warning and never fails `--strict`. `services/<svc>/Makefile`'s
`test-tokens` targets all run this script with their own `.env` and
`--strict`; `services/status`'s own `test-tokens` runs every entry.

**Weekly Slack alert.** `make -C services/AI upgrade` always runs the token
check after `verify` (even when `verify` failed) and, on a failure, posts the
failing lines to `#homelab-alerts` via `tools/slackbot-notify.sh --title
"Token check failed" --status error`. The weekly run's own exit code stays
about upgrades and running services (non-zero only when a sub-upgrade or
`verify` failed) — a bad token alerts but does not fail the run. `services/status`'s own
`make upgrade` prints a token failure the same way but likewise does not
fail on it; a service's own `make test-tokens` is the one that exits non-zero.

## Shells That Outlive the Cockpit

Every browser shell is a named tmux session (`cockpit-<service>`), so closing
the tab or losing the connection leaves it running. Surviving a restart of the
cockpit takes one more thing: **the tmux server must not belong to
`homelab-status.service`**.

systemd kills a unit's entire cgroup when it stops, and a tmux server started
on demand by `status_server.py` lands in exactly that cgroup — so every
`make upgrade`, every crash-and-restart, killed all the shells with it.
`tmux-server.service` owns the server instead:

```
/system.slice/tmux-server.service      tmux -D          ← the sessions live here
/system.slice/homelab-status.service   status_server.py ← restarts freely
```

`make start` installs both, ordered so the socket exists before the first
terminal is opened. To check who owns what: `make tmux-status`.

### From SSH

The unit keeps the **default socket** (`/tmp/tmux-$UID/default`), so the
sessions the browser shows are the sessions a plain SSH login sees — no `-L`,
no wrapper:

```bash
ssh homelab
tmux ls                        # cockpit-radarr, cockpit-jellyfin, …
tmux attach -t cockpit-radarr  # same shell the browser terminal is on
make -C ~/my_repos/homelab/services/status attach SESSION=radarr
```

Two clients can attach at once; tmux resizes to the smaller one, and
`window-size latest` makes the newest client win instead. The cockpit sets its
own options (`status off`) **per session**, so your `~/.tmux.conf` status bar
and bindings still apply to sessions you start yourself.

### What still kills a session

- `make tmux-stop`, `systemctl restart tmux-server`, or `tmux kill-server` —
  that unit *is* the server.
- A reboot. Sessions are processes, not files; nothing here is snapshotted.
- `make stop` no longer does: the cockpit goes away and the shells keep
  running, including anything long-lived you left in one. `make tmux-status`
  lists what is still out there.

## Monitoring a New Service

Add a section to `services.conf` and run `make upgrade`. Each section name is
the label shown on the card.

```ini
[my-service]
group  = AI                                ; heading the entry appears under
type   = systemd                           ; see the table below
link   = http://%(host)s:9000              ; optional: LAN web UI
remote = https://my-service.example.com    ; optional: tunnel URL for the same UI
pinned = 1                                 ; optional: always in the quick row
icon   = terminal                          ; optional: terminal | claude
note   = short annotation                  ; optional
```

A chip that sets `command` gains a **shell button** next to its name, which is
how a web session and its local terminal become one chip instead of two.

The **AI Sessions** tab has one row per workspace. It joins two sources on
the workspace directory: the `type = shell` launchers in the `AI Sessions`
group (local `claude`, `agy` and shell terminals) and the Remote Control
servers (`services/AI/claudeRcAI/.env.<name>`, and Antigravity's). A launcher
whose `dir` is an RC server's workspace is the same row, so a server created
from `/claude-rc` lands on the right row with no extra config. A server with
no launcher gets its own row; its terminals open through whichever entry has
that `dir` (its `[claude-rc-<name>]` section). A row with no Claude server
offers `+ RC`, which opens the create form with the path filled in.

`rc_locked = <reason>` on an entry forbids Remote Control in its `dir`: the
row shows `🔒 no RC` (the reason is its tooltip), and the Claude and
Antigravity RC validate/create APIs refuse that workspace. The Home Assistant
config uses it, because Home Assistant runs on the Pi, not here.

`icon` draws a glyph before the name in the quick row. `shell` launchers
default to `terminal`; the Remote Control entries set `claude`, so a chip that
opens a Claude tab is never mistaken for one that opens a local shell. Both are
inline SVG, so they render with no outbound access.

| `type` | Probe | Extra keys |
|---|---|---|
| `systemd` | `systemctl show` — auto-detects user vs system scope | `unit` (defaults to section name) |
| `systemd-user` / `systemd-system` | Same, but pins the scope | `unit` |
| `docker` | `docker ps` state + health; then, if set, the app's own health endpoint | `container` (defaults to section name), `health_url`, `api_key_file` |
| `http` | HTTP GET; 2xx–4xx = up, 5xx = degraded | `url` |
| `port` | TCP connect | `probe_host` (default `127.0.0.1`), `port` |
| `logfile` | Freshness + success/failure patterns in a log file | `path` (relative paths resolve from the repo root), `ok_pattern`, `fail_pattern`, `max_age_hours` |
| `shell` | *none* — a terminal launcher, never probed, never counted | `command`, `dir` |

Config order decides both the order of the groups and the order within one.

### App health behind a container

A running container is not a working app. In the snapd/AppArmor outages
(see `services/media/README.md`) every container stayed `Up` while none of
them could reach the network, so the cards stayed green for weeks. The apps
noticed, but their own Slack alerts needed the network that was gone.

So a `docker` entry can name `health_url`: once the container is running,
the probe GETs it from the host and anything but 2xx turns the card amber -
which the Slack sweep alerts on like any other amber card. With
`api_key_file` (a Servarr `config.xml`), the request carries its `<ApiKey>`
and the reply is read as a Servarr health list: any `error` item, such as
"All indexers are unavailable", turns the card amber with that message.
Warnings (an update is out, one flaky indexer) do not: the app shows those
itself.

`%(host)s` in a `link` expands to the `[DEFAULT] host` value, which
`STATUS_LINK_HOST` in `.env` overrides; `%(pi)s` is the Raspberry Pi gateway.

### The quick row

Each group's always-visible row holds, in order:

1. its `shell` launchers,
2. every service that is **up** and has a `link` or `remote`,
3. plus anything marked `pinned = 1`, up or not,

ordered by what the chip opens — Claude sessions (`icon = claude`) first, then
local shells, then plain links — with config order deciding within each kind.

Everything else — and every service's state, logs and shells — lives in the
folded block underneath. That is the whole layout: no other configuration
decides what is shown where.

One entry can be lifted out of its group entirely with `headline = 1`: it is
rendered in the page header, next to the up/degraded totals. That is for the
thing you operate the homelab *with* rather than one of the things being
watched — the `homelab claude agent` session is the only one marked so far.

### Logos and the Pi badge

Every chip and card carries a logo. It is looked up from the entry's own name,
so `[jellyfin]`, `[sonarr]`, `[docker]` or `[home-assistant]` need no config at
all; `icon = ...` only exists for names that do not match one, and for the
generic marks `terminal`, `claude`, `bridge`, `briefcase`, `upgrade` and
`logfile`. The marks are inline SVG, so the page still renders with no outbound
access.

Anything whose `link`, `url` or `probe_host` points at `%(pi)s` is additionally
badged with the Raspberry Pi berry, so "which box is this on" is answered
without opening the card.

### Logs

Every card links to its logs. The source is derived from the check type —
`journalctl` for systemd units (correct scope picked automatically), `docker
logs` for containers, and a file tail for `logfile` checks. Checks that have no
natural log source (`http`, `port`) can point at one explicitly:

```ini
logs = journal:ssh.service     ; or docker:jellyfin, or file:services/AI/upgrade.log
```

The log viewer offers 50/200/1000/2000-line windows, a reload button, and an
optional 5-second auto-refresh. Only names present in `services.conf` are
accepted, so the endpoint cannot be used to read arbitrary files.

### Shells

Every card also has a **shell** link opening a real PTY in the browser:

- **Containers** (`type = docker`) get two: **shell** runs `docker exec -it
  <container>` *inside* the container (preferring `bash`, falling back to
  `sh`), and **compose** opens a host shell in the container's `dir` — where
  its `docker-compose.yml` lives — so `docker compose` itself is one click
  away.
- **Everything else** gets your login shell in that service's directory. The
  directory comes from the unit's own systemd `WorkingDirectory`, so it tracks
  the service without extra configuration; `logfile` checks open next to their
  log, and anything else falls back to the repo root. Override per service with
  `dir = ...` in `services.conf`.
- The session opens by typing the entry's `command` if it has one, else **`make
  help`** when the directory holds a `Makefile`, else **`docker compose ps`**
  when it holds a compose file — so the thing you would have typed first is
  already on screen.

A `shell` entry is a terminal and nothing else — no probe, no state, no place
in the totals. It is for a launcher with no service behind it at all; a CLI
that rides on an existing Remote Control unit (the homelab session's Claude
and Antigravity consoles, see above) uses `command` on that unit's own entry
instead, so the terminal button sits next to the web session it complements
rather than existing as a separate, disconnected chip.

Because the PTY runs your login shell, anything in your `.zshrc` — aliases
included — works verbatim as a `command`.

The transport is a WebSocket handled by `terminal.py` (handshake and framing are
implemented against the standard library — still no pip installs). The browser
side uses xterm.js from a CDN, the one piece that needs outbound internet; the
page says so plainly if it cannot load.

Authentication: `/ws/terminal` is the single endpoint that does not use basic
auth, because browsers do not reliably replay basic-auth headers on a WebSocket
upgrade. Instead the already-authenticated page mints a **single-use ticket**
(32 random bytes, 60-second TTL) bound to one service name, and the socket
redeems it. The client picks a service, never a command. Sessions are killed on
disconnect and after `STATUS_TERMINAL_IDLE` seconds of silence, and the shell's
environment has `STATUS_PASSWORD` stripped so the cockpit's own credential is
never visible inside it.

Closing the tab or navigating away kills the PTY and everything running in it —
there is no reattach — so the page asks the browser to confirm while a session
is connected. Browsers word that prompt themselves and ignore any message the
page supplies.

> [!WARNING]
> A browser shell is remote code execution as the account running this daemon.
> On an internet-facing hostname it is only as strong as your basic-auth
> password — prefer a Cloudflare Access policy in front of it. Set
> `STATUS_TERMINAL=0` in `.env` and `make restart` to remove the feature.

### Claude sessions (`/claude-rc`)

One `claude remote-control` process serves exactly one directory, so every
always-on workspace is its own instance: its own `.env.<name>` in
`services/AI/claudeRcAI` and its own `claude-rc-ai-<name>` unit. The **Claude
sessions** page (linked from the header and the footer) is the front-end for
all of them:

- every instance with its state, workspace, spawn mode, capacity, permission
  mode and env file;
- **start / restart / stop**, each one running that instance's Makefile target;
- **delete**, which stops the unit, removes its env files and unregisters it
  from `services.conf`;
- **create**, which validates the workspace path *as you type* — it must exist,
  be a directory, be readable, and be a git repository when spawn mode is
  `worktree` — then writes `.env.<name>` and `.env.<name>.example`, runs
  `make start INSTANCE=<name>`, and appends the new section to `services.conf`
  so the instance shows up on the cockpit;
- **logs** and **restart in a shell** for each instance; the shell route exists
  for system units on a host without passwordless sudo, since a terminal can
  ask for the password where the API cannot.

Nothing on this page builds a command from what the browser sent: the instance
name is matched against the instances found on disk and the verb against a
fixed list, and only then is `make` invoked. `STATUS_RC_MANAGE=0` makes the
page read-only.

> [!WARNING]
> This page starts, stops and creates daemons. It sits behind the same
> basic-auth credential as the browser shells — treat the two as one blast
> radius.

### Signing in

With `STATUS_USER` / `STATUS_PASSWORD` set, a browser is sent to `/login`: a
form with a **Keep me signed in** box. Ticked, it sets a cookie that lasts
`STATUS_SESSION_DAYS` (30 by default) so the password is asked for once per
device rather than once per browser restart; unticked, the cookie lasts only
as long as the browser is open.

The cookie is `HttpOnly`, `SameSite=Lax`, `Secure` whenever cloudflared says
the request arrived over TLS, and carries nothing but an expiry and an HMAC of
it. The signing key is derived from the credential itself, so there is no
session store to keep, restarts do not log anyone out, and **changing
`STATUS_PASSWORD` invalidates every remembered session at once** — as does
`/logout` (linked in the page footer) for the device you are on.

Basic auth still works and is what non-browser clients get: `/api/status`,
`/api/logs` and anything else that does not ask for HTML is answered with a
`401 WWW-Authenticate` challenge rather than a redirect, so `curl -u` and
scripts are unaffected.

### Scheduled jobs

Cron jobs have no unit to query, so they are tracked through their log. The
weekly AI upgrade run is wired up this way:

```cron
0 4 * * 0 make -C ~/my_repos/homelab/services/AI upgrade >> ~/my_repos/homelab/services/AI/upgrade.log 2>&1
```

```ini
[ai-services-upgrade]
group = Maintenance
type = logfile
path = services/AI/upgrade.log
ok_pattern = upgraded and running
fail_pattern = sub-upgrade(s) failed
max_age_hours = 192          ; warn if the weekly run has not happened in 8 days
command = make upgrade 2>&1 | tee -a upgrade.log
```

The card turns amber if the last run logged an error, if it never printed its
success line, or if it has not run in `max_age_hours`. `fail_pattern` matches
the upgrade summary's own failure line (`[FAIL] N sub-upgrade(s) failed: ...`),
printed last; a verify failure with every sub-upgrade OK still turns the card
amber because the run's success line (`ok_pattern`) then never gets printed at
all. `command` is what gives
a `logfile` job a **retrigger** button: it puts the same shell button every
other card gets, opens in the log's own directory (`type = logfile`'s `dir`
fallback), and - because a `command` types and runs itself the moment the
shell opens - clicking it is a one-click "run it now". `tee -a` appends to the
exact file `path` points at, so the very next "logs" click shows this run, not
just the last cron one.

### Plan-usage health bars

The header always shows a **Claude** and an **Antigravity** card with a 5-hour
and a weekly limit bar, green under 60% used, amber to 85%, red above. Both
cards report the same metric the same way - "% of the limit used" - and the
`plan limits · % used` caption above them says so once rather than making each
meter repeat it; `agy` reports its numbers as *remaining*, so `usage.py`
inverts them (`100 - remaining`) before they ever reach the page, and nothing
downstream of that has to know the difference. Each meter also shows when it

### AI usage

The **AI Usage** tab (`/ai-usage`, `GET /api/ai-usage?range=24h|48h|7d|30d`)
answers "where did the plan go" over the last 24 h, 48 h, 7 or 30 days:

- **Plan limits**: every meter - Claude's 5-hour and weekly bars, and each agy
  model group's (Gemini, Gemini 4 Argon, Claude and GPT) - with how many points
  it rose in the range and a line of it over time. `/usage` only gives the
  current %, so `usage.py` appends every good reading to
  `STATUS_QUOTA_HISTORY` (default
  `~/.local/state/homelab-status/quota-history.jsonl`) and keeps eight days. A
  drop is a reset; only rises add up.
- **Through aicli**: requests per hour (24 h, 48 h) or per day, stacked by
  client, then "By client" and "By model" tables, from aicli's usage log
  (`cockpit/aicli_usage.py`, reading `~/.local/state/aicli/usage.jsonl`). `aicli run`
  hands over to the CLI and never sees token counts, so requests are the one
  measure every line has; tokens show where the HTTP service reported them.
  **API $** weighs Claude tokens by API list price (`aicli_usage.PRICES`), a
  stand-in for how the plan meters weigh them, not a bill. "Client" is who made
  the request - the `X-Aicli-Client` header, the request's `user` field, or
  `AICLI_REMOTE_CLIENT` for a keyed remote caller - and is `"unknown"` for a
  line from before aicli recorded it. pjm counts its own runs per hour from
  their transcripts on its own Usage page, which this page links to.

The **AI Routing** tab keeps one chip per meter above the routing table, so a
routing change is made with the meters in view.
resets, formatted for how far out it is: a countdown for the 5-hour window
("in 3h 12m", since a date would not be legible for something that short) and
a weekday + time for the weekly one ("Mon 6:00 PM", since a countdown in
minutes stops being legible for something that long). Hovering a bar spells
the same thing out in the tooltip.

Neither CLI exposes this as a flag - `/usage` is a slash command meant for an
interactive session - so `usage.py` gets it by running `claude -p "/usage"` /
`agy -p "/usage"` in print mode and parsing the text. `agy` prints one
tab-separated line per model group and period instead - Gemini (what
Antigravity actually drives you with) and an ancillary "Claude and GPT
models" allowance for picking a different model, on separate billing cycles.
Gemini's own reading leads for each period; the other group only fills in
when Gemini has none, so a real Gemini "disabled" limit still shows
something instead of the headline number being dominated by a side quota
that resets on its own unrelated schedule. A period every group reports
"disabled" for has no bar at all rather than a meaningless 0%.

Each CLI startup takes a couple of seconds, far too slow for the page's own
15-second poll, so the result is cached for `STATUS_USAGE_REFRESH` (5 minutes
by default) and refreshed in the background: a request that lands on a stale
cache gets the old numbers immediately while a fetch runs behind it, so a
health bar never itself makes the page pause. `STATUS_USAGE=0` turns the
feature off outright (bars simply disappear) for a box that runs neither CLI.

### GitHub limits

The **GitHub Limits** tab (`/github-limits`, `GET /api/github-limits`) answers
"what is using up my GitHub allowance": Actions minutes this month with a
month-end pace, which private repo and workflow used them, who holds artifact
and cache storage, and the API rate counters.

GitHub's billing API needs a permission `services/github/.env`'s `GH_TOKEN` does
not have, so the cockpit counts for itself from job run times. That makes the
minutes an estimate, and the page says so. Both the minutes and the storage are
account-wide pools shared by every private repo the account owns; public repos
(free) and organization-owned repos are left out, and the page states this. The limits shown assume the Free plan.

A sweep costs one API call per listing and one per new run, about 100 calls. It
runs in the background, at most once an hour and only while the page is being
looked at, and it is skipped when fewer than 500 calls are left. Finished runs
are kept in `~/.local/state/homelab-status/github-limits.json`, so they are never
fetched twice.

### Communities

The **Communities** tab (`/communities`, `GET /api/communities`) is the
cockpit's view onto salsa-social's communities (today SBK and the hidden
"Karaoke nights" test), without opening the `~/my_repos/salsa-social` clone
by hand. It lists each community's id, slug, origin, hosts, name, status,
the six feature flags, ingestion plugin, launch-checklist progress and D1
member/event counts — the read-only fields (id, slug, origin, hosts) have no
edit control. Every value except the D1 counts is read by parsing
`src/server/communities/<slug>.ts`, `index.ts` and
`docs/launch-checklists/<slug>.md` in that clone (`cockpit/communities.py`)
with a small regex parser — nothing here imports or runs TypeScript. A
community whose slug has no build-and-deploy step in salsa-social's
`.github/workflows/ci.yml` is marked "not deployed", with the hand steps
still needed.

**Editing** a community's name, status, feature flags or ingestion plugin
(`cockpit/salsa_social_edit.py`, `POST /api/communities/edit`) shows the old
→ new value for every changed field and asks for confirmation before it
fires. On confirm, the cockpit takes a lock, refuses if the clone is not on
`main`/dirty/behind, rewrites only the changed lines of the community's
`.ts` file, runs salsa-social's own checks (`npx astro check`, `npm test`,
`npm run check-launch-checklist`), and — only if every check passes —
commits just that file with a message naming each `field: old → new` and
pushes to `origin main`. Any failure (a bad value, a failing check, a
refused push, or someone else's newer push) restores the file exactly as it
was and reports why; nothing is ever pushed on a refusal. Switching a
community to `live` while its live-checklist items are unticked fails
`check-launch-checklist` and is refused the same way, before anything is
pushed.

**Creating** a community (`POST /api/communities/create`) asks for slug,
name, origin and hosts — fixed once created, so there is no edit path for
them. It validates the slug (lowercase letters/digits/`-`, starting with a
letter, unused, with no existing config or checklist file), the origin
(`https://`), and that no host is already claimed by another community,
before writing anything. On success it writes the new
`src/server/communities/<slug>.ts` (next unused id, `status: 'hidden'`,
every feature off, `ingestion: 'manual'`, and the same neutral profile/role-
ring/avatar-kit defaults `karaoke.ts` uses), adds its import and
`COMMUNITIES` entry to `index.ts`, copies
`docs/launch-checklist-template.md` to its own checklist with only the three
"Hidden community" items ticked, runs the same checks as an edit, and
commits + pushes all three files — or undoes everything and reports the
failure. The new community then shows on the page as hidden and "not
deployed", with the Cloudflare Pages project, D1 row, `wrangler.<slug>.toml`
and `ci.yml` steps listed as the hand steps still left. The cockpit never
deletes a community; hiding one again is done with the status field.

Every save attempt, good or refused, gets one line in
`cockpit/salsa_social_edit.log` (time, community, fields, old → new,
result) — on top of the normal salsa-social commit history, which is the
audit log for what actually shipped.

D1 member/event counts and last-ingest time come from the Cloudflare D1 HTTP
API (`cockpit/d1_client.py`), read-only and scoped to each community's id,
cached briefly so a page load doesn't call Cloudflare every time. They need
two keys in the cockpit's git-crypt `.env`:

| Variable | Purpose |
|---|---|
| `CF_ACCOUNT_ID` | The Cloudflare account id that owns the `salsa-social` D1 database |
| `CF_D1_READ_TOKEN` | A Cloudflare API token scoped to **D1 read only**, restricted to the home IP, the same way as the other homelab tokens |

Create the token through the Cloudflare API with the token-creation token
`CLOUDFLARE_CREATE_ADDITIONAL_TOKENS_2026_FROM_HOME_IP_ONLY` in
`~/my_repos/homelab/services/cloudflare/.env` (`POST /user/tokens`, calls in
`templates/claude/cloudflare.md` in the pjm repo), never by driving the
dashboard in a browser: permission **Account / D1 / Read**, with a
`condition.request.ip.in` restriction to the home IP. Without
either key, or when the D1 call fails or times out, the counts show "—"
with a short reason and the rest of the page still works.

## Slack Health Alerts

A second systemd unit, `homelab-status-notify.timer`, drives a probe sweep
every 5 minutes, independent of the cockpit daemon — it calls `status_server.py
--notify`, which reuses `load_checks()` and `run_check()` directly, so the
alerts keep working even when `homelab-status` itself is down (that shows up
as the `[homelab cockpit]` entry going bad, like any other unit).

- **What it checks.** Every `services.conf` entry except `type = shell`
  launchers (never probed) and anything carrying `notify = 0` in its section —
  silence a noisy or expected-flaky entry with that key. `hermes-ai` and
  `openhands-ai` are set that way today. The `[health-notify]` card is left
  out too: it watches the notifier's own log, so it goes amber exactly when a
  message cannot reach Slack. A unit that is down while `disabled` or
  `masked` was stopped on purpose (the cockpit's enable toggle, `make stop`)
  and does not alert either, as in `make verify`.
- **When it alerts.** An entry has to be bad (`down` or `warn`) in two sweeps
  in a row — about 10 minutes — before one "down" message goes out. Nothing
  more is sent while it stays bad, even moving between red and amber. The next
  `up` sweep sends one "back" message. `unknown` never starts, continues or
  ends a streak. State between sweeps lives in `services/status/notify-state.json`
  (git-ignored).
- **Where it goes.** `tools/slackbot-notify.sh --channel "$STATUS_NOTIFY_CHANNEL"`
  (`.env`, default `#homelab-alerts`). The channel name is looked up in
  `tools/slack_webhooks.csv` for its webhook — add a row there for a new
  channel; with no row, nothing is sent (never to `#general`) and the pending
  alert stays queued for the next sweep.
- **Visible on the cockpit.** Each sweep appends one line to
  `services/status/notify.log`, and the `[health-notify]` card (Maintenance
  group) watches it: amber if the timer stops firing or a sweep fails (bad
  webhook, broken `services.conf`, send error), green otherwise.
- **Installed by** `make start` (removed by `make stop`), same user/system
  scope fallback as the cockpit daemon itself.

## Ideas

The cockpit used to host an ideas board at `/idea`. It was retired on
2026-10-09: ideas and project tickets now live in pjm (`services/AI/pjmAI`,
port 8400), which imported the Obsidian ideas vault.

## Customization (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `STATUS_HOST` | `0.0.0.0` | Bind address — keep `0.0.0.0` for LAN and `cloudflared` access |
| `STATUS_PORT` | `8300` | Listen port |
| `STATUS_TITLE` | `Homelab Cockpit` | Page title |
| `STATUS_LINK_HOST` | `192.168.1.10` | Host used to build card links |
| `STATUS_REFRESH` | `15` | Seconds between browser refreshes |
| `STATUS_CACHE_TTL` | `10` | Server-side probe cache, so many viewers don't multiply probe load |
| `STATUS_TIMEOUT` | `4` | Per-probe timeout |
| `STATUS_USER` / `STATUS_PASSWORD` | empty | Credentials for the login form and basic auth; **set both before exposing publicly** |
| `STATUS_CF_ACCESS_ENABLED` | `1` | Enable Cloudflare Access Zero Trust header & JWT validation |
| `STATUS_CF_ACCESS_AUD` | empty | Cloudflare Access Application Audience (AUD) Tag to validate |
| `STATUS_CF_ACCESS_TEAM_DOMAIN` | empty | Cloudflare Access Team Domain (e.g. `myteam.cloudflareaccess.com`) |
| `STATUS_CF_ACCESS_ALLOWED_EMAILS` | empty | Comma-separated list of allowed user emails |
| `STATUS_CF_ACCESS_TRUSTED_PROXIES` | empty | Comma-separated addresses (the cloudflared origin, `192.168.1.11`) the Access headers are believed from; from anyone else they are ignored |
| `STATUS_REQUIRE_CF_ACCESS` | `0` | Set to `1` to reject requests missing valid Cloudflare Access credentials |
| `STATUS_SESSION_DAYS` | `30` | How long "keep me signed in" lasts |
| `STATUS_LOG_LINES` | `200` | Default log window |
| `STATUS_LOG_LINES_MAX` | `2000` | Upper bound a client may request |
| `STATUS_ACCESS_LOG` | empty | Set to `1` to log every request to journald |
| `STATUS_TERMINAL` | `1` | Set to `0` to disable browser shells entirely |
| `STATUS_TERMINAL_IDLE` | `900` | Seconds of silence before a shell is closed |
| `STATUS_TERMINAL_SHELL` | account shell | Shell used for non-container services |
| `STATUS_RC_MANAGE` | `1` | Set to `0` to make `/claude-rc` read-only |
| `STATUS_RC_DIR` | `services/AI/claudeRcAI` | Where the Remote Control instances live |
| `STATUS_RC_TIMEOUT` | `180` | Seconds a `make start`/`stop` may take |
| `STATUS_USAGE` | `1` | Set to `0` to hide the Claude/Antigravity plan-usage bars |
| `STATUS_USAGE_TIMEOUT` | `30` | Seconds the `-p "/usage"` call may take, per CLI |
| `STATUS_USAGE_REFRESH` | `300` | Seconds a usage snapshot is trusted before refreshing in the background |
| `STATUS_QUOTA_HISTORY` | `~/.local/state/homelab-status/quota-history.jsonl` | Where every plan reading is kept (eight days) for the AI Usage page |
| `STATUS_GITHUB_LIMITS_STATE` | `~/.local/state/homelab-status/github-limits.json` | Where the GitHub Limits page keeps finished runs and its last sweep |
| `STATUS_GITHUB_LIMITS_REFRESH` | `3600` | Seconds a GitHub Limits sweep is trusted before the next one |
| `STATUS_GITHUB_MINUTES_LIMIT` | `2000` | Included Actions minutes a month (Free plan) |
| `STATUS_GITHUB_BILLING_DAY` | `1` | Day of the month (1-28) GitHub's billing cycle starts and the minutes reset; see github.com/settings/billing |
| `STATUS_GITHUB_ARTIFACT_LIMIT_MB` | `500` | Included artifact storage in MB (Free plan) |

## Cloudflare Tunnel & Cloudflare Access (Zero Trust)

Because the cockpit exposes interactive PTY terminal access and full system logs, **it MUST be protected as a private application behind Cloudflare Zero Trust Access** on public hostnames.

### Setting Up Cloudflare Access (Zero Trust Private Application)

1. Open **[Cloudflare Zero Trust Dashboard](https://one.dash.cloudflare.com/)**.
2. Navigate to **Access** -> **Applications** -> **Add an Application** -> **Self-hosted**.
3. Configure Application Settings:
   - **Application Name**: `Homelab Cockpit`
   - **Domain**: `homelab.zakariafadli.com` (or your configured subdomain)
   - **Session Duration**: Select desired duration (e.g. 24 hours).
4. Create Access Policies:
   - Action: **Allow**
   - Policy Name: `Homelab Admin Access`
   - Rule: Include **Emails** or **Emails Ending In** (e.g., your email address or Google/GitHub Identity Provider).
5. Configure `.env` integration (optional but recommended):
   - Copy the **Application Audience (AUD) Tag** from the Application overview tab in Cloudflare.
   - Set in `services/status/.env`:
     ```ini
     STATUS_CF_ACCESS_ENABLED=1
     STATUS_CF_ACCESS_AUD=<your-application-aud-tag>
     STATUS_CF_ACCESS_TEAM_DOMAIN=<your-team-domain>.cloudflareaccess.com
     STATUS_CF_ACCESS_ALLOWED_EMAILS=your.email@domain.com
     STATUS_REQUIRE_CF_ACCESS=1
     ```

### Cloudflare Tunnel Ingress

The cockpit binds `0.0.0.0` and handles Cloudflare Access headers seamlessly:

```yaml
# /etc/cloudflared/config.yml on the tunnel host
ingress:
  - hostname: homelab.zakariafadli.com
    service: http://192.168.1.10:8300
  # ... existing rules ...
  - service: http_status:404
```

```bash
sudo systemctl restart cloudflared
cloudflared tunnel route dns <tunnel-name> homelab.zakariafadli.com
```

### Published routes

These are the `remote =` values in `services.conf`; keep the two in sync when a
route changes. The two MCP routes need an OAuth sign-in from the client; how to
connect them is in
[services/cloudflare/REMOTE_MCP.md](../cloudflare/REMOTE_MCP.md).

| Hostname | Origin | Entry |
|---|---|---|
| `homelab.zakariafadli.com` | `http://192.168.1.10:8300` | `homelab cockpit` |
| `pjm.zakariafadli.com` | `http://192.168.1.10:8400` | `pjm` |
| `playwright.zakariafadli.com` | `http://192.168.1.10:9012` | `playwright-mcp` (group `AI`) - behind Access, MCP OAuth |
| `arr-mcp.zakariafadli.com` | `http://192.168.1.10:10938` | `arr-mcp-backend` (group `Media`) - behind Access, MCP OAuth |
| `ai.zakariafadli.com` | `http://192.168.1.10:3030` | `openhands-ai` |
| `hermes.zakariafadli.com` | `http://192.168.1.10:8100` | `hermes-ai` |
| `chloejobs.zakariafadli.com` | `http://192.168.1.10:8200` | `ai-job-search` |
| `media.zakariafadli.com` | `http://192.168.1.10:8096` | `jellyfin` |
| `sonarr.zakariafadli.com` | `http://192.168.1.10:8989` | `sonarr` |
| `radarr.zakariafadli.com` | `http://192.168.1.10:7878` | `radarr` |
| `chaptarr.zakariafadli.com` | `http://192.168.1.10:8789` | `chaptarr` |
| `prowlarr.zakariafadli.com` | `http://192.168.1.10:9696` | `prowlarr` |
| `keep.zakariafadli.com` | `http://192.168.1.10:3000` | `karakeep` |
| `hass.zakariafadli.com` | `http://192.168.1.11:8123` | `home-assistant` |
| `ssh.zakariafadli.com` | `ssh://192.168.1.10:22` | `ssh` |
| `sshpi.zakariafadli.com` | `ssh://192.168.1.11:22` | `raspberry-pi` |

The two `ssh://` routes are not browser links, so they are recorded in the
`note` of their entry rather than as a `remote`. Transmission has no route and
is LAN-only.

> [!IMPORTANT]
> This page exposes service states **and logs**. Before publishing it, either
> put a Cloudflare Access policy in front of the hostname, or set
> `STATUS_USER` / `STATUS_PASSWORD` in `.env` and `make restart`.
> `/healthz` stays open either way so uptime checks keep working.
