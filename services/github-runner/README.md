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

Then, in each repo's workflows, change every job:

```yaml
runs-on: [self-hosted, homelab]
```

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
- Files stay in `/var/lib/github-runner/<repo>/_work` between jobs.
- If this machine is off, jobs wait in GitHub's queue (up to 24 hours).

## Targets

If `make start` fails on a missing library, run
`sudo /var/lib/github-runner/<repo>/bin/installdependencies.sh` once, then retry.

`make help` lists them. `make stop` also unregisters every runner.
