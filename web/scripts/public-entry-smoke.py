"""Guard the signed-out transfer size on the disposable Nginx builds, independent of runner speed."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


def check(browser, protocol, port):
    base = f'{protocol}://127.0.0.1:{int(port)}'
    page = browser.new_page(service_workers='block', ignore_https_errors=protocol == 'https')
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
    assets, failures = [], []
    page.on('pageerror', lambda error: failures.append(error.name))
    page.on('response', lambda r: assets.append(r) if urlparse(r.url).path.startswith('/assets/') else None)
    page.goto(base + '/app/space/20000000-0000-4000-8000-000000000002/tasks')
    expect(page.locator('#email')).to_be_visible()
    expect(page.get_by_text('Sign in to open your workspace link.')).to_be_visible()
    # Wait for any eagerly imported scripts before summing the actual response bodies.
    page.wait_for_load_state('networkidle')
    assert not failures, failures
    assert not page.locator('style[data-copilotkit]').count(), 'Workspace styles loaded before sign-in'
    sizes = page.evaluate("""() => performance.getEntriesByType('resource')
        .filter(r => r.name.startsWith(location.origin + '/assets/') && r.name.endsWith('.js'))
        .map(r => [r.encodedBodySize, r.decodedBodySize])""")
    encoded = sum(row[0] for row in sizes)
    decoded = sum(row[1] for row in sizes)
    # Allow substantial headroom for routine changes. Loading the workspace,
    # Copilot or the editor on this path would exceed the public entry budget.
    assert 0 < encoded < 256 * 1024 and encoded < decoded < 1024 * 1024, (encoded, decoded)
    for extension in ('.css', '.js'):
        responses = [r for r in assets if r.url.endswith(extension)]
        assert any(r.headers.get('content-encoding') == 'gzip' for r in responses), extension
        assert all('immutable' in r.headers.get('cache-control', '') for r in responses), extension
    page.close()
    print(f'PASS {protocol} shared-link sign-in, {encoded} bytes of JS over the wire ({decoded} decoded)')


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    check(browser, 'http', os.environ.get('SET_TEST_PORT', 8088))
    check(browser, 'https', os.environ.get('SET_TEST_TLS_PORT', 8448))
    browser.close()
