import type { PoolClient } from 'pg';
import { dependenciesFor, procedureConflicts, type ApprovedProcedure, type ProcedureDependency, type ProcedureSource as Source } from './procedureRules.js';
export { procedureConflicts, type ApprovedProcedure } from './procedureRules.js';

export type Material = {
  kind: 'page' | 'path' | 'activity' | 'quiz' | 'flashcards' | 'studyguide' | 'audio' | 'rule';
  id: string;
  title: string;
  revision: string;
  reason: string;
  required: boolean;
};
type Page = { id: string; title: string; markdown: string; revision: string; links: string[] };

// Local candidate generation, never a decision to rewrite another document.
// Use a subject and an instruction signal together. Shared vocabulary alone is weak.
const noise = new Set(
  'procedure procedures policy policies guide sop the this a an of to by on it item in with and or if at for from is be use when'.split(
    ' ',
  ),
);
const concepts = new Map([
  ['reservation', 'hold'],
  ['reserved', 'hold'],
  ['expired', 'expiry'],
  ['expires', 'expiry'],
  ['permit', 'allow'],
  ['permitted', 'allow'],
  ['prohibit', 'forbid'],
  ['prohibited', 'forbid'],
]);
function words(text: string) {
  return (text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w))
    .map((w) => concepts.get(w) ?? w)
    .filter((w) => !noise.has(w));
}
const duration =
  /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:full\s+)?(?:minute|hour|day|week|month)s?\b/gi;
const durations = (s: string) => s.toLowerCase().match(duration) ?? [];
const negation = /\b(?:never|not|no|forbidden|unless|except|without|prohibited)\b/i;
const condition = /\b(?:if|when|unless|except|only|before|after|until|missing|without|otherwise|during)\b/i;
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const pairs = (s: string) => {
  const tokens = s.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  return tokens
    .slice(1)
    .map((t, i) => tokens[i] + ' ' + t)
    .filter((p) => p.split(' ').every((w) => !noise.has(w) || w.length === 1));
};

export function compareProcedure(before: string, after: string) {
  if (before === after) return ['Same wording. This release starts a new acknowledgement record.'];
  const changes: string[] = [];
  const old = durations(before),
    next = durations(after);
  if (old.join() !== next.join())
    changes.push('Time limits: ' + (old.join(', ') || 'none') + ' → ' + (next.join(', ') || 'none'));
  const lines = (s: string) =>
    s
      .split('\n')
      .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim())
      .filter(Boolean);
  const prior = lines(before),
    current = lines(after);
  const order = new Map(prior.map((line, i) => [line, i]));
  const positions = current.map((s) => order.get(s) ?? -1).filter((i) => i >= 0);
  if (positions.some((n, i) => i && n < positions[i - 1]))
    changes.push('Step order changed. Check prerequisites.');
  for (const [from, to, label] of [
    [prior, current, 'Removed'],
    [current, prior, 'Added'],
  ] as const) {
    const existing = new Set(to);
    for (const line of from) {
      if (existing.has(line)) continue;
      const kind = negation.test(line) ? ' restriction' : condition.test(line) ? ' condition' : '';
      changes.push(label + kind + ': ' + line.slice(0, 220));
      if (changes.length >= 12) return [...changes, 'Check the full wording for additional changes.'];
    }
  }
  return changes.length ? changes : ['Check formatting and numbering.'];
}

export function relatedPages(source: Source, pages: Page[]) {
  const { before, after } = source;
  const subjects = words(source.title);
  const oldTerms = new Set(words(before));
  const newTerms = new Set(words(after));
  const shared = subjects.filter((w) => oldTerms.has(w) || newTerms.has(w));
  const scope = shared.length > 1 ? shared[0] : undefined;
  const topics = shared.length ? shared : subjects;
  const oldPairs = new Set(pairs(before)),
    newPairs = new Set(pairs(after));
  const changed = new Set([...oldPairs, ...newPairs].filter((p) => oldPairs.has(p) !== newPairs.has(p)));
  const timeChanged = durations(before).join() !== durations(after).join();
  const selected = new Map<string, string>();
  const incoming = new Map<string, Page[]>();
  if (before === after) return selected;
  const original = normalize(before),
    replacement = normalize(after);
  for (const p of pages) {
    if (p.id === source.id) continue;
    const text = normalize(p.markdown);
    if (!text || /^(?:historical (?:record|example)|archived|for reference only)\b/.test(text)) continue;
    if (text === original) {
      selected.set(p.id, 'Copy of the previous wording');
      continue;
    }
    if (text === replacement) continue;
    // A citation on its own is not an instruction. Include incoming links
    // with a substantive instruction and follow further references once each.
    if (words(text.replace(/\[\[.*?\]\]/g, '')).length >= 4) {
      for (const target of p.links) {
        const sources = incoming.get(target) ?? [];
        sources.push(p);
        incoming.set(target, sources);
      }
    }
    const body = new Set(words(text));
    if (scope && !body.has(scope)) continue;
    const topic = topics.some((t) => t !== scope && body.has(t));
    const overlap = [...body].filter((t) => oldTerms.has(t) || newTerms.has(t));
    const phrase = pairs(text).find((t) => changed.has(t));
    const time = durations(text).length || /\b(?:yesterday|tomorrow|deadline|tonight|midnight)\b/i.test(text);
    // Preserve a rule that still states the same duration for a named exception.
    const qualifier = text.match(/\bwith (?:an? )?([\p{L}]+ [\p{L}]+)\b/u)?.[1];
    const unchangedException =
      qualifier &&
      !negation.test(text) &&
      durations(text).some((d) =>
        replacement.includes(d + ' with ' + (text.match(/\bwith (an? )/)?.[1] ?? '') + qualifier),
      );
    if (
      phrase &&
      (topic || overlap.length >= 3) &&
      (oldPairs.has(phrase) || negation.test(text) || condition.test(text))
    )
      selected.set(p.id, 'Changed instruction · ' + phrase);
    else if (
      timeChanged &&
      time &&
      !unchangedException &&
      (topic ||
        (scope && overlap.some((w) => w !== scope && !/^\d+$|^(?:hour|minute|day|week|month|keep)$/.test(w))))
    )
      selected.set(p.id, 'Review timing and exceptions');
    else if (topic && negation.test(text) && overlap.length >= 2)
      selected.set(p.id, 'Possible conflicting rule');
  }
  const queue = new Set([source.id, ...selected.keys()]);
  for (const target of queue) {
    for (const p of incoming.get(target) ?? []) {
      if (queue.has(p.id)) continue;
      selected.set(p.id, target === source.id ? 'References this procedure' : 'References an affected page');
      queue.add(p.id);
    }
  }
  return selected;
}

// Links, excerpts and conflicts must all come from the same approved revision.
export async function approvedProcedures(db: PoolClient, space: string, except: string[] = []) {
  const { rows: approved } = await db.query<ApprovedProcedure>(
    `SELECT g.page_id AS "pageId",g.path_id AS "pathId",g.release_id AS "releaseId",
       g.edition_id AS "editionId",g.title,
       CASE WHEN sum(octet_length(g.markdown)) OVER (ORDER BY g.page_id) <= 12000000 THEN g.markdown END markdown
     FROM procedure_guidance g JOIN pages p ON p.id=g.page_id AND p.space_id=g.space_id
     WHERE g.space_id=$1 AND NOT (g.page_id=ANY($2::uuid[])) AND NOT p.is_template AND p.deleted_at IS NULL
     ORDER BY g.page_id LIMIT 2001`,
    [space, except],
  );
  return approved;
}

// Bound work on the synchronous preview. Never let an incomplete review activate.
export async function mapImpact(
  db: PoolClient,
  space: string,
  input: Source | Source[],
  prior: string | null,
  excluded: string[],
  options?: { withdrawn: {id:string;title:string;revision:string}[]; sameEdition:boolean },
) {
  // One scan and one hold per target even when several lessons mention it.
  const sources = Array.isArray(input) ? input : [input];
  const ids = sources.map(s => s.id);
  const withdrawn = options?.withdrawn ?? [];
  const incoming = sources.filter(s => !withdrawn.some(p=>p.id===s.id));
  const internal = procedureConflicts(incoming.map(s => ({
    pageId: s.id, pathId: s.id, title: s.title, markdown: s.after, releaseId: '', editionId: '',
  })));
  const conflicts = internal.conflicts.map(({ title, otherTitle, reason }) => ({ title, otherTitle, reason }));
  const incomplete = { materials: [] as Material[], dependencies: [] as ProcedureDependency[], conflicts, truncated: true };
  if (internal.truncated) return incomplete;
  const approved = await approvedProcedures(db, space, ids);
  if (approved.length > 2000 || approved.some((p) => p.markdown === null)) return incomplete;
  const peers = new Map<string, ProcedureDependency>();
  for (const source of incoming) {
    for (const match of dependenciesFor(source, approved, !prior)) {
      if (!peers.get(match.pageId)?.conflict) peers.set(match.pageId, match);
    }
    if (peers.size > 300) return incomplete;
  }
  const dependencies = [...peers.values()];
  const { rows: pages } = await db.query<Page>(
    `SELECT p.id,p.title,CASE WHEN sum(octet_length(p.markdown)) OVER (ORDER BY p.id) <= 12000000 THEN p.markdown END markdown,
       md5(jsonb_build_array(p.title,p.markdown)::text) revision,
       ARRAY(SELECT target_id FROM links l WHERE l.space_id=p.space_id AND l.source_id=p.id ORDER BY target_id) links
     FROM pages p WHERE p.space_id=$1 AND NOT p.is_template AND p.deleted_at IS NULL AND NOT (p.id=ANY($2::uuid[]))
     AND NOT EXISTS (SELECT 1 FROM procedure_guidance h WHERE h.page_id=p.id)
     ORDER BY p.id LIMIT 2001`,
    [space, ids],
  );
  if (pages.length > 2000 || pages.some((p) => p.markdown === null)) return incomplete;
  const related = new Map<string,string>();
  for (const source of sources) for (const [id, reason] of relatedPages(source, pages)) {
    if (!related.has(id)) related.set(id, sources.length > 1 ? source.title + ' · ' + reason : reason);
  }
  if (prior) {
    const carried = await db.query(
      `SELECT target_id FROM procedure_retired WHERE release_id=$1 AND kind='page'`,
      [prior],
    );
    for (const row of carried.rows)
      if (!related.has(row.target_id))
        related.set(row.target_id, 'Previously withheld. Check before restoring.');
  }
  // Removing a lesson on reissue must not make its unapproved draft visible.
  const materials: Material[] = withdrawn.map(({id,title,revision}) => ({
    id,title,revision,kind:'page',reason:'Removed from this edition. Review before restoring.',required:true,
  }));
  const pageIds = [...ids];
  for (const p of pages) {
    const reason = related.get(p.id);
    if (!reason) continue;
    materials.push({ id: p.id, kind: 'page', title: p.title, revision: p.revision, reason, required: false });
    if (!excluded.includes(p.id)) pageIds.push(p.id);
  }

  const { rows } = await db.query<Material>(
    `WITH paths AS (
      SELECT p.id,p.title,md5(jsonb_build_array(p.title,p.items,p.assignees)::text) revision
      FROM learning_paths p WHERE p.space_id=$1 AND NOT EXISTS (
        SELECT 1 FROM procedure_heads h WHERE h.space_id=p.space_id AND h.path_id=p.id AND NOT (h.page_id=ANY($3::uuid[])))
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p.items) i WHERE lower(i->>'pageId')=ANY($2::text[]))
    ), study AS (
      SELECT d.kind,d.id,d.title,md5(jsonb_build_array(d.title,d.items,d.settings)::text) revision
      FROM decks d WHERE d.space_id=$1 AND d.page_id=ANY($2::uuid[])
        AND d.kind IN ('quiz','flashcards','studyguide','audio')
        AND NOT EXISTS (SELECT 1 FROM procedure_repairs r WHERE r.space_id=d.space_id AND r.kind=d.kind
          AND ((r.target_id=d.id AND r.action IN ('replace','retire'))
            OR (r.replacement_id=d.id AND r.release_id=$4 AND $5)))
    ), effects AS (
      SELECT 'path' kind,*, 'Contains an affected lesson' reason,true required FROM paths
      UNION ALL SELECT *, CASE WHEN kind='quiz' THEN 'Exam linked to an affected page'
        ELSE 'Study material from an affected page' END,true FROM study
      UNION ALL SELECT 'rule', r.id, e.snapshot->>'title',md5(to_jsonb(r)::text),
        'Active enrollment · edition '||e.number,true
        FROM training_rules r JOIN path_editions e ON e.id=r.edition
        WHERE r.space_id=$1 AND r.enabled AND (e.path_id IN (SELECT id FROM paths) OR r.quiz IN (SELECT id FROM study WHERE kind='quiz'))
        AND NOT EXISTS (SELECT 1 FROM procedure_repairs f WHERE f.space_id=r.space_id AND f.kind='rule'
          AND f.target_id=r.id AND f.action='retire')
      UNION ALL SELECT 'activity',a.id,a.title,a.draft_revision::text || ':' || md5(jsonb_build_array(a.title,a.published_revision,a.draft_revision,t.source_path_id)::text),
        CASE WHEN card.affected THEN 'Built from an affected page'
          WHEN t.source_path_id IS NULL AND origin.source_deck_id IS NULL THEN 'Placed here · check relevance'
          ELSE 'Built from affected training' END,
        card.affected OR t.source_path_id IS NOT NULL OR origin.source_deck_id IS NOT NULL
        FROM h5p_activities a
        JOIN h5p_activities origin ON origin.id=COALESCE(a.source_activity_id,a.id) AND origin.space_id=a.space_id
        -- Placements can change independently of the original page and its copies.
        CROSS JOIN LATERAL (SELECT COALESCE(origin.card_source->>'kind'='page'
          AND lower(origin.card_source->>'id')=ANY($2::text[]),false) AS affected) card
        LEFT JOIN training_activities t ON t.space_id=a.space_id AND t.activity_id=origin.id
        WHERE a.space_id=$1 AND a.draft_revision>0
          AND NOT EXISTS (SELECT 1 FROM procedure_repairs r JOIN procedure_materials m USING(release_id,kind,target_id)
            WHERE r.space_id=a.space_id AND r.kind='activity' AND r.target_id=a.id AND r.action='retire'
              AND split_part(m.revision,':',1)=a.draft_revision::text)
          -- A game can be corrected and republished after its original deck
          -- was retired. Its source lesson still applies to future releases.
          AND (card.affected OR t.source_path_id IN (SELECT id FROM paths) OR origin.source_deck_id IN
            (SELECT id FROM decks WHERE space_id=$1 AND page_id=ANY($2::uuid[]))
          OR (t.source_path_id IS NULL AND origin.source_deck_id IS NULL AND EXISTS (
            SELECT 1 FROM h5p_placements x WHERE x.activity_id IN (a.id,origin.id) AND
              (x.path_id IN (SELECT id FROM paths) OR x.page_id=ANY($2::uuid[])))))
    ) SELECT * FROM effects ORDER BY kind,id LIMIT 301`,
    [space, pageIds, ids, prior, options?.sameEdition ?? sources.every(s => s.before === s.after)],
  );
  materials.push(...rows);
  return { materials: materials.slice(0, 300), dependencies, conflicts, truncated: materials.length > 300 };
}
