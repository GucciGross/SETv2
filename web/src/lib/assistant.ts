import { defaultStyle, type ReplyStyle } from './botLooks';

export const welcome = {
  friendly: 'Ask about this screen, draft a note, or take a tour.',
  direct: 'What do you need to get done?',
  coach: 'Let’s take the next step together. Where are you stuck?',
  curious: 'What would you like to understand better?',
};

// A local example. Previewing preferences never invokes a provider.
export function replyExample({ tone, length, teaching }: ReplyStyle) {
  const intro = {
    friendly: 'Let’s review a lesson.',
    direct: 'Review one lesson.',
    coach: 'Start small. One lesson is enough for today.',
    curious: 'How much of the last lesson do you remember?',
  }[tone];
  const action = {
    auto: 'Open My Tasks and pick a lesson to revisit.',
    steps: '1. Open My Tasks.  2. Choose a lesson.  3. Try it from memory.',
    example: 'For example, sketch a process from memory, then check the lesson.',
    practice: 'Without looking, what’s the first step you’d take?',
  }[teaching];
  if (length === 'short') return teaching === 'auto' ? intro : action;
  return intro + ' ' + action + (length === 'detailed'
    ? ' Comparing your answer with the original helps you spot which step to practice next.' : '');
}

export function assistantStarters(path: string, style = defaultStyle) {
  const view = path.split('/')[4];
  const source = view === 'page' ? 'page' : view === 'notebook' ? 'notebook' : null;
  const learning = ['paths', 'practice', 'tasks', 'inbox', 'learn', 'learning'].includes(view);
  const explain = { title: 'What am I looking at?', message: 'Explain what is on my screen right now and what I can do here.' };
  const next = { title: 'Plan my next step', message: 'Help me decide what to tackle next from what you can see. If you cannot see my tasks, ask me what is on my list.' };
  const find = { title: 'Find a source', message: 'Ask what I want to find, then help me locate relevant material in this workspace. Include links to the sources you used.' };
  const topic = source ? 'this ' + source : 'the topic I’m studying';
  const study = {
    auto: { title: 'Help me study', message: 'Help me study ' + topic + '. Ask for the topic if it is unclear.' },
    steps: { title: 'Break it into steps', message: 'Walk me through ' + topic + ' one step at a time. Ask where to start if it is unclear.' },
    example: { title: 'Show an example', message: 'Show a worked example based on ' + topic + '. Ask for context if needed. Label anything invented.' },
    practice: { title: 'Quiz me', message: 'Give me one ungraded practice question about ' + topic + ' and wait for my answer. Ask for a topic if needed. Do not answer or submit an assessment for me.' },
  }[style.teaching];
  const help = view === 'settings'
    ? { title: 'Explain connections', message: 'Explain how to connect an external agent to SET. Do not request credentials or change anything.' }
    : source ? { title: 'Summarize this ' + source, message: 'Summarize this ' + source + ' with references. If it is unavailable, tell me what you need.' }
    : learning ? next : find;
  const useStudy = !!source || learning || (view !== 'settings' && style.teaching !== 'auto');
  return [help, useStudy ? study : view === 'settings' ? find : next, explain, { title: 'Show me around SET', message: null }];
}
