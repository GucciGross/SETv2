"""Selected stills from a synthetic canvas. No access to the real desktop or microphone."""
from base64 import b64decode, b64encode
from copy import deepcopy
from io import BytesIO
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from session import Trial, key


# Replace the picker before rendering the recorder. Each "window" is a
# detached canvas with known color blocks, never a browser/desktop stream.
FIXTURE = r"""() => {
  const fixture = window.fixture = { requests: [], tracks: [], surface:'window', stage:1 };
  Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async options => {
    if(options.audio !== false || options.video.displaySurface !== 'window') throw Error('Unexpected capture');
    fixture.requests.push(options);
    const app = document.createElement('canvas');
    app.width=640; app.height=360;
    const ctx = app.getContext('2d');
    function label(text,x,y,size,color,weight=500) {
      ctx.fillStyle=color;
      ctx.font=weight+' '+size+'px Arial';
      ctx.fillText(text,x,y);
    }
    function draw() {
      ctx.fillStyle='#eef2ef';ctx.fillRect(0,0,640,360);
      ctx.fillStyle='#273e3c';ctx.fillRect(0,0,640,72);
      label('Operator  •  DEMO-000',24,43,21,'white');
      label('Dispatch studio',30,118,25,'#113431',700);
      label('LABEL PREVIEW',30,156,14,'#57726d',700);
      ctx.fillStyle='white';ctx.fillRect(30,176,580,156);
      ctx.fillStyle='#428875';ctx.fillRect(30,176,8,156);
      label('CART  A',64,246,46,'#1f403b',700);
      label(fixture.stage===1?'Style selected':'Preview saved',64,290,20,'#4d625a');
      for(let i=0;i<36;i++){
        ctx.fillStyle='#18352d';ctx.fillRect(392+i*5,223,1+(i%3),62);
      }
    }
    draw();
    const stream=app.captureStream(12);
    const track=stream.getVideoTracks()[0], original=track.getSettings.bind(track);
    track.getSettings=()=>({...original(),displaySurface:fixture.surface});
    fixture.tracks.push(track);
    const timer=setInterval(()=>track.readyState==='live'?draw():clearInterval(timer),70);
    if(fixture.slow) await new Promise(resolve=>fixture.finish=resolve);
    return stream;
  }});
}"""


def run(t):
    owner = t.owner
    notebook = t.call(owner, t.space + "/notebooks", {"title": "Workshop examples"})["notebook"]["id"]
    base = t.space + "/skill-drafts"
    tab = t.tab("/notebooks?teach=1", width=1366, height=970)
    tab.evaluate(FIXTURE)
    dialog = tab.get_by_role("dialog", name="Human demonstration")
    saves = []
    tab.on("request", lambda r: saves.append(r) if r.method == "POST" and r.url.endswith(base + "/demonstrations") else None)

    def button(scope, text):
        return scope.get_by_role("button", name=text, exact=True)

    def setup():
        button(tab, "Record a demonstration").click()
        expect(button(dialog, "Choose window")).to_be_disabled()
        dialog.get_by_label("Save evidence with this notebook").select_option(notebook)
        dialog.get_by_label("Application", exact=True).fill("Dispatch studio")
        dialog.get_by_label("Version", exact=True).fill("3.8")
        dialog.get_by_label("Project or settings", exact=False).fill("Training desk · 100 mm labels")
        expect(button(dialog, "Choose window")).to_be_disabled()
        dialog.get_by_label("I have permission", exact=False).check()

    setup()
    tab.evaluate("fixture.surface='monitor'")
    button(dialog, "Choose window").click()
    expect(dialog.get_by_role("alert")).to_contain_text("Entire screens")
    assert tab.evaluate("fixture.tracks[0].readyState") == "ended"
    tab.evaluate("fixture.surface='window';fixture.slow=true")
    button(dialog, "Choose window").click()
    button(dialog, "Discard").click()
    tab.evaluate("fixture.finish()")
    tab.wait_for_function("fixture.tracks[1].readyState === 'ended'")
    tab.evaluate("fixture.slow=false")
    assert not saves
    setup()
    button(dialog, "Choose window").click()
    button(dialog, "Take frame").click()
    button(dialog, "Discard").click()
    assert tab.evaluate("fixture.tracks.every(t=>t.readyState==='ended')") and not saves
    print("PASS Consent, whole-screen refusal, delayed picker and discard with zero uploads.")

    setup()
    button(dialog, "Choose window").click()
    button(dialog, "Take frame").click()
    expect(dialog.get_by_role("img", name="Local frame 1")).to_be_visible()
    t.capture(tab, "demo-record")
    button(dialog, "Pause").click()
    assert tab.evaluate("fixture.tracks.every(t=>t.readyState==='ended')")
    expect(button(dialog, "Take frame")).to_have_count(0)
    tab.evaluate("fixture.stage=2")
    button(dialog, "Resume").click()
    button(dialog, "Take frame").click()
    button(dialog, "Take frame").click()
    button(dialog, "Stop").click()
    expect(dialog.get_by_text("Stopped · review before saving", exact=False)).to_be_visible()
    expect(button(dialog, "Resume")).to_have_count(0)
    expect(button(dialog, "Take frame")).to_have_count(0)
    assert tab.evaluate("fixture.tracks.every(t=>t.readyState==='ended') && fixture.requests.length===5")
    assert not saves
    print("PASS Pause ends the track. Resume reselects. Stop exposes no capture and leaves no live track.")
    for n, action, result in [(1, "Choose the label style.", "Cart A appears in the preview."),
                              (2, "Save the label preview.", "The preview status changes to saved.")]:
        part = dialog.get_by_role("region", name=f"Frame {n}", exact=True)
        select = part.get_by_role("checkbox")
        select.check()
        if n == 1:
            button(part, "Hide top fifth").click()
        else:
            image = part.get_by_role("img")
            image.scroll_into_view_if_needed()
            rect = image.bounding_box()
            # Begin inside the image, clear of the rounded corner, then drag beyond its edge.
            tab.mouse.move(rect["x"] + 8, rect["y"] + 8)
            tab.mouse.down()
            tab.mouse.move(rect["x"] + rect["width"] + 8, rect["y"] + rect["height"] * .24, steps=4)
            tab.mouse.up()
        expect(select).not_to_be_checked()
        expect(part.get_by_text("1 redacted area")).to_be_visible()
        select.check()
        part.get_by_label("Observed action").fill(action)
        part.get_by_label("Visible result").fill(result)
        part.get_by_label("Transcript excerpt").fill(f"Private spoken note {n}")
    dialog.evaluate("e=>e.scrollTop=0")
    t.capture(tab, "demo-redacted")
    dialog.get_by_label("Unobserved steps").fill("Printer selection")
    dialog.get_by_label("Suggested steps").fill("Check a sample sheet before printing.")
    dialog.get_by_label("Skill name").fill("label-preview")
    dialog.get_by_label("Goal and success criteria").fill("Save a label preview for the correct return cart.")
    save = button(dialog, "Save draft with 2 frames")
    expect(save).to_be_disabled()
    dialog.get_by_label("I reviewed the selected frames").check()
    assert not saves
    with tab.expect_response("**/skill-drafts/demonstrations") as received:
        save.click()
    response = received.value
    assert response.status == 201, response.status
    assert len(saves) == 1
    data = saves[0].post_data_json
    draft = response.json()["draft"]
    path = base + "/" + draft["id"]
    saved = t.call(owner, path + "/demonstration")
    assert saved["recorderId"] == owner["user"]["id"] and saved["recording"] == data["recording"]
    assert len(saved["recording"]["frames"]) == 2 and len(saved["recording"]["gaps"]) == 1
    ids = []
    for i, f in enumerate(saved["recording"]["frames"]):
        ids.append(f["id"])
        assert draft["plan"]["steps"][i]["evidence"][0]["sourceId"] == f["id"]
        pixels = b64decode(f["rgb"])
        assert not any(pixels[f["width"] * 37 * 3 + 60:f["width"] * 37 * 3 + 840])
        assert any(pixels[f["width"] * 90 * 3:])
    assert len(draft["plan"]["gaps"]) == 4
    print("PASS Two of three stills uploaded. Masks replaced pixels. Gap, transcript times and frame links match.")



    assert t.call(owner, base + "/demonstrations", data, 201)["draft"]["id"] == draft["id"]
    t.call(owner, base + "/demonstrations", {**data, "goal": "Another proposed output"}, 409)
    bad = deepcopy(data)
    bad["requestId"] = key()
    pixels = bytearray(b64decode(bad["recording"]["frames"][0]["rgb"]))
    pixels[0] = 255
    bad["recording"]["frames"][0]["rgb"] = b64encode(pixels).decode()
    t.call(owner, base + "/demonstrations", bad, 400)
    t.call(owner, base + "/demonstrations", {**data, "agentReport": True}, 400)
    t.call(owner, base + "/demonstrations", {**data, "notebookId": key(), "requestId": key()}, 404)
    t.call(t.viewer, base + "/demonstrations", data, 403)
    t.call(t.viewer, path, status=404)
    t.call(t.viewer, path + "/demonstration", status=404)
    t.call(t.other, path + "/demonstration", status=404)
    assert not t.call(t.viewer, base)["drafts"]
    assert len(t.call(owner, base)["drafts"]) == 1
    agent = t.agent("Unrelated assistant")
    assert not t.tool(agent, "list_skill_drafts", {})["drafts"]
    t.tool(agent, "read_skill_draft", {"draftId": draft["id"]}, denied=True)
    review = dict(acknowledgeUnverified=True, expectedHash=draft["content_hash"])
    t.call(owner, path + "/review", review, 409)
    t.call(owner, path + "/review", {**review, "reviewedFrames": ids[:1]}, 409)
    t.call(owner, path + "/export.zip", status=409)
    print("PASS Safe retry, edited payload, nonblack mask, missing notebook, viewer, other space, agent and premature review.")

    def compare(step):
        section = tab.get_by_role("region", name=f"Evidence for step {step}")
        section.locator("summary").click()
        expect(section.get_by_text(f"Private spoken note {step}")).to_be_visible()
        section.get_by_role("checkbox").check()
        return section

    def approve():
        tab.get_by_label("I reviewed the instructions", exact=False).check()
        with tab.expect_response("**/review") as ok:
            button(tab, "Approve instructions").click()
        assert ok.value.status == 200, ok.value.status
        expect(button(tab, "Download Codex skill ZIP")).to_be_visible()

    expect(tab.get_by_text("0 of 2 frames reviewed")).to_be_visible()
    compare(2)
    expect(button(tab, "Approve instructions")).to_be_disabled()
    compare(1)
    approve()
    assert t.call(owner, path)["draft"]["status"] == "approved"
    t.tool(agent, "export_skill_bundle", {"draftId": draft["id"]}, denied=True)
    bad_plan = deepcopy(draft["plan"])
    bad_plan["gaps"] = []
    t.call(owner, path + "/revisions", dict(plan=bad_plan, expectedHash=draft["content_hash"]), 400)
    button(tab, "Suggest a correction").click()
    tab.get_by_label("Proposed action").first.fill("Choose the narrow label style.")
    with tab.expect_response("**/revisions") as revised:
        button(tab, "Save correction as new draft").click()
    assert revised.value.status == 201, revised.value.status
    candidate = revised.value.json()["draft"]
    assert candidate["status"] == "draft" and candidate["parent_id"] == draft["id"]
    assert candidate["reviewed_by"] is None and candidate["reviewed_at"] is None
    assert candidate["content_hash"] != draft["content_hash"]
    assert candidate["demonstration_id"] == draft["demonstration_id"]
    revised_path = base + "/" + candidate["id"]
    t.call(owner, revised_path + "/export.zip", status=409)
    t.call(owner, revised_path + "/review", {**review, "reviewedFrames": ids}, 409)
    prior = t.call(owner, path)["draft"]
    assert prior["status"] == "approved" and prior["plan"] == draft["plan"]
    tab.reload()
    button(tab, "label-preview · revision · demonstration draft").click()
    expect(tab.get_by_text("0 of 2 frames reviewed")).to_be_visible()
    expect(button(tab, "Approve instructions")).to_be_disabled()
    first = compare(1)
    expect(first.get_by_text("Suggested correction", exact=True)).to_be_visible()
    expect(first.get_by_text("Choose the narrow label style.", exact=True)).to_be_visible()
    expect(first.get_by_text("Choose the label style.", exact=False)).to_be_visible()
    first.evaluate("e=>e.scrollIntoView({block:'center'})")
    t.capture(tab, "demo-correction")
    compare(2)
    expect(tab.get_by_text("Unobserved · Printer selection")).to_be_visible()
    expect(tab.get_by_text("Suggested only · Check a sample sheet before printing.")).to_be_visible()
    approve()
    print("PASS Corrected draft kept original evidence, cleared review and required fresh approval after reload.")
    bundle = ZipFile(BytesIO(t.call(owner, revised_path + "/export.zip", raw=True)))
    exported = b"".join(bundle.read(name) for name in bundle.namelist())
    assert b"Suggested correction" in exported and b"Printer selection" in exported
    assert b"Private spoken note" not in exported and b'"rgb"' not in exported
    assert b"NOT RUN" in exported
    t.call(owner, path, method="DELETE")
    assert t.call(owner, revised_path + "/demonstration")["recording"] == saved["recording"]
    t.call(owner, revised_path + "/revoke", {})
    t.call(owner, revised_path + "/export.zip", status=409)
    t.call(owner, revised_path, method="DELETE")
    t.call(owner, revised_path + "/demonstration", status=404)
    assert not t.call(owner, base)["drafts"]
    print("PASS Export retains labels and gaps, omits frames and transcript. Revision cleanup and revocation passed.")

with sync_playwright() as pw:
    trial = Trial(pw, "Packing workshop")
    try:
        run(trial)
    finally:
        trial.close()
