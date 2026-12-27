import { isDeepStrictEqual } from 'node:util';
import { docToMd, mdToDoc, type TNode } from '../lib/markdown.js';
import { findPlainMention } from './suggest.js';

export type InlinePage = { markdown: string; content: TNode | null; history_id: string };
type Change = { task: number; checked: boolean } | { link: string };

/** Markdown omits details such as list starts, underline and empty paragraphs.
 * Change the original node and verify the exact Markdown delta before writing. */
export function inlineEdit(page: InlinePage, next: string, change: Change) {
  if (!page.content) return mdToDoc(next);
  const doc = structuredClone(page.content);
  let ordinal = 0;
  function visit(node: TNode): boolean {
    if (node.type === 'codeBlock' || (node.type === 'blockquote' && 'task' in change)) return false;
    if (node.type === 'taskItem' && 'task' in change && node.content?.[0]?.content?.length) {
      if (ordinal++ === change.task) {
        node.attrs = { ...node.attrs, checked: change.checked };
        return true;
      }
    }
    return node.content?.some((child, index) => {
      if (!('link' in change) || child.type !== 'text' || !child.text) return visit(child);
      if (child.marks?.some(m => ['link', 'wikiLink', 'code'].includes(m.type))) return false;
      const text = child.text;
      const start = findPlainMention(text, change.link);
      if (start < 0) return false;
      const end = start + change.link.trim().length;
      const target = text.slice(start, end);
      const mark = { type: 'wikiLink', attrs: { target } };
      node.content!.splice(index, 1, ...[
        { ...child, text: text.slice(0, start) },
        { ...child, text: target, marks: [mark, ...(child.marks ?? [])] },
        { ...child, text: text.slice(end) },
      ].filter(part => part.text));
      return true;
    }) ?? false;
  }

  if (docToMd(doc) === page.markdown && visit(doc) && docToMd(doc) === next) return doc;
  // Imported Markdown can use different list markers and whitespace. It is
  // safe to parse again only when that reproduces the entire saved document.
  return isDeepStrictEqual(page.content, mdToDoc(page.markdown)) ? mdToDoc(next) : null;
}
