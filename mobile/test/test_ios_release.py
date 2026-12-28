"""Exercise the release gate with synthetic entitlements, without a signing identity."""
from io import BytesIO
import json
from pathlib import Path
import plistlib
import runpy
import subprocess
import unittest
from unittest.mock import patch

from ios_fixture import runner_plan, warm_bundle


gate = runpy.run_path(str(Path(__file__).resolve().parents[1] / "check-ios.py"))
group = "group.org.example.set"
identifier = "org.example.set"


class SimulatorChecks(unittest.TestCase):
    def test_standard_runtime_wins_regardless_of_listing_order(self):
        devices = [{"name": "iPhone 18 Pro"}, {"name": "iPad mini"}]
        standard = dict(identifier="com.apple.CoreSimulator.SimRuntime.iOS-27-2",
                        version="27.2", isAvailable=True, supportedDeviceTypes=devices)
        specific = dict(standard, identifier=standard["identifier"] + "-iPhone19-4", supportedDeviceTypes=devices[:1])
        previous = dict(standard, identifier="com.apple.CoreSimulator.SimRuntime.iOS-26-5", version="26.5")
        for listing in ([specific, standard, previous], [previous, standard, specific]):
            self.assertEqual(gate["ios_runtime"](listing), standard)
        with self.assertRaisesRegex(SystemExit, "standard iOS"):
            gate["ios_runtime"]([specific, dict(standard, isAvailable=False)])

    def test_preview_requires_local_sdk_59_bundle(self):
        url = "127.0.0.1:8111"
        bundle = "http://localhost:8111/entry.bundle?platform=ios"
        for runtime, target, contents, error in [
            ("58", bundle, b"JS", "SDK 59"),
            ("59", "https://example.test/entry.bundle", b"JS", "temporary Metro"),
            ("59", "http://127.0.0.1:8011/entry.bundle", b"JS", "temporary Metro"),
            ("59", bundle, b"", "empty"),
            ("59", bundle, b"JS", None),
        ]:
            manifest = {"runtimeVersion": f"exposdk:{runtime}.0.0", "launchAsset": {"url": target}}
            launch = "exp://" + url + "?__expo_disable_auto_launch=1"
            replies = [BytesIO(json.dumps(manifest).encode()), BytesIO(contents),
                       BytesIO(json.dumps({"url": launch}).encode())]
            with self.subTest(runtime=runtime, target=target), patch("urllib.request.urlopen", side_effect=replies) as get:
                if error:
                    with self.assertRaisesRegex(SystemExit, error):
                        warm_bundle(url)
                    if contents:
                        get.assert_called_once()
                else:
                    self.assertEqual(warm_bundle(url), launch)
                    self.assertEqual(get.call_args_list[1].args[0], target)

    def test_separate_runner_environment_for_each_device(self):
        target = {"TestBundlePath": "runner", "EnvironmentVariables": {"existing": "keep"}}
        for plan in ({"SETUITests": target, "__xctestrun_metadata__": {"FormatVersion": 1}},
                     {"TestConfigurations": [{"TestTargets": [target]}]}):
            template = plistlib.dumps(plan)
            for options in ({"FixtureOrigin": "one", "ExpoURL": "demo"}, {"FixtureOrigin": "two"}):
                updated = plistlib.loads(runner_plan(template, options))
                result = (updated["SETUITests"] if "SETUITests" in plan
                          else updated["TestConfigurations"][0]["TestTargets"][0])
                self.assertEqual(result, dict(target, EnvironmentVariables={"existing": "keep", **options}))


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
