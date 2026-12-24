"""Offline change replay against a disposable workspace with no providers."""
import base64
from playwright.sync_api import expect, sync_playwright
from agents import watch
from session import Trial, key

SYNC = "sync_knowledge_changes"


def run(t):
    reader = t.agent("Records desk", scope="mcp:read")
    writer = t.agent("Counter desk")
    rid = t.tool(reader, "get_agent_permissions", {})["id"]
    owner = t.owner
    access = t.space + "/mcp/agents/" + rid
    links = t.space + "/memory-links"
    link = links + "/" + t.call(owner, links, dict(name="Evening notes", mode="browser", provider="markdown"))["id"]

    def exchange(command):
        return t.call(owner, link + "/sync", dict(root="1" * 64, command=command))

    assert exchange(dict(op="list"))["entries"] == []
    exchange(dict(op="put", key="2" * 64, expected=None, title="Locker count", markdown="Private note."))
    exchange(dict(op="report", issues=[]))
    success = t.call(owner, links)["links"][0]
    assert success["syncedAt"] and not success["agents"] and not success["managed"]
    issue = dict(op="report", issues=[dict(key="2" * 64, reason="conflict")])
    exchange(issue)
    exchange(issue)
    failure = t.call(owner, links)["links"][0]
    assert failure["syncedAt"] == success["syncedAt"] and len(failure["issues"]) == 1
    tab = t.tab("/settings?tab=mcp&connect=sources&showMemory=1")
    tab.get_by_text("Review 1 issue", exact=False).click()
    expect(tab.get_by_text("Locker count · conflict")).to_be_visible()
    t.capture(tab, "connector-conflict")
    tab.close()
    exchange(dict(op="report", issues=[]))
    assert not t.call(owner, links)["links"][0]["issues"]
    assert t.tool(reader, SYNC, {})["events"] == []
    print("PASS  Private notes excluded by default. Conflicts preserved the prior successful timestamp.")
    def create(title):
        return t.tool(writer, "create_document", dict(body=dict(title=title, markdown="Use tray A.", requestId=key())))

    first, second = create("Morning"), create("Closing")
    with watch(t, reader):
        initial = t.tool(reader, SYNC, {})
        assert [x["resourceId"] for x in initial["events"]] == [first["id"], second["id"]]
        position = t.tool(reader, SYNC, dict(cursor=initial["cursor"], confirm=dict(conflicts=[])))
        assert not position["events"]
    # No reader stream while a second installation changes the workspace.
    edit = dict(documentId=first["id"], body=dict(markdown="Use tray B.", revision=first["revision"],
                baseId=first["history_id"], requestId=key()))
    changed = t.tool(writer, "update_document", edit)
    assert t.tool(writer, "update_document", edit) == changed
    t.tool(writer, "update_page_properties", dict(ref=first["id"], title="Opening",
           baseId=changed["history_id"], requestId=key()))
    t.tool(writer, "trash_page", dict(id=second["id"]))
    sample = b"Use tray B."
    file = t.tool(writer, "upload_workspace_file", dict(name="Tray.txt", requestId=key(),
                  base64=base64.b64encode(sample).decode()))["file"]
    assert not t.tool(writer, SYNC, {})["events"], "An installation should not get its own writes back"
    request = dict(cursor=position["cursor"], limit=2)
    t.tool(writer, SYNC, request, denied=True)
    t.tool(reader, SYNC, dict(cursor="bad-cursor"), denied=True)
    t.tool(reader, SYNC, dict(cursor=position["cursor"], confirm=dict(conflicts=[key()])), denied=True)
    one = t.tool(reader, SYNC, request)
    assert one["more"] and [e["operation"] for e in one["events"]] == ["edit", "rename"]
    late = create("Next shift")
    two = t.tool(reader, SYNC, dict(cursor=one["cursor"]))
    assert not two["more"] and [e["operation"] for e in two["events"]] == ["delete", "create"]
    assert two["events"][0]["resourceId"] == second["id"]
    assert two["events"][1]["fileId"] == file["id"]
    changes = one["events"] + two["events"]
    cache = {first["id"]: first, second["id"]: second}
    seen = set()
    for _ in range(2):
        batch = t.tool(reader, SYNC, request)
        page = t.tool(reader, SYNC, dict(cursor=batch["cursor"], limit=2))
        assert batch["events"] + page["events"] == changes
        for e in batch["events"] + page["events"]:
            if e["eventId"] in seen:
                continue
            seen.add(e["eventId"])
            ref = e["resourceId"]
            if e["operation"] == "delete":
                cache.pop(ref)
            elif e["kind"] == "page":
                cache[ref] = t.tool(reader, "read_page", dict(ref=ref))
            else:
                cache[ref] = t.tool(reader, "read_workspace_file", dict(fileId=e["fileId"]))
    assert len(seen) == 4 and set(cache) == {first["id"], file["id"]}
    assert cache[first["id"]]["title"] == "Opening" and cache[first["id"]]["markdown"] == "Use tray B."
    assert base64.b64decode(cache[file["id"]]["base64"]) == sample and len(t.call(owner, t.space + "/files")["files"]) == 1
    failed = dict(cursor=two["cursor"], confirm=dict(conflicts=[changes[1]["eventId"]]))
    for _ in range(2):
        result = t.tool(reader, SYNC, failed)
        assert result["conflicts"] == failed["confirm"]["conflicts"]
        assert [e["resourceId"] for e in result["events"]] == [late["id"]]
    print("PASS  Replayed twice with four stable event IDs, an edit, rename, deletion and one unchanged file. No echo.")
    tab = t.tab("/settings?tab=mcp&connect=manage")
    form = tab.locator("form").filter(has_text=rid[:8])
    expect(form.get_by_text("1 conflict", exact=False)).to_be_visible()
    tab.get_by_role("heading", name="Workspace agents").evaluate("e => e.scrollIntoView({block:'start'})")
    t.capture(tab, "connector-replay")
    tab.close()
    clear = t.tool(reader, SYNC, dict(cursor=result["cursor"], confirm=dict(conflicts=[])))
    assert clear["conflicts"] == [] and clear["events"] == []
    # Changing authorized sources invalidates the old view. Start a fresh, scoped one.
    t.call(owner, link, {"agents": True}, method="PATCH")
    t.tool(reader, SYNC, dict(cursor=clear["cursor"]), denied=True)
    private = t.tool(reader, SYNC, {})
    assert sum(e["kind"] == "memory" for e in private["events"]) == 1
    assert "Private note" not in str(private)
    t.call(owner, link, {"agents": False}, method="PATCH")
    t.tool(reader, SYNC, dict(cursor=private["cursor"]), denied=True)
    assert all(e["kind"] != "memory" for e in t.tool(reader, SYNC, {})["events"])
    collection = t.space + "/collections"
    collection += "/" + t.call(owner, collection, {"name": "Desk rules"})["id"]
    role = t.call(owner, collection + "/roles", dict(name="Observer", create=False, edit=False))["id"]
    t.call(owner, collection + "/notes", dict(id=key(), title="Private rule", markdown="Test", revision=0))
    assert all(e["kind"] != "collection" for e in t.tool(reader, SYNC, {})["events"])
    set_role = dict(kind="agent", principal=rid, roleId=role)
    t.call(owner, collection + "/grants", set_role)
    scoped = t.tool(reader, SYNC, {})
    assert sum(e["kind"] == "collection" for e in scoped["events"]) == 1
    t.call(owner, collection + "/grants", {**set_role, "roleId": None})
    t.tool(reader, SYNC, dict(cursor=scoped["cursor"]), denied=True)
    t.call(owner, access, dict(policy="observe", label="Records", allowedTools=[SYNC, "read_page"]), method="PATCH")
    t.tool(reader, SYNC, request, denied=True)
    restricted = t.tool(reader, SYNC, {})
    assert all(e["kind"] == "page" for e in restricted["events"])
    t.call(owner, access + "/revoke", {})
    t.tool(reader, SYNC, dict(cursor=restricted["cursor"]), status=401)
    print("PASS  Conflict cleared. Invalid, copied, outdated and revoked cursors refused. Collection and note opt-ins rechecked.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw)
        try:
            run(trial)
        finally:
            trial.close()
