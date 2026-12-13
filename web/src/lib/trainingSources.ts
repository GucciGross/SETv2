import { lessonLimit, sourceError, startDraft, textLimit, type TrainingDraft, type TrainingPreview } from './trainingImport';

type PreviewState = { draft: TrainingDraft; warnings: string[] };
export interface SourceResult { name: string; count: number }

// These labels belong only to the open editor. Never add filenames to a
// TrainingDraft, a warning, or a request to save or publish the lessons.
export function appendSourceLabels(current: (string | undefined)[], added: SourceResult[]) {
  const labels = [...current];
  for (const { name, count } of added) {
    let label = name;
    for (let n = 2; labels.includes(label); n++) label = `${name} (${n})`;
    for (let i = 0; i < count; i++) labels.push(label);
  }
  return labels;
}

const tooManyLessons = 'Choose fewer documents or split the path into groups of at most 40 lessons.';
const fileError = (file: File, reason: string) => new Error(file.name + ' — ' + reason);

// A fixed example only. Downloads never include the current draft or workspace.
export const trainingSheetCsv = [
  'Lesson title,Lesson text,Lesson note,Question,Answer',
  'Open the desk,"Count the loan kits on the shelf. If the count differs from the last shift, record the difference in the shift log.",Try a count using the previous shift’s log.,Where do you record a difference in the kit count?,In the shift log.',
  'Check returned kits,"Check for a case, a reading light and a cable. Put incomplete kits on the ""Missing items"" shelf and log what is missing.",Check a sample kit with a partner.,What should you do if a cable is missing?,"Put the kit on the ""Missing items"" shelf and log the missing cable."',
].join('\r\n') + '\r\n';

/** Build a separate preview so a failure leaves the editor's draft untouched. */
export async function previewSources(
  files: File[],
  existing: PreviewState | undefined,
  read: (file: File, index: number) => Promise<TrainingPreview>,
  onReady?: (result: SourceResult) => void,
): Promise<PreviewState> {
  if (!files.length) throw new Error('Choose at least one document.');
  for (const file of files) {
    const reason = sourceError(file);
    if (reason) throw fileError(file, reason);
  }
  // Each file contributes at least one lesson. Avoid reading an impossible batch.
  const remaining = Math.max(0, lessonLimit - (existing?.draft.lessons.length ?? 0));
  if (files.length > remaining) throw fileError(files[remaining], tooManyLessons);

  let draft = existing && structuredClone(existing.draft);
  const warnings = new Set(existing?.warnings);
  let total = draft?.lessons.reduce((sum, lesson) => sum + lesson.markdown.length, 0) ?? 0;
  for (const [index, file] of files.entries()) {
    let preview: TrainingPreview;
    try {
      preview = await read(file, index);
    } catch (error) {
      throw fileError(file, error instanceof Error ? error.message : String(error));
    }
    if (!preview.lessons.length) throw fileError(file, 'No lessons were found in this document.');
    if ((draft?.lessons.length ?? 0) + preview.lessons.length > lessonLimit) throw fileError(file, tooManyLessons);
    const incoming = startDraft(preview);
    for (const lesson of incoming.lessons) total += lesson.markdown.length;
    if (total > textLimit) throw fileError(file, 'Shorten the combined lesson text to 200,000 characters.');
    for (const warning of preview.warnings) warnings.add(warning);
    if (warnings.size > 40) throw fileError(file, 'This draft has more than 40 warnings. Import fewer documents at once.');

    if (draft) draft.lessons.push(...incoming.lessons);
    else draft = incoming;
    // A file is ready only once its lessons pass the combined limits, too.
    onReady?.({ name: file.name, count: incoming.lessons.length });
  }
  return { draft: draft!, warnings: [...warnings] };
}
