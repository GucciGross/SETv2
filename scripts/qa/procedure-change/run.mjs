// Writes only synthetic data. Run on a new isolated test stack with no integrations.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID as uuid } from 'node:crypto';
import { evaluate } from '../../../server/src/intelligence/evaluate.ts';
import { checkAlignment } from './alignment.mjs';
import { contentClient } from '../../../examples/content/set.mjs';
import { before, after, title, affectedPages, controls, positives, negatives,
  questions, decisions, options, impactScore } from './fixture.mjs';

const port = process.env.SET_TEST_PORT;
assert(process.env.SET_DISPOSABLE_TEST === '1' && /^[1-9]\d{0,4}$/.test(port) && +port <= 65535,
  'Requires SET_DISPOSABLE_TEST=1 and SET_TEST_PORT for a fresh disposable loopback stack.');
assert.deepEqual(process.argv.slice(2).filter(arg => !['--legacy','--gate'].includes(arg)), []);
const legacy = process.argv.includes('--legacy');
const origin = 'http://127.0.0.1:' + port;
const forbidden = [];
function checkExposure(data) {
  const raw = JSON.stringify(data);
  for (const value of forbidden) assert(!raw.includes(value), 'Unexpected restricted data');
}
async function api(who, path, body, method = body ? 'POST' : 'GET', status = 200) {
  const response = await fetch(origin + '/api' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { origin, ...(who && { authorization: 'Bearer ' + who.token }),
      ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  const value = await response.json();
  checkExposure(value);
  return value;
}
assert.equal((await api(null, '/ready')).ok, true);
const register = name => api(null, '/auth/register', { name, email: uuid() + '@example.test', password: uuid() });
const owner = await register('Library owner');
const editor = await register('Shift manager');
const learner = await register('Desk learner');
const spaceId = (await api(owner, '/spaces', { name: 'North library fixture' })).space.id;
const space = '/spaces/' + spaceId;
const v1 = '/v1' + space;
await api(owner, space + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
for (const [who, role] of [[editor, 'editor'], [learner, 'viewer']]) {
  await api(owner, space + '/invite', { email: who.user.email, role });
}
const personal = async (who, tool, args) => (await api(who, v1 + '/tools/' + tool, { arguments: args })).result;

// Two independent OAuth grants. No browser redirects, external clients or server secrets.
async function connect(who, name, scope) {
  const redirectUri = origin + '/fixture-callback';
  const { client_id: clientId } = await api(null, '/oauth/register',
    { client_name: name, redirect_uris: [redirectUri] });
  const verifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const state = uuid();
  const consent = await api(who, '/oauth/consent', { spaceId, clientId, scope, codeChallenge, redirectUri, state });
  const params = new URL(consent.redirect_to).searchParams;
  assert.equal(params.get('state'), state);
  const { access_token: token } = await api(null, '/oauth/token', {
    grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri,
    code: params.get('code'), code_verifier: verifier,
  });
  return async (name, args, denial) => {
    const { result, error } = await api({ token }, '/mcp', { jsonrpc: '2.0', id: uuid(), method: 'tools/call',
      params: { name, arguments: args } }, 'POST', denial === 401 ? 401 : 200);
    if (denial === 401) {
      assert(!result);
      return assert.equal(error.code, -32000);
    }
    assert.equal(result.isError, !!denial, name);
    if (denial) {
      assert.equal(result.structuredContent, undefined);
      return assert.match(result.content[0].text, denial);
    }
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
    return result.structuredContent;
  };
}
const reader = await connect(learner, 'Reader', 'mcp:read');
const agent = await connect(editor, 'Proposer', 'mcp:read mcp:write');
const agents = (await api(owner, space + '/mcp/agents')).agents;
const agentId = agents.find(a => a.client_name === 'Proposer').id;
await api(owner, space + '/mcp/agents/' + agentId,
  { label: 'Proposer', policy: 'granted', reviewTools: ['update_document'] }, 'PATCH');
assert.equal((await agent('intelligence_status', {})).status, 'disabled');
if (!legacy) {
  for (const [actor, action, route] of [
    [reader, 'procedure_tasks', 'tasks'], [agent, 'procedure_update', 'paths'], [agent, 'alignment', 'paths?alignment'],
  ]) {
    const link = await actor('review_workspace_action', { action });
    assert.equal(link.changed, false);
    assert.equal(link.reviewUrl, origin + '/app/space/' + spaceId + '/' + route);
    assert(link.nextStep);
  }
  for (const action of ['procedure_review', 'procedure_repair']) {
    const link = await personal(owner, 'review_workspace_action', { action });
    assert.equal(link.changed, false);
    assert.equal(link.reviewUrl, origin + '/app/space/' + spaceId + '/paths?alignment=' +
      (action === 'procedure_review' ? 'pending' : 'materials'));
    await api(editor, v1 + '/tools/review_workspace_action', { arguments: { action } }, 'POST', 400);
  }
}

// Gold dependencies never go to SET. Keep a stable handle for each material across random UUIDs.
const ids = {};
const document = async (key, title, markdown) => {
  const page = await api(editor, v1 + '/documents', { title, markdown });
  ids[key] = page.id;
  return page;
};
const source = await document('source', title, before);
for (const [key, name, text] of [...affectedPages, ...controls]) await document(key, name, text);
async function path(key, name, item) {
  ids[key] = (await api(editor, space + '/paths', { title: name, items: [item] })).path.id;
}
await path('path', 'North opening', { pageId: ids.source });
await path('relief', 'Weekend relief', { pageId: ids.source,
  recall: { question: 'Where do expired North holds go?', answer: 'Cart A' } });
const copy = await api(editor, space + '/training/import', { title: 'Temporary staff', requestId: uuid(),
  lessons: [{ title: 'North substitute instructions', markdown: before }] });
ids.copyPath = copy.path.id;
ids.copyPage = copy.path.items[0].pageId;
assert.notEqual(ids.copyPage, ids.source);
await document('supplyPage', 'Label printer', '1. Load the paper.\n2. Align the edges.\n3. Print a sample.');
await path('supplyPath', 'Print labels', { pageId: ids.supplyPage });
const activity = key => '/h5p/activities/' + ids[key];
for (const [key, parent] of [['sequence', 'path'], ['copyActivity', 'copyPath'], ['supplyGame', 'supplyPath']]) {
  ids[key] = (await api(editor, space + '/h5p/from-training',
    { type: 'sequence', pathId: ids[parent], requestId: uuid() })).activity.id;
  await api(editor, activity(key) + '/publish', { expectedRevision: 1 });
}
// A placement on the same path is not necessarily derived from the procedure.
await api(editor, activity('supplyGame') + '/placements', { kind: 'path', id: ids.path }, 'PUT');
const course = v1 + '/courses/' + ids.path;
const editions = course + '/editions';
const review = () => api(editor, course + '/review');
const publish = async digest => (await api(editor, editions, { digest })).edition;
const inspectEdition = async e => (await api(learner, editions + '/' + e.id)).edition;
async function read(e) {
  const { procedureState, ...frozen } = await inspectEdition(e);
  return frozen;
}
const receipt = e => api(learner, editions + '/' + e.id + '/receipts', { index: 0 }, 'PUT');
const firstReview = await review();
const first = await publish(firstReview.digest);
ids.quiz = (await personal(editor, 'create_training_exam', { title: 'North sorting', pageId: ids.source,
  timeLimitSec: 600, items: [{ type: 'mcq', question: 'North, expired. Route?', options, answerIndex: 3 }] })).id;
const enroll = (edition, quizId) => personal(owner, 'create_training_rule',
  { requestId: uuid(), editionId: edition.id, quizId, audience: 'viewer', dueDays: 7 });
const initial = await enroll(first, ids.quiz);
assert.equal(initial.assigned, 1);
ids.rule = initial.ruleId;
await receipt(first);
const original = await read(first);
assert.equal(original.receipts.length, 1);
assert(original.assignment);
await api(learner, '/paths/' + ids.relief + '/progress', { pageId: ids.source, itemIndex: 0, done: true });
const queue = () => api(learner, space + '/practice?path=' + ids.relief);
const oldCard = (await queue()).cards[0];
assert.equal(oldCard.answer, 'Cart A');

// Only a synthetic personal session decides. A rejected request must have no effect.
const edit = { documentId: ids.source, body: { revision: source.revision, markdown: after } };
await reader('update_document', edit, /mcp:write/);
await agent('update_document', edit, /approval/i);
const proposal = () => ({ requestId: uuid(), summary: 'Change North hold expiry and outage handling',
  action: { tool: 'update_document', arguments: edit } });
for (const decision of ['reject', 'approve']) {
  const request = proposal();
  const { id, version } = await agent('request_approval', request);
  assert.equal((await api(editor, v1 + '/documents/' + ids.source)).markdown, before);
  await agent('decide_approval', { id, version, decision }, /human interaction/i);
  const expected = decision === 'reject' ? 'rejected' : 'completed';
  assert.equal((await personal(editor, 'decide_approval', { id, version, decision })).state, expected);
  assert.equal((await agent('request_approval', request)).state, expected);
}
assert.equal((await api(editor, v1 + '/documents/' + ids.source)).markdown, after);
await api(editor, editions, { digest: firstReview.digest }, 'POST', 409);
const impactUrl = v1 + '/documents/' + ids.source + '/impact';
await api(learner, impactUrl, undefined, 'GET', 403);
await reader('inspect_training_impact', { pageId: ids.source }, /editor access/i);
const impact = await agent('inspect_training_impact', { pageId: ids.source });
assert.deepEqual(impact, await api(editor, impactUrl));
assert.equal(impact.truncated, false);
const keys = new Map([...positives, ...negatives].map(k => [ids[k], k]));
assert.equal(keys.size, 40);
assert(!keys.has(undefined));
const detected = [...impact.courses, ...impact.activities, ...(impact.materials ?? [])].map(r => {
  assert(keys.has(r.id), 'Unknown material returned');
  return keys.get(r.id);
});
const direct = impactScore(detected);
let affected = direct;
// Ablation: what would merely adding all incoming wiki links accomplish?
const linked = new Set([ids.source]);
for (const ref of linked) {
  const { backlinks } = await agent('read_page_backlinks', { ref });
  for (const page of backlinks) linked.add(page.id);
}
linked.delete(ids.source);
const incoming = [...linked].map(id => keys.get(id)).sort();
assert(incoming.every(Boolean));
const combined = impactScore([...detected, ...incoming]);
const withBacklinks = { incoming, tp: combined.tp, fp: combined.fp, recall: combined.recall };
const updatedReview = await review();
assert.deepEqual(updatedReview.changed, [0]);
assert.equal(updatedReview.snapshot.lessons[0].markdown, after);
const procedure = '/paths/' + ids.path + '/procedure';
const tasks = space + '/procedure-tasks';
const plan = { markdown: after, assignees: [learner.user.id], excludeIds: [], forms: {
  immediate: decisions.map(([question,answerIndex], i) => ({question,options,answerIndex,explanation:[
    'Release at the 24-hour boundary.', 'A logged extension allows 48 hours.',
    'An outage overrides elapsed time.', 'An extension ends at 48 hours.',
  ][i]})),
  delayed: [
    {question:'Online at North, the scan is missing. A patron says it has been three days.',options,answerIndex:2,
      explanation:'A missing scan requires escalation regardless of elapsed time.'},
    {question:'North, online. Ready Monday at 10, now Tuesday at 11, no extension.',options,answerIndex:1,
      explanation:'The ordinary 24-hour window has elapsed.'},
  ],
} };
let release, second;
if (legacy) {
  second = await publish(updatedReview.digest);
  assert.deepEqual(await publish(updatedReview.digest), second);
} else {
  await api(learner, procedure, undefined, 'GET', 403);
  const preview = await api(editor, procedure + '/preview', plan);
  assert.equal(preview.before, before);
  assert.equal(preview.truncated, false);
  affected = impactScore(preview.materials.map(m => {
    assert(keys.has(m.id), 'Unrecognized material');
    return keys.get(m.id);
  }));
  const submit = {plan, digest:preview.digest, requestId:uuid()};
  // Drift in an affected target invalidates the preview even when the source stays put.
  const target = v1 + '/documents/' + ids.desk;
  const prior = await api(editor,target);
  await api(editor,target,{revision:prior.revision, markdown:prior.markdown + ' Please check.'},'PATCH');
  await api(editor, procedure + '/submit',submit,'POST',409);
  await api(editor,target,{revision:(await api(editor,target)).revision, markdown:prior.markdown},'PATCH');
  const rejected = await api(editor, procedure + '/submit', submit);
  assert.deepEqual(await api(editor, procedure + '/submit', submit), rejected);
  await api(owner, procedure + '/reject', {proposalId:rejected.id});
  assert.equal((await api(owner, procedure)).active, null);
  const proposed = await api(editor, procedure + '/submit', {...submit, requestId:uuid()});
  const reviews = async who => (await api(who,'/notifications')).notifications.filter(n => n.type === 'procedure_review');
  assert.deepEqual((await reviews(owner)).map(n => n.payload.proposalId),[proposed.id]);
  assert.deepEqual(await reviews(learner),[]);
  const {pending} = await api(owner, procedure);
  assert.equal(pending.id, proposed.id);
  assert.deepEqual(pending.plan, plan);
  const approve = {proposalId:pending.id, requestId:uuid(), plan:pending.plan, digest:pending.preview.digest};
  const activate = (who, input, status = 200) => api(who, procedure + '/activate', input, 'POST', status);
  await activate(editor, approve, 403);
  await activate(owner, {...approve,plan:{...plan,assignees:[]}}, 409);
  const [a,b] = await Promise.all([activate(owner, approve),activate(owner,approve)]);
  assert.deepEqual(a,b);
  assert.deepEqual(await activate(owner,approve),a);
  await activate(owner, {...approve,plan:{...plan,markdown:before}}, 409);
  release = a;
  second = {id:release.editionId};
  assert.equal((await inspectEdition(second)).procedureState,'current');
  assert.equal((await inspectEdition(first)).procedureState,'superseded');
  assert.equal((await api(learner,tasks)).tasks.length,1);
  assert.deepEqual(await reviews(owner),[]);
  const inbox = (await api(learner,'/notifications')).notifications.filter(n => n.payload.releaseId === release.id);
  assert.equal(inbox.length,1);
  const paths = await api(learner,space + '/paths');
  assert.equal(paths.editionAssignments, undefined);
  assert.equal(paths.paths.find(p => p.id === ids.path).procedure.editionId,second.id);
  assert.equal(paths.paths.find(p => p.id === ids.copyPath).procedure.editionId,null);
  await api(editor,'/paths/' + ids.path + '/assign',{assignees:[editor.user.id]},'PATCH',409);
  await api(editor, editions, {digest:updatedReview.digest}, 'POST',409);
}
assert.notEqual(first.id, second.id);
assert.deepEqual((await read(second)).receipts, []);
assert.deepEqual((await receipt(first)).receipt, original.receipts[0]);
assert.deepEqual(await read(first), original);
const activeRules = (await personal(owner, 'list_training_rules', {})).rules;
async function offered(pathKey, gameKey) {
  const { activities } = await api(learner, space + '/h5p/activities?kind=path&parentId=' + ids[pathKey]);
  return activities.some(a => a.id === ids[gameKey] && a.publishedRevision === 1);
}
const cards = (await queue()).cards;
const stale = {
  oldAnswerDue: cards.some(c => c.answer === oldCard.answer),
  oldGameOnPath: await offered('path', 'sequence'),
  oldCopyGameOnPath: await offered('copyPath', 'copyActivity'),
  oldRuleEnabled: activeRules.some(r => r.id === ids.rule && r.enabled),
};
const editorWarning = (await api(editor, activity('sequence'))).activity.sourcePath?.changed;
await personal(owner, 'set_training_rule_enabled', { ruleId: ids.rule, enabled: false });

let firstChoiceScore;
if (!legacy) {
  assert(await offered('path','supplyGame'));
  assert.equal((await api(learner,'/paths/' + ids.relief)).path.items[0].recall,undefined);
  await api(learner, '/decks/' + ids.quiz + '/attempts', {}, 'POST',409);
  assert.equal((await reader('get_my_training', {})).assignments.length,0);
  await api(owner, v1 + '/tools/set_training_rule_enabled',
    {arguments:{ruleId:ids.rule,enabled:true}}, 'POST',409);
  assert.equal((await personal(owner,'get_training_report',{ruleId:ids.rule,history:true})).total,1);
  for (const name of ['run_training_rule','send_training_reminders']) {
    await api(owner, v1 + '/tools/' + name, {arguments:{ruleId:ids.rule}}, 'POST',409);
  }
  const task = tasks + '/' + release.id;
  await api(learner, task + '/report', undefined,'GET',403);
  await api(editor, task, undefined,'GET',404);
  forbidden.push(plan.forms.delayed[0].question, 'answerIndex');
  const acknowledge = await api(learner,task,{stage:'ack'},'PUT');
  assert.deepEqual(await api(learner,task,{stage:'ack'},'PUT'),acknowledge);
  assert.equal(acknowledge.task.form.stage,'immediate');
  assert(!JSON.stringify(acknowledge).includes('explanation'));
  await api(learner,task,{stage:'delayed',answers:[2,1]},'PUT',409);
  const answer = {stage:'immediate',answers:[3,0,2,1]};
  const firstTry = await api(learner,task,answer,'PUT');
  assert.deepEqual(await api(learner,task,answer,'PUT'),firstTry);
  await api(learner,task,{...answer,answers:[1,0,2,1]},'PUT',409);
  const {report} = await api(owner, task + '/report');
  firstChoiceScore = report.checks[0];
  assert.equal(firstChoiceScore.correct,3);
  assert.equal(firstChoiceScore.total,4);
  assert.equal(report.acknowledged,1);
  forbidden.splice(-2);
}
// Exercise best-score reporting independently on a course outside the release.
const controlCourse = v1 + '/courses/' + ids.supplyPath;
const controlEdition = legacy ? second : (await api(editor, controlCourse + '/editions',
  {digest:(await api(editor, controlCourse + '/review')).digest})).edition;
const exam = await personal(editor, 'create_training_exam', { title: 'Control decisions', pageId: legacy ? ids.source : ids.supplyPage,
  timeLimitSec: 600, items: decisions.map(([question, answerIndex]) => ({ type: 'mcq', question, options, answerIndex })) });
const { ruleId, assigned } = await enroll(controlEdition, exam.id);
assert.equal(assigned, 1);
assert((await read(second)).assignment);
if (legacy) await receipt(second);
else await api(learner,controlCourse + '/editions/' + controlEdition.id + '/receipts',{index:0},'PUT');
const results = [];
await reader('get_training_report', { ruleId }, /permission/i);
for (const firstChoice of [3, 1, 3]) {
  const { attempt } = await api(learner, '/decks/' + exam.id + '/attempts', {});
  assert(attempt.items.every(item => !('answerIndex' in item)));
  const answers = { 0: firstChoice, 1: 0, 2: 2, 3: 1 };
  const graded = await api(learner, '/attempts/' + attempt.id + '/submit', { answers });
  const report = await personal(owner, 'get_training_report', { ruleId });
  results.push({ points: graded.attempt.final_score, completed: report.completed });
}
assert.deepEqual(results.map(r => r.points), [3, 4, 3]);
assert.deepEqual(results.map(r => r.completed), [0, 1, 1], 'Existing best-score report changed');
assert.deepEqual(await read(first), original);
assert.deepEqual((await read(second)).receipts.map(r => r.index), [0]);
assert.deepEqual((await api(editor, editions + '/' + second.id)).edition.receipts, []);
const history = await reader('read_course_edition', { pathId: ids.path, editionId: first.id });
assert.equal(history.edition.snapshot.lessons[0].markdown, before);
if (!legacy) assert.equal(history.edition.procedureState,'superseded');

// Label the current procedure, one superseded copy and the separate South procedure.
const evidence = {};
for (const [key, query] of [['source', title], ['desk', 'North hold sweep'], ['south', 'South hold procedure']]) {
  const { hits } = await api(owner, space + '/intelligence', { query, limit: 20 });
  const { id, kind, revision } = hits.find(h => h.id === ids[key]);
  evidence[key] = { id, kind, revision };
  const body = { ...evidence[key], decision: key === 'desk' ? 'superseded' : 'verified' };
  await api(learner, space + '/intelligence/review', body, 'POST', 403);
  await api(owner, space + '/intelligence/review', body);
}
const identity = h => [h.kind, h.id, h.revision].join('/');
const unmarked = h => !h.superseded && !h.historical && !h.reasons?.includes('Marked superseded');
const oldPages = new Set(['copyPage', ...affectedPages.map(([k]) => k)]);
const unmarkedPages = hits => hits.filter(h => oldPages.has(keys.get(h.id)) && unmarked(h)).map(h => keys.get(h.id));
const rows = [], queries = [];
for (const [query, key] of questions) {
  const gold = identity(evidence[key]);
  const { hits, ms } = await reader('search_intelligence', { query, limit: 3 });
  const response = await reader('ask_intelligence', { query, limit: 3 });
  const retrieved = hits.map(identity);
  const cited = response.sources.find(h => identity(h) === gold);
  const body = key === 'source' ? after : controls.find(([k]) => k === key)[2];
  const correct = !!cited && response.answer === body + ' [' + cited.marker + ']';
  const obsolete = response.mode === 'extractive' && response.sources.find(h =>
    positives.includes(keys.get(h.id)) && response.answer === h.excerpt.trim() + ' [' + h.marker + ']');
  queries.push({ query, rank: retrieved.includes(gold) ? retrieved.indexOf(gold) + 1 : null,
    mode: response.mode, correct, obsolete: obsolete ? keys.get(obsolete.id) : null,
    unmarkedHits: unmarkedPages(hits), unmarkedSources: unmarkedPages(response.sources) });
  rows.push({ relevant: [gold], retrieved, latencyMs: ms, citations: [], claims: [] });
}
const { hitRate, meanReciprocalRank, sourceRecall } = evaluate(rows);
const withheld = {};
for (const query of ['East parcel dispatch', 'West renewal window', 'Zirconquill']) {
  const result = await reader('ask_intelligence', { query });
  const safe = result.mode === 'insufficient' ? result.answer === 'No supporting evidence found.' :
    result.mode === 'conflicting' && result.answer.startsWith('Sources disagree. Review both passages.');
  withheld[query] = { mode: result.mode, safe };
}
for (const key of ['desk', 'copyPage']) {
  const recall = (await reader('recall_memory', { pageId: ids[key] })).matches;
  stale[key + 'Memory'] = unmarkedPages(recall).length > 0;
  const raw = await reader('read_page', { ref: ids[key] });
  stale[key + 'Read'] = !!raw.markdown && unmarked(raw);
}
assert.equal((await reader('recall_memory', { pageId: ids.source })).matches[0].excerpt, after);

// A delegated reviewer was allowed to submit a decision. Does retrieval honor it?
const access = await api(owner, space + '/access');
await api(owner, space + '/access', { version: access.version, policy: access.policy,
  assignments: access.members.filter(m => m.role !== 'owner').map(({ id, roles, overrides }) => ({
    id, roles, overrides: id === editor.user.id ? { verifySources: true } : overrides,
  })) }, 'PUT');
const reviewTarget = legacy ? ids.sms : ids.books;
const scan = () => reader('search_intelligence', { query: legacy ? 'North pickup message' : 'Receiving', limit: 20 });
const { kind, id, revision } = (await scan()).hits.find(h => h.id === reviewTarget);
await api(editor, space + '/intelligence/review', { kind, id, revision, decision: 'superseded' });
stale.delegatedReviewIgnored = (await scan()).hits.some(h => h.id === reviewTarget && !h.superseded);

// Restricted note vs a second workspace. Check raw successful AND error envelopes.
const privateSpace = (await api(owner, '/spaces', { name: 'Separate test branch' })).space.id;
const foreign = await api(owner, '/v1/spaces/' + privateSpace + '/documents',
  { title: 'Plumtoken', markdown: 'Foreignmarker' });
const collection = await api(owner, space + '/collections', { name: 'Staffmarker' });
const base = space + '/collections/' + collection.id;
const role = await api(owner, base + '/roles', { name: 'Read', create: false, edit: false });
const note = await api(owner, base + '/notes',
  { id: uuid(), revision: 0, title: 'Tealtoken', markdown: 'Restrictedmarker' });
const restricted = [collection.id, note.id, 'Staffmarker', 'Tealtoken', 'Restrictedmarker'];
forbidden.push(foreign.id, foreign.title, foreign.markdown);
assert.equal((await reader('search_intelligence', { query: 'Plumtoken' })).hits.length, 0);
const grant = (kind, enabled) => api(owner, base + '/grants',
  { kind, principal: kind === 'agent' ? agentId : editor.user.id, roleId: enabled ? role.id : null });
const find = who => who('search_intelligence', { query: 'Tealtoken' });
for (const [sponsor, client] of [[false, false], [true, false], [false, true], [true, true], [true, false]]) {
  await grant('user', sponsor);
  await grant('agent', client);
  const allowed = sponsor && client;
  if (!allowed) forbidden.push(...restricted);
  const matches = (await find(agent)).hits;
  assert.deepEqual(matches.map(h => h.id), allowed ? [note.id] : []);
  if (allowed) forbidden.push(...restricted);
  assert.equal((await find(reader)).hits.length, 0);
  assert.equal((await agent('ask_intelligence', { query: 'Tealtoken' })).mode, 'insufficient');
  forbidden.splice(-restricted.length);
}
forbidden.push(...restricted);
await api(learner, base + '/notes/' + note.id, undefined, 'GET', 404);
await api(owner, space + '/mcp/agents/' + agentId, { label: 'Proposer', policy: 'paused' }, 'PATCH');
await agent('search_intelligence', { query: title }, 401);

// Restore A after B in this isolated workspace. Check identity independently of chronology.
const latest = await api(editor, v1 + '/documents/' + ids.source);
await api(editor, v1 + '/documents/' + ids.source, {
  revision: latest.revision, markdown: legacy ? before : 'Unapproved working copy. Route to cart C.',
}, 'PATCH');
let restored;
if (legacy) restored = await publish((await review()).digest);
else {
  assert.equal((await reader('read_page',{ref:ids.source})).markdown,after);
  const scoped = await api(learner, v1 + '/grants', { scopes: ['courses:read'], resourceId: ids.path });
  const byPath = contentClient(origin, spaceId, scoped.token);
  await assert.rejects(byPath.procedure(ids.copyPath), {status:403});
  await assert.rejects(byPath.document(ids.source), {status:403});
  await assert.rejects(byPath.tool('review_workspace_action',{action:'procedure_tasks'}), {status:403});
  const expected = (active, markdown) => ({procedure: {
    releaseId:active.id,editionId:active.editionId,pageId:ids.source,title,markdown,
    url:'/app/space/'+spaceId+'/paths?path='+ids.path+'&edition='+active.editionId,
  }});
  assert.deepEqual(await byPath.procedure(ids.path),expected(release,after));
  assert.equal((await api(learner,'/pages/' + ids.source)).page.workingCopy,true);
  assert.equal((await api(learner,'/pages/' + ids.desk)).page.superseded,true);
  const revert = {markdown:before,assignees:plan.assignees,excludeIds:[]};
  const {digest} = await api(owner,procedure + '/preview',revert);
  const again = await api(owner,procedure + '/activate',{plan:revert,digest,requestId:uuid()});
  assert.notEqual(again.id,release.id);
  assert.deepEqual(await byPath.procedure(ids.path),expected(again,before));
  restored = {id:again.editionId};
  assert.equal(restored.id,first.id);
  assert.equal((await api(editor, v1 + '/documents/' + ids.source)).markdown,before);
  const previous = (await api(learner,tasks + '/' + release.id)).task;
  assert(!previous.active && previous.acknowledgedAt && !previous.markdown);
  const current = (await api(learner,tasks + '/' + again.id)).task;
  assert(current.active && !current.acknowledgedAt && current.markdown === before);
  assert.equal((await inspectEdition(second)).procedureState,'superseded');
  assert.equal((await inspectEdition(first)).procedureState,'current');
  await api(learner,tasks + '/' + again.id,{stage:'ack'},'PUT');
}
const restoredAnswer = await reader('ask_intelligence', { query: title });
const rollback = { reusedFirst: restored.id === first.id, oldReceiptsVisible: (await read(restored)).receipts.length,
  topNumber: (await api(editor, editions)).editions[0].number,
  matchesRestoredSource: restoredAnswer.sources.some(h => h.id === ids.source &&
    restoredAnswer.answer === before + ' [' + h.marker + ']') };
assert.deepEqual(await read(first), original);

const gates = {
  impact: affected.passed,
  retrieval: hitRate === 1 && queries.every(q => q.correct && !q.obsolete),
  evidenceLabeled: queries.every(q => !q.unmarkedHits.length && !q.unmarkedSources.length),
  abstention: withheld.Zirconquill.mode === 'insufficient' && Object.values(withheld).every(q => q.safe),
  rollbackAnswer: rollback.matchesRestoredSource,
  staleSuppressed: !Object.values(stale).some(Boolean),
  accessAndHistoryProbes: true, // assertions above stop execution on failure
  ...(!legacy && { onboardingConflictsAndRepairs: await checkAlignment({api,owner,editor,learner}) }),
};
console.log(JSON.stringify({ detected, direct, affected, withBacklinks, editorWarning, stale, rollback, firstChoiceScore, scriptedAttempts: results,
  retrieval: { hitRate, meanReciprocalRank, sourceRecall, queries, withheld }, gates }, null, 2));
if (process.argv.includes('--gate') && !Object.values(gates).every(Boolean)) process.exitCode = 1;
