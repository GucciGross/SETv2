"""Against a local Vite development server. Intercept every API call and use only synthetic data."""
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

base = os.getenv("SET_WEB_TEST_BASE", "http://127.0.0.1:5173").rstrip("/")
assert urlsplit(base).hostname in {"localhost", "127.0.0.1"}
with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,channel=os.getenv("SET_TEST_BROWSER") or None)
  tab=browser.new_page(viewport={'width':1440,'height':960})
  tab.set_default_timeout(8000)
  errors=[]
  tab.on('pageerror',lambda e:errors.append(str(e)[:90]))
  changes=[]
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
  assert not errors,errors
  print('Owner dashboard controls and synthetic setup passed')
  browser.close()
