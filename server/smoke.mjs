const BASE = process.env.SET_BASE ?? 'http://localhost:4000/api';
let token = '';
const h = () => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` });
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: h(), body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
};
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};

// 1. login with demo
let r = await call('POST', '/auth/login', { email: 'demo@set.local', password: 'demo-demo' });
check('login demo user', r.status === 200 && r.json.token);
token = r.json.token;
const user = r.json.user;
const spaces = (await call('GET', '/spaces')).json.spaces;
check('spaces list', spaces.length >= 1, spaces.map(s => s.name).join(', '));
const team = spaces.find(s => s.name === 'Robotics Lab');
check('demo team space exists', !!team);
const memoryUrl = '/spaces/' + team.id + '/memory-links';
const privateNotes = '/spaces/' + team.id + '/notes';
const noteRequest = { requestId: crypto.randomUUID(), title: 'Field notebook', markdown: 'First observation' };
const note = (await call('POST', privateNotes, noteRequest)).json.note;
check('private note retry', !!note?.id && (await call('POST',privateNotes,noteRequest)).json.note?.id === note.id);
if (note?.id) {
  const url = privateNotes + '/' + note.id;
  const edit = { requestId: crypto.randomUUID(), baseId:note.baseId, changes:{ folder:'Observation logs' } };
  const changed = (await call('PATCH',url,edit)).json.note;
  check('private edit retry', changed?.folder === edit.changes.folder &&
    (await call('PATCH',url,edit)).json.note?.baseId === changed.baseId);
  check('private note history', (await call('GET', url+'/history')).json.versions?.length===2);
  check('private note access', (await call('GET',url+'/access')).status===200);
  check('private notes separate from shared pages', (await call('GET','/pages/'+note.id)).status===404);
  const origin = { requestId: crypto.randomUUID(), baseId: changed.baseId, title: 'Team observation', passage: 'First observation' };
  const shared = (await call('POST', url+'/excerpts', origin)).json;
  check('deliberate excerpt shares one passage once', !!shared.pageRevision &&
    (await call('POST', url+'/excerpts', origin)).json.pageId === shared.pageId);
  check('private origin retains revision', (await call('GET', url+'/excerpts')).json.excerpts?.[0]?.noteRevision === changed.baseId);
}
const connectUrl = '/spaces/' + team.id + '/memory-connect';
check('reject arbitrary memory providers', (await call('POST', connectUrl, { action:'start', mode:'custom', origin:BASE })).status === 400);
const metadata = await call('GET', '/memory/miyo/client.json');
check('Miyo metadata is scoped to configured deployments', metadata.status === 404 ||
  (metadata.status === 200 && metadata.json.client_id.startsWith('https://') && !metadata.json.client_secret));
const memory = await call('POST', memoryUrl, { name: 'Example vault', mode: 'obsidian', provider: 'obsidian' });
check('pair Obsidian', memory.status === 200 && !!memory.json.key);
if (memory.json.id) {
  const linked = memoryUrl + '/' + memory.json.id;
  const rotated = await call('POST', linked + '/pair', { mode: 'extension' });
  check('replace memory pairing', rotated.status === 200 && !!rotated.json.key && rotated.json.key !== memory.json.key);
  check('disconnect memory', (await call('DELETE', linked)).status === 200);
}
const coverage = '/spaces/' + team.id + '/subscription';
check('Community has no Cloud plan catalog', (await call('GET', '/cloud/plan')).status === 404);
check('Community cannot link paid workspaces', (await call('POST', coverage + '/workspaces', { spaceId: team.id })).status === 404);
check('Community cannot unlink paid workspaces', (await call('DELETE', coverage + '/workspaces/' + team.id)).status === 404);
check('Community cannot change Stripe Checkout', (await call('POST', coverage + '/cancel-checkout', { plan: 'team' })).status === 404);
check('MCP consent requires a pending request', (await call('GET', '/oauth/consent?request=unknown')).status === 400);
for (const path of ['oauth-authorization-server', 'oauth-protected-resource', 'oauth-protected-resource/api/mcp']) {
  const metadata = await fetch(new URL('/.well-known/' + path, BASE), { redirect: 'error' });
  const alias = await call('GET', '/.well-known/' + path);
  check('MCP metadata alias ' + path, metadata.ok && alias.status === 200 &&
    JSON.stringify(await metadata.json()) === JSON.stringify(alias.json));
}
const gameBuilder = '/spaces/' + team.id + '/ai/game-builder';
const gameSetup = await call('GET', gameBuilder);
check('training authors can read the builder selection', [200, 403].includes((await call('GET', gameBuilder + '/selection')).status));
check('game builder requires a workspace owner and explicit operator access', gameSetup.status === 403 ||
  (gameSetup.status === 200 && ['disabled', 'ready', 'offline'].includes(gameSetup.json.access)));
check('game builder rejects arbitrary provider URLs', [400, 403].includes((await call('POST', gameBuilder,
  { model: 'invalid', host: 'https://example.invalid' })).status));
if (gameSetup.json.access === 'disabled') {
  check('disabled game builder rejects cancellation', (await call('POST', gameBuilder + '/cancel', {})).status === 403);
}

// Approval endpoints fail closed for stale clients and unknown calls.
const unknownRun = '00000000-0000-4000-8000-000000000999';
check('approval requires an exact tool call', (await call('POST', `/agent/runs/${unknownRun}/approve`, { decision: 'approve' })).status === 400);
check('unknown approval cannot execute', (await call('POST', `/agent/runs/${unknownRun}/approve`, { callId: 'missing', decision: 'approve' })).status === 404);
check('unknown approval receipt is private', (await call('GET', `/agent/runs/${unknownRun}/approvals/missing`)).status === 404);

// 2. pages + tree
const pages = (await call('GET', `/spaces/${team.id}/pages`)).json.pages;
check('demo pages seeded', pages.length >= 7, `${pages.length} pages`);
const home = pages.find(p => p.title === 'Robotics Lab Home');
const actuator = pages.find(p => p.title === 'Actuator Selection Guide');
check('home + actuator pages', !!home && !!actuator);

// 3. backlinks via wiki links
const bl = (await call('GET', `/pages/${actuator.id}/backlinks`)).json;
check('backlinks resolved', bl.backlinks.length >= 1 && bl.outgoing.length >= 1, `back=${bl.backlinks.length} out=${bl.outgoing.length}`);

// 4. unlinked mentions
const mentionTarget = pages.find(p => p.title === 'Control Theory Notes');
const mentions = (await call('GET', `/pages/${mentionTarget.id}/mentions`)).json.mentions;
check('mentions endpoint works', Array.isArray(mentions), `${mentions.length} mentions`);

// 5. page CRUD + markdown round trip
const created = (await call('POST', '/pages', { spaceId: team.id, title: 'Smoke Test Page', markdown: '# Hello\n\nLink to [[Actuator Selection Guide]] and [[New Uncreated Page]]' })).json.page;
check('create page', !!created?.id);
const fetched = (await call('GET', `/pages/${created.id}`)).json.page;
check('markdown stored + content converted to TipTap doc', fetched.markdown.includes('# Hello') && fetched.content?.content?.length > 0);
const bl2 = (await call('GET', `/pages/${actuator.id}/backlinks`)).json;
check('new backlink created automatically', bl2.backlinks.some(b => b.id === created.id));
const patched = (await call('PATCH', `/pages/${created.id}`, { markdown: '# Updated\n\nstill linking [[Actuator Selection Guide]]' })).json.page;
check('patch page markdown', patched.markdown.includes('Updated'));
const cardBase = '/spaces/' + team.id + '/h5p';
const cardSource = { kind: 'page', id: created.id };
const reviewed = await call('GET', cardBase + '/card-source?' + new URLSearchParams(cardSource));
check('review saved text for Dialog Cards', reviewed.status === 200 && reviewed.json.excerpt.includes('Updated'));
const cardRequest = { source: cardSource, revision: reviewed.json.origin.revision, requestId: crypto.randomUUID(),
  title: 'Smoke Test Cards', cards: [{ question: 'What changed?', answer: 'The heading.' }] };
const firstCard = await call('POST', cardBase + '/from-source', cardRequest);
const retriedCard = await call('POST', cardBase + '/from-source', cardRequest);
check('source draft is reusable on retry', firstCard.json.activity?.draftRevision === 1 && retriedCard.json.reused &&
  firstCard.json.activity.id === retriedCard.json.activity.id);

// 5b. rich markdown round-trip: table + image + strike + highlight + blockRef
const richMd = '# Rich\n\n| A | B |\n| :--- | ---: |\n| 1 | 2 |\n\n![pic](/api/files/demo.png) ~~x~~ ==y==\n\n((9b41c2d0-1111-2222-3333-444455556666))';
const richPage = (await call('POST', '/pages', { spaceId: team.id, title: 'Rich MD Test', markdown: richMd })).json.page;
const richFetched = (await call('GET', `/pages/${richPage.id}`)).json.page;
const richJson = JSON.stringify(richFetched.content);
check('rich md: table node', richJson.includes('"table"') && richJson.includes('"tableHeader"'));
check('rich md: image node', richJson.includes('"image"'));
check('rich md: strike+highlight marks', richJson.includes('"strike"') && richJson.includes('"highlight"'));
check('rich md: blockRef node', richJson.includes('"blockRef"'));
const richSaved = richFetched.markdown;
check('rich md: serialized back to pipes', richSaved.includes('| A | B |') && richSaved.includes(':---'));
await call('DELETE', `/pages/${richPage.id}`);

// 5c. file upload + authenticated serve (multipart); UUID secrecy is not authorization.
const fileRoot = `/spaces/${team.id}/files`;
const fileStorage = await call('GET', fileRoot + '/storage');
check('attachment storage reports capabilities only', fileStorage.status === 200 &&
  ['local', 's3'].includes(fileStorage.json.provider) && !fileStorage.json.endpoint && !fileStorage.json.secretAccessKey);
check('invalid direct upload rejected', (await call('POST', fileRoot + '/uploads', {})).status === 400);
check('missing upload cannot be published', (await call('POST', fileRoot + '/uploads/' + unknownRun + '/complete', {})).status === 404);
const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const pngBuffer = Buffer.from(pngBase64, 'base64');
const fd = new FormData();
fd.append('files', new Blob([pngBuffer], { type: 'image/png' }), 'dot.png');
const up = await fetch(`${BASE}/spaces/${team.id}/files`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}` },
  body: fd,
});
const upJson = await up.json();
check('file upload', up.status === 200 && upJson.files?.length === 1);
const fileId = upJson.files?.[0]?.id;
const anonymousFile = await fetch(`${BASE}/files/${fileId}`);
check('private file rejects anonymous download', anonymousFile.status === 401);
await anonymousFile.arrayBuffer();
const served = await fetch(`${BASE}/files/${fileId}`, { headers: h() });
const servedBuf = Buffer.from(await served.arrayBuffer());
check('file served back intact to member', served.status === 200 && servedBuf.equals(pngBuffer) && served.headers.get('content-type') === 'image/png');
check('private file does not retain year-long cache', served.headers.get('cache-control') === 'private, no-store');
const assetCookie = up.headers.get('set-cookie')?.split(';')[0];
check('upload issues asset-only browser session', !!assetCookie);
const cookieFile = await fetch(`${BASE}/files/${fileId}`, { headers: { cookie: assetCookie || '' } });
check('ordinary image cookie reads exact uploaded bytes', cookieFile.status === 200 && Buffer.from(await cookieFile.arrayBuffer()).equals(pngBuffer));

await call('DELETE', `/pages/${created.id}`);
const trash = (await call('GET', `/spaces/${team.id}/trash`)).json.pages;
check('soft delete → trash', trash.some(t => t.id === created.id));

// 6. daily note
const dailyResp = await call('POST', `/spaces/${team.id}/daily`);
const daily = dailyResp.json.page;
check('daily note get-or-create', daily?.is_daily === true, JSON.stringify(dailyResp.json).slice(0, 120));

// 7. graph
const graph = (await call('GET', `/spaces/${team.id}/graph`)).json;
check('graph nodes+edges', graph.nodes.length >= 7 && graph.edges.length >= 3, `${graph.nodes.length}n/${graph.edges.length}e`);

// 7b. canvas
const canvasSpace = (await call('POST', '/spaces', { name: 'Canvas fixture' })).json.space.id;
const canvasRoute = '/spaces/' + canvasSpace + '/canvas';
check('canvas disabled by default', (await call('GET', canvasRoute)).status === 403);
await call('PATCH', '/spaces/' + canvasSpace + '/settings', { settings: { surfaces: { canvas: true } } });
const canvas = (await call('GET', canvasRoute)).json;
check('canvas starts empty', canvas.version === 0 && canvas.board.format === 1);
const foreignCard = { id: crypto.randomUUID(), kind: 'page', pageId: home.id, x: 0, y: 0, width: 200, height: 60 };
const foreignImage = { id: crypto.randomUUID(), kind: 'image', fileId, alt: 'One dot', x: 0, y: 0, width: 64, height: 64 };
for (const item of [foreignCard, foreignImage]) {
  check('canvas rejects another workspace’s ' + item.kind,
    (await call('PUT', canvasRoute, { ...canvas, board: { ...canvas.board, objects: [item] } })).status === 422);
}
canvas.board.frames.push({ id: crypto.randomUUID(), x: 20, y: 40, width: 640, title: 'Composition', notes: 'Study the silhouette.' });
const writes = await Promise.all([call('PUT', canvasRoute, canvas), call('PUT', canvasRoute, canvas)]);
check('canvas concurrent replay', writes.every(r => r.status === 200 && r.json.version === 1));
check('canvas frame round trip', (await call('GET', canvasRoute)).json.board.frames[0]?.title === 'Composition');
check('canvas stale edit', (await call('PUT', canvasRoute, { ...canvas, board: { ...canvas.board, frames: [] } })).status === 409);

// 8. databases
const dbs = (await call('GET', `/spaces/${team.id}/databases`)).json.databases;
check('demo database exists', dbs.length >= 1);
const dbFull = (await call('GET', `/databases/${dbs[0].id}`)).json;
check('database views (table/kanban/calendar/gallery)', dbFull.views.length === 4, dbFull.views.map(v => v.type).join('/'));
check('database rows seeded', dbFull.rows.length === 3);
const newRow = (await call('POST', `/databases/${dbs[0].id}/rows`, { cells: { c2: 'Planned' }, createPage: true })).json.row;
check('create row with page', !!newRow.id && !!newRow.page_id);
await call('PATCH', `/rows/${newRow.id}`, { cells: { c2: 'Running' } });
const dbAfter = (await call('GET', `/databases/${dbs[0].id}`)).json;
check('row cell update', dbAfter.rows.find(x => x.id === newRow.id).cells.c2 === 'Running');
await call('DELETE', `/rows/${newRow.id}`);

// 9. notebooks + RAG (hash embeddings, no LLM) — find the seeded demo
// notebook by title; a used instance accumulates research/QA notebooks too.
const nbs = (await call('GET', `/spaces/${team.id}/notebooks`)).json.notebooks;
const demoNb = nbs.find((n) => n.title === 'Arm Actuators Reference');
check('demo notebook exists', !!demoNb && demoNb.chunk_count >= 4, `${demoNb?.chunk_count} chunks`);
const nbDetail = (await call('GET', `/notebooks/${demoNb.id}`)).json;
check('source ready after ingestion', nbDetail.sources[0].status === 'ready', nbDetail.sources[0].status);
const srcId = nbDetail.sources[0].id;
const chunks = (await call('GET', `/sources/${srcId}/chunks`)).json.chunks;
check('chunks listed', chunks.length >= 4);
const search = (await call('POST', `/notebooks/${demoNb.id}/search`, { query: 'what torque requirements for actuator selection' })).json;
check('hybrid search returns hits', search.hits.length >= 2, search.hits.slice(0, 2).map(h => h.heading || h.content.slice(0, 30)).join(' | '));

// add a web/text source
const addSrc = await call('POST', `/notebooks/${nbs[0].id}/sources`, { text: '# Extra Notes\n\nEtherCAT bus latency is under 100 microseconds in practice.\n\n## Safety interlocks\n\nCategory 0 stop removes power immediately.', name: 'Pasted Notes' });
check('add pasted text source', addSrc.status === 200);
await new Promise(r2 => setTimeout(r2, 1500));
const nb2 = (await call('GET', `/notebooks/${nbs[0].id}`)).json;
const pasted = nb2.sources.find(s => s.name === 'Pasted Notes');
check('pasted source ingested', pasted?.status === 'ready', pasted?.status ?? 'missing');
const chunks2 = (await call('GET', `/sources/${pasted.id}/chunks`)).json.chunks;
check('chunk edit (human-in-loop)', (await call('PATCH', `/chunks/${chunks2[0].id}`, { content: chunks2[0].content + ' [edited]' })).status === 200);
const views = (await call('GET', `/notebooks/${nbs[0].id}/views`)).json;
check('knowledge views compiled', views.tree.length >= 2 && views.timeline.length >= 3, `tree=${views.tree.length} timeline=${views.timeline.length}`);

// 10. grounded chat SSE (no provider configured → graceful notice)
const chatRes = await fetch(`${BASE}/spaces/${team.id}/chat`, { method: 'POST', headers: h(), body: JSON.stringify({ notebookId: nbs[0].id, message: 'What are the actuator types?' }) });
const chatText = await chatRes.text();
check('grounded chat SSE responds', chatRes.ok && chatText.includes('event: done') && chatText.includes('LLM provider'), chatText.split('\n')[0]);

// 11. agent run SSE (no provider → graceful notice + events)
const agentRes = await fetch(`${BASE}/agent/run`, { method: 'POST', headers: h(), body: JSON.stringify({ spaceId: team.id, message: 'summarize the workspace' }) });
const agentText = await agentRes.text();
check('agent SSE lifecycle', agentText.includes('RUN_STARTED') && agentText.includes('RUN_FINISHED') && agentText.includes('TEXT_MESSAGE_CONTENT'));

// 12. study materials (requires provider → expect graceful 502)
const studyRes = await call('POST', `/notebooks/${nbs[0].id}/generate`, { kind: 'flashcards' });
check('study generation reports missing LLM gracefully', studyRes.status === 502 && /provider/i.test(studyRes.json.error ?? ''));

// 13. 3D models
const models = (await call('GET', `/spaces/${team.id}/models`)).json.models;
check('demo URDF model exists', models.length === 1 && models[0].kind === 'urdf');
const modelDetail = (await call('GET', `/models/${models[0].id}`)).json.model;
check('URDF parsed to links+joints', modelDetail.parts.links.length === 6 && modelDetail.parts.joints.length === 5, `${modelDetail.parts.links.length}L/${modelDetail.parts.joints.length}J`);
const autolink = (await call('POST', `/models/${models[0].id}/autolink`)).json;
check('autolink parts to pages', (autolink.linked ?? 0) >= 1, `linked ${autolink.linked ?? 0} parts`);
const fileRes = await fetch(BASE + '/models/' + models[0].id + '/file', { headers: h() });
check('model file streams', fileRes.status === 200 && (await fileRes.text()).includes('<robot'));

// 14. learning paths
const paths = (await call('GET', '/spaces/' + team.id + '/paths')).json.paths;
check('learning path seeded', paths.length === 1 && Number(paths[0].item_count) === 4);
const prog = await call('POST', '/paths/' + paths[0].id + '/progress', { itemIndex: 0, done: true });
check('path progress toggle', prog.status === 200);

// The v1 API projects pages and editions without user rosters or session claims.
{
  const base = '/v1/spaces/' + team.id;
  check('content API discovery', (await call('GET', '/v1/openapi.json')).json.openapi === '3.1.0');
  const scope = await call('POST', base + '/grants', { scopes: ['documents:read'] });
  check('personal session delegates content access', scope.status === 200 && !!scope.json.token);
  const doc = (await call('POST', base + '/documents', { title: 'Drying prints', markdown: 'Use rack A.' })).json;
  const current = (await call('GET', base + '/documents/' + doc.id)).json;
  check('versioned document create and read', current.revision && current.markdown === 'Use rack A.');
  const saved = await call('PATCH', base + '/documents/' + doc.id, { revision: current.revision, markdown: 'Use rack B.' });
  check('versioned document save', saved.json.markdown === 'Use rack B.');
  const path = (await call('POST', base + '/courses', { requestId: crypto.randomUUID(),
    title: 'Printing', lessons: [{ title: 'Paper', markdown: 'Check the grain.' }] })).json;
  const url = base + '/courses/' + path.id;
  const impact = await call('GET', base + '/documents/' + path.items[0].pageId + '/impact');
  check('linked path impact', impact.json.courses[0].id === path.id);
  const review = (await call('GET', url + '/review')).json;
  const { edition } = (await call('POST', url + '/editions', { digest: review.digest })).json;
  check('workspace publication', edition?.number === 1 && (await call('GET', url + '/editions')).json.editions.length === 1);
  const lesson = url + '/editions/' + edition.id;
  const ack = (await call('PUT', lesson + '/receipts', { index: 0 })).json.receipt;
  check('edition acknowledgement', ack?.completedAt && (await call('GET', lesson)).json.edition.receipts[0].completedAt === ack.completedAt);
}

// Import and practice stay local and ungraded. The disposable learning-path
// smoke separately exercises successful writes, assignment and rating retries.
{
  const origin = '/spaces/' + team.id;
  const form = new FormData();
  form.append('files', new Blob(['# Orientation\n## Supplies\nCollect the cards.']), 'orientation.md');
  const response = await fetch(BASE + origin + '/training/preview', {
    method: 'POST', headers: { authorization: 'Bearer ' + token }, body: form,
  });
  const preview = await response.json();
  check('training preview splits Markdown', response.ok && preview.lessons[0]?.title === 'Supplies');
  const invalid = await call('POST', origin + '/training/import', { requestId: crypto.randomUUID(), title: 'Empty', lessons: [] });
  check('empty training import rejected', invalid.status === 400);
  const unsafeGame = await call('POST', origin + '/h5p/from-training', {
    pathId: crypto.randomUUID(), requestId: crypto.randomUUID(), type: 'auto', publish: true,
  });
  check('training game generation rejects publication options', unsafeGame.status === 422);
  const drafts = origin + '/training/drafts', draftUrl = drafts + '/' + crypto.randomUUID();
  const saved = await call('PUT', draftUrl, { title: '', lessons: [{ title: 'Introduction', markdown: '' }],
    description: '', warnings: [], revision: false });
  check('save unfinished personal training draft', saved.status === 200 && saved.json.draft.version === 1);
  const draftList = (await call('GET', drafts)).json.drafts;
  check('draft list omits contents', draftList.some(d => d.requestId === saved.json.draft.requestId && !d.lessons));
  check('read saved training draft', (await call('GET', draftUrl)).json.draft.lessons[0].title === 'Introduction');
  check('discard personal draft', (await call('DELETE', draftUrl + '?version=1')).status === 200);
  const queue = await call('GET', origin + '/practice');
  check('practice queue', queue.status === 200 && Array.isArray(queue.json.cards));
  const plan = await call('GET', origin + '/practice/plan?filter=again');
  check('private review plan', plan.status === 200 && Array.isArray(plan.json.items));
  const notes = await call('GET', origin + '/study-notes');
  check('personal study notes', notes.status === 200 && Array.isArray(notes.json.notes));
  const noStep = await call('PUT', origin + '/study-notes', { text: 'No lesson selected.' });
  check('study notes require a matching lesson', noStep.status === 400);
  const rating = await call('POST', '/paths/' + paths[0].id + '/practice', { rating: 'good' });
  check('practice requires matching lesson and version', rating.status === 400);
}

// 14b. Completion alone counts as learning. Pages with
// no signals stay absent (untested). Page-generate needs an LLM, so the
// quiz/review signals are exercised only where a provider exists.
const masteryBefore = (await call('GET', `/spaces/${team.id}/mastery`)).json.mastery ?? {};
const pathItems = (await call('GET', `/paths/${paths[0].id}`)).json.path?.items ?? [];
const pathItem0Page = pathItems[0]?.pageId;
check('mastery: completion alone stays learning', masteryBefore[pathItem0Page]?.state === 'learning', JSON.stringify(masteryBefore[pathItem0Page] ?? null));
check('mastery: signal counts present', masteryBefore[pathItem0Page]?.signals?.paths?.done === 1);
const freshPage = (await call('POST', '/pages', { spaceId: team.id, title: `Untested ${Date.now()}`, markdown: 'no signals here' })).json.page;
const masteryAfter = (await call('GET', `/spaces/${team.id}/mastery`)).json.mastery ?? {};
check('mastery: untested page omitted', !(freshPage.id in masteryAfter));
{
  const source = (await call('POST', '/spaces/' + team.id + '/paths',
    { title: 'Example introduction', items: [{ pageId: freshPage.id }] })).json.path;
  const preview = await call('GET', '/paths/' + source.id + '/revision-preview');
  check('revision preview contains ordered text without page IDs',
    preview.status === 200 && preview.json.lessons[0].markdown === freshPage.markdown && !preview.json.lessons[0].pageId);
  const procedure = '/paths/' + source.id + '/procedure';
  const release = await call('GET', procedure);
  const previewUpdate = await call('POST', procedure + '/preview', {
    markdown: 'Check the sample after ten minutes.', assignees: [], excludeIds: [],
  });
  check('procedure preview stays private and leaves the original untouched',
    release.json.source?.pageId === freshPage.id && previewUpdate.json.before === freshPage.markdown &&
    (await call('GET', procedure)).json.active === null);
  const tasks = await call('GET', '/spaces/' + team.id + '/procedure-tasks');
  check('personal procedure task list', tasks.status === 200 && Array.isArray(tasks.json.tasks));
  const alignment = await call('GET', '/spaces/' + team.id + '/alignment');
  check('alignment keeps approvals separate from open reviews',
    alignment.status === 200 && Array.isArray(alignment.json.procedures) && Array.isArray(alignment.json.materials));
  const roster = await call('GET', '/spaces/' + team.id + '/alignment/' + source.id + '/learners');
  check('an unapproved path cannot expose a learner roster', roster.status === 404 && !roster.json.learners);
  const current = await call('GET', '/v1/spaces/' + team.id + '/courses/' + source.id + '/procedure');
  check('an unapproved course cannot supply approved instructions', current.status === 404 && !current.json.procedure);
  // The disposable benchmark also reviews and repairs real held items, including replay and stale decisions.
  // scripts/qa/procedure-change/run.mjs covers confirmation, refusal, retries and first responses
  // in a separate opt-in fixture with independent owner, editor, learner and agent sessions.
}
const pageGen = await call('POST', `/pages/${freshPage.id}/generate`, { kind: 'quiz' });
check('page quiz without LLM fails gracefully', pageGen.status === 502 && /provider/i.test(pageGen.json.error ?? ''), `${pageGen.status} ${String(pageGen.json.error ?? '').slice(0, 60)}`);

// 14c. daily brief: computed from the same signals; writable into the daily note once
const briefRes = await call('GET', `/spaces/${team.id}/brief`);
const brief = briefRes.json.brief ?? {};
check('brief computed', briefRes.status === 200 && typeof brief.reviews?.dueNow === 'number' && Array.isArray(brief.next));
check('brief suggests the next unfinished path item', brief.next.some((n) => n.pageId === pathItems[1]?.pageId), JSON.stringify(brief.next?.map((n) => n.title) ?? []));
const toDaily1 = await call('POST', `/spaces/${team.id}/brief/to-daily`);
check('brief written to daily note', toDaily1.status === 200 && toDaily1.json.written === true && !!toDaily1.json.pageId);
const dailyPage = (await call('GET', `/pages/${toDaily1.json.pageId}`)).json.page;
check('daily note contains brief markdown', dailyPage.markdown.includes("Today’s brief") && /\[\[.+\]\]/.test(dailyPage.markdown));
const toDaily2 = await call('POST', `/spaces/${team.id}/brief/to-daily`);
check('brief stamp is idempotent per day', toDaily2.status === 200 && toDaily2.json.written === false && toDaily2.json.pageId === toDaily1.json.pageId);

// 14d. scheduled delivery: preferences + the deliver pipeline the scheduler runs
const prefsPut = await call('PUT', '/users/preferences', { briefEnabled: true, briefHour: new Date().getHours(), briefTz: 'UTC' });
check('brief preferences saved', prefsPut.status === 200 && prefsPut.json.preferences?.briefEnabled === true && !('briefLastDate' in (prefsPut.json.preferences ?? {})));
const prefsGet = await call('GET', '/users/preferences');
check('brief preferences roundtrip', prefsGet.json.preferences?.briefHour === new Date().getHours());
const deliver = await call('POST', `/spaces/${team.id}/brief/deliver`);
check('deliver pipeline runs (skips — note already stamped today)', deliver.status === 200 && Array.isArray(deliver.json.results));
const briefNotifs = (await call('GET', '/notifications')).json.notifications ?? [];
check('brief notification created', briefNotifs.some((n) => n.type === 'brief'), `${briefNotifs.length} notifications, types: ${[...new Set(briefNotifs.map((n) => n.type))].join(',')}`);

// 14e. checkpoints: parse + grade + mastery signal + path auto-tick
const cpMd = '# Checkpoint page\n\nSome prose.\n\n```js\n// checkpoint: Reverse a string | expect: "olleh"\nreturn "hello"\n```\n\n```js\n// checkpoint: Always fine\n42\n```';
const cpPage = (await call('POST', '/pages', { spaceId: team.id, title: 'Checkpoint Lab', markdown: cpMd })).json.page;
const cpList = (await call('GET', `/pages/${cpPage.id}/checkpoints`)).json.checkpoints ?? [];
check('checkpoints parsed from page', cpList.length === 2 && cpList[0].title === 'Reverse a string' && cpList[1].expect === null, JSON.stringify(cpList.map((c) => c.title)));
const cpRun1 = await call('POST', `/pages/${cpPage.id}/checkpoints/0/run`);
check('wrong solution fails with diff', cpRun1.status === 200 && cpRun1.json.run.passed === false && cpRun1.json.run.actual === 'hello' && cpRun1.json.run.expected === 'olleh', JSON.stringify(cpRun1.json.run ?? {}).slice(0, 80));
const cpFix = await call('PATCH', `/pages/${cpPage.id}`, { markdown: cpMd.replace('return "hello"', `return 'hello'.split('').reverse().join('')`) });
check('fix the code in the page', cpFix.status === 200);
const cpRun2 = await call('POST', `/pages/${cpPage.id}/checkpoints/0/run`);
check('fixed solution passes', cpRun2.json.run.passed === true && cpRun2.json.allPassed === false);
const cpRun3 = await call('POST', `/pages/${cpPage.id}/checkpoints/1/run`);
check('run-without-error checkpoint passes', cpRun3.json.run.passed === true && cpRun3.json.allPassed === true);
const cpMastery = (await call('GET', `/spaces/${team.id}/mastery`)).json.mastery ?? {};
check('checkpoints feed mastery (mastered)', cpMastery[cpPage.id]?.state === 'mastered' && cpMastery[cpPage.id]?.signals?.checkpoints?.passed === 2, JSON.stringify(cpMastery[cpPage.id]?.signals?.checkpoints ?? null));
const cpPath = (await call('POST', `/spaces/${team.id}/paths`, { title: 'Checkpoint path', items: [{ pageId: cpPage.id }] })).json.path;
check('path with checkpoint page created', !!cpPath?.id, String(cpPath?.item_count ?? ''));
const cpTick = await call('POST', `/pages/${cpPage.id}/checkpoints/0/run`);
check('all-passed auto-ticks path item', cpTick.json.pathsTicked?.length === 1 && cpTick.json.pathsTicked[0] === cpPath.id, JSON.stringify(cpTick.json.pathsTicked ?? []));

// 15. search + export
const search2 = (await call('GET', '/spaces/' + team.id + '/search?q=actuator')).json;
check('workspace search', search2.pages.length >= 1);
const exportMd = await fetch(BASE + '/pages/' + home.id + '/export.md', { headers: h() });
check('page markdown export', exportMd.status === 200 && (await exportMd.text()).includes('Robotics Lab'));

// 16. providers management
const presets = (await call('GET', '/providers/presets')).json.presets;
check('provider presets', presets.length >= 5);
const providerPath = '/spaces/' + team.id + '/providers';
const beforeProviders = (await call('GET', providerPath)).json.providers;
const failedProvider = await call('POST', providerPath, {
  name: 'Offline fixture', baseUrl: 'http://127.0.0.1:1/v1', chatModel: 'offline', isDefault: true,
});
check('failed local provider test leaves saved settings unchanged', failedProvider.status === 422 &&
  JSON.stringify((await call('GET', providerPath)).json.providers) === JSON.stringify(beforeProviders));

// 17. auth: register new user + invite + permission enforcement
const reg = await call('POST', '/auth/register', { email: 'smoke@test.local', name: 'Smoke', password: 'password123' });
check('register new user', reg.status === 200 && reg.json.token);
const outsiderFile = await fetch(`${BASE}/files/${fileId}`, { headers: { authorization: `Bearer ${reg.json.token}` } });
check('file rejects another tenant before invitation', outsiderFile.status === 404);
await outsiderFile.arrayBuffer();
const otherClip = await fetch(BASE + '/users/clip-tokens', {
  method: 'POST', headers: { ...h(), authorization: 'Bearer ' + reg.json.token },
  body: JSON.stringify({ spaceId: team.id }),
});
check('a nonmember cannot issue a bookmark for the team', otherClip.status === 404);
await otherClip.arrayBuffer();
const invite = await call('POST', '/spaces/' + team.id + '/invite', { email: 'smoke@test.local', role: 'viewer' });
check('invite member', invite.status === 200);
token = reg.json.token;
// A workspace role never grants access to another person's appearance.
const botLook = { name: 'Juniper', species: 'frog', eyes: 'stars', accessory: 'sprout',
  outfit: 'scarf', glasses: 'round', cheeks: 'freckles', bodyColor: '#93d55c', accentColor: '#168062',
  gearColor: '#f57838', scene: 'library' };
const favoriteBot = { ...botLook, enabled: true, animate: false, milestones: false, looks: [botLook], revision: 0 };
const botSave = await call('PUT', '/users/mascot', favoriteBot);
check('viewer can customize a personal bot', botSave.status === 200 && botSave.json.mascot.revision === 1);
const botRetry = await call('PUT', '/users/mascot', favoriteBot);
check('bot retry keeps one saved look', botRetry.status === 200 && botRetry.json.mascot.revision === 1 &&
  botRetry.json.mascot.looks.length === 1 && botRetry.json.mascot.looks[0].outfit === 'scarf');
check('stale device cannot clear saved looks',
  (await call('PUT', '/users/mascot', { ...favoriteBot, looks: [] })).status === 409);
check('nested saved looks are rejected',
  (await call('PUT', '/users/mascot', { ...favoriteBot, revision: 1, looks: [favoriteBot] })).status === 400);
const legacyBot = { name: 'Pixel', species: 'bot', eyes: 'normal', accessory: 'antenna', bodyColor: '#6c8cff', accentColor: '#8b5cf6' };
const legacySave = await call('PUT', '/users/mascot', legacyBot);
check('a legacy edit preserves the shelf', legacySave.status === 200 && legacySave.json.mascot.looks[0].name === 'Juniper');
check('a legacy edit preserves milestone preferences', legacySave.json.mascot.milestones === false);
const botUpdate = await call('PUT', '/users/mascot', { ...favoriteBot, revision: 2, looks: [] });
check('latest version can remove a saved look', botUpdate.status === 200 && botUpdate.json.mascot.looks.length === 0);
const memberView = await call('GET', '/spaces/' + team.id + '/pages');
check('invited viewer can read', memberView.status === 200);
const viewerFile = await fetch(`${BASE}/files/${fileId}`, { headers: h() });
check('invited viewer can read workspace attachment', viewerFile.status === 200 && Buffer.from(await viewerFile.arrayBuffer()).equals(pngBuffer));
const memberWrite = await call('POST', '/pages', { spaceId: team.id, title: 'nope' });
check('viewer cannot write (403)', memberWrite.status === 403);
const pageDrafts = '/spaces/' + team.id + '/page-drafts';
check('viewers cannot open page drafts', (await call('GET', pageDrafts)).status === 403);
check('viewers cannot collect draft sources', (await call('POST', pageDrafts + '/pages', { ids: [home.id] })).status === 403);

// A viewer can test just the current installation, then withdraw their own
// access. No administrator, another sponsor or a delegated token can use the
// personal endpoint to manage it on their behalf.
const myConnections = '/spaces/' + team.id + '/mcp/mine';
const contentBase = '/v1/spaces/' + team.id;
const learningUrl = '/spaces/' + team.id + '/mcp/learning';
const learningPreview = await call('GET', learningUrl);
check('learning preview needs no AI, exposes no unrelated tasks and supplies a workspace link',
  learningPreview.status === 200 && learningPreview.json.preview?.myTasksUrl === '/app/space/' + team.id + '/tasks' &&
  !learningPreview.json.preview?.tasks && Array.isArray(learningPreview.json.clients) &&
  learningPreview.json.question.includes('only get_next_learning_step'));
const learningKey = await call('POST', contentBase + '/grants', { scopes: ['tools:call'], toolNames: ['get_next_learning_step'] });
const viewerSession = token;
token = learningKey.json.token;
const nextLearning = () => call('POST', contentBase + '/tools/get_next_learning_step', { arguments: {} });
check('a next-step key reads the same limited result as the personal preview',
  learningKey.status === 200 && JSON.stringify((await nextLearning()).json.result) === JSON.stringify(learningPreview.json.preview));
check('a next-step key cannot read all tasks or enumerate the member’s clients',
  (await call('POST', contentBase + '/tools/list_my_tasks', { arguments: {} })).status === 403 &&
  (await call('GET', learningUrl)).status >= 400);
token = viewerSession;
await call('POST', myConnections + '/' + learningKey.json.installationId + '/revoke', {});
token = learningKey.json.token;
check('revocation stops the next-step key', (await nextLearning()).status >= 400);
token = viewerSession;
const probe = await call('POST', contentBase + '/grants', { scopes: ['tools:call'], toolNames: ['get_agent_permissions'] });
check('viewer can issue a permissions-only key', probe.status === 200 && !!probe.json.installationId);
const probeId = probe.json.installationId;
const disconnect = myConnections + '/' + probeId + '/revoke';
const ownConnections = await call('GET', myConnections);
const ownKey = ownConnections.json.connections?.find(c => c.id === probeId);
check('own connection reports expiry and scope without secrets',
  ownKey?.apiTools?.join() === 'get_agent_permissions' && ownKey.apiExpiresAt && !ownKey.mcpScope &&
  !JSON.stringify(ownConnections.json).includes(probe.json.token) &&
  !Object.keys(ownKey).some(k => /token|hash|session|secret/i.test(k)));
token = probe.json.token;
const testPermissions = () => call('POST', contentBase + '/tools/get_agent_permissions', { arguments: {} });
check('a permissions check identifies the installation', (await testPermissions()).json.result?.id === probeId);
check('permissions-only key cannot read a document', (await call('GET', contentBase + '/documents/' + home.id)).status === 403);
check('permissions-only key cannot read learning progress', (await nextLearning()).status === 403);
check('an agent cannot list or revoke personal connections',
  (await call('GET', myConnections)).status >= 400 && (await call('POST', disconnect)).status >= 400);

// 18. settings (re-login as space owner — current token is the invited viewer)
const relogin = await call('POST', '/auth/login', { email: 'demo@set.local', password: 'demo-demo' });
token = relogin.json.token;
check('personal connection list and revocation exclude another sponsor',
  !(await call('GET', myConnections)).json.connections.some(c => c.id === probeId) &&
  (await call('POST', disconnect)).status === 404);
token = reg.json.token;
check('members can disconnect their own key and safely replay the request',
  (await call('POST', disconnect)).status === 200 && (await call('POST', disconnect)).status === 200 &&
  !(await call('GET', myConnections)).json.connections.some(c => c.id === probeId));
token = probe.json.token;
check('disconnected key stops working immediately', (await testPermissions()).status === 401);
token = relogin.json.token;
check('personal bot changes do not affect a workspace owner',
  JSON.stringify(relogin.json.user.mascot) === JSON.stringify(user.mascot));
const settings = await call('PATCH', '/spaces/' + team.id + '/settings', { settings: { agentApprovals: true } });
check('workspace settings update', settings.status === 200);
const workspaceSettings = '/spaces/' + team.id + '/settings';
const saveResearch = (research) => call('PATCH', workspaceSettings, { settings: { research } });
const researchSettings = async () => (await call('GET', workspaceSettings)).json.settings.research;
const reportTemplate = { id: 'shifts', name: 'Brief', instructions: 'Use numbered steps.' };
const setupSaved = await saveResearch({
  maxMinutes: 17, style: 'executive', firecrawlKey: 'fixture-only', firecrawlUrl: 'https://reader.example.invalid',
});
const templateSaved = await saveResearch({ templates: [reportTemplate] });
const reportSetup = await researchSettings();
check('template saves retain report settings and keep the configured key on the server',
  setupSaved.status === 200 && templateSaved.status === 200 && reportSetup.maxMinutes === 17 &&
  reportSetup.style === 'executive' && reportSetup.firecrawlConfigured && !('firecrawlKey' in reportSetup));
token = reg.json.token;
const memberSetup = await researchSettings();
check('members can read report styles but only owners can change them',
  memberSetup.templates[0].name === 'Brief' && !('firecrawlKey' in memberSetup) &&
  (await saveResearch({ templates: [] })).status === 403);
token = relogin.json.token;
await saveResearch({ firecrawlUrl: 'https://other.example.invalid' });
const switched = await researchSettings();
check('changing the reader clears the previous key and keeps templates',
  switched.firecrawlConfigured === false && switched.templates[0].id === reportTemplate.id);
await saveResearch({ firecrawlKey: 'replacement-fixture' });
await saveResearch({ templates: [] });
const removed = await researchSettings();
check('removing the last template preserves the replacement key and time limit',
  removed.templates.length === 0 && removed.firecrawlConfigured && removed.maxMinutes === 17);
await saveResearch({ firecrawlUrl: '', firecrawlKey: null, style: 'ste', maxMinutes: 25 });
check('owners can explicitly clear a saved key', (await researchSettings()).firecrawlConfigured === false);


// 19. work surfaces: demo space has all enabled
const settingsNow = (await call('GET', `/spaces/${team.id}/settings`)).json.settings;
check('demo space surfaces all on', settingsNow.surfaces?.threeD === true && settingsNow.surfaces.library === true);

// 20. coding surface: file CRUD + sandbox run
const put1 = await call('PUT', `/spaces/${team.id}/code/file`, { path: 'notes/solver.js', content: 'const fib = (n) => n < 2 ? n : fib(n-1) + fib(n-2); console.log("fib(10)=", fib(10)); fib(10)' });
check('code file save', put1.status === 200);
const fileList = (await call('GET', `/spaces/${team.id}/code/files`)).json.files;
check('code file listed', fileList.some((f) => f.path === 'notes/solver.js'));
const run = await call('POST', `/spaces/${team.id}/code/run`, { code: '1 + 41' });
check('sandbox run returns 42', run.json.ok === true && run.json.result === '42', JSON.stringify(run.json).slice(0, 80));
const runPath = await call('POST', `/spaces/${team.id}/code/run`, { path: 'notes/solver.js' });
check('sandbox run from file + logs', runPath.json.ok === true && runPath.json.logs.some((l) => l.includes('fib(10)= 55')), JSON.stringify(runPath.json).slice(0, 120));
const runBad = await call('POST', `/spaces/${team.id}/code/run`, { code: 'while(true){}' });
check('sandbox timeout enforced', runBad.json.ok === false, JSON.stringify(runBad.json).slice(0, 80));
const del1 = await call('DELETE', `/spaces/${team.id}/code/file?path=${encodeURIComponent('notes/solver.js')}`);
check('code file delete', del1.status === 200);

// 21. terminal surface
const th = (await call('POST', '/terminal/exec', { spaceId: team.id, command: 'help' })).json.output;
check('terminal help', th.includes('pages') && th.includes('find'));
const tp = (await call('POST', '/terminal/exec', { spaceId: team.id, command: 'pages actuator' })).json.output;
check('terminal pages filter', tp.toLowerCase().includes('actuator selection guide'));
const tf = (await call('POST', '/terminal/exec', { spaceId: team.id, command: 'find actuator torque' })).json.output;
check('terminal grounded find', tf.length > 20, tf.slice(0, 80));
const tj = (await call('POST', '/terminal/exec', { spaceId: team.id, command: 'runjs 6*7' })).json.output;
check('terminal runjs', tj.includes('42'));

// 22. The offline exercise must run on an outbound-isolated test server.
const cat = (await call('GET', '/library/catalog')).json.catalog;
check('library catalog has CAD dataset', cat.some((c) => c.id === 'markov-ai/cad-1000-hours'));
const browse = await call('GET', `/library/datasets/${encodeURIComponent('markov-ai/cad-1000-hours')}/browse?spaceId=${team.id}&path=`);
if (process.env.SET_TEST_OFFLINE === '1') {
  check('offline library reports an unavailable upstream', browse.status === 502 &&
    browse.json.error?.startsWith('Cannot reach HuggingFace Hub:') && !browse.json.entries, `HTTP ${browse.status}`);
} else {
  check('library browse (HF reachable)', browse.status === 200 && browse.json.entries?.length > 0,
    `HTTP ${browse.status}, ${browse.json.entries?.length ?? 0} entries`);
}

// surface gating: viewer cannot enable... but can we check a gated route on personal space?
const meSpaces = (await call('GET', '/spaces')).json.spaces;
const personal = meSpaces.find((sp) => sp.kind === 'personal');
if (personal) {
  const gated = await call('GET', `/spaces/${personal.id}/code/files`);
  // coding defaults ON
  check('coding surface default on for personal space', gated.status === 200);
  const modelsGated = await call('GET', `/spaces/${personal.id}/models`);
  check('3D surface default off -> 403', modelsGated.status === 403, JSON.stringify(modelsGated.json ?? '').slice(0, 80));
}


// The browser sends a destination, and the token enforces it even when
// the receiving page omits or changes that field.
token = viewerSession;
const otherDestination = (await call('POST', '/spaces', { name: 'Second clip workspace' })).json.space.id;
const clipTokens = '/users/clip-tokens';
const bookmark = (await call('POST', clipTokens, { spaceId: team.id, name: 'Workshop bookmark' })).json.token;
const clip = async (credential, fields) => {
  const res = await fetch(BASE + '/clip', { method: 'POST', headers: {
    'content-type': 'application/json', authorization: 'Bearer ' + credential.plaintext,
  }, body: JSON.stringify({ title: 'Workshop', text: 'A fictional note about force.', ...fields }) });
  return { status: res.status, json: await res.json() };
};
const clips = (await call('GET', clipTokens)).json.tokens;
check('bookmark has one destination and plaintext is absent from listings',
  bookmark?.spaceId === team.id && clips.some(t => t.id === bookmark.id && t.spaceId === team.id && !t.plaintext && !t.token_hash));
check('a bookmark cannot target another eligible workspace',
  (await clip(bookmark, { spaceId: otherDestination })).status === 403);
const scopedClip = await clip(bookmark, {});
const teamBooks = (await call('GET', '/spaces/' + team.id + '/notebooks')).json.notebooks;
check('omitting a destination uses the bound team notebook',
  scopedClip.status === 200 && teamBooks.some(n => n.id === scopedClip.json.notebookId && n.title === 'Clips'));
const legacyClip = (await call('POST', clipTokens, { name: 'Existing client' })).json.token;
check('existing clip clients retain explicit destination support', !legacyClip.spaceId &&
  (await clip(legacyClip, { spaceId: otherDestination })).status === 200);
await call('DELETE', clipTokens + '/' + legacyClip.id);
check('a revoked clip token cannot save', (await clip(legacyClip, { spaceId: team.id })).status === 401);

// 23. team layer: assignments, notifications, comments
// (token currently belongs to the invited viewer 'smoke@test.local')
const demo2 = await call('POST', '/auth/login', { email: 'demo@set.local', password: 'demo-demo' });
const demoToken2 = demo2.json.token;
const smokeId = reg.json.user.id;
const allPaths = (await call('GET', `/spaces/${team.id}/paths`)).json.paths;
const pathId0 = allPaths[0].id;
const dueIn3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

// assign path to the smoke user with a due date (as owner)
token = demoToken2;
const assignRes = await call('PATCH', `/paths/${pathId0}/assign`, { assignees: [smokeId], dueDate: dueIn3 });
check('assign path to member', assignRes.status === 200, JSON.stringify(assignRes.json ?? '').slice(0, 80));
const roster = (await call('GET', `/paths/${pathId0}/progress/all`)).json;
check('progress rollup lists assignee', roster.members?.some((m) => m.userId === smokeId && m.total === 4), JSON.stringify(roster.members ?? []).slice(0, 120));
const badAssign = await call('PATCH', `/paths/${pathId0}/assign`, { assignees: ['00000000-0000-0000-0000-000000000000'] });
check('assign rejects non-members', badAssign.status === 400);

// viewer cannot comment (403)
token = reg.json.token;
const viewerComment = await call('POST', `/pages/${home.id}/comments`, { body: 'viewer tries' });
check('viewer cannot comment (403)', viewerComment.status === 403);

// A custom role grants only the selected actions. Older edits must not overwrite it.
const accessPath = `/spaces/${team.id}/access`;
const resetPath = `/spaces/${team.id}/members/${smokeId}/reset`;
const original = (await call('GET', `/sources/${pasted.id}`)).json.source;
check('viewer reads the original extracted text independent of chunk edits',
  original?.notebook_id === nbs[0].id && original.text_content.includes('Extra Notes') && !original.text_content.includes('[edited]'));
check('viewer cannot rename a notebook, change sources or regenerate embeddings',
  (await call('PATCH', `/notebooks/${demoNb.id}`, { title: 'Blocked' })).status === 403 &&
  (await call('POST', `/notebooks/${demoNb.id}/sources`, { text: 'Blocked' })).status === 403 &&
  (await call('PATCH', `/chunks/${chunks2[0].id}`, { content: 'Blocked' })).status === 403 &&
  (await call('POST', `/chunks/${chunks2[0].id}/reembed`, {})).status === 403);
check('viewer cannot edit access or send reset emails',
  (await call('GET', accessPath)).status === 403 && (await call('POST', resetPath, {})).status === 403);
token = demoToken2;
const studio = (await call('GET', accessPath)).json;
const coach = { id: crypto.randomUUID(), name: 'Coach', color: '#4488cc', rules: { progress: true, comment: true, notebooks: true, rows: true, files: true, mcpAudit: true, aiUse: false, google: true } };
const access = { version: studio.version, policy: { defaults: {}, roles: [coach] },
  assignments: studio.members.filter(m => m.role !== 'owner').map(m => ({
    id: m.id, roles: m.id === smokeId ? [coach.id] : [], overrides: m.id === smokeId ? { comment: false, clip: false } : {},
  })) };
const saveAccess = body => call('PUT', accessPath, body);
check('reject unknown permissions', (await saveAccess({ ...access, policy: { ...access.policy, defaults: { owner: true } } })).status === 400);
check('reject assigning a nonmember', (await saveAccess({ ...access, assignments: [...access.assignments,
  { id: crypto.randomUUID(), roles: [], overrides: {} }] })).status === 409);
check('save and retry scoped role', (await saveAccess(access)).status === 200 && (await saveAccess(access)).status === 200);
check('reject stale role overwrite', (await saveAccess({ ...access, policy: { ...access.policy, defaults: { pages: true } } })).status === 409);
check('owner cannot receive a member reset', (await call('POST', `/spaces/${team.id}/members/${user.id}/reset`, {})).status === 404);
token = reg.json.token;
const blockedClip = await clip(bookmark, { spaceId: team.id });
const blockedIssue = await call('POST', clipTokens, { spaceId: team.id });
check('denying clip access blocks an existing bookmark', blockedClip.status === 403, String(blockedClip.status));
check('denying clip access blocks new workspace tokens', blockedIssue.status === 404, String(blockedIssue.status));
await call('DELETE', clipTokens + '/' + bookmark.id);
check('viewer cannot save roles', (await saveAccess(access)).status === 403);
check('role grants progress without assignment or comment access',
  (await call('GET', `/paths/${pathId0}/progress/all`)).status === 200 &&
  (await call('PATCH', `/paths/${pathId0}/assign`, { assignees: [] })).status === 403 &&
  (await call('POST', `/pages/${home.id}/comments`, { body: 'Member exception' })).status === 403);
check('custom role does not grant billing or settings access',
  (await call('PATCH', `/spaces/${team.id}/settings`, { settings: { surfaces: { coding: true } } })).status === 403);

const reviewBook = (await call('POST', `/spaces/${team.id}/notebooks`, { title: 'Review' })).json.notebook;
check('custom role can retry a rename without gaining source or subject permissions',
  reviewBook && (await call('PATCH', `/notebooks/${reviewBook.id}`, { title: 'Desk review' })).status === 200 &&
  (await call('PATCH', `/notebooks/${reviewBook.id}`, { title: 'Desk review' })).json.notebook?.title === 'Desk review' &&
  (await call('POST', `/notebooks/${reviewBook.id}/sources`, { text: 'Blocked' })).status === 403 &&
  (await call('POST', `/spaces/${team.id}/subjects`, { title: 'Blocked' })).status === 403);
check('custom role separates notebooks, files, database creation and AI chat',
  !!reviewBook &&
  (await call('GET', `/spaces/${team.id}/files/storage`)).status === 200 &&
  (await call('POST', '/databases', { spaceId: team.id, name: 'Review' })).status === 403 &&
  (await call('POST', `/spaces/${team.id}/chat`, { message: 'test' })).status === 404);
const scopedRow = (await call('POST', `/databases/${dbs[0].id}/rows`, { createPage: false })).json.row;
check('edit database rows without schema access', !!scopedRow &&
  (await call('PATCH', `/databases/${dbs[0].id}`, { name: 'Unapproved' })).status === 403 &&
  (await call('DELETE', `/rows/${scopedRow.id}`)).status === 200);
check('integration settings grant cannot change unrelated settings',
  (await call('PATCH', `/spaces/${team.id}/settings`, { settings: { googleDrive: false } })).status === 200 &&
  (await call('PATCH', `/spaces/${team.id}/settings`, { settings: { googleDrive: true, unrelated: true } })).status === 403);
check('MCP inspection does not grant revocation',
  (await call('GET', `/spaces/${team.id}/mcp/stats`)).status === 200 &&
  (await call('POST', `/spaces/${team.id}/mcp/tokens/${crypto.randomUUID()}/revoke`)).status === 403);

token = demoToken2;
const temporary = (await call('POST', '/spaces', { name: 'Membership test' })).json.space;
const tempPath = '/spaces/' + temporary.id;
const tempMember = tempPath + '/members/' + smokeId;
const membership = async () => {
  const list = (await call('GET', tempPath + '/members')).json;
  return [...list.members, ...list.suspended].find(m => m.id === smokeId);
};
const lifecycle = (action, version) => call('POST', tempMember + '/lifecycle', { action, version });
const addMember = () => call('POST', tempPath + '/invite', { email: reg.json.user.email, role: 'viewer' });
await addMember();
const firstVersion = (await membership()).membership_version;
check('suspend and reject stale retry', (await lifecycle('suspend', firstVersion)).status === 200 &&
  (await lifecycle('suspend', firstVersion)).status === 409 && (await addMember()).status === 403);
token = reg.json.token;
check('suspension is local to one workspace', (await call('GET', tempPath + '/pages')).status === 404 &&
  (await call('GET', `/spaces/${team.id}/pages`)).status === 200);
token = demoToken2;
check('restore and remove', (await lifecycle('restore', (await membership()).membership_version)).status === 200 &&
  (await lifecycle('remove', (await membership()).membership_version)).status === 200 && !await membership());
await addMember();
check('old removal cannot affect a new membership', (await lifecycle('remove', firstVersion)).status === 409);
check('transfer primary ownership', (await lifecycle('transfer', (await membership()).membership_version)).status === 200 &&
  (await membership()).super_admin && (await call('GET', tempPath + '/access')).status === 403);
// upgrade to editor, comment, owner gets a notification
token = demoToken2;
await call('PATCH', `/spaces/${team.id}/members/${smokeId}`, { role: 'editor' });
token = reg.json.token;
const commentRes = await call('POST', `/pages/${home.id}/comments`, { body: 'First comment from the smoke user!' });
check('editor comments on page', commentRes.status === 200);
const listed = (await call('GET', `/pages/${home.id}/comments`)).json.comments;
check('comment listed', listed.some((c) => c.body.includes('First comment')));

// smoke user notifications: assigned + due_soon synthesized
const notifs = (await call('GET', '/notifications')).json;
check('assigned notification present', notifs.notifications.some((n) => n.type === 'assigned' && n.payload.pathId === pathId0));
check('due-soon synthesized', notifs.notifications.some((n) => n.type === 'due_soon' && n.payload.pathId === pathId0), notifs.notifications.map((n) => n.type).join(','));
token = demoToken2;
const demoNotifs = (await call('GET', '/notifications')).json;
check('comment notification for page owner', demoNotifs.notifications.some((n) => n.type === 'comment' && (n.payload.pageId === home.id || n.payload.pageId === undefined)), demoNotifs.notifications.slice(0, 2).map((n) => n.type).join(','));
await call('POST', '/notifications/read');
const afterRead = (await call('GET', '/notifications')).json;
check('mark all read', afterRead.unread === 0);


// 24. @mentions, my-tasks, template kits
// smoke user comments with an @mention of the demo user
token = reg.json.token;
const mentionComment = await call('POST', `/pages/${home.id}/comments`, { body: 'hey @Demo check this out' });
check('@mention comment accepted', mentionComment.status === 200);
token = demoToken2;
const demoNotifs2 = (await call('GET', '/notifications')).json;
check('@mention notification delivered', demoNotifs2.notifications.some((n) => n.type === 'mention' && n.payload.pageId === home.id), demoNotifs2.notifications.slice(0, 3).map((n) => n.type).join(','));

// my-tasks: page checkbox scan + toggle (as smoke user, who is editor + assignee)
token = reg.json.token;
const myTasks = (await call('GET', `/spaces/${team.id}/mytasks`)).json;
check('my-tasks lists assigned path', myTasks.paths?.some((p) => p.total === 4), JSON.stringify(myTasks.paths ?? []).slice(0, 100));
const openTask = myTasks.tasks?.[0];
if (openTask) {
  const toggleRes = await call('POST', `/spaces/${team.id}/mytasks/toggle`, { pageId: openTask.pageId, index: openTask.index, checked: true });
  check('my-tasks toggle completes checkbox', toggleRes.status === 200);
  const after = (await call('GET', `/spaces/${team.id}/mytasks`)).json;
  check('toggled task leaves open list', !after.tasks.some((t) => t.pageId === openTask.pageId && t.index === openTask.index));
} else {
  check('my-tasks finds checkbox tasks', false, 'no tasks found');
}

// template kits: create, export, import
token = demoToken2;
await call('POST', `/spaces/${team.id}/templates`, { title: 'Kit Template: Meeting', markdown: '# Meeting' + String.fromCharCode(10) + 'Attendees:' });
const kit = (await call('GET', `/spaces/${team.id}/templates/export`)).json;
check('kit export contains template', Array.isArray(kit.templates) && kit.templates.some((t) => t.title.includes('Meeting')));
const imported = await call('POST', `/spaces/${team.id}/templates/import`, { kind: 'set-template-kit', templates: [{ title: 'Kit Template: Imported', markdown: '# imported' }] });
check('kit import creates template', imported.status === 200 && imported.json.created === 1);


// 25. password reset flow (no SMTP -> link in server log; we mine the token from the DB via the API is not possible,
// so test with a reset requested then verify unknown-token rejection + rate limiting shape)
const forgot = await call('POST', '/auth/forgot', { email: 'demo@set.local' });
check('forgot always 200', forgot.status === 200);
const badReset = await call('POST', '/auth/reset', { token: 'f'.repeat(64), password: 'newpassword1' });
check('invalid reset token rejected', badReset.status === 400);
const badLogin = await call('POST', '/auth/login', { email: 'demo@set.local', password: 'wrongpassword' });
check('wrong password rejected', badLogin.status === 401);

// 26. activity feed
const acts = (await call('GET', `/spaces/${team.id}/activity`)).json.activities;
check('activity feed records events', acts.length >= 3, acts.slice(0, 3).map((a) => a.type).join(','));
check('activity has actors', acts.every((a) => !!a.actor_name));

// 27. zip import (workspace export style: md with hash links + images + csv)
const AdmZip = (await import('adm-zip')).default;
const zip = new AdmZip();
zip.addFile('Project Home 0123456789abcdef0123456789abcdef.md', Buffer.from('# Project Home' + String.fromCharCode(10) + String.fromCharCode(10) + 'See [[Tasks Board]].' + String.fromCharCode(10) + String.fromCharCode(10) + '![pic](assets/logo.png)'));
zip.addFile('Tasks Board fedcba9876543210fedcba9876543210.md', Buffer.from('# Tasks Board' + String.fromCharCode(10) + String.fromCharCode(10) + '- [ ] first import task'));
zip.addFile('assets/logo.png', Buffer.from('89504e470d0a1a0a', 'hex'));
zip.addFile('Inventory 89abcdef0123456789abcdef01234567.csv', Buffer.from('Name,Qty,Shipped' + String.fromCharCode(10) + 'Widget,5,true' + String.fromCharCode(10) + 'Gadget,12,false'));
const fdZip = new FormData();
fdZip.append('file', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'export.zip');
const zres = await fetch(`${BASE}/spaces/${team.id}/import-zip`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: fdZip });
const zjson = await zres.json();
check('zip import: 2 pages + 1 database + 1 image', zres.status === 200 && zjson.pages === 2 && zjson.databases === 1 && zjson.images === 1, JSON.stringify(zjson));
const zpages = (await call('GET', `/spaces/${team.id}/pages`)).json.pages;
const proj = zpages.find((p) => p.title === 'Project Home');
check('hash suffix stripped from titles', !!proj);
const projFull = (await call('GET', `/pages/${proj.id}`)).json.page;
check('internal md link became wiki link', projFull.markdown.includes('[[Tasks Board]]'));
check('image rewritten to served url', projFull.markdown.includes('/api/files/'));
const zdbs = (await call('GET', `/spaces/${team.id}/databases`)).json.databases;
const inv = zdbs.find((d) => d.name === 'Inventory');
const invFull = (await call('GET', `/databases/${inv.id}`)).json;
const qtyCol = invFull.database.schema.find((c) => c.name === 'Qty');
const shipCol = invFull.database.schema.find((c) => c.name === 'Shipped');
check('csv type inference: number + checkbox', qtyCol?.type === 'number' && shipCol?.type === 'checkbox', `${qtyCol?.type}/${shipCol?.type}`);
check('csv rows imported with values', invFull.rows.length === 2 && Number(invFull.rows[0].cells[qtyCol.id]) === 5 && invFull.rows[0].cells[shipCol.id] === true);


// 28. copilot skills
const skillsList = (await call('GET', `/spaces/${team.id}/skills`)).json.skills;
check('built-in skills seeded', skillsList.length >= 4, skillsList.map((s) => s.name).slice(0, 5).join(','));
check('skills have content', skillsList.every((s) => s.description && s.description.length > 5));
const newSkill = await call('POST', `/spaces/${team.id}/skills`, { name: 'test-skill', description: 'A test skill', content: '# Test' + String.fromCharCode(10) + 'Do the thing.' });
check('create custom skill', newSkill.status === 200);
const toggle = await call('PATCH', `/skills/${newSkill.json.skill.id}`, { active: false });
check('deactivate skill', toggle.status === 200);
const afterToggle = (await call('GET', `/spaces/${team.id}/skills`)).json.skills;
check('skill deactivated', afterToggle.find((s) => s.name === 'test-skill')?.active === false);
await call('DELETE', `/skills/${newSkill.json.skill.id}`);
const afterDel = (await call('GET', `/spaces/${team.id}/skills`)).json.skills;
check('custom skill deleted', !afterDel.some((s) => s.name === 'test-skill'));

// Native H5P management participates in the normal API smoke suite.
const h5pStatus = await call('GET', `/spaces/${team.id}/h5p/status`);
check('H5P status is available without changing existing study content', h5pStatus.status === 200 && Array.isArray(h5pStatus.json.installed));
const h5pList = await call('GET', `/spaces/${team.id}/h5p/activities`);
check('H5P workspace library is permission-scoped', h5pList.status === 200 && Array.isArray(h5pList.json.activities));

// 29. Combine independent source snapshots without calling any external provider.
{
  const originals = [];
  for (let i = 1; i <= 10; i++) {
    const page = await call('POST', '/pages', {
      spaceId: team.id, title: 'Returns desk ' + i, markdown: 'Check shelf ' + i + ' for overdue slips.',
    });
    originals.push(page.json.page);
  }
  const ids = originals.map(p => p.id);
  const snapshots = async () => (await call('POST', pageDrafts + '/pages', { ids })).json.sources;
  const pages = await snapshots();
  check('ten page snapshots retain selection order and text', pages.length === 10 &&
    pages.every((s, i) => s.id === ids[i] && s.text === originals[i].markdown && s.revision.length === 64));
  const form = new FormData();
  form.append('file', new Blob(['File the slips.'], { type: 'text/plain' }), 'Handover.txt');
  const upload = await fetch(BASE + pageDrafts + '/upload', {
    method: 'POST', headers: { authorization: 'Bearer ' + token }, body: form,
  });
  const { source } = await upload.json();
  check('plain text upload is a private source', upload.ok && source.kind === 'upload' && source.text === 'File the slips.');
  const sources = [...pages, source];
  const config = (await call('GET', pageDrafts + '/config')).json;
  const provider = config.provider?.id === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
  const suggestion = await call('POST', pageDrafts + '/suggest', { mode: 'combine', sources, provider, instruction: '', text: '' });
  check('changed AI destination requires confirmation', suggestion.status === 409);

  const id = crypto.randomUUID(), item = pageDrafts + '/' + id;
  const initial = { title: pages[0].title, text: sources.map(s => s.text).join('\n\n'), sources, version: 0 };
  const update = { ...initial, version: 1, text: initial.text + '\n\nReview at closing.' };
  const save = async data => (await call('PUT', item, data)).json.draft;
  check('first save and retry share a private version', (await save(initial)).version === 1 && (await save(initial)).version === 1);
  check('edit and retry advance the version once', (await save(update)).version === 2 && (await save(update)).version === 2);
  check('stale edits conflict', (await call('PUT', item, { ...update, text: 'Late edit' })).status === 409);
  check('stale discard conflicts', (await call('DELETE', item + '?version=1')).status === 409);
  const metadata = (await call('GET', pageDrafts)).json.drafts.find(d => d.id === id);
  check('draft list omits private source and body text', metadata?.version === 2 && !metadata.sources && !metadata.text);
  if (!config.google) check('Drive export requires workspace setup', (await call('POST', item + '/review', { version: 2 })).status === 403);

  token = reg.json.token; // The invited viewer is now an editor.
  check('editor cannot list or read owner drafts', !(await call('GET', pageDrafts)).json.drafts.some(d => d.id === id) &&
    (await call('GET', item)).status === 404);
  check('editor cannot publish an owner draft', (await call('POST', item + '/publish', { version: 2 })).status === 404);
  check('same draft ID is private to each author', (await save({ ...initial, text: 'Editor notes' })).version === 1);
  token = demoToken2;
  check('owner still reads the owner version', (await call('GET', item)).json.draft.text === update.text);
  const publish = body => call('POST', item + '/publish', body);
  check('publication rejects a destination page', (await publish({ version: 2, targetPageId: ids[0] })).status === 400);
  check('publication rejects a stale version', (await publish({ version: 1 })).status === 409);
  const [first, retry] = await Promise.all([publish({ version: 2 }), publish({ version: 2 })]);
  const copyId = first.json.pageId;
  const matching = (await call('GET', '/spaces/' + team.id + '/pages')).json.pages.filter(p => p.title === initial.title);
  check('concurrent publication creates exactly one new page with the source title',
    first.status === 200 && retry.status === 200 && copyId === retry.json.pageId && !ids.includes(copyId) &&
    matching.length === 2 && matching.some(p => p.id === copyId));
  check('combined copy preserves the accepted wording', (await call('GET', '/pages/' + copyId)).json.page.markdown === update.text);
  check('all ten originals remain unchanged', (await snapshots()).every((s, i) => s.revision === pages[i].revision));

  await call('PATCH', '/pages/' + ids[0], { markdown: 'Check the new shelf instead.' });
  token = reg.json.token;
  check('changed source blocks publishing a stale draft', (await publish({ version: 1 })).status === 409);
  check('conflict preserves the private editor text', (await call('GET', item)).json.draft.text === 'Editor notes');
  const discard = () => call('DELETE', item + '?version=1');
  check('discard is retryable and a late save cannot revive it', (await discard()).status === 200 &&
    (await discard()).status === 200 && (await call('PUT', item, initial)).status === 409 && (await call('GET', item)).status === 404);
  token = demoToken2;
}

// Exercise recovery without a mail provider using only the synthetic account.
token = reg.json.token;
const security = (action, currentPassword, password) => call('POST', '/auth/security', { action, currentPassword, password });
check('reject wrong current password', (await security('code', 'incorrect')).status === 403);
const firstCode = (await security('code', 'password123')).json.code;
const nextCode = (await security('code', 'password123')).json.code;
const resetCode = code => call('POST', '/auth/reset', { token: code, password: 'replacement-pass' });
check('replacing a recovery code revokes the previous code', firstCode && nextCode && (await resetCode(firstCode)).status === 400);
const race = await Promise.all([resetCode(nextCode), resetCode(nextCode)]);
check('concurrent code use succeeds once', race.map(r => r.status).sort().join() === '200,400');
check('reset signs out old session', (await call('GET', '/auth/me')).status === 401);
const signIn = password => call('POST', '/auth/login', { email: 'smoke@test.local', password });
token = (await signIn('replacement-pass')).json.token;
check('signed-in password change', (await security('password', 'replacement-pass', 'updated-password')).status === 200);
check('old session and old password fail', (await call('GET', '/auth/me')).status === 401 && (await signIn('replacement-pass')).status === 401);
token = (await signIn('updated-password')).json.token;
check('sign out everywhere', (await security('logout', 'updated-password')).status === 200 && (await call('GET', '/auth/me')).status === 401);

console.log(process.exitCode ? 'SMOKE TEST FAILED' : 'ALL SMOKE TESTS PASSED');
