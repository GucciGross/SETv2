import { lessonLimit, sourceError, startDraft, textLimit, type TrainingDraft, type TrainingPreview } from './trainingImport';

type PreviewState = { draft: TrainingDraft; warnings: string[] };
const tooManyLessons = 'Choose fewer documents or split the path into groups of at most 40 lessons.';
const fileError = (file: File, reason: string) => new Error(file.name + ' — ' + reason);

/** Build a separate preview so a failure leaves the editor's draft untouched. */
export async function previewSources(
  files: File[],
  existing: PreviewState | undefined,
  read: (file: File, index: number) => Promise<TrainingPreview>,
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
  }
  return { draft: draft!, warnings: [...warnings] };
}
