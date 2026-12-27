"""Exercise the release gate with synthetic entitlements, without a signing identity."""
from pathlib import Path
import plistlib
import runpy
import subprocess
import unittest
from unittest.mock import patch


gate = runpy.run_path(str(Path(__file__).resolve().parents[1] / "check-ios.py"))
group = "group.org.example.set"
identifier = "org.example.set"


class DistributionChecks(unittest.TestCase):
    def setUp(self):
        self.signed = {
            "com.apple.developer.team-identifier": "TEAM",
            "application-identifier": "PREFIX." + identifier,
            "com.apple.security.application-groups": [group],
            "aps-environment": "production",
        }

    def inspect(self, push=True):
        path = Path("SET.app" if push else "Share.appex")
        with patch.object(subprocess, "run") as command:
            command.return_value.stdout = plistlib.dumps(self.signed)
            team = gate["signing_team"](path, identifier, group, push=push)
            command.assert_any_call(("codesign", "--verify", "--strict", "-R=" + gate["DISTRIBUTION"], path),
                                    check=True, stdout=None)
            return team

    def test_only_the_app_needs_push(self):
        self.assertEqual(self.inspect(), "TEAM")
        del self.signed["aps-environment"]
        self.assertEqual(self.inspect(push=False), "TEAM")
        with self.assertRaisesRegex(SystemExit, "production APNs"):
            self.inspect()

    def test_reject_invalid_entitlements(self):
        for key, value in [
            ("aps-environment", "development"),
            ("get-task-allow", True),
            ("com.apple.developer.team-identifier", ""),
            ("application-identifier", "PREFIX.org.example.other"),
            ("com.apple.security.application-groups", ["group.org.example.other"]),
        ]:
            with self.subTest(key=key), patch.dict(self.signed, {key: value}), self.assertRaises(SystemExit):
                self.inspect()

    def test_signature_failure_stops_before_reading_entitlements(self):
        with patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, "codesign")) as command:
            with self.assertRaisesRegex(SystemExit, "distribution signature"):
                gate["signing_team"](Path("SET.app"), identifier, group, push=True)
            command.assert_called_once()
