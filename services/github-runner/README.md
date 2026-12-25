# GitHub Actions self-hosted runners

Runs private-repo CI on this machine, so it uses no GitHub-hosted minutes.

One systemd unit, `github-runners`, keeps one runner per private repo alive
(a personal account cannot share a runner between repos).

## Setup

Needs `GH_TOKEN_ADMIN` (classic PAT, `repo` scope) in `services/github/.env`,
with git-crypt unlocked.

```bash
make list      # the repos that will get a runner
make start     # create gh-runner, register, install the service
make status
```

## Fallback to GitHub

Only jobs that users or a hotfix depend on (a test a deploy waits for) fall
back. Other merge checks use `runs-on: [self-hosted, homelab]` and wait while
this machine is off.

A workflow that falls back starts with a small `pick` job on GitHub that asks
whether this repo's `homelab` runner is online, and runs the job there if so,
on `ubuntu-latest` if not. It reads a repo secret, `RUNNER_STATUS_TOKEN`: a
fine-grained token limited to those repos with **Administration: read-only**.
Without the secret, those jobs run on GitHub. Never use `GH_TOKEN_ADMIN` here.

```bash
gh secret set RUNNER_STATUS_TOKEN --repo <owner>/<repo>
```

Limits: `pick` costs about one GitHub minute per run, and if the account has no
minutes left it cannot start, so nothing runs. A server that dies after `pick`
chose it leaves the job queued; re-run the workflow.

After adding workflows to another repo, run `make upgrade`.

## What jobs can and cannot do

- Jobs run as `gh-runner`: no sudo, no `docker` group (that group is root), no
  access to your home directory. A job that needs a system package fails until
  you install it here. Jobs using `container:`, `services:` or Docker actions
  do not work.
- Jobs can still reach your LAN, including services that have no password.
- Public repos are refused at registration. If a served repo is made public,
  run `make upgrade` straight away to remove its runner.
- One runner per repo means jobs from different repos can run at the same time.
  All of them together are capped at 2 CPUs (`CPUQuota` in the unit template),
  so CI here is slower than it could be.
- `actions/setup-python` only finds the Python versions in
  `PYTHON_CACHE_VERSIONS` (Makefile). Add one there, then run `make upgrade`.
- Files stay in `/var/lib/github-runner/<repo>/_work` between jobs.
- If this machine is off, jobs wait in GitHub's queue (up to 24 hours).

## Targets

If `make start` fails on a missing library, run
`sudo /var/lib/github-runner/<repo>/bin/installdependencies.sh` once, then retry.

`make help` lists them. `make stop` also unregisters every runner.
