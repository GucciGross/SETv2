import { expect, it } from 'vitest';
import { taskKeywords, taskPlan } from './taskHelp';

const pageId = '10000000-0000-4000-8000-000000000002';
const task = { pageId, index: 1, pageTitle: 'Private title', revision: 'a'.repeat(32), text: 'Turn on the scanner' };

it('offers editable terms without copying Markdown links or splitting Unicode characters', () => {
  expect(taskKeywords(task.text)).toBe('scanner');
  expect(taskKeywords('Read the [returns policy](https://example.invalid/other)')).toBe('returns policy');
  expect(taskKeywords('Préparer les reçus')).toBe('Préparer les reçus');
  expect(taskKeywords('检查扫描仪')).toBe('检查扫描仪');
  expect(taskKeywords('**Review** the QR-7')).toBe('QR-7');
  expect(taskKeywords('a'.repeat(119) + '𠀋')).toBe('a'.repeat(119));
  expect(taskKeywords('...')).toBe('');
});

it('quotes task labels in a page-only plan with no change or publication request', () => {
  const prompt = taskPlan({ ...task, text: 'Close the "desk"' }, 'Equipment');
  expect(prompt).toContain('read_page on SET with ref "' + pageId + '"');
  expect(prompt).toContain('Keep the task open');
  expect(prompt).toContain('Equipment');
  expect(prompt).toContain('Do not edit content');
  expect(prompt).not.toContain(task.pageTitle);
  expect(prompt).not.toContain(task.revision);
});
