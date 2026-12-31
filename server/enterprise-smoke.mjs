// Run only in the disposable PostgreSQL CI job. In-process HTTP requests
// use synthetic mail and never contact DNS, Stripe or an email service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';

assert.equal(process.env.SET_DISPOSABLE_TEST, '1');
const db = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(db.hostname) && ['/set', '/postgres'].includes(db.pathname));
const operator = { id: randomUUID(), email: randomUUID() + '@example.invalid', name: 'Operator' };
const host = 'set.example.test';
Object.assign(process.env, {
  SET_DEPLOYMENT_MODE: 'cloud', SET_EXPOSURE: 'public', APP_URL: 'https://' + host, REGISTRATION_OPEN: '0',
  SET_ENTERPRISE_DOMAIN: 'example.test', SET_ENTERPRISE_OPERATOR_IDS: operator.id, SMTP_HOST: '',
  FORWARDEMAIL_API_KEY: 'fixture', JWT_SECRET: randomUUID(), STRIPE_SECRET_KEY: '', SET_PRIVATE_PREVIEW: '0',
});
const mail = [];
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.forwardemail.net/v1/emails');
  const { text, to } = JSON.parse(options.body);
  assert.ok(to.endsWith('@example.invalid'));
  mail.push({ to, url: new URL(text.match(/https:\S+/)[0]) });
  return new Response(null, { status: 202 });
};

const { one, q, pool } = await import('./src/db.ts');
const { knowledgeResults } = await import('./src/operations/results.ts');
const { signToken } = await import('./src/lib/tokens.ts');
const { installSessionGuard } = await import('./src/auth/session.ts');
const { installCompanyHost } = await import('./src/billing/enterpriseHost.ts');
const { enterpriseRoutes } = await import('./src/billing/enterprise.ts');
const { authRoutes } = await import('./src/auth/routes.ts');
const { spaceRoutes } = await import('./src/spaces/routes.ts');
const { procedureRoutes } = await import('./src/learning/procedures.ts');
const { myTasksRoutes } = await import('./src/team/mytasks.ts');
const { pageRoutes } = await import('./src/pages/routes.ts');
const { contentRoutes } = await import('./src/api/routes.ts');
const { mdToDoc } = await import('./src/lib/markdown.ts');
const { mcpActor } = await import('./src/mcp/actor.ts');
const app = Fastify();
installCompanyHost(app);
installSessionGuard(app);
await app.register(async api => {
  await authRoutes(api);
  await spaceRoutes(api);
  procedureRoutes(api);
  await myTasksRoutes(api);
  await api.register(pageRoutes);
  await api.register(contentRoutes, { prefix: '/v1' });
  await api.register(enterpriseRoutes, { prefix: '/enterprise' });
}, { prefix: '/api' });

async function api(token, url, payload, status = 200, address = host) {
  // Earlier suites use loopback for their reset tests in the same database.
  const res = await app.inject({ method: payload ? 'POST' : 'GET', url: '/api' + url, payload, remoteAddress: '192.0.2.37',
    headers: { host: address, ...(token && { authorization: 'Bearer ' + token }) } });
  assert.equal(res.statusCode, status, url.split('?')[0] + ' expected ' + status + ', got ' + res.statusCode +
    (res.statusCode > 399 ? ' ' + res.json().message : ''));
  const body = res.json();
  const result = url.includes('/tools/') && knowledgeResults[url.split('/').pop()];
  if (status === 200 && result) assert.deepEqual(result.parse(body.result), body.result);
  return body;
}
async function activate(email, address) {
  const setup = mail.find(m => m.to === email);
  assert.equal(setup.url.host, address);
  const password = randomUUID();
  const input = { token: setup.url.searchParams.get('token'), password };
  await api(null, '/auth/reset', input, 200, address);
  await api(null, '/auth/reset', input, 400, address);
  return (await api(null, '/auth/login', { email, password }, 200, address)).token;
}

// Pre-existing invoice accounts are fixture data. There is no application
// flag, signup or provisioning exception for this test.
async function existingAccount(input, ownerId) {
  const { id } = await one(`INSERT INTO enterprise_accounts
      (name,slug,invoice_ref,provisioned_by,request_id,fingerprint)
      VALUES ($1,$2,$3,$4,$5,'synthetic') RETURNING id`,
    [input.name, input.slug, input.invoiceRef ?? input.slug, operator.id, input.requestId]);
  const space = await one("INSERT INTO spaces(name,kind,owner_id) VALUES ($1,'team',$2) RETURNING id", [input.name, ownerId]);
  await q("INSERT INTO memberships(user_id,space_id,role) VALUES ($1,$2,'owner')", [ownerId, space.id]);
  await q('INSERT INTO cloud_subscriptions(space_id,enterprise_id,enterprise_request_id) VALUES ($1,$2,$3)',
    [space.id, id, input.requestId]);
  return id;
}

try {
  await q('INSERT INTO users(id,email,name,password_hash) VALUES ($1,$2,$3,$4)',
    [operator.id, operator.email, operator.name, randomUUID()]);
  const op = signToken(operator);
  const root = '/enterprise/accounts';
  const slug = 'north-' + randomUUID().slice(0, 8);
  const address = slug + '.example.test';
  const create = { requestId: randomUUID(), slug, name: 'North Studio', ownerEmail: randomUUID() + '@example.invalid' };
  await api(null, root, undefined, 401);
  await api(null, root + '?token=' + op, undefined, 403);
  await mcpActor.run({ userId: operator.id, spaceId: randomUUID() }, () => api(op, root, undefined, 403));
  await Promise.all([api(op, root, create, 403), api(op, root, create, 403)]);
  assert.equal(await one('SELECT id FROM users WHERE email=$1', [create.ownerEmail]), null);
  assert.equal(await one('SELECT id FROM enterprise_accounts WHERE slug=$1', [slug]), null);
  const { id: ownerId } = await one("INSERT INTO users(email,name,password_hash) VALUES ($1,'Owner',$2) RETURNING id",
    [create.ownerEmail, randomUUID()]);
  const accountId = await existingAccount(create, ownerId);
  const account = (await api(op, root)).accounts.find(a => a.id === accountId);
  assert.equal(account.url, 'https://' + address);
  assert.equal(mail.length, 0);
  await api(op, root, create, 403);
  assert.equal((await api(op, '/spaces')).spaces.length, 0);
  await api(op, root + '/' + account.id + '/setup', {});
  const owner = await activate(create.ownerEmail, address);
  await api(owner, root, undefined, 403);
  await api(op, root, undefined, 403, address);
  await api(owner, '/spaces', undefined, 404, 'unclaimed.example.test');
  await api(null, '/auth/register', { email: create.ownerEmail }, 403, address);
  const primary = '/spaces/' + account.spaceId;
  const { spaces: [first] } = await api(owner, '/spaces', undefined, 200, address);
  assert.equal(first.cloud.companyUrl, account.url);
  assert.equal(first.cloud.plan, 'enterprise');
  assert.equal(first.cloud.active, true);
  assert.equal(first.cloud.checkoutEnabled, false);
  assert.equal(first.cloud.canManage, false);
  assert.ok(!JSON.stringify(first).includes('invoiceRef'));
  const add = { name: 'Workshops', requestId: randomUUID(), enterpriseSpaceId: first.id };
  const { space } = await api(owner, '/spaces', add, 200, address);
  assert.equal(space.cloud.active, true);
  assert.equal((await api(owner, '/spaces', add)).space.id, space.id);
  await api(owner, '/spaces', { ...add, name: 'Changed' }, 409);
  const email = randomUUID() + '@example.invalid';
  await api(owner, primary + '/invite', { email, role: 'viewer' }, 403, address);
  await api(owner, primary + '/invite-bulk', { csv: email }, 403, address);
  assert.equal(await one('SELECT id FROM users WHERE email=$1', [email]), null);
  assert.equal(mail.length, 1);
  await q("INSERT INTO users(email,name,password_hash) VALUES ($1,'Viewer',$2)", [email, randomUUID()]);
  await api(owner, primary + '/invite', { email, role: 'viewer' }, 200, address);
  await api(null, '/auth/forgot', { email });
  const viewer = await activate(email, host);
  await q(`INSERT INTO settings(space_id,data) VALUES($1,'{"surfaces":{"paths":true}}')
    ON CONFLICT (space_id) DO UPDATE SET data=excluded.data`, [first.id]);
  const instruction = 'Check the radio at the gate.';
  const { id: pageId } = await one(`INSERT INTO pages(space_id,title,markdown,content)
    VALUES($1,'Opening SOP',$2,$3) RETURNING id`, [first.id, instruction, JSON.stringify(mdToDoc(instruction))]);
  const { id: pathId } = await one(`INSERT INTO learning_paths(space_id,title,items) VALUES ($1,'Opening SOP',$2)
    RETURNING id`, [first.id, JSON.stringify([{ pageId }])]);
  const procedure = '/paths/' + pathId + '/procedure';
  const update = async plan => {
    const { digest } = await api(owner, procedure + '/preview', plan);
    return api(owner, procedure + '/activate', { requestId: randomUUID(), plan, digest });
  };
  const initial = { markdown: instruction, assignees: [], excludeIds: [] };
  const { id: releaseId } = await update(initial);
  const tools = '/v1' + primary + '/tools/';
  const listed = await api(viewer, tools + 'list_sops', { arguments: { query: 'Opening' } });
  assert.equal(listed.result.lessons[0].releaseId, releaseId);
  const change = { requestId: randomUUID(), pageId, releaseId, reason: 'Opening shift handover',
    markdown: 'Check the radio and sign the log at the gate.' };
  const suggest = (args, status = 200, user = owner) => api(user, tools + 'prepare_sop_update', { arguments: args }, status);
  await suggest(change, 403, viewer);
  await suggest({ ...change, releaseId: randomUUID() }, 409);
  const { result: proposed } = await suggest(change);
  assert.equal((await suggest(change)).result.suggestionId, proposed.suggestionId);
  await suggest({ ...change, markdown: 'Other wording' }, 409);
  const review = await api(owner, procedure);
  assert.equal(review.suggestions.length, 1);
  assert.equal(review.source.markdown, instruction);
  const next = { ...initial, markdown: change.markdown, suggestionId: proposed.suggestionId };
  await api(viewer, procedure + '/preview', next, 403);
  await api(owner, procedure + '/dismiss', { suggestionId: proposed.suggestionId });
  await api(owner, procedure + '/preview', next, 409);
  const secondSuggestion = (await suggest({ ...change, requestId: randomUUID() })).result;
  const revised = await update({ ...next, suggestionId: secondSuggestion.suggestionId });
  assert.notEqual(revised.id, releaseId);
  await suggest({ ...change, requestId: randomUUID() }, 409);
  assert.equal((await api(owner, procedure)).active.markdown, change.markdown);
  console.log('PASS approved SOP lookup, protected suggestions, dismissal, explicit revision and stale release rejection');
  await api(viewer, '/spaces', { ...add, requestId: randomUUID() }, 403, address);
  assert.equal((await api(viewer, '/spaces')).spaces.length, 1);
  const other = { ...create, name: 'Second', invoiceRef: 'PO #151 ' + slug, requestId: randomUUID(), slug: slug + '-other' };
  const secondId = await existingAccount(other, ownerId);
  const second = (await api(op, root)).accounts.find(a => a.id === secondId);
  const secondHost = new URL(second.url).host;
  await api(owner, primary + '/members', undefined, 404, secondHost);
  await api(owner, '/spaces', { ...add, requestId: randomUUID() }, 403, secondHost);
  await Promise.all([address, secondHost, host].map(async (origin, i) => {
    const { spaces } = await api(owner, '/spaces', undefined, 200, origin);
    assert.equal(spaces.length, [2, 1, 3][i]);
  }));
  assert.equal(mail.length, 2);
  const conversion = { ...create, spaceId: first.id, slug: slug + '-transfer', requestId: randomUUID() };
  await api(op, root, conversion, 403);
  assert.equal((await one('SELECT count(*) AS n FROM enterprise_accounts WHERE slug=$1', [conversion.slug])).n, '0');
  await api(owner, '/spaces', { name: 'Uncovered' }, 403);
  console.log('PASS closed provisioning, existing account recovery, separate company hosts, invitation and roles');
  const month = new Date().toISOString().slice(0, 7);
  const usage = root + '/' + account.id + '/usage?month=';
  await api(owner, usage + month, undefined, 403);
  await api(op, usage + '2026-13', undefined, 400);
  const w = [space.id];
  const book = await one("INSERT INTO notebooks(space_id,title) VALUES($1,'Private notebook') RETURNING id", w);
  const payload = 'Private memo';
  await q(`INSERT INTO sources(notebook_id,kind,name,text_content,meta)
    VALUES($1,'transcript','Private title',$2,'{"memo":{"origin":"plaud"}}')`, [book.id, payload]);
  await q(`INSERT INTO files(space_id,name,path,size_bytes,pending_until)
    VALUES($1,'Private file','synthetic',100,now()),($1,'Retained','synthetic',10,null)`, w);
  await q("INSERT INTO pages(space_id,title) VALUES($1,'Private title')", w);
  await q('UPDATE pages SET deleted_at=now() WHERE space_id=$1', w);
  await q(`INSERT INTO mcp_calls(user_id,space_id,client_id,tool,ok)
    SELECT owner_id,id,'synthetic','list_pages',true FROM spaces WHERE id=$1`, w);
  const event = await one(`INSERT INTO usage_events(space_id,enterprise_id,kind,model,prompt_tokens,completion_tokens,cost_usd,estimated)
    VALUES($1,$2,'chat','synthetic',50,40,0.45,true) RETURNING id`, [space.id, account.id]);
  const total = (rows, metric) => rows.find(r => r.metric === metric && !r.spaceId);
  const before = await api(op, usage + month);
  assert.equal(total(before.resources, 'workspaces').closing, 2);
  assert.equal(total(before.resources, 'seats').closing, 3);
  assert.equal(total(before.resources, 'storage_bytes').closing, 10 + Buffer.byteLength(payload));
  assert.equal(total(before.resources, 'pages').closing, 1);
  assert.equal(total(before.resources, 'pages').peak, 2);
  assert.equal(total(before.activity, 'mcp_calls').count, 1);
  assert.equal(total(before.activity, 'sop_releases').count, 2);
  assert.equal(total(before.activity, 'editions').count, 2);
  assert.ok(total(before.activity, 'api_requests').count >= 4);
  assert.equal(before.models[0].pending, 1);
  assert.equal(Number(before.models[0].costUsd), 0);
  assert.ok(!JSON.stringify(before).includes('Private'));
  await q("UPDATE workspace_members SET suspended_at=now() WHERE space_id=$1 AND role='viewer'", [first.id]);
  await q('DELETE FROM notebooks WHERE id=$1', [book.id]);
  await q('UPDATE usage_events SET estimated=false,cost_usd=0.012345 WHERE id=$1', [event.id]);
  await q('UPDATE usage_events SET estimated=false WHERE id=$1', [event.id]);
  const after = await api(op, usage + month);
  assert.equal(total(after.resources, 'seats').closing, 2);
  assert.equal(total(after.resources, 'storage_bytes').closing, 10);
  assert.equal(total(after.resources, 'sources').closing, 0);
  assert.equal(total(after.activity, 'plaud_imports').count, 1);
  assert.equal(after.models[0].requests, 1);
  assert.equal(after.models[0].costUsd, '0.012345');
  await q('DELETE FROM spaces WHERE id=$1', w);
  const closed = await api(op, usage + month);
  assert.equal(total(closed.resources, 'workspaces').closing, 1);
  assert.equal(total(closed.resources, 'storage_bytes').closing, 0);
  assert.equal(total(closed.resources, 'seats').closing, 1);
  assert.deepEqual(closed.models, after.models);
  assert.equal(total(closed.activity, 'plaud_imports').count, 1);
  await q(`INSERT INTO enterprise_usage(account_id,space_id,metric,units,occurred_at) VALUES
    ($1,$2,'seats',2,'2020-01-31 23:59:59+00'),($1,$2,'seats',-1,'2020-02-02 00:00:00+00'),
    ($1,$2,'seats',-1,'2020-03-01 00:00:00+00')`, [account.id, space.id]);
  const feb = await api(op, usage + '2020-02');
  assert.deepEqual(total(feb.resources, 'seats'), { metric: 'seats', spaceId: null, opening: 2, added: 0,
    removed: 1, closing: 1, peak: 2, hours: 30 * 24 });
  console.log('PASS scoped invoice counts, committed storage, suspension, deletion, pending and settled requests');

  const { id: notebookId } = await one("INSERT INTO notebooks(space_id,title) VALUES($1,'Voice inbox') RETURNING id", [first.id]);
  const transcript = ['Make a notebook for Operations.', 'Create a page called Contacts: Use the call sheet.',
    'Draft a training course for Check-in: Verify the badge.', 'Write an SOP on Returns: Scan the label.',
    'Update the Opening SOP to add: Close the gate.', 'Call the desk.'].join('\n');
  const draft = (await api(owner, tools + 'preview_voice_memo', { arguments: { transcript } })).result;
  assert.equal(draft.tasks.length, 6);
  const actions = draft.tasks.flatMap((t, taskIndex) => t.action?.available ? [{ taskIndex, kind: t.action.kind }] : []);
  assert.equal(actions.length, 5);
  const delivery = { requestId: randomUUID(), externalId: 'memo-1', origin: 'plaud', title: 'Opening shift',
    notebookId, transcript, tasks: draft.tasks.map(t => t.text), actions };
  const send = (data, status) => api(owner, tools + 'import_voice_memo', { arguments: data }, status);
  await send({ ...delivery, tasks: delivery.tasks.map(t => t.replace('Opening SOP', 'Other SOP')) }, 409);
  assert.equal((await one('SELECT count(*)::int AS n FROM voice_memos WHERE notebook_id=$1', [notebookId])).n, 0);
  const { result } = await send(delivery, 200);
  assert.deepEqual(result.receipts.map(r => r.status), ['created', 'created', 'needs_review', 'needs_review', 'needs_review']);
  const { result: retry } = await send({ ...delivery, requestId: randomUUID() }, 200);
  assert.equal(retry.repeated, true);
  assert.deepEqual(retry.receipts, result.receipts);
  await send({ ...delivery, actions: [] }, 409);
  const checklist = await one('SELECT markdown FROM pages WHERE id=$1', [result.pageId]);
  assert.equal((checklist.markdown.match(/- \[x\]/g) || []).length, 2);
  assert.equal((checklist.markdown.match(/- \[ \]/g) || []).length, 4);
  assert.ok(!checklist.markdown.includes('?draft='));
  assert.ok(checklist.markdown.includes('Review course draft · Check-in') &&
    checklist.markdown.includes('Review SOP draft · Returns') &&
    checklist.markdown.includes('Review SOP suggestion · Opening SOP'));
  assert.ok(!checklist.markdown.includes('?procedure='));
  const privateDraft = await one('SELECT content FROM training_drafts WHERE request_id=$1', [result.receipts[2].id]);
  assert.equal(privateDraft.content.lessons[0].markdown, 'Verify the badge.');
  const current = await api(owner, procedure);
  assert.equal(current.active.markdown, change.markdown);
  const addition = current.suggestions.find(s => s.id === result.receipts[4].id);
  assert.equal(addition.markdown, change.markdown + '\n\nClose the gate.');
  assert.equal(addition.sourceId, result.sourceId);
  console.log('PASS PLAUD actions roll back together, retry once, protect drafts and leave approval to the owner');

  await q("UPDATE workspace_members SET suspended_at=null WHERE space_id=$1 AND role='viewer'", [first.id]);
  const followups = async token => (await api(token, primary + '/mytasks')).tasks.filter(t => t.pageId === result.pageId);
  const mine = await followups(owner);
  assert.equal(mine.length, 4);
  assert.deepEqual(mine.filter(t => t.review).map(t => t.review), [
    { draftId: result.receipts[2].id }, { draftId: result.receipts[3].id },
    { suggestionId: result.receipts[4].id, pathId },
  ]);
  assert.ok(!(await followups(viewer)).some(t => t.review));
  await q("UPDATE workspace_members SET role='editor' WHERE space_id=$1 AND role='viewer'", [first.id]);
  assert.ok(!(await followups(viewer)).some(t => t.review));
  await q("UPDATE workspace_members SET role='viewer' WHERE space_id=$1 AND role='editor'", [first.id]);
  const work = await api(owner, tools + 'list_my_tasks', { arguments: {} });
  assert.ok(!JSON.stringify(work.result).includes(result.receipts[2].id));
  await q("UPDATE pages SET markdown=replace(markdown,'Check-in','Other request') WHERE id=$1", [result.pageId]);
  assert.equal((await followups(owner)).filter(t => t.review).length, 2);
  console.log('PASS private review links, agent and colleague isolation, edited checklist');
  const label = (args, code = 200, actor = owner) => api(actor, tools + 'set_knowledge_tags', { arguments: args }, code);
  const look = async args => (await api(viewer, tools + 'find_tagged_knowledge', { arguments: args })).result;
  const record = { kind: 'page', id: pageId, expected: [], tags: [' #Opening ', 'Opening', 'North desk'] };
  await label(record, 403, viewer);
  const previous = await one('SELECT history_id FROM pages WHERE id=$1', [pageId]);
  assert.deepEqual((await label(record)).result.tags, ['north desk', 'opening']);
  assert.equal((await label(record)).result.changed, false);
  await label({ ...record, tags: ['Conflict'] }, 409);
  await label({ ...record, id: randomUUID() }, 404);
  await label({ ...record, kind: 'source', id: result.sourceId, tags: ['opening'] });
  assert.deepEqual(await one('SELECT history_id FROM pages WHERE id=$1', [pageId]), previous);
  assert.equal((await api(owner, procedure)).suggestions.find(s => s.id === addition.id).stale, false);
  assert.equal((await look({})).tags.find(t => t.tag === 'opening').count, 2);
  assert.equal((await look({ tag: 'north desk' })).items[0].id, pageId);
  await q("UPDATE pages SET markdown='Unapproved change', title='Do not cite' WHERE id=$1", [pageId]);
  const tagged = (await look({ tag: '#OPENING' })).items;
  assert.equal(tagged.length, 2);
  assert.equal(tagged[0].releaseId, revised.id);
  assert.equal(tagged[0].excerpt, change.markdown);
  assert.equal(tagged[0].workingCopy, true);
  assert.equal(tagged[1].id, result.sourceId);
  assert.equal(tagged[1].status, 'reference');
  const found = await api(viewer, primary + '/search?q=%23opening');
  const plain = await api(viewer, primary + '/search?q=Opening');
  assert.deepEqual(plain.pages[0], found.pages[0]);
  assert.equal(plain.sources.filter(s => s.id === result.sourceId).length, 1);
  assert.equal(plain.pages.filter(p => p.id === pageId).length, 1);
  assert.equal(found.pages[0].title, 'Opening SOP');
  assert.equal(found.pages[0].approved.pathId, pathId);
  assert.equal(found.sources[0].id, result.sourceId);
  assert.equal((await api(viewer, primary + '/search?q=%23op')).tags[0].count, 2);
  assert.ok(!JSON.stringify(found).includes('Do not cite'));
  console.log('PASS tag retries, editor conflicts, unchanged content history, reference links and approved text only');
  const setup = { requestId: randomUUID(), notebooks: [{ title: 'Handover' }], apply: true };
  const runSetup = args => api(owner, tools + 'setup_workspace', { arguments: args });
  await runSetup({ ...setup, apply: false });
  await runSetup(setup);
  assert.equal((await runSetup(setup)).result.repeated, true);
  // Synthetic records exercise each metering trigger without impersonating a
  // learner or relying on a live assessment window.
  const { user_id: learner } = await one("SELECT user_id FROM workspace_members WHERE space_id=$1 AND role='viewer'", [first.id]);
  const assignment = [releaseId, learner];
  for (let attempt = 0; attempt < 2; attempt++) {
    await q(`INSERT INTO procedure_enrollments(release_id,user_id,assigned_at)
      VALUES ($1,$2,now()) ON CONFLICT DO NOTHING`, assignment);
    await q(`INSERT INTO procedure_lesson_receipts(release_id,user_id,lesson_index,completed_at)
      VALUES ($1,$2,0,now()) ON CONFLICT DO NOTHING`, assignment);
    await q(`INSERT INTO procedure_responses(release_id,user_id,stage,answers,correct,submitted_at)
      VALUES ($1,$2,'ack','{}',0,now()), ($1,$2,'immediate','{0}',1,now()) ON CONFLICT DO NOTHING`, assignment);
  }
  const { id: proposal } = await one(`INSERT INTO procedure_proposals(space_id,path_id,author,request_id,fingerprint)
    SELECT space_id,$2,user_id,$3,'fixture' FROM workspace_members WHERE space_id=$1 AND role='owner' RETURNING id`,
    [first.id, pathId, randomUUID()]);
  await q('UPDATE procedure_proposals SET decided_at=now() WHERE id=$1', [proposal]);
  await q('UPDATE procedure_proposals SET decided_at=decided_at WHERE id=$1', [proposal]);
  const final = await api(op, usage + month);
  for (const [metric, n] of Object.entries({
    workspace_setups: 1, plaud_imports: 2, memo_tasks: 6, memo_creations: 2, memo_reviews: 3,
    training_drafts: 2, sop_suggestions: 3, tag_edits: 2,
    sop_enrollments: 1, sop_lesson_receipts: 1, sop_acknowledgements: 1,
    sop_responses: 1, sop_proposals: 1, sop_decisions: 1,
  })) assert.equal(total(final.activity, metric)?.count, n, metric);
  // The earlier, deleted workspace had a separate import. An exact retry in
  // the remaining workspace must never add a third one.
  for (const id of [space.id, first.id])
    assert.equal(final.activity.find(a => a.spaceId === id && a.metric === 'plaud_imports')?.count, 1);
  assert.doesNotMatch(JSON.stringify(final), /Check-in|Sign the log|Voice inbox|Opening shift|Close the gate|north desk/);
  console.log('PASS enterprise setup, memo effects, tag edits and SOP suggestions counted once without content');
} finally {
  await app.close();
  await pool.end();
}
