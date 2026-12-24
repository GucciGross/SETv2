"""Real H5P draft and asset transfer between synthetic workspaces."""
from io import BytesIO
import json
import re
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import expect, sync_playwright
from session import Trial, key


def button(tab, label):
    return tab.get_by_role("button", name=label, exact=True).first


def upload(data):
    return dict(name="practice.zip", mimeType="application/zip", buffer=data)


def change(data, mutate):
    with ZipFile(BytesIO(data)) as archive:
        entries = {name: archive.read(name) for name in archive.namelist()}
    manifest = json.loads(entries["course.json"])
    mutate(manifest, entries)
    entries["course.json"] = json.dumps(manifest).encode()
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as bundle:
        for path, contents in entries.items():
            bundle.writestr(path, contents)
    return stream.getvalue()


def transfer(t):
    user = t.owner
    source = t.space
    def create(name):
        space = "/spaces/" + t.call(user, "/spaces", {"name": name})["space"]["id"]
        t.call(user, space + "/invite", dict(email=t.viewer["user"]["email"], role="viewer"))
        return space

    target = create("New parcel desk")
    legacy = create("Lessons only")
    for space in (source, target, legacy):
        t.call(user, space + "/settings", dict(settings=dict(surfaces=dict(paths=True))), method="PATCH")
    data = dict(title="Parcel pickup", description="Counter handoff", requestId=key(), lessons=[
        dict(title="Sort the returns", markdown="Scan the barcode. Put the parcel in the green tray.",
             recall=dict(question="Which tray?", answer="The green tray.")),
        dict(title="Record the count", markdown="Record the count at the front desk.",
             recall=dict(question="Which desk?", answer="The front desk."))])
    original = t.call(user, source + "/training/import", data)["path"]
    course = "/v1" + source + "/courses/" + original["id"]
    digest = t.call(user, course + "/review")["digest"]
    edition = t.call(user, course + "/editions", dict(digest=digest))["edition"]["id"]
    endpoint = source + "/training/paths/" + original["id"] + "/editions/" + edition + "/package"
    activity = t.call(user, source + "/h5p/from-training", dict(pathId=original["id"], requestId=key(),
                      title="Return labels", type="cards"))["activity"]["id"]
    path = "/h5p/activities/" + activity
    t.call(user, path + "/placements", dict(kind="page", id=original["items"][0]["pageId"]), method="PUT")
    t.call(t.viewer, endpoint + "?version=2", status=403)
    t.call(t.other, endpoint + "?version=2", status=404)
    first = t.call(user, endpoint + "?version=2")
    assert not first["issues"], first["issues"]
    print("PASS  Author can review live practice attachments. Viewer and outsider denied.")
    chart = t.browser.new_page(viewport=dict(width=420, height=170))
    chart.set_content("""<style>body{margin:0;background:#f5f7fb;display:flex;align-items:center;height:170px;
        justify-content:center;gap:25px;font:700 18px Arial;color:#253547}div{width:150px;height:74px;border-radius:9px;
        border:4px solid #418563;background:#bce8cb;display:grid;place-items:center;box-shadow:0 10px #367557}
        div:last-child{background:#f2c5bc;border-color:#b05244;box-shadow:0 10px #a64132}</style>
        <div>Returns</div><div>Hold</div>""")
    png = chart.screenshot()
    chart.close()
    tab = t.tab("/h5p/" + activity + "?preview=1")
    button(tab, "Edit").press("Enter")
    native = tab.get_by_role("region", name="Native H5P editor")
    expect(native.locator("input[type=text]").first).to_be_visible(timeout=20000)
    with tab.expect_file_chooser() as chooser:
        native.locator(".file a.add").first.press("Enter")
    chooser.value.set_files(dict(name="trays.png", mimeType="image/png", buffer=png))
    expect(native.locator(".file .thumbnail img").first).to_be_visible()
    with tab.expect_response(lambda r: r.url.endswith(path + "/draft")) as saved:
        button(native, "Save draft").press("Enter")
    assert saved.value.status == 200 and saved.value.json()["activity"]["draftRevision"] == 2
    tab.close()
    t.call(user, endpoint + "?version=2&review=" + first["review"], status=409)
    t.call(user, path + "/publish", dict(expectedRevision=2))
    print("PASS  Native author saved an illustration. Earlier export review was rejected after the draft changed.")
    author = t.tab("/paths", height=1020)
    button(author, "Text editions").click()
    button(author, "Include practice drafts").click()
    review = author.get_by_role("region", name="Practice transfer")
    expect(review.get_by_text("Whole path · Lesson 1", exact=True)).to_be_visible(timeout=15000)
    expect(button(review, "Download author ZIP")).to_be_disabled()
    review.get_by_text("Required libraries", exact=False).first.click()
    review.get_by_role("checkbox").check()
    review.evaluate("e => e.scrollIntoView({block:'center'})")
    t.capture(author, "package-export")
    with author.expect_download() as download:
        button(review, "Download author ZIP").click()
    data = download.value.path().read_bytes()
    author.close()
    with ZipFile(BytesIO(data)) as z:
        manifest = json.loads(z.read("course.json"))
        assert manifest["format"] == "set-course-bundle/2" and len(manifest["activities"]) == 1
        assert len(manifest["assets"]) == 1
        asset = "media/" + manifest["assets"][0]["id"]
        assert set(z.namelist()) == {"course.json", asset} and z.read(asset) == png
        raw = z.read("course.json")
        assert b"The green tray" in raw and not re.search(
            rb"/api/|assignees|receipts|access_epoch|published_revision|[a-f0-9]{8}-[a-f0-9-]{27,}|@example\.test|attempts|approvals", raw)
    old = t.call(t.viewer, endpoint, raw=True)
    with ZipFile(BytesIO(old)) as z:
        assert json.loads(z.read("course.json"))["format"] == "set-course-bundle/1"
    plain = t.call(user, legacy + "/training/preview", upload=upload(old))
    assert "practice" not in plain
    plain.pop("warnings")
    assert t.call(user, legacy + "/training/import", {**plain, "requestId": key()})["path"]["title"] == "Parcel pickup"
    assert not t.call(user, legacy + "/h5p/activities")["activities"]
    print("PASS  Legacy ZIP imported unchanged. Version 2 contains a manifest and a single verified PNG, with no scripts or records.")
    preview = target + "/training/preview"
    def commit(review):
        return target + "/training/import-package?version=2&requestId=" + key() + "&review=" + review

    t.call(t.viewer, preview, status=403, upload=upload(data))
    broken = change(data, lambda m, files: files.update({asset: png[:-1] + b"x"}))
    t.call(user, preview, status=400, upload=upload(broken))
    code = change(data, lambda m, files: files.update({"H5P.Example-1.0/example.js": b"// fixture"}))
    t.call(user, preview, status=400, upload=upload(code))
    missing = change(data, lambda m, files: m["activities"][0]["dependencies"].append(
        dict(machineName="H5P.AbsentFixture", majorVersion=1, minorVersion=0)))
    check = t.call(user, preview, upload=upload(missing))["practice"]
    assert any("H5P.AbsentFixture" in issue for issue in check["issues"])
    t.call(user, commit(check["review"]), status=400, upload=upload(missing))
    t.call(user, commit(check["review"]), status=409, upload=upload(data))
    t.call(t.viewer, commit(check["review"]), status=403, upload=upload(missing))
    assert not t.call(user, target + "/paths")["paths"] and not t.call(user, target + "/h5p/activities")["activities"]
    print("PASS  Corrupt media, executable entry, missing dependency, changed bytes and unauthorized import created no records.")
    t.id = target.split("/")[-1]
    def open_review(contents):
        tab = t.tab("/paths", height=1000)
        button(tab, "Import training").click()
        form = tab.get_by_role("form", name="Import training")
        form.get_by_label("Training document", exact=True).set_input_files(upload(contents))
        button(form, "Preview lessons").click()
        region = tab.get_by_role("region", name="Practice transfer")
        expect(region).to_be_visible(timeout=20000)
        expect(button(region, "Import path and drafts")).to_be_disabled()
        return tab, region
    tab, region = open_review(missing)
    expect(region.get_by_role("alert")).to_contain_text("H5P.AbsentFixture")
    t.capture(tab, "package-library")
    tab.close()
    tab, region = open_review(data)
    tab.get_by_text("Lesson 1 · Sort the returns", exact=True).click()
    expect(tab.get_by_text("Scan the barcode.", exact=False).first).to_be_visible()
    region.get_by_role("checkbox").check()
    t.capture(tab, "package-import")
    with tab.expect_response(lambda r: "/training/import-package?" in r.url) as response:
        button(region, "Import path and drafts").click()
    imported = response.value.json()
    assert response.value.status == 200, imported.get("error")
    assert imported["practiceDrafts"] == 1
    dest = imported["path"]
    assert dest["id"] != original["id"] and not dest["assignees"]
    address = response.value.url.split("/api")[1]
    assert t.call(user, address, upload=upload(data))["path"]["id"] == dest["id"]
    tab.close()
    listing = target + "/h5p/activities"
    rows = t.call(user, listing)["activities"]
    assert len(rows) == 1
    copied = rows[0]
    assert copied["id"] != activity and copied["draftRevision"] == 1 and copied["publishedRevision"] is None
    for kind, ref in [("path", dest["id"]), ("page", dest["items"][0]["pageId"])]:
        assert t.call(user, listing + "?kind=" + kind + "&parentId=" + ref)["activities"][0]["id"] == copied["id"]
    assert not t.call(user, listing + "?kind=page&parentId=" + dest["items"][1]["pageId"])["activities"]
    assert not t.call(t.viewer, listing)["activities"]
    t.call(t.viewer, "/h5p/activities/" + copied["id"], status=404)
    print("PASS  One independent unpublished activity after retry, on the path and correct lesson. No preview for viewers.")
    play = t.tab("/h5p/" + copied["id"] + "?preview=1")
    frame = play.frame_locator('iframe[title^="Play "]')
    expect(frame.get_by_text("Which tray?", exact=True).first).to_be_visible(timeout=20000)
    expect(frame.locator("img").first).to_have_js_property("naturalWidth", 420)
    t.capture(play, "package-player")
    frame.locator(".h5p-dialogcards-turn").first.press("Enter")
    expect(frame.get_by_text("The green tray.", exact=True).first).to_be_visible()
    button(play, "Edit").click()
    expect(play.get_by_role("region", name="Native H5P editor").locator("input[type=text]").first).to_be_visible(timeout=20000)
    play.close()
    print("PASS  Imported dialog card loaded the original PNG, turned to its answer and reopened in the native editor.")


def generated(t):
    source, owner = t.space, t.owner
    dest = "/spaces/" + t.call(owner, "/spaces", {"name": "New collection"})["space"]["id"]
    t.call(owner, dest + "/settings", dict(settings=dict(surfaces=dict(paths=True))), method="PATCH")
    material = [
        ("Closing procedure", "1. Count the returned books.\n2. Scan each barcode.\n3. Sort books by shelf.\n4. Park the cart by the desk.", "What do you scan?", "Each barcode."),
        ("Return slips", "Put all return slips in the green tray.", "Where do return slips go?", "The green tray."),
        ("Handover log", "Write the cart count in the handover log.", "What goes in the handover log?", "The cart count.")]
    lessons = [dict(title=a, markdown=b, recall=dict(question=c, answer=d)) for a, b, c, d in material]
    path = t.call(owner, source + "/training/import", dict(title="Library desk", requestId=key(), lessons=lessons))["path"]
    for name in ("sequence", "cards", "blanks", "quiz", "roleplay", "mistake", "branching"):
        t.call(owner, source + "/h5p/from-training", dict(pathId=path["id"], type=name, requestId=key()))
    course = "/v1" + source + "/courses/" + path["id"]
    review = t.call(owner, course + "/review")
    ed = t.call(owner, course + "/editions", dict(digest=review["digest"]))["edition"]["id"]
    url = source + "/training/paths/" + path["id"] + "/editions/" + ed + "/package?version=2"
    summary = t.call(owner, url)
    assert not summary["issues"], summary["issues"]
    data = t.call(owner, url + "&review=" + summary["review"], raw=True)
    check = t.call(owner, dest + "/training/preview", upload=upload(data))["practice"]
    assert check["activities"] == summary["activities"] and not check["issues"]
    url = dest + "/training/import-package?version=2&requestId=" + key() + "&review=" + check["review"]
    assert t.call(owner, url, upload=upload(data))["practiceDrafts"] == 7
    rows = t.call(owner, dest + "/h5p/activities")["activities"]
    assert len(rows) == 7 and all(not a["publishedRevision"] for a in rows)
    print("PASS  All seven generated practice formats transferred together as unpublished drafts.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        trial = Trial(pw)
        try:
            transfer(trial)
            generated(trial)
        finally:
            trial.close()
