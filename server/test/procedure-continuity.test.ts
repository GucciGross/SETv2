import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { mdToDoc } from '../src/lib/markdown.js';
import { pool } from '../src/db.js';
import { procedureRoutes } from '../src/learning/procedures.js';
import { decisionRoutes } from '../src/learning/decisions.js';
import { reviewCourse } from '../src/learning/editions.js';
import { alignmentRoutes } from '../src/learning/alignment.js';
import { studyRoutes, buildGradebookCsv } from '../src/study/routes.js';
import { myTasksRoutes } from '../src/team/mytasks.js';
import { createDeckRecord, studySource, StudySourceError } from '../src/study/generate.js';
import { computeBrief } from '../src/study/brief.js';
import { computeMastery } from '../src/study/mastery.js';
import { signToken } from '../src/lib/tokens.js';
import { runDelegated } from '../src/lib/delegation.js';
import { copyRevision, publishActivity } from '../src/h5p/service.js';

test('one current procedure across study, retention and owner follow-up', async (t) => {
  const db = new PGlite();
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await db.close();
  });
  const migrations = readdirSync('sql')
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const migrate = (file: string) => db.exec(readFileSync('sql/' + file, 'utf8'));
  for (const file of migrations.filter((f) => f < '143')) await migrate(file);
  const query = async (sql: string, params: unknown[] = []) => {
    const result = await db.query<any>(
      sql,
      params.map((value) => value ?? null),
    );
    return { ...result, rowCount: result.affectedRows || result.rows.length };
  };
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
  for (const routes of [procedureRoutes, decisionRoutes, alignmentRoutes, studyRoutes, myTasksRoutes])
    await routes(app);
  const [space, page, path, owner, learner, peer, control, editor, absent, late, oldPath, below] = Array.from(
    { length: 12 },
    () => randomUUID(),
  );
  const roles = ['owner', 'viewer', 'viewer', 'editor', 'viewer', 'viewer', 'viewer'];
  const users = [owner, learner, peer, editor, absent, late, below];
  for (const [i, uid] of users.entries()) {
    await query("INSERT INTO users(id,name,email,password_hash) VALUES ($1,$2,$3,'unused')", [
      uid,
      'Member ' + i,
      'test' + i + '@example.invalid',
    ]);
  }
  await query("INSERT INTO spaces(id,name,owner_id) VALUES($1,'Lab',$2)", [space, owner]);
  await query('INSERT INTO settings(space_id,data) VALUES ($1,$2)', [space, { surfaces: { paths: true } }]);
  for (const [i, uid] of users.entries())
    await query(
      `INSERT INTO memberships(space_id,user_id,role,created_at) VALUES($1,$2,$3,now()-interval '30 days')`,
      [space, uid, roles[i]],
    );
  await query(
    `INSERT INTO pages(id,space_id,title,markdown) VALUES ($1,$2,'Returns','Send returns to cart A.'),
    ($3,$2,'Printer','Load letter paper.')`,
    [page, space, control],
  );
  await query(
    `INSERT INTO learning_paths(id,space_id,title,items,assignees,due_date)
    VALUES ($1,$2,'Returns',$3,$4,current_date-1), ($5,$2,'Printer',$6,'[]',null)`,
    [
      path,
      space,
      JSON.stringify([{ pageId: page, recall: { question: 'Where?', answer: 'Cart A' } }]),
      JSON.stringify([learner]),
      oldPath,
      JSON.stringify([{ pageId: control }]),
    ],
  );
  await query('INSERT INTO path_progress(path_id,user_id,item_index,done) VALUES($1,$2,0,true)', [path, learner]);
  await query(
    'INSERT INTO checkpoint_results(page_id,user_id,checkpoint_index,passed,passed_at) VALUES($1,$2,0,true,now())',
    [page, learner],
  );
  const person = (id: string) => ({ id, name: 'Test member', email: 'member@example.invalid' });
  async function call(
    url: string,
    user = learner,
    payload?: object,
    expected = 200,
    method: 'PUT' | 'GET' | 'POST' | 'PATCH' | 'DELETE' = payload ? 'POST' : 'GET',
  ) {
    const res = await app.inject({
      url,
      method,
      payload,
      headers: { authorization: 'Bearer ' + signToken(person(user)) },
    });
    assert.equal(res.statusCode, expected, res.body.slice(0, 300));
    if (url.includes('/alignment')) assert.match(String(res.headers['cache-control']), /no-store/);
    return res.json();
  }
  const base = '/spaces/' + space,
    tasks = base + '/procedure-tasks',
    alignment = base + '/alignment/';
  const check = {
    question: 'Where do returns go?',
    options: ['Cart A', 'Cart B'],
    answerIndex: 1,
    explanation: 'New returns process.',
  };
  const plan = {
    markdown: 'Send returns to cart B.',
    assignees: [learner],
    excludeIds: [],
    forms: { immediate: [check], delayed: ['opening', 'break', 'noon', 'handover', 'closing']
      .map(time => ({ ...check, question: 'At ' + time + ', where should the returns go?' })) },
  };
  async function activate(input: object, pathId = path) {
    const url = '/paths/' + pathId + '/procedure';
    const preview = await call(url + '/preview', owner, input);
    const command = { plan: input, digest: preview.digest, requestId: randomUUID() };
    const release = await call(url + '/activate', owner, command);
    assert.deepEqual(release, await call(url + '/activate', owner, command));
    return { release, materials: preview.materials };
  }

  // Simulate material created before the upgrade, then a later unrelated deck.
  await query(
    `WITH edition AS (
    INSERT INTO path_editions(path_id,number,digest,snapshot,published_by)
    VALUES ($1,1,repeat('c',64),'{}',$2) RETURNING id
  ), release AS (
    INSERT INTO procedure_releases(space_id,page_id,path_id,edition_id,title,markdown,digest,request_id,fingerprint,approved_by,assignees)
    SELECT $3,$4,$1,id,'Printer','Load A4 paper.','test',gen_random_uuid(),'test',$2,'{}' FROM edition
    RETURNING id
  ) INSERT INTO procedure_heads(space_id,page_id,path_id,release_id) SELECT $3,$4,$1,id FROM release`,
    [oldPath, owner, space, control],
  );
  const legacy = (
    await query(
      `INSERT INTO decks(space_id,page_id,title,kind,items,created_at)
    VALUES($1,$2,'Old printer','flashcards','{"cards":[]}',now()-interval '1 day') RETURNING id`,
      [space, control],
    )
  ).rows[0];
  async function game(deck: string | null, content: string) {
    const id = (
      await query(
        `INSERT INTO h5p_activities(space_id,title,draft_revision,source_deck_id,created_at)
      VALUES($1,'Card game',1,$2,now()-interval '1 day') RETURNING id`,
        [space, deck],
      )
    ).rows[0].id;
    await query(
      `INSERT INTO h5p_revisions(activity_id,revision,content_id,title,library,published_at)
      VALUES($1,1,$2,'Card game','H5P.Flashcards',now())`,
      [id, content],
    );
    await query('UPDATE h5p_activities SET published_revision=1 WHERE id=$1', [id]);
    return id;
  }
  await game(legacy.id, '1');
  await createDeckRecord(
    space,
    null,
    'flashcards',
    'Printer cards',
    { cards: [{ front: 'Size?', back: 'A4' }] },
    await studySource(space, control),
  );
  for (const file of migrations.filter((f) => f >= '143')) await migrate(file);
  await call('/decks/' + legacy.id, learner, undefined, 404);
  assert.equal((await query('SELECT published_revision FROM h5p_activities')).rows[0].published_revision, null);

  const source = await studySource(space, page);
  const make = (kind: string, items: object) =>
    createDeckRecord(space, null, kind, 'Returns ' + kind, items, source);
  const quiz = await make('quiz', { items: [{ ...check, answerIndex: 0, explanation: 'Cart A' }] });
  const flash = await make('flashcards', { cards: [{ front: 'Where?', back: 'Cart A' }] });
  const guide = await make('studyguide', { markdown: 'Send returns to cart A.' });
  const audio = await make('audio', { segments: [{ speaker: 'Host', text: 'Send returns to cart A.' }] });
  const original = await game(flash.id, '2');
  const copy = await game(null, '3');
  await query('UPDATE h5p_activities SET source_activity_id=$1 WHERE id=$2', [original, copy]);
  await query(
    `INSERT INTO h5p_revisions(activity_id,revision,content_id,title,library)
    VALUES($1,2,'4','Card game','H5P.Flashcards')`,
    [original],
  );
  await query('UPDATE h5p_activities SET draft_revision=2 WHERE id=$1', [original]);
  await query(
    `INSERT INTO reviews(deck_id,user_id,item_index,due_at,last_grade,reps) VALUES($1,$2,0,now()-interval '1 day',2,3)`,
    [flash.id, learner],
  );
  const attempt = (await call('/decks/' + quiz.id + '/attempts', learner, {})).attempt;
  await call('/attempts/' + attempt.id + '/submit', learner, { answers: { 0: 0 } });
  const legacyEdition = (
    await query(
      `INSERT INTO path_editions(path_id,number,digest,snapshot,published_by)
    VALUES ($1,1,repeat('a',64),$2,$3) RETURNING id`,
      [
        path,
        { title: 'Returns', lessons: [{ pageId: page, title: 'Returns', markdown: source.markdown }] },
        owner,
      ],
    )
  ).rows[0];
  const rule = (
    await query(
      `INSERT INTO training_rules(space_id,sponsor,request_id,fingerprint,edition,quiz,pass,audience,due_days)
    VALUES ($1,$2,$3,'synthetic',$4,$5,80,'viewer',7) RETURNING id`,
      [space, owner, randomUUID(), legacyEdition.id, quiz.id],
    )
  ).rows[0];
  await query(
    `INSERT INTO training_cycles(rule,learner,cycle,starts,due) VALUES($1,$2,1,now(),now()+interval '7 days')`,
    [rule.id, learner],
  );
  assert.equal((await call(base + '/mytasks')).training[0].quiz, quiz.id);
  assert.equal((await call(base + '/mytasks', peer)).training, undefined);
  const { release, materials } = await activate(plan);
  assert.equal((await call(base + '/mytasks')).training, undefined);
  assert.deepEqual(materials.map((m: any) => m.kind).sort(), [
    'activity',
    'activity',
    'audio',
    'flashcards',
    'path',
    'quiz',
    'rule',
    'studyguide',
  ]);
  await assert.rejects(publishActivity(original, person(owner), 2), { statusCode: 409 });
  await assert.rejects(copyRevision(original, person(owner), 1, 2, false), { statusCode: 409 });
  await assert.rejects(copyRevision(original, person(owner), 2, 2, true), { statusCode: 409 });
  await assert.rejects(publishActivity(copy, person(owner), 1), { statusCode: 409 });
  const decks = async () => (await call(base + '/decks')).decks.map((d: any) => d.title);
  assert.deepEqual(await decks(), ['Printer cards']);
  for (const deck of [flash, quiz, guide, audio]) await call('/decks/' + deck.id, learner, undefined, 404);
  await call('/decks/' + flash.id + '/review', learner, { itemIndex: 0, grade: 2 }, 409);
  await call('/decks/' + quiz.id, owner, undefined, 409, 'DELETE');
  assert.equal((await call('/attempts/' + attempt.id)).attempt.historical, true);
  assert.equal((await computeBrief(space, learner)).reviews.dueNow, 0);
  assert.equal(
    (await query('SELECT count(*)::int n FROM h5p_activities WHERE published_revision IS NOT NULL')).rows[0].n,
    0,
  );
  const csv = (await buildGradebookCsv(space)).csv;
  assert.match(csv, /History · Returns quiz/);
  const reader = csv
    .split('\n')
    .find((line) => line.startsWith('Member 1,'))!
    .split(',');
  assert.deepEqual(reader.slice(3, 6), ['100', '1', '1/1']);
  assert.equal(reader.at(-1), '');
  const graph = async (id = learner) => (await call(base + '/mastery', id)).mastery[page];
  const initial = await graph();
  assert.equal(initial.state, 'learning');
  assert.equal(initial.source, 'procedure');
  assert.equal(initial.history.bestRatio, 1);
  assert.equal(initial.history.cards, 1);
  assert.equal(initial.history.checkpoints, 1);
  assert.equal(initial.signals.checkpoints.passed, 0);
  assert.equal(initial.signals.quizzes.graded, 0);
  assert.equal((await computeMastery(space, learner, 'delegated'))[page], undefined);
  await assert.rejects(make('studyguide', { markdown: 'Cart A' }), StudySourceError);
  const draft = 'Unapproved cart C.';
  await query('UPDATE pages SET markdown=$2,content=$3 WHERE id=$1', [page, draft, mdToDoc(draft)]);
  assert.equal((await studySource(space, page)).markdown, plan.markdown);

  for (const deck of [flash, guide, audio]) {
    const url = alignment + release.id + '/' + deck.kind + '/' + deck.id;
    const review = await call(url, owner);
    await call(url, editor, undefined, 403);
    await call(url, owner, { digest: review.digest, action: 'restore', study: review.study }, 400);
    const command = {
      digest: review.digest,
      action: 'restore',
      study: JSON.parse(JSON.stringify(review.study).replace(/cart a/gi, 'Cart B')),
    };
    const saved = await call(url, owner, command);
    assert.deepEqual(saved, await call(url, owner, command));
    assert.match(JSON.stringify((await call('/decks/' + saved.replacementId)).deck.items), /Cart B/);
    if (deck.kind === 'flashcards') {
      const url = '/decks/' + saved.replacementId + '/review';
      assert.equal((await call(url, learner, { itemIndex: 0, grade: 2 })).review.reps, 1);
      assert.equal((await call(url, learner, { itemIndex: 0, grade: 3 })).review.reps, 2);
      await call(url, learner, { itemIndex: 1, grade: 2 }, 409);
    }
    await call('/decks/' + deck.id, learner, undefined, 404);
  }
  assert.equal((await decks()).length, 4);
  const close = alignment + release.id + '/activity/' + copy;
  await call(close, owner, { digest: (await call(close, owner)).digest, action: 'retire' });
  await query(
    `INSERT INTO h5p_revisions(activity_id,revision,content_id,title,library)
    VALUES($1,3,'5','Corrected game','H5P.Flashcards')`,
    [original],
  );
  await query('UPDATE h5p_activities SET draft_revision=3 WHERE id=$1', [original]);
  assert.equal((await publishActivity(original, person(owner), 3)).publishedRevision, 3);
  const change = await call('/paths/' + path + '/procedure/preview', owner, {
    ...plan,
    markdown: 'Send returns to cart D.',
  });
  assert.deepEqual(
    change.materials.filter((m: any) => m.kind === 'activity').map((m: any) => m.id),
    [original],
  );
  const report = alignment + release.id + '/learners';
  await call(report, learner, undefined, 403);
  await call(alignment + randomUUID() + '/learners', owner, undefined, 404);
  await runDelegated(
    {
      user: person(owner),
      spaceId: space,
      method: 'GET',
      route: '/spaces/:spaceId/alignment/:releaseId/learners',
    },
    () => call(report, owner, undefined, 403),
  );
  const roster = await call(report, owner);
  const pick = (userId: string) => ({
    userId,
    version: roster.learners.find((m: any) => m.userId === userId).version,
  });
  const add = { members: [pick(peer)] };
  const readonly = await call(report, editor);
  assert.equal(readonly.canAssign, false);
  assert.deepEqual(
    readonly.learners.map((m: any) => m.userId),
    [learner],
  );
  assert.doesNotMatch(JSON.stringify(readonly), /email|version|answers|question|explanation|answerIndex|markdown/);
  await call(report, editor, add, 403);
  await call(report, owner, { members: [pick(peer), pick(peer)] }, 400);
  await query('UPDATE workspace_members SET suspended_at=now() WHERE user_id=$1', [absent]);
  await call(report, owner, { members: [pick(peer), pick(absent)] }, 409);
  assert.deepEqual((await call(tasks, peer)).tasks, []);
  const before = (await call(tasks)).tasks;
  assert.deepEqual(await call(report, owner, add), { added: 1, unchanged: 0 });
  assert.deepEqual(await call(report, owner, add), { added: 0, unchanged: 1 });
  assert.equal((await call(tasks, peer)).tasks.length, 1);
  assert.deepEqual((await call(tasks)).tasks, before);
  assert.equal(
    (
      await query("SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND payload->>'releaseId'=$2", [
        peer,
        release.id,
      ])
    ).rows[0].n,
    1,
  );

  // A learner already on day seven can miss both earlier windows and still demonstrate retention.
  for (const id of [late, below]) {
    await query(`INSERT INTO procedure_enrollments VALUES ($1,$2,now()-interval '168 hours')`, [release.id, id]);
    await query('INSERT INTO edition_assignments(edition_id,user_id,assigned_by) VALUES ($1,$2,$3)',
      [release.editionId, id, owner]);
  }
  const respond = (payload: object) => call(tasks + '/' + release.id, late, payload, 200, 'PUT');
  await respond({ stage: 'ack' });
  assert.notEqual((await graph(late)).state, 'mastered');
  const boundary = { stage: 'delayed', answers: [1, 1, 1, 1, 0] };
  await respond(boundary);
  await respond(boundary);
  await call(tasks + '/' + release.id, late, { ...boundary, answers: [1, 1, 1, 1, 1] }, 409, 'PUT');
  await call(tasks + '/' + release.id, below, { stage: 'ack' }, 200, 'PUT');
  await call(tasks + '/' + release.id, below, { ...boundary, answers: [1, 1, 1, 0, 0] }, 200, 'PUT');
  assert.equal((await graph(below)).state, 'decaying');
  const row = (await call(report, editor)).learners.find((m: any) => m.userId === late);
  assert.deepEqual(
    row.checks.map((c: any) => c.state),
    ['missed', 'missed', 'done'],
  );
  assert.equal(row.checks[2].correct, 4);
  assert.equal(row.checks[2].total, 5);
  assert.equal((await graph(late)).state, 'mastered');
  await t.test('group managers get only scoped counts and separate assignment rights', async () => {
    const directory = alignment + 'groups', overview = base + '/alignment';
    const { members } = await call(directory, owner);
    const entry = (id: string, rights = {}) => ({
      userId: id, version: members.find((m: any) => m.userId === id).version,
      report: false, assign: false, learner: false, ...rights,
    });
    const team = { id: randomUUID(), name: 'Reading room', members: [
      entry(late, { learner: true }), entry(editor, { learner: true }),
      entry(learner, { report: true }), entry(peer, { assign: true }),
    ] };
    await call(directory, editor, team, 403);
    await call(directory, owner, { ...team, members: [entry(editor, { report: true })] }, 400);
    await call(directory, owner, team);
    const overlap = { ...team, id: randomUUID(), name: 'Returns desk' };
    await call(directory, owner, overlap);
    await call(directory, owner, team, 409);
    await call(directory, learner, undefined, 403);
    await call(report, below, undefined, 403);
    const totals = await call(overview, learner);
    assert.equal(totals.limited, true);
    assert.equal(totals.procedures[0].assigned, 1);
    assert.equal(totals.procedures[0].immediate.missed, 1);
    assert.equal(totals.procedures[0].delayed.correct, 4);
    assert.equal(totals.procedures[0].delayed.total, 5);
    assert.equal((await call(overview, peer)).procedures[0].assigned, undefined);
    const scoped = await call(report, learner);
    assert.equal(scoped.canAssign, false);
    assert.deepEqual(scoped.learners.map((l: any) => l.userId), [late]);
    assert.equal(scoped.learners[0].groupIds.length, 2);
    assert.doesNotMatch(JSON.stringify(scoped), /version|question|answers|answerIndex|email|markdown/);
    await call(tasks + '/' + release.id + '/report', learner, undefined, 403);
    const delegated = await call(report, peer);
    assert.equal(delegated.canReport, false);
    assert.deepEqual(delegated.learners.map((l: any) => l.userId), [editor]);
    const batch = { members: [pick(editor)] };
    await call(report, learner, batch, 403);
    await call(report, peer, { members: [...batch.members, pick(owner)] }, 403);
    assert.deepEqual((await call(tasks, editor)).tasks, []);
    const { groups } = await call(directory, owner);
    for (const { id, revision } of groups) await call(directory, owner, { id, revision, remove: true });
    await call(report, peer, batch, 403);
    await call(overview, learner, undefined, 403);
    await call(directory, owner, { ...team, members: [entry(editor, { learner: true }), entry(peer, { assign: true })] });
    assert.deepEqual(await call(report, peer, batch), { added: 1, unchanged: 0 });
    assert.deepEqual(await call(report, peer, batch), { added: 0, unchanged: 1 });
    assert.deepEqual((await call(report, peer)).learners, []);
    assert.equal((await query('SELECT * FROM notifications WHERE user_id=$1 AND payload->>\'releaseId\'=$2',
      [editor, release.id])).rows.length, 1);
  });
  const evidence = async () => ({
    records: (await query(`SELECT * FROM procedure_responses WHERE release_id=$1 ORDER BY user_id,stage`, [release.id])).rows,
    receipts: (await query(`SELECT * FROM procedure_lesson_receipts WHERE release_id=$1 ORDER BY user_id,lesson_index`, [release.id])).rows,
    editions: (await query(`SELECT * FROM edition_receipts WHERE edition_id=$1 ORDER BY user_id,lesson_index`, [release.editionId])).rows,
    attempts: (await query('SELECT * FROM quiz_attempts WHERE id=$1', [attempt.id])).rows,
    checkpoints: (await query('SELECT * FROM checkpoint_results ORDER BY user_id,page_id')).rows,
  });
  const beforeReissue = await evidence();
  for (const records of Object.values(beforeReissue)) assert.ok(records.length);
  const pinned = await studySource(space, page);
  const next = (await activate({ ...plan, assignees: [late] })).release;
  assert.equal(next.editionId, release.editionId);
  assert.notEqual(next.id, release.id);
  await assert.rejects(publishActivity(original, person(owner), 3), { statusCode: 409 });
  await assert.rejects(
    createDeckRecord(space, null, 'audio', 'Old release', { segments: [] }, pinned),
    StudySourceError,
  );
  await call(report, owner, add, 404);
  const updated = await graph(late);
  assert.equal(updated.state, 'learning');
  assert.equal(updated.signals.procedure.releaseId, next.id);
  assert.equal(updated.signals.procedure.acknowledged, false);
  assert.equal(updated.history.mastered, 1);
  assert.equal((await call(tasks, late)).tasks.find((item: any) => !item.active).checks[2].correct, 4);
  assert.deepEqual(await evidence(), beforeReissue);

  await t.test('ordered rich lessons, one review, position receipts and a fresh release on reissue', async () => {
    const [first, second, course, other, file, track, movie] = Array.from({ length: 7 }, () => randomUUID());
    const route = '/paths/' + course + '/procedure';
    const ordered = [first, second, first];
    const items = JSON.stringify(ordered.map((pageId) => ({ pageId })));
    await query(
      `INSERT INTO pages(id,space_id,title,markdown) VALUES ($1,$2,'Preparation','Read the label.'),
      ($3,$2,'Record weight','Weigh the parcel.')`,
      [first, space, second],
    );
    await query(
      `INSERT INTO learning_paths(id,space_id,title,items) VALUES
      ($1,$2,'Parcel inspection',$3)`,
      [course, space, items],
    );
    const step = 'Scan **both** labels.\n\n- [x] Check seal\n- [ ] Prepare tray';
    const table = '| Size | Tray |\n| --- | --- |\n| Small | Green |';
    const media =
      '![Scale display](/api/files/' +
      file +
      ')\n\n@[audio](/api/files/' +
      track +
      ')\n\n@[video](/api/files/' +
      movie +
      ')';
    const propose = (text: string) => ({
      lessons: ordered.map((pageId) => ({ pageId, markdown: pageId === first ? step : text })),
      assignees: [learner],
      excludeIds: [],
      forms: plan.forms,
    });
    const proposed = propose(table + '\n\n' + media);
    await call(route, learner, undefined, 403);
    assert.deepEqual(
      (await call(route, owner)).source.lessons.map((l: any) => l.pageId),
      ordered,
    );
    const preview = (body: object, code = 200) => call(route + '/preview', owner, body, code);
    await preview(plan, 409);
    await preview({ ...proposed, lessons: proposed.lessons.slice(0, 2) }, 409);
    await preview(
      { ...proposed, lessons: [...proposed.lessons.slice(0, 2), { pageId: first, markdown: 'Other version' }] },
      400,
    );
    await preview(propose('[bad](javascript:alert)'), 400);
    await preview(propose('<script>unsafe</script>'), 400);
    await preview(proposed, 400);
    for (const [id, mime] of [
      [file, 'image/png'],
      [track, 'audio/mpeg'],
      [movie, 'video/mp4'],
    ])
      await query("INSERT INTO files(id,space_id,name,path,mime) VALUES($1,$2,'demo','/example',$3)", [
        id,
        space,
        mime,
      ]);
    await preview(propose('![wrong file](/api/files/' + track + ')'), 400);
    const oldStudy = await createDeckRecord(
      space,
      null,
      'audio',
      'Old instructions',
      { segments: [{ speaker: 'Host', text: 'Old weight' }] },
      await studySource(space, second),
    );
    const reviewed = await preview(proposed);
    assert.deepEqual(
      reviewed.lessons[1].content.content.map((b: any) => b.type),
      ['table', 'paragraph', 'audio', 'video'],
    );
    assert.equal(reviewed.materials.filter((m: any) => m.id === oldStudy.id).length, 1);
    const request = { plan: proposed, digest: reviewed.digest, requestId: randomUUID() };
    await call(route + '/activate', editor, request, 403);
    await query("UPDATE pages SET markdown='Set scale to zero.' WHERE id=$1", [second]);
    await call(route + '/activate', owner, request, 409);
    assert.equal((await studySource(space, first)).markdown, 'Read the label.');
    const { release: live } = await activate(proposed, course);
    assert.equal((await studySource(space, second)).release_id, live.id);
    await call('/decks/' + oldStudy.id, learner, undefined, 404);
    await query(`INSERT INTO learning_paths(id,space_id,title,items) VALUES($1,$2,'Conflicting source',$3)`, [
      other,
      space,
      JSON.stringify([{ pageId: second }]),
    ]);
    await call('/paths/' + other + '/procedure', owner, undefined, 409);
    const getList = async () =>
      (await call(base + '/alignment', owner)).procedures.filter((p: any) => p.pathId === course);
    const list = await getList();
    assert.equal(list.length, 1);
    assert.equal(list[0].assigned, 1);
    assert.equal(list[0].lessonCount, 3);
    assert.deepEqual(await call(alignment + live.id + '/guidance', editor), { byId: true, byTitle: true });
    const task = tasks + '/' + live.id;
    const send = (index?: number, code = 200) => call(task, learner, { stage: 'ack', index }, code, 'PUT');
    await send(undefined, 409);
    await send(1, 409);
    const saved = await send(0);
    assert.deepEqual(await send(0), saved);
    assert.equal(saved.task.lessonsDone, 1);
    assert.equal(saved.task.acknowledgedAt, undefined);
    assert.equal(saved.task.form, undefined);
    assert.equal((await call(task)).task.lessonsDone, 1);
    assert.equal((await call(alignment + live.id + '/learners', editor)).learners[0].lessonsDone, 1);
    await call(task, learner, { stage: 'immediate', answers: [0] }, 409, 'PUT');
    await send(2, 409);
    await send(1);
    const last = await send(2);
    assert.deepEqual(last, await send(2));
    assert.ok(last.task.form);
    assert.doesNotMatch(JSON.stringify(last), /markdown|lessons"|display|answerIndex/);
    assert.equal((await getList())[0].acknowledged, 1);
    const receipts = async () =>
      (
        await query(
          `SELECT * FROM edition_receipts WHERE edition_id=$1
      AND user_id=$2 ORDER BY lesson_index`,
          [live.editionId, learner],
        )
      ).rows;
    const historical = await receipts();
    assert.equal(historical.length, 3);
    await query("UPDATE pages SET markdown='Internal draft',content=$2 WHERE id=$1", [
      second,
      mdToDoc('Internal draft'),
    ]);
    assert.equal((await getList())[0].pageId, second);
    assert.match((await studySource(space, second)).markdown, /Green/);
    const v2 = (await activate(propose('Weigh in the blue tray.'), course)).release;
    assert.equal((await call(task)).task.lessons, undefined);
    const otherTask = tasks + '/' + v2.id;
    await call(otherTask, learner, { stage: 'ack', index: 0 }, 200, 'PUT');
    await preview({ ...proposed, restoreEditionId: live.editionId }, 400);
    await preview({ restoreEditionId: release.editionId, assignees: [learner], excludeIds: [] }, 409);
    const restored = (
      await activate({ restoreEditionId: live.editionId, assignees: [learner], excludeIds: [] }, course)
    ).release;
    assert.equal(restored.editionId, live.editionId);
    assert.notEqual(restored.id, live.id);
    await call(otherTask, learner, { stage: 'ack', index: 1 }, 409, 'PUT');
    const back = (await call(tasks + '/' + restored.id)).task;
    assert.equal(back.lessonsDone, 0);
    assert.deepEqual(back.lessons, saved.task.lessons);
    assert.equal((await call(route, owner)).source.lessons[1].markdown, 'Weigh in the blue tray.');
    assert.match((await studySource(space, second)).markdown, /Green/);
    const mastery = (await call(base + '/mastery')).mastery;
    for (const id of [first, second]) {
      assert.equal(mastery[id].signals.procedure.releaseId, restored.id);
      assert.equal(mastery[id].history.acknowledged, 1);
      assert.equal(mastery[id].signals.procedure.acknowledged, false);
    }
    assert.deepEqual(await receipts(), historical);
    const formats = ['studyguide', 'quiz', 'audio', 'flashcards'];
    const questions = [
      { question: 'How many labels?', answer: 'Both' },
      { question: 'Which tray is for small parcels?', answer: 'Green' },
    ];
    const withStudy = {
      ...proposed,
      formats,
      lessons: proposed.lessons.map((l, i) => ({ ...l, recall: questions[i] })),
    };
    await preview({ ...proposed, formats }, 400);
    const initial = await preview(withStudy);
    assert.equal(initial.study.length, 4);
    assert.doesNotMatch(
      JSON.stringify(initial.study),
      /At closing|New returns process|answerReference|api\/files|\/example/,
    );
    const packageRelease = (await activate(withStudy, course)).release;
    const tools = async () =>
      (
        await query('SELECT deck_id AS id,kind FROM procedure_study_decks WHERE release_id=$1', [
          packageRelease.id,
        ])
      ).rows;
    const published = await tools();
    assert.deepEqual(published.map((p) => p.kind).sort(), formats.sort());
    for (const { id, kind } of published) {
      await call('/decks/' + id, owner, undefined, 409, 'DELETE');
      const { deck } = await call('/decks/' + id, learner);
      assert.equal(deck.procedure.releaseId, packageRelease.id);
      assert.equal(deck.procedure.lessons.length, kind === 'quiz' ? 2 : 3);
      assert.doesNotMatch(JSON.stringify(deck.procedure.lessons), /"recall"|answerIndex/);
      if (kind === 'quiz') {
        assert.equal(deck.practiceOnly, true);
        await call('/decks/' + id + '/attempts', learner, {}, 409);
      }
      assert.deepEqual(initial.study.find((d: any) => d.kind === kind).items, deck.items);
      if (kind === 'studyguide') {
        assert.equal(deck.procedure.lessons[1].content.content[0].type, 'table');
        assert.doesNotMatch(JSON.stringify(deck.procedure), /"recall"/);
      }
      if (kind === 'audio') {
        const text = deck.items.segments[1].text;
        assert.match(text, /Tray — Green/);
        assert.match(text, /Scale display/);
      }
    }
    const packTask = tasks + '/' + packageRelease.id;
    const ack = async (index: number) => call(packTask, learner, { stage: 'ack', index }, 200, 'PUT');
    assert.equal((await ack(0)).task.study, undefined);
    await ack(1);
    const form = await ack(2);
    assert.doesNotMatch(JSON.stringify(form), /Which tray|answerIndex|studyguide|"study"/);
    const finished = await call(packTask, learner, { stage: 'immediate', answers: [1] }, 200, 'PUT');
    assert.deepEqual(finished.task.study.map((d: any) => d.id).sort(), published.map((d) => d.id).sort());
    const retirement = await activate(propose('Bring all parcels to the counter.'), course);
    for (const deck of published) {
      assert.ok(retirement.materials.some((m: any) => m.id === deck.id));
      await call('/decks/' + deck.id, learner, undefined, 404);
    }
    assert.equal((await call(packTask)).task.study, undefined);
  });
  await t.test('extend a locked procedure, roll back and reissue without retroactive credit', async () => {
    const [id, first, second, other] = Array.from({ length: 4 }, () => randomUUID());
    await query(
      `INSERT INTO pages(id,space_id,title,markdown) VALUES
      ($1,$2,'Lobby lights','Switch off the lights.'),($3,$2,'Keys','Sign out the keys.')`,
      [first, space, second],
    );
    await query(
      `INSERT INTO learning_paths(id,space_id,title,items) VALUES
      ($1,$2,'Close up',$3),($4,$2,'Opening',$5)`,
      [id, space, JSON.stringify([{ pageId: first }]), other, JSON.stringify([{ pageId: second }])],
    );
    const url = '/paths/' + id + '/procedure';
    const audience = { assignees: [learner], excludeIds: [] };
    const one = { pageId: first, markdown: 'Switch off the lights.' };
    const two = { pageId: second, markdown: 'Sign out the keys.' };
    const longer = { ...audience, append: true, lessons: [one, two] };
    await call(url + '/preview', owner, longer, 409);
    const { release: short } = await activate({ ...audience, markdown: one.markdown }, id);
    await call(tasks + '/' + short.id, learner, { stage: 'ack' }, 200, 'PUT');
    await call(url + '/preview', editor, { ...audience, lessons: [one, two] }, 409);
    await call(url + '/preview', owner, { ...longer, lessons: [two, one] }, 409);
    await call(url + '/preview', owner, { ...longer, lessons: [one, { ...two, pageId: page }] }, 409);
    const initial = await call(url + '/preview', editor, longer);
    assert.ok(initial.changes.includes('Add lesson 2 · Keys'));
    await query("UPDATE pages SET markdown='Use the key ring.' WHERE id=$1", [second]);
    await call(url + '/activate', owner, { plan: longer, digest: initial.digest, requestId: randomUUID() }, 409);
    const { release: full } = await activate(longer, id);
    assert.equal((await call(url, owner)).source.lessons.length, 2);
    const evidence = await computeMastery(space, learner);
    assert.equal(evidence[first].history?.acknowledged, 1);
    assert.equal(evidence[second].history?.releases, undefined);
    assert.equal(evidence[second].signals.procedure?.releaseId, full.id);
    const previous = { ...audience, restoreEditionId: short.editionId };
    await call(url + '/preview', owner, { ...previous, excludeIds: [second] }, 409);
    const back = await activate(previous, id);
    assert.ok(back.materials.some((m: any) => m.id === second && m.required));
    assert.equal((await call(url, owner)).source.lessons.length, 1);
    assert.equal(
      (await query('SELECT superseded FROM guidance_pages WHERE id=$1', [second])).rows[0].superseded,
      true,
    );
    await call('/paths/' + other + '/procedure/preview', owner, { ...audience, markdown: two.markdown }, 409);
    const again = await activate({ ...audience, restoreEditionId: full.editionId }, id);
    assert.ok(!again.materials.some((m: any) => m.id === second));
    assert.equal((await call(url, owner)).source.lessons.length, 2);
    assert.equal(
      (await query('SELECT release_id FROM guidance_pages WHERE id=$1 AND NOT superseded', [second])).rows[0]
        .release_id,
      again.release.id,
    );
    assert.equal((await computeMastery(space, learner))[second].history?.releases, 1);
  });
  await t.test('freeze native formatting and references, recheck drift and every editor grant', async () => {
    const [id, first, second, other, block, collection] = Array.from({ length: 6 }, () => randomUUID());
    const text = 'Check both seals.';
    const native = (underline: boolean) => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { align: 'left' },
          content: [{ type: 'text', text, marks: underline ? [{ type: 'underline' }] : [] }],
        },
      ],
    });
    const origin = (text: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { blockId: block }, content: [{ type: 'text', text }] }],
    });
    const ref = '((' + block + '))';
    await query(
      `INSERT INTO pages(id,space_id,title,markdown,content) VALUES
      ($1,$2,'Seal inspection',$3,$4),($5,$2,'Dispatch',$6,$7),($8,$2,'Inventory','Use the lower shelf.',$9)`,
      [first, space, text, native(true), second, ref, mdToDoc(ref), other, origin('Use the lower shelf.')],
    );
    await query(`INSERT INTO learning_paths(id,space_id,title,items) VALUES ($1,$2,'Handover',$3)`, [
      id,
      space,
      JSON.stringify([{ pageId: first }, { pageId: second }]),
    ]);
    const url = '/paths/' + id + '/procedure';
    const lessons = [
      { pageId: first, markdown: text },
      { pageId: second, markdown: ref },
    ];
    const input = { lessons, assignees: [learner], excludeIds: [] };
    assert.equal((await call(url, owner)).source.lessons[0].native, true);
    await call(
      url + '/preview',
      editor,
      { ...input, lessons: [{ pageId: first, markdown: 'Flattened' }, lessons[1]] },
      409,
    );
    const review = await call(url + '/preview', editor, input);
    assert.equal(review.lessons[0].content.content[0].content[0].marks[0].type, 'underline');
    assert.equal(review.lessons[1].content.content[0].type, 'blockquote');
    assert.equal(review.lessons[1].markdown, 'Use the lower shelf.');
    const command = { digest: review.digest, plan: input, requestId: randomUUID() };
    const pending = await call(url + '/submit', editor, command);
    await query("INSERT INTO knowledge_collections(id,space_id,name) VALUES($1,$2,'Packing')", [
      collection,
      space,
    ]);
    await query("INSERT INTO resource_rules VALUES('pages',$1,$2)", [second, collection]);
    await call(url, editor, undefined, 403);
    const approve = { ...command, proposalId: pending.id };
    await call(url + '/activate', owner, approve, 409);
    await query('DELETE FROM resource_rules WHERE resource_id=$1', [second]);
    await query("UPDATE pages SET markdown='Use the high shelf.',content=$2 WHERE id=$1", [
      other,
      origin('Use the high shelf.'),
    ]);
    await call(url + '/activate', owner, approve, 409);
    await call(url + '/reject', owner, { proposalId: pending.id });
    const { release } = await activate(input, id);
    const changed = async () =>
      (await query('SELECT id FROM guidance_pages WHERE release_id=$1 AND working_copy', [release.id])).rows;
    assert.deepEqual(await changed(), []);
    await query('UPDATE pages SET content=$2 WHERE id=$1', [first, native(false)]);
    assert.deepEqual(await changed(), [{ id: first }]);
    await query("UPDATE pages SET markdown='Use the middle shelf.',content=$2 WHERE id=$1", [
      other,
      origin('Use the middle shelf.'),
    ]);
    assert.equal((await studySource(space, second)).markdown, 'Use the high shelf.');
    const read = (await call(tasks + '/' + release.id)).task;
    assert.deepEqual(read.lessons[0].content, review.lessons[0].content);
    assert.equal(read.lessons[1].content.content[0].content[0].content[0].text, 'Use the high shelf.');
    const reused = randomUUID();
    await query(`INSERT INTO learning_paths(id,space_id,title,items) VALUES ($1,$2,'Counter checklist',$3)`, [
      reused,
      space,
      JSON.stringify([
        { pageId: second, note: 'Outdated tip' },
        { pageId: first, recall: { question: 'Old?', answer: 'Yes' } },
      ]),
    ]);
    const linked = await reviewCourse({ userId: owner, spaceId: space }, reused);
    assert.deepEqual(JSON.parse(JSON.stringify(linked.snapshot.lessons)), [read.lessons[1], read.lessons[0]]);
    const clash = {
      ...input,
      lessons: [
        { pageId: first, markdown: 'Inspect amber crates every 12 hours.' },
        { pageId: second, markdown: 'Inspect amber crates every six hours.' },
      ],
    };
    await query('UPDATE pages SET content=$2 WHERE id=$1', [first, mdToDoc(text)]);
    const check = await call(url + '/preview', owner, clash);
    assert.equal(check.conflicts.length, 1);
    await call(url + '/activate', owner, { ...command, plan: clash, digest: check.digest }, 409);
  });

  await t.test('a resumed assessment keeps the original answers, deadline and attempt limit', async () => {
    const deck = await createDeckRecord(space, null, 'quiz', 'Packing', { items: [
      check, { type: 'open', question: 'Why?', points: 2, answerReference: 'Use the label.' },
    ] });
    const start = '/decks/' + deck.id + '/attempts';
    await call('/decks/' + deck.id + '/settings', owner,
      { attemptLimit: 1, timeLimitSec: 180, shuffleOptions: true }, 200, 'PATCH');
    const first = (await call(start, learner, {})).attempt;
    const url = '/attempts/' + first.id;
    const answers = { 0: 0, 1: 'Check the label.' };
    await call(url, peer, { answers }, 403, 'PATCH');
    await call(url, learner, { answers }, 200, 'PATCH');
    const again = (await call(start, learner, {})).attempt;
    assert.deepEqual(again, { ...first, answers });
    assert.doesNotMatch(JSON.stringify(again), /answerIndex|answerReference|explanation/);
    assert.equal((await call(url + '/submit', learner, {})).attempt.status, 'submitted');
    await call(url + '/submit', learner, {}, 409);
    await call(url, learner, { answers: {} }, 409, 'PATCH');
    await call(start, learner, {}, 403);
    const grade = { index: 1, score: 2, feedback: 'Correct.' };
    await call(url + '/grade', learner, { grades: [grade] }, 403);
    await call(url + '/grade', owner, { grades: [grade, grade] }, 400);
    await call(url + '/grade', owner, { grades: [{ ...grade, index: 0 }] }, 400);
    await call(url + '/grade', owner, { grades: [grade] });
    const graded = (await call(url, learner)).attempt;
    assert.equal(graded.status, 'graded');
    assert.deepEqual(graded.manual, [grade]);
    assert.deepEqual(graded.answers, answers);
  });
});
