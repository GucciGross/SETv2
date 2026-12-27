"""Exercise workspace writes against a disposable stack, including ambiguous responses."""
from copy import deepcopy
from io import BytesIO
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from session import Trial


def button(root, name):
    return root.get_by_role("button", name=name, exact=True)


def pages(t):
    tab = t.tab("/pages", width=390, height=844)
    main = tab.locator("[data-scroll-root]")
    created = []

    def lose_first_response(route):
        response = route.fetch(max_redirects=0)
        assert response.ok
        created.append((route.request.post_data_json["requestId"], response.json()["page"]["id"]))
        if len(created) == 1:
            route.fulfill(status=503, json={})
        else:
            route.fulfill(response=response)

    tab.route("**/api/pages", lose_first_response)
    button(main, "New page").click()
    button(tab.get_by_role("dialog"), "Retry").press("Enter")
    title = main.get_by_role("textbox", name="Page title", exact=True)
    body = main.get_by_role("textbox", name="Page content", exact=True)
    expect(title).to_be_focused()
    assert len(created) == 2 and created[0] == created[1]
    parent = created[0][1]
    tab.keyboard.type("Press notes")
    title.press("Enter")
    expect(body).to_be_focused()
    with tab.expect_response(lambda r: r.url.endswith("/pages/" + parent) and r.request.method == "PATCH"
                             and r.request.post_data_json.get("markdown") == "**Proof on cotton sheets.**") as edit:
        tab.keyboard.insert_text("Proof on cotton sheets.")
        body.press("Control+a")
        body.press("Control+b")
        expect(body.locator("strong")).to_have_text("Proof on cotton sheets.")
    assert edit.value.ok
    # A live refresh can replace the acknowledgement with the updated date.
    status = main.get_by_text("Saved", exact=True).or_(main.locator("[data-reading-page] header time[datetime]"))
    expect(status).to_be_visible()
    assert t.call(t.viewer, "/pages/" + parent)["page"]["markdown"] == "**Proof on cotton sheets.**"
    tab.reload()
    expect(title).to_have_value("Press notes")
    expect(body.locator("strong")).to_have_text("Proof on cotton sheets.")
    tab.close()
    print("PASS  Recovered the committed page after response loss. Keyboard title and rich text survived reload.")

    child = t.call(t.owner, "/pages", dict(spaceId=t.id, title="Proof run", parentId=parent,
                   markdown="\n\n".join(f"Sheet {i}. Check both margins before moving the guides." for i in range(48))))["page"]
    for width, height in [(1366, 850), (390, 844)]:
        tab = t.tab("/page/" + child["id"], width=width, height=height)
        main = tab.locator("[data-scroll-root]")
        button(main, "Add activity").wait_for()
        paper = main.locator("[data-reading-page]")
        paper.evaluate("e => e.scrollTop = e.scrollHeight")
        expect(main.get_by_text("Comments", exact=True)).to_be_in_viewport()
        # Attempt to scroll the outer container as well, like a second wheel movement at the bottom.
        assert main.evaluate("e => { e.scrollTop = e.scrollHeight; return e.scrollTop === 0 }")
        t.capture(tab, "end-of-page-" + str(width))
        tab.close()
    print("PASS  Desktop and phone keep the last comment in view at the end of a long page.")

    tab = t.tab("/pages", width=390, height=844)
    main = tab.locator("[data-scroll-root]")
    main.get_by_role("searchbox", name="Filter pages").fill("Proof run")
    button(main, "Actions for Proof run").press("Enter")
    button(tab.get_by_role("dialog", name="Proof run"), "Move to trash").click()
    button(tab.get_by_role("dialog", name="Move"), "Move to trash").click()
    row = main.get_by_role("link", name="Proof run", exact=True)
    expect(row).to_have_count(0)
    path = "/pages/" + child["id"]
    t.call(t.viewer, path + "/restore", dict(keepParent=True), 403)
    button(main, "Tools").click()
    button(main, "Trash").click()
    button(tab.get_by_role("dialog"), "Restore Proof run").press("Enter")
    expect(tab.get_by_text("Trash is empty.")).to_be_visible()
    tab.keyboard.press("Escape")
    expect(row).to_have_count(1)
    t.call(t.owner, path + "/restore", {})
    assert t.call(t.owner, path)["page"]["parent_id"] == parent
    t.call(t.owner, path, method="DELETE")
    t.tool(t.agent("Proofreader"), "restore_trashed_page", dict(id=child["id"], body=dict(keepParent=True)))
    assert t.call(t.owner, path)["page"]["parent_id"] == parent
    tab.close()
    print("PASS  Browser and MCP restore kept the parent. Legacy retry did not move a live page. Viewer denied.")


def shared_task(t):
    text = dict(type="text", text="Keep dry", marks=[dict(type="underline")])
    task = dict(type="taskItem", attrs=dict(checked=False), content=[
        dict(type="paragraph", content=[dict(type="text", text="Pack the prints")])])
    original = dict(type="doc", content=[dict(type="paragraph", content=[text]), dict(type="paragraph"),
                                          dict(type="taskList", content=[task])])
    page = t.call(t.owner, "/pages", dict(spaceId=t.id, title="Dispatch"))["page"]
    path = "/pages/" + page["id"]
    t.call(t.owner, path, dict(content=original, baseId=page["history_id"]), method="PATCH")
    tab = t.tab("/tasks", width=390, height=844)
    tasks = tab.get_by_role("region", name="Shared page tasks")
    complete = button(tasks, "Complete Pack the prints on Dispatch")
    complete.press("Enter")
    undo = button(tasks, "Undo")
    expect(undo).to_be_focused()
    checked = deepcopy(original)
    checked["content"][-1]["content"][0]["attrs"]["checked"] = True
    assert t.call(t.viewer, path)["page"]["content"] == checked
    undo.press("Enter")
    expect(complete).to_be_focused()
    assert t.call(t.viewer, path)["page"]["content"] == original
    tab.close()
    print("PASS  Complete and Undo changed only the shared checkbox, including for a second reader.")


def notebooks(t):
    tab = t.tab("/notebooks", width=390, height=844)
    main = tab.locator("[data-scroll-root]")
    button(main, "New notebook").press("Enter")
    title = main.get_by_role("textbox", name="New notebook title")
    expect(title).to_be_focused()
    title.fill("Paper stock")
    title.press("Enter")
    with tab.expect_file_chooser() as choice:
        button(main, "Upload files").press("Enter")
    texts = [b"Keep the glassine flat.", b"Check the grain direction."]
    uploads = []

    def interrupt(route):
        uploads.append(route.request.method)
        if len(uploads) == 2:
            route.fulfill(status=503, json={})
        else:
            route.continue_()

    tab.route("**/api/notebooks/*/sources", interrupt)
    choice.value.set_files([dict(name="Stock.txt", mimeType="text/plain", buffer=text) for text in texts])
    expect(main.get_by_role("alert")).to_contain_text("Stock.txt")
    expect(button(main, "Read Stock")).to_have_count(1)
    button(main, "Retry upload").press("Enter")
    expect(button(main, "Read Stock")).to_have_count(2)
    assert uploads == ["POST"] * 3
    button(main, "Read Stock").first.click()
    expect(tab.get_by_role("dialog").locator("article")).to_contain_text(texts[0].decode())
    tab.keyboard.press("Escape")
    with ZipFile(BytesIO(t.call(t.viewer, t.space + "/export.zip", raw=True))) as archive:
        names = [name for name in archive.namelist() if name.endswith(".txt")]
        assert len(set(name.casefold() for name in names)) == 2
        assert set(archive.read(name) for name in names) == set(texts)
    print("PASS  Two same-name files kept both texts through a failed upload, retry and ZIP export.")

    button(main, "Chunks").click()
    button(main, "Edit").click()
    correction = main.get_by_role("textbox", name="Chunk 0", exact=True)
    correction.fill("Store the glassine flat.")
    button(main, "Sources").click()
    button(main, "Read Stock").last.click()
    expect(tab.get_by_role("dialog").locator("article")).to_contain_text(texts[1].decode())
    tab.keyboard.press("Escape")
    button(main, "Return to edit").click()
    expect(correction).to_have_value("Store the glassine flat.")
    tab.get_by_role("link", name="Home", exact=True).first.click()
    dialog = tab.get_by_role("dialog", name="Discard your chunk edit?")
    expect(button(dialog, "Keep editing")).to_be_focused()
    tab.keyboard.press("Escape")
    expect(correction).to_have_value("Store the glassine flat.")
    tab.route("**/api/chunks/*", lambda r: r.fulfill(status=503, json={}), times=1)
    button(main, "Save").click()
    expect(main.get_by_role("alert")).to_contain_text("Couldn’t save")
    button(main, "Save").click()
    expect(main.get_by_text("Saved. Re-embed", exact=False)).to_be_visible()
    tab.reload()
    expect(main.get_by_text("Store the glassine flat.", exact=True)).to_be_visible()
    tab.close()
    print("PASS  A correction survived checking a different source, retry and reload.")

    path = t.space + "/search?q=glassine"
    t.call(t.other, path, status=404)
    matches = t.call(t.viewer, path)["sources"]
    assert len(matches) == 1 and matches[0]["chunkId"]
    viewer = t.tab("/pages", actor=t.viewer, width=390, height=844)
    viewer.get_by_role("heading", name="Pages", exact=True).wait_for()
    viewer.keyboard.press("Control+k")
    search = viewer.get_by_role("combobox", name="Search or run a command")
    search.fill("glassine")
    expect(viewer.get_by_role("option").filter(has_text="Passage in Paper stock")).to_be_visible()
    search.press("Enter")
    expect(viewer.get_by_text("Linked passage", exact=True)).to_be_visible()
    expect(viewer.get_by_text("Store the glassine flat.", exact=True)).to_be_visible()
    expect(button(viewer, "Edit")).to_have_count(0)
    viewer.close()
    print("PASS  Search opened the edited passage for a viewer. Nonmember denied.")


def database(t):
    columns = [dict(id="title", name="Job", type="text"), dict(id="copies", name="Copies", type="number")]
    db = t.call(t.owner, "/databases", dict(spaceId=t.id, name="Print schedule", columns=columns))["database"]
    path = "/databases/" + db["id"]
    row = t.call(t.owner, path + "/rows", dict(cells=dict(title="Postcards", copies=120), createPage=False))["row"]
    endpoint = "/rows/" + row["id"]
    tab = t.tab("/db/" + db["id"])
    cell = tab.get_by_role("spinbutton", name="Copies for Postcards")
    cell.fill("244.25")
    cell.press("Escape")
    expect(cell).to_have_value("120")
    tab.route("**/api" + endpoint, lambda r: r.fulfill(status=503, json={}), times=1)
    cell.fill("244.25")
    cell.press("Enter")
    retry = button(tab, "Retry save")
    expect(retry).to_be_visible()
    assert t.call(t.viewer, path)["rows"][0]["cells"]["copies"] == 120
    with tab.expect_response("**/api" + endpoint) as saved:
        retry.click()
    assert saved.value.ok
    t.call(t.viewer, endpoint, dict(cells=dict(copies=2)), 403, "PATCH")
    assert t.call(t.viewer, path)["rows"][0]["cells"]["copies"] == 244.25
    tab.close()
    print("PASS  Cancel and failed save kept the original number. Retry committed the decimal. Viewer write denied.")


def authoring(t):
    tab = t.tab("/h5p", width=390, height=844)
    button(tab, "Create activity").click()
    editor = tab.get_by_role("region", name="Native H5P editor")
    picker = editor.get_by_role("combobox", name="Content type")
    picker.wait_for()
    save = button(editor, "Save draft")
    expect(save).to_have_count(0)
    picker.select_option(label="True/False Question")
    title = editor.locator("input[type=text]").first
    title.wait_for()
    expect(save).to_have_count(1)
    save.click()
    expect(title).to_be_focused()
    title.fill("Proofing before trimming")
    editor.locator("[id^=field-question-][contenteditable]").first.click()
    editor.locator(".ck-editor__editable").first.press_sequentially("Check the proof before trimming.")
    icons = editor.locator(".ck-toolbar svg")
    assert icons.evaluate_all("els => els.length > 0 && els.every(el => el.clientHeight < 30)")
    editor.get_by_role("radio", name="True").check()
    tab.route("**/api/h5p/activities/*/draft", lambda r: r.fulfill(
        status=503, json={"error": "Temporary interruption"}), times=1)
    save.click()
    expect(editor.get_by_text("Temporary interruption", exact=False)).to_be_visible()
    expect(title).to_have_value("Proofing before trimming")
    save.press("Enter")
    expect(tab.get_by_text("Draft saved.", exact=True)).to_be_visible()
    tab.reload()
    expect(title).to_have_value("Proofing before trimming", timeout=20000)
    t.capture(tab, "activity-draft")
    tab.close()
    print("PASS  Native authoring had one Save action, focused the missing title and kept the draft through retry.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw, "Sample bindery")
        try:
            pages(trial)
            shared_task(trial)
            notebooks(trial)
            database(trial)
            authoring(trial)
        finally:
            trial.close()
