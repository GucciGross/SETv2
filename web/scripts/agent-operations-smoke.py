"""Against a local Vite development server. Intercept every API call and use only synthetic data."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.getenv("SET_WEB_TEST_BASE", "http://127.0.0.1:5173").rstrip("/")
assert urlsplit(base).hostname in {"localhost", "127.0.0.1"}
with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,channel=os.getenv("SET_TEST_BROWSER") or None)
  tab=browser.new_page(viewport={'width':1440,'height':960})
  tab.set_default_timeout(8000)
  errors=[]
  tab.on('pageerror',lambda e:errors.append(str(e)[:90]))
  changes=[]
  pending, links, writes = [], [], []
  shots = os.environ.get('SET_DESIGN_SCREENSHOTS')
  def capture(name):
    if shots:
      Path(shots).mkdir(parents=True, exist_ok=True)
      tab.screenshot(path=Path(shots) / (name + '.png'), animations='disabled')
  mode = {'channels': 'pause', 'hermes': 'ok'}
  def intercept(r):
   req=r.request
   path=urlsplit(req.url).path
   if not req.url.startswith(base):return r.abort()
   if not path.startswith('/api/'):return r.continue_()
   data=dict(settings={},pages=[],notebooks=[],members=[],databases=[],subjects=[],notifications=[],providers=[],presets=[],logs=[],tokens=[],clients=[],perTool=[],links=[],collections=[])
   if path.endswith('get_agent_inbox'):data=dict(result=dict(items=[dict(id='fixture',kind='approval',version=1,state='pending',due_at='2027-09-12',summary='Review policy')]))
   if path.endswith('get_handoff_history'):data=dict(result=dict(work=dict(id='fixture',state='pending',version=1,kind='approval',detail={'tool':'update_document'})))
   if path.endswith('/agents'):data=dict(agents=[dict(id='agent-123',policy='granted',client_name='Hermes',sponsor='Owner',grants=1)],tools=['read_document'],reviewable=['update_document'])
   if req.method=='PATCH':changes.append(req.post_data_json)
   if path.endswith('/channels'):
    if mode['channels'] == 'pause':
     pending.append(r)
     return
    if req.method == 'POST':
     writes.append(req.post_data_json)
     links.append(dict(id='pair', platform='slack', platform_name=writes[-1]['platformName'],
                       platform_id=writes[-1]['platformId'], created_at='2026-09-14', linked_by_name='Casey'))
    data=dict(links=links, service=dict(online=bool(links), lastSeen=None, channelCode=None))
   if path.endswith('/hermes') and mode['hermes'] == 'failed':return r.fulfill(status=503,json={'error':'Offline'})
   if path.endswith('/hermes'):data=dict(binding=None) if req.method=='GET' else dict(binding='synthetic',secret='fixture-only')
   r.fulfill(json=data)
  tab.route('**/*',intercept)
  tab.goto(base+'/scripts/fixtures/copilot-controls.html?settings',wait_until='domcontentloaded',timeout=60000)
  tab.get_by_text('Connections & MCP',exact=True).first.click(timeout=55000)
  tab.get_by_role('link',name='Manage',exact=True).click()
  tab.get_by_text('Review policy',exact=False).first.click()
  tab.get_by_text('Approve and apply',exact=True).wait_for()
  tab.get_by_text('Tool permissions and approvals',exact=True).click()
  tab.get_by_text('Allow only these tools',exact=False).click()
  tab.get_by_label('Allowed tool names').fill('read_document')
  with tab.expect_response(lambda r: r.request.method=='PATCH' and '/mcp/agents/' in r.url):
   tab.get_by_role('button',name='Save',exact=True).first.click()
  assert changes and changes[0]['allowedTools']==['read_document']
  tab.get_by_text('Hermes on Slack',exact=False).first.click()
  for n,value in [('team','T12345678'),('member','U12345678'),('channel','D12345678')]:tab.locator('input[name="'+n+'"]').fill(value)
  tab.get_by_role('button',name='Create connector key').click()
  tab.get_by_role('button',name='Hide key').click()
  # The read-only Slack service is separate from a member's Hermes DM.
  nav = tab.get_by_role('navigation', name='Settings sections')
  nav.get_by_role('button', name='Channels', exact=True).click()
  channels = tab.get_by_role('region', name='Channels', exact=True)
  expect(channels.get_by_role('status')).to_have_text('Checking channel service…')
  expect(channels).not_to_contain_text('offline')
  capture('channels-loading')
  tab.wait_for_timeout(100)
  assert pending
  mode['channels'] = 'ready'
  for request in pending:
    request.fulfill(status=503, json={'error':'Unavailable'})
  expect(channels.get_by_role('alert')).to_contain_text('Couldn’t load channels')
  expect(channels.get_by_role('button', name='Link workspace')).to_have_count(0)
  capture('channels-unavailable')
  channels.get_by_role('button', name='Try again').click()
  expect(channels).to_contain_text('Channel service offline')
  expect(channels.get_by_text('No linked workspaces.')).to_be_visible()
  expect(channels.locator('code').last).not_to_be_visible()
  capture('channels-empty')
  tab.set_viewport_size({'width': 360, 'height': 820})
  channels.get_by_label('Slack workspace ID').fill(' T12345678 ')
  channels.get_by_label('Display name').fill(' Field Notes ')
  channels.get_by_role('button', name='Link workspace').click()
  expect(channels.get_by_role('status')).to_have_text('Workspace linked.')
  expect(channels.get_by_role('button', name='Unlink Field Notes')).to_be_enabled()
  assert writes == [dict(platform='slack', platformId='T12345678', platformName='Field Notes')]
  assert channels.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
  capture('channels-linked-phone')
  mode['hermes'] = 'failed'
  channels.get_by_role('link', name='Set up a Hermes DM').click()
  slack = tab.locator('details').filter(has_text='Hermes on Slack').last
  expect(slack.get_by_role('alert')).to_contain_text('Couldn’t load the Slack connection')
  mode['hermes'] = 'ok'
  slack.get_by_role('button', name='Try again').click()
  expect(slack.get_by_role('button', name='Create connector key')).to_be_visible()
  expect(slack.locator('summary')).to_be_in_viewport()
  capture('hermes-dm-phone')
  assert not errors,errors
  print('Owner dashboard controls and synthetic setup passed')
  browser.close()
