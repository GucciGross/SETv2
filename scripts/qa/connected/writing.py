"""Typing, cross-links, rich formatting and tagged relationships. No network to the cited site."""
from io import BytesIO
from pathlib import Path
import os
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright
from lab import skip_guide, browser_user, register, uid, origin, assert_width


def run(engine):
    user = register('Garden writer')
    space = user.workspace()
    notes = '/spaces/' + space + '/notes'
    base = origin + '/app/space/' + space + '/notes/'
    guide = user.post(notes, dict(requestId=uid(), title='Planting calendar', folder='Field',
                                  markdown='Spring crop', tags=['plants']))['note']
    reference = user.post(notes, dict(requestId=uid(), title='Weather log', folder='Field',
                                      markdown='After the first frost.', tags=['plants']))['note']
    browser = engine.launch()
    page = browser_user(browser, user, 320, 720) if engine.name == 'webkit' else browser_user(browser, user)
    failures, external = [], []
    page.on('pageerror', lambda error: failures.append(str(error)))
    page.route('https://gardens.example.test/**', lambda route: (external.append(True), route.abort()))
    role = page.get_by_role

    def button(name):
        return role('button', name=name, exact=True).last

    def saved():
        expect(page.locator('.note-status')).to_have_text('Saved', timeout=8000)

    def snap(name):
        if path := os.environ.get('SET_QA_SHOTS'):
            page.locator('dialog').evaluate('async d=>Promise.all(d.getAnimations().map(a=>a.finished))')
            page.screenshot(path=str(Path(path) / (name + '-' + engine.name + '.png')))

    skip_guide(page)
    page.wait_for_load_state('networkidle')
    page.goto(base + guide['id'])
    content = role('textbox', name='Note content')
    expect(content).to_contain_text('Spring crop')
    content.press('Control+a')
    content.press('Control+k')
    dialog = role('dialog')
    expect(dialog).to_have_accessible_name('Add link')
    url = dialog.get_by_label('Destination')
    expect(url).to_be_focused()
    url.fill('file:///sample')
    url.press('Enter')
    expect(dialog.get_by_role('alert')).to_be_visible()
    url.fill('https://gardens.example.test/plants_(spring)')
    url.press('Enter')
    anchor = content.locator('a')
    expect(anchor).to_have_attribute('href', 'https://gardens.example.test/plants_%28spring%29')
    saved()
    anchor.click()
    expect(dialog).to_have_accessible_name('Edit link')
    expect(dialog.get_by_role('link')).to_have_attribute('rel', 'noopener noreferrer')
    page.set_viewport_size({'width': 320, 'height': 720})
    page.wait_for_function("document.querySelector('main').clientWidth === 320")
    assert_width(page)
    snap('writing-link')
    url.fill('https://gardens.example.test/spring')
    button('Save link').click()
    expect(anchor).to_have_attribute('href', 'https://gardens.example.test/spring')
    saved()
    expect(content).to_be_focused()
    assert page.evaluate('window.getSelection().isCollapsed')
    page.keyboard.press('Enter')
    page.keyboard.type('Measure the ')
    page.keyboard.press('Control+u')
    page.keyboard.type('first sprouts')
    page.keyboard.press('Control+u')
    page.keyboard.type(' in [[Survey')
    role('option', name='Link to “Survey”').click()
    saved()
    expect(content.locator('u')).to_have_text('first sprouts')
    entry = user.request(notes+'/'+guide['id'])['note']
    assert entry['content'] and 'survey' in entry['targets'] and 'gardens.example.test/spring' in entry['markdown']
    page.wait_for_load_state('networkidle')
    page.reload()
    expect(content.locator('u')).to_have_text('first sprouts')
    expect(content.locator('[data-wikilink]')).to_have_text('Survey')
    page.locator('.note-related button').first.click()
    expect(dialog).to_contain_text('Web links')
    expect(dialog).to_contain_text('Suggested by tag')
    expect(dialog).to_contain_text(reference['title'])
    assert_width(page)
    snap('writing-sources')
    page.keyboard.press('Escape')
    content.get_by_text('Survey', exact=True).click()
    button('Create “Field/Survey”').click()
    expect(role('textbox', name='Note title')).to_have_value('Survey')
    expect(content).to_be_focused()
    page.keyboard.type('Three leaves on day two.')
    saved()
    expect(page.locator('.note-related')).to_contain_text('Backlinks (1)')
    # Select the last word before a rich document's save receipt arrives.
    survey = page.url.split('/')[-1]
    page.keyboard.press('Control+u')
    page.keyboard.press('Enter')
    page.keyboard.type('Check today')
    content.press('Control+Shift+ArrowLeft')
    assert page.evaluate('window.getSelection().toString()') == 'today'
    saved()
    page.evaluate('() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))')
    assert page.evaluate('window.getSelection().toString()') == 'today'
    page.keyboard.type('tomorrow')
    saved()
    assert user.request(notes+'/'+survey)['note']['markdown'].rstrip().endswith('Check tomorrow')
    expect(page.locator('.note-related')).to_contain_text('Field/Planting calendar')
    page.locator('.note-related').get_by_text('Field/Planting calendar').click()
    expect(anchor).to_have_attribute('href', 'https://gardens.example.test/spring')
    export = ZipFile(BytesIO(user.request(notes+'/export', raw=True)))
    data = export.read('Field/Planting calendar.md').decode()
    assert 'Survey.md' in data and 'https://gardens.example.test/spring' in data
    assert b'Three leaves' in export.read('Field/Survey.md')
    assert not external and not failures, failures
    print('PASS', engine.name, 'link keyboard shortcut, 320px edit, no remote request, underline save, suggestion, missing link, backlink and ZIP')
    browser.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        for browser_type in (playwright.chromium, playwright.webkit):
            run(browser_type)
