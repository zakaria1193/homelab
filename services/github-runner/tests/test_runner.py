import io
import sys
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import runner  # noqa: E402


def fake_api(repos, with_workflows):
    def call(path, method="GET"):
        if path.startswith("/user/repos"):
            return repos
        name = "/".join(path.split("/")[2:4])
        if "/actions/workflows" in path:
            if name in with_workflows:
                return {"total_count": 1}
            if name == "a/empty":
                return {"total_count": 0}
            raise urllib.error.HTTPError(path, 404, "nf", {}, io.BytesIO())
        return next(r for r in repos if r["full_name"] == name)
    return call


def repo(name, private=True, archived=False):
    return {"full_name": name, "private": private, "archived": archived}


class SelectRepos(unittest.TestCase):
    def test_auto_keeps_only_live_private_repos_with_workflows(self):
        call = fake_api(
            [repo("a/ci"), repo("a/none"), repo("a/empty"), repo("a/old", archived=True),
             repo("a/pub", private=False)],
            {"a/ci", "a/old", "a/pub"})
        self.assertEqual(runner.select_repos(call, "auto"), ["a/ci"])

    def test_explicit_public_repo_is_refused(self):
        call = fake_api([repo("a/pub", private=False)], set())
        with self.assertRaises(SystemExit):
            runner.select_repos(call, "a/pub")


if __name__ == "__main__":
    unittest.main()
