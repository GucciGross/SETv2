import { mdToDoc, type TNode } from './markdown';

export function taskFragment(hash: string) {
  const match = /^#task-(0|[1-9]\d{0,8})-([a-f0-9]{32})$/.exec(hash);
  return match ? { index: Number(match[1]), revision: match[2] } : null;
}

function boxes(doc: TNode) {
  const items: { checked: boolean; text: string }[] = [];
  function visit(node: TNode) {
    if (node.type === 'taskItem') items.push({
      checked: !!node.attrs?.checked,
      text: node.content?.[0]?.content?.map(child => child.text ?? '').join('') ?? '',
    });
    node.content?.forEach(visit);
  }
  visit(doc);
  return items;
}

// The API counts checkbox-shaped lines even in examples. The editor only
// counts rendered tasks. Flip the requested mark in a throwaway parse and
// require exactly one changed checkbox in the same document order.
export function renderedTask(markdown: string, index: number, doc: TNode) {
  let ordinal = 0;
  for (const line of markdown.matchAll(/[^\r\n]+/g)) {
    const box = /^([ \t]*[-*][ \t]+\[)([ xX])\](.*)$/.exec(line[0]);
    if (!box || ordinal++ !== index) continue;
    if (box[2] !== ' ' || !box[3].trim()) return;
    const at = line.index + box[1].length;
    const current = boxes(doc);
    const probe = boxes(mdToDoc(markdown.slice(0, at) + 'x' + markdown.slice(at + 1)));
    if (current.length !== probe.length) return;
    let result: number | undefined;
    for (const [i, task] of current.entries()) {
      if (task.text !== probe[i].text) return;
      if (task.checked === probe[i].checked) continue;
      if (task.checked || result !== undefined) return;
      result = i;
    }
    return result;
  }
}
