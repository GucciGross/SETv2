"""Exercise cancellation and process recovery in the local research fixture."""
from concurrent.futures import ThreadPoolExecutor
from http.client import RemoteDisconnected
import json
import os
from pathlib import Path
import subprocess
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, ProxyHandler, Request
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

here = Path(__file__).resolve().parent
port = int(os.environ["SET_TEST_PORT"])
if not __debug__ or os.getenv("SET_DISPOSABLE_TEST") != "1" or not 1024 <= port <= 65535:
    raise RuntimeError("Disposable local test only")
base = f"http://127.0.0.1:{port}"
project = "set-training-test-rm" + str(port)


def dc(*args, data=None):
    return subprocess.run(["docker", "compose", "-p", project, "--env-file", here.parents[2] / ".env",
                           "-f", here / "compose.yml", *args], input=data, text=True, check=True,
                          stdout=subprocess.PIPE, timeout=60).stdout.strip()


def verify():
    assert dc("port", "web", "80") == f"127.0.0.1:{port}"
    for service in ("db", "server", "web", "research"):
        container = dc("ps", "-q", service)
        label = subprocess.check_output(["docker", "inspect", "--format",
                                        '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
                                        container], text=True).strip()
        assert container and Path(label).resolve() == here / "compose.yml"


def sql(text):
    return dc("exec", "-T", "db", "psql", "-U", "set", "-d", "set", "-Atq", "-v", "ON_ERROR_STOP=1", data=text)


def worker(code):
    return dc("exec", "-T", "research", "python", "-c", "from pathlib import Path\n" + code)


def request(actor, path, data=None, status=200, method=None):
    headers = {"Authorization": "Bearer " + actor["token"]} if actor else {}
    if data is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(data).encode()
    req = Request(base + "/api" + path, data, headers, method=method)
    try:
        res = build_opener(ProxyHandler({})).open(req, timeout=45)
    except HTTPError as err:
        res = err
    with res:
        assert res.status == status, (path, res.status, status)
        return json.loads(res.read() or b"{}")


def wait_for(test, label):
    start = monotonic()
    while monotonic() - start < 30:
        if test():
            return
        sleep(.2)
    raise TimeoutError(label)


def ready():
    try:
        return request(None, "/ready")["ok"] and dc(
            "exec", "-T", "server", "node", "-e",
            "fetch('http://research:8000/health').then(r=>console.log(r.ok)).catch(()=>{})") == "true"
    except (AssertionError, URLError, RemoteDisconnected):
        return False


def account(name):
    user = request(None, "/auth/register", dict(name=name, email=str(uuid4()) + "@example.test", password=str(uuid4())))
    request(user, "/users/onboarding", dict(welcomed=True), method="PUT")
    return user


def start(mode):
    run = request(owner, space + "/research", dict(question=mode + " trial at the parcel desk", style="study",
                                                  saveToNotebook=True, maxPages=2, maxMinutes=5))["run"]
    target = {"collection": "researching", "synthesis": "synthesizing", "interrupted": "error"}.get(mode, "synthesized")
    rid = run["id"]

    def reached():
        actual = sql(f"SELECT status FROM research_runs WHERE id='{rid}' AND progress ? 'pages_visited'")
        if actual == "error" and target != actual:
            raise RuntimeError(mode + " stopped before " + target)
        return actual == target

    wait_for(reached, mode + " " + target)
    return "/research/" + rid


def counts(path):
    rid = path.split("/")[-1]
    return sql(f"""SELECT (SELECT count(*) FROM sources WHERE notebook_id=r.notebook_id),
           (SELECT count(*) FROM pages WHERE space_id=r.space_id AND markdown LIKE '# Trial '||split_part(question,' ',1)||'%'),
           (SELECT count(*) FROM decks WHERE notebook_id=r.notebook_id),
           (SELECT count(*) FROM research_jobs WHERE run_id=r.id) FROM research_runs r WHERE id='{rid}'""")


def cancel(path):
    request(viewer, path + "/cancel", {}, 403)
    request(other, path + "/cancel", {}, 404)
    request(owner, path + "/cancel", {})
    request(owner, path + "/cancel", {})
    return request(owner, path)["run"]["log"]


def cancelled(path, log):
    run = request(owner, path)["run"]
    assert run["status"] == "cancelled" and not run["report_md"] and not run["report_page_id"]
    assert run["log"] == log and log[-1]["type"] == "cancel" and sum(e["type"] == "cancel" for e in log) == 1
    request(owner, path + "/resume", {}, 409)
    request(owner, path + "/deck", {"kind": "flashcards"}, 409)
    request(owner, path + "/simplify", {}, 400)
    assert counts(path) == "0|0|0|0"


def finished(path):
    run = request(owner, path)["run"]
    assert run["status"] == "finished", (run["status"], run["error"])
    assert run["report_page_id"] and run["report_md"]
    assert len({x["uri"] for x in run["sources"] if x["status"] == "ready"}) == 2
    assert run["progress"]["pages_visited"] == run["progress"]["pages_budget"] == 2
    assert counts(path) == "2|1|1|0"
    for event, expected in {"fetch": 2, "deck": 1, "finished": 1}.items():
        assert sum(e["type"] == event for e in run["log"]) == expected
    request(viewer, path + "/deck", {"kind": "flashcards"}, 403)
    for _ in range(2):
        assert request(owner, path + "/deck", {"kind": "flashcards"})["deckId"] == run["progress"]["auto_deck_id"]
    request(owner, path + "/cancel", {}, 409)
    assert request(owner, path)["run"]["log"] == run["log"] and counts(path) == "2|1|1|0"


def marker(name):
    wait_for(lambda: worker(f"print(int(Path('/tmp/{name}').exists()))") == "1", name)


def ingestion(mode):
    path = start(mode)
    rid = path.split("/")[-1]
    with ThreadPoolExecutor(max_workers=5) as pool:
        work = pool.submit(request, owner, path)
        marker(mode + "-held")
        assert sql(f"SELECT count(*) FROM research_captures WHERE run_id='{rid}' AND prepared IS NOT NULL") == "1"
        assert counts(path) == "0|0|0|1"
        if mode == "ingestion":
            log = cancel(path)
            worker("Path('/tmp/release-ingestion').touch()")
            assert work.result()["run"]["status"] == "cancelled"
            cancelled(path, log)
            print("PASS  Cancel during indexing. Late embedding discarded, no notebook changes.")
            return
        verify()
        dc("kill", "-s", "SIGKILL", "server")
        dc("restart", "-t", "1", "research")
        dc("up", "-d", "--no-build", "--no-deps", "server")
        dc("restart", "-t", "1", "web")
        assert work.exception()
        wait_for(ready, "restarting services")
        assert sql(f"SELECT status FROM research_runs WHERE id='{rid}'") == "ingesting"
        list(pool.map(lambda _: request(owner, path), range(5)))
        finished(path)
        print("PASS  Server killed after one of two sources indexed. Restart and five simultaneous retries.")
        print("PASS  Two unique sources, one report, one study deck, no duplicate progress events.")


def recover():
    path = start("interrupted")
    request(viewer, path + "/resume", {}, 403)
    request(other, path + "/resume", {}, 404)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1340, "height": 900})
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
        page.add_init_script('localStorage.setItem("set_token", ' + json.dumps(owner["token"]) + ')')
        page.goto(base + "/app/space/" + space_id + path)

        def snap(name):
            if (directory := os.getenv("SET_DESIGN_SCREENSHOTS")):
                page.evaluate("document.fonts.ready")
                page.screenshot(path=Path(directory) / ("research-" + name + ".png"), animations="disabled")

        resume = page.get_by_role("button", name="Resume research")
        expect(resume).to_be_visible()
        snap("interrupted")
        resume.click()
        expect(page.get_by_text("Open study deck")).to_be_visible(timeout=20000)
        expect(page.get_by_text("Read as paper")).to_be_visible()
        snap("recovered")
        browser.close()
    finished(path)
    print("PASS  Browser resume uses the same question, outline, captured source and original budget.")
    expired = start("interrupted")
    sql(f"UPDATE research_jobs SET deadline=now()-interval '1 minute' WHERE run_id='{expired.split('/')[-1]}'")
    request(owner, expired + "/resume", {}, 409)
    assert not request(owner, expired)["run"]["resumable"]
    print("PASS  Expired collection stays closed. Viewer and non-member cannot retry or cancel.")


if __name__ == "__main__":
    verify()
    wait_for(ready, "disposable test stack")
    for name in ["collection-guarded", "synthesis-guarded", "ingestion-held", "release-ingestion", "restart-held"]:
        worker(f"Path('/tmp/{name}').unlink(missing_ok=True)")
    owner, viewer, other = map(account, ["Alex", "Blair", "Casey"])
    space_id = request(owner, "/spaces", {"name": "Parcel desk"})["space"]["id"]
    space = "/spaces/" + space_id
    request(owner, space + "/invite", dict(role="viewer", email=viewer["user"]["email"]))
    sql(f"""INSERT INTO providers(space_id,name,base_url,chat_model,embed_model,is_default)
       VALUES ('{space_id}','Trial','http://research:8000/v1','fixture','test',true)""")
    for stage in ("collection", "synthesis"):
        run_path = start(stage)
        events = cancel(run_path)
        marker(stage + "-guarded")
        cancelled(run_path, events)
        print(f"PASS  Cancel during {stage}. Five delayed writes rejected. Zero published artifacts.")
    ingestion("ingestion")
    ingestion("restart")
    recover()
