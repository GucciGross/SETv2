import type { ILibraryStorage } from '@lumieducation/h5p-server';
import { randomUUID } from 'node:crypto';
import { escapeHtml, saveSchema, StudioError } from './domain.js';
import { deckParameters } from './from-deck.js';
import { requireUsableLibrary } from './libraries.js';
import type { GamePlan } from './gameCoach.js';
import { lessonText } from '../learning/lessonText.js';

export const trainingActivityTypes = ['auto', 'branching', 'sequence', 'cards', 'blanks', 'quiz', 'roleplay', 'mistake'] as const;
type Format = typeof trainingActivityTypes[number];
export interface TrainingLesson {
  title: string;
  markdown: string | null;
  recall?: { question: string; answer: string } | null;
}
type Prompt = { question: string; answer: string; lesson: string; feedback?: string };
const labels = {
  branching: 'Decision trail', sequence: 'Put the steps in order', cards: 'Recall cards', blanks: 'Missing words', quiz: 'Quick quiz',
  roleplay: 'Role-play a handover', mistake: 'Find the mistake',
};

// Keep source text inert in the H5P HTML fields. No links, files or instructions
// from a lesson can change the library, placement or publication state.
function plain(text: string) {
  return text.replace(/!?\[([^[\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>|[-+])\s+/, '')
    .replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
}
const key = (text: string) => text.toLowerCase().replace(/[.!?]+$/, '').trim();
const problem = (message: string): never => { throw new StudioError(422, message); };

function sourceLines(markdown: string | null) {
  const text = markdown ?? '';
  // Exclude an incomplete final line when the database read was bounded.
  const lines = text.split(/\r?\n/);
  if ([...text].length >= 20001) lines.pop();
  let inCode = false;
  return lessonText(lines.join('\n')).split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) { inCode = !inCode; return ''; }
    return inCode || /^\s*(?:\/\/|!?\[.*\]:|@\[|<|[|])/.test(line) ? '' : line;
  });
}

// Only use explicit order within one lesson. Never turn arbitrary paragraphs,
// disjoint lists or an unordered set of precautions into a procedure.
function ordered(lines: string[]) {
  const steps: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = /^ {0,3}(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (!match) {
      if (!steps.length) continue;
      // An indented substep or continuation cannot stand on its own.
      if (/^\s/.test(line)) return [];
      break;
    }
    const step = plain(match[2]);
    if (Number(match[1]) !== steps.length + 1 || !step || step.length > 240 ||
        steps.length === 8 || steps.some(s => key(s) === key(step))) return [];
    steps.push(step);
  }
  return steps.length >= 3 ? steps : [];
}

function sentences(lines: string[]) {
  // Preserve whole sentences in prose paragraphs, including trailing punctuation.
  return lines.flatMap(line => line.length > 220 ? line.split(/(?<=[.!?])\s+(?=\p{Lu})/u) : [line]);
}

// Copy one keyword out of a complete line. Do not use a generated synonym
// or allow source text to inject H5P blank, tip or alternative syntax.
function cloze(line: string) {
  const text = plain(line.replace(/^\s*\d+[.)]\s+/, ''));
  if (text.length < 20 || text.length > 220 || /[<>{}|@]/.test(text)) return;
  const words = Array.from(text.matchAll(/\p{L}[\p{L}\p{M}]+/gu));
  if (words.length < 4) return;
  const candidate = words.slice(1).filter(([w]) =>
    w.length >= 4 && w.length <= 24 && !/^(that|this|then|when|from|into|with|should|before|after|your|their|every|always|never|must|have|will|while|only|which|using|them|until|through|about)$/i.test(w)
    && words.filter(([other]) => key(other) === key(w)).length === 1)
    .sort(([a], [b]) => b.length - a.length)[0];
  if (!candidate) return;
  const start = candidate.index!;
  const blank = escapeHtml(text.slice(0, start)) + '*' + escapeHtml(candidate[0]) + '*' + escapeHtml(text.slice(start + candidate[0].length));
  return { text, blank };
}

export function trainingMaterial(lessons: TrainingLesson[], requested: Format, coaching = false) {
  const pairs: Prompt[] = [], cards: Prompt[] = [], blanks: string[] = [];
  const facts: Prompt[] = [];
  let firstBlank: Prompt | undefined;
  let steps: string[] = [], source = '';
  for (const lesson of lessons) {
    const lines = sourceLines(lesson.markdown);
    const title = plain(lesson.title) || 'This lesson';
    if (!steps.length) { steps = ordered(lines); if (steps.length) source = title; }
    const prose = sentences(lines);
    // A coach can frame decisions around distinct statements from a paragraph.
    // Only use complete source excerpts as choices, never infer a sequence.
    if (coaching && facts.length < 4) {
      for (const line of prose) {
        if (/^\s*(?:#|\d+[.)]|[-*+]\s)/.test(line)) continue;
        for (const sentence of line.split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
          const text = plain(sentence);
          if (text.length < 16 || text.length > 220 || /[?<>]/.test(text) || key(text) === key(title) ||
            facts.some(f => key(f.answer) === key(text))) continue;
          facts.push({ lesson: title, question: 'Which rule applies here?', answer: text });
          if (facts.length === 4) break;
        }
        if (facts.length === 4) break;
      }
    }
    const question = plain(lesson.recall?.question ?? ''), answer = plain(lesson.recall?.answer ?? '');
    if (question && answer) {
      const prompt = { question, answer, lesson: title };
      cards.push(prompt);
      if (answer.length <= 240 && !pairs.some(p => key(p.answer) === key(answer) || key(p.question) === key(question))) pairs.push(prompt);
    } else {
      const excerpt = prose.map(plain).find(line => line.length >= 4 && line.length <= 500 && key(line) !== key(title));
      if (excerpt) cards.push({ question: 'What do you remember about “' + title + '”?', answer: excerpt, lesson: title });
    }
    for (const line of prose) {
      if (blanks.length >= 6) break;
      const blank = cloze(line);
      if (blank && !blanks.includes(blank.blank)) {
        blanks.push(blank.blank);
        firstBlank ??= { lesson: title, question: 'What detail is missing?', answer: blank.text };
      }
    }
  }
  const type = requested !== 'auto' ? requested : coaching
    ? steps.length ? 'branching' : pairs.length >= 2 || facts.length >= 2 ? 'quiz' : 'cards'
    : steps.length ? 'sequence' : pairs.length >= 3 ? 'quiz' : cards.length && lessons.some(l => l.recall) ? 'cards' : blanks.length ? 'blanks' : 'cards';
  if (type === 'sequence' && !steps.length) problem('Use a numbered list of 3–8 distinct, short steps in one lesson, or choose another game.');
  if (type === 'cards' && !cards.length) problem('Add a short lesson paragraph or a recall question to make cards.');
  if (type === 'blanks' && !blanks.length) problem('Add a short sentence with a keyword to hide, or choose recall cards.');
  // A corrected handover needs an explicit key even with a model. Two
  // unrelated facts from prose do not establish an order or a mismatch.
  const handover = type === 'roleplay' || type === 'mistake';
  const choices = !handover && coaching && pairs.length < 2 && !steps.length ? facts : pairs;
  if ((handover || type === 'branching' || type === 'quiz') && !steps.length && choices.length < 2)
    problem('Use a numbered procedure or at least two different recall questions with short, distinct answers.');
  const orderedPractice = !!steps.length && (handover || type === 'sequence' || type === 'branching' || (type === 'quiz' && pairs.length < 2));
  let prompts: Prompt[] = steps.length && (handover || type === 'branching' || pairs.length < 2)
    ? steps.map((answer, i) => ({ answer, lesson: source, question: i === 0 ? 'Which step comes first?' : 'You just finished “' + steps[i - 1] + '” What comes next?' }))
    : choices.slice(0, 8);
  if (coaching) {
    if (type === 'cards') prompts = cards.slice(0, 12);
    if (type === 'sequence') prompts = [{ lesson: source, question: 'Where does this procedure begin?', answer: steps[0] }];
    if (type === 'blanks' && firstBlank) prompts = [firstBlank];
  }
  return { type, steps, source, prompts, cards: cards.slice(0, 12), blanks, orderedPractice, reflection: orderedPractice || handover };
}

// Vary both the distractors and the position of the correct answer.
function options(prompts: Prompt[], i: number) {
  const others = [...prompts.slice(i + 1), ...prompts.slice(0, i)];
  const answers = [prompts[i].answer, ...others.slice(0, 2).map(p => p.answer)];
  const pos = (i + 1) % answers.length;
  answers.unshift(...answers.splice(-pos, pos));
  return answers;
}

interface Field { name: string; fields?: Field[]; default?: unknown }
// Use the reviewed library's own translations, accessibility labels and
// behaviour defaults. List items and scored answers are populated below.
function defaults(fields: Field[]): Record<string, any> {
  return Object.fromEntries(fields.flatMap(field => field.fields ? [[field.name, defaults(field.fields)]] :
    field.default !== undefined ? [[field.name, field.default]] : []));
}

function explanation(p: Prompt) {
  const citation = 'From “' + p.lesson + '” — ' + p.answer;
  return p.feedback ? p.feedback + ' ' + citation : citation;
}

type Alternative = { text: string; nextContentId: number; feedback: { title?: string; subtitle?: string } };
function branchNode(title: string, question: string, alternatives: Alternative[]) {
  return {
    feedback: {}, showContentTitle: false, proceedButtonText: 'Continue', forceContentFinished: 'useBehavioural',
    nextContentId: -1, contentBehaviour: 'useBehavioural',
    type: {
      library: 'H5P.BranchingQuestion 1.0', subContentId: randomUUID(),
      metadata: { title, contentType: 'Branching Question', license: 'U' },
      params: { branchingQuestion: { question, alternatives } },
    },
  };
}

function branching(params: Record<string, any>, title: string, prompts: Prompt[], steps: string[]) {
  const scenario = params.branchingScenario;
  scenario.title = title;
  scenario.startScreen = { startScreenTitle: escapeHtml(title), startScreenSubtitle: 'Make each decision from memory. If you miss one, use the clue and try the route again.' };
  scenario.endScreens = [{ contentId: -1, endScreenTitle: 'You found the route', endScreenSubtitle: 'You made all ' + prompts.length + ' decisions. Can you explain each one without the choices?', endScreenScore: 0 }];
  scenario.behaviour.randomizeBranchingQuestions = true;
  scenario.l10n.startScreenButtonText = 'Start';
  scenario.l10n.endScreenButtonText = 'Play again';
  scenario.content = prompts.map(({ question, answer }, i) =>
    branchNode('Decision ' + (i + 1), '<p>' + escapeHtml(question) + '</p>', options(prompts, i).map(choice => ({
      text: escapeHtml(choice), nextContentId: choice === answer && i + 1 < prompts.length ? i + 1 : -1,
      feedback: choice === answer ? {} : {
        title: 'Try decision ' + (i + 1) + ' again',
        subtitle: escapeHtml((prompts[i].feedback && steps.length
          ? steps.indexOf(choice) > i ? 'That comes later. ' : 'You already did that. '
          : '') + explanation(prompts[i])),
      },
    }))));
}

function teammateQuestion(p: Prompt, i: number, steps: string[], last: boolean) {
  if (!steps.length) {
    const lead = i === 0 ? 'Before you go, can I check something?' : last ? 'One last thing.' : 'I’m looking at my notes.';
    return lead + ' ' + p.question;
  }
  if (i === 0) return 'I’m taking over. Can you talk me through “' + p.lesson + '”? Where do I start?';
  const previous = '“' + steps[i - 1] + '”';
  if (last) return 'I’ve got ' + previous + ' How do I finish?';
  return i % 2 ? 'After ' + previous + ' what comes next?' : 'I just finished this part — ' + previous + ' What should I do now?';
}

function roleplay(scenario: Record<string, any>, title: string, prompts: Prompt[], steps: string[]) {
  scenario.title = title;
  scenario.startScreen = {
    startScreenTitle: escapeHtml(title),
    startScreenSubtitle: 'Your shift is ending. A new teammate is taking over. Choose what to tell them and check the lesson together if you disagree.',
  };
  scenario.endScreens = [{ contentId: -1, endScreenTitle: 'Handover complete',
    endScreenSubtitle: '“Thanks, I can take it from here.”', endScreenScore: 0 }];
  scenario.behaviour.randomizeBranchingQuestions = true;
  scenario.l10n.startScreenButtonText = 'Meet your teammate';
  scenario.l10n.endScreenButtonText = 'Practice again';
  // An incorrect reply opens a read-back turn with the source in view.
  // Both paths rejoin the conversation, including after a second miss.
  function turn(p: Prompt, i: number, check: boolean) {
    const last = i === prompts.length - 1;
    const next = last ? -1 : 2 * i + 2;
    const context = steps.length ? 'Step ' + (i + 1) : p.question;
    const question = '<p><strong>Teammate</strong></p>' + (check
      ? '<p>Wait, can we check that together? Which reply should I write down?</p>' +
        '<p><strong>' + escapeHtml(p.lesson) + '</strong> · ' + escapeHtml(context) + '</p><p>' + escapeHtml(p.answer) + '</p>'
      : '<p>' + escapeHtml(teammateQuestion(p, i, steps, last)) + '</p>');
    return branchNode((check ? 'Read-back ' : 'Handover ') + (i + 1), question, options(prompts, i).map(choice => {
      const correct = choice === p.answer;
      const readBack = !correct && !check;
      return {
        text: escapeHtml(choice), nextContentId: readBack ? 2 * i + 1 : next,
        feedback: readBack || (correct && !p.feedback) ? {} : {
          title: correct ? 'That matches my notes' : 'Let’s correct my notes',
          subtitle: escapeHtml(explanation(p)),
        },
      };
    }));
  }
  scenario.content = prompts.flatMap((p, i) => [turn(p, i, false), turn(p, i, true)]);
}

// Swap one recorded answer with another source answer. Preserve the other
// entries and include the original key in feedback, never as a new procedure.
function mistake(prompts: Prompt[], index: number, ordered: boolean) {
  const p = prompts[index], mixed = (index + 1) % prompts.length;
  const rows = prompts.map((_, offset) => (index + offset) % prompts.length);
  const shown = rows.filter(i => prompts.length === 2 || i !== mixed).slice(0, 3).sort((a, b) => a - b);
  const cue = (i: number) => ordered ? 'Step ' + (i + 1) : prompts[i].question;
  const entries = shown.map(i => cue(i) + ' — ' + prompts[i === index ? mixed : i].answer);
  return {
    question: 'This practice handover contains one mistake. Which entry ' +
      (ordered ? 'doesn’t match “' + p.lesson + '”?' : 'has the wrong answer?'),
    options: entries, answerIndex: shown.indexOf(index),
    explanation: 'Correction for ' + cue(index) + ' — ' + p.answer + '\nFrom “' + p.lesson + '”.' +
      (p.feedback ? '\n' + p.feedback : ''),
  };
}

export async function buildTrainingActivity(lessons: TrainingLesson[], requested: Format, customTitle: string | undefined,
  pathTitle: string, storage: ILibraryStorage, plan?: GamePlan) {
  const { type, steps, source, prompts, cards, blanks, orderedPractice, reflection } = trainingMaterial(lessons, requested, !!plan);
  if (plan) {
    // Derive every key again from the lessons. Only the checked wording can
    // cross this boundary. Keep the remaining steps of longer procedures.
    if (plan.type !== type || plan.items.length !== Math.min(4, prompts.length) ||
      plan.items.some((item, i) => item.proof !== prompts[i].answer)) {
      throw new StudioError(422, 'The practice questions no longer match these lessons.');
    }
    for (const [i, item] of plan.items.entries()) {
      // A fluent prompt can claim the correct step already happened. Keep the
      // actual decision point fixed and use free text for reflection instead.
      prompts[i] = reflection
        ? { ...prompts[i], feedback: item.feedback + ' ' + item.scenario }
        : { ...prompts[i], question: item.scenario, feedback: item.feedback };
    }
  }
  const title = customTitle ?? (pathTitle + ' · ' + labels[type]);
  if (type === 'quiz' || type === 'cards' || type === 'mistake') {
    const deck = type === 'cards' ? { kind: 'flashcards', items: { cards: (plan ? prompts : cards).map(p => ({ front: p.question, back: p.answer })) } } :
      { kind: 'quiz', items: prompts.map((p, i) => {
        if (type === 'mistake') return mistake(prompts, i, orderedPractice);
        const choices = options(prompts, i);
        return { question: p.question, options: choices, answerIndex: choices.indexOf(p.answer), explanation: explanation(p) };
      }) };
    const content = deckParameters({ ...deck, title }, await storage.getInstalledLibraryNames());
    if (type === 'mistake') {
      // The question number must not give away which entry was changed.
      (content.params.params as { randomQuestions: boolean }).randomQuestions = true;
    }
    if (plan && type === 'cards') {
      const { dialogs } = content.params.params as { dialogs: { tips: { back?: string } }[] };
      for (const [i, item] of plan.items.entries()) dialogs[i].tips.back = escapeHtml(item.feedback + ' From “' + cards[i].lesson + '”');
    }
    return { type, content };
  }
  const [machineName, majorVersion, minorVersion] = ({
    sequence: ['H5P.SortParagraphs', 0, 11], branching: ['H5P.BranchingScenario', 1, 8],
    roleplay: ['H5P.BranchingScenario', 1, 8], blanks: ['H5P.Blanks', 1, 14],
  } as const)[type];
  const ref = { machineName, majorVersion, minorVersion };
  await requireUsableLibrary(storage, ref);
  const params = defaults(JSON.parse(await storage.getFileAsString(ref, 'semantics.json')));
  if (type === 'branching') branching(params, title, prompts, steps);
  else if (type === 'roleplay') roleplay(params.branchingScenario, title, prompts, steps);
  else {
    const opener = plan && !orderedPractice ? '<p>' + escapeHtml(prompts[0].question) + '</p>' : '';
    params.overallFeedback = [{ from: 0, to: 99, feedback: plan ? escapeHtml(explanation(prompts[0])) : 'Review the lesson and try once more.' },
      { from: 100, to: 100, feedback: 'You got every one. Try again tomorrow from memory.' }];
    if (type === 'sequence') {
      params.taskDescription = opener + '<p>Put the steps from “' + escapeHtml(source) + '” in order.</p>';
      params.paragraphs = steps.map(escapeHtml);
      params.behaviour.applyPenalties = false;
    } else {
      if (plan) params.text = opener + '<p>Fill in the missing words.</p>';
      params.questions = blanks;
      params.behaviour.caseSensitive = false;
    }
  }
  const library = machineName + ' ' + majorVersion + '.' + minorVersion;
  return { type, content: saveSchema.parse({ library, params: { metadata: { title, license: 'U', defaultLanguage: 'en' }, params } }) };
}
