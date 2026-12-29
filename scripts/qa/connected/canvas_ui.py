"""Two real browser sessions sharing one canvas. All content is synthetic."""
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, register, browser_user, assert_width, origin, uid


def run():
    author, peer = register('Mira Green'), register('West Bank')
    sid = author.workspace()
    root = '/spaces/' + sid
    canvas = root + '/canvas'
    author.invite(sid, peer, 'editor')
    author.patch(root + '/settings', {'settings': {'surfaces': {'canvas': True}}})
    title = 'Review the blossom diagram'
    issue = author.tool(sid, 'create_issue', {'requestId': uid(), 'fields': {'title': title}})
    errors = []
    with sync_playwright() as pw, TemporaryDirectory() as folder:
        browser = pw.chromium.launch()
        a = browser_user(browser, author)
        b = browser_user(browser, peer, 390, 844)

        def button(page, name):
            return page.get_by_role('button', name=name, exact=True)

        def click(page, name):
            button(page, name).click()

        def field(page, name):
            if name in ('Text','Drawing description'):
                return page.get_by_role('textbox', name=name, exact=True)
            return page.get_by_label(name, exact=True)

        def open_canvas(page):
            page.goto(origin + '/app/space/' + sid + '/canvas')
            field(page, 'Add to canvas').wait_for()

        def data():
            return author.request(canvas)

        for page in (a, b):
            skip_guide(page)
            page.on('pageerror', lambda e: errors.append(str(e)[:160]))
            open_canvas(page)
        field(a, 'Add to canvas').select_option('text')
        field(a, 'Text').fill('Ripening')
        click(a, 'Link to SET')
        field(a, 'Link type').select_option('issue')
        field(a, 'Link to').select_option(label=title)
        expect(a.get_by_role('link', name=title)).to_be_visible()
        click(a, 'Close properties')
        click(a, 'Draw (P)')
        area = a.locator('.canvas-stage').bounding_box()
        x, y = area['x'] + 105, area['y'] + 170
        a.mouse.move(x, y)
        a.mouse.down()
        a.mouse.move(x + 90, y + 45, steps=10)
        a.mouse.move(x + 150, y - 21, steps=12)
        a.mouse.up()
        click(a, 'Select (V)')
        click(a, 'Drawing')
        field(a, 'Drawing description').fill('Curved pollen trail')
        click(a, 'Close properties')
        field(a, 'Select Curved pollen trail').check()
        field(a, 'Select Ripening').check()
        click(a, 'Align left edges')
        click(a, 'Group')
        click(a, 'Duplicate')
        click(a, 'Undo')
        click(a, 'Redo')
        click(a, 'Undo')
        click(a, 'Save')
        expect(button(a, 'Save')).to_be_disabled()
        expect(a.get_by_text('Saved', exact=True)).to_be_visible()
        first = data()
        t, s = first['board']['objects']
        assert t['groupId'] == s['groupId'] and t['x'] == s['x']
        assert s['kind'] == 'stroke' and len(s['points']) >= 10 and t['resource']['id'] == issue['issueId']
        click(a, 'Canvas files')
        for kind, suffix in [('SVG', 'svg'), ('PNG', 'png'), ('Editable JSON', 'json')]:
            out = Path(folder) / ('diagram.' + suffix)
            with a.expect_download() as d:
                click(a, kind)
            d.value.save_as(out)
            assert out.stat().st_size > 120
            if suffix == 'svg':
                doc = ElementTree.parse(out)
                assert doc.find('.//{*}path') is not None and 'Ripening' in ''.join(doc.getroot().itertext())
            if suffix == 'png':
                assert out.read_bytes().startswith(b'\x89PNG\r\n')
        click(a, 'Close')
        print('PASS freehand, links, multi-select, group alignment, duplicate, undo/redo and local exports')
        field(a, 'Find a frame or object').select_option(s['id'])
        click(a, 'Ungroup')
        click(a, 'Save')
        expect(a.get_by_text('Saved', exact=True)).to_be_visible()
        open_canvas(b)
        field(a, 'Find a frame or object').select_option(s['id'])
        field(b, 'Find a frame or object').select_option(t['id'])
        field(a, 'Drawing description').fill('North trail')
        field(b, 'Text').fill('Collect seeds')
        b.context.set_offline(True)
        click(b, 'Save')
        expect(b.get_by_role('alert').filter(has_text='Save failed')).to_be_visible()
        b.context.set_offline(False)
        click(a, 'Save')
        expect(a.get_by_text('Saved', exact=True)).to_be_visible()
        b.reload()
        click(b, 'Open draft')
        click(b, 'Compare changes')
        click(b, 'Save merged canvas')
        expect(b.get_by_role('dialog')).to_have_count(0)
        current = data()
        assert current['board']['objects'][0]['text'] == 'Collect seeds'
        assert current['board']['objects'][1]['alt'] == 'North trail'
        print('PASS phone offline draft survived reload and merged a separate desktop change')
        for page in (a, b):
            open_canvas(page)
            field(page, 'Find a frame or object').select_option(t['id'])
        field(a, 'Text').fill('East rows')
        field(b, 'Text').fill('West rows')
        field(b, 'Color').fill('#229977')
        click(a, 'Save')
        expect(a.get_by_text('Saved', exact=True)).to_be_visible()
        click(b, 'Save')
        expect(b.get_by_role('alert').filter(has_text='Another editor')).to_be_visible()
        click(b, 'Compare changes')
        click(b, 'Use saved text and compare again')
        click(b, 'Save merged canvas')
        expect(b.get_by_role('dialog')).to_have_count(0)
        final = data()['board']['objects'][0]
        assert (final['text'], final['color']) == ('East rows', '#229977')
        for width in (320, 390, 820, 1024, 1440):
            b.set_viewport_size({'width': width, 'height': 860})
            assert_width(b)
            expect(b.get_by_text('Saved', exact=True)).to_be_visible()
            expect(b.get_by_role('status').filter(has_text='Canvas saved.')).to_have_count(1)
            assert b.evaluate("""[...document.querySelectorAll('.canvas-tools,.canvas-inspector')].every(
                  el=>el.scrollWidth<=el.clientWidth+2)"""), width
        b.set_viewport_size({'width': 320, 'height': 680})
        large = b.add_style_tag(content='html { font-size: 200% !important; }')
        expect(b.get_by_text('Saved', exact=True)).to_be_in_viewport()
        assert b.evaluate("""[...document.querySelectorAll('.canvas-tools button,.canvas-palette button')]
            .filter(b=>b.offsetWidth).every(b=>b.offsetWidth>=44 && b.offsetHeight>=44 && b.scrollWidth<=b.clientWidth+2)""")
        large.evaluate('el => el.remove()')
        b.set_viewport_size({'width': 1440, 'height': 860})
        b.goto(origin + '/app/space/' + sid + '/canvas?object=' + t['id'])
        expect(field(b, 'Text')).to_have_value('East rows')
        b.get_by_role('link', name=title).click()
        expect(b).to_have_url(origin + '/app/space/' + sid + '/work/' + issue['issueId'])
        assert not errors, errors
        print('PASS field reconciliation, authorized canvas-to-issue link and responsive layout')
        browser.close()


if __name__ == '__main__':
    run()
