"""Labeled, local-only evidence and revocation trial for the isolated research stack."""
from pathlib import Path
from uuid import uuid4
import sys

from playwright.sync_api import sync_playwright, expect
from trial import verify, ready, sql, wait_for

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'knowledge'))
from session import Trial


def score(review):
    assert [s["ordinal"] for s in review["sources"]] == [1, 2]
    assert all(s["uri"].startswith("https://fixture.invalid/") and s["retrievedAt"] for s in review["sources"])
    expected = ["Use the green tray.", "Pack each kit in 3 minutes.", "The desk opens at 9.",
                "The desk opens at 9.", None, None]
    labels = ["supported", "conflicting", "supported", "unsupported", "unsupported", "unsupported"]
    claims = review["claims"]
    assert len(claims) == len(expected)
    found = [next((r.get("passage") for r in c["evidence"] if r["cited"]), None) for c in claims]
    assert found == expected, found
    print("PASS  Retrieval 4/4 exact passages, 2/2 missing citations with no invented text")
    assert [c["verdict"] for c in claims] == labels
    assert claims[0]["evidence"][0]["page"] == 7
    assert claims[1]["evidence"][1]["seconds"] == 72 and not claims[1]["evidence"][1]["cited"]
    print("PASS  Support 6/6 labels including an uncited contradiction and a related but insufficient source")


def check(t):
    owner, space = t.owner, t.space
    sql(f"""INSERT INTO providers(space_id,name,base_url,chat_model,embed_model,is_default)
        VALUES ('{t.id}','Trial','http://research:8000/v1','fixture','test',true);
        INSERT INTO settings(space_id,data) VALUES ('{t.id}','{{"research":{{"maxPages":2,"maxMinutes":5}}}}')
        ON CONFLICT(space_id) DO UPDATE SET data=excluded.data;""")
    agent = t.agent("Report reader")
    aid = t.tool(agent, "get_agent_permissions", {})["id"]
    args = dict(question="evidence for the parcel desk", maxPages=8, maxMinutes=15)
    t.call(t.viewer, space+"/research", args, 403)
    t.call(owner, space+"/research", {**args, "crawlUrl": "https://closed.invalid/"}, 400)
    target = space+"/collections"
    cid = t.call(owner, target, {"name": "Desk procedures"})["id"]
    target += "/"+cid
    role = t.call(owner, target+"/roles", dict(name="Readers", create=False, edit=False))["id"]
    human = dict(kind="user", principal=t.viewer["user"]["id"], roleId=role)
    installation = dict(kind="agent", principal=aid, roleId=role)

    def finish(run):
        path = "/research/"+run["id"]
        wait_for(lambda: t.call(owner, path)["run"]["status"] == "finished", "report publication")
        result = t.call(owner, path)["run"]
        assert result["progress"]["pages_budget"] == 2 and result["source_count"] == 2
        assert any(event["type"] == "blocked" and "closed.invalid" in event["message"] for event in result["log"])
        assert "token=hidden" not in str(result)
        return path, result

    first = t.call(owner, space+"/research", args)["run"]
    assert sql(f"""SELECT page_limit,extract(epoch FROM deadline-created_at)::int FROM research_jobs j
      JOIN research_runs r ON j.run_id=r.id WHERE r.id='{first["id"]}'""") == "2|300"
    path, run = finish(first)
    assert not run["notebook_id"] and not run["report_page_id"] and run["audience"] == "private"
    assert t.call(owner, target+"/notes")["notes"] == []
    assert not t.call(t.viewer, space+"/research")["runs"]
    t.call(t.viewer, path, status=404)
    t.call(None, path+"/assets/chart-1.png", status=401)
    t.tool(agent, "get_research_citations", {"id":run["id"]}, denied=True)
    score(t.call(owner, path+"/citations"))
    t.call(owner, path+"/collection", dict(collectionId=cid, revision="a"*64), 409)
    print("PASS  Private default, workspace limits, blocked destination, no automatic saves")
    paper = t.tab(path+"/paper", height=1080)
    conflict = paper.get_by_role("button", name="Pack each kit in 3 minutes", exact=False)
    conflict.click()
    expect(paper.get_by_text("Conflicting source", exact=True)).to_be_visible()
    assert paper.get_by_role("link", name="https://fixture.invalid/film").get_attribute("href").endswith("#t=72")
    assert paper.get_by_role("link", name="https://fixture.invalid/manual.pdf").get_attribute("href").endswith("#page=7")
    conflict.evaluate("el => el.scrollIntoView({block:'center'})")
    t.capture(paper, "research-claims")
    paper.close()
    editor = t.tab(path)
    editor.get_by_label("Destination collection").select_option(cid)
    editor.get_by_role("button", name="Save to collection").scroll_into_view_if_needed()
    t.capture(editor,"research-save")
    editor.get_by_role("button", name="Save to collection").click()
    expect(editor.get_by_text("Saved to a restricted collection.", exact=False)).to_be_visible()
    note = t.call(owner, path+"/collection", dict(collectionId=cid, revision=run["revision"]))["noteId"]
    assert len(t.call(owner, target+"/notes")["notes"]) == 1
    t.call(t.viewer, path+"/citations", status=404)
    t.call(owner, target+"/grants", human)
    t.call(owner, target+"/grants", installation)
    assert t.tool(agent,"get_research_citations",{"id":run["id"]})["revision"] == run["revision"]
    reader = t.tab(path+"/paper", t.viewer)
    reader.get_by_role("button", name="Use the green tray", exact=False).click()
    expect(reader.get_by_text("Page 7", exact=True)).to_be_visible()
    t.call(owner, target+"/grants", {**human, "roleId":None})
    t.call(owner, target+"/grants", {**installation, "roleId":None})
    expect(reader.get_by_text("The report is unavailable",exact=False)).to_be_visible(timeout=12000)
    assert "green tray" not in reader.locator("body").inner_text()
    t.capture(reader,"research-revoked")
    for suffix in ["", "/citations", "/assets/chart-1.png"]:
        t.call(t.viewer,path+suffix,status=404)
    t.call(t.viewer,target+"/notes/"+note,status=404)
    t.call(t.viewer,path+"/deck",{"kind":"flashcards"},403)
    t.call(owner,path+"/deck",{"kind":"flashcards"},409)
    t.call(owner,path+"/simplify",{},400)
    for tool in ["get_research_run","get_research_citations"]:
        t.tool(agent,tool,{"id":run["id"]},denied=True)
    assert not t.tool(agent,"list_research_runs",{})["runs"]
    print("PASS  Explicit save, idempotent note, live browser revocation, HTTP and MCP denial, no follow-up leaks")
    launched = t.tool(agent, "start_research_run", {"body":args})["run"]
    second, _ = finish(launched)
    assert t.tool(agent,"get_research_run",{"id":launched["id"]})["run"]["report_md"]
    assert len(t.tool(agent,"get_research_citations",{"id":launched["id"]})["claims"]) == 6
    shared, published = finish(t.call(owner,space+"/research",{**args, "saveToNotebook":True})["run"])
    t.call(t.viewer,shared+"/citations")
    page_id = published["report_page_id"]
    links = "/pages/"+page_id+"/backlinks?references=1"
    assert t.call(t.viewer,links)["trail"]["research"] == dict(
        id=published["id"], sources=2, edited=False, changed=False)
    report = t.tab("/page/"+page_id, actor=t.viewer)
    reference = report.get_by_role("link", name="Research report · 2 sources")
    expect(reference).to_be_visible()
    expect(reference).to_have_attribute("href", "/app/space/"+t.id+shared)

    def operation(name, args):
        return t.call(owner, "/v1"+space+"/tools/"+name, {"arguments":args})["result"]

    query = dict(sourceKind="page", sourceId=page_id)
    observation = operation("observation_source",query)
    ref = operation("find_issue_sources",{"sourceId":page_id})["sources"][0]["ref"]
    receipt = operation("create_issue",dict(requestId=str(uuid4()),fields=dict(title="Check the parcel queue", sources=[ref])))
    claim = dict(**query,scope="workspace",kind="observation",statement="Check the parcel desk.",topic="Parcel queue",
                 evidence=observation["markdown"][:60].strip(),revision=observation["revision"],
                 releaseId=None,requestId=str(uuid4()))
    operation("retain_observation",claim)
    assert len(operation("recall_observations",dict(scope="workspace",**query))["observations"])==1
    assert t.tool(agent,"read_page",{"ref":page_id})["markdown"] == observation["markdown"]
    t.capture(report,"research-shared-source")
    report.close()
    print("PASS  Shared report links to the original evidence reader. Private runs have no report page.")
    sql(f"""UPDATE sources SET text_content='Changed fixture' WHERE notebook_id='{published["notebook_id"]}'
        AND uri='https://fixture.invalid/manual.pdf'""")
    assert not operation("recall_observations",dict(scope="workspace",**query))["observations"]
    assert operation("read_issue",{"issueId":receipt["issueId"]})["sources"][0]["status"]=="unavailable"
    assert not operation("find_issue_sources",{"sourceId":page_id})["sources"]
    t.call(owner, "/v1"+space+"/tools/submit_issue",
           {"arguments":dict(issueId=receipt["issueId"],version=1,requestId=str(uuid4()),
                             summary="Finish sorting.",evidence=[ref])},status=409)
    # The explicit-ID reader preserves labeled history. The operational
    # lookup by title must no longer find it.
    assert t.tool(agent,"read_page",{"ref":page_id})["superseded"]
    t.tool(agent,"read_page",{"ref":observation["title"]},denied=True)
    assert t.call(t.viewer,"/pages/"+page_id)["page"]["superseded"]
    print("PASS  Changed report withheld from agent guidance, recall, issue sources and submission")
    stale = t.call(owner,shared)["run"]
    assert stale["changed"] and "green tray" not in str(stale)
    assert t.call(t.viewer,links)["trail"]["research"]["changed"]
    report = t.tab("/page/"+page_id, actor=t.viewer)
    expect(report.get_by_text("Source changed or removed")).to_be_visible()
    report.get_by_role("link",name="Research report",exact=False).click()
    expect(report.get_by_text("A source changed or was removed.",exact=False)).to_be_visible()
    report.close()
    t.call(owner,shared+"/citations",status=409)
    t.call(owner,shared+"/deck",{"kind":"flashcards"},502)
    t.call(owner,shared+"/simplify",{},400)
    t.tool(agent,"get_research_citations",{"id":published["id"]},denied=True)
    print("PASS  MCP start uses the same budget. Changed source blocks citations, rewrite and deck.")


if __name__ == "__main__":
    verify()
    wait_for(ready,"research worker")
    with sync_playwright() as pw:
        trial=Trial(pw,"Parcel research")
        try:
            check(trial)
        finally:
            trial.close()
