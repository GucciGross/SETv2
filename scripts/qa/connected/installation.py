"""Create a first note through Community registration. Check a cold sign-in on a fresh origin."""
import json
import os
from pathlib import Path
import sys
from time import perf_counter
from uuid import UUID

from playwright.sync_api import sync_playwright, expect
from evidence_ui import click, still
from lab import Client, origin
from recovery import actor

title = 'First field visit'
text = 'Return to the east bank at low tide. Bring the field notebook.'


def sign_in(page, new):
    key = str(UUID(os.environ['SET_RECOVERY_FIXTURE']))
    page.goto(origin + '/login' + ('?signup=1' if new else ''))
    if new:
        page.locator('#name').fill('Ellis Park')
    page.locator('#email').fill('reader-' + key + '@example.test')
    page.locator('#password').fill(key)
    with page.expect_response(origin + '/api/auth/' + ('register' if new else 'login')) as response:
        page.locator('form button[type=submit]').click()
    assert response.value.ok, response.value.status
    page.wait_for_selector('main')


def seed(browser):
    page = browser.new_page(viewport={'width': 1280, 'height': 820}, service_workers='block')
    sign_in(page, True)
    expect(page.get_by_role('button', name='Write a private note')).to_be_visible()
    still(page, 'install-welcome')
    opened = perf_counter()
    click(page, 'Write a private note')
    field = page.get_by_role('textbox', name='Note title')
    expect(field).to_be_focused()
    focused = perf_counter()
    field.fill(title)
    field.press('Enter')
    page.keyboard.type(text)
    expect(page.locator('.note-status')).to_have_text('Saved', timeout=8000)
    print('PASS first account in Community, %.2f s to focus, %.2f s to saved including automation' %
          (focused - opened, perf_counter() - opened))
    still(page, 'install-written')
    reader = actor('reader', False)
    space = reader.workspace()
    path = '/spaces/' + space + '/notes'
    note, = reader.request(path)['notes']
    data = reader.request(path + '/' + note['id'])['note']
    assert data['title'] == title and data['markdown'] == text
    page.close()
    return dict(space=space, note=note['id'], base=data['baseId'])


def check(browser, record):
    page = browser.new_page(viewport={'width': 375, 'height': 812}, is_mobile=True, has_touch=True,
                            color_scheme='dark', reduced_motion='reduce', service_workers='block')
    errors = []
    page.on('pageerror', lambda exc: errors.append(exc.name))
    sign_in(page, False)
    base = origin + '/app/space/' + record['space']
    page.goto(base + '/notes/' + record['note'])
    expect(page.get_by_role('textbox', name='Note title')).to_have_value(title)
    expect(page.get_by_role('textbox', name='Note content')).to_contain_text(text)
    still(page, 'install-reopened')
    page.set_viewport_size({'width': 844, 'height': 390})
    click(page, 'Quick capture')
    dialog = page.get_by_role('dialog', name='Quick capture')
    expect(dialog.get_by_label('Save to')).to_have_value('private')
    dialog.get_by_label('Capture text').fill('Check the tide tables.')
    expect(dialog.get_by_role('button', name='Save note', exact=True)).to_be_enabled()
    still(page, 'install-landscape')
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(base + '/settings?tab=health')
    expect(page.get_by_text('Server data volume', exact=True)).to_be_visible()
    page.get_by_text('What to back up', exact=True).click()
    files = page.locator('details').filter(has_text='What to back up')
    for label in ['db_data', 'server_data', '/app/data', 'docs/RECOVERY.md']:
        expect(files.get_by_text(label, exact=True)).to_be_visible()
    files.evaluate("node=>node.scrollIntoView({block:'center', behavior:'instant'})")
    still(page, 'install-recovery')
    assert not errors, errors
    page.close()
    note = actor('reader', False).request('/spaces/' + record['space'] + '/notes/' + record['note'])['note']
    assert note['baseId'] == record['base'] and note['title'] == title and note['markdown'] == text
    print('PASS cold sign-in, phone, landscape capture, same private revision and backup locations')


if __name__ == '__main__':
    mode, target = sys.argv[1:]
    path = Path(target).resolve()
    assert mode in ['seed', 'check'] and not path.is_relative_to(Path(__file__).resolve().parents[3])
    assert Client().request('/ready')['ok']
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        if mode == 'seed':
            assert not path.exists()
            data = seed(browser)
            with path.open('x') as output:
                json.dump(data, output)
        check(browser, json.loads(path.read_text()))
        browser.close()
