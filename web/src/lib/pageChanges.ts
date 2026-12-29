import { docToMd, mdToDoc, type TNode } from './markdown';

export type PageText = { title: string; markdown: string; content?: TNode };
export type PageBase = PageText & {
  history_id: string;
  revision?: string | null;
  activeReleaseId?: string | null;
};
export type PageChange = Partial<PageText> & { requestId?: string };
export type DraftCopy = { base: PageBase; changes: PageChange[] };
export type Resolution = Record<string, 'saved' | 'draft'>;
export type Difference = { id: string; label: string; saved: string; draft: string };

export function pageBase(page: Omit<PageBase, 'history_id'> & { history_id?: string }): PageBase | undefined {
  const { title, markdown, content, history_id, revision, activeReleaseId } = page;
  if (history_id) return { title, markdown, content, history_id, revision, activeReleaseId };
}

export function proposed({ base, changes }: DraftCopy): PageText {
  let { title, markdown, content } = base;
  for (const change of changes) {
    title = change.title ?? title;
    if (change.markdown !== undefined) {
      markdown = change.markdown;
      content = change.content;
    }
  }
  return { title, markdown, content };
}

// Only keep fields the editor itself can change. A browser draft is untrusted
// input, never a request body or an instruction to move or publish the page.
export function parseDraft(text: string | null): DraftCopy | undefined {
  if (!text) return;
  try {
    const record = JSON.parse(text);
    const base = pageBase(record.base);
    if (
      !base ||
      typeof base.title !== 'string' ||
      typeof base.markdown !== 'string' ||
      !Array.isArray(record.changes) ||
      !record.changes.length ||
      record.changes.length > 3
    )
      return;
    const changes: PageChange[] = [];
    for (const item of record.changes) {
      if (typeof item.requestId !== 'string') return;
      const change: PageChange = { requestId: item.requestId };
      if (typeof item.title === 'string') change.title = item.title;
      if (typeof item.markdown === 'string' && item.content?.type === 'doc') {
        change.markdown = item.markdown;
        change.content = item.content;
      }
      if (change.title === undefined && change.markdown === undefined) return;
      changes.push(change);
    }
    return { base, changes };
  } catch {
    return;
  }
}

// Postgres jsonb and ProseMirror serialize keys in different orders.
function fingerprint(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    !v || typeof v !== 'object' || Array.isArray(v)
      ? v
      : Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        ),
  );
}

function documentOf(page: PageText) {
  return page.content?.type === 'doc' && page.content.content?.length ? page.content : mdToDoc(page.markdown);
}

function blockText(block: TNode) {
  return docToMd({ type: 'doc', content: [block] });
}

export function comparePage(copy: DraftCopy, saved: PageBase, picks: Resolution = {}) {
  const { base } = copy;
  const draft = proposed(copy);
  const differences: Difference[] = [];
  function choose(id: string, label: string, a: string, b: string, left?: TNode, right?: TNode) {
    // A formatting-only conflict must still show which attributes would change.
    const rich = a === b && left && right;
    differences.push({ id, label, saved: rich ? fingerprint(left) : a, draft: rich ? fingerprint(right) : b });
    return picks[id] === 'draft';
  }

  const title =
    draft.title === base.title || draft.title === saved.title
      ? saved.title
      : saved.title === base.title || choose('title', 'Title', saved.title, draft.title)
        ? draft.title
        : saved.title;
  const [before, current, mine] = [base, saved, draft].map(documentOf);
  const [a, b, c] = [before, current, mine].map(fingerprint);
  let { markdown, content } = saved;
  if (c !== a && c !== b && b === a) {
    ({ markdown, content } = draft);
  } else if (c !== a && c !== b) {
    const original = before.content ?? [],
      live = current.content ?? [],
      local = mine.content ?? [];
    const keys = original.map(fingerprint);
    // Only combine unchanged positions. A moved block, insertion, deletion
    // or changed document wrapper requires an explicit whole-body decision.
    const aligned = (doc: TNode, blocks: TNode[]) =>
      blocks.length === original.length &&
      fingerprint({ ...doc, content: [] }) === fingerprint({ ...before, content: [] }) &&
      blocks.every((block, i) => {
        const key = fingerprint(block);
        return key === keys[i] || (block.type === original[i].type && !known.has(key));
      });
    const known = new Set(keys);
    if (aligned(current, live) && aligned(mine, local)) {
      content = {
        ...current,
        content: original.map((_, i) => {
          const x = fingerprint(live[i]),
            y = fingerprint(local[i]);
          if (y === keys[i] || x === y) return live[i];
          if (x === keys[i]) return local[i];
          return choose(
            'block-' + i,
            'Block ' + (i + 1),
            blockText(live[i]),
            blockText(local[i]),
            live[i],
            local[i],
          )
            ? local[i]
            : live[i];
        }),
      };
      if (fingerprint(content) !== b) markdown = docToMd(content);
    } else if (choose('body', 'Page content', saved.markdown, draft.markdown, current, mine)) {
      ({ markdown, content } = draft);
    }
  }
  const change: PageChange = {};
  if (saved.title !== title) change.title = title;
  if (saved.markdown !== markdown || fingerprint(documentOf({ title, markdown, content })) !== b) {
    change.markdown = markdown;
    change.content = content ?? mdToDoc(markdown);
  }
  return { title, markdown, change, differences, resolved: differences.every((d) => !!picks[d.id]) };
}
