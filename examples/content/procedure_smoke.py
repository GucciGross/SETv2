"""Exercise managed procedures in the embedded components without a SET account or network."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 800})
    page.route("**/*", lambda route: route.abort())
    page.set_content("<set-document></set-document><set-lesson></set-lesson>")
    page.add_script_tag(type="module", path=str(Path(__file__).with_name("elements.mjs")))
    page.evaluate("customElements.whenDefined('set-lesson')")
    editor, reader = page.locator("set-document"), page.locator("set-lesson")
    editor.evaluate("""node => {
      let changed = false;
      return node.connect({
        document: async () => ({ title:'Crate checks', revision:'v1', markdown:'Check every 8 hours.',
          workingCopy:true, superseded:changed }),
        save: async () => { changed = true; throw {status:409}; }
      }, 'page');
    }""")
    expect(editor.get_by_role("note")).to_contain_text("working copy differs")
    editor.get_by_role("textbox").fill("Check every 6 hours.")
    editor.get_by_role("button", name="Save text").click()
    expect(editor.get_by_role("note")).to_contain_text("Superseded page")
    expect(editor.get_by_role("textbox")).to_have_value("Check every 6 hours.")

    for state, label in [("superseded", "Historical edition"), ("current", "Current procedure")]:
        reader.evaluate("""(node, state) => node.connect({
          read: async () => ({edition: {number:1, procedureState:state, receipts:[{index:0}],
            snapshot:{title:'Receiving', lessons:[
              {title:'Check', markdown:'Read the label.'}, {title:'Record', markdown:'Sign the log.'}
            ]}}})
        }, 'path', 'edition')""", state)
        expect(reader.get_by_role("note")).to_contain_text(label)
        expect(reader.get_by_text("Sign the log.")).to_be_visible()
        expect(reader.get_by_role("button", name="Acknowledge lesson")).to_have_count(0)
        reader.get_by_role("button", name="Previous").click()
        expect(reader.get_by_role("note")).to_contain_text(label)
        expect(reader.get_by_text("Acknowledged for this edition.")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    reader.evaluate("""node => node.connect({
      taskUrl: () => 'https://example.invalid/current',
      editionUrl: () => 'https://example.invalid/edition',
      read: async () => ({
        currentAssignment:{releaseId:'new'},
        edition:{number:2,procedureState:'current',receipts:[{index:0}],snapshot:{title:'Packing',lessons:[
          {title:'Weigh',markdown:'Old fallback',content:{type:'doc',content:[
            {type:'table',content:[{type:'tableRow',content:[
              {type:'tableCell',content:[{type:'text',text:'Green',marks:[{type:'bold'}]}]}
            ]}]},
            {type:'image',attrs:{src:'https://example.invalid/never',alt:'Tray guide'}},
            {type:'script',content:[{type:'text',text:'<em>literal</em>'}]}
          ]}}, {title:'Lock', markdown:'Turn both keys.'}
        ]}}
      })
    },'path','edition')""")
    expect(reader.get_by_role("cell", name="Green").locator("strong")).to_be_visible()
    expect(reader.get_by_role("link", name="Open Tray guide in SET")).to_have_attribute("href", "https://example.invalid/edition")
    expect(reader.get_by_role("link", name="Open current assignment")).to_have_attribute("href", "https://example.invalid/current")
    expect(reader.get_by_text("Edition receipt on file.", exact=False)).to_be_visible()
    expect(reader.locator("img,script,em")).to_have_count(0)
    expect(reader.get_by_text("<em>literal</em>")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.close()


with sync_playwright() as pw:
    for engine, width in [(pw.chromium, 320), (pw.webkit, 768)]:
        with engine.launch() as browser:
            check(browser, width)
            print(f"PASS embedded authoring, managed editions and prior receipts in {engine.name}")
