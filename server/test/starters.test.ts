import test from 'node:test';
import assert from 'node:assert/strict';
import { extractWikiTargets, mdToDoc } from '../src/lib/markdown.js';
import { parsePageTasks } from '../src/team/tasks.js';
import { personas, starterPages, starters, taskSamples } from '../src/onboarding/starters.js';

for (const persona of personas) {
  test(`${persona} starter has three linked, editable pages and one complete extra`, () => {
    const { pages, table, notebook } = starters[persona];
    const titles = pages.map(page => page.title);
    assert.equal(new Set(titles).size, 3);
    for (const page of pages) {
      assert.ok(mdToDoc(page.markdown).content?.length);
      assert.doesNotMatch(page.markdown, /^\s*[-*+]\s+\[[ x]\]/mi, 'samples must not add work to My Tasks');
      assert.deepEqual(new Set(extractWikiTargets(page.markdown)), new Set(titles.filter(t => t !== page.title)));
    }
    assert.notEqual(!!table, !!notebook);
    if (table) {
      assert.ok(table.rows.length);
      for (const row of table.rows) {
        assert.ok(row.Name);
        for (const [key, value] of Object.entries(row)) {
          const column = table.columns.find(c => c.name === key);
          assert.ok(column);
          if (column.type === 'select') assert.ok(column.options?.includes(value));
        }
      }
    } else assert.ok(notebook?.text.trim());
  });

  test(`${persona} adds the two previewed tasks only when requested`, () => {
    const original = structuredClone(starters[persona].pages);
    const [first, ...rest] = starterPages(persona, true);
    assert.deepEqual(rest, original.slice(1));
    assert.equal(first.title, original[0].title);
    assert.ok(first.markdown.startsWith(original[0].markdown + '\n'));
    assert.deepEqual(parsePageTasks(first.markdown).map(t => [t.text, t.checked]), taskSamples[persona].map(t => [t, false]));
    const list = mdToDoc(first.markdown).content?.at(-1);
    assert.equal(list?.type, 'taskList');
    assert.equal(list?.content?.length, 2);
    assert.deepEqual(starterPages(persona), original);
  });
}
