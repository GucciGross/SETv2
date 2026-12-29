"""Synthetic Notion-style vault with page, child, CSV, literal links and unsupported items."""
from io import BytesIO
import os
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from urllib.parse import quote
from playwright.sync_api import expect, sync_playwright
from lab import skip_guide, register, browser_user, origin, assert_width


def fixture():
    source = BytesIO()
    catalog = 'Field study ' + '2'*32
    csv = 'Visits ' + 'b'*32 + '.csv'
    guide = 'Overview ' + 'c'*32 + '.md'
    data = ('\ufeffPlot,Count,Observer,Conditions,Notes\r\n'
            '"River, north",2,Lee,"Cloudy\r\nwith rain","[[Unverified]]"\r\n'
            'Pier,5,Jay,Clear,"[example](https://gardens.example.test/plot)"\r\n').encode()
    with ZipFile(source, 'w', ZIP_DEFLATED) as z:
        z.writestr(catalog+'/'+guide, 'New visit\n\n[Open visits]('+quote(csv)+')')
        z.writestr(catalog+'/'+csv, data)
        z.writestr(catalog+'/Visits ' + 'b'*32 + '/Pier ' + 'a'*32 + '.md',
                   '---\naliases: [Dock]\n---\nInspect the pier.')
        z.writestr('Missing.md', '[Summary](missing-source.md)')
        z.writestr('Totals.csv', 'Bad,Quote\n"malformed\n')
        z.writestr('Dashboard.html', '<div>Unsupported</div>')
    return source.getvalue(), data


def run(engine):
    owner, peer = register('Linden Hill'), register('Nia Rivera')
    space = owner.workspace()
    owner.invite(space, peer, 'editor')
    root = '/spaces/'+space+'/notes'
    app = origin+'/app/space/'+space+'/notes'
    browser = engine.launch()
    external, errors = [], []
    source, csv = fixture()

    def import_zip(actor, data, initial):
        tab = browser_user(browser, actor, 390 if initial else 1024, 800)
        tab.on('pageerror', lambda err: errors.append(str(err)))
        tab.route('https://gardens.example.test/**', lambda route: (external.append(True), route.abort()))
        button = lambda name: tab.get_by_role('button', name=name, exact=True).last
        skip_guide(tab)
        tab.wait_for_load_state('networkidle')
        tab.goto(app)
        button('Import notes').click()
        tab.locator('input[type=file][accept*=".zip"]').set_input_files(
            dict(name='Fieldwork.zip', mimeType='application/zip', buffer=data))
        dialog = tab.get_by_role('dialog', name='Import private notes')
        button('Review files').click()
        expect(dialog).to_contain_text('4 notes and 1 attachment')
        if initial:
            for label in ['Visits · 2 rows', 'missing-source.md', 'Dashboard.html', 'Totals.csv']:
                expect(dialog).to_contain_text(label)
            assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            if os.getenv('SET_QA_SHOTS'):
                tab.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / 'csv-review.png'))
        assert not actor.request(root)['notes']
        button('Import notes').click()
        expect(dialog).not_to_be_visible()
        items = actor.request(root)['notes']
        assert sorted((n['folder'], n['title']) for n in items) == [
            ('', 'Missing'), ('Field study', 'Overview'), ('Field study', 'Visits'), ('Field study/Visits', 'Pier')]
        table = next(n for n in items if n['title'] == 'Visits')
        overview = next(n for n in items if n['title'] == 'Overview')
        tab.goto(app + '/' + overview['id'])
        tab.locator('[data-wikilink]').filter(has_text='Open visits').click()
        expect(tab.get_by_role('textbox', name='Note title')).to_have_value('Visits')
        expect(tab.get_by_role('cell', name='River, north')).to_be_visible()
        expect(tab.get_by_role('cell', name='Cloudy ↵ with rain')).to_be_visible()
        assert not actor.request(root + '/' + table['id'])['note']['targets']
        assert tab.locator('.tiptap [data-wikilink], .tiptap a[href^=http]').count() == 0
        original = tab.get_by_role('link', name='Original CSV').get_attribute('href')
        assert actor.request(original[4:], raw=True) == csv
        if initial:
            peer.request(original[4:], status=404)
            peer.request(root + '/' + table['id'], status=404)
            tab.set_viewport_size(dict(width=320, height=720))
            tab.wait_for_function("document.querySelector('main').clientWidth === 320")
            if os.getenv('SET_QA_SHOTS'):
                tab.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / 'csv-table.png'))
            assert_width(tab)
            table_scroll = tab.locator('.tableWrapper')
            assert table_scroll.evaluate('e => e.scrollWidth > e.clientWidth')
            table_scroll.evaluate('e => {e.scrollLeft = e.scrollWidth}')
            expect(tab.get_by_role('columnheader', name='Notes', exact=True)).to_be_in_viewport()
            tab.get_by_role('cell', name='Lee').click()
            controls = tab.get_by_role('group', name='Table actions')
            expect(controls).to_be_visible()
            assert controls.evaluate('g=>[...g.querySelectorAll("button")].every(b=>b.clientHeight>=44&&b.scrollWidth<=b.clientWidth+1)')
            controls.get_by_role('button', name='Add row').click()
            expect(tab.get_by_role('row')).to_have_count(4)
            expect(tab.locator('.note-status')).to_have_text('Saved')
            controls.get_by_role('button', name='Table options').click()
            tab.get_by_role('dialog', name='Table options').get_by_role('button', name='Delete row').click()
            expect(tab.get_by_role('row')).to_have_count(3)
            # Undo independently saved commands after the dialog gives focus back.
            expect(tab.get_by_role('textbox', name='Note content')).to_be_focused()
            expect(tab.locator('.note-status')).to_have_text('Saved')
            tab.keyboard.press('Control+z')
            expect(tab.get_by_role('row')).to_have_count(4)
            tab.keyboard.press('Control+z')
            expect(tab.get_by_role('row')).to_have_count(3)
            tab.get_by_role('cell', name='Lee').click()
            tab.keyboard.press('End')
            tab.keyboard.insert_text(' Fox')
            expect(tab.locator('.note-status')).to_have_text('Saved')
            saved = actor.request(root + '/' + table['id'])['note']
            assert 'Lee Fox' in saved['markdown'] and not saved['targets']
        else:
            expect(tab.get_by_role('cell', name='Lee Fox')).to_be_visible()
        tab.close()

    import_zip(owner, source, True)
    exported = owner.request(root + '/export', raw=True)
    with ZipFile(BytesIO(exported)) as archive:
        name, = [n for n in archive.namelist() if n.endswith('.csv')]
        assert archive.read(name) == csv
        assert b'aliases: [Dock]' in archive.read('Field study/Visits/Pier.md')
    import_zip(peer, exported, False)
    assert not errors and not external, errors
    browser.close()
    print('PASS', engine.name, 'nested pages, CSV review, editable table, private source, portable ZIP and second-account reimport')


if __name__ == '__main__':
    with sync_playwright() as p:
        for engine in (p.chromium, p.webkit):
            run(engine)
