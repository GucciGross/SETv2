import { expect, it } from 'vitest';
import { boardGroups, databaseAccess, datedRows, dayKey, displayCell, rowTitle, starterColumns, type Row } from './database';

it('keeps unassigned and retired statuses on the board, including after a filter', () => {
  const rows: Row[] = [
    { id: '1', cells: { status: 'Done' } },
    { id: '2', cells: {} },
    { id: '3', cells: { status: 'On hold' } },
  ];
  const groups = boardGroups(rows, starterColumns[1]);
  expect(groups.map(group => [group.value, group.items.map(row => row.id)])).toEqual([
    ['To do', []], ['In progress', []], ['Done', ['1']], ['', ['2']], ['On hold', ['3']],
  ]);
  expect(boardGroups(rows).flatMap(group => group.items)).toEqual(rows);
});

it('matches date cells to the same calendar day in every time zone and keeps undated rows', () => {
  const dated = { id: '1', cells: { due: '2026-01-04' } };
  const undated = { id: '2', cells: {} };
  const days = datedRows([dated, undated], starterColumns[2]);
  expect(days.get(dayKey(2026, 0, 4))).toEqual([dated]);
  expect(days.get('')).toEqual([undated]);
});

it('preserves false, zero, multiple values and linked names in read-only cells', () => {
  expect(displayCell(false)).toBe('No');
  expect(displayCell(['Linen', 'Kraft'])).toBe('Linen, Kraft');
  expect(rowTitle({ id: '1', cells: { title: 0 } }, starterColumns)).toBe('0');
  expect(rowTitle({ id: '2', cells: {}, page_title: 'Ink test' }, starterColumns)).toBe('Ink test');
});

it('keeps row, page, schema, view and generation grants separate', () => {
  const space = { id: 's', name: 'Press', kind: 'team', icon: '', role: 'viewer' };
  expect(Object.values(databaseAccess()).some(Boolean)).toBe(false);
  expect(Object.values(databaseAccess(space)).some(Boolean)).toBe(false);
  expect(databaseAccess({ ...space, permissions: ['views', 'rows'] })).toEqual({
    database: false, views: true, rows: true, fill: false, pages: false,
  });
  expect(Object.values(databaseAccess({ ...space, role: 'editor' })).every(Boolean)).toBe(true);
});
