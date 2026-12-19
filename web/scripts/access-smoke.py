"""Disposable Community stack only. Creates synthetic users and changes their credentials."""
import os
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

port = os.environ.get("SET_TEST_PORT", "")
if os.environ.get("SET_DISPOSABLE_TEST") != "1" or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError("Use an isolated local test instance with SET_DISPOSABLE_TEST=1 and SET_TEST_PORT.")
base = f"http://127.0.0.1:{int(port)}"
shots = os.environ.get("SET_ACCESS_SCREENSHOTS")


def capture(page, name):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator("[data-scroll-root]").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    if shots:
        page.screenshot(path=str(Path(shots) / (name + ".png")), animations="disabled")


with sync_playwright() as p:
    request = p.request.new_context(base_url=base)
    assert request.get("/api/ready").ok
    meta = request.get("/api/meta").json()
    assert meta["deployment"]["edition"] == "self-hosted" and not meta["resetEmail"]
    password = str(uuid4())

    def account(name):
        created = request.post("/api/auth/register", data=dict(name=name, email=f"{uuid4()}@example.invalid", password=password))
        assert created.ok
        result = created.json()
        auth = {"authorization": "Bearer " + result["token"]}
        assert request.put("/api/users/onboarding", headers=auth, data={"welcomed": True}).ok
        return result["user"], auth

    owner, admin = account("Taylor")
    learner, viewer = account("Robin")
    editor, author = account("Jordan")
    space = request.post("/api/spaces", headers=admin, data={"name": "Library guides"}).json()["space"]["id"]
    url = f"/api/spaces/{space}"
    for user, role in [(learner, "viewer"), (editor, "editor")]:
        assert request.post(url + "/invite", headers=admin, data={"role": role, "email": user["email"]}).ok
    root = base + "/app/space/" + space
    browser = p.chromium.launch()

    def signed_in(headers):
        tab = browser.new_page(viewport={"width": 1440, "height": 940}, service_workers="block")
        tab.set_default_timeout(10000)
        tab.goto(base + "/login")
        tab.evaluate("token => localStorage.setItem('set_token',token)", headers["authorization"][7:])
        return tab

    page = signed_in(admin)
    page.goto(root + "/settings?tab=roles")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    page.get_by_label("Feature group").select_option(label="MCP")
    expect(page.get_by_role("group", name="Connect MCP clients")).to_be_visible()
    expect(page.get_by_role("group", name="Post comments")).to_have_count(0)
    page.get_by_label("Feature group").select_option("")
    button("New role").click()
    page.get_by_label("Role name", exact=True).fill("Reviewers")
    page.get_by_role("group", name="Post comments").get_by_text("Allow").click()
    page.get_by_text("Assign members", exact=False).first.click()
    page.get_by_role("checkbox", name="Robin").check()
    button("Save changes").click()
    expect(page.get_by_text("Workspace access saved.")).to_be_visible()
    page.locator("[data-scroll-root]").evaluate("el => el.scrollTo(0,0)")
    capture(page, "roles")
    button("Duplicate").click()
    button("Move up").click()
    page.get_by_role("group", name="Post comments").get_by_text("Deny").click()
    page.get_by_role("checkbox", name="Robin").check()
    button("Member access").click()
    page.get_by_role("button", name="Robin").click()
    expect(page.get_by_text("Denied · Reviewers copy")).to_be_visible()
    button("Account security").click()
    button("Keep editing").click()
    button("Discard").click()
    page.get_by_role("button", name="Robin").click()
    expect(page.get_by_text("Allowed · Reviewers")).to_be_visible()
    page.set_viewport_size({"width": 320, "height": 750})
    capture(page, "member")
    for auth, editable in [(viewer, False), (author, True)]:
        tab = signed_in(auth)
        tab.goto(root + "/pages")
        expect(tab.get_by_role("heading", name="Pages", exact=True)).to_be_visible()
        create = tab.get_by_role("button", name="New page", exact=True)
        if editable:
            expect(create.first).to_be_visible()
        else:
            expect(create).to_have_count(0)
        tab.goto(root + "/settings?tab=roles")
        expect(tab.get_by_text("Only owners can change workspace roles.", exact=False)).to_be_visible()
        expect(tab.get_by_role("button", name="New role")).to_have_count(0)
        expect(tab.get_by_text("Post comments", exact=True)).to_be_visible()
        tab.close()
    print("PASS owner assignments, member preview, narrow layout, separate viewer and editor controls")
    page.goto(root + "/settings?tab=members")
    actions = page.get_by_label("Actions for " + learner["email"])
    actions.select_option("suspend")
    button("Suspend member").click()
    expect(page.get_by_text("Suspended", exact=True)).to_be_visible()
    assert request.get(url + "/members", headers=viewer).status == 404
    capture(page, "suspended")
    actions.select_option("restore")
    button("Restore access").click()
    expect(page.get_by_text("Suspended", exact=True)).to_have_count(0)
    assert request.get(url + "/members", headers=viewer).ok
    actions.select_option("remove")
    button("Remove member").click()
    expect(actions).to_have_count(0)
    page.get_by_label("Actions for " + editor["email"]).select_option("transfer")
    button("Transfer ownership").click()
    expect(page.get_by_label("Role for " + editor["email"])).to_have_value("owner")
    assert request.get(url + "/access", headers=author).ok
    assert request.get(url + "/access", headers=admin).status == 403
    print("PASS suspension, restoration, removal and ownership transfer on mobile")
    page.goto(root + "/settings?tab=security")
    page.get_by_label("Account action").select_option("code")
    page.get_by_label("Current password").fill(password)
    button("Create recovery code").click()
    code = page.get_by_role("status").locator("code").inner_text()
    page.get_by_role("link", name="Reset password").click()
    expect(page.get_by_text("This server has no reset email", exact=False)).to_be_visible()
    button("Use a recovery code").click()
    page.get_by_label("Recovery code", exact=True).fill(code)
    replacement = str(uuid4())
    page.get_by_label("New password", exact=True).fill(replacement)
    page.get_by_label("Confirm new password").fill(password)
    button("Set password").click()
    expect(page.get_by_role("alert")).to_be_visible()
    page.get_by_label("Confirm new password").fill(replacement)
    button("Set password").click()
    expect(page.get_by_text("Password saved.", exact=False)).to_be_visible()
    assert request.get("/api/auth/me", headers=admin).status == 401
    print("PASS recovery code, password confirmation, sign-in handoff and session invalidation")
    browser.close()
