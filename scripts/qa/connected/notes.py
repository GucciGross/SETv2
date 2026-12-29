"""Run only on an isolated disposable stack with open local registration."""
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
from base64 import b64decode
from time import perf_counter
import re

from playwright.sync_api import sync_playwright, expect
from lab import register, uid, browser_user, assert_width, origin

pixel = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=')
front = '---\ntags: [fruit, seasons]\nsource: Field station\n---\n'


def vault():
    stream = BytesIO()
    with ZipFile(stream, 'w', compression=ZIP_DEFLATED) as z:
        z.writestr('Field/Orchard.md', front + 'North section. See [[Graft guide]].\n\n![[plot.png]]\n\n[[Not here]]')
        z.writestr('Field/Graft guide.md', 'For the apple trees, see [map](Orchard.md).')
        z.writestr('Field/plot.png', pixel)
        z.writestr('Unsupported.csv', 'Synthetic')
        z.writestr('Spring observations.md', 'Conflicting title')
    return stream.getvalue()


def run(engine):
    owner, editor = register('River Quinn'), register('Arden Vale')
    space = owner.workspace()
    root = '/spaces/' + space + '/notes'
    app = origin + '/app/space/' + space + '/notes'
    browser = engine.launch()
    page = browser_user(browser, owner)
    page_errors = []
    page.on('pageerror', lambda exc: page_errors.append(type(exc).__name__))
    role = page.get_by_role

    def button(name):
        return role('button', name=name, exact=True).last

    def click(name):
        button(name).click()

    def field(name):
        return role('textbox', name=name, exact=True)

    def saved():
        expect(page.locator('.note-status')).to_have_text('Saved', timeout=8000)

    expect(button('Write a private note')).to_be_visible(timeout=10000)
    start = perf_counter()
    click('Write a private note')
    title = field('Note title')
    content = field('Note content')
    expect(title).to_be_focused()
    opened = perf_counter() - start
    assert not owner.request(root)['notes']
    title.fill('Spring observations')
    title.press('Enter')
    page.keyboard.type('Bees returned before the cherry blossom.')
    saved()
    expect(title).to_have_value('Spring observations')
    expect(content).to_contain_text('Bees returned')
    first = owner.request(root)['notes'][0]
    expect(page).to_have_url(app + '/' + first['id'])
    assert len(owner.request(root)['notes']) == 1
    print('PASS', engine.name, 'onboarding to empty title in %.2f s, first keystrokes, autosave' % opened, flush=True)

    click('Synced notes')
    synced = role('dialog', name='Synced notes')
    expect(synced.get_by_role('button', name='Connect a source')).to_be_visible()
    page.keyboard.press('Escape')
    expect(synced).to_have_count(0)
    expect(content).to_contain_text('Bees returned')
    expect(page).to_have_url(app + '/' + first['id'])
    click('Import')
    page.locator('input[type=file][accept*=".zip"]').set_input_files(
        {'name': 'sample.zip', 'mimeType': 'application/zip', 'buffer': vault()})
    click('Review files')
    review = role('dialog', name='Import private notes')
    for warning in ['Unsupported.csv', 'Not here', 'Spring observations.md', '2 notes and 1 attachment']:
        expect(review).to_contain_text(warning)
    assert len(owner.request(root)['notes']) == 1
    click('Import notes')
    expect(review).to_have_count(0)
    orchard, = [n for n in owner.request(root)['notes'] if n['title'] == 'Orchard']
    page.goto(app + '/' + orchard['id'])
    expect(content).to_contain_text('North section')
    expect(content.locator('img[src]')).to_have_count(1)
    page.wait_for_function("document.querySelector('.tiptap img[src]')?.naturalWidth === 1")
    asset = content.locator('img[src]').get_attribute('src')
    assert owner.request(asset[4:], raw=True) == pixel
    assert 'Backlinks (1)' in page.locator('.note-related').inner_text()
    content.get_by_text('Graft guide', exact=True).click()
    expect(title).to_have_value('Graft guide')
    page.keyboard.press('Control+k')
    field('Search private notes').fill('cherry blossom')
    role('dialog').get_by_text('Spring observations', exact=True).click()
    expect(title).to_have_value('Spring observations')
    content.press('End')
    page.keyboard.type(' See [[Orch')
    expect(role('option', name='Field/Orchard')).to_be_visible()
    page.keyboard.press('Enter')
    saved()
    expect(content.locator('[data-wikilink]')).to_have_text('Orchard')
    click('Note actions')
    click('Organize note')
    page.get_by_label('Folder', exact=True).fill('Logs/Spring')
    page.get_by_label('Tags', exact=True).fill('field, Bees')
    page.get_by_label('Use as a template').check()
    click('Apply')
    saved()
    expect(button('New note from template')).to_be_visible()
    note_path = root + '/' + first['id']
    note = owner.request(note_path)['note']
    assert note['folder'] == 'Logs/Spring' and note['tags'] == ['bees', 'field']
    for w, h in [(768, 1040), (390, 844), (320, 670), (1366, 880)]:
        page.set_viewport_size({'width': w, 'height': h})
        assert_width(page)
    print('PASS archive preview, images, backlinks, search, nested move, tags, template and responsive layout', flush=True)

    # Commit a real write, then simulate losing the response at the network boundary.
    delivered = []

    def lose_response(route):
        if route.request.method != 'PATCH' or delivered:
            route.continue_()
            return
        result = route.fetch()
        assert result.ok
        delivered.append(result.json()['note']['baseId'])
        route.abort('failed')

    page.route('**/api' + note_path, lose_response)
    title.fill('Spring flowering')
    click('Retry save')
    saved()
    page.unroute('**/api' + note_path, lose_response)
    assert delivered == [owner.request(note_path)['note']['baseId']]
    versions = owner.request(note_path + '/history')['versions']
    assert sum(v['id'] == delivered[0] for v in versions) == 1
    page.context.set_offline(True)
    title.fill('Spring flowering log')
    expect(button('Retry save')).to_be_visible()
    page.context.set_offline(False)
    saved()
    assert owner.request(note_path)['note']['title'] == 'Spring flowering log'
    page.route('**/api' + note_path, lambda route: route.abort('failed') if route.request.method == 'PATCH' else route.continue_())
    title.fill('Spring flowering diary')
    expect(button('Retry save')).to_be_visible()
    page.unroute('**/api' + note_path)
    page.reload()
    click('Recover draft')
    saved()
    expect(title).to_have_value('Spring flowering diary')
    role('navigation', name='Work surfaces').get_by_role('link', name='SET', exact=True).click()
    role('navigation', name='Work surfaces').get_by_role('link', name='Notes', exact=True).click()
    expect(title).to_have_value('Spring flowering diary')
    print('PASS dropped response, offline retry, interrupted draft recovery and mode return', flush=True)

    owner.invite(space, editor, 'editor')
    assert not editor.request(root)['notes']
    editor.request(note_path, status=404)
    editor.request(asset[4:], status=404)
    grants = ['find_private_notes', 'read_private_note', 'edit_private_note']
    one, two = owner.grant(space, grants), owner.grant(space, grants)
    assert not one.tool(space, 'find_private_notes')['notes']
    for a in [one, two]:
        owner.put(note_path + '/access', {'agentId': a.installation, 'expected': 'none', 'permission': 'edit'})
        items = a.tool(space, 'find_private_notes')['notes']
        assert [n['id'] for n in items] == [first['id']]
        a.tool(space, 'read_private_note', {'noteId': orchard['id']}, 404)
    plain = owner.post(root, {'title': 'Log', 'markdown': 'North\n\nEast\n\nSouth', 'requestId': uid()})['note']
    p = root + '/' + plain['id']
    for a in [one, two]:
        owner.put(p + '/access', {'agentId': a.installation, 'expected': 'none', 'permission': 'edit'})
    args = {'noteId': plain['id'], 'baseId': plain['baseId'], 'requestId': uid(), 'markdown': 'N\n\nEast\n\nSouth'}
    result = one.tool(space, 'edit_private_note', args)
    assert result == one.tool(space, 'edit_private_note', args)
    next_edit = {**args, 'requestId': uid(), 'markdown': 'North\n\nEast\n\nS'}
    assert two.tool(space, 'edit_private_note', next_edit)['markdown'] == 'N\n\nEast\n\nS'
    two.tool(space, 'edit_private_note', {**args, 'requestId': uid(), 'markdown': 'West\n\nEast\n\nSouth'}, 409)
    owner.put(p + '/access', {'agentId': one.installation, 'expected': 'edit', 'permission': 'none'})
    one.tool(space, 'read_private_note', {'noteId': plain['id']}, 404)
    owner.grant(space, ['find_private_notes'], rotate=two)
    two.tool(space, 'read_private_note', {'noteId': plain['id']}, 401)
    print('PASS second editor, two scoped agents, disjoint merge, overlap, grant removal and credential rotation', flush=True)

    archive = ZipFile(BytesIO(owner.request(root + '/export', raw=True)))
    assert archive.read('Field/Orchard.md').decode().startswith(front)
    assert archive.read('Logs/Spring/Spring flowering diary.md')
    assert any(archive.read(name) == pixel for name in archive.namelist() if name.endswith('.png'))
    assert not page_errors, page_errors
    browser.close()
    print('PASS Markdown ZIP, original frontmatter and byte-exact attachment', flush=True)


if __name__ == '__main__':
    with sync_playwright() as playwright:
        run(playwright.chromium)
