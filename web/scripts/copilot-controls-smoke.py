"""Actual SET shell, popup and personal settings; fake external agent/audio/account only."""
import json
import os
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from settings_navigation import open_ai_providers

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
artifacts = Path('/tmp/copilot-controls'); artifacts.mkdir(parents=True, exist_ok=True)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for name, width, settings in [('phone', 390, False), ('small-phone', 320, False), ('desktop', 1440, False), ('account', 390, True), ('catalog-unavailable', 390, True), ('catalog-malformed', 390, True), ('voice-settings', 390, True), ('voice-catalog-unavailable', 390, True), ('cloud', 390, True)]:
        page = browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce')
        errors, uploads, selections, model_saves, catalogs = [], [], [], [], []
        fail_model_save = False
        defer_model_save, pending_models = False, []
        voice_sessions, voice_deletes, voice_catalog_requests = [], [], []
        pending_voices, defer_voices = [], False
        native_voice = name in ('voice-settings', 'voice-catalog-unavailable')
        account = {'connected': False, 'selected': False, 'busy': False, 'account': None, 'login': None, 'error': None, 'selectedModel': None}
        page.on('pageerror', lambda e: errors.append(str(e)))
        if native_voice:
            # WebRTC is faked (the fixture microphone is); signaling routes stay real mocks.
            # Installed for the whole page so the production mic click runs end to end.
            page.add_init_script("window.RTCPeerConnection = class FakePC { constructor() { this.connectionState = 'new'; this.iceGatheringState = 'complete'; this.localDescription = { sdp: 'v=0\\r\\nm=audio 9' }; } addEventListener() {} removeEventListener() {} createDataChannel() {} addTrack() {} async createOffer() { return { type: 'offer', sdp: 'v=0' }; } async setLocalDescription() {} async setRemoteDescription() {} close() {} }")
        def transport(route):
            request = route.request; path = urlparse(request.url).path
            if path.endswith('/voice/capabilities'):
                route.fulfill(json={'serverTranscription': True, **({'codexRealtime': {'enabled': True, 'selected': True, 'experimental': True}} if native_voice else {})})
            elif path.endswith('/voice/codex/voices'):
                voice_catalog_requests.append(path)
                if name == 'voice-catalog-unavailable' and len(voice_catalog_requests) == 1: route.fulfill(status=503, json={'error': 'Voice catalog unavailable'})
                elif defer_voices: pending_voices.append(route) # response held back: fulfilled manually, late
                else: route.fulfill(json={'v1': ['alloy'], 'v2': ['cedar', 'maple'], 'defaultV1': 'alloy', 'defaultV2': 'cedar'})
            elif request.method == 'POST' and path.endswith('/voice/codex/sessions'):
                voice_sessions.append(request.post_data_json)
                route.fulfill(json={'sessionId': '22222222-2222-4222-8222-222222222222', 'sdp': 'v=0\r\nm=audio 9'})
            elif request.method == 'DELETE' and '/voice/codex/sessions/' in path:
                voice_deletes.append(path); route.fulfill(json={'stopped': True})
            elif request.method == 'GET' and '/voice/codex/sessions/' in path and path.endswith('/events'):
                route.fulfill(json={'events': [], 'cursor': 0})
            elif path.endswith('/voice/transcribe'):
                uploads.append(path); route.fulfill(json={'text': 'Summarize the joint limits'})
            elif path.endswith('/codex/capabilities'): route.fulfill(json={'available': name != 'cloud'})
            elif path.endswith('/codex/login'):
                account['login'] = {'userCode': 'TEST-1234', 'verificationUrl': 'https://auth.openai.com/codex/device'}
                route.fulfill(json=account)
            elif path.endswith('/codex/login/cancel'):
                account['login'] = None; route.fulfill(json=account)
            elif path.endswith('/codex/logout'):
                account.update(connected=False, selected=False, account=None, login=None); route.fulfill(json={'disconnected': True})
            elif path.endswith('/codex/selection'):
                selections.append(request.post_data_json); account['selected'] = request.post_data_json['enabled']; route.fulfill(json={'selected': account['selected']})
            elif path.endswith('/codex/models'):
                catalogs.append(account['connected'])
                if name == 'catalog-unavailable': route.fulfill(status=503, json={'error': 'Catalog unavailable'})
                elif name == 'catalog-malformed': route.fulfill(json={'settings': {}})
                else: route.fulfill(json={'models': [{'id': 'model-a', 'displayName': 'Model A', 'description': '', 'isDefault': True, 'hidden': False, 'supportedReasoningEfforts': ['low', 'high', 'xhigh']}, {'id': 'model-b', 'displayName': 'Model B', 'description': '', 'isDefault': False, 'hidden': False, 'supportedReasoningEfforts': []}] if account['connected'] else [], 'selectedModel': account['selectedModel']})
            elif path.endswith('/codex/model'):
                model_saves.append(request.post_data_json)
                if defer_model_save: pending_models.append(route)
                elif fail_model_save: route.fulfill(status=503, json={'error': 'Model save failed'})
                else:
                    body = request.post_data_json
                    account['selectedModel'] = body['model']
                    if 'effort' in body: account['selectedEffort'] = body['effort']
                    else: account['selectedEffort'] = None
                    route.fulfill(json={'selectedModel': body['model'], 'selectedEffort': account['selectedEffort']})
            elif path.endswith('/codex/account'): route.fulfill(json=account)
            else: route.fulfill(json={'settings': {}, 'pages': [], 'notebooks': [], 'databases': [], 'subjects': [], 'notifications': [], 'providers': [], 'presets': [], 'members': []})
        page.route('**/api/**', transport)
        try:
            page.goto(base + '/scripts/fixtures/copilot-controls.html' + ('?settings=1' if settings else ''), wait_until='domcontentloaded')
            dock = page.locator('.set-copilot-command-dock')
            expect(dock).to_be_visible(timeout=60000)
            # Phones have no dock rocker: Copilot opens from the header and the popup carries the compact rocker.
            phone = width < 768
            popup = page.locator('[data-copilot-popup]')
            header = popup.locator('.set-copilot-mode--compact')
            def open_copilot():
                if phone:
                    # A reopen right after a close is swallowed while the panel is still tearing down.
                    page.wait_for_function("() => !document.querySelector('[data-copilot-popup]') && document.querySelector(\"[data-slot='chat-toggle-button']\")?.getAttribute('data-state') !== 'open'", timeout=15000)
                    page.get_by_role('button', name='Open Copilot', exact=True).click()
                    expect(popup).to_be_visible()
                # Desktop opens the popup from the closed dock rocker (mic.click below).
            mic = header.get_by_role('button', name='Talk to Copilot', exact=True) if phone else dock.get_by_role('button', name='Talk to Copilot', exact=True)
            if phone:
                open_copilot(); expect(mic).to_be_enabled()
                popup.locator('[data-testid="copilot-close-button"]').click(); expect(popup).to_have_count(0)
            else:
                expect(mic).to_be_enabled()
            if settings:
                open_ai_providers(page)
                card = page.get_by_role('region', name='Codex · Sign in with ChatGPT')
                if name in ('voice-settings', 'voice-catalog-unavailable'):
                    voice_card = page.get_by_role('region', name='Voice setup')
                    expect(voice_card).to_be_visible()
                    if name == 'voice-catalog-unavailable':
                        expect(voice_card.get_by_role('alert')).to_have_text('Voice catalog unavailable')
                        # Fails closed: no picker, and picking is impossible while the catalog is down.
                        expect(voice_card.get_by_role('combobox', name='Voice')).to_have_count(0)
                        assert voice_sessions == [], 'No audio session may start while the voice catalog is unavailable'
                        if os.environ.get('SET_DESIGN_SCREENSHOTS'):
                            shots = Path(os.environ['SET_DESIGN_SCREENSHOTS'])
                            shots.mkdir(parents=True, exist_ok=True)
                            voice_card.screenshot(path=shots / 'voice-retry.png')
                        voice_card.get_by_role('button', name='Retry voices').click()
                        expect(voice_card.get_by_role('combobox', name='Voice')).to_be_visible()
                        expect(voice_card.get_by_role('alert')).to_have_count(0)
                        assert len(voice_catalog_requests) == 2 and not voice_sessions
                        if os.environ.get('SET_DESIGN_SCREENSHOTS'):
                            voice_card.screenshot(path=shots / 'voice-options.png')
                        print('PASS', name, 'voice catalog fails closed and recovers without audio')
                        assert not errors, errors
                        continue
                    picker = voice_card.get_by_role('combobox', name='Voice')
                    expect(picker).to_be_visible()
                    expect(picker).to_have_value('')
                    # Neutral protocol groups, not model-tier labels.
                    expect(picker.locator('optgroup[label="Voices (v1 protocol)"]')).to_have_count(1)
                    expect(picker.locator('optgroup[label="Voices (v2 protocol)"]')).to_have_count(1)
                    expect(picker.locator('optgroup[label="Voices (v1 protocol)"] option[value="alloy"]')).to_have_count(1)
                    expect(picker.locator('optgroup[label="Voices (v2 protocol)"] option[value="cedar"]')).to_have_count(1)
                    # Selection HOLDS (reactive store rerender): the regression the module-global setter hid.
                    picker.select_option('cedar')
                    expect(picker).to_have_value('cedar')
                    assert voice_sessions == [], 'Picking a voice must not start an audio session'
                    assert voice_deletes == [], 'Picking a voice must not create or delete an audio session'
                    # The REAL production path: mic click → provider start() → client reads the
                    # store choice → POST carries the voice. No synthetic client re-creation.
                    open_copilot()
                    mic = header.get_by_role('button', name='Talk to Copilot', exact=True) if phone else dock.get_by_role('button', name='Talk to Copilot', exact=True)
                    expect(mic).to_be_enabled()
                    with page.expect_response('**/api/copilot/voice/codex/sessions') as session_response:
                        mic.click()
                    popup = page.locator('[data-copilot-popup]')
                    expect(popup).to_be_visible()
                    expect(popup.locator('[data-set-voice-orb]')).to_be_visible()
                    assert session_response.value.ok
                    assert voice_sessions[-1].get('voice') == 'cedar', voice_sessions[-1]
                    assert len(voice_sessions) == 1, voice_sessions
                    # Closing the popup cancels the native session (DELETE; owned cleanup).
                    with page.expect_response(lambda r: r.request.method == 'DELETE' and '/voice/codex/sessions/' in r.url):
                        popup.locator('[data-testid="copilot-close-button"]').click()
                    expect(popup).to_have_count(0)
                    assert len(voice_deletes) == 1
                    # A late catalog response must never clobber the user's newer choice
                    # (identity-change guard: effect re-runs discard stale responses).
                    defer_voices = True
                    picker.select_option('maple')
                    expect(picker).to_have_value('maple')
                    assert len(voice_sessions) == 1, 'Changing the picker must not start another session'
                    # Module bindings pre-imported, then dispatch in a second evaluate:
                    # expect_* must be fully armed before the network event fires.
                    page.evaluate("async () => { window.__voiceModules = { caps: await import('/src/components/copilot/voiceCapabilities.ts'), app: await import('/src/stores/app.ts') }; }")
                    page.evaluate("() => { window.dispatchEvent(new Event(window.__voiceModules.caps.AI_CONNECTION_CHANGED)); }")
                    with page.expect_request('**/api/copilot/voice/codex/voices*'):
                        pass
                    # The request event can beat the route handler's own bookkeeping.
                    deadline = time.time() + 5
                    while time.time() < deadline and len(pending_voices) < 1: page.wait_for_timeout(100)
                    assert len(pending_voices) == 1, 'Recheck must refetch the voice catalog'
                    # A USER CHANGE invalidates every in-flight catalog response (late-response
                    # guard): capabilities recheck resets `native`, the picker effect re-runs
                    # (multiple times), and only the newest response may ever reach the DOM.
                    page.evaluate("() => { window.__voiceModules.app.useApp.setState(s => ({ user: { ...s.user, id: 'next-user' } })); }")
                    quiet, seen = time.time() + 10, len(pending_voices)
                    while time.time() < quiet:
                        page.wait_for_timeout(250)
                        if len(pending_voices) > seen: seen, quiet = len(pending_voices), time.time() + 10
                        elif time.time() > quiet - 9: break  # ~1s without growth: quiescent
                    assert len(pending_voices) >= 2, pending_voices
                    for stale_route in pending_voices[:-1]:  # every earlier response arrives late
                        stale_route.fulfill(json={'v1': [], 'v2': ['stale-voice'], 'defaultV1': None, 'defaultV2': None})
                    pending_voices[-1].fulfill(json={'v1': [], 'v2': ['fresh-voice'], 'defaultV1': None, 'defaultV2': None})
                    expect(picker).to_have_value('')  # user change reset the choice
                    expect(picker.locator('option[value="stale-voice"]')).to_have_count(0)  # late stale responses discarded
                    expect(picker.locator('option[value="fresh-voice"]')).to_have_count(1)
                    defer_voices = False
                    # Default (no choice): the production POST omits voice entirely.
                    open_copilot()
                    with page.expect_response('**/api/copilot/voice/codex/sessions') as default_response:
                        mic.click()
                    expect(page.locator('[data-copilot-popup]')).to_be_visible()
                    assert default_response.value.ok
                    assert 'voice' not in voice_sessions[-1], voice_sessions[-1]
                    assert len(voice_sessions) == 2, voice_sessions
                    page.locator('[data-copilot-popup]').locator('[data-testid="copilot-close-button"]').click()
                    expect(page.locator('[data-copilot-popup]')).to_have_count(0)
                    assert len(voice_deletes) == 2
                    print('PASS', name, 'voice selection rerender, production POST carries voice, default omits voice, user-change resets choice and discards stale catalog')
                    assert not errors, errors
                    continue
                if name == 'cloud':
                    expect(card).to_have_count(0)
                else:
                    expect(card).to_be_visible(); card.scroll_into_view_if_needed()
                    card.get_by_role('button', name='Sign in with ChatGPT', exact=True).click()
                    expect(card.get_by_text('TEST-1234', exact=True)).to_be_visible()
                    expect(card.get_by_role('link', name='Continue with ChatGPT')).to_have_attribute('href', 'https://auth.openai.com/codex/device')
                    page.screenshot(path=str(artifacts / 'personal-codex-sign-in.png'))
                    card.get_by_role('button', name='Cancel sign-in').click()
                    expect(card.get_by_role('button', name='Sign in with ChatGPT', exact=True)).to_be_visible()
                    # Complete a fresh synthetic login through the same polling path.
                    card.get_by_role('button', name='Sign in with ChatGPT', exact=True).click()
                    account.update(connected=True, login=None, account={'email': 'tester@example.invalid', 'planType': 'plus'})
                    checkbox = card.get_by_role('checkbox', name='Use Codex for my Copilot')
                    expect(checkbox).to_be_visible(timeout=10000); checkbox.check()
                    expect(checkbox).to_be_checked()
                    expect(card.get_by_text('tester@example.invalid · plus')).to_be_visible()
                    assert selections == [{'enabled': True}]
                    assert True in catalogs, 'Catalog must refresh after sign-in completion'
                    if name in ('catalog-unavailable', 'catalog-malformed'):
                        expect(card.get_by_role('button', name='Could not load models. Retry')).to_be_visible()
                        checkbox.uncheck(); expect(checkbox).not_to_be_checked()
                        checkbox.check(); expect(checkbox).to_be_checked()
                    else:
                        picker = card.get_by_role('combobox', name='Model', exact=True)
                        picker.select_option('model-a'); expect(picker).to_have_value('model-a'); expect(picker).to_be_enabled()
                        assert model_saves[-1] == {'model': 'model-a', 'effort': None}
                        picker.select_option(''); expect(picker).to_have_value(''); expect(picker).to_be_enabled()
                        assert model_saves[-1] == {'model': None, 'effort': None}
                        picker.select_option('model-a'); expect(picker).to_have_value('model-a'); expect(picker).to_be_enabled()
                        fail_model_save = True
                        picker.select_option('model-b')
                        expect(card.get_by_role('alert')).to_be_visible()
                        expect(picker).to_have_value('model-a')
                        assert account['selectedModel'] == 'model-a'
                        fail_model_save = False
                        # A late write response from the previous signed-in user must not alter this user's picker.
                        defer_model_save = True
                        picker.select_option('model-b')
                        expect(picker).to_be_disabled()
                        assert len(pending_models) == 1
                        account.update(selectedModel=None, account={'email': 'next@example.invalid', 'planType': 'plus'})
                        page.evaluate("async () => { const {useApp} = await import('/src/stores/app.ts'); useApp.setState(s => ({user: {...s.user, id: 'next-user'}})); }")
                        expect(card.get_by_text('next@example.invalid · plus')).to_be_visible()
                        expect(picker).to_be_enabled(); expect(picker).to_have_value('')
                        with page.expect_response('**/api/codex/model'):
                            pending_models.pop().fulfill(json={'selectedModel': 'model-b'})
                        expect(picker).to_have_value('')
                        defer_model_save = False
                        # Reasoning effort: options follow the selected model's own catalog entry; the value
                        # lives on status (single authority) and failure restores it.
                        effort = card.get_by_role('combobox', name='Reasoning effort', exact=True)
                        expect(effort).to_be_visible()
                        picker.select_option('model-a')
                        expect(effort).to_be_enabled(timeout=15000)
                        expect(effort).to_have_value('')
                        effort.select_option('high'); expect(effort).to_have_value('high'); expect(effort).to_be_enabled()
                        assert model_saves[-1] == {'model': 'model-a', 'effort': 'high'}
                        assert account['selectedEffort'] == 'high'
                        # Switching models drops efforts the new model lacks (model-b has none at all).
                        picker.select_option('model-b')
                        expect(effort).to_have_count(0, timeout=15000)
                        assert model_saves[-1] == {'model': 'model-b', 'effort': None}
                        picker.select_option('model-a')
                        expect(effort).to_be_enabled(timeout=15000)
                        expect(effort).to_have_value('')
                        assert model_saves[-1] == {'model': 'model-a', 'effort': None}
                        effort.select_option('high'); expect(effort).to_have_value('high'); expect(effort).to_be_enabled()
                        assert model_saves[-1] == {'model': 'model-a', 'effort': 'high'}
                        assert account['selectedEffort'] == 'high'
                        effort.select_option(''); expect(effort).to_have_value(''); expect(effort).to_be_enabled()
                        assert model_saves[-1] == {'model': 'model-a', 'effort': None}
                        fail_model_save = True
                        effort.select_option('low')
                        expect(card.get_by_role('alert')).to_be_visible()
                        expect(effort).to_have_value('')
                        fail_model_save = False
                    card.get_by_role('button', name='Disconnect Codex').click()
                    expect(card.get_by_role('button', name='Sign in with ChatGPT', exact=True)).to_be_visible()
                print('PASS', name, 'personal settings lifecycle/cloud absence')
                assert not errors, errors
                continue
            if name == 'phone': page.evaluate("document.documentElement.classList.add('light')")
            box = dock.bounding_box(); assert box and box['x'] >= 0 and box['x'] + box['width'] <= width + 1
            # In this fixture the safe inset is zero. Allow two touch rows on phones, one on desktop.
            assert box['height'] <= (92 if width < 768 else 48), 'Workspace controls crowd the main reading area'
            for b in dock.locator('button:visible').all():  # phones keep the rocker in the DOM, hidden
                bounds = b.bounding_box(); assert bounds['height'] >= 44 and bounds['width'] >= 44
                assert b.inner_text().strip(), 'Closed-dock actions need visible labels'
            if width < 768:
                nav = dock.get_by_role('navigation', name='Workspace navigation')
                expect(nav).to_be_visible()
                # One navigation row: the rocker is hidden and Copilot opens from the header.
                expect(dock.locator('.set-copilot-mode')).to_be_hidden()
                opener = page.get_by_role('button', name='Open Copilot', exact=True)
                expect(opener).to_be_visible()
                opener_box = opener.bounding_box(); nav_box = nav.bounding_box()
                assert opener_box and nav_box and min(opener_box['width'], opener_box['height']) >= 44
                nav.get_by_role('link', name='Tasks').click()
                expect(nav.get_by_role('link', name='Tasks')).to_have_attribute('aria-current', 'page')
                nav.get_by_role('link', name='Home').click()
            else:
                expect(page.get_by_role('button', name='Collapse', exact=True)).to_be_visible()
                expect(page.get_by_role('button', name='Create a new workspace')).to_be_visible()
            page.screenshot(path=str(artifacts / (name + '-workspace.png')))
            dock.screenshot(path=str(artifacts / (name + '-dock.png')))
            # Voice from the CLOSED dock opens the orb directly, not a welcome/text flash.
            open_copilot()
            mic.click()
            popup = page.locator('[data-copilot-popup]'); expect(popup).to_be_visible()
            orb = popup.locator('[data-set-voice-orb]')
            expect(orb).to_be_visible()
            expect(orb).to_have_attribute('data-renderer', 'reduced-motion')
            expect(popup.locator('textarea')).to_have_count(0)
            expect(popup.locator('.set-welcome')).to_have_count(0)
            expect(popup.locator('[data-testid="copilot-message-list"]')).to_have_count(0)
            header = popup.locator('.set-copilot-mode--compact')
            expect(header.get_by_role('button', name='Stop recording and send to Copilot')).to_be_visible()
            for button in popup.locator('.set-drag-zone button:visible').all():
                rect = button.bounding_box()
                assert rect and min(rect['width'], rect['height']) >= 44 and 0 <= rect['x'] <= width - rect['width']
            header.get_by_role('button', name='Type to Copilot', exact=True).click()
            popup = page.locator('[data-copilot-popup]'); expect(popup).to_be_visible()
            text = popup.locator('textarea').last
            text.fill('Keep my unsent draft')
            header.get_by_role('button', name='Talk to Copilot', exact=True).click()
            expect(orb).to_be_visible(); expect(popup.locator('textarea')).to_have_count(0)
            header.get_by_role('button', name='Type to Copilot', exact=True).click()
            expect(text).to_have_value('Keep my unsent draft')
            expect(text).to_be_focused()
            assert not uploads, 'Changing modality must cancel capture, not submit it'
            text.fill('Explain the actuator'); text.press('Enter')
            expect(popup.get_by_text('Received in the same Copilot conversation: Explain the actuator', exact=True)).to_be_visible()
            # CopilotKit otherwise resets both nested surfaces to white in dark mode.
            for surface in ('copilot-chat', 'copilot-user-message'):
                assert popup.get_by_test_id(surface).first.evaluate("""el => {
                  const dialog = getComputedStyle(el.closest('[data-copilot-popup]'))
                  const chat = getComputedStyle(el)
                  return chat.backgroundColor === dialog.backgroundColor && chat.color === dialog.color
                }"""), f'{surface} lost the workspace theme'
            page.wait_for_function('window.controlsFixture.calls.length === 1')
            thread = page.evaluate('window.controlsFixture.calls[0].threadId')
            # Programmatic asks must never toggle an already open chat closed.
            page.evaluate("window.dispatchEvent(new CustomEvent('set:ask-copilot', {detail:'Keep this conversation open'}))")
            expect(popup.get_by_text('Received in the same Copilot conversation: Keep this conversation open', exact=True)).to_be_visible()
            assert page.evaluate('window.controlsFixture.calls[1].threadId') == thread
            # In-chat controls = the compact rocker the header renders (the dock's
            # copy is hidden while the chat is open); CopilotKit 1.69 has no
            # copilot-modal-header wrapper when a custom header slot is used.
            header = popup.locator('.set-copilot-mode--compact')
            voice = header.get_by_role('button', name='Talk to Copilot', exact=True)
            expect(voice).to_be_visible()
            # Rejecting permission is visible and does not produce a user message.
            page.evaluate('window.controlsFixture.denyPermission = true'); voice.click()
            expect(popup.get_by_role('alert')).to_contain_text('permission was denied')
            expect(orb).to_be_visible(); expect(popup.locator('textarea')).to_have_count(0)
            page.evaluate('window.controlsFixture.denyPermission = false; window.controlsFixture.deferPermission = true')
            voice.click(); expect(header.get_by_role('button', name='Cancel voice input')).to_be_visible()
            header.get_by_role('button', name='Type to Copilot', exact=True).click()
            before = page.evaluate('window.controlsFixture.stoppedTracks')
            page.evaluate('window.controlsFixture.grant()')
            page.wait_for_function('(n) => window.controlsFixture.stoppedTracks > n', arg=before)
            assert not uploads, 'Cancelled permission request uploaded audio'
            page.evaluate('window.controlsFixture.deferPermission = false')
            voice.click()
            stop = header.get_by_role('button', name='Stop recording and send to Copilot')
            expect(stop).to_be_visible()
            stop.click()
            page.wait_for_function('window.controlsFixture.calls.length === 3')
            expect(orb).to_be_visible()
            expect(popup.locator('[data-testid="copilot-message-list"]')).to_have_count(0)
            expect(popup.locator('textarea')).to_have_count(0)
            expect(popup.get_by_text('Received in the same Copilot conversation: Summarize the joint limits', exact=True)).to_have_count(0)
            page.screenshot(path=str(artifacts / (name + '-voice-orb.png')))
            popup.get_by_role('button', name='Mute spoken replies').click()
            expect(popup.get_by_role('button', name='Enable spoken replies')).to_be_visible()
            header.get_by_role('button', name='Type to Copilot', exact=True).click()
            expect(orb).to_have_count(0)
            expect(popup.get_by_text('Received in the same Copilot conversation: Summarize the joint limits', exact=True)).to_be_visible()
            assert len(uploads) == 1
            assert page.evaluate('window.controlsFixture.calls.at(-1).threadId') == thread
            assert page.evaluate('window.controlsFixture.calls.at(-1).messages.filter(m => m.role === "user").length') == 3
            page.screenshot(path=str(artifacts / (name + '-conversation.png')))
            # The reported regression: typed user bubbles without any visible
            # reply or error. Use the real CopilotKit failure lifecycle, not a toast mock.
            alert = header.get_by_role('alert')
            for failure, expected in [('server-error', 'sign in again'), ('transport-error', 'connection failed'), ('empty-error', 'returned no reply')]:
                before_calls = page.evaluate('window.controlsFixture.calls.length')
                page.evaluate('(failure) => window.controlsFixture.nextRun = failure', failure)
                text.fill('Hello? ' + failure); text.press('Enter')
                expect(alert).to_be_visible(); expect(alert).to_contain_text(expected)
                expect(alert).not_to_contain_text('PRIVATE-UPSTREAM-DETAIL')
                page.wait_for_timeout(200)
                # The vendor's loopback development toast renders outside SET's own alert.
                assert 'PRIVATE-UPSTREAM-DETAIL' not in page.locator('body').inner_text()
                assert page.evaluate('window.controlsFixture.calls.length') == before_calls + 1, 'Failure must not automatically retry workspace actions'
                box = alert.bounding_box()
                assert box and box['x'] >= 0 and box['x'] + box['width'] <= width + 1, 'Error must fit the phone viewport'
                page.screenshot(path=str(artifacts / (name + '-' + failure + '.png')))
                text.fill('Retry ' + failure); text.press('Enter')
                expect(popup.get_by_text('Received in the same Copilot conversation: Retry ' + failure, exact=True)).to_be_visible()
                expect(alert).to_have_count(0)
                assert page.evaluate('window.controlsFixture.calls.at(-1).threadId') == thread
            # New chat also clears a failed run, not just the voice-input state.
            page.evaluate("window.controlsFixture.nextRun = 'server-error'")
            text.fill('Reset this failed chat'); text.press('Enter'); expect(alert).to_be_visible()
            popup.locator('button[title="Start a new chat"]').click()
            expect(alert).to_have_count(0)
            voice.click(); expect(stop).to_be_visible()
            before = page.evaluate('window.controlsFixture.stoppedTracks')
            popup.locator('[data-testid="copilot-close-button"]').click()
            expect(dock).to_be_visible()
            page.wait_for_function('(n) => window.controlsFixture.stoppedTracks > n', arg=before)
            assert len(uploads) == 1, 'Closing recording must not send it'
            if width < 768:
                open_copilot()
                header.get_by_role('button', name='Type to Copilot', exact=True).click()
                text.fill('Keep this draft')
                zone = popup.locator('.set-drag-zone')
                zone.dispatch_event('pointerdown', dict(pointerId=81, clientY=20, pointerType='touch', button=0))
                zone.dispatch_event('pointermove', dict(pointerId=81, clientY=340, pointerType='touch'))
                assert 0 < page.evaluate("parseFloat(document.documentElement.style.getPropertyValue('--set-dy'))") < 320
                zone.dispatch_event('pointercancel', dict(pointerId=81, clientY=340, pointerType='touch'))
                page.wait_for_timeout(400)  # past the deferred dismissal, including motion-enabled builds
                expect(text).to_have_value('Keep this draft')
                page.mouse.move(40, 20); page.mouse.down()
                page.mouse.move(40, 440, steps=12); page.mouse.up()
                expect(dock).to_be_visible()
            assert not errors, errors
            print('PASS', name, 'real shell, accessible rocker, navigation, same thread, permission/cancellation/recording lifecycle')
        except Exception:
            page.screenshot(path=str(artifacts / (name + '-failure.png')), full_page=True)
            (artifacts / (name + '-errors.json')).write_text(json.dumps(errors))
            (artifacts / (name + '-page.html')).write_text(page.content())
            raise
        finally: page.close()
    browser.close()

# Keep viewport/setup regressions in the existing browser CI entry point.
import runpy
runpy.run_path(str(Path(__file__).with_name('mobile-setup-smoke.py')), run_name='__main__')
