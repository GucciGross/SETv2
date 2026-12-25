"""Private draft and review interactions. Synthetic traffic only, including the model and Google."""
import base64
import json
import os
from email import policy
from email.parser import BytesParser
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use loopback Vite')
screens = os.environ.get('SET_DESIGN_SCREENSHOTS')
space = '10000000-0000-4000-8000-000000000001'
api = f'/api/spaces/{space}/page-drafts'
pages = [
    {'id': f'30000000-0000-4000-8000-{i:012}', 'title': title, 'markdown': body,
     'space_id': space, 'revision': 'a' * 32, 'updated_at': '2026-01-12'}
    for i, (title, body) in enumerate([
        ('Returns guide', 'Scan each book. Cart pickup is at 4 pm.'),
        ('Closing notes', 'Hand over the cart at 5 pm.'),
        ('Friday rota', 'Leave the key in the blue drawer on Fridays.'),
    ])
]
start = f"{base}/app/space/{space}/page/{pages[0]['id']}"
page_list = f'{base}/app/space/{space}/pages'
provider = {'id': 'b' * 64, 'label': 'Example model'}
google = {'clientId': 'synthetic', 'appId': '123', 'apiKey': 'fixture'}
proposal = {
    'sections': [
        {'heading': 'Check in books', 'text': 'Scan each returned book.',
         'citations': [{'source': 0, 'quote': 'Scan each book.'}]},
        {'heading': 'Close the desk', 'text': 'Leave the key in the blue drawer on Fridays.',
         'citations': [{'source': 2, 'quote': 'blue drawer'}]},
    ],
    'conflicts': [{'question': 'When is cart pickup?', 'choices': [
        {'text': 'Cart pickup is at 4 pm.', 'source': 0, 'quote': 'Cart pickup is at 4 pm.'},
        {'text': 'Cart pickup is at 5 pm.', 'source': 1, 'quote': 'Hand over the cart at 5 pm.'},
    ]}],
}

# Native modal dialogs block external body-level widgets. Exercise that
# boundary using a local stand-in, without a Google request or a real token.
picker = """
window.googleScopes = [];
window.google = {accounts:{oauth2:{
  initTokenClient: options => ({requestAccessToken: () => {
    if (options.include_granted_scopes !== false || options.prompt !== 'select_account') throw Error('Choose a scope');
    const kind = options.scope.split('/').pop();
    window.googleScopes.push(kind);
    options.callback({scope:options.scope, access_token:'fixture-'+kind, expires_in:1800});
  }}), revoke: (_, done) => done({successful: true})
}},picker:{
  ViewId:{DOCUMENTS:'docs',SPREADSHEETS:'sheet',PRESENTATIONS:'slides'},
  Feature:{MULTISELECT_ENABLED:'multi'},Action:{CANCEL:'cancel',PICKED:'picked',ERROR:'error'},
  PickerBuilder: class {
    addView(view){this.view=view;return this} setSelectableMimeTypes(type){this.mime=type;return this} setMaxItems(){return this}
    enableFeature(){return this} setDeveloperKey(){return this} setAppId(){return this}
    setOrigin(){return this} setOAuthToken(){return this} setCallback(cb){this.cb=cb;return this}
    build(){return this}
    setVisible(){
      this.el=document.createElement('button');
      const cancel = this.view === 'docs' && !window.pickDoc;
      this.el.textContent=cancel?'Cancel fixture picker':'Select fixture '+this.view;
      this.el.style.cssText='position:fixed;top:5px;left:5px;background:white;z-index:1000';
      this.el.onclick=()=>this.cb(cancel?{action:'cancel'}:{action:'picked',docs:[{id:'src-'+this.view,mimeType:this.mime}]});
      document.body.append(this.el); this.el.focus();
    }
    dispose(){this.el.remove()}
  }
}};
"""

mail = {
    'desk': ('Returns desk handoff', 'Please scan returns at the east desk before the four o’clock pickup.'),
    'keys': ('Friday key return', 'Return the storage key to the blue drawer when you finish the shift.'),
    'skip': ('Unselected message', 'Private message outside the selection.'),
}
events = {
    'pickup': ('Cart collection', 'Collect returned books at the east desk.'),
    'closing': ('Closing shift', 'Check that the book cart is empty.'),
}
mixed_proposal = {
    'sections': [
        {'heading': 'Check in returns', 'text': 'Scan and record each book at the east desk before pickup.',
         'citations': [{'source': 0, 'quote': 'Scan each book.'},
                       {'source': 1, 'quote': 'Record every returned book.'},
                       {'source': 4, 'quote': 'Please scan returns at the east desk'}]},
        {'heading': 'Hand off the cart', 'text': 'Collect returns at the east desk. Check that the cart is empty before closing.',
         'citations': [{'source': 3, 'quote': 'Check the cart before closing.'},
                       {'source': 6, 'quote': 'Collect returned books at the east desk.'},
                       {'source': 7, 'quote': 'Check that the book cart is empty.'}]},
        {'heading': 'Return the key', 'text': 'On Fridays, leave the storage key in the blue drawer at the end of your shift.',
         'citations': [{'source': 5, 'quote': 'Return the storage key to the blue drawer'},
                       {'source': 9, 'quote': 'Leave the key in the blue drawer on Fridays.'}]},
    ],
    'conflicts': [{'question': 'When should the cart be ready?', 'choices': [
        {'text': 'Cart pickup is at 4 pm.', 'source': 2, 'quote': 'East\t4 pm'},
        {'text': 'Cart pickup is at 5 pm.', 'source': 8, 'quote': 'Hand over the cart at 5 pm.'},
    ]}],
}
cors = {'access-control-allow-origin': base, 'access-control-allow-methods': 'GET,POST',
        'access-control-allow-headers': 'authorization,content-type'}


def google_fixture(route, calls, reviews):
    """Intercept just the wire boundary. UI and Google adapters are the real modules."""
    req = route.request
    url = urlparse(req.url)
    path, query = url.path, parse_qs(url.query)
    if req.method == 'OPTIONS':
        return route.fulfill(status=204, headers=cors)
    auth = 'drive.file'
    if path.startswith('/gmail/'):
        auth = 'gmail.readonly' if req.method == 'GET' else 'gmail.compose'
    if path.startswith('/calendar/'):
        auth = 'calendar.events.owned.readonly' if req.method == 'GET' else 'calendar.events.owned'
    assert req.headers['authorization'] == 'Bearer fixture-' + auth
    assert req.method in ('GET', 'POST')
    body = req.post_data_json if req.method == 'POST' else None
    calls.append((path, body))

    def reply(data):
        return route.fulfill(headers=cors, json=data)

    if req.method == 'POST':
        kind = reviews[-1][1]['kind']
        if path == '/v4/spreadsheets' and kind == 'sheet':
            return reply({'spreadsheetId': 'new-sheet'})
        if path == '/v1/presentations' and kind == 'slides':
            return reply({'presentationId': 'new-slides', 'revisionId': 'blank-revision'})
        if path == '/v1/presentations/new-slides:batchUpdate' and kind == 'slides':
            assert body['writeControl'] == {'requiredRevisionId': 'blank-revision'}
            return reply({'presentationId': 'new-slides'})
        if path == '/gmail/v1/users/me/drafts' and kind == 'gmail':
            return reply({'id': 'new-draft'})
        if path == '/calendar/v3/calendars/primary/events' and kind == 'calendar':
            assert query['sendUpdates'] == ['none']
            return reply({'id': 'new-event', 'htmlLink': 'https://calendar.google.com/calendar/event?eid=new-event'})
        raise AssertionError('Unexpected Google write ' + path)
    key = path.rsplit('/', 1)[-1]
    if path.startswith('/drive/v3/files/'):
        kind = {'src-docs': 'document', 'src-sheet': 'spreadsheet', 'src-slides': 'presentation'}[key]
        return reply({'id': key, 'mimeType': 'application/vnd.google-apps.' + kind,
                      'capabilities': {'canDownload': True, 'canCopy': True}})
    if path == '/v1/documents/src-docs':
        assert query['suggestionsViewMode'] == ['PREVIEW_WITHOUT_SUGGESTIONS']
        paragraph = {'elements': [{'textRun': {'content': 'Record every returned book.'}}]}
        return reply({'documentId': key, 'title': 'Desk procedures',
                      'tabs': [{'documentTab': {'body': {'content': [{'paragraph': paragraph}]}}}]})
    if path == '/v4/spreadsheets/src-sheet':
        assert query['ranges'] == ['A1:B2']
        rows = [{'values': [{'formattedValue': s} for s in row]} for row in [('Desk', 'Time'), ('East', '4 pm')]]
        return reply({'spreadsheetId': key, 'properties': {'title': 'Pickup times'},
                      'sheets': [{'properties': {'title': 'Friday'}, 'data': [{'rowData': rows}]}]})
    if path == '/v1/presentations/src-slides':
        shape = {'text': {'textElements': [{'textRun': {'content': 'Check the cart before closing.'}}]}}
        return reply({'presentationId': key, 'title': 'Closing checklist',
                      'slides': [{'pageElements': [{'shape': shape}]}]})
    if path == '/gmail/v1/users/me/messages':
        assert query['q'] == ['returns']
        return reply({'messages': [{'id': k} for k in mail]})
    if path.startswith('/gmail/v1/users/me/messages/'):
        title, text = mail[key]
        payload = {'headers': [{'name': 'Subject', 'value': title}, {'name': 'Date', 'value': '12 Mar 2027'}]}
        if query['format'] == ['full']:
            assert key != 'skip'
            payload.update(mimeType='text/plain', body={'data': base64.urlsafe_b64encode(text.encode()).decode()})
        else:
            assert query['format'] == ['metadata']
        return reply({'id': key, 'payload': payload})
    if path.startswith('/calendar/v3/calendars/primary/events'):
        if key == 'events':
            assert query['q'] == ['returns']
            return reply({'items': [{'id': k, 'summary': v[0], 'start': {'date': '2027-03-12'}} for k, v in events.items()]})
        title, text = events[key]
        return reply({'id': key, 'summary': title, 'start': {'date': '2027-03-12'}, 'end': {'date': '2027-03-13'},
                      'description': '<p>' + text + '</p>'})
    raise AssertionError('Unexpected Google read ' + path)


def run(browser, role, width, theme='light'):
    mobile = width < 900
    workspace = role == 'owner' and not mobile
    page = browser.new_page(viewport={'width': width, 'height': 960 if workspace else 850}, has_touch=mobile,
                            reduced_motion='reduce', service_workers='block', timezone_id='UTC')
    errors, suggestions, saves, publications, loads = [], [], [], [], []
    reviews, exports, setting_changes, google_calls = [], [], [], []
    settings = {'surfaces': {}, 'googleDrive': role == 'editor'}
    drafts = {}
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script(f"localStorage.setItem('set_token','fixture-only');localStorage.setItem('set_theme','{theme}')")
    # WebKit omits Blob data from Playwright's intercepted request object.
    # Keep a copy of that body for the same multipart checks in both engines.
    page.add_init_script("""
        const originalFetch = window.fetch;
        window.fetch = function(url, options) {
          if (String(url).startsWith('https://www.googleapis.com/upload/'))
            window.driveUpload = options.body.text();
          return originalFetch.apply(this, arguments);
        };
    """)
    page.route_web_socket('**/*', lambda ws: None)

    def transport(route):
        req = route.request
        url = urlparse(req.url)
        path = url.path
        if req.url == 'https://accounts.google.com/gsi/client':
            loads.append('picker')
            return route.fulfill(content_type='application/javascript', body=picker)
        if req.url == 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id':
            if req.method == 'OPTIONS':
                return route.fulfill(status=204, headers=cors)
            assert req.method == 'POST' and req.headers['authorization'] == 'Bearer fixture-drive.file'
            assert len(reviews) == 2, 'Export requires a successful fresh review'
            exports.append((req.headers['content-type'], req.post_data_buffer))
            return route.fulfill(headers=cors, json={'id': 'fixture-google-doc'})
        if url.netloc.endswith('.googleapis.com'):
            assert workspace
            return google_fixture(route, google_calls, reviews)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not path.startswith('/api/'):
            return route.continue_()
        if path == f'/api/spaces/{space}/settings' and req.method == 'PATCH':
            assert role == 'owner'
            setting_changes.append(req.post_data_json)
            settings.update(req.post_data_json['settings'])
            return route.fulfill(json={'ok': True})
        if path == '/api/pages/' + pages[0]['id'] and req.method == 'GET':
            return route.fulfill(json={'page': pages[0]})
        if path.startswith(api):
            assert role != 'viewer'
            op = path[len(api):]
            if op == '/config':
                return route.fulfill(json={'provider': provider, 'googleConfigured': True,
                                           'gmailEnabled': settings.get('googleGmail', False),
                                           'calendarEnabled': settings.get('googleCalendar', False),
                                           'google': google if settings['googleDrive'] else None})
            if op == '/pages':
                sources = [{'kind': 'page', 'id': p['id'], 'title': p['title'], 'text': p['markdown'],
                            'revision': 'f' * 64, 'warnings': []}
                           for key in req.post_data_json['ids'] for p in pages if p['id'] == key]
                return route.fulfill(json={'sources': sources})
            if op == '/suggest':
                suggestions.append(req.post_data_json)
                if req.post_data_json['mode'] == 'rewrite':
                    return route.fulfill(json={
                        'sections': [{'heading': '', 'text': 'the barcode on each book', 'citations': []}],
                        'conflicts': [],
                    })
                return route.fulfill(json=mixed_proposal if workspace else proposal)
            if not op:
                return route.fulfill(json={'drafts': list(drafts.values())})
            key = op.split('/')[1]
            if req.method == 'PUT':
                saves.append((key, req.post_data_json))
                if mobile and len(saves) == 1:
                    return route.fulfill(status=409, json={'error': 'This draft changed.'})
                if not mobile and not workspace and len(saves) == 1:
                    return route.fulfill(status=503, json={'error': 'Try saving again.'})
                drafts[key] = {**req.post_data_json, 'id': key, 'updatedAt': '2026-01-02',
                               'version': req.post_data_json['version'] + 1, 'publishedPageId': None}
            if op.endswith('/review'):
                assert req.method == 'POST' and settings['googleDrive']
                reviews.append((key, req.post_data_json))
                if not workspace and len(reviews) == 1:
                    return route.fulfill(status=409, json={'error': 'Check the draft again before exporting.'})
                return route.fulfill(json={'draft': drafts[key]})
            if op.endswith('/publish'):
                publications.append((key, req.post_data_json))
                if len(publications) == 1:
                    return route.fulfill(status=503, json={'error': 'Try publishing again.'})
                return route.fulfill(json={'pageId': 'new-page'})
            if req.method == 'DELETE':
                assert url.query == 'version=' + str(drafts[key]['version'])
                del drafts[key]
                return route.fulfill(json={'ok': True})
            return route.fulfill(json={'draft': drafts[key]})
        if req.method == 'PATCH' or (path.startswith('/api/pages') and req.method != 'GET'):
            errors.append('Unexpected live page write')
            return route.abort()
        return route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Library', 'kind': 'team', 'role': role}],
            'pages': pages, 'settings': settings, 'templates': [], 'backlinks': [], 'outgoing': [], 'mentions': [],
            'comments': [], 'notebooks': [], 'databases': [], 'subjects': [], 'notifications': [], 'providers': [],
            'presets': [], 'members': [], 'available': False, 'checkpoints': [], 'activities': [], 'total': 0,
            'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        })

    def button(label):
        return page.get_by_role('button', name=label, exact=True)

    def expect_task(name):
        task = room.get_by_role('group', name='Copilot task')
        expect(task.get_by_role('button', name=name, exact=True)).to_have_attribute('aria-pressed', 'true')

    def drag_sheet(distance):
        grip = page.locator('.draft-sheet-grip').bounding_box()
        x, y = grip['x'] + grip['width'] / 2, grip['y'] + grip['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + distance, steps=4)
        if distance < 0:
            offset = page.locator('.draft-sheet').evaluate('el => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42')
            assert -16 < offset < 0, offset
        page.mouse.up()

    def capture(label):
        frame = '.set-view' if label == 'google-settings' else '.draft-room'
        assert page.locator(frame).first.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), label
        if screens:
            page.screenshot(path=str(Path(screens) / f'page-draft-{label}-{width}.png'))

    def google_workflow():
        assert not loads and not google_calls
        page.evaluate('window.pickDoc = true')
        working_text = ('Friday · East desk\n\n'
                        'Before pickup\n'
                        'Scan each book at the returns desk and record it in the log. If the cart fills up, '
                        'ask the shift lead for a second cart.\n\n'
                        'Cart collection\n'
                        'Bring the cart to the east desk. The rota says 4 pm, but the closing notes say 5 pm. '
                        'Confirm the pickup time before sharing this guide.\n\n'
                        'At closing\n'
                        'Check that the cart is empty. Leave the storage key in the blue drawer for the next shift.')
        body.fill(working_text)
        room.get_by_role('textbox', name='Instructions').fill('Make this a short checklist for the Friday closing shift.')
        room.get_by_role('heading', name='Google Workspace').click()
        capture('google-sources')
        for service, key, title in [('Docs', 'docs', 'Desk procedures'), ('Sheets', 'sheet', 'Pickup times'),
                                    ('Slides', 'slides', 'Closing checklist')]:
            if key == 'sheet':
                page.get_by_text('Limit sheet range', exact=True).click()
                page.get_by_label('Sheet range').fill('A1:B2')
            button('Choose Google ' + service).click()
            button('Select fixture ' + key).click()
            expect(room.get_by_text(title, exact=True)).to_be_visible()
        for service, collection in [('Gmail', mail), ('Calendar', events)]:
            initial = len(google_calls)
            button('Browse ' + service).click()
            page.get_by_role('searchbox', name='Search ' + service).fill('returns')
            assert len(google_calls) == initial
            button('Load ' + service).click()
            selected = list(collection.values())[:2]
            for title, _ in selected:
                page.get_by_role('checkbox', name=title, exact=True).check()
            # Only headers or event summaries are needed before preview.
            assert len(google_calls) == initial + (4 if service == 'Gmail' else 1)
            button('Preview selected').click()
            for _, text in selected:
                expect(page.get_by_text(text, exact=False)).to_be_visible()
            if service == 'Gmail':
                capture('gmail-preview')
            assert not saves and not suggestions and not reviews
            button('Add to sources').click()
            expect(room.get_by_text(selected[1][0], exact=True)).to_be_visible()
        button('Add SET pages').click()
        for source in pages[1:]:
            page.get_by_role('checkbox', name=source['title']).check()
        button('Add pages').click()
        expect_task('Combine')
        assert not suggestions
        room.get_by_role('checkbox', name='Send 10 sources').check()
        button('Suggest changes').click()
        first_choice = page.get_by_role('radio', name='4 pm')
        expect(first_choice).to_be_visible()
        assert suggestions[0]['mode'] == 'combine' and suggestions[0]['text'] == ''
        assert len(suggestions[0]['sources']) == 10 and 'Unselected message' not in str(suggestions)
        expect(body).to_have_value(working_text)
        room.locator('.draft-sources').evaluate('el => el.scrollTop = 0')
        first_choice.check()
        capture('ten-sources')
        button('Next decision').click()
        expect(button('Accept').first).to_be_focused()
        for accept in button('Accept').all():
            accept.click()
        text = '\n\n'.join('## ' + s['heading'] + '\n\n' + s['text'] for s in mixed_proposal['sections'])
        text += '\n\nCart pickup is at 4 pm.'
        button('Accepted edits').click()
        expect(room.get_by_label('Preview of accepted edits')).to_have_value(text)
        capture('accepted-edits')
        assert not saves and not publications
        button('Original').click()
        expect(body).to_have_value(working_text)
        button('Apply to draft').click()
        expect(body).to_have_value(text)
        title = 'Friday desk handoff'
        room.get_by_label('Draft title').fill(title)
        button('Review & share').click()
        expect(room.locator('article')).to_contain_text(text)
        destination = room.get_by_role('combobox', name='Google destination')
        assert not saves and not reviews
        for i, (kind, name, href) in enumerate([
            ('sheet', 'Google Sheet', 'https://docs.google.com/spreadsheets/d/new-sheet/edit'),
            ('slides', 'Google Slides', 'https://docs.google.com/presentation/d/new-slides/edit'),
            ('gmail', 'Gmail draft', 'https://mail.google.com/mail/#drafts'),
            ('calendar', 'Calendar event', 'https://calendar.google.com/calendar/event?eid=new-event'),
        ]):
            destination.select_option(kind)
            create = button('Create ' + name)
            if kind == 'calendar':
                expect(create).to_be_disabled()
                page.get_by_label('Event start').fill('2027-03-12T15:30')
                page.get_by_label('Event end').fill('2027-03-12T14:00')
                expect(create).to_be_disabled()
                page.get_by_label('Event end').fill('2027-03-12T15:45')
                confirm = room.get_by_label('Confirm event without guests')
                confirm.check()
                page.get_by_label('Event end').fill('2027-03-12T16:00')
                expect(create).to_be_disabled()
                confirm.check()
                capture('calendar-share')
            assert len(reviews) == i
            create.click()
            link = 'Open Gmail drafts' if kind == 'gmail' else 'Open new ' + name
            expect(room.get_by_role('link', name=link)).to_have_attribute('href', href)
            assert reviews[-1] == (saves[0][0], {'version': 1, 'kind': kind})
        assert len(saves) == 1 and len(reviews) == 4 and not publications and len(suggestions) == 1
        sources = saves[0][1]['sources']
        assert [s['kind'] for s in sources] == ['page', 'google', 'sheet', 'slides', 'gmail', 'gmail', 'calendar', 'calendar', 'page', 'page']
        assert sources == suggestions[0]['sources']
        assert sources[2]['text'] == 'Friday\nDesk\tTime\nEast\t4 pm' and 'Check the cart' in sources[3]['text']
        assert 'Unselected message' not in str(saves) and 'fixture-' not in str(saves)
        assert page.evaluate('window.googleScopes') == [
            'drive.file', 'gmail.readonly', 'calendar.events.owned.readonly', 'drive.file', 'gmail.compose', 'calendar.events.owned']
        sheet, deck, update, email, event = [data for _, data in google_calls if data is not None]
        assert sheet['properties']['title'] == title
        rows = sheet['sheets'][0]['data'][0]['rowData']
        assert '\n'.join(row['values'][0]['userEnteredValue']['stringValue'] for row in rows) == text
        assert deck == {'title': title}
        slide_text = '\n'.join(r['insertText']['text'] for r in update['requests'] if 'insertText' in r)
        assert slide_text.split() == text.split()
        raw = base64.urlsafe_b64decode(email['message']['raw'] + '==')
        draft = BytesParser(policy=policy.default).parsebytes(raw)
        assert not any(k in draft for k in ['To', 'Cc', 'Bcc']) and draft['Subject'] == title
        assert draft.get_content().replace('\r\n', '\n') == text
        assert event == {'summary': title, 'description': text.replace('\n', '<br>'), 'visibility': 'private',
                         'start': {'dateTime': '2027-03-12T15:30:00.000Z'}, 'end': {'dateTime': '2027-03-12T16:00:00.000Z'}}
        button('Close draft').click()

    page.route('**/*', transport)
    page.goto(f'{base}/app/space/{space}/settings?tab=workspace', wait_until='domcontentloaded', timeout=60000)
    approvals = page.get_by_role('checkbox', name='Require approval before Copilot changes workspace content')
    expect(approvals).to_be_visible(timeout=60000)
    expect(approvals).to_be_enabled(enabled=role == 'owner')
    expect(page.get_by_role('link', name='Manage MCP permissions')).to_have_count(int(role == 'owner'))
    toggle = page.get_by_role('checkbox', name='Allow Google Drive in Draft & review')
    if role == 'owner':
        expect(toggle).to_be_enabled()
        expect(toggle).not_to_be_checked()
        toggle.click()
        expect(toggle).to_be_checked()
        page.reload(wait_until='domcontentloaded')
        expect(toggle).to_be_checked()
        toggle.click()
        expect(toggle).not_to_be_checked()
        assert setting_changes == [{'settings': {'googleDrive': True}}, {'settings': {'googleDrive': False}}]
        if workspace:
            toggle.click()
            expect(toggle).to_be_checked()
            for service in ['Gmail', 'Calendar']:
                feature = page.get_by_role('checkbox', name='Allow ' + service)
                expect(feature).not_to_be_checked()
                for enabled in [True, False, True]:
                    feature.click()
                    expect(feature).to_be_checked(checked=enabled)
                    assert setting_changes[-1] == {'settings': {'google' + service: enabled}}
            capture('google-settings')
    else:
        expect(toggle).to_have_count(0)
        assert not setting_changes
    assert not loads and not exports
    page.goto(start, wait_until='domcontentloaded', timeout=60000)
    expect(page.locator('.ProseMirror')).to_have_text(pages[0]['markdown'], timeout=60000)
    trigger = button('Draft & review')
    if role == 'viewer':
        expect(trigger).to_have_count(0)
        page.goto(page_list + '?draft=new', wait_until='domcontentloaded')
        expect(page.get_by_role('heading', name='Pages', exact=True)).to_be_visible()
        expect(trigger).to_have_count(0)
        expect(page.get_by_role('dialog', name='Draft & review')).to_have_count(0)
    else:
        trigger.click()
        room = page.get_by_role('dialog', name='Draft & review')
        body = room.get_by_label('Draft text', exact=True)
        expect(body).to_have_value(pages[0]['markdown'])
        page.get_by_label('Draft title').fill('Evening book returns')
        if workspace:
            expect(button('Browse Gmail')).to_be_enabled()
            google_workflow()
        elif mobile:
            page.get_by_role('button', name='Sources').click()
            expect(room.get_by_text('An owner can enable Google Drive', exact=False)).to_be_visible()
            expect(button('Choose Google Docs')).to_have_count(0)
            button('Paste text').click()
            drag_sheet(-50)
            page.get_by_label('Source text').fill('Use the east desk.')
            drag_sheet(160)
            page.get_by_role('dialog', name='Discard pasted text?').get_by_role('button', name='Cancel').click()
            expect(page.get_by_label('Source text')).to_have_value('Use the east desk.')
            button('Add text').click()
            button('Append 1 source').click()
            expect(body).to_have_value(pages[0]['markdown'] + '\n\n## Pasted text\n\nUse the east desk.')
            assert room.get_by_label('Draft title').evaluate('el => parseFloat(getComputedStyle(el).fontSize) >= 24')
            capture('editing')
            button('Copilot').click()
            expect_task('Combine')
            button('Draft').click()
            button('Save draft').click()
            expect(page.get_by_role('alert')).to_have_text('This draft changed.')
            assert 'east desk' in body.input_value()
            button('Save as new draft').click()
            expect(page.get_by_text('Private copy saved.')).to_be_visible()
            assert saves[0][0] != saves[1][0]
            button('Discard draft').click()
            page.get_by_role('dialog', name='Discard draft?').get_by_role('button', name='Discard draft').click()
            expect(room).to_have_count(0)
            assert not drafts and not suggestions
        else:
            assert not loads
            expect(button('Browse Gmail')).to_have_count(0)
            expect(button('Browse Calendar')).to_have_count(0)
            button('Choose Google Docs').click()
            button('Cancel fixture picker').click()
            assert loads == ['picker']
            button('Disconnect Google').click()
            expect(button('Disconnect Google')).to_have_count(0)
            toolbar = room.get_by_role('group', name='Format Markdown')
            toolbar.get_by_role('button', name='Heading').hover()
            expect(room.get_by_role('tooltip')).to_have_text('Heading')
            toolbar.get_by_role('button', name='Bold').hover()
            expect(room.get_by_role('tooltip')).to_have_text('Bold')
            page.keyboard.press('Escape')
            expect(room.get_by_role('tooltip')).to_have_count(0)
            expect(page.get_by_role('dialog')).to_have_count(1)
            body.select_text()
            toolbar.get_by_role('button', name='Bold').click()
            expect(body).to_have_value('**' + pages[0]['markdown'] + '**')
            room.get_by_role('button', name='Undo', exact=True).click()
            expect(body).to_have_value(pages[0]['markdown'])
            body.select_text()
            body.press('Control+i')
            expect(body).to_have_value('_' + pages[0]['markdown'] + '_')
            room.get_by_role('button', name='Undo', exact=True).click()
            expect(body).to_have_value(pages[0]['markdown'])
            # Select only the object of the first sentence, then move focus
            # to Copilot. Neither surrounding text nor sources may be sent.
            body.focus()
            body.press('Home')
            for _ in 'Scan ':
                body.press('ArrowRight')
            for _ in 'each book':
                body.press('Shift+ArrowRight')
            expect_task('Rewrite')
            room.get_by_role('textbox', name='Instructions').fill('Specify what to scan.')
            expect(button('Suggest changes')).to_be_disabled()
            consent = room.get_by_role('checkbox', name='Send the selected text')
            consent.check()
            room.get_by_role('textbox', name='Instructions').fill('Be specific.')
            expect(consent).not_to_be_checked()
            expect(button('Suggest changes')).to_be_disabled()
            room.get_by_role('textbox', name='Instructions').fill('Specify what to scan.')
            consent.check()
            button('Suggest changes').click()
            expect(room.locator('del')).to_have_text('each book')
            assert suggestions == [{'mode': 'rewrite', 'provider': provider['id'], 'text': 'each book',
                                    'instruction': 'Specify what to scan.', 'sources': []}]
            expect(body).to_have_value(pages[0]['markdown'])
            button('Accept').click()
            button('Apply to draft').click()
            rewritten = 'Scan the barcode on each book. Cart pickup is at 4 pm.'
            expect(body).to_have_value(rewritten)
            button('Add SET pages').click()
            for source in pages[1:]:
                page.get_by_role('checkbox', name=source['title']).check()
            button('Add pages').click()
            expect_task('Combine')
            expect(button('Suggest changes')).to_be_disabled()
            assert len(suggestions) == 1
            page.get_by_role('checkbox', name='Send 3 sources').check()
            button('Suggest changes').click()
            apply = button('Apply to draft')
            expect(apply).to_be_disabled()
            assert len(suggestions) == 2 and suggestions[1]['provider'] == provider['id']
            assert suggestions[1]['text'] == '' and len(suggestions[1]['sources']) == 3
            expect(body).to_have_value(rewritten)
            expect(body).to_have_attribute('readonly', '')
            capture('suggestions')
            room.get_by_role('button', name='blue drawer').click()
            expect(page.locator('mark')).to_have_text('blue drawer')
            button('Close panel').click()
            button('Accept').first.click()
            button('Reject').last.click()
            expect(apply).to_be_disabled()
            page.get_by_role('radio', name='5 pm').check()
            expect(page.get_by_text('No accepted quote from')).to_be_visible()
            apply.click()
            expected = '## Check in books\n\nScan each returned book.\n\nCart pickup is at 5 pm.'
            expect(body).to_have_value(expected)
            button('Close draft').click()
            button('Keep editing').click()
            button('Save draft').click()
            expect(page.get_by_role('alert')).to_have_text('Try saving again.')
            expect(body).to_have_value(expected)
            button('Save draft').click()
            expect(page.get_by_text('Private draft saved.')).to_be_visible()
            assert saves[0] == saves[1]
            button('Close draft').click()
            expect(trigger).to_be_focused()
            # A private link in this workspace opens the saved copy with no
            # provider call, export, publication or new save on navigation.
            page.goto(page_list + '?draft=' + saves[0][0], wait_until='domcontentloaded')
            expect(body).to_have_value(expected)
            expect(room.get_by_label('Draft title')).to_have_value('Evening book returns')
            expect(button('Save draft')).to_be_disabled()
            button('Close draft').click()
            expect(page).to_have_url(page_list)
            assert len(saves) == len(suggestions) == 2 and loads == ['picker']
            assert not publications and not reviews and not exports
            page.goto(start, wait_until='domcontentloaded')
            expect(page.locator('.ProseMirror')).to_have_text(pages[0]['markdown'])
            trigger.click()
            button('My drafts').click()
            button('Resume Evening book returns').click()
            expect(body).to_have_value(expected)
            button('Review & share').click()
            expect(room.locator('article')).to_contain_text(expected)
            expect(room.get_by_text('Everyone in Library', exact=False)).to_be_visible()
            capture('publish')
            assert not exports and not reviews
            button('Create Google Doc').click()
            expect(page.get_by_role('alert')).to_have_text('Check the draft again before exporting.')
            assert not exports
            expect(room.locator('article')).to_contain_text(expected)
            button('Create Google Doc').click()
            expect(page.get_by_role('link', name='Open new Google Doc')).to_have_attribute(
                'href', 'https://docs.google.com/document/d/fixture-google-doc/edit')
            assert reviews == [(saves[0][0], {'version': 1})] * 2
            assert len(exports) == 1
            content_type, upload = exports[0]
            if upload is None:
                upload = page.evaluate('window.driveUpload').encode()
            message = BytesParser(policy=policy.default).parsebytes(
                f'Content-Type: {content_type}\r\n\r\n'.encode() + upload)
            metadata, text = message.iter_parts()
            assert metadata.get_content_type() == 'application/json' and text.get_content_type() == 'text/plain'
            assert json.loads(metadata.get_payload(decode=True)) == {
                'name': 'Evening book returns', 'mimeType': 'application/vnd.google-apps.document'}
            assert text.get_payload(decode=True).decode() == expected
            assert not publications
            button('Publish new page').click()
            expect(page.get_by_role('alert')).to_have_text('Try publishing again.')
            button('Publish new page').click()
            expect(page.get_by_role('link', name='Open new page')).to_have_attribute('href', f'/app/space/{space}/page/new-page')
            assert publications == [(saves[0][0], {'version': 1})] * 2
            button('Close draft').click()
        expect(page.locator('.ProseMirror')).to_have_text(pages[0]['markdown'])
    assert not errors, errors
    page.close()
    print('PASS', role, width, 'draft review')


with sync_playwright() as p:
    chromium = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    run(chromium, 'editor', 1280)
    run(chromium, 'editor', 1024, theme='dark')
    run(chromium, 'owner', 1440)
    run(chromium, 'owner', 320)
    run(chromium, 'viewer', 390)
    chromium.close()
