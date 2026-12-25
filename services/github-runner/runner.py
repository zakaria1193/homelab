#!/usr/bin/env python3
"""GitHub Actions self-hosted runners for every private repo with workflows.

  sync    register wanted repos, unregister the rest   (run by you)
  remove  unregister every runner                      (run by you)
  list    show what sync would register                (run by you)
  run     supervise the registered runners             (run by systemd)

Runners live in $RUNNER_HOME/<repo> and belong to $RUNNER_USER. The admin
token stays with the caller; a runner only ever sees its own registration.
"""
import getpass
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = "https://api.github.com"


def read_env(path):
    values = {}
    if Path(path).exists():
        for line in Path(path).read_text(errors="replace").splitlines():
            key, sep, value = line.strip().partition("=")
            if sep and not key.startswith("#"):
                values[key.strip()] = value.strip().strip("\"'")
    return values


def api(token, path, method="GET"):
    req = urllib.request.Request(API + path, method=method, headers={
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
    })
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)


def has_workflows(call, repo):
    # Not the folder's existence: GitHub offers no runner download to a repo
    # that has a .github/workflows folder but no registered workflow.
    try:
        return call(f"/repos/{repo}/actions/workflows?per_page=1")["total_count"] > 0
    except urllib.error.HTTPError as err:
        if err.code == 404:
            return False
        raise


def select_repos(call, wanted):
    """Full names of the repos to serve. Public repos are always refused:
    a pull request from a stranger could run code on this machine."""
    names = [n.strip() for n in wanted.split(",") if n.strip()]
    if names and names != ["auto"]:
        for name in names:
            if not call(f"/repos/{name}")["private"]:
                sys.exit(f"[ERROR] {name} is public - refusing to attach a runner.")
        return names
    found, page = [], 1
    while True:
        batch = call("/user/repos?visibility=private&affiliation=owner"
                     f"&per_page=100&page={page}")
        found += [r["full_name"] for r in batch
                  if r["private"] and not r["archived"]
                  and has_workflows(call, r["full_name"])]
        if len(batch) < 100:
            return found
        page += 1


def slug(repo):
    return repo.replace("/", "__")


class Host:
    def __init__(self):
        conf = read_env(HERE / ".env")
        admin = read_env(HERE.parent / "github" / ".env")
        self.token = admin.get("GH_TOKEN_ADMIN", "")
        if not self.token.startswith(("ghp_", "github_pat_")):
            sys.exit("[ERROR] GH_TOKEN_ADMIN is missing from services/github/.env "
                     "(is git-crypt unlocked?)")
        self.wanted = conf.get("RUNNER_REPOS", "auto")
        self.labels = conf.get("RUNNER_LABELS", "homelab")
        self.home = Path(os.environ["RUNNER_HOME"])
        self.user = os.environ["RUNNER_USER"]

    def call(self, path, method="GET"):
        return api(self.token, path, method)

    def as_runner(self, *cmd, cwd=None):
        if self.user != getpass.getuser():
            cmd = ("sudo", "-n", "-u", self.user, "-H") + cmd
        subprocess.run([str(c) for c in cmd], cwd=cwd, check=True)

    def registered(self):
        return sorted(p.parent for p in self.home.glob("*/.runner"))

    def download(self, repo, target):
        package = next(p for p in self.call(f"/repos/{repo}/actions/runners/downloads")
                       if p["os"] == "linux" and p["architecture"] == "x64")
        with tempfile.NamedTemporaryFile(suffix=".tar.gz") as tmp:
            with urllib.request.urlopen(package["download_url"], timeout=300) as res:
                shutil.copyfileobj(res, tmp)
            tmp.flush()
            digest = hashlib.sha256(Path(tmp.name).read_bytes()).hexdigest()
            if digest != package["sha256_checksum"]:
                sys.exit("[ERROR] runner download does not match GitHub's checksum.")
            os.chmod(tmp.name, 0o644)
            self.as_runner("mkdir", "-p", target)
            self.as_runner("tar", "-xzf", tmp.name, "-C", target)

    def register(self, repo):
        target = self.home / slug(repo)
        self.download(repo, target)
        token = self.call(f"/repos/{repo}/actions/runners/registration-token", "POST")["token"]
        self.as_runner("./config.sh", "--unattended", "--replace",
                       "--url", f"https://github.com/{repo}", "--token", token,
                       "--name", socket.gethostname(), "--labels", self.labels,
                       cwd=target)
        print(f"[OK] registered {repo}")

    def unregister(self, target):
        repo = target.name.replace("__", "/", 1)
        try:
            token = self.call(f"/repos/{repo}/actions/runners/remove-token", "POST")["token"]
            self.as_runner("./config.sh", "remove", "--token", token, cwd=target)
        except urllib.error.HTTPError as err:
            if err.code != 404:  # 404: the repo is gone, so is its runner
                raise
        self.as_runner("rm", "-rf", target)
        print(f"[OK] removed {repo}")

    def sync(self):
        repos = select_repos(self.call, self.wanted)
        keep = {slug(r) for r in repos}
        for target in self.registered():
            if target.name not in keep:
                self.unregister(target)
        have = {t.name for t in self.registered()}
        for repo in repos:
            if slug(repo) not in have:
                self.register(repo)
        print(f"[OK] {len(repos)} repo(s) served")


def run(home):
    """Keep one run.sh alive per registered runner; restart only the one that exits."""
    procs = {}
    while True:
        for marker in Path(home).glob("*/.runner"):
            target = marker.parent
            proc = procs.get(target)
            if proc is None or proc.poll() is not None:
                print(f"starting {target.name}", flush=True)
                procs[target] = subprocess.Popen(["./run.sh"], cwd=target)
        time.sleep(30)


def main(argv):
    command = argv[1] if len(argv) > 1 else ""
    if command == "run":
        run(os.environ["RUNNER_HOME"])
    elif command == "sync":
        Host().sync()
    elif command == "remove":
        host = Host()
        for target in host.registered():
            host.unregister(target)
    elif command == "list":
        host = Host()
        print("\n".join(select_repos(host.call, host.wanted)))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
