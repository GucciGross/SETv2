import { describe, expect, it } from 'vitest';
import { matchRoster } from './assignmentRoster';

const members = [
  { id: 'one', name: 'Alex', email: 'Alex.One@example.invalid' },
  { id: 'two', name: 'Alex', email: 'alex.two@example.invalid' },
  { id: 'lead', name: 'Lead', email: 'lead+desk@example.invalid' },
  { id: 'private', name: 'Alex' },
];
const first = 'alex.one@example.invalid', second = 'alex.two@example.invalid';
const match = (text: string) => matchRoster(text, members, []);
const empty = { add: [], already: 0, duplicates: 0, missing: [], invalid: 0 };

describe('assignment roster matching', () => {
  it('adds only exact current emails in input order without changing the selection', () => {
    const selected = ['one', 'some-other-member'];
    const text = [
      '  ALEX.TWO@EXAMPLE.INVALID ; Alex.One@example.invalid, lead+desk@example.invalid ',
      '', first + '\t' + second, 'lead@example.invalid', 'LEAD@example.invalid', 'Alex', 'bad@', '',
    ].join('\r\n');
    expect(matchRoster(text, members, selected)).toEqual({
      add: ['two', 'lead'], already: 1, duplicates: 3, missing: ['lead@example.invalid'], invalid: 2,
    });
    expect(selected).toEqual(['one', 'some-other-member']);
  });

  it('uses only the labelled email column, preserving quoted commas, escaped quotes and UTF-8 names', () => {
    const csv = [
      '\ufeffName," EMAIL ADDRESS ",Supervisor',
      '"Cruz, Ana ""A.""", "' + second + '",' + first,
      'Zoë,,' + first,
      'Pat,not-an-address,' + first,
      '', 'Elliot,Unknown@example.invalid,' + first,
    ].join('\n');
    expect(match(csv)).toEqual({ ...empty, add: ['two'], missing: ['unknown@example.invalid'], invalid: 2 });
  });

  it('uses the declared delimiter and permits a single email column', () => {
    expect(match('email\tFull name\n' + first + '\tCruz, Ana')).toEqual({ ...empty, add: ['one'] });
    expect(match('Name;Email\n"Alex; desk";' + second)).toEqual({ ...empty, add: ['two'] });
    expect(match('\nEmail Address\r"' + first + '"\r' + second)).toEqual({ ...empty, add: ['one', 'two'] });
  });

  it('counts individual malformed addresses without extracting names, substrings or formulas', () => {
    const text = ['Alex <' + first + '>', '=' + second, 'bad@', 'missing domain', first].join('\n');
    expect(match(text)).toEqual({ ...empty, add: ['one'], invalid: 4 });
  });

  it.each([
    '', ' \n\t\n', 'Email', 'Email,Email Address\n' + first + ',' + second,
    'Name,Email,Name\nA,' + first + ',B', 'Name,Email\nName,Email\nAlex,' + first,
    'Name,Address\nAlex,' + first, 'Alex,' + first, first + '\tAlex', first + '\n' + second + ',Alex',
    'Email,' + first, 'Email,Name\n' + first, 'Name,Email\nA,B,' + first, 'Email\n' + first + ',' + second,
    'Name,Email\n"Alex,' + first, 'Name,Email\n"Alex" misplaced,' + first, 'Name,Email\nAl"ex,' + first,
    'Name\tEmail,Office\nA\t' + first + ',B', 'bad\0data', '\ufffd',
  ])('rejects a malformed or ambiguous roster as a whole (%#)', text => {
    expect(() => match(text)).toThrow(Error);
  });

  it('refuses conflicting member records and never repeats an ID', () => {
    expect(() => matchRoster(first, [...members, { id: 'another', email: first }], [])).toThrow(/more than one/);
    expect(matchRoster(first + '\n' + second, [{ id: 'same', email: first }, { id: 'same', email: second }], []))
      .toEqual({ ...empty, add: ['same'], duplicates: 1 });
  });

  it('counts nonblank data rows or pasted addresses before deduplication', () => {
    const rows = Array(1000).fill(first);
    expect(match('Email\n' + rows.join('\n\n'))).toEqual({ ...empty, add: ['one'], duplicates: 999 });
    expect(() => match([...rows, second].join(','))).toThrow(/1,000/);
    expect(() => match('Email\n' + [...rows, second].join('\n'))).toThrow(/1,000/);
  });

  it('measures the 64 KiB boundary in encoded bytes', () => {
    const csv = 'Name,Email\nÉ,' + first;
    const padding = ' '.repeat(65536 - new TextEncoder().encode(csv).length);
    expect(match(csv + padding).add).toEqual(['one']);
    expect(() => match(csv + padding + ' ')).toThrow(/64 KiB/);
  });
});
