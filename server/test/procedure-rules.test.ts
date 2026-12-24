import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { PoolClient } from 'pg';
import { procedureConflicts, mapImpact, type ApprovedProcedure } from '../src/learning/procedureImpact.js';
import { dependenciesFor } from '../src/learning/procedureRules.js';

function approved(title: string, markdown: string): ApprovedProcedure {
  return {
    pageId: randomUUID(),
    pathId: randomUUID(),
    editionId: randomUUID(),
    releaseId: randomUUID(),
    title,
    markdown,
  };
}
const source = {
  id: randomUUID(),
  title: 'Outbound ceramics',
  approvedTitle: 'Dispatch ceramics',
  before: 'Inspect amber crates every 12 hours. Move cracked tiles to rack L. Check each seal within 3 days.',
  after: 'Inspect amber crates every six hours. Send cracked tiles to rack R. Check each seal within 3 days.',
};
const peers = [
  approved('Supporting procedures', 'Use [[dispatch   ceramics|work order]] before closing.'),
  approved('Inspection checklist', 'Inspect the amber crates every 12 hours.'),
  approved('Returns sorting', '1. Move cracked tiles to rack L.'),
  approved('Audit guide', 'Inspect amber crates every 360 minutes.'),
];
const controls = [
  approved('Packaging', 'Inspect blue crates every 12 hours.'),
  approved('Seal inspection', 'Check each seal within 3 days.'),
  approved('Permit', 'Supervisors may check amber crates before dispatch.'),
  approved('Exception', 'If damaged, inspect amber crates every 12 hours.'),
  approved('Exceptions', 'Move cracked tiles to rack L during repairs.'),
  approved('Labels', 'Move cracked labels to rack L.'),
  approved('Archive', 'Historical record only: move cracked tiles to rack L.'),
];

test('a changed rule selects its approved peers and shows blockers separately from links and agreement', () => {
  const found = dependenciesFor(source, [...peers, ...controls], false);
  assert.deepEqual(
    found.map((p) => p.pageId),
    peers.map((p) => p.pageId),
  );
  assert.deepEqual(
    found.map((p) => p.conflict),
    [false, true, true, false],
  );
  assert.match(found[1].reason, /six hours.+12 hours/);
  assert.match(found[2].excerpt, /rack L/);
  assert.ok(found.every((peer) => !('markdown' in peer)));
  assert.deepEqual(dependenciesFor({ ...source, before: source.after }, peers, false), []);
  assert.equal(dependenciesFor({ ...source, before: source.after }, peers, true)[1].conflict, true);
});

test('outgoing and shared wiki dependencies are limited to changed steps', () => {
  const s = { ...source, before: 'Read [[Roster]].', after: 'Read [[Roster]]. Sign [[Intake sheet]].' };
  const peers = [
    approved('Intake sheet', 'Record each delivery.'),
    approved('Shift check', 'Review [[Intake sheet]] every evening.'),
    approved('Roster', 'Report early.'),
    approved('Lunch', 'Read [[Roster]].'),
  ];
  assert.deepEqual(
    dependenciesFor(s, peers, false).map((p) => p.title),
    ['Intake sheet', 'Shift check'],
  );
});

test('a scoped prohibition blocks an approved permission, and changing the proposed scope resolves it', () => {
  const peer = approved('Seal checks', 'Operators may open sealed cases.');
  const s = { ...source, before: peer.markdown, after: 'Operators must not open sealed cases.' };
  assert.equal(dependenciesFor(s, [peer], false)[0].conflict, true);
  assert.equal(
    dependenciesFor({ ...s, after: 'Visitors must not open sealed cases.' }, [peer], false)[0].conflict,
    false,
  );
});

test('overview uses the same rule comparison, de-duplicates pairs and signals scan limits', () => {
  const a = approved('Warehousing', source.before),
    b = approved('Packing', source.after);
  const result = procedureConflicts([a, b, ...controls]);
  assert.equal(result.truncated, false);
  assert.deepEqual(
    result.conflicts.map((x) => [x.pathId, x.otherPathId]),
    [[a.pathId, b.pathId]],
  );
  const many = Array.from({ length: 30 }, (_, n) =>
    approved('Revision ' + n, 'Inspect amber crates every ' + n + ' hours.'),
  );
  assert.equal(procedureConflicts(many).conflicts.length, 300);
  assert.equal(procedureConflicts(many).truncated, true);
  assert.equal(procedureConflicts(new Array(2001).fill(a)).truncated, true);
  assert.equal(procedureConflicts([{ ...a, markdown: null! }]).truncated, true);
});

test('impact reads only active approved peer text and never retires a managed page or path', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE pages(id uuid,space_id uuid,title text,markdown text,is_template boolean DEFAULT false,deleted_at timestamptz);
    CREATE TABLE links(source_id uuid,target_id uuid,space_id uuid);
    CREATE TABLE procedure_heads(space_id uuid,page_id uuid,path_id uuid,release_id uuid);
    CREATE TABLE procedure_retired(release_id uuid,kind text,target_id uuid);
    CREATE TABLE procedure_materials(release_id uuid,kind text,target_id uuid,revision text);
    CREATE TABLE procedure_repairs(space_id uuid,release_id uuid,kind text,target_id uuid,action text,replacement_id uuid);
    CREATE TABLE releases(id uuid,title text,markdown text,edition_id uuid);
    CREATE VIEW procedure_guidance AS SELECT h.*,r.title,r.markdown,r.edition_id
      FROM procedure_heads h JOIN releases r ON h.release_id=r.id;
    CREATE TABLE learning_paths(id uuid,space_id uuid,title text,items jsonb,assignees jsonb);
    CREATE TABLE decks(id uuid,space_id uuid,title text,page_id uuid,kind text,items jsonb,settings jsonb);
    CREATE TABLE training_rules(id uuid,space_id uuid,enabled boolean,edition uuid,quiz uuid);
    CREATE TABLE path_editions(id uuid,path_id uuid,number integer,snapshot jsonb);
    CREATE TABLE h5p_activities(id uuid,space_id uuid,title text,draft_revision integer,published_revision integer,archived boolean,source_deck_id uuid,source_activity_id uuid,card_source jsonb);
    CREATE TABLE training_activities(space_id uuid,activity_id uuid,source_path_id uuid);
    CREATE TABLE h5p_placements(activity_id uuid,path_id uuid,page_id uuid);
  `);
  const space = randomUUID(),
    prior = randomUUID();
  const insert = async (s: string, p: ApprovedProcedure, draft: string) => {
    await db.query("INSERT INTO pages VALUES ($1,$2,'Draft',$3)", [p.pageId, s, draft]);
    await db.query('INSERT INTO releases VALUES ($1,$2,$3,$4)', [
      p.releaseId,
      p.title,
      p.markdown,
      p.editionId,
    ]);
    await db.query('INSERT INTO procedure_heads VALUES ($1,$2,$3,$4)', [s, p.pageId, p.pathId, p.releaseId]);
    await db.query("INSERT INTO learning_paths VALUES ($1,$2,'Working draft',$3,'[]')", [
      p.pathId,
      s,
      JSON.stringify([{ pageId: source.id }]),
    ]);
  };
  await insert(space, peers[1], 'Different draft text');
  await insert(space, controls[0], source.before);
  await insert(space, peers[2], source.before);
  await db.query('UPDATE pages SET deleted_at=now() WHERE id=$1', [peers[2].pageId]);
  await insert(randomUUID(), approved('Other workspace', source.before), source.before);
  await db.query('INSERT INTO links VALUES ($1,$2,$3)', [controls[0].pageId, source.id, space]);
  const run = () => mapImpact(db as unknown as PoolClient, space, source, prior, []);
  const result = await run();
  assert.equal(result.truncated, false);
  assert.deepEqual(result.materials, []);
  assert.deepEqual(
    result.dependencies.map((p) => p.releaseId),
    [peers[1].releaseId],
  );
  assert.equal(result.dependencies[0].conflict, true);
  assert.equal(result.dependencies[0].title, peers[1].title);
  await db.query('INSERT INTO releases VALUES ($1,$2,$3,$4)', [
    peers[3].releaseId,
    peers[3].title,
    peers[3].markdown,
    peers[3].editionId,
  ]);
  await db.query('UPDATE procedure_heads SET release_id=$1 WHERE page_id=$2', [
    peers[3].releaseId,
    peers[1].pageId,
  ]);
  const refreshed = await run();
  assert.equal(refreshed.dependencies[0].releaseId, peers[3].releaseId);
  assert.equal(refreshed.dependencies[0].conflict, false);

  // Only unresolved holds persist on a wording-identical release. A future
  // change re-evaluates the replacement quiz, never its retired predecessor.
  const pageId = randomUUID(),
    quiz = randomUUID(),
    replacement = randomUUID(),
    retiredRule = randomUUID();
  await db.query("INSERT INTO pages VALUES ($1,$2,'Reference','Corrected copy.')", [pageId, space]);
  await db.query("INSERT INTO procedure_retired VALUES ($1,'page',$2),($1,'page',$3)", [
    prior,
    pageId,
    randomUUID(),
  ]);
  const repeat = () =>
    mapImpact(db as unknown as PoolClient, space, { ...source, after: source.before }, prior, []);
  assert.deepEqual(
    (await repeat()).materials.map((m) => m.id),
    [pageId],
  );
  await db.query('DELETE FROM procedure_retired WHERE target_id=$1', [pageId]);
  await db.query(`INSERT INTO decks VALUES ($1,$2,'Original',$3,'quiz'),($4,$2,'Replacement',$3,'quiz')`, [
    quiz,
    space,
    source.id,
    replacement,
  ]);
  await db.query(
    `INSERT INTO procedure_repairs VALUES ($1,$2,'quiz',$3,'replace',$4),($1,$2,'rule',$5,'retire',NULL)`,
    [space, prior, quiz, replacement, retiredRule],
  );
  await db.query("INSERT INTO path_editions VALUES ($1,$2,1,'{}')", [peers[0].editionId, peers[0].pathId]);
  await db.query('INSERT INTO training_rules VALUES ($1,$2,true,$3,$4)', [
    retiredRule,
    space,
    peers[0].editionId,
    replacement,
  ]);
  assert.deepEqual((await repeat()).materials, []);
  assert.deepEqual(
    (await run()).materials.map((m) => m.id),
    [replacement],
  );
  const card = randomUUID(), copy = randomUUID();
  await db.query(
    `INSERT INTO h5p_activities(id,space_id,title,draft_revision,published_revision,source_activity_id,card_source)
      VALUES($1,$2,'Moved',1,1,NULL,$3),($4,$2,'Copy',1,1,$1,NULL),($5,$2,'Notebook',1,1,NULL,$6)`,
    [card, space, { kind: 'page', id: source.id }, copy, randomUUID(), { kind: 'notebook', id: source.id }],
  );
  const affected = (await run()).materials.filter(m => m.kind === 'activity');
  assert.deepEqual(affected.map(m => m.id).sort(), [card, copy].sort());
  assert.ok(affected.every(m => m.required));
});
