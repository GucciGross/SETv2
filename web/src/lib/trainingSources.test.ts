import { describe, expect, it, vi } from 'vitest';
import { importPayload, type TrainingDraft, type TrainingPreview, textLimit } from './trainingImport';
import { appendSourceLabels, previewSources, trainingSheetCsv, type SourceResult } from './trainingSources';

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
  it('keeps an author package together for review without putting editable exercises in an ordinary draft', async () => {
    const file=new File(['fixture'],'Practice.zip');
    const practice={review:'b'.repeat(64),activities:[{title:'Cards',library:'H5P.Dialogcards 1.9',
      lessons:[0],course:false,media:0}],dependencies:['H5P.Dialogcards 1.9'],issues:[],assetCount:0};
    const read=async()=>({...preview('Parcel desk'),practice});
    const result=await previewSources([file],undefined,read);
    expect(result.practice).toEqual(practice);
    expect(importPayload(result.draft)).not.toHaveProperty('practice');
    await expect(previewSources([file,file],undefined,read)).rejects.toThrow(/on its own/);
    await expect(previewSources([file],unfinished(),read)).rejects.toThrow(/on its own/);
  });
  it('appends Office lessons and course packages sharing a file without duplicating media or replacing rich content', async () => {
    const asset = { id: 'f'.repeat(64), name: 'desk.png', mime: 'image/png', data: 'AQ==' };
    const content = { type: 'doc', content: [{ type: 'image', attrs: { src: 'media/' + asset.id } }] };
    const first = await previewSources([new File(['sample'], 'Course.zip')], undefined, async () => ({
      ...preview('Course'), assets: [asset], lessons: [{ title: 'Desk', markdown: 'Diagram', content }],
    }));
    const read = async () => ({ ...preview('Guide', `![Desk](media/${asset.id})`), assets: [{ ...asset, name: 'image1.png' }] });
    const next = await previewSources([files[0]], first, read);
    expect(next.draft.lessons[0].content).toEqual(content);
    expect(importPayload(next.draft).assets).toEqual([asset]);
    await expect(previewSources([files[0]], first, async () => ({
      ...preview('Conflict'), assets: [{ ...asset, data: 'AA==' }],
    }))).rejects.toThrow(/Arrival.docx.*same media ID/);
    expect(first.draft.lessons).toHaveLength(1);
    expect(first.draft.assets).toEqual([asset]);
  });

  it('rejects combined media limits before announcing the offending source as ready', async () => {
    for (const data of ['AQ==', 'A'.repeat(512 * 1024)]) {
      const ready = vi.fn();
      await expect(previewSources(files, undefined, async (_, index) => ({
        ...preview('Source'), assets: Array.from({ length: data.length > 4 ? 45 : 51 }, (_, i) => ({
          id: (index * 51 + i).toString(16).padStart(64, '0'), name: 'desk.png', mime: 'image/png', data,
        })),
      }), ready)).rejects.toThrow(/Filing.pdf.*100 media files.*32 MiB/);
      expect(ready).toHaveBeenCalledTimes(1);
    }
  });

  it('measures combined formatting in UTF-8 bytes separately from text and media', async () => {
    const content = { type: 'doc', content: [{ type: 'text', text: 'á'.repeat(800_000) }] };
    const read = async () => ({ ...preview('Course'), lessons: [{ title: 'Desk', markdown: 'Guide', content }] });
    const existing = await previewSources([files[0]], undefined, read);
    await expect(previewSources([files[1]], existing, read)).rejects.toThrow(/Filing.pdf.*3 MiB/);
    expect(existing.draft.lessons).toHaveLength(1);
  });

  it('reports only validated contributions, including multiple lessons under the same name', async () => {
    const results: SourceResult[] = [];
    const previous = unfinished();
    const imported = await previewSources([files[0], files[0]], previous, async (_, index) => {
      expect(results).toHaveLength(index);
      const part = preview('Start');
      if (!index) part.lessons.push({ title: 'Next', markdown: 'Read on.' });
      return part;
    }, source => results.push(source));
    expect(results).toEqual([{ name: 'Arrival.docx', count: 2 }, { name: 'Arrival.docx', count: 1 }]);
    const labels = appendSourceLabels([undefined], results);
    expect(labels).toEqual([undefined, 'Arrival.docx', 'Arrival.docx', 'Arrival.docx (2)']);
    expect(appendSourceLabels(labels, [results[1]]).at(-1)).toBe('Arrival.docx (3)');
    expect(imported.draft.lessons).toHaveLength(labels.length);
    expect(JSON.stringify(imported)).not.toContain('Arrival.docx');
    expect(JSON.stringify(importPayload(imported.draft))).not.toContain('Arrival.docx');
  });

  it('does not mark a file ready after a transport failure or a combined-limit error', async () => {
    for (const fail of [true, false]) {
      const ready = vi.fn();
      const read = vi.fn(async (_file: File, index: number) => {
        if (!index) return preview('Start');
        if (fail) throw new Error('Unavailable');
        return preview('Overflow', 'x'.repeat(textLimit));
      });
      await expect(previewSources(files, undefined, read, ready)).rejects.toThrow(/Filing\.pdf/);
      expect(read).toHaveBeenCalledTimes(2);
      expect(ready.mock.calls).toEqual([[{ name: 'Arrival.docx', count: 1 }]]);
    }
  });

  it('includes two example lessons under the five spreadsheet headers', () => {
    const lines = trainingSheetCsv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Lesson title,Lesson text,Lesson note,Question,Answer');
    expect(lines[1]).toContain('Open the desk,');
    expect(lines[2]).toContain('""Missing items""');
  });

  it('keeps spreadsheet notes and authored recall through preview, append and publish', async () => {
    const csv = new File([trainingSheetCsv], 'Library desk handover.csv');
    const tsv = new File(['Lesson title\tLesson text\nClose\tReturn the keys.'], 'Close.TSV');
    const rows = [
      { title: 'Open the desk', markdown: 'Count kits.', note: 'Check the log.',
        recall: { question: 'Where do you record differences?', answer: 'In the shift log.' } },
      { title: 'Check returned kits', markdown: 'Check for a case, a reading light and a cable.' },
    ];
    const first = await previewSources([csv], undefined, async () => ({
      title: 'Library desk handover', warnings: [], lessons: rows,
    }));
    const extra = { title: 'Close', markdown: 'Return the keys.' };
    const combined = await previewSources([tsv], first, async () => ({ title: 'Close', warnings: [], lessons: [extra] }));
    expect(importPayload(combined.draft)).toStrictEqual({
      requestId: first.draft.requestId, title: 'Library desk handover', description: '', lessons: [...rows, extra],
    });
    expect(first.draft.lessons).toHaveLength(2);
  });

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
