import assert from 'node:assert/strict';
import test from 'node:test';
import { compareProcedure, relatedPages } from '../src/learning/procedureImpact.js';

const source = {
  id: 'root', title: 'Station parcel returns',
  before: 'Hold station parcels for 30 minutes.\nSend returns to bin 7.\nCheck the label.',
  after: 'Check the label.\nHold station parcels for 15 minutes unless damaged.\nSend returns to bin 7.',
};
const page = (id: string, markdown: string, ...links: string[]) =>
  ({ id, title: id, markdown, links, revision: id });

test('comparison explains reordered operations, timing, new exceptions and fresh acknowledgements', () => {
  const delta = compareProcedure(source.before, source.after).join('\n');
  assert.match(delta, /30 minutes → 15 minutes/);
  assert.match(delta, /Step order/);
  assert.match(delta, /unless damaged/);
  assert.match(compareProcedure(source.before, source.before)[0], /new acknowledgement/);
});

test('impact follows substantive citations through a cycle and separates context from instruction', () => {
  const pages = [
    page('second', 'Add the special instructions to the new label.', 'first'),
    page('first', 'Please follow these steps to handle late arrivals.', 'root', 'second'),
    page('cite', 'See [[Station parcel returns]].', 'root'),
    page('copy', source.before.toUpperCase()),
    page('new', source.after),
    page('archived', 'Archived station parcel returns took 30 minutes.'),
    page('elsewhere', 'Keep the harbor parcel for 30 minutes.'),
    page('timing', 'Store each station parcel for 30 minutes.'),
  ];
  const hits = relatedPages(source, pages);
  assert.deepEqual([...hits.keys()].sort(), ['copy','first','second','timing']);
  assert.deepEqual(relatedPages(source, pages.reverse()), hits);
  assert.equal(relatedPages({ ...source, after: source.before }, pages).size, 0);
});
