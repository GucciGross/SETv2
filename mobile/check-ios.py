"""Check a fresh iOS project, simulator launches, device build or signed archive."""
import argparse
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import time


ROOT = Path(__file__).resolve().parent
GROUP = "com.apple.security.application-groups"
EXTENSION = "expo-sharing-extension"
VERSION = "CFBundleShortVersionString"
BUILD = "CFBundleVersion"
IDENTIFIER = "CFBundleIdentifier"
PRIVACY = "PrivacyInfo.xcprivacy"
# Apple's iPhone Software Submission Signing extension. A valid local
# signature alone does not establish a distribution signing identity.
DISTRIBUTION = "anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.4] exists"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run(*args, capture=False):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE if capture else None).stdout


def plist(path):
    return plistlib.loads(path.read_bytes())


def check_privacy(directory, share=False):
    manifest = directory / PRIVACY
    require(manifest.is_file(), f"Missing privacy manifest in {directory.name}.")
    entries = plist(manifest).get("NSPrivacyAccessedAPITypes", [])
    reasons = {entry["NSPrivacyAccessedAPIType"]: set(entry["NSPrivacyAccessedAPITypeReasons"])
               for entry in entries}
    require("1C8F.1" in reasons.get("NSPrivacyAccessedAPICategoryUserDefaults", set()),
            f"Missing App Group defaults reason in {directory.name}.")
    if share:
        require({"C617.1", "3B52.1"} <= reasons.get("NSPrivacyAccessedAPICategoryFileTimestamp", set()),
                "Missing share extension reasons for file metadata.")


def check_pair(app, extension):
    group = app.get("ExpoShareIntoAppGroupId")
    require(group and group == extension.get("AppGroupId"), "The two App Group IDs must match.")
    require(extension[IDENTIFIER].startswith(app[IDENTIFIER] + "."), "Wrong extension bundle ID.")
    require(extension["CFBundleDisplayName"] == "SET", "The share sheet must identify SET.")
    require(all(app[k] == extension[k] for k in (VERSION, BUILD)), "Extension version or build mismatch.")
    require(app.get("NSCameraUsageDescription") and app.get("NSLocalNetworkUsageDescription")
            and "_set-connect._tcp" in app.get("NSBonjourServices", []), "Missing pairing permissions.")
    require(not any(k in app for k in ("NSMicrophoneUsageDescription", "NSFaceIDUsageDescription")),
            "Remove unused audio or biometric permissions.")
    require(not app.get("NSAppTransportSecurity", {}).get("NSAllowsArbitraryLoads"), "Unrestricted HTTP.")
    service = extension["NSExtension"]
    require(service["NSExtensionPointIdentifier"] == "com.apple.share-services", "Missing share service.")
    rule = service["NSExtensionAttributes"]["NSExtensionActivationRule"]
    require(rule.get("NSExtensionActivationSupportsText") is True and all(
        rule.get("NSExtensionActivationSupports" + kind + "WithMaxCount") == 1
        for kind in ("WebURL", "File", "Image", "Movie", "Attachments")), "Unexpected share types or counts.")
    return group


def check_project():
    ios = Path("ios")
    # Read the build graph with Expo's Xcode parser, including the actual
    # Release settings. An appex file reference alone does not embed it.
    script = """const { IOSConfig } = require('expo/config-plugins');
      const project = IOSConfig.XcodeUtils.getPbxproj(process.cwd());
      process.stdout.write(JSON.stringify(project.hash.project.objects));"""
    objects = json.loads(run("node", "-e", script, capture=True))
    targets = {t["name"]: t for t in objects["PBXNativeTarget"].values() if isinstance(t, dict)}
    app, ext = targets["SET"], targets[EXTENSION]
    embedded = [objects["PBXBuildFile"][ref["value"]]["fileRef"]
                for phase in app["buildPhases"]
                for ref in objects["PBXCopyFilesBuildPhase"].get(phase["value"], {}).get("files", [])]
    require(ext["productReference"] in embedded, "The app does not embed the share extension.")

    def target_info(target):
        configs = objects["XCConfigurationList"][target["buildConfigurationList"]]["buildConfigurations"]
        release = next(c for c in configs if c["comment"] == "Release")
        settings = objects["XCBuildConfiguration"][release["value"]]["buildSettings"]
        settings = {k: str(v).strip('"') for k, v in settings.items()}
        require(settings["TARGETED_DEVICE_FAMILY"] == "1,2", "Enable both iPhone and iPad.")
        if target is ext:
            require(settings.get("APPLICATION_EXTENSION_API_ONLY") == "YES", "Enforce extension-safe APIs.")
        resources = [objects["PBXBuildFile"][ref["value"]]["fileRef"]
                     for phase in target["buildPhases"]
                     for ref in objects["PBXResourcesBuildPhase"].get(phase["value"], {}).get("files", [])]
        paths = [objects["PBXFileReference"].get(ref, {}).get("path", "").strip('"') for ref in resources]
        manifest = Path(settings["INFOPLIST_FILE"]).with_name(PRIVACY)
        require(paths.count(manifest.as_posix()) == 1, f"Check the resources phase for {manifest}.")
        check_privacy(ios / manifest.parent, target is ext)
        info = plist(ios / settings["INFOPLIST_FILE"])
        for key in (VERSION, BUILD, IDENTIFIER):
            if info[key].startswith("$("):
                info[key] = settings[info[key][2:-1]]
        return info, plist(ios / settings["CODE_SIGN_ENTITLEMENTS"])

    main, entitlements = target_info(app)
    share, share_entitlements = target_info(ext)
    group = check_pair(main, share)
    require(all(group in obj.get(GROUP, []) for obj in [entitlements, share_entitlements]),
            "App Group missing from entitlements.")
    require(entitlements.get("aps-environment") == "development", "Missing development push entitlement.")
    controller = (ios / EXTENSION / "ShareIntoViewController.swift").read_text()
    require("ShareInbox" in controller and "UIApplication" not in controller, "Wrong share controller.")
    props = json.loads((ios / "Podfile.properties.json").read_text())
    require(props.get("expo.sqlite.useSQLCipher") == "true", "SQLCipher is disabled.")
    linked = json.loads(run("node", "node_modules/expo-modules-autolinking/bin/expo-modules-autolinking.js",
                            "resolve", "--platform", "apple", "--json", capture=True))
    modules = {m["packageName"]: m for m in linked["modules"]}
    for name in ("expo-sqlite", "expo-secure-store", "expo-sharing", "expo-notifications", "expo-camera"):
        require(name in modules, f"Missing native module {name}.")
    discovery = modules.get("set-discovery", {})
    require(any(m["class"] == "SetDiscovery::SetDiscoveryModule" for m in discovery.get("modules", [])),
            "Missing Bonjour discovery module.")
    print(f"PASS  iOS project {main[VERSION]} ({main[BUILD]}), iPhone, iPad and {len(modules)} native packages")


def prepare(folder, native):
    # Never prebuild over a developer's signed project or read its .env files.
    mobile = folder / "mobile"
    mobile.mkdir()
    for item in ROOT.iterdir():
        if item.name in ("app", "modules", "plugins"):
            shutil.copytree(item, mobile / item.name, ignore=shutil.ignore_patterns("node_modules", ".env*"))
        elif item.is_file() and item.suffix in (".json", ".js", ".ts", ".tsx", ".png"):
            shutil.copy2(item, mobile)
    os.chdir(mobile)
    os.environ.update(CI="1", EXPO_NO_TELEMETRY="1", EXPO_NO_DOTENV="1", EXPO_OFFLINE="1")
    if native:
        shutil.copytree(ROOT.parent / "web/src/lib", folder / "web/src/lib")
        run("npm", "ci", "--prefer-offline", "--no-audit", "--no-fund")
    else:
        require((ROOT / "node_modules/expo").exists(), "Run npm ci in mobile first.")
        (mobile / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
    run("node", "node_modules/expo/bin/cli", "prebuild", "--platform", "ios", "--no-install")
    check_project()
    if shutil.which("swiftc"):
        shared = Path("node_modules/expo-sharing/ios/shared")
        run("swiftc", "-parse-as-library", shared / "Constants.swift", shared / "ShareProtocol.swift",
            "plugins/ShareInbox.swift", ROOT / "test/ShareInboxTests.swift", "-o", folder / "inbox-test")
        run(folder / "inbox-test")
    else:
        print("SKIP  Swift inbox tests require swiftc.")


def signing_team(path, identifier, group, *, push):
    try:
        run("codesign", "--verify", "--strict", "-R=" + DISTRIBUTION, path)
        signed = plistlib.loads(run("codesign", "-d", "--entitlements", ":-", path, capture=True))
    except (subprocess.CalledProcessError, plistlib.InvalidFileException):
        raise SystemExit(f"Check the Apple distribution signature and entitlements on {path.name}.") from None
    team = signed.get("com.apple.developer.team-identifier")
    require(team and signed.get("application-identifier", "").endswith("." + identifier)
            and group in signed.get(GROUP, []) and not signed.get("get-task-allow"),
            f"Check the signed team, app ID, App Group and debugging entitlement on {path.name}.")
    if push:
        require(signed.get("aps-environment") == "production", "Check production APNs signing.")
    return team


def check_product(app, *, simulator=False, distribution=False):
    extensions = list((app / "PlugIns").glob("*.appex"))
    require(len(extensions) == 1, "Expected one embedded share extension.")
    ext = extensions[0]
    main, share = plist(app / "Info.plist"), plist(ext / "Info.plist")
    group = check_pair(main, share)
    check_privacy(app)
    check_privacy(ext, share=True)
    bundle = app / "main.jsbundle"
    require(bundle.is_file() and bundle.stat().st_size > 0, "Missing release bundle.")
    require(set(main["UIDeviceFamily"]) == {1, 2}, "Missing phone or tablet support.")
    platform = "iPhoneSimulator" if simulator else "iPhoneOS"
    for path, info in [(app, main), (ext, share)]:
        require(platform in info.get("CFBundleSupportedPlatforms", []), f"Expected {platform} in {path.name}.")
        executable = path / info["CFBundleExecutable"]
        require(executable.is_file(), "Missing native executable.")
        if not simulator:
            run("xcrun", "lipo", executable, "-verify_arch", "arm64")
    if distribution:
        app_team = signing_team(app, main[IDENTIFIER], group, push=True)
        share_team = signing_team(ext, share[IDENTIFIER], group, push=False)
        require(share_team == app_team, "The extension must use the same signing team.")
        print("PASS  Distribution signatures, team, App Group and APNs entitlement")
    print(f"PASS  {platform} app and extension {main[VERSION]} ({main[BUILD]})")
    return main[IDENTIFIER]


def check_archive(archive, *, distribution):
    apps = list((archive / "Products/Applications").glob("*.app"))
    require(len(apps) == 1, "Select an archive containing a single iOS app.")
    check_product(apps[0], distribution=distribution)
    if not distribution:
        print("PASS  Unsigned arm64 archive. Distribution signing still needs --archive or --signed-app.")


def build(folder, destination, *args, scheme="SET"):
    run("pod", "install", "--project-directory=ios")
    run("xcodebuild", "-quiet", "-workspace", "ios/SET.xcworkspace", "-scheme", scheme,
        "-configuration", "Release", "-destination", "generic/platform=" + destination,
        "-derivedDataPath", folder / "DerivedData", *args)


def launch_release(udid, bundle, identifier, family, output):
    sim = ("xcrun", "simctl")
    run(*sim, "install", udid, bundle)
    if family == "iPhone":
        run(*sim, "install", udid, bundle.with_name("ShareSource.app"))
    for appearance, size in [("light", "large"), ("dark", "accessibility-medium")]:
        run(*sim, "ui", udid, "appearance", appearance)
        run(*sim, "ui", udid, "content_size", size)
        mode = run(*sim, "ui", udid, "appearance", capture=True).decode().lower()
        require(appearance in mode, f"Simulator did not switch to {appearance}.")
        launch = run(*sim, "launch", udid, identifier, capture=True).decode()
        pid = int(launch.rsplit(":", 1)[-1])
        time.sleep(5)
        os.kill(pid, 0)  # A successful launch request alone misses a startup crash.
        run(*sim, "io", udid, "screenshot", output / f"{family}-{appearance}.png")
        run(*sim, "terminate", udid, identifier)
    run(*sim, "ui", udid, "appearance", "light")
    run(*sim, "ui", udid, "content_size", "large")


def ios_runtime(runtimes):
    # Xcode can list a device-specific, multi-display runtime first with
    # the same OS version. Use the standard runtime shared by both families.
    choices = []
    for runtime in runtimes:
        if not runtime["isAvailable"] or ".iOS-" not in runtime["identifier"]:
            continue
        devices = runtime["supportedDeviceTypes"]
        if all(any(d["name"].startswith(family) for d in devices) for family in ("iPhone", "iPad")):
            choices.append(runtime)
    require(choices, "Install a standard iOS Simulator runtime for iPhone and iPad in Xcode.")
    return max(choices, key=lambda r: tuple(map(int, r["version"].split("."))))


def simulators(folder, output, client=None):
    sys.path.insert(0, str(ROOT / "test"))
    from ios_fixture import preview, runner_plan, serve_test

    output.mkdir(parents=True, exist_ok=False)
    for source in ("ReleaseUITests.swift", "ShareSource.swift"):
        shutil.copy2(ROOT / "test" / source, "ios")
    with Path("ios/Podfile").open("a") as podfile:
        podfile.write("\nexpo_only = " + ("true" if client else "false") + "\n")
        podfile.write((ROOT / "test/ios-ui.rb").read_text())
    # Build the simulator slice we can launch here. The separate iPhoneOS
    # archive always checks arm64, including on an Intel host.
    arch = "ARCHS=" + platform.machine()
    build(folder, "iOS Simulator", arch, "build-for-testing", scheme="SETUITests")
    products = folder / "DerivedData/Build/Products"
    bundle = products / "Release-iphonesimulator/SET.app"
    if not client:
        identifier = check_product(bundle, simulator=True)
    plans = list(products.glob("*.xctestrun"))
    require(len(plans) == 1, "Expected a single SETUITests run configuration.")
    plan = plans[0]
    template = plan.read_bytes()
    sim = ("xcrun", "simctl")
    runtimes = json.loads(run(*sim, "list", "runtimes", "--json", capture=True))["runtimes"]
    runtime = ios_runtime(runtimes)
    families = ["iPhone"] if client else ["iPhone", "iPad"]
    for family in families:
        device = next(d for d in runtime["supportedDeviceTypes"] if d["name"].startswith(family))
        udid = run(*sim, "create", "SET release check", device["identifier"], runtime["identifier"],
                   capture=True).decode().strip()
        try:
            def test(options):
                plan.write_bytes(runner_plan(template, options))
                method = "testExpoGoDemo" if client else "testWorkspace"
                subprocess.run(["xcodebuild", "test-without-building", "-xctestrun", plan,
                                "-destination", f"platform=iOS Simulator,id={udid}",
                                f"-only-testing:SETUITests/ReleaseUITests/{method}",
                                "-parallel-testing-enabled", "NO"], check=True, timeout=1200)

            print(f"Testing on {device['name']} with {runtime['name']}")
            with preview(client) as options:
                run(*sim, "bootstatus", udid, "-b")
                if client:
                    run(*sim, "install", udid, client)
                else:
                    launch_release(udid, bundle, identifier, family, output)
                    print(f"PASS  Launched on {device['name']} with {runtime['name']}")
                serve_test(folder, udid, output, family, test, options)
        finally:
            subprocess.run([*sim, "shutdown", udid], check=False)
            run(*sim, "delete", udid)
    print("Inspect the screenshots and run the device checklist in mobile/README.md.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--simulators", type=Path, metavar="NEW_OUTPUT_DIR",
                     help="Build Release on macOS and capture fresh iPhone and iPad launches")
    mode.add_argument("--expo-go", type=Path, nargs=2, metavar=("ExpoGo.app", "NEW_OUTPUT_DIR"),
                     help="Exercise the demo in an SDK 59 Expo Go simulator client")
    mode.add_argument("--device-build", action="store_true",
                     help="Build and inspect a temporary unsigned arm64 archive on macOS")
    mode.add_argument("--archive", type=Path, metavar="PATH.xcarchive",
                     help="Read an existing distribution archive and verify both signatures on macOS")
    mode.add_argument("--signed-app", type=Path, metavar="Payload/SET.app",
                      help="Check the final distribution signatures after exporting and unpacking an IPA")
    args = parser.parse_args()
    require(sys.platform != "win32", "Use Linux or macOS for the iOS prebuild.")
    if args.simulators or args.expo_go or args.device_build or args.archive or args.signed_app:
        require(sys.platform == "darwin", "This check needs macOS and Xcode.")
    if args.signed_app:
        require(args.signed_app.is_dir() and args.signed_app.suffix == ".app",
                "Select the .app directory inside the unpacked IPA's Payload folder.")
        check_product(args.signed_app.resolve(), distribution=True)
        return
    if args.archive:
        check_archive(args.archive.resolve(), distribution=True)
        return
    output = args.simulators.resolve() if args.simulators else None
    client = None
    if args.expo_go:
        client, output = (path.resolve() for path in args.expo_go)
        require(client.is_dir() and plist(client / "Info.plist")[IDENTIFIER] == "host.exp.Exponent",
                "Select an Expo Go .app for iOS Simulator.")
    original = Path.cwd()
    with TemporaryDirectory(prefix="set-ios-") as scratch:
        try:
            folder = Path(scratch).resolve()
            prepare(folder, bool(output or args.device_build))
            if output:
                simulators(folder, output, client)
            elif args.device_build:
                archive = folder / "SET.xcarchive"
                build(folder, "iOS", "-archivePath", archive, "CODE_SIGNING_ALLOWED=NO", "archive")
                check_archive(archive, distribution=False)
            else:
                print("Project check only. Run --simulators and --archive on macOS before release.")
        finally:
            os.chdir(original)


if __name__ == "__main__":
    main()
