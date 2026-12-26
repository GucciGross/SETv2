"""Writes a synthetic user, workspace and MCP registration in an isolated SET test stack."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright


if os.environ.get("SET_DISPOSABLE_TEST") != "1":
    raise RuntimeError("Run against a disposable stack with SET_DISPOSABLE_TEST=1")
port = int(os.environ["SET_TEST_PORT"])
if not 1 <= port <= 65535:
    raise ValueError("Expected a local test port")
origin = f"http://127.0.0.1:{port}"
callback = origin + "/fixture/mcp-return"
redirect = callback + "?source=lesson"
screenshots = os.environ.get("SET_MCP_SCREENSHOTS")


def run(p):
    client = p.request.new_context(base_url=origin, max_redirects=0)
    assert client.get("/api/ready").ok
    session = {}

    def api(path, *, data=None, form=None, status=200, headers=None, method=None):
        response = client.fetch("/api" + path, method=method or ("GET" if data is form is None else "POST"),
                                data=data, form=form, headers=headers)
        assert response.status == status, (path.split("?")[0], response.status)
        return response.json()

    challenge = client.post("/api/mcp", data={"jsonrpc": "2.0", "method": "initialize", "id": 1})
    assert challenge.status == 401 and 'resource_metadata="' in challenge.headers["www-authenticate"]
    metadata = client.get("/.well-known/oauth-authorization-server").json()
    assert metadata["issuer"] == origin and metadata["token_endpoint"] == origin + "/api/oauth/token"
    resource = client.get("/.well-known/oauth-protected-resource/api/mcp").json()
    assert resource["resource"] == origin + "/api/mcp"
    assert resource == client.get("/.well-known/oauth-protected-resource").json()
    assert resource == api("/.well-known/oauth-protected-resource")

    email = "rowan." + secrets.token_hex(4) + "@example.test"
    password = secrets.token_urlsafe(24)
    user = api("/auth/register", data={"email": email, "name": "Rowan", "password": password})
    session["authorization"] = "Bearer " + user["token"]
    personal = api("/spaces", headers=session)["spaces"][0]["id"]
    space = api("/spaces", headers=session, data={"name": "Field Sketching"})["space"]["id"]
    private_page = api("/pages", data={"spaceId": personal, "title": "Personal sketches"}, headers=session)["page"]["id"]
    registration = api("/oauth/register", data={"client_name": "Sketchbook Companion", "redirect_uris": [redirect]})
    client_id = registration["client_id"]

    def calls_in(workspace):
        return api(f"/spaces/{workspace}/mcp/stats", headers=session)["clients"]

    browser = p.chromium.launch()
    page = browser.new_page(reduced_motion="reduce", viewport={"width": 1280, "height": 850})
    # Intercept only the test client's callback. The SET app and API run unmodified.
    def route(r):
        if r.request.url.startswith(callback + "?"):
            return r.fulfill(status=200, content_type="text/html", body="<p>Returned to client</p>")
        if r.request.url.startswith(origin + "/"):
            return r.continue_()
        return r.abort()

    page.route("**/*", route)
    verifier = secrets.token_urlsafe(32)
    digest = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

    def authorize(scope):
        state = secrets.token_urlsafe(16) + "+ &=/"
        page.goto(origin + "/api/oauth/authorize?" + urlencode({
            "response_type": "code", "client_id": client_id, "redirect_uri": redirect,
            "code_challenge": digest, "code_challenge_method": "S256",
            "scope": scope, "state": state, "resource": resource["resource"],
        }))
        return state

    def decision(button, state):
        page.get_by_role("button", name=button).click()
        page.get_by_text("Returned to client").wait_for()
        params = parse_qs(urlsplit(page.url).query)
        assert params["state"] == [state] and params["source"] == ["lesson"]
        return params

    state = authorize("mcp:read mcp:write")
    page.get_by_label("Email").fill(email)
    page.locator("#password").fill(password)
    page.locator("button[type=submit]").click()
    page.get_by_role("heading", name="Review access").wait_for()
    page.get_by_text("Sketchbook Companion", exact=True).wait_for()
    assert not calls_in(space) and not calls_in(personal)
    approve = page.get_by_role("button", name="Approve access")
    workspace = page.get_by_role("combobox", name="Workspace")
    expect(approve).to_be_disabled()
    workspace.select_option(space)
    read = page.get_by_role("radio", name="Read only")
    expect(read).to_be_checked()
    read.press("ArrowDown")
    expect(page.get_by_role("radio", name="Read and write")).to_be_checked()
    run_in_set = page.get_by_role("checkbox", name="Run in SET", exact=True)
    expect(run_in_set).not_to_be_checked()
    run_in_set.press("Space")
    expect(run_in_set).to_be_checked()
    workspace.select_option(personal)
    expect(run_in_set).to_have_count(0)
    expect(read).to_be_checked()
    page.evaluate("localStorage.setItem('set_theme', 'light')")
    for width, height in ((1280, 850), (768, 960), (320, 640)):
        page.set_viewport_size({"width": width, "height": height})
        if width == 768:
            page.reload()
        workspace.select_option(space)
        expect(read).to_be_checked()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.evaluate("""Array.from(document.querySelectorAll('select,button,label,p')).every(el =>
            el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth)""")
        if screenshots:
            path = Path(screenshots) / f"consent-{width}.png"
            path.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=path, full_page=True)
    refused = decision("Deny", state)
    assert refused["error"] == ["access_denied"] and "code" not in refused and not calls_in(space)

    state = authorize("mcp:read")
    workspace.select_option(space)
    expect(read).to_be_checked()
    expect(page.get_by_role("radio", name="Read and write")).to_have_count(0)
    result = decision("Approve access", state)
    form = {"grant_type": "authorization_code", "code": result["code"][0], "client_id": client_id,
            "redirect_uri": redirect, "code_verifier": verifier, "resource": resource["resource"]}
    tokens = api("/oauth/token", form=form)
    assert tokens["scope"] == "mcp:read"
    assert api("/oauth/token", form=form, status=400)["error"] == "invalid_grant"
    assert [item["client_id"] for item in calls_in(space)] == [client_id]
    assert not calls_in(personal)
    bearer = {"authorization": "Bearer " + tokens["access_token"]}

    def tool(name, args, denied=False):
        message = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}
        response = api("/mcp", data=message, headers=bearer)["result"]
        assert response["isError"] is denied
        if not denied:
            return json.loads(response["content"][0]["text"])

    readonly = tool("get_agent_permissions", {})
    assert "assignmentUrl" not in readonly and "pickupSetupUrl" not in readonly
    assert not tool("search_workspace", {"query": "Personal sketches"})["pages"]
    tool("read_page", {"ref": private_page}, denied=True)
    tool("create_page", {"title": "Forbidden write"}, denied=True)
    api("/oauth/revoke", form={"token": tokens["access_token"]})
    api("/mcp", data={"jsonrpc": "2.0", "id": 2, "method": "ping"}, headers=bearer, status=401)
    api("/oauth/token", form={"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"]}, status=400)
    # The app asked to answer assignments, without general writes or private access.
    state = authorize("mcp:read mcp:reply")
    workspace.select_option(space)
    respond = page.get_by_role("radio", name="Read and reply")
    expect(read).to_be_checked()
    expect(page.get_by_role("radio", name="Read and write")).to_have_count(0)
    expect(page.get_by_role("checkbox")).to_have_count(0)
    read.press("ArrowDown")
    expect(respond).to_be_checked()
    expect(run_in_set).not_to_be_checked()
    run_in_set.check()
    read.check()
    expect(run_in_set).to_have_count(0)
    respond.check()
    expect(run_in_set).not_to_be_checked()
    run_in_set.check()
    workspace.select_option(personal)
    expect(read).to_be_checked()
    workspace.select_option(space)
    respond.check()
    expect(run_in_set).not_to_be_checked()
    for width in (320, 1280):
        page.set_viewport_size({"width": width, "height": 850})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if screenshots:
            page.screenshot(path=Path(screenshots) / f"consent-reply-{width}.png", full_page=True)
    result = decision("Approve access", state)
    tokens = api("/oauth/token", form={**form, "code": result["code"][0]})
    assert tokens["scope"] == "mcp:read mcp:reply"
    bearer = {"authorization": "Bearer " + tokens["access_token"]}
    # A synthetic owner selects the question tools. Only the human session
    # may change the policy. The client uses its separate OAuth grant below.
    rights = tool("get_agent_permissions", {})
    assert rights["canReceiveHandoffs"] and rights["workspaceId"] == space and not rights["pickupMode"]
    controls = f"/spaces/{space}/mcp/agents"
    selected = api(controls, headers=session)["sourceTools"]
    api(controls + "/" + rights["id"], method="PATCH", headers=session,
        data={"label": "", "policy": "granted", "allowedTools": selected})
    catalog = api("/mcp", data={"jsonrpc": "2.0", "id": 3, "method": "tools/list"}, headers=bearer)["result"]["tools"]
    assert len(selected) == 8 and sorted(t["name"] for t in catalog) == sorted(selected)
    assert tool("get_agent_permissions", {})["canReceiveHandoffs"]
    tool("create_page", {"title": "Forbidden edit"}, denied=True)
    tool("list_my_tasks", {}, denied=True)

    api("/users/onboarding", method="PUT", headers=session, data={"welcomed": True, "tourDone": True})
    guide = api("/pages", headers=session, data={"spaceId": space, "title": "Field kit",
                "markdown": "Pack a soft pencil and waterproof paper."})["page"]
    root = f"/app/space/{space}"
    page.goto(origin + root + "/settings?tab=mcp")
    main = page.locator("main")
    main.get_by_role("link", name="Ask about sources").click()
    main.get_by_role("button", name="Field kit", exact=True).click()
    main.get_by_role("textbox", name="What should the agent look for?").fill("What should I pack?")
    assert not tool("get_agent_inbox", {})["items"]
    main.get_by_role("button", name="Assign to Sketchbook Companion").click()
    main.get_by_role("link", name="View in Inbox").click()
    expect(main).to_contain_text("Waiting for agent")
    [pending] = tool("get_agent_inbox", {})["items"]
    job = tool("get_handoff_history", {"id": pending["id"]})["work"]
    assert job["agent"] == rights["id"] and job["state"] == "pending"
    assert job["detail"]["questionSources"] == [{"kind": "page", "id": guide["id"]}]
    accepted = tool("accept_handoff", {"id": job["id"], "version": job["version"], "note": "Checking the kit."})
    source = tool("read_page", {"ref": guide["id"]})
    tool("complete_handoff", {"id": job["id"], "version": accepted["version"],
                             "note": source["markdown"] + "\nSource: " + source["title"]})
    # Return to the exact question on a narrow display after closing the original view.
    page.set_viewport_size({"width": 360, "height": 800})
    page.reload()
    expect(main).to_contain_text("waterproof paper")
    expect(main.get_by_role("link", name="Page Field kit")).to_have_attribute("href", root + "/page/" + guide["id"])
    assert main.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    if screenshots:
        page.screenshot(path=Path(screenshots) / "assignment-reply-360.png")
    print("PASS OAuth, restricted tools, assignment, page read, reply and Inbox after reload")
    previous = tokens

    # The choice belongs to the member. Only a completed exchange gets a new
    # installation and it can never opt a previous connection back in.
    state = authorize("mcp:read mcp:reply")
    workspace.select_option(space)
    respond.check()
    run_in_set.check()
    if screenshots:
        for width in (390, 1280):
            page.set_viewport_size({"width": width, "height": 900})
            page.screenshot(path=Path(screenshots) / f"consent-background-{width}.png", full_page=True)
        page.set_viewport_size({"width": 360, "height": 800})
    result = decision("Approve access", state)
    assert "runInSet" not in result
    mine = f"/spaces/{space}/mcp/mine"
    before = api(mine, headers=session)["connections"]
    assert not any(c.get("pickup") for c in before)
    hosted = api("/oauth/token", form={**form, "code": result["code"][0]})
    assert hosted["scope"] == "mcp:read mcp:reply" and hosted["installation_id"] != rights["id"]
    bearer = {"authorization": "Bearer " + hosted["access_token"]}
    permissions = tool("get_agent_permissions", {})
    assert permissions["pickupMode"] == "set" and "autoPickup" not in permissions and not permissions["canEditPages"]
    def active_installation():
        return next(c for c in api(mine, headers=session)["connections"] if c["id"] == hosted["installation_id"])
    active = active_installation()
    pickup = active["pickup"]
    assert pickup["mode"] == "set" and not pickup["provider"] and not active["hasAssignments"]
    assert not api(f"/spaces/{personal}/mcp/mine", headers=session)["connections"]
    # An existing installation can offer a setup review. Opening it must
    # neither switch modes nor dispatch a task to either same-name client.
    assert "pickupSetupUrl" not in permissions
    review = rights["pickupSetupUrl"]
    assert review == rights["assignmentUrl"] + "&review=pickup"
    page.goto(review + "&enabled=1&providerConfirmation=test&watch=1")
    check = main.get_by_role("region", name="Review agent")
    expect(check).to_contain_text(rights["id"])
    expect(check).not_to_contain_text(active["id"])
    expect(check.get_by_role("link", name="Download listener")).to_have_count(0)
    expect(check.get_by_role("textbox")).to_have_count(0)
    def original_installation():
        return next(c for c in api(mine, headers=session)["connections"] if c["id"] == rights["id"])
    assert not original_installation()["pickup"]
    assert main.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    check.get_by_role("button", name="Run in SET", exact=True).press("Enter")
    expect(main).to_contain_text("Runs in SET")
    switched = original_installation()["pickup"]
    assert switched["mode"] == "set" and not switched["provider"]
    assert active_installation()["pickup"]["id"] == pickup["id"] and not active_installation()["hasAssignments"]
    api(mine + "/" + rights["id"] + "/pickup", headers=session,
        data={"enabled": False, "mode": "client", "previous": switched["id"]})
    print("PASS private upgrade link, separate consent, two same-name clients and no provider")
    # Both installations have the same client name. Never route by label.
    launch = permissions["assignmentUrl"]
    assert launch == origin + root + "/inbox?view=agents&new=1&connection=" + active["id"]
    assert len([c for c in api(mine, headers=session)["connections"] if c["name"] == active["name"]]) == 2
    offers = {t["id"]: t for t in permissions["runInSet"]["tasks"]}
    assert permissions["runInSet"]["requiresMemberAction"]
    suggested = offers["find_passages"]
    assert suggested["watchable"] and suggested["searchIn"] == "workspace"
    assert suggested["reviewUrl"] == launch + "&setTask=find_passages"
    page.goto(launch)
    expect(main).to_contain_text("Runs in SET")
    expect(main.get_by_role("button", name="Prioritize my tasks")).to_be_visible()
    page.goto(suggested["reviewUrl"] + "&keywords=ignored&watch=1&send=1")
    expect(main.get_by_role("searchbox", name="Search pages and notebooks")).to_have_value("")
    expect(main.get_by_role("button", name="Find passages", exact=True)).to_be_disabled()
    expect(main.get_by_role("button", name="Run once")).to_have_attribute("aria-pressed", "true")
    expect(main.get_by_role("button", name="Prioritize my tasks")).to_have_count(0)
    expect(main.get_by_text(active["id"][:8], exact=True)).to_be_visible()
    assert not active_installation()["hasAssignments"]
    main.get_by_role("searchbox", name="Search pages and notebooks").fill("waterproof")
    main.get_by_role("button", name="Find passages", exact=True).click()
    expect(main.get_by_role("link", name="Field kit")).to_be_visible(timeout=35000)
    expect(main.get_by_role("button", name="Watch search", exact=True)).to_be_visible()
    if screenshots:
        page.screenshot(path=Path(screenshots) / "consent-result-360.png", full_page=True)
    api(mine + "/" + active["id"] + "/pickup", headers=session,
        data={"enabled": False, "mode": "client", "previous": pickup["id"]})
    updated = api("/oauth/token", form={"grant_type": "refresh_token", "refresh_token": hosted["refresh_token"],
                                       "client_id": client_id, "runInSet": "true"})
    assert updated["installation_id"] == active["id"] and active_installation()["pickup"] is None
    page.goto(suggested["reviewUrl"])
    expect(main).to_contain_text("This agent can’t run the linked task in SET.")
    expect(main.get_by_role("searchbox", name="Search pages and notebooks")).to_have_count(0)
    # The other same-name app only has question tools. Offer the one
    # eligible installation in My Tasks and keep assignment separate.
    before = api(mine + "/handoffs", headers=session)["items"]
    page.goto(origin + root + "/tasks?brief=1")
    brief = page.get_by_role("dialog", name="Task brief", exact=True)
    switch = brief.get_by_role("combobox", name="Run with")
    expect(switch).to_have_value(active["id"])
    assert len(switch.locator("option").all_text_contents()) == 3  # prompt, app and separate SET agent
    switch.select_option("new")
    expect(brief.get_by_role("button", name="Connect and watch")).to_be_visible()
    switch.select_option(active["id"])
    assert not active_installation()["pickup"]
    brief.get_by_role("button", name="Run in SET", exact=True).press("Enter")
    confirmation = brief.get_by_role("status").filter(has_text="Background replies are on.")
    expect(confirmation).to_be_in_viewport()
    assert confirmation.evaluate("el => !el.contains(document.activeElement) && getComputedStyle(el).pointerEvents === 'none'")
    expect(brief.get_by_role("button", name="Watch task brief")).to_be_enabled()
    assert active_installation()["pickup"]["mode"] == "set" and not original_installation()["pickup"]
    assert [w["id"] for w in api(mine + "/handoffs", headers=session)["items"]] == [w["id"] for w in before]
    assert len(api(mine, headers=session)["connections"]) == 2
    print("PASS reused the eligible same-name app without a new connection or an automatic assignment")
    api("/oauth/revoke", form={"token": updated["access_token"]})
    page.goto(suggested["reviewUrl"])
    expect(main).to_contain_text("This connection can’t receive assignments.")
    expect(main.get_by_role("link", name="Choose another agent")).to_be_visible()
    expect(main.get_by_role("searchbox", name="Search pages and notebooks")).to_have_count(0)
    api("/oauth/revoke", form={"token": previous["access_token"]})
    print("PASS exact assignment link, two identical names and no substitution after revocation")
    print("PASS personal Run in SET consent, background search, no provider and no reactivation after refresh")

    # A different account signed in while the original approval tab was open.
    state = authorize("mcp:read mcp:write mcp:drafts")
    workspace.select_option(space)
    page.get_by_role("radio", name="Read and write").check()
    drafts = page.get_by_role("checkbox", name="Include my private drafts")
    drafts.check()
    run_in_set.check()
    other_email = "sky." + secrets.token_hex(4) + "@example.test"
    other = api("/auth/register", data={"email": other_email, "name": "Sky", "password": secrets.token_urlsafe(24)})
    page.evaluate("token => localStorage.setItem('set_token', token)", other["token"])
    approve.click()
    expect(page.get_by_role("alert")).to_contain_text("account or permissions changed")
    expect(approve).to_be_disabled()
    if screenshots:
        page.screenshot(path=Path(screenshots) / "access-changed.png", full_page=True)
    page.get_by_role("button", name="Reload access").click()
    expect(page.get_by_text(other_email, exact=True)).to_be_visible()
    expect(read).to_be_checked()
    expect(drafts).not_to_be_checked()
    expect(run_in_set).to_have_count(0)
    expect(workspace).not_to_have_value(space)
    assert decision("Deny", state)["error"] == ["access_denied"]
    browser.close()
    client.dispose()
    print("PASS reply-only consent, MCP discovery, sign-in, reload, account switch, keyboard, three widths, denial, consent, PKCE, scope, isolation and revocation")


with sync_playwright() as playwright:
    run(playwright)
