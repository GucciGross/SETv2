"""Rich edits, conflicting writes and immutable attachment history."""
from playwright.sync_api import expect, sync_playwright
from session import Trial, key


def revisions(t):
    owner = t.owner
    create = dict(spaceId=t.id, title="Parcel pickup", markdown="Use the green tray.", requestId=key())
    start = t.call(owner, "/pages", create)["page"]
    assert t.call(owner, "/pages", create)["page"]["id"] == start["id"]
    t.call(owner, "/pages", {**create, "title": "Different"}, 409)
    path = "/pages/" + start["id"]
    rich = dict(type="doc", content=[dict(type="paragraph", content=[
        dict(type="text", text="Use the "), dict(type="text", text="green tray", marks=[{"type": "underline"}]),
        dict(type="text", text=".")])])
    edit = dict(markdown=start["markdown"], content=rich, baseId=start["history_id"], requestId=key())
    t.call(t.viewer, path, edit, 403, "PATCH")
    t.call(t.other, path, edit, 404, "PATCH")
    saved = t.call(owner, path, edit, method="PATCH")["page"]
    assert saved["history_id"] != start["history_id"] and saved["revision"] == start["revision"]
    assert t.call(owner, path, edit, method="PATCH")["page"] == saved
    t.call(owner, path, {**edit, "title": "Conflict"}, 409, "PATCH")
    t.call(owner, path, dict(title="Stale", baseId=start["history_id"], requestId=key()), 409, "PATCH")
    listing = t.call(owner, path + "/versions")["versions"]
    assert len(listing) == 1
    v = listing[0]
    assert v["source"] == "web" and v["retry_key"] == edit["requestId"] and v["actor_id"] == owner["user"]["id"]
    assert v["edited_by"] == v["actor_id"] and v["rich_changed"] and v["base_id"] == start["history_id"]
    version = path + "/versions/" + v["id"]
    original = t.call(owner, version)["version"]
    assert original["result_snapshot"]["content"] == rich and original["base_snapshot"]["content"] == start["content"]
    print("PASS  Rich-only edit and stale base. One entry after identical retry. Viewer and outsider denied.")
    tab = t.tab("/page/" + start["id"])
    title = tab.get_by_label("Page title", exact=True)
    expect(title).to_have_value("Parcel pickup")
    expect(tab.locator("[data-reading-body] u")).to_have_text("green tray")
    with tab.expect_response(lambda r: r.url.endswith(path) and r.request.method == "PATCH") as response:
        title.fill("Front desk pickup")
        title.press("Enter")
    assert response.value.status == 200
    tab.get_by_role("button", name="Version history", exact=True).click()
    expect(tab.get_by_text("Renamed · Front desk pickup")).to_be_visible()
    tab.get_by_text("Document edited", exact=True).click()
    expect(tab.locator("section u").filter(has_text="green tray")).to_be_visible()
    t.capture(tab, "history-page")
    tab.close()
    rename = t.call(owner, path)["page"]
    assert rename["content"] == rich
    restore = dict(requestId=key(), baseId=rename["history_id"])
    t.call(t.viewer, version + "/restore", restore, 403)
    result = t.call(owner, version + "/restore", restore)["page"]
    assert result["title"] == start["title"] and result["content"] == start["content"]
    assert t.call(owner, version + "/restore", restore)["page"] == result
    assert t.call(owner, version)["version"] == original
    assert len(t.call(owner, path + "/versions")["versions"]) == 3
    print("PASS  Browser rename and restore. Prior rich revision is byte-for-byte unchanged.")
    writer = t.tab("/page/" + start["id"])
    box = writer.get_by_role("textbox", name="Page content")
    for enabled in (True, False):
        box.click()
        box.press("Control+a")
        with writer.expect_response(lambda r: r.url.endswith(path) and r.request.method == "PATCH") as response:
            writer.get_by_role("button", name="Underline", exact=True).click()
        assert response.value.status == 200
        writer.reload()
        reader = t.tab("/page/" + start["id"], t.viewer)
        for view in [writer, reader]:
            expect(view.locator("[data-reading-body]")).to_contain_text(start["markdown"])
            expect(view.locator("[data-reading-body] u")).to_have_count(int(enabled))
        reader.close()
    writer.close()
    print("PASS  Toolbar underline added and removed without changing Markdown. Editor and viewer reloads agree.")
    documents = "/v1" + t.space + "/documents"
    page = t.call(owner, documents, dict(title="Shift log", markdown="Before."), method="POST")
    address = documents + "/" + page["id"]
    data = dict(revision=page["revision"], baseId=page["history_id"], requestId=key(), markdown="After.")
    next_page = t.call(owner, address, data, method="PATCH")
    assert t.call(owner, address, data, method="PATCH") == next_page
    agent = t.agent("Parcel assistant")
    args = dict(ref=page["id"], baseId=next_page["history_id"], requestId=key(), markdown="Signed.")
    for _ in range(2):
        t.tool(agent, "append_to_page", args)
    t.tool(agent, "append_to_page", {**args, "requestId": key()}, denied=True)
    web = "/pages/" + page["id"]
    log = t.call(owner, web + "/versions")["versions"]
    assert [x["source"] for x in log] == ["mcp", "api"], log
    assert log[0]["agent_tool"] == "append_to_page" and log[0]["agent_name"] == "Parcel assistant"
    assert log[0]["actor_id"] != log[0]["edited_by"] == owner["user"]["id"]
    assert t.call(owner, web)["page"]["markdown"].count("Signed.") == 1
    print("PASS  HTTP and OAuth MCP writes, agent identity, sponsor, duplicate append and stale retry.")
    live = t.call(owner, web)["page"]
    race = t.tab("/page/" + page["id"])
    expect(race.get_by_label("Page title", exact=True)).to_have_value("Shift log")
    responses = race.evaluate("""async ({path, baseId, keys}) => Promise.all(keys.map(async (requestId, i) => {
      const res = await fetch('/api'+path, {method:'PATCH', headers:{
        'content-type': 'application/json', authorization: 'Bearer '+localStorage.getItem('set_token')},
        body: JSON.stringify({requestId,baseId,title:'Shift '+i})});
      return res.status;
    }))""", dict(path=web, baseId=live["history_id"], keys=[key(), key()]))
    race.close()
    assert sorted(responses) == [200, 409] and len(t.call(owner, web + "/versions")["versions"]) == 3
    print("PASS  Simultaneous changes to the same base produced one revision and one conflict.")


def files(t):
    url = t.space + "/files"
    original = dict(name="Tray checklist.txt", mimeType="text/plain", buffer=b"Use the green tray.")
    revised = dict(name="Morning checklist.txt", mimeType="text/plain", buffer=b"Use the blue tray.")
    post = url + "?requestId=" + key()
    file_id = t.call(t.owner, post, upload=original)["files"][0]["id"]
    assert t.call(t.owner, post, upload=original)["files"][0]["id"] == file_id
    t.call(t.owner, post, status=409, upload=revised)
    assert len(t.call(t.owner, url)["files"]) == 1
    base = t.call(t.owner, url)["files"][0]
    path = url + "/" + file_id
    assert base["id"] == base["series_id"] == file_id
    replace = path + "/replace?baseId=" + base["history_id"] + "&requestId=" + key()
    t.call(t.viewer, replace, status=403, upload=revised)
    t.call(t.other, path + "/revisions", status=404)
    new = t.call(t.owner, replace, upload=revised)["file"]
    assert t.call(t.owner, replace, upload=revised)["file"] == new
    t.call(t.owner, replace, status=409, upload=original)
    assert new["id"] != file_id
    for file, expected in ((file_id, original), (new["id"], revised)):
        assert t.call(t.owner, "/files/" + file, raw=True) == expected["buffer"]
    versions = t.call(t.owner, path + "/revisions")["versions"]
    assert [x["file"]["id"] for x in versions] == [new["id"], file_id]
    tab = t.tab("/pages")
    tab.get_by_role("button", name="Tools", exact=True).click()
    tab.get_by_text("Search files and recordings", exact=True).click()
    tab.get_by_role("button", name="History", exact=True).click()
    expect(tab.get_by_text("Current", exact=True)).to_be_visible()
    t.capture(tab, "history-file")
    tab.get_by_role("button", name="Restore", exact=True).click()
    tab.get_by_role("dialog").get_by_role("button", name="Restore", exact=True).click()
    expect(tab.get_by_text("File version saved.")).to_be_visible()
    tab.close()
    after = t.call(t.owner, path + "/revisions")["versions"]
    assert len(after) == 3 and after[0]["operation"] == "restore" and after[0]["file"] == after[2]["file"]
    assert t.call(t.owner, url)["files"][0]["id"] == file_id
    print("PASS  Two immutable URLs and digests. Repeated replacement and browser restore yield three revisions.")


def sync(t):
    links = t.space + "/memory-links"
    link = links + "/" + t.call(t.owner, links, dict(name="Parcel notes", mode="browser", provider="markdown"))["id"]
    root = "1" * 64

    def exchange(command, status=200):
        return t.call(t.owner, link + "/sync", dict(root=root, command=command), status)

    assert not exchange({"op": "list"})["entries"]
    put = dict(op="put", key="2" * 64, expected=None, markdown="Use locker A.", title="Locker handoff", requestId=key())
    exchange(put)
    exchange(put)
    exchange({**put, "markdown": "Reuse key"}, 409)
    first = exchange({"op": "list"})["entries"][0]["current"]
    change = {**put, "markdown": "Use locker B.", "expected": first, "requestId": key()}
    exchange(change)
    exchange(change)
    exchange({**put, "expected": first, "requestId": key()}, 409)
    note = t.call(t.owner, link + "/notes")["notes"][0]["id"]
    url = t.space + "/memory-notes/" + note
    versions = url + "/revisions"
    listing = t.call(t.owner, versions)["versions"]
    assert [v["source"] for v in listing] == ["sync", "sync"]
    assert all(v["markdown"] is None for v in listing)
    earlier = versions + "?version=" + listing[-1]["id"]
    t.call(t.viewer, earlier, status=404)
    t.call(t.other, earlier, status=404)
    assert t.call(t.owner, earlier)["versions"][0]["markdown"] == put["markdown"]
    tab = t.tab("/pages?memory=" + note)
    box = tab.get_by_role("textbox", name="Markdown", exact=True)
    expect(box).to_have_value(change["markdown"])
    tab.get_by_text("Note history", exact=True).click()
    tab.get_by_role("button", name="sync", exact=False).filter(has_text="· sync").last.click()
    tab.get_by_role("button", name="Use this text").click()
    expect(box).to_have_value(put["markdown"])
    tab.get_by_role("button", name="Save note").click()
    expect(tab.get_by_text("Saved. The next sync will check the original.")).to_be_visible()
    t.capture(tab, "history-note")
    tab.close()
    assert [v["source"] for v in t.call(t.owner, versions)["versions"]] == ["web", "sync", "sync"]
    t.call(t.owner, link, method="DELETE")
    t.call(t.owner, earlier, status=404)
    print("PASS  Protected sync revisions, browser restore as a new edit and no history after disconnect.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw)
        revisions(trial)
        files(trial)
        sync(trial)
        trial.close()
