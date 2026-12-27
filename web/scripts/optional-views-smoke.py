"""Exercise lazy routes in Vite with a failed import, mock file and no graphics or external services."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from training_fixture import serve_training_read

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
model = '20000000-0000-4000-8000-000000000001'
coding, viewer = '/src/views/CodingView.tsx', '/src/views/ModelView.tsx'
modules, pending, metadata, writes = [], {}, [], []


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not modules and url.path.endswith(('/three.js', '/@react-three_fiber.js', '/@uiw_react-codemirror.js')):
        modules.append(url.path)  # Catch a direct eager dependency even if the route itself stays lazy.
    if url.path in (coding, viewer):
        modules.append(url.path)
        if url.path in pending:
            pending[url.path] = route
            return
    if not url.path.startswith('/api/'):
        return route.continue_()
    if serve_training_read(route, url, space):
        return
    if request.method != 'GET':
        writes.append(url.path)
        return route.fulfill(json={})
    if url.path == f'/api/models/{model}':
        metadata.append(route)
        return  # Keep metadata pending so the test never creates a WebGL canvas.
    if url.path == f'/api/spaces/{space}/code/file' and url.query == 'path=lesson.js':
        return route.fulfill(json={'content': '// Read the lesson'})
    route.fulfill(json={
        'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': 'editor'}],
        'settings': {'surfaces': {'coding': True, 'threeD': True}},
        'files': [{'path': 'lesson.js'}], 'models': [{'id': model, 'name': 'Sample cube', 'kind': 'glb', 'file_size': 1024, 'parts': []}],
        'tasks': [], 'paths': [], 'completedToday': 0, 'pages': [], 'notebooks': [], 'databases': [], 'subjects': [],
        'notifications': [], 'providers': [], 'presets': [], 'available': False, 'activities': [], 'total': 0,
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    context = browser.new_context(reduced_motion='reduce', service_workers='block')
    context.route_web_socket('**/*', lambda socket: None)
    context.route('**/*', transport)
    page = context.new_page()
    # The new tab must reuse the workspace session without a second sign-in.
    page.add_init_script("""localStorage.setItem('set_token', 'fixture-only');
        localStorage.setItem('set_shell_mode', 'studio')""")
    page.route('**/src/Workspace.tsx*', lambda route: route.abort())
    page.goto(f'{base}/app/space/{space}/tasks', wait_until='domcontentloaded', timeout=60000)
    expect(page.get_by_role('alert').filter(has_text='Could not open the workspace')).to_be_visible(timeout=60000)
    with context.expect_page() as retry:
        page.get_by_role('link', name='Open in new tab', exact=True).click()
    page = retry.value
    expect(page.get_by_role('region', name='Page tasks')).to_be_visible(timeout=60000)
    assert not modules, modules

    pending[coding] = None
    with page.expect_request(lambda r: urlparse(r.url).path == coding):
        page.get_by_role('link', name='Coding', exact=True).click()
    expect(page.get_by_role('status').filter(has_text='Loading code editor…')).to_be_visible()
    pending.pop(coding).abort()
    expect(page.get_by_role('alert').filter(has_text='Could not open the code editor')).to_be_visible()
    expect(page.get_by_role('link', name='My Tasks', exact=True)).to_be_visible()
    with context.expect_page() as retry:
        page.get_by_role('link', name='Open in new tab', exact=True).click()
    page = retry.value
    page.get_by_role('link', name='lesson.js').click(timeout=60000)
    expect(page.locator('.cm-content')).to_have_text('// Read the lesson')

    page.get_by_role('link', name='3D & CAD').click()
    cube = page.get_by_role('link', name='Sample cube')
    expect(cube).to_be_visible()
    assert modules == [coding, coding], modules
    pending[viewer] = None
    with page.expect_request(lambda r: urlparse(r.url).path == viewer):
        cube.click()
    expect(page.get_by_role('status').filter(has_text='Loading 3D viewer…')).to_be_visible()
    with page.expect_request(f'**/api/models/{model}', timeout=60000) as request:
        pending.pop(viewer).continue_()
    assert request.value.method == 'GET' and not writes, writes
    expect(page.get_by_text('Loading model…', exact=True)).to_be_visible()
    for route in metadata:
        route.fulfill(json={'model': None})
    expect(page.get_by_role('alert').filter(has_text='Couldn’t open this model')).to_be_visible()
    expect(page.get_by_role('button', name='Retry', exact=True)).to_be_visible()
    browser.close()
    print('PASS workspace and optional views survive failed imports and open mocked code and model data')
