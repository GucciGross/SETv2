"""Independent OAuth installations, Content API rotation and live subscriptions."""
from contextlib import contextmanager
from http.client import HTTPConnection
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from session import Trial, key


@contextmanager
def watch(t, agent):
    uri = "set://knowledge"
    request = dict(jsonrpc="2.0", id=key(), method="resources/subscribe", params=dict(uri=uri))
    assert "result" in t.call(agent, "/mcp", request)
    client = HTTPConnection("127.0.0.1", urlparse(t.base).port, timeout=14)
    try:
        client.request("GET", "/api/mcp", headers={"Authorization": "Bearer " + agent["token"],
                                                 "Accept": "text/event-stream"})
        stream = client.getresponse()
        assert stream.status == 200 and stream.readline() == b": connected\n"
        assert stream.readline() == b"\n"
        expect_event(stream)
        yield stream
    finally:
        client.close()


def expect_event(stream, closed=False):
    for _ in range(4):
        line = stream.readline()
        if not line:
            assert closed, "Sibling connection closed"
            return
        if line == b"event: message\n":
            assert not closed and b"set://knowledge" in stream.readline()
            assert stream.readline() == b"\n"
            return
        assert line in (b": keepalive\n", b"\n")
    raise AssertionError("Subscription did not update")


def test(t):
    client = "Parcel assistant"
    first = t.agent(client)
    second = t.agent(client, client=first["client"])
    permissions = "get_agent_permissions"
    left = t.tool(first, permissions, {})["id"]
    right = t.tool(second, permissions, {})["id"]
    assert left != right
    agents = t.space + "/mcp/agents"
    owner = t.owner
    a = agents + "/" + left
    b = agents + "/" + right
    assert len(t.call(owner, agents)["agents"]) == 2
    same = dict(grant_type="refresh_token", client_id=first["client"], refresh_token=first["refresh"])
    refresh = t.call(None, "/oauth/token", same)
    assert refresh["installation_id"] == left
    t.call(None, "/oauth/token", same, 400)
    t.tool(first, permissions, {}, status=401)
    first = dict(token=refresh["access_token"], refresh=refresh["refresh_token"])
    assert t.tool(first, permissions, {})["id"] == left and t.tool(second, permissions, {})["id"] == right
    print("PASS  Same client and sponsor, distinct installations. Single-use refresh retained the original ID.")
    path = "/v1" + t.space
    grant = path + "/grants"
    scopes = ["documents:read", "documents:write", "tools:call"]
    names = [permissions, "read_document", "update_document"]
    def api(installation):
        return t.call(owner, grant, dict(installationId=installation, scopes=scopes, toolNames=names))
    old, sibling = api(left), api(right)
    actor = api(left)
    for cred, identity in [(actor, left), (sibling, right)]:
        seen = t.call(cred, path + "/tools/" + permissions, {"arguments": {}})
        assert cred["installationId"] == seen["result"]["id"] == identity
    page = t.call(owner, "/pages", dict(title="Desk rules", markdown="Use tray 1.", spaceId=t.id))["page"]
    document = path + "/documents/" + page["id"]
    t.call(old, document, status=401)
    t.call(actor, grant, dict(scopes=scopes, toolNames=names), 403)
    t.call(t.viewer, grant, dict(installationId=left, scopes=["documents:read"]), 403)
    t.call(actor, a, dict(policy="granted", label="Escalation"), 401, "PATCH")
    t.call(first, a + "/revoke", {}, 401)
    t.call(t.viewer, b + "/revoke", {}, 403)
    t.call(owner, a, dict(policy="granted", label="Dispatch desk"), method="PATCH")
    t.call(owner, b, dict(policy="granted", label="Collection desk"), method="PATCH")
    print("PASS  API rotation invalidated only its predecessor. Self-authorization and a different sponsor were refused.")
    collection = t.space + "/collections"
    collection += "/" + t.call(owner, collection, {"name": "Desk manuals"})["id"]
    role = t.call(owner, collection + "/roles", dict(name="Writer", create=False, edit=True))["id"]
    t.call(owner, collection + "/resources", dict(kind="pages", id=page["id"], protect=True))
    t.call(owner, collection + "/grants", dict(kind="agent", principal=left, roleId=role))
    update = dict(markdown="Use tray 2.", revision=t.call(actor, document)["revision"])
    t.call(sibling, document, update, 403, "PATCH")
    t.call(actor, document, update, method="PATCH")
    history = "/pages/" + page["id"] + "/versions"
    version = t.call(owner, history)["versions"][0]
    assert version["source"] == "api" and version["actor_id"] == left and version["edited_by"] == owner["user"]["id"]
    update = dict(markdown="Use tray 3.", revision=t.call(actor, document)["revision"])
    t.call(owner, a, dict(policy="granted", label="Dispatch desk", allowedTools=["read_document"]), method="PATCH")
    t.call(actor, document, update, 403, "PATCH")
    t.tool(first, permissions, {}, denied=True)
    assert t.call(actor, document)["markdown"] == "Use tray 2."
    t.call(owner, a, dict(policy="granted", label="Dispatch desk", allowedTools=None, reviewTools=["update_document"]), method="PATCH")
    t.call(actor, document, update, 403, "PATCH")
    t.call(owner, a, dict(policy="granted", label="Dispatch desk", reviewTools=[]), method="PATCH")
    print("PASS  Collection, approval and tool limits enforced on direct REST calls. Edit attributed to the installation.")
    with watch(t, first) as stopped, watch(t, second) as active:
        tab = t.tab("/settings?tab=mcp", height=900)
        tab.get_by_role("navigation", name="Connection options").get_by_role("link", name="Manage", exact=True).click()
        control = tab.locator("form").filter(has_text=left[:8])
        expect(control).to_be_visible()
        control.locator("select").select_option("paused")
        with tab.expect_response(lambda r: r.url.endswith(a) and r.request.method == "PATCH") as result:
            control.get_by_role("button", name="Save", exact=True).click()
        assert result.value.status == 200
        expect(tab.get_by_text("Saved access for Dispatch desk.", exact=True)).to_be_visible()
        tab.get_by_role("heading", name="Workspace agents").evaluate("e => e.scrollIntoView({block:'start'})")
        t.capture(tab, "agent-pause")
        t.tool(first, permissions, {}, status=401)
        t.call(actor, document, status=403)
        t.call(None, "/oauth/token", {**same, "refresh_token": first["refresh"]}, 400)
        t.call(owner, "/pages", dict(title="New handoff", markdown="Ready.", spaceId=t.id))
        expect_event(stopped, closed=True)
        expect_event(active)
        assert t.call(sibling, document)["markdown"] == "Use tray 2."
        print("PASS  Browser pause closed one subscription. Second subscription delivered the next edit.")
        t.call(owner, a, dict(policy="granted", label="Dispatch desk"), method="PATCH")
        with watch(t, first) as final:
            t.call(owner, a + "/revoke", {})
            t.call(owner, a + "/revoke", {})
            t.call(owner, a, dict(policy="granted", label="Reopen"), 404, "PATCH")
            t.call(owner, grant, dict(installationId=left, scopes=["documents:read"]), 403)
            t.call(actor, document, status=401)
            t.tool(first, permissions, {}, status=401)
            t.call(owner, "/pages", dict(title="Last handoff", markdown="Closed.", spaceId=t.id))
            expect_event(final, closed=True)
            expect_event(active)
        assert t.tool(second, permissions, {})["id"] == right
        assert t.call(owner, history)["versions"][0] == version
        assert {x["agent_id"] for x in t.call(owner, t.space + "/mcp/logs")["logs"]} == {left, right}
        tab.reload()
        past = tab.get_by_text("Revoked installations (1)", exact=True)
        past.click()
        expect(tab.get_by_text("Dispatch desk · Sam", exact=False)).to_be_visible()
        tab.get_by_role("heading", name="Workspace agents").evaluate("e => e.scrollIntoView({block:'start'})")
        t.capture(tab, "agent-revoke")
        tab.close()
    print("PASS  Terminal revocation closed the resumed stream and preserved history. Sibling remained live.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw, "Parcel desk")
        try:
            test(trial)
        finally:
            trial.close()
