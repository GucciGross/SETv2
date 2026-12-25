"""Search models in Intelligence settings. No provider or external service is contacted."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.getenv('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in ('127.0.0.1', 'localhost')
space = '10000000-0000-4000-8000-000000000001'
provider = '20000000-0000-4000-8000-000000000002'
settings = f'{base}/app/space/{space}/settings?tab=intelligence'
models = dict(embedding='all-MiniLM-L6-v2', reranking='ms-marco-MiniLM-L-6-v2')
local = dict(cpu=1, memoryMiB=640, recommendation='embedding', models=models)
shots = os.getenv('SET_DESIGN_SCREENSHOTS')


def exercise(browser, width):
    role, manage, failure = 'owner', True, None
    info = dict(enabled=False, state=dict(status='disabled', remaining=3, total=3, indexed=0,
                                        indexingPercentage=0, localOnly=False))
    catalog = dict(local=local, estimatedTokens=2340, providers=[
        dict(id=provider, name='Workspace API', embed_model='embed', chat_model='chat')])
    page = browser.new_page(viewport=dict(width=width, height=800), reduced_motion='reduce', service_workers='block')
    errors, writes, held, reads, reviews = [], [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route_web_socket('**/*', lambda socket: None)

    def transport(route):
        req, url = route.request, urlsplit(route.request.url)
        if url.netloc != urlsplit(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        path = url.path.split(f'/api/spaces/{space}/')[-1]
        if path in ('intelligence', 'intelligence/models') and req.method == 'GET':
            reads.append(path)
            if failure == 'hold':
                held.append(route)
                return
            if failure == path:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=catalog if path.endswith('models') else dict(info, owner=role == 'owner', manageModels=manage))
        if path == 'intelligence' and req.method == 'POST':
            if failure == 'search':
                return route.fulfill(status=503, json={})
            hits = [] if failure == 'empty' else [
                dict(id=space, revision='a' * 32, kind='page', marker=1, title='Return slips', locator='',
                     excerpt='Print the slip before shelving.', updated_at='2026-01-06T12:00:00Z',
                     reasons=['Keyword match'], verified=False, superseded=True)]
            return route.fulfill(json=dict(hits=hits, ms=8, evidence=dict(confidence='limited', confidencePercentage=0,
                                                                       distinctRelevantSources=0, flags=[])))
        if path == 'intelligence/review' and req.method == 'POST':
            reviews.append(req.post_data_json)
            return route.fulfill(json=dict(decision='verified'))
        if path == 'intelligence/ask' and req.method == 'POST':
            if failure == 'ask':
                return route.fulfill(status=503, json={})
            return route.fulfill(json=dict(answer='## Books on hold\nPrint a slip. [1]', mode='extractive',
                indexingPercentage=100, confidencePercentage=65, confidenceBasis='Review the original passage.',
                sources=[dict(kind='page', marker=1, title='Holds', locator='', url=f'/app/space/{space}/page/{space}',
                              excerpt='## Books on hold\nPrint a slip.')]))
        if path.startswith('intelligence/') and req.method == 'POST':
            body = req.post_data_json
            writes.append((path, body))
            if path == 'intelligence/test' and failure == 'test':
                return route.fulfill(status=422, json=dict(error='Embedding test failed. Check the embedding model and provider endpoint.'))
            if path == 'intelligence/configure':
                catalog['choices'] = body
                info.update(enabled=True, state=dict(info['state'], status='indexing',
                                                    localOnly=body['localOnly'], embeddingModel=body['embedding']['model']))
            return route.fulfill(json=dict(dimensions=384, saved=path.endswith('configure')))
        return route.fulfill(json=dict(
            user=dict(id='test', name='Sam', email='sam@example.invalid', onboarding=dict(welcomed=True)),
            spaces=[dict(id=space, name='Team handbook', kind='team', role=role, permissions=['models'] if manage else [])],
            settings={}, pages=[], notebooks=[], subjects=[], tasks=[], paths=[], providers=[], members=[],
            notifications=[], databases=[]))

    page.route('**/*', transport)
    page.add_init_script("localStorage.setItem('set_token','fixture-only')")
    panel = page.get_by_role('region', name='Intelligence models')

    def button(label):
        return panel.get_by_role('button', name=label, exact=True)

    def capture(name, container=panel):
        assert container.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if shots:
            Path(shots).mkdir(exist_ok=True, parents=True)
            page.evaluate('document.fonts.ready')
            page.screenshot(path=Path(shots) / f'search-{name}-{width}.png', animations='disabled')

    failure = 'hold'
    page.goto(settings, wait_until='domcontentloaded')
    expect(panel.get_by_text('Checking models…')).to_be_visible(timeout=45000)
    capture('loading')
    failure = 'intelligence'
    for request in held:
        request.fulfill(status=503, json={})
    expect(panel.get_by_role('alert')).to_contain_text('refresh')
    capture('unavailable')
    failure = None
    button('Try again').click()
    expect(button('Enable SET Local')).to_be_visible()
    expect(panel.get_by_role('progressbar')).to_have_count(0)
    capture('setup')
    panel.get_by_text('Search models', exact=True).click()
    local_only = panel.get_by_role('checkbox')
    local_only.uncheck()
    expect(button('Find Ollama or LM Studio models')).to_be_visible()
    panel.get_by_label('Embedding provider').select_option(provider)
    model = panel.get_by_label('Embedding model')
    model.fill('custom-embed')
    failure = 'test'
    button('Test models').click()
    failure_text = panel.get_by_role('alert')
    expect(failure_text).to_contain_text('Embedding test failed')
    expect(failure_text).to_be_in_viewport()
    capture('failed')
    model.fill('custom-embed-v2')
    expect(failure_text).to_have_count(0)
    failure = 'intelligence/models'
    button('Refresh status').click()
    expect(failure_text).to_contain_text('Your edits are still here')
    expect(model).to_have_value('custom-embed-v2')
    expect(button('Save and index')).to_be_disabled()
    failure = None
    button('Try again').click()
    expect(model).to_be_enabled()
    expect(model).to_have_value('custom-embed-v2')
    button('Test models').click()
    expect(panel.get_by_text('Models verified', exact=False)).to_be_in_viewport()
    assert len(writes) == 2 and all(path == 'intelligence/test' for path, _ in writes)
    button('Save and index').click()
    expect(panel.get_by_text('Models saved.')).to_be_visible()
    expect(panel.get_by_role('progressbar')).to_be_visible()
    expect(button('Discard edits')).to_have_count(0)
    expect(model).to_have_value('custom-embed-v2')
    assert writes[-1][0] == 'intelligence/configure' and writes[-1][1] == writes[1][1]
    panel.scroll_into_view_if_needed()
    page.get_by_role('heading', name='Workspace search').scroll_into_view_if_needed()
    capture('indexing')
    dialog = page.get_by_role('dialog', name='SET Intelligence')
    query = dialog.get_by_label('Search workspace knowledge')
    search = dialog.get_by_role('button', name='Search', exact=True)
    ask = dialog.get_by_role('button', name='Ask', exact=True)
    details = dialog.get_by_text('Details and feedback')
    button('Try search').focus()
    button('Try search').press('Enter')
    expect(query).to_be_focused()
    if width == 320:
        assert query.bounding_box()['width'] > 220
    query.fill('returns dashboard')
    failure = 'search'
    search.click()
    expect(dialog.get_by_role('alert')).to_contain_text('Search failed')
    expect(query).to_have_value('returns dashboard')
    failure = 'empty'
    query.press('Enter')
    expect(dialog.get_by_text('No matches.', exact=False)).to_be_visible()
    capture('empty', dialog)
    failure = None
    search.click()
    warning = dialog.get_by_text('Superseded revision', exact=True)
    expect(warning).to_be_visible()
    assert warning.bounding_box()['y'] < dialog.get_by_text('Print the slip before shelving.').bounding_box()['y']
    capture('historical', dialog)
    details.click()
    verify = dialog.get_by_role('button', name='Verify', exact=True)
    confirm = page.get_by_role('dialog', name='Verify this revision?')
    verify.click()
    expect(confirm).to_contain_text('aaaaaaaa')
    confirm.get_by_role('button', name='Cancel').click()
    assert not reviews
    verify.click()
    failure = 'search'
    confirm.get_by_role('button', name='Verify', exact=True).click()
    expect(dialog.get_by_role('alert')).to_contain_text('Feedback saved')
    assert reviews == [dict(kind='page', id=space, revision='a'*32, decision='verified')]
    failure = None
    ask.click()
    expect(dialog.get_by_text('From the source')).to_be_visible()
    expect(dialog.locator('strong').filter(has_text='Books on hold')).to_be_visible()
    dialog.get_by_text('[1] Holds', exact=False).click()
    expect(dialog.get_by_role('link', name='Open source')).to_have_attribute('href', f'/app/space/{space}/page/{space}')
    failure = 'ask'
    ask.click()
    expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t get an answer')
    expect(dialog.get_by_role('region', name='Answer')).to_have_count(0)
    failure = None
    page.keyboard.press('Escape')
    expect(button('Try search')).to_be_focused()
    role = 'viewer'
    page.reload(wait_until='domcontentloaded')
    expect(model).to_have_value('custom-embed-v2')
    expect(button('Find Ollama or LM Studio models')).to_have_count(0)
    expect(panel.get_by_role('link', name='Manage AI providers')).to_have_count(0)
    local_only.check()
    expect(panel.get_by_label('Reranking provider')).to_have_value('')
    button('Discard edits').click()
    expect(model).to_have_value('custom-embed-v2')
    manage = False
    button('Refresh status').click()
    expect(panel.get_by_text('Ask a workspace owner', exact=False)).to_be_visible()
    expect(model).to_have_count(0)
    expect(button('Enable SET Local')).to_have_count(0)
    reads.clear()
    page.reload(wait_until='domcontentloaded')
    expect(panel.get_by_text('Ask a workspace owner', exact=False)).to_be_visible()
    assert 'intelligence/models' not in reads and len(writes) == 3
    capture('viewer')
    button('Try search').click()
    expect(ask).to_have_count(0)
    query.fill('return')
    search.click()
    details.click()
    expect(verify).to_have_count(0)
    expect(dialog.get_by_role('button', name='Useful')).to_be_visible()
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('SET_BROWSER_EXECUTABLE'))
    for width in (1360, 320):
        exercise(browser, width)
    browser.close()
print('Intelligence settings passed on desktop and mobile')
