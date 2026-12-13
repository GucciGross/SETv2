"""Real notebook UI and SSE parser with synthetic local HTTP, sockets and stream data."""
import os
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space, notebook, other, session, source = [str(uuid4()) for _ in range(5)]
path = f'/app/space/{space}/notebook/'
first = {'marker': 1, 'sourceId': source, 'sourceName': 'Desk notes', 'pageLabel': 'p. 4',
         'heading': 'Returns', 'chunkId': str(uuid4()), 'quote': 'Check the blue tray. <i>Once</i> per shift.'}
second = {**first, 'marker': 2, 'pageLabel': 'p. 9', 'chunkId': str(uuid4()), 'quote': 'Sign the log.'}
unused = {**first, 'marker': 3, 'pageLabel': 'p. 12', 'chunkId': str(uuid4())}
outside = {**first, 'marker': 8, 'sourceId': str(uuid4()), 'sourceName': 'Unrelated book'}


def exercise(browser, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 670 if mobile else 820},
                            has_touch=mobile, is_mobile=mobile, reduced_motion='reduce', service_workers='block')
    errors, reads, outbound = [], [], []
    indexed = mobile
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route_web_socket('**/*', lambda socket: None)
    # A buffered fulfill cannot pause the stream between prose and source metadata.
    page.add_init_script(r"""
      localStorage.setItem('set_token', 'fixture-only')
      const realFetch = window.fetch
      window.asks = []
      window.fetch = (url, options) => {
        if (typeof url !== 'string' || !url.endsWith('/chat')) return realFetch(url, options)
        window.asks.push([url, JSON.parse(options.body)])
        const stream = new ReadableStream({start(controller) {
          window.eventForChat = ([event, data]) => {
            controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
            if (event === 'done' || event === 'error') controller.close()
          }
        }})
        return Promise.resolve(new Response(stream, {headers: {'content-type': 'text/event-stream'}}))
      }
    """)

    def transport(route):
        url = urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            outbound.append(url.netloc)
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == f'/api/notebooks/{notebook}':
            reads.append(url.path)
            return route.fulfill(json={'notebook': {'id': notebook, 'space_id': space, 'title': 'Library'},
                                       'sources': [{'id': source, 'name': 'Desk notes', 'kind': 'pdf', 'chunk_count': 3,
                                                    'status': 'ready' if indexed else 'embedding'}]})
        if url.path == f'/api/notebooks/{other}':
            return route.fulfill(json={'notebook': {'id': other, 'space_id': str(uuid4()), 'title': 'Wrong space'}, 'sources': []})
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': 'editor'}],
            'pages': [], 'settings': {'surfaces': {}}, 'notebooks': [], 'databases': [], 'subjects': [],
            'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
            'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        })

    def emit(event, **data):
        page.evaluate('args => window.eventForChat(args)', [event, data])

    page.route('**/*', transport)
    page.goto(base + path + notebook, wait_until='domcontentloaded')
    chat = page.get_by_role('button', name='Chat', exact=True)
    expect(chat).to_be_visible(timeout=60000)
    if not mobile:
        expect(page.get_by_text('embedding…', exact=True)).to_be_visible()
        indexed = True
        expect(page.get_by_text('ready', exact=True)).to_be_visible()
    ready_reads = len(reads)
    chat.click()
    history = page.get_by_role('region', name='Notebook conversation')
    prompt = page.get_by_role('textbox', name='Ask about your sources')
    prompt.fill('What should I check?')
    prompt.press('Enter')
    expect(history.get_by_role('status')).to_be_visible()
    assert page.evaluate('asks') == [[f'/api/spaces/{space}/chat', {'notebookId': notebook, 'message': 'What should I check?'}]]
    emit('meta', sessionId=session)
    emit('text', delta='Check the **tray** [1')
    expect(history.locator('strong')).to_have_text('tray')
    emit('text', delta='] and the log [2]. Repeat [1].\n\nMissing [99] [8]. Code `[3]`.\n\n<img src="https://invalid.example/track">')
    emit('sources', hits=[outside])
    expect(history.get_by_role('button')).to_have_count(0)
    emit('done', citations=[second, first, unused, outside])
    refs = history.get_by_role('group', name='Cited excerpts')
    expect(refs.get_by_role('button')).to_have_count(2)
    expect(history.locator('img, script, iframe, a')).to_have_count(0)
    expect(history).not_to_contain_text('Unrelated book')
    expect(history.get_by_text('Other retrieved excerpts (1)')).to_be_visible()
    mark = history.get_by_role('button', name='[1] Desk notes · p. 4', exact=True)
    expect(mark).to_have_count(3)  # two mentions and one shared source control
    if mobile:
        mark.first.tap()
    else:
        mark.first.focus()
        expect(page.get_by_role('tooltip')).to_contain_text('Check the blue tray')
        mark.first.press('Enter')
    excerpt = history.get_by_role('region', name='Source excerpt [1] Desk notes · p. 4')
    expect(excerpt).to_be_focused()
    expect(excerpt.locator('blockquote')).to_have_text(first['quote'])
    expect(excerpt.locator('i')).to_have_count(0)
    expect(mark.last).to_have_attribute('aria-expanded', 'true')
    assert history.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    page.get_by_role('button', name='Sources', exact=True).click()
    chat.click()
    expect(excerpt).to_be_visible()
    if mobile:
        excerpt.get_by_role('button', name='Close source excerpt').tap()
    else:
        excerpt.press('Escape')
    expect(mark.first).to_be_focused()
    refs.get_by_role('button', name='[2] Desk notes · p. 9').click()
    expect(history.get_by_text(second['quote'])).to_be_visible()
    prompt.fill('Next?')
    prompt.press('Enter')
    page.wait_for_function('asks.length === 2')
    assert page.evaluate('asks[1][1].sessionId') == session
    emit('text', delta='Another [1]')
    emit('error', message='<script>PRIVATE DETAIL</script>')
    expect(history.get_by_role('alert')).to_contain_text('interrupted')
    expect(history).not_to_contain_text('PRIVATE DETAIL')
    expect(mark).to_have_count(3)
    if not mobile:
        page.wait_for_timeout(1600)  # one complete ingestion polling interval
    assert len(reads) == ready_reads, 'A ready notebook should not poll'
    page.evaluate("path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }", path + other)
    expect(page.get_by_role('alert')).to_contain_text('unavailable in this workspace')
    expect(page.get_by_text('What should I check?')).to_have_count(0)
    assert not errors and 'invalid.example' not in outbound, (errors, outbound)
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, mobile=False)
    exercise(browser, mobile=True)
    browser.close()
    print('PASS notebook SSE, citation identity, keyboard, touch, safe text and workspace boundaries')
