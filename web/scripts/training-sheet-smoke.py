"""Check the local spreadsheet template and editable preview using a synthetic workspace."""
import csv
import io
import os
import re
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'


def exercise(browser, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1200, 'height': 640 if mobile else 860},
                            is_mobile=mobile, has_touch=mobile, service_workers='block', reduced_motion='reduce')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    uploads, errors, lessons = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        request, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path.endswith('/training/preview'):
            uploads.append(request.post_data_buffer)
            return route.fulfill(json={'title': 'Library desk handover', 'lessons': lessons, 'warnings': []})
        if '/training/' in url.path and request.method != 'GET':
            errors.append('Unexpected training write')
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Trainer', 'email': 'trainer@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Workshop', 'kind': 'team', 'role': 'editor'}],
            'settings': {'surfaces': {'paths': True}}, 'drafts': [], 'paths': [], 'tasks': [], 'pages': [],
            'activities': [], 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(f'{base}/app/space/{space}/paths', wait_until='domcontentloaded', timeout=60000)
    start = page.get_by_role('button', name='Import training')
    expect(start).to_be_enabled(timeout=60000)
    start.press('Enter')
    form = page.get_by_role('form', name='Import training')
    choose = form.get_by_role('button', name='Choose files')
    help_button = form.get_by_role('button', name='CSV and TSV format')
    template = form.get_by_role('link', name='Download CSV template')
    expect(choose).to_be_focused()

    def visible(target, state):
        page.evaluate('document.fonts.ready')
        assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if directory := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(directory).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=Path(directory) / f'training-{state}-{page.viewport_size["width"]}.png')
        assert target.evaluate("""el => {
            const b = el.getBoundingClientRect()
            const y = [b.top+2, b.bottom-2], x = b.left + b.width / 2
            return y.every(point => el.contains(document.elementFromPoint(x, point)))
        }"""), state

    preview = form.get_by_role('button', name='Preview lessons')
    visible(preview, 'empty')
    if mobile:
        help_button.tap()
    else:
        choose.press('Tab')
        expect(help_button).to_be_focused()
        help_button.press('Space')
    expect(help_button).to_have_attribute('aria-expanded', 'true')
    expect(form).to_contain_text('Lesson title and Lesson text')
    assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    with page.expect_download() as event:
        if mobile:
            template.tap()
        else:
            help_button.press('Tab')
            expect(template).to_be_focused()
            template.press('Enter')
    file = event.value
    assert file.suggested_filename.endswith('.csv') and not uploads
    data = file.path().read_bytes()
    rows = csv.DictReader(io.StringIO(data.decode('utf-8-sig')))
    assert rows.fieldnames == ['Lesson title', 'Lesson text', 'Lesson note', 'Question', 'Answer']
    for row in rows:
        assert len(row) == 5 and all(row.values())
        lessons.append({'title': row['Lesson title'], 'markdown': row['Lesson text'], 'note': row['Lesson note'],
                        'recall': {'question': row['Question'], 'answer': row['Answer']}})
    assert len(lessons) == 2
    picker = form.get_by_label('Training document', exact=True)
    assert {'.csv', '.tsv', '.pptx', '.zip', '.json'} <= set(picker.get_attribute('accept').split(','))
    picker.set_input_files({'name': 'Desk.ppt', 'mimeType': 'application/vnd.ms-powerpoint', 'buffer': b'deck'})
    alert = form.get_by_role('alert')
    expect(alert).to_contain_text('Save the presentation as a PPTX')
    expect(choose).to_have_accessible_description(re.compile('Save the presentation as a PPTX'))
    visible(alert, 'unsupported')
    picker.set_input_files({'name': 'Desk.PPTX', 'mimeType': 'application/octet-stream', 'buffer': b'deck'})
    expect(alert).to_have_count(0)
    expect(form).to_contain_text('embedded images in the preview')
    expect(form).to_contain_text('Hidden slides and speaker notes are skipped')
    form.get_by_role('button', name='Remove Desk.PPTX').press('Enter')
    expect(form.get_by_text('Hidden slides', exact=False)).to_have_count(0)
    assert not uploads
    picker.set_input_files({'name': file.suggested_filename, 'mimeType': 'text/csv', 'buffer': data})
    preview.press('Enter')
    expect(form.get_by_role('textbox', name='Path title')).to_be_focused()
    assert len(uploads) == 1
    visible(form.get_by_role('textbox', name='Path title'), 'ready')
    for field, expected in [('Lesson note', lessons[0]['note']), ('Question', lessons[0]['recall']['question']),
                            ('Answer', lessons[0]['recall']['answer'])]:
        expect(form.get_by_role('textbox', name=field, exact=True)).to_have_value(expected)
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine == p.chromium else None
        browser = engine.launch(executable_path=executable)
        exercise(browser, engine == p.webkit)
        browser.close()
        print('PASS', engine.name, 'spreadsheet template and lesson preview')
