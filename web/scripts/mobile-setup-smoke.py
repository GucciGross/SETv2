"""Actual shell at phone sizes; synthetic viewport/audio/server, not a physical iPhone test."""
import json
import os
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
artifacts = Path('/tmp/copilot-controls'); artifacts.mkdir(parents=True, exist_ok=True)
viewport_shim = """(() => {
  // Match an installed iOS Home Screen app. There is no Safari toolbar, so an
  // idle visualViewport shorter than innerHeight is stale WebKit state, not
  // usable screen geometry.
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
  const viewport = new EventTarget(); Object.assign(viewport, { height: innerHeight, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  window.resizeVisibleViewport = (height, top = 0, scale = 1) => {
    Object.assign(viewport, { height, offsetTop: top, scale }); viewport.dispatchEvent(new Event('resize'));
  };
  // A gesture-scoped recognizer catches an await/network hop before start().
  class Recognition {
    start() {
      window.recognitionStarts = (window.recognitionStarts || 0) + 1;
      window.recognitionInTap = window.event?.type === 'click';
      if (!window.recognitionInTap) throw new Error('Microphone startup lost the tap');
    }
    abort() {}
    stop() { this.onend?.(); }
  }
  window.SpeechRecognition = Recognition;
})();"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    # Includes compact phones, the 402x874 class from the physical iPhone QA,
    # and Pro Max-sized viewports. Layout is dimension-driven; these are only
    # regression probes, not device-specific branches in production code.
    for width, height in [(320, 568), (375, 667), (390, 844), (402, 874), (430, 932)]:
        page = browser.new_page(viewport={'width': width, 'height': height}, reduced_motion='reduce')
        page.add_init_script(viewport_shim)
        errors, providers, created, cap_calls = [], [], [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        state = {'connected': True, 'selected': False, 'busy': False, 'account': {'email': 'test@example.invalid', 'planType': 'plus'}, 'login': None, 'error': None}
        mode = {'codex': 'disabled', 'fail_voice': False, 'fail_usage': width == 390}
        cap_saves = []
        def transport(route):
            request = route.request; path = urlparse(request.url).path
            if path.endswith('/voice/capabilities'):
                cap_calls.append(path)
                if mode['fail_voice']: route.fulfill(status=503, json={'error': 'Offline'})
                else: route.fulfill(json={'serverTranscription': False, 'codexRealtime': {'enabled': False, 'selected': False}})
            elif path.endswith('/codex/capabilities'):
                route.fulfill(json={'available': mode['codex'] == 'enabled', 'deploymentMode': 'self-hosted'})
            elif path.endswith('/codex/account'): route.fulfill(json=state)
            elif path.endswith('/codex/selection'): route.fulfill(status=503, json={'error': 'Selection failed'})
            elif path.endswith('/usage'):
                if mode['fail_usage']: route.fulfill(status=503, json={'error': 'Unavailable'})
                else: route.fulfill(json={'month': '2026-12', 'billing': {'capTokens': 5100}, 'totals': []})
            elif path.endswith('/settings') and request.method == 'PATCH':
                cap_saves.append(request.post_data_json['settings']['billing'])
                route.fulfill(status=503 if len(cap_saves) == 1 else 200, json={})
            elif path.endswith('/providers/presets'):
                route.fulfill(json={'presets': [{'name': 'OpenAI', 'baseUrl': 'https://api.openai.com/v1',
                    'chatModel': 'preset-chat', 'embedModel': 'preset-embedding'}]})
            elif '/spaces/' in path and path.endswith('/providers'):
                if request.method == 'POST':
                    data = request.post_data_json; created.append(data)
                    if data['chatModel'] == 'invalid-model':
                        route.fulfill(status=422, json={'error': 'Chat test failed. Check the model ID.'})
                        return
                    providers.append({'id': 'local-model', 'name': data['name'], 'is_default': data['isDefault'], 'base_url': data['baseUrl'], 'chat_model': data['chatModel']})
                    route.fulfill(json={'provider': providers[-1], 'test': {'ok': True, 'detail': 'Chat verified.'}})
                else: route.fulfill(json={'providers': providers})
            elif path.endswith('/providers/local-model/test'): route.fulfill(status=503, json={'error': 'Endpoint unreachable'})
            else: route.fulfill(json={'settings': {}, 'pages': [], 'notebooks': [], 'databases': [], 'subjects': [], 'notifications': [], 'members': [], 'providers': [], 'presets': []})
        page.route('**/api/**', transport)
        try:
            page.goto(base + '/scripts/fixtures/copilot-controls.html', wait_until='domcontentloaded')
            dock = page.locator('.set-copilot-command-dock'); expect(dock).to_be_visible(timeout=60000)
            page.wait_for_function("document.documentElement.dataset.setViewport === 'standalone-css'")
            shell = page.locator('.app-shell')
            shell_box = shell.bounding_box(); dock_box = dock.bounding_box()
            assert abs(shell_box['height'] - height) < 2
            assert abs((dock_box['y'] + dock_box['height']) - (shell_box['y'] + shell_box['height'])) < 2, 'Mobile dock must meet the shell bottom without an artificial gap'

            # Reproduce WebKit's installed-app regression: after keyboard /
            # orientation churn visualViewport can remain much shorter even
            # though the layout viewport has recovered. The old implementation
            # trusted this value and created the physical-iPhone blank band.
            stale_height = max(320, height - 100)
            page.evaluate('(h) => resizeVisibleViewport(h)', stale_height)
            page.wait_for_timeout(50)
            assert abs(shell.bounding_box()['height'] - height) < 2, 'Idle standalone app must ignore stale short visualViewport.height'
            dock_box = dock.bounding_box(); shell_box = shell.bounding_box()
            assert abs((dock_box['y'] + dock_box['height']) - (shell_box['y'] + shell_box['height'])) < 2, 'Stale iOS VisualViewport must not create a bottom band'
            page.evaluate('(h) => resizeVisibleViewport(h)', height)

            # Inject only the environmental inset. Do not rewrite the shell's
            # padding: that would encode the old broken implementation in the test.
            page.evaluate("document.documentElement.style.setProperty('--set-safe-bottom', '34px')")
            page.wait_for_function("getComputedStyle(document.querySelector('.set-copilot-command-dock')).paddingBottom === '34px'")
            shell_box = shell.bounding_box(); dock_box = dock.bounding_box()
            assert abs((dock_box['y'] + dock_box['height']) - (shell_box['y'] + shell_box['height'])) < 2
            assert page.evaluate("""() => {
              const dock = document.querySelector('.set-copilot-command-dock');
              const shell = document.querySelector('.app-shell').getBoundingClientRect();
              return dock.contains(document.elementFromPoint(shell.width / 2, shell.bottom - 1));
            }"""), 'A bounding box at the bottom is insufficient: the dock must not be clipped'
            page.evaluate("document.documentElement.style.removeProperty('--set-safe-bottom')")
            expect(page.get_by_role('button', name='AI connection settings')).to_be_visible()

            # Full height from the first welcome frame, before a message is sent.
            # Phones open Copilot from the header; the popup starts on the text welcome frame.
            page.get_by_role('button', name='Open Copilot', exact=True).click()
            popup = page.locator('[data-copilot-popup]'); expect(popup).to_be_visible()
            page.wait_for_function('(height) => Math.abs(document.querySelector("[data-copilot-popup]").getBoundingClientRect().height-height)<2', arg=height)
            assert abs(popup.bounding_box()['y']) < 2

            # In an installed app, the VisualViewport is authoritative only while
            # a text editor is actually focused (the on-screen keyboard case).
            text_input = popup.locator('textarea').last
            expect(text_input).to_be_visible(); text_input.focus()
            page.evaluate('resizeVisibleViewport(410, 45)')
            page.wait_for_function('document.querySelector(".app-shell").getBoundingClientRect().height === 410')
            assert abs(shell.bounding_box()['y'] - 45) < 2
            assert abs(popup.bounding_box()['height'] - 410) < 2
            assert abs(popup.bounding_box()['y'] - 45) < 2
            page.evaluate('resizeVisibleViewport(205, 90, 2)')
            page.wait_for_timeout(50)
            assert abs(shell.bounding_box()['height'] - 410) < 2, 'Pinch zoom must not reflow the app'
            page.evaluate('resizeVisibleViewport(410, 45, 1)')

            # If WebKit fails to restore visualViewport after the keyboard closes,
            # blur/focusout must immediately restore the full layout viewport.
            page.evaluate("document.activeElement?.blur()")
            page.wait_for_function('(height) => Math.abs(document.querySelector(".app-shell").getBoundingClientRect().height-height)<2', arg=height)
            assert abs(shell.bounding_box()['y']) < 2
            page.evaluate('(h) => resizeVisibleViewport(h)', height)

            # No capability request between tap and speech recognition startup.
            before = len(cap_calls)
            popup.locator('.set-copilot-mode--compact').get_by_role('button', name='Talk to Copilot', exact=True).click()
            page.wait_for_function('window.recognitionStarts > 0')
            assert page.evaluate('window.recognitionInTap'), 'Recognition must start inside the user gesture'
            assert len(cap_calls) == before, 'Voice tap unexpectedly fetched capabilities'
            expect(popup.locator('[data-set-voice-orb]')).to_be_visible()
            popup.locator('.set-copilot-mode--compact').get_by_role('button', name='Stop recording and send to Copilot').click()
            expect(popup.get_by_role('alert')).to_contain_text('No speech was heard')

            # Direct recovery path closes capture/popup and opens AI Providers.
            popup.get_by_role('button', name='AI connection settings').first.click()
            expect(popup).not_to_be_visible()
            expect(page.get_by_role('button', name='AI Providers', exact=True)).to_have_attribute('aria-pressed', 'true')
            agent_link = page.get_by_role('link', name='Connect an agent with MCP')
            expect(agent_link).to_be_in_viewport()
            expect(agent_link).to_have_attribute('href', re.compile(r'/settings\?tab=mcp$'))
            setup = page.get_by_role('region', name='Codex in SET Copilot')
            expect(setup).to_be_visible()
            expect(setup.locator('pre')).to_be_hidden()
            setup.get_by_text('Server setup', exact=True).click()
            expect(setup.locator('pre')).to_be_visible()
            expect(setup).to_contain_text('SET_CODEX_OAUTH_ENABLED=1')
            assert setup.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
            expect(setup).to_contain_text('docker compose up -d --build')
            page.screenshot(path=str(artifacts / f'mobile-setup-{width}.png'))

            # Enabling/rechecking the deployment reveals existing official sign-in.
            mode['codex'] = 'enabled'
            setup.get_by_role('button', name='Recheck Codex').click()
            card = page.get_by_role('region', name='Codex in SET Copilot')
            checkbox = card.get_by_role('checkbox', name='Use Codex for my Copilot')
            expect(checkbox).to_be_visible()
            expect(card).to_contain_text('workspace content to OpenAI')
            expect(card).to_contain_text('private Codex directory')
            checkbox.click()
            expect(card.get_by_role('alert')).to_contain_text('Selection failed')
            expect(checkbox).not_to_be_checked()

            if width == 390:
                usage_error = page.get_by_role('alert').filter(has_text='Couldn’t load usage')
                expect(usage_error).to_be_visible()
                expect(page.get_by_text('0 tokens this month')).to_have_count(0)
                expect(page.get_by_role('button', name='Save caps')).to_have_count(0)
                mode['fail_usage'] = False
                usage_error.get_by_role('button', name='Try again').click()
                expect(page.get_by_label('Monthly token cap')).to_have_value('5100')
                spend = page.get_by_label('Monthly spend cap')
                spend.fill('12.5')
                caps = page.get_by_role('button', name='Save caps')
                caps.click()
                expect(page.get_by_role('alert').filter(has_text='Couldn’t confirm the caps')).to_be_visible()
                expect(spend).to_have_value('12.5')
                caps.click()
                expect(page.get_by_text('Caps saved.')).to_be_visible()
                assert cap_saves == [{'capTokens': 5100, 'capUsd': 12.5}] * 2
            # Reachable LLM form, first provider default, masked/cleared key, visible errors.
            page.get_by_role('button', name='Test and save', exact=True).click()
            expect(page.get_by_role('alert').filter(has_text='Enter a provider name')).to_be_visible()
            page.get_by_role('button', name='OpenAI', exact=True).click()
            page.get_by_role('textbox', name='Provider name', exact=True).fill('My Ollama')
            page.get_by_role('textbox', name='Provider base URL').fill('http://192.168.1.50:11434/v1')
            expect(page.get_by_label('Embedding model', exact=True)).to_have_value('')
            model = page.get_by_role('textbox', name='Chat model', exact=True)
            model.fill('invalid-model')
            key = page.get_by_label('Provider API key'); expect(key).to_have_attribute('type', 'password'); key.fill('synthetic-not-a-secret')
            save = page.get_by_role('button', name='Test and save', exact=True)
            save.click()
            expect(page.get_by_role('alert').filter(has_text='Chat test failed')).to_be_visible()
            assert not providers
            expect(key).to_have_value('synthetic-not-a-secret')
            model.fill('local-model')
            default = page.get_by_role('checkbox', name='The first chat model becomes the default')
            expect(default).to_be_checked()
            expect(default).to_be_disabled()
            save.click()
            saved_provider = page.locator('.set-card').filter(has=page.get_by_role('button', name='Remove My Ollama', exact=True))
            expect(saved_provider).to_contain_text('My Ollama')
            expect(saved_provider).to_contain_text('default')
            expect(saved_provider).to_contain_text('Chat verified.')
            assert len(created) == 2 and created[1]['isDefault'] and created[1]['embedModel'] is None
            expect(key).to_have_value('')
            page.get_by_role('button', name='Test', exact=True).click()
            expect(page.get_by_text('Endpoint unreachable', exact=True)).to_be_visible()
            voice = page.get_by_role('region', name='Voice setup'); expect(voice).to_be_visible()
            assert page.evaluate('window.controlsFixture.permissionRequests') == 0, 'Setup must not request microphone permission'
            speech_setup = voice.get_by_text('Configure server transcription', exact=True)
            speech_setup.click()
            expect(voice.get_by_text('TRANSCRIBE_API_KEY', exact=True)).to_be_visible()
            assert voice.evaluate('el => el.scrollWidth <= el.clientWidth')
            speech_setup.click()
            assert page.evaluate('window.controlsFixture.permissionRequests') == 0
            mode['fail_voice'] = True
            voice.get_by_role('button', name='Recheck voice setup').click()
            expect(voice.get_by_role('status')).to_contain_text('could not be checked')
            mode['fail_voice'] = False
            voice.get_by_role('button', name='Recheck voice setup').click()
            expect(speech_setup).to_be_visible()
            assert page.evaluate('window.controlsFixture.permissionRequests') == 0

            # Landscape restore without leaving a gap in the shell.
            page.set_viewport_size({'width': 844, 'height': 390})
            page.evaluate('resizeVisibleViewport(390)')
            page.wait_for_function('document.querySelector(".app-shell").getBoundingClientRect().height === 390')
            assert not errors, errors
            print('PASS mobile setup', width, height, 'standalone stale-viewport/safe-area/keyboard/zoom, gesture, no-speech, setup, provider save/test, selection rollback')
        except Exception:
            page.screenshot(path=str(artifacts / f'mobile-setup-{width}-failure.png'), full_page=True)
            (artifacts / f'mobile-setup-{width}-errors.json').write_text(json.dumps(errors))
            raise
        finally: page.close()
    browser.close()
