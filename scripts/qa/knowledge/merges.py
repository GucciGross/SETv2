"""Synthetic owner decisions on ten standalone documents in a disposable SET."""
from playwright.sync_api import expect, sync_playwright
from session import Trial, key


def run(t):
    owner = t.owner
    agent = t.agent("Desk editor")
    route = t.space + "/merges"
    diagram = t.browser.new_page(viewport=dict(width=440, height=90))
    diagram.set_content("""<style>body{margin:0;display:flex;align-items:center;height:90px;background:#f4f6f7;
      font:16px Arial}div{display:grid;place-items:center;margin:0 14px;width:165px;height:55px;color:#3e4a50;
      border:2px solid #8d989e;border-radius:6px}div:last-child{background:#d6f3df;color:#16492d;
      border:3px double #2c8352}b{font-size:24px;color:#637077}</style>
      <div>Scan counter</div><b>→</b><div>Green tray</div>""")
    upload = dict(name="tray.png", mimeType="image/png", buffer=diagram.screenshot())
    diagram.close()
    image = t.call(owner, t.space + "/files", upload=upload)["files"][0]["id"]
    photo = f"![Tray diagram](/api/files/{image})"
    entries = [
        ("Morning shift", "Sorting", "Use the green tray."),
        ("Evening shift", "Sorting", "Use the red tray."),
        ("Reception", "Access", "Scan the badge."),
        ("Loading bay", "Access", "Do not scan the badge."),
        ("Counter guide", "Tray diagram", photo),
        ("Floor plan", "Tray diagram", photo),
        ("Friday hours", "Collection time", "| Day | Time |\n| --- | --- |\n| Friday | 17:00 |"),
        ("Packing guide", "Packing", "Seal the envelope."),
        ("Returns guide", "Returns", "Keep the receipt."),
        ("Desk log", "Close of shift", "File the checklist."),
    ]
    pages = [t.call(owner, "/pages", dict(spaceId=t.id, title=name, markdown=f"## {heading}\n\n{text}"))["page"]
             for name, heading, text in entries]
    draft = "\n\n".join(p["markdown"] for i, p in enumerate(pages) if i not in (1, 3))

    def patch(p, **edit):
        return t.call(owner, "/pages/" + p["id"], dict(**edit, requestId=key(), baseId=p["history_id"]),
                      method="PATCH")["page"]

    def keep_sources():
        ids = [p["id"] for p in pages]
        assert sorted(p["id"] for p in t.call(owner, t.space + "/pages")["pages"]) == sorted(ids)

    def propose(title, text=draft):
        sources = [dict(id=p["id"], revision=p["revision"], baseId=p["history_id"]) for p in pages]
        args = dict(title=title, requestId=key(), sources=sources, markdown=text,
                    explanation="I kept the morning sorting rule and the reception sign-in step. Both guides use the same tray diagram.")
        result = t.tool(agent, "propose_page_merge", args)
        assert result == t.tool(agent, "propose_page_merge", args)
        assert result["state"] == "pending"
        path = route + "/" + result["id"]
        review = t.call(owner, path)["review"]
        keep_sources()
        return path, review

    def approve(path, review, status=200):
        choices = [c["kept"] for c in review["conflicts"] if c["kept"]]
        return t.call(owner, path, dict(state="approved", digest=review["digest"], choices=choices), status)

    # A valid Markdown projection cannot make an unknown editor node safe.
    p = pages[7]
    pages[7] = patch(p, content=dict(type="doc", content=[dict(type="widget")]), markdown=p["markdown"])
    path, unsupported = propose("Unsupported block")
    assert unsupported["unsupported"]
    approve(path, unsupported, 409)
    t.call(owner, path, dict(state="rejected"))
    pages[7] = patch(pages[7], content=p["content"], markdown=p["markdown"])
    for i in [6, 7]:
        doc = pages[i]["content"]
        target = doc["content"][-1]
        if i == 6:
            target = target["content"][1]["content"][0]["content"][0]
        target["content"][0]["marks"] = [{"type": "underline"}]
        pages[i] = patch(pages[i], content=doc, markdown=pages[i]["markdown"])
    path, incomplete = propose("Missing table", draft.replace(entries[6][-1], "See the team calendar."))
    assert any("table" in reason for reason in incomplete["blockers"])
    approve(path, incomplete, 409)
    t.call(owner, path, dict(state="rejected"))
    path, both = propose("Contradictory steps", draft + "\n\nUse the red tray.")
    assert any(c["kept"] is None for c in both["conflicts"])
    approve(path, both, 409)
    t.call(owner, path, dict(state="rejected"))
    print("PASS  Unsupported block, missing table and unresolved instruction all rejected without archiving.")
    path, old = propose("Earlier draft")
    pages[9] = patch(pages[9], title="Closing checklist")
    approve(path, old, 409)
    t.call(owner, path, dict(state="rejected"))
    path, review = propose("Parcel handoff")
    assert not review["blockers"], review["blockers"]
    assert len(review["changes"]) == 10 and len(review["conflicts"]) == 2
    assert review["repeatedImages"] == 1
    t.call(t.viewer, path, status=403)
    t.call(t.other, path, status=404)
    t.call(t.viewer, path, dict(state="approved", digest=review["digest"]), 403)
    t.call(owner, path, dict(state="approved", digest=review["digest"]), 409)
    t.call(owner, path, dict(state="approved", digest="0" * 64), 409)
    keep_sources()
    print("PASS  Source rename, stale digest, missing decisions, viewer and non-member blocked.")
    tab = t.tab("/activity", width=1370, height=1030)
    tab.get_by_text("Review merge · 10 pages → Parcel handoff").click()
    button = tab.get_by_role("button", name="Merge and move originals to Trash")
    expect(button).to_be_disabled()
    checks = tab.get_by_role("checkbox", name="I reviewed the instruction kept in the draft")
    expect(checks).to_have_count(2)
    t.capture(tab, "merge-conflicts")
    checks.nth(0).check()
    expect(button).to_be_disabled()
    checks.nth(1).check()
    expect(button).to_be_enabled()
    tab.get_by_role("button", name="Preview merged page").click()
    preview = tab.get_by_role("article", name="Merged page")
    expect(preview.locator("img")).to_have_count(1)
    expect(preview.get_by_role("heading", name="Tray diagram")).to_have_count(1)
    expect(preview.locator("td u")).to_have_text("Friday")
    expect(preview.locator("u")).to_have_count(2)
    preview.scroll_into_view_if_needed()
    expect(preview.locator("img")).to_have_js_property("naturalWidth", 440)
    preview.evaluate("el => { el.scrollTop = 0; el.scrollIntoView({block:'center'}); }")
    t.capture(tab, "merge-preview")
    button.click()
    tab.get_by_role("dialog").get_by_role("button", name="Merge pages").click()
    tab.get_by_text("Merged · 10 pages → Parcel handoff").click()
    result = approve(path, review)
    merged = t.call(owner, "/pages/" + result["pageId"])["page"]
    assert merged["content"] == review["content"] and merged["markdown"].count(image) == 1
    assert len(t.call(owner, t.space + "/pages")["pages"]) == 1
    assert "red tray" not in merged["markdown"] and "Do not scan" not in merged["markdown"]
    tab.get_by_role("button", name="Undo merge", exact=True).click()
    tab.get_by_role("dialog").get_by_role("button", name="Undo merge", exact=True).click()
    expect(tab.get_by_text("Merged · 10 pages → Parcel handoff")).to_have_count(0)
    t.call(owner, path, dict(state="undone"))
    keep_sources()
    assert all(t.call(owner, "/pages/" + p["id"])["page"]["content"] == p["content"] for p in pages)
    tab.close()
    print("PASS  Owner reviewed both choices, approved once, preserved rich table and image, undid ten pages.")
    pages[:] = [t.call(owner, "/pages/" + p["id"])["page"] for p in pages]
    path, current = propose("Reviewed handoff")
    merged_id = approve(path, current)["pageId"]
    live = t.call(owner, "/pages/" + merged_id)["page"]
    patch(live, title="Subsequent edit")
    t.call(owner, path, dict(state="undone"), 409)
    assert t.call(owner, "/pages/" + merged_id)["page"]["title"] == "Subsequent edit"
    print("PASS  Undo blocked after later edit. Latest page remains available.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw)
        run(trial)
        trial.close()
