"""Exercise shared canvas authoring and playback with synthetic responses only."""
import base64
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'127.0.0.1', 'localhost'}:
    raise RuntimeError('Use a disposable loopback Vite server.')
space, file_id, activity_id = [str(uuid4()) for _ in range(3)]
root = f'{base}/app/space/{space}/canvas'
output = os.environ.get('SET_DESIGN_SCREENSHOTS')
saved = {'version': 0, 'board': {'format': 1, 'objects': [], 'frames': [], 'links': []}}
pages = [{'id': str(uuid4()), 'title': title} for title in ['Color mixing', 'Warm and cool tones']]
activity = {'id': activity_id, 'title': 'Which palette?', 'publishedRevision': 1, 'spaceId': space}
png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
role, failure = 'editor', 0
writes, errors, launches = [], [], []


def transport(route):
    global saved
    req, url = route.request, urlparse(route.request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.endswith('/canvas'):
        if req.method == 'PUT':
            writes.append(req.post_data_json)
            if failure:
                return route.fulfill(status=failure, json={'error': 'Unavailable'})
            assert writes[-1]['version'] == saved['version']
            saved = {'version': saved['version'] + 1, 'board': writes[-1]['board']}
        return route.fulfill(json=saved)
    if url.path.endswith('/files') and req.method == 'POST':
        return route.fulfill(json={'files': [{'id': file_id}]})
    if url.path.endswith('/files/' + file_id):
        return route.fulfill(body=png, content_type='image/png')
    if url.path.endswith('/launch'):
        launches.append(req.post_data_json)
        return route.fulfill(status=409, json={'error': 'Activity no longer available'})
    route.fulfill(json={
        'user': {'id': 'teacher', 'name': 'Cora', 'email': 'cora@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Print studio', 'kind': 'team', 'role': role}],
        'settings': {'surfaces': {'canvas': True}}, 'pages': pages, 'notifications': [], 'nodes': pages,
        'edges': [{'source': pages[0]['id'], 'target': pages[1]['id']}],
        'presets': [], 'providers': [], 'available': False, 'notebooks': [], 'databases': [], 'subjects': [],
        'activities': [activity], 'total': 1, 'activity': activity,
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


def capture(page, name):
    page.evaluate('document.fonts.ready')
    assert page.evaluate("""[...document.querySelectorAll('.canvas-tools,.canvas-inspector,.canvas-player')].every(
        e => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= window.innerWidth + 1)"""), name
    if output:
        page.screenshot(path=str(Path(output) / f'canvas-{name}.png'), animations='disabled')


def open_board(width, height, theme):
    page = browser.new_page(viewport={'width': width, 'height': height}, service_workers='block', reduced_motion='reduce')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    page.add_init_script(f"""localStorage.setItem('set_token','fixture-only');
        localStorage.setItem('set_shell_mode','studio');localStorage.setItem('set_theme','{theme}');""")
    page.goto(root, wait_until='domcontentloaded', timeout=60000)
    expect(page.get_by_role('region', name='Shared canvas')).to_be_visible(timeout=60000)
    return page


def button(name):
    return page.get_by_role('button', name=name, exact=True)


def insert(kind):
    page.get_by_label('Add to canvas').select_option(kind)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page = open_board(1360, 840, 'dark')
    card = button('Color mixing').bounding_box()
    page.mouse.move(card['x'] + 8, card['y'] + 8)
    page.mouse.down()
    page.mouse.move(card['x'] + 58, card['y'] + 84, steps=5)
    page.mouse.up()
    expect(page.get_by_label('Canvas properties')).to_be_visible()
    assert int(page.get_by_label('X', exact=True).input_value()) > 0
    button('Undo').click()
    button('Frame this view').click()
    expect(page.get_by_label('Frame title')).to_have_value('Frame 1')
    button('Undo').click()
    insert('study')
    capture(page, 'edit')
    assert not writes
    button('Present').click()
    expect(page.get_by_role('heading', name='A warm horizon', exact=False)).to_be_visible()
    capture(page, 'present')
    page.keyboard.press('ArrowRight')
    button('Speaker notes').click()
    expect(page.get_by_text('Compare the two skies.')).to_be_visible()
    button('Text view').click()
    expect(page.get_by_role('listitem').filter(has_text='Paint the same place')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    page.get_by_label('Find a frame or object').select_option(label='2. After dusk')
    button('Move frame earlier').click()
    page.get_by_label('Frame title').fill('Night colors')
    page.get_by_label('Published H5P activity').select_option(activity_id)
    button('Fit selection').click()
    capture(page, 'inspector')
    failure = 503
    button('Save').click()
    expect(page.get_by_role('alert').filter(has_text='Save failed')).to_be_visible()
    failure = 0
    button('Save').click()
    expect(button('Save')).to_be_disabled()
    expect(page.get_by_text('Saved', exact=True)).to_be_visible()
    assert writes[-2] == writes[-1]
    page.reload(wait_until='domcontentloaded')
    button('Present').click(timeout=60000)
    expect(page.get_by_role('heading').filter(has_text='Night colors')).to_be_visible()
    button('Play activity').click()
    expect(page.get_by_text('Activity no longer available')).to_be_visible()
    # React StrictMode remounts H5PFrame in Vite. Every launch must be play.
    assert launches and all(launch == {'mode': 'play'} for launch in launches)
    button('Exit presentation').click()
    insert('ellipse')
    page.get_by_label('Color', exact=True).fill('#4f36ad')
    page.get_by_label('Connect to').select_option(index=1)
    page.get_by_label('Width', exact=True).fill('205')
    page.get_by_label('Width', exact=True).press('Enter')
    with page.expect_file_chooser() as chooser:
        insert('image')
    chooser.value.set_files({'name': 'swatch.png', 'mimeType': 'image/png', 'buffer': png})
    page.get_by_label('Image description').fill('Test swatch')
    button('Save').click()
    expect(page.get_by_text('Saved', exact=True)).to_be_visible()
    assert saved['board']['objects'][-1]['fileId'] == file_id
    assert saved['board']['objects'][-2]['width'] == 205 and len(saved['board']['links']) == 1
    insert('text')
    page.get_by_role('textbox', name='Text', exact=True).fill('Local copy')
    failure = 409
    button('Save').click()
    expect(page.get_by_role('alert').filter(has_text='Another editor')).to_be_visible()
    expect(page.get_by_role('textbox', name='Text', exact=True)).to_have_value('Local copy')
    expect(button('Save')).to_be_disabled()
    page.close()
    for width, height, role in [(820, 1000, 'editor'), (320, 670, 'editor'), (390, 810, 'viewer')]:
        page = open_board(width, height, 'light')
        if role == 'editor':
            page.get_by_label('Find a frame or object').select_option(label='1. Night colors')
            expect(page.get_by_label('Frame title')).to_have_value('Night colors')
            assert page.locator('.canvas-frame').first.evaluate("""e => {
                const stage = e.parentElement.getBoundingClientRect(), frame = e.getBoundingClientRect()
                return frame.top >= stage.top && frame.bottom <= stage.bottom && frame.left >= stage.left && frame.right <= stage.right
            }""")
        else:
            expect(page.get_by_label('Add to canvas')).to_have_count(0)
            expect(button('Save')).to_have_count(0)
        capture(page, str(width))
        button('Present').click()
        button('Next frame').click()
        expect(page.get_by_role('heading').filter(has_text='A warm horizon')).to_be_visible()
        capture(page, f'play-{width}')
        page.close()
    browser.close()
    assert not errors, errors
    print('PASS shared canvas, editor/viewer, templates, presentation, H5P launch, retries and conflict handling')
