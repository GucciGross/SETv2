"""Loopback-only HTTPS workspace for the disposable iOS Simulator."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import plistlib
import socket
import ssl
import subprocess
import threading
import time
import urllib.parse
import urllib.request


def runner_plan(template, options):
    """Pass loopback addresses only to the UI runner, never the app under test."""
    plan = plistlib.loads(template)
    if "TestConfigurations" in plan:
        targets = [target for config in plan["TestConfigurations"] for target in config["TestTargets"]]
    else:
        targets = [value for value in plan.values() if isinstance(value, dict) and "TestBundlePath" in value]
    if len(targets) != 1:
        raise SystemExit("Expected one UI test target.")
    targets[0].setdefault("EnvironmentVariables", {}).update(options)
    return plistlib.dumps(plan)


def warm_bundle(url):
    hosts = (url, url.replace("127.0.0.1", "localhost"))
    request = urllib.request.Request("http://" + url + "/", headers={
        "Expo-Platform": "ios", "Accept": "application/expo+json,application/json",
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        manifest = json.load(response)
    if manifest.get("runtimeVersion") != "exposdk:59.0.0":
        raise SystemExit("The iOS preview must match the SDK 59 Expo Go client.")
    bundle = urllib.parse.urlsplit(manifest["launchAsset"]["url"])
    if bundle.scheme != "http" or bundle.netloc not in hosts:
        raise SystemExit("Expected a bundle on the temporary Metro server.")
    with urllib.request.urlopen(bundle.geturl(), timeout=750) as response:
        if not response.read():
            raise SystemExit("Metro returned an empty iOS bundle.")
    print("PASS  SDK 59 preview bundle ready")
    # Use Expo CLI's automation link. Opening the bare host shows Expo Go's
    # first-run developer menu over the app, even after tapping Continue.
    with urllib.request.urlopen(f"http://{url}/_expo/open?platform=ios&runtime=expo", timeout=10) as response:
        launch = urllib.parse.urlsplit(json.load(response)["url"])
    if launch.scheme != "exp" or launch.netloc not in hosts:
        raise SystemExit("Expected an Expo Go link to the temporary Metro server.")
    return launch.geturl()


@contextmanager
def preview(client):
    if not client:
        yield {}
        return
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"127.0.0.1:{port}"
    with subprocess.Popen(["node", "node_modules/expo/bin/cli", "start", "--go", "--localhost",
                           "--port", str(port), "--max-workers", "1"]) as metro:
        try:
            for _ in range(60):
                if metro.poll() is not None:
                    raise SystemExit("Metro exited before Expo Go could open SET.")
                try:
                    with urllib.request.urlopen(f"http://{url}/status", timeout=2) as reply:
                        if reply.read() == b"packager-status:running":
                            break
                except OSError:
                    pass
                time.sleep(1)
            else:
                raise SystemExit("Metro did not become ready on loopback.")
            # Finish Metro's cold transform before starting the simulator and XCTest.
            yield {"ExpoURL": warm_bundle(url)}
        finally:
            metro.terminate()
            try:
                metro.wait(timeout=10)
            except subprocess.TimeoutExpired:
                metro.kill()


class Workspace(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Never log headers, form data or credentials.

    def send(self, code=200, **payload):
        if self.command == "POST" and self.path == "/api/paths/course/progress":
            self.server.progress_codes.append(code)
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())

    def do_GET(self):
        state = self.server
        if self.path.startswith("/test/"):
            action = self.path[6:]
            if action in ("offline", "online"):
                state.offline = action == "offline"
            elif action in ("appearance-light", "appearance-dark"):
                state.appearance(action.removeprefix("appearance-"))
            elif action == "viewer":
                state.role = "viewer"
            elif action in ("light", "dark", "pairing", "home", "changed", "lesson", "writing", "restored", "finished",
                            "shared", "failure", "demo-start", "demo", "demo-writing", "demo-page", "demo-edited", "demo-failure"):
                state.snapshot(action)
            else:
                return self.send(404)
            return self.send()
        if state.offline:
            return  # Drop the transport, not an HTTP error.
        if self.path == "/api/meta":
            return self.send(version="0.1.0", registrationOpen=False, deployment={"edition": "self-hosted"})
        if self.headers.get("Authorization") != "Bearer fixture":
            return self.send(401)
        if self.path == "/api/spaces":
            return self.send(spaces=[dict(id="studio", name="Map studio", role=state.role)])
        if self.path == "/api/spaces/studio/pages":
            return self.send(pages=state.pages)
        if self.path == "/api/spaces/studio/mytasks":
            index = state.progress
            path = dict(id="course", title="Lead a map workshop", done=index, total=2, due_date=None)
            if index < 2:
                page = state.pages[index]
                path.update(nextIndex=index, nextPageId=page["id"], nextPageTitle=page["title"])
            return self.send(paths=[path])
        if self.path == "/api/spaces/studio/procedure-tasks":
            return self.send(tasks=[])
        for index, page in enumerate(state.pages):
            if self.path == "/api/pages/" + page["id"]:
                return self.send(page=page)
            if self.path == "/api/pages/" + page["id"] + "?lesson=1" and index < 2:
                step = dict(pathId="course", index=index, assigned=True, done=index < state.progress, textStep=True)
                return self.send(page=dict(page, lessons=[step]))
        return self.send(404)

    def do_POST(self):
        state = self.server
        if state.offline:
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/auth/login" and body == {"email": "reader@example.test", "password": "example"}:
            state.signins += 1
            return self.send(user={"id": "reader"}, token="fixture")
        if self.headers.get("Authorization") != "Bearer fixture":
            return self.send(401)
        if self.path == "/api/auth/logout":
            return self.send(ok=True)
        if self.path == "/api/paths/course/progress" and state.progress < 2:
            page = state.pages[state.progress]
            if body != dict(pageId=page["id"], itemIndex=state.progress,
                            expectedHistoryId=page["history_id"], done=True):
                return self.send(400)
            if page["history_id"] == "original":
                page.update(history_id="revised", markdown="Stack the new maps by the door.")
                return self.send(409)
            state.progress += 1
            return self.send(ok=True)
        if self.path == "/api/spaces/studio/capture" and state.role == "editor" and body.get("requestId"):
            state.pages.append(make_page("note", body["title"], body["markdown"]))
            return self.send(page=state.pages[-1])
        return self.send(403)


def make_page(key, title, text):
    return dict(id=key, title=title, markdown=text, space_id="studio", revision="1",
                activeReleaseId=None, history_id=key, updated_at="2026-01-01T12:00:00Z")


def serve_test(folder, udid, output, family, test, options):
    # Trust the short-lived fixture root only in the simulator created for this run.
    ca, key, cert = folder / "root.pem", folder / "key.pem", folder / "server.pem"
    config = folder / "openssl.cnf"
    config.write_text("""[req]
distinguished_name=subject
[subject]
[root]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
[server]
basicConstraints=critical,CA:FALSE
extendedKeyUsage=serverAuth
keyUsage=critical,digitalSignature,keyEncipherment
subjectAltName=IP:127.0.0.1
""")

    def openssl(*args):
        subprocess.run(["openssl", *args], cwd=folder, check=True, stderr=subprocess.PIPE)

    openssl("req", "-new", "-x509", "-sha256", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=SET fixture",
            "-config", config, "-extensions", "root", "-keyout", "root.key", "-out", ca, "-days", "1")
    openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=127.0.0.1",
            "-config", config, "-keyout", key, "-out", "server.csr")
    openssl("x509", "-req", "-sha256", "-in", "server.csr", "-CA", ca, "-CAkey", "root.key", "-CAcreateserial",
            "-days", "1", "-extfile", config, "-extensions", "server", "-out", cert)
    sim = ["xcrun", "simctl"]

    def appearance(mode):
        ui = [*sim, "ui", udid]
        size = "accessibility-medium" if mode == "dark" else "large"
        subprocess.run([*ui, "appearance", mode], check=True)
        subprocess.run([*ui, "content_size", size], check=True)
        if mode not in subprocess.check_output([*ui, "appearance"], text=True).lower():
            raise RuntimeError(f"Simulator did not switch to {mode}.")

    subprocess.run([*sim, "keychain", udid, "add-root-cert", ca], check=True)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    with ThreadingHTTPServer(("127.0.0.1", 0), Workspace) as server:
        server.socket = context.wrap_socket(server.socket, server_side=True)
        server.role, server.progress, server.signins, server.offline = "editor", 0, 0, False
        server.progress_codes = []
        server.pages = [make_page("original", "Set up the tables", "Stack the maps by the door."),
                        make_page("round", "Lead the first round", "Leave the route cards face down.")]
        server.appearance = appearance
        server.snapshot = lambda label: subprocess.run(
            [*sim, "io", udid, "screenshot", output / f"{family}-{label}.png"], check=True)
        origin = f"https://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            test({"FixtureOrigin": origin, **options})
            if "ExpoURL" in options:
                if not (output / f"{family}-demo-edited.png").is_file():
                    raise SystemExit("Expo Go did not reopen the edited demo page.")
                print(f"PASS  {family} Expo Go demo lessons, save, edit, reopen and reset")
                return
            if family == "iPhone" and not (output / "iPhone-shared.png").is_file():
                raise SystemExit("Missing cold and warm share evidence.")
            if server.progress_codes != [409, 200, 200]:
                raise SystemExit("Expected a changed lesson and exactly two accepted completions.")
            if (server.signins, server.progress, len(server.pages), server.role) != (1, 2, 3, "viewer"):
                raise SystemExit("Expected one sign-in, two completions, one new page and a final viewer session.")
            print(f"PASS  {family} sign-in, changed lesson, offline restart, draft sync and viewer access")
        finally:
            server.shutdown()
            thread.join()
            if "ExpoURL" not in options:
                print(f"{family} progress responses {server.progress_codes}, accepted {server.progress}", flush=True)
