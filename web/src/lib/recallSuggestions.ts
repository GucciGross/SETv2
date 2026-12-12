import type { Recall } from './learningPaths';

type Source = { title: string; markdown: string; recall?: Recall };

function candidate(question: string, answer: string): Recall | undefined {
  // A clipped answer can lose an exception or the last step of a procedure.
  if (!question || !answer || question.length > 400 || answer.length > 1500) return;
  return { question, answer };
}

// Recognize plain and bold labels, including both **Question:** and **Question**:.
function field(line: string) {
  const colon = line.indexOf(':');
  if (colon < 1 || colon > 80) return;
  let label = line.slice(0, colon).trim();
  let value = line.slice(colon + 1);
  const bold = label.slice(0, 2);
  if (bold === '**' || bold === '__') {
    label = label.slice(2);
    if (label.endsWith(bold)) label = label.slice(0, -2);
    else if (value.startsWith(bold)) value = value.slice(2);
    else return;
  }
  if (value && !/^\s/.test(value)) return;
  return { label: label.trim(), value: value.trim() };
}

function listPrompt(lines: string[], title: string) {
  const lead = lines[0];
  const hasLead = lead.endsWith(':') || /^#{1,6}\s/.test(lead);
  const topic = hasLead ? lead.replace(/^#{1,6}\s+/, '').replace(/:$/, '').trim() : title;
  const rows = hasLead ? lines.slice(1) : lines;
  if (rows.length < 2 || !topic || topic.length > 160) return;
  let style = '';
  for (const [i, line] of rows.entries()) {
    const item = line.match(/^(?:(\d{1,4})([.)])|([-*+•]))\s+(.+)$/);
    if (item?.[1] && Number(item[1]) !== i + 1) return;
    const text = item?.[4] ?? line;
    const box = text.match(/^(?:\[[ xX]\]|[☐☑☒])(?:\s|$)/);
    if (!item && !box) return;
    if (box && !text.slice(box[0].length).trim()) return;
    const current = (item?.[2] ?? item?.[3] ?? '') + (box ? 'check' : '');
    if (i && current !== style) return;
    style = current;
  }
  const question = /^[.)]/.test(style)
    ? 'For “' + topic + '”, list the ' + rows.length + ' steps in order.'
    : 'What are the ' + rows.length + (style.endsWith('check') ? ' checks' : ' items') + ' listed under “' + topic + '”?';
  return candidate(question, rows.join('\n'));
}

/** Derive one reviewable prompt from the lesson itself without modifying the draft. */
export function suggestRecall({ title, markdown, recall }: Source): Recall | undefined {
  title = title.trim();
  if (recall || !title || title.length > 160 || markdown.length > 200_000) return;
  const source = title + '\n' + markdown;
  if (/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069`]|~~~|^(?: {4}|\t)/m.test(source)) return;
  if (/!\[|\]\(|<\/?[a-z]|\b(?:javascript|data|vbscript):/i.test(source)) return;
  const raw = markdown.split(/\r\n?|\n/).map(line => line.trimEnd()).filter(Boolean);
  if (!raw.length) return;
  // Flattening substeps can change which instructions apply to each item.
  const indent = raw[0].search(/\S/);
  if (raw.some(line => line.search(/\S/) !== indent)) return;
  const lines = raw.map(line => line.slice(indent));
  const fields = lines.map(field);
  const questions = fields.filter(item => item && /^(q|question)$/i.test(item.label));
  const answers = fields.filter(item => item && /^(a|answer)$/i.test(item.label));
  if (questions.length || answers.length) {
    // Only one complete, adjacent pair. Never guess where a wrapped answer ends.
    if (questions.length !== 1 || answers.length !== 1 ||
      fields.at(-2) !== questions[0] || fields.at(-1) !== answers[0]) return;
    return candidate(questions[0]!.value, answers[0]!.value);
  }

  const list = listPrompt(lines, title);
  if (list) return list;

  const labels: string[] = [];
  for (const item of fields) {
    if (!item?.value || !/^\p{L}[\p{L}\p{M}\d /&'’()-]*$/u.test(item.label) ||
      /^(note|tip|warning|important|example|caution|remember|attention)$/i.test(item.label)) return;
    labels.push('“' + item.label + '”');
  }
  if (new Set(labels.map(label => label.toLowerCase())).size !== labels.length) return;
  if (labels.length === 1) return candidate('What is listed for ' + labels[0] + '?', fields[0]!.value);
  const last = labels.pop();
  return candidate('For “' + title + '”, give the values for ' + labels.join(', ') + ' and ' + last + '.', lines.join('\n'));
}
