import { extractWikiTargets } from '../lib/markdown.js';

export type ApprovedProcedure = {
  pageId: string;
  pathId: string;
  releaseId: string;
  editionId: string;
  title: string;
  markdown: string;
};
export type ProcedureDependency = Omit<ApprovedProcedure, 'markdown'> & {
  conflict: boolean;
  reason: string;
  excerpt: string;
};
export type ProcedureSource = {
  id: string;
  title: string;
  approvedTitle?: string;
  before: string;
  after: string;
};
type Rule = { scope: string; value: string; label: string };

const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const targets = (s: string) => extractWikiTargets(s).map(normalize);
const clauses = (s: string) =>
  s
    .split(/[\n;!?]+|\.(?=\s|$)/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*>])?\s*/, '').trim())
    .filter(
      (line) => line && !/^(?:historical (?:record|example)|archived|for reference only)\b/i.test(line),
    );
const numberWords = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const amount =
  /\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:full\s+)?(minute|hour|day|week|month|year|dollar|percent|%)s?(?!\w)/g;
const minutes: Record<string, number> = { minute: 1, hour: 60, day: 1440, week: 10080 };
const policy =
  /\b(?:must not|may not|cannot|never|do not|not allowed|not permitted|forbidden|prohibited|must|may|allowed|permitted|required)\b/;
const route =
  /\b(?:send|move|route|deliver|take|return|place|transfer|release|put)\s+(.{1,180}?)\s+(?:to|into|in|on|at)\s+(?:the )?(.{1,80})$/;

// Blocking conflicts need the same action, subject and qualifiers. Avoid
// treating two different branches or an explicit exception as the same scope.
// Very short instructions also need matching title context.
function rule(text: string, title: string): Rule | undefined {
  const sentence = normalize(text.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1'));
  const values: string[] = [],
    labels: string[] = [];
  let subject = sentence.replace(amount, (raw, n, unit) => {
    const number = Number.isNaN(+n) ? numberWords.indexOf(n) : +n;
    values.push(minutes[unit] ? number * minutes[unit] + 'min' : number + (unit === '%' ? 'percent' : unit));
    labels.push(raw);
    return ' ';
  });
  const limit = values.length > 0;
  const permission = subject.match(policy)?.[0];
  if (permission) {
    const negative = /not|never|forbidden|prohibited/.test(permission);
    values.push(negative ? 'prohibited' : 'permitted');
    labels.push(permission);
    subject = subject.replace(policy, ' ');
  }
  const destination = subject.match(route);
  if (destination) {
    const [place, ...conditions] = destination[2].split(
      / (?=(?:if|unless|when|except|after|before|during|until)\b)/,
    );
    values.push('to ' + place);
    labels.push(place);
    subject = subject.slice(0, destination.index) + 'route ' + destination[1] + ' ' + conditions.join(' ');
  }
  if (!values.length) return;
  const tokens = (subject.match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => !/^(?:a|the|an|each|is|are|be|for|to)$/.test(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  if (!tokens.length) return;
  // Keep the claim type in the key. A limit and a permission can coexist.
  const kind = [limit ? 'limit' : '', permission ? 'policy' : '', destination ? 'route' : ''];
  const context = tokens.filter(
    (w, i) =>
      !/^(?:route|it|them|within|every)$/.test(w) && (i > 0 || !/^(?:keep|hold|store|check|use)$/.test(w)),
  );
  const scope = JSON.stringify([kind, tokens, context.length < 2 ? normalize(title) : '']);
  return { scope, value: values.join(', '), label: labels.join(', ').slice(0, 120) };
}

export function approvedRules(title: string, text: string) {
  return clauses(text)
    .map((line) => rule(line, title))
    .filter((r): r is Rule => !!r);
}

const difference = (a: Rule, b: Rule) =>
  'Different instructions for the same action (' +
  a.label +
  ' / ' +
  b.label +
  '). Check both scopes before approval.';

export function dependenciesFor(source: ProcedureSource, approved: ApprovedProcedure[], initial: boolean) {
  const dependencies: ProcedureDependency[] = [];
  if (!initial && source.before === source.after) return dependencies;
  const old = new Map(clauses(source.before).map((line) => [normalize(line), line]));
  const current = new Map(clauses(source.after).map((line) => [normalize(line), line]));
  const removed = [...old].filter(([key]) => !current.has(key)).map(([, line]) => line);
  const added = [...current].filter(([key]) => initial || !old.has(key)).map(([, line]) => line);
  const index = (lines: string[]) => {
    const matches = new Map<string, Rule[]>();
    for (const line of lines) {
      const decision = rule(line, source.title);
      if (!decision) continue;
      const claims = matches.get(decision.scope) ?? [];
      claims.push(decision);
      matches.set(decision.scope, claims);
    }
    return matches;
  };
  const next = index(added),
    previous = index(removed);
  const changedLinks = new Set([...removed, ...added].flatMap(targets));
  const titles = new Set([normalize(source.title), normalize(source.approvedTitle ?? source.title)]);
  for (const { markdown, ...peer } of approved) {
    if (source.id === peer.pageId) continue;
    let match: ProcedureDependency | undefined;
    const note = (reason: string, text: string, conflict = false) => ({
      ...peer,
      reason,
      excerpt: text.slice(0, 260),
      conflict,
    });
    if (changedLinks.has(normalize(peer.title)))
      match = note('A changed step refers to this approved procedure.', markdown);
    for (const line of clauses(markdown)) {
      const decision = rule(line, peer.title);
      if (decision) {
        const proposed = next.get(decision.scope);
        const conflict = proposed?.find((p) => p.value !== decision.value);
        if (conflict) {
          match = note(difference(conflict, decision), line, true);
          break;
        }
        if (proposed || previous.has(decision.scope))
          match = note('This approved rule covers a changed step.', line);
      }
      if (match) continue;
      const key = normalize(line);
      if (old.has(key) && !current.has(key) && key.split(' ').length >= 4)
        match = note('Repeats the previous wording.', line);
      else if (line.includes('[[')) {
        const links = targets(line);
        if (links.some((t) => titles.has(t))) match = note('Refers to the procedure being changed.', line);
        else if (links.some((t) => changedLinks.has(t)))
          match = note('Refers to the same page as a changed step.', line);
      }
    }
    if (match) dependencies.push(match);
  }
  return dependencies;
}

type Conflict = { pathId: string; title: string; otherPathId: string; otherTitle: string; reason: string };

// Index by scope and value, so many documents agreeing on a common rule
// require a single pass. Report each conflicting pair only once.
export function procedureConflicts(rows: ApprovedProcedure[]) {
  const conflicts: Conflict[] = [];
  if (
    rows.length > 2000 ||
    rows.some((p) => p.markdown == null) ||
    rows.reduce((bytes, row) => bytes + Buffer.byteLength(row.markdown), 0) > 12_000_000
  )
    return { conflicts, truncated: true };
  type Sources = Map<string, { peer: ApprovedProcedure; decision: Rule }>;
  const scopes = new Map<string, Map<string, Sources>>();
  const reported = new Set<string>();
  for (const peer of rows) {
    for (const decision of approvedRules(peer.title, peer.markdown)) {
      const values = scopes.get(decision.scope) ?? new Map<string, Sources>();
      for (const [value, others] of values) {
        if (value === decision.value) continue;
        for (const other of others.values()) {
          const key = other.peer.pathId + '/' + peer.pathId;
          if (peer.pathId === other.peer.pathId || reported.has(key)) continue;
          if (conflicts.length === 300) return { conflicts, truncated: true };
          reported.add(key);
          conflicts.push({
            pathId: other.peer.pathId,
            title: other.peer.title,
            otherPathId: peer.pathId,
            otherTitle: peer.title,
            reason: difference(other.decision, decision),
          });
        }
      }
      const sources: Sources = values.get(decision.value) ?? new Map();
      sources.set(peer.pathId, { peer, decision });
      values.set(decision.value, sources);
      scopes.set(decision.scope, values);
    }
  }
  return { conflicts, truncated: false };
}
