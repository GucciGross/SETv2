import test from 'node:test';
import assert from 'node:assert/strict';
import { extractWikiTargets, mdToDoc } from '../src/lib/markdown.js';
import { personas, starters } from '../src/onboarding/starters.js';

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
}
