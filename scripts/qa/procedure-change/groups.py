"""Exercise scoped follow-up with eight fictional members on disposable SET only."""
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.environ.get("SET_TEST_PORT", "")
if not __debug__ or os.getenv("SET_DISPOSABLE_TEST") != "1" or not port.isdecimal() or not 1 <= int(port) <= 65535:
    raise RuntimeError("Use an isolated registration-open SET test stack with SET_DISPOSABLE_TEST=1 and SET_TEST_PORT")
base = "http://127.0.0.1:" + str(int(port))


with sync_playwright() as p:
    api = p.request.new_context()

    def call(user, url, data=None, status=200, method=None):
        response = api.fetch(base + "/api" + url, data=data, max_redirects=0,
                             headers={"authorization": "Bearer " + user["token"]} if user else {},
                             method=method or ("GET" if data is None else "POST"))
        assert response.status == status, (url, response.status, status)
        return response.json()

    def register(name):
        account = call(None, "/auth/register",
                       dict(name=name, email=str(uuid4()) + "@example.invalid", password=str(uuid4())))
        call(account, "/users/onboarding", dict(welcomed=True), method="PUT")
        return account

    assert call(None, "/ready")["ok"]
    owner, reporter, assigner, outsider, north, south, learner, departing = [
        register(name) for name in ["Owner", "Reader", "Scheduler", "Outside", "North learner", "South learner",
                                    "New learner", "Leaving learner"]]
    space_id = call(owner, "/spaces", dict(name="Parcel training"))["space"]["id"]
    space = "/spaces/" + space_id
    root = base + "/app/space/" + space_id
    alignment = space + "/alignment"
    directory = alignment + "/groups"
    call(owner, space + "/settings", dict(settings=dict(surfaces=dict(paths=True))), method="PATCH")
    for person in (reporter, assigner, outsider, north, south, learner, departing):
        call(owner, space + "/invite", dict(role="viewer", email=person["user"]["email"]))
    page_id = call(owner, "/v1" + space + "/documents", dict(title="Parcel log", markdown="Scan label."))["id"]
    path = call(owner, space + "/paths", dict(title="Parcel log", items=[dict(pageId=page_id)]))["path"]["id"]
    procedure = "/paths/" + path + "/procedure"
    plan = dict(markdown="Scan both labels.", assignees=[north["user"]["id"], south["user"]["id"]], excludeIds=[])
    digest = call(owner, procedure + "/preview", plan)["digest"]
    release = call(owner, procedure + "/activate", dict(plan=plan, digest=digest, requestId=str(uuid4())))["id"]
    roster = alignment + "/" + release + "/learners"
    browser = p.chromium.launch()
    errors = []

    def tab(person, width=1120):
        t = browser.new_page(service_workers="block", reduced_motion="reduce", viewport=dict(width=width, height=870))
        t.set_default_timeout(10000)
        t.add_init_script("localStorage.setItem('set_token', '" + person["token"] + "')")
        t.route("**/*", lambda route: route.continue_() if urlparse(route.request.url).netloc == urlparse(base).netloc
                else route.abort())
        t.on("pageerror", lambda e: errors.append(e.name))
        t.goto(root + "/paths")
        expect(t.get_by_role("heading", name="Learning Paths")).to_be_visible()
        return t

    def button(t, name):
        return t.get_by_role("button", name=name, exact=True)

    def snap(t, name):
        assert t.locator(".set-view").first.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if os.getenv("SET_DESIGN_SCREENSHOTS"):
            path = Path(os.environ["SET_DESIGN_SCREENSHOTS"])
            path.mkdir(exist_ok=True, parents=True)
            t.screenshot(path=str(path / ("groups-" + name + ".png")))

    def manage(person, action, width=1080):
        t = tab(person, width)
        t.get_by_role("link", name="Team follow-up").click()
        t.get_by_role("link", name=action).click()
        expect(t.get_by_role("heading", name="Learner follow-up")).to_be_visible()
        return t

    admin = tab(owner)
    admin.get_by_role("link", name="Alignment overview").click()
    admin.get_by_role("link", name="Manage groups").click()

    def group(name, choices):
        button(admin, "New group").click()
        admin.get_by_label("Group name").fill(name)
        for choice in choices:
            admin.get_by_role("checkbox", name=choice, exact=True).check()
        snap(admin, "owner")
        button(admin, "Save group").click()
        expect(button(admin, "Edit " + name)).to_be_visible()

    group("North", ["learner · North learner", "learner · New learner", "learner · Leaving learner",
                    "report · Reader", "assign · Scheduler"])
    group("Night", ["learner · North learner", "learner · New learner", "report · Reader",
                    "assign · Scheduler"])
    group("South", ["learner · South learner", "report · Outside"])
    assert len(call(owner, directory)["groups"]) == 3
    for person in (north, learner, reporter, assigner, outsider):
        call(person, directory, status=403)
        call(person, space + "/procedure-tasks/" + release + "/report", status=403)
    call(north, roster, status=403)
    call(learner, alignment, status=403)
    personal = tab(learner, 360)
    expect(personal.get_by_role("link", name="Team follow-up")).to_have_count(0)
    viewing = manage(reporter, "Follow up", 360)
    expect(viewing.get_by_text("North learner", exact=True)).to_be_visible()
    expect(button(viewing, "Assigned 1")).to_be_visible()
    expect(button(viewing, "Assign learners")).to_have_count(0)
    expect(viewing.get_by_text("South learner", exact=True)).to_have_count(0)
    snap(viewing, "report")
    other = manage(outsider, "Follow up")
    expect(other.get_by_text("South learner", exact=True)).to_be_visible()
    expect(other.get_by_text("North learner", exact=True)).to_have_count(0)
    other.close()
    report = call(reporter, roster)
    assert [r["name"] for r in report["learners"]] == ["North learner"]
    assert not any(s in str(report) for s in ["South", "answerIndex", "answers", "version", "@example.invalid"])
    assert call(reporter, alignment)["procedures"][0]["assigned"] == 1
    assert call(owner, alignment)["procedures"][0]["assigned"] == 2
    print("PASS owner group editor, scoped totals, outside manager, reporting-only manager and learner")

    def pick(row):
        return dict(userId=row["userId"], version=row["version"])

    def eligible(person):
        return {row["name"]: pick(row) for row in call(person, roster)["learners"] if row.get("version")}

    options = eligible(assigner)
    assert set(options) == {"New learner", "Leaving learner"}
    assert not call(assigner, roster)["canReport"] and "assigned" not in call(assigner, alignment)["procedures"][0]
    selected = dict(members=[options["New learner"]])
    call(reporter, roster, selected, 403)
    call(outsider, roster, selected, 403)
    call(assigner, roster, dict(members=[*selected["members"], eligible(owner)["Outside"]]), 403)
    user = options["Leaving learner"]
    call(owner, space + "/members/" + user["userId"] + "/lifecycle", dict(action="remove", version=user["version"]))
    call(assigner, roster, dict(members=[user]), 403)
    assert eligible(assigner) == {"New learner": options["New learner"]}
    scheduling = manage(assigner, "Assign learners", 390)
    expect(scheduling.get_by_text("1 eligible", exact=False)).to_be_visible()
    expect(scheduling.get_by_role("group", name="Filter learners")).to_have_count(0)
    scheduling.get_by_role("combobox", name="Group").select_option(label="Night")
    scheduling.get_by_role("checkbox", name="New learner").check()
    scheduling.get_by_role("combobox", name="Group").select_option(label="North")
    expect(scheduling.get_by_role("checkbox", name="New learner")).to_be_checked()
    snap(scheduling, "assign")
    button(scheduling, "Review assignment").click()
    expect(scheduling.get_by_role("heading", name="Assign to 1 learner?")).to_be_visible()
    for team in ("Night", "North"):
        button(admin, "Edit " + team).click()
        admin.get_by_role("checkbox", name="assign · Scheduler").uncheck()
        button(admin, "Save group").click()
        expect(button(admin, "Edit " + team)).to_be_visible()
    call(assigner, roster, selected, 403)
    button(scheduling, "Assign and notify").click()
    assert not call(learner, space + "/procedure-tasks")["tasks"]
    call(assigner, roster, status=403)
    print("PASS membership removal and grant revocation during assignment review")
    button(admin, "Edit North").click()
    admin.get_by_role("checkbox", name="assign · Scheduler").check()
    button(admin, "Save group").click()
    expect(button(admin, "Edit North")).to_be_visible()
    scheduling.close()
    scheduling = manage(assigner, "Assign learners")
    scheduling.get_by_role("checkbox", name="New learner").check()
    button(scheduling, "Review assignment").click()
    button(scheduling, "Assign and notify").click()
    expect(scheduling.get_by_text("Assigned to 1 new learner.", exact=True)).to_be_visible()
    assert call(assigner, roster, selected) == dict(added=0, unchanged=1)
    assert len(call(learner, space + "/procedure-tasks")["tasks"]) == 1
    alerts = call(learner, "/notifications")["notifications"]
    assert len([n for n in alerts if n["payload"].get("releaseId") == release]) == 1
    assert call(assigner, roster)["learners"] == []
    for who, count in [(owner, 1), (reporter, 0), (assigner, 0), (outsider, 0), (learner, 0)]:
        assert len(call(who, space + "/activity?type=procedure_assigned")["activities"]) == count
        log = call(who, "/v1" + space + "/tools/get_audit_log", dict(arguments=dict(type="procedure_assigned")))
        assert len(log["result"]["events"]) == count
    assert not errors, errors
    print("PASS overlapping groups, assignment-only manager, single task and notice, audit visibility")
    browser.close()
