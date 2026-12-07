import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"

class ContractExamples(unittest.TestCase):
    def test_collection(self):
        collection = json.loads((DOCS / "SmartCart.postman_collection.json").read_text())
        categories = set()
        for item in collection["item"]:
            request = item["request"]
            self.assertTrue(request["url"].startswith("{{baseUrl}}/api/v1/"))
            self.assertTrue(item["event"][0]["script"]["exec"])
            if "body" not in request:
                continue
            body = json.loads(request["body"]["raw"])
            product = body["product"]
            self.assertTrue(product.get("brand") and product.get("model"))
            if product.get("category"):
                categories.add(product["category"])
        self.assertEqual(categories, {"television", "refrigerator", "dishwasher", "washing_machine", "air_conditioner"})

    def test_docs(self):
        text = (DOCS / "api.md").read_text()
        for key in ('"product"', '"exactMatches"', '"similarProducts"', '"nextOffset"', '"changes"'):
            self.assertIn(key, text)

@unittest.skipUnless(shutil.which("jq"), "jq is required for delivery guard tests (installed on CI)")
class DeliveryGuards(unittest.TestCase):
    """Exercise the actual release preflight with isolated GitHub/GCP command doubles."""
    SHA = "a" * 40
    REGISTRY = "us-central1-docker.pkg.dev/smartcart-test/smartcart"
    SCRIPT = DOCS.parent / "cloud/scripts/release.sh"

    def run_guard(self, command="verify", *, change=None, **overrides):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = {"commit": self.SHA, "runId": "123", "attempt": "1",
                        "schema": "b" * 64,
                        "images": {key: f"{self.REGISTRY}/{key}@sha256:" + "c" * 64
                                   for key in ("api", "collector", "loader")}}
            if change:
                change(manifest)
            (root / "manifest.json").write_text(json.dumps(manifest))
            tools = {
                "git": 'exit "${MOCK_GIT_EXIT:-0}"',
                "gh": '''if [[ "$1" == api ]]; then
  [[ "${MOCK_NO_CI:-false}" != true ]] || exit 0
  echo '{"id":123,"run_attempt":1}'
else
  mkdir -p .local; cp manifest.json .local/release.json
fi''',
                "gcloud": '''case "$1 $2 $3" in
  "scheduler jobs describe") echo "${MOCK_SCHEDULER:-PAUSED}";;
  "workflows executions list") echo "${MOCK_WORKFLOWS:-[]}";;
  "run jobs executions") echo "${MOCK_JOBS:-[]}";;
  *) echo 'Unexpected cloud command' >&2; exit 99;;
esac''',
            }
            for name, body in tools.items():
                path = root / name
                path.write_text("#!/usr/bin/env bash\nset -euo pipefail\n" + body + "\n")
                path.chmod(0o755)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}",
                       PROJECT="smartcart-test", REGION="us-central1", SCOPE="all",
                       EXECUTE_INGESTION="false", RELEASE_SHA="", GITHUB_SHA=self.SHA,
                       GITHUB_REF="refs/heads/main", GITHUB_REPOSITORY="test/repo",
                       GITHUB_STEP_SUMMARY=str(root / "summary"))
            env.update(overrides)
            return subprocess.run(["bash", str(self.SCRIPT), command], cwd=root, env=env,
                                  text=True, capture_output=True, timeout=10)

    def test_verified_release(self):
        self.assertEqual(self.run_guard().returncode, 0)

    def test_verified_frontend_release(self):
        self.assertEqual(
            self.run_guard(SCOPE="frontend").returncode, 0
        )

    def test_frontend_requires_validated_ci(self):
        self.assertNotEqual(
            self.run_guard(SCOPE="frontend", MOCK_NO_CI="true").returncode, 0
        )

    def test_reject_unvalidated_commit_and_manifest(self):
        for kwargs in ({"MOCK_NO_CI": "true"}, {"MOCK_GIT_EXIT": "1"},
                       {"GITHUB_REF": "refs/heads/feature"},
                       {"change": lambda m: m.update(commit="d" * 40)},
                       {"change": lambda m: m["images"].update(api="untrusted:latest")},
                       {"SCOPE": "api", "EXECUTE_INGESTION": "true"},
                       {"SCOPE": "frontend", "EXECUTE_INGESTION": "true"}):
            with self.subTest(kwargs=kwargs):
                self.assertNotEqual(self.run_guard(**kwargs).returncode, 0)

    def test_idle_guard(self):
        self.assertEqual(self.run_guard("idle").returncode, 0)
        for kwargs in ({"MOCK_SCHEDULER": "ENABLED"}, {"MOCK_WORKFLOWS": '[{"state":"ACTIVE"}]'},
                       {"MOCK_JOBS": '[{"status":{}}]'}):
            with self.subTest(kwargs=kwargs):
                self.assertNotEqual(self.run_guard("idle", **kwargs).returncode, 0)

if __name__ == "__main__":
    unittest.main()
