import { describe, expect, it, vi } from 'vitest';
import { type TrainingDraft, type TrainingPreview, textLimit } from './trainingImport';
import { previewSources } from './trainingSources';

const files = ['Arrival.docx', 'Filing.pdf', 'Closing.txt'].map(name => new File(['sample'], name));
const preview = (title: string, markdown = 'Read the guide.'): TrainingPreview => ({
  title, description: title + ' overview', lessons: [{ title, markdown }], warnings: [],
});
function unfinished() {
  const draft: TrainingDraft = {
    requestId: 'same-request', title: '  ', description: ' Handwritten draft\n',
    lessons: [{ title: '', markdown: '\r\n  ', note: '', recall: { question: 'Where?', answer: '' } }],
  };
  return { draft, warnings: ['Check the table.'] };
}

describe('previewing several training documents', () => {
  it('reads one at a time, preserving file and lesson order and the first path title', async () => {
    const sequence: string[] = [];
    const result = await previewSources(files, undefined, async (file, index) => {
      sequence.push('start ' + index);
      await Promise.resolve();
      sequence.push(file.name);
      const part = preview(file.name, 'Line one\r\nLine two\r');
      if (index === 1) part.lessons.push({ title: 'Archive', markdown: 'Finish filing.' });
      part.warnings = ['Check the table.', 'Check ' + index];
      return part;
    });
    expect(sequence).toEqual(['start 0', 'Arrival.docx', 'start 1', 'Filing.pdf', 'start 2', 'Closing.txt']);
    expect(result.draft.requestId).toBeTruthy();
    expect(result.draft.title).toBe('Arrival.docx');
    expect(result.draft.description).toBe('Arrival.docx overview');
    expect(result.draft.lessons.map(item => item.title)).toEqual(['Arrival.docx', 'Filing.pdf', 'Archive', 'Closing.txt']);
    expect(result.draft.lessons[2].markdown).toBe('Finish filing.');
    expect(result.draft.lessons[3].markdown).toBe('Line one\nLine two\n');
    expect(result.warnings).toEqual(['Check the table.', 'Check 0', 'Check 1', 'Check 2']);
  });

  it('appends independently without normalizing unfinished edits or replacing the retry key', async () => {
    const existing = unfinished();
    const incoming = preview('New', 'Add cards.\r\n');
    incoming.lessons[0].recall = { question: 'Which cards?', answer: 'Red.' };
    incoming.warnings = ['Check the table.', 'Check the order.'];
    const result = await previewSources([files[0]], existing, async () => incoming);
    expect(result.draft).toMatchObject({ requestId: 'same-request', title: '  ', description: ' Handwritten draft\n' });
    expect(result.draft.lessons[0]).toStrictEqual(existing.draft.lessons[0]);
    expect(result.draft.lessons[1].markdown).toBe('Add cards.\n');
    expect(result.warnings).toEqual(['Check the table.', 'Check the order.']);
    result.draft.lessons[0].recall!.answer = 'At the desk.';
    result.draft.lessons[1].recall!.answer = 'Blue.';
    expect(existing).toStrictEqual(unfinished());
    expect(incoming.lessons[0].recall.answer).toBe('Red.');
  });

  it('rejects a bad file anywhere in the selection before reading the first one', async () => {
    const read = vi.fn(async () => preview('Unused'));
    await expect(previewSources([], undefined, read)).rejects.toThrow(/document/);
    await expect(previewSources([...files, new File(['x'], 'Old.doc')], undefined, read))
      .rejects.toThrow(/Old\.doc.*DOCX/);
    await expect(previewSources([...files, new File([], 'Blank.md')], undefined, read))
      .rejects.toThrow(/Blank\.md.*empty/);
    await expect(previewSources([...files, { name: 'Large.pdf', size: 10 * 1024 * 1024 + 1 } as File], undefined, read))
      .rejects.toThrow(/Large\.pdf.*10 MiB/);
    expect(read).not.toHaveBeenCalled();
  });

  it('reports the failed file and supplied reason, stops reading and leaves no partial changes', async () => {
    const existing = unfinished();
    const read = vi.fn(async (_file: File, index: number) => {
      if (index === 1) throw new Error('Run OCR locally.');
      return { ...preview('New'), warnings: ['Check the list.'] };
    });
    await expect(previewSources(files, existing, read)).rejects.toThrow(/Filing\.pdf.*Run OCR locally\./);
    expect(read).toHaveBeenCalledTimes(2);
    expect(existing).toStrictEqual(unfinished());
    await expect(previewSources([files[0]], existing, async () => ({ ...preview('Empty'), lessons: [] })))
      .rejects.toThrow(/Arrival\.docx.*No lessons/);
  });

  it('counts the whole path including prior lessons and normalized incoming text', async () => {
    const existing = unfinished();
    existing.draft.lessons[0].markdown = 'x'.repeat(textLimit - 1);
    const incoming = async () => preview('New', '\r\n');
    await expect(previewSources([files[0]], existing, incoming)).resolves.toBeDefined();
    await expect(previewSources(files, existing, incoming)).rejects.toThrow(/Filing\.pdf.*200,000/);
    const many = { ...preview('Batch'), lessons: Array(39).fill({ title: 'Page', markdown: 'Read.' }) };
    const atLimit = await previewSources([files[0]], unfinished(), async () => many);
    expect(atLimit.draft.lessons).toHaveLength(40);
    await expect(previewSources(files, unfinished(), async () => many)).rejects.toThrow(/Filing\.pdf.*40 lessons/);
    const read = vi.fn(async () => preview('Unused'));
    await expect(previewSources(files, atLimit, read)).rejects.toThrow(/Arrival\.docx.*40 lessons/);
    expect(read).not.toHaveBeenCalled();
  });

  it('deduplicates warnings before enforcing the saved-draft limit without dropping any', async () => {
    const existing = unfinished();
    existing.warnings = Array.from({ length: 40 }, (_, i) => 'Check ' + i);
    const read = async (_file: File, i: number) => ({ ...preview('New'), warnings: [i ? 'Another warning' : 'Check 0'] });
    const result = await previewSources([files[0]], existing, read);
    expect(result.warnings).toEqual(existing.warnings);
    await expect(previewSources(files, existing, read)).rejects.toThrow(/Filing\.pdf.*40 warnings/);
    expect(existing.warnings).toHaveLength(40);
  });
});
