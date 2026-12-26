import { z } from 'zod';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
// Looks are snapshots of artwork only. Keeping account flags and the shelf out
// of this schema also bounds the amount of JSON returned on every sign-in.
const look = z.object({
  name: z.string().trim().min(1).max(40),
  species: z.enum(['bot', 'cat', 'dog', 'fox', 'bunny', 'frog', 'owl', 'axolotl',
    'mouse', 'bird', 'dragon', 'raccoon', 'octopus', 'ghost', 'blob', 'bloub']),
  bodyColor: color,
  accentColor: color,
  gearColor: color.nullable().optional(),
  eyes: z.enum(['normal', 'happy', 'sleepy', 'visor', 'wink', 'hearts', 'stars', 'bright']),
  cheeks: z.enum(['none', 'blush', 'freckles', 'stars']).optional(),
  glasses: z.enum(['none', 'round', 'square', 'shades']).optional(),
  // 'scarf' was a single accessory before outfits were a separate layer.
  accessory: z.enum(['none', 'antenna', 'halo', 'headphones', 'hardhat', 'party', 'scarf',
    'bow', 'crown', 'sprout', 'beanie', 'cap', 'flower']),
  outfit: z.enum(['none', 'scarf', 'bowtie', 'bandana', 'medal', 'satchel', 'collar', 'cape']).optional(),
  scene: z.enum(['moonlight', 'library', 'meadow', 'studio', 'lookout', 'bay', 'orbit', 'arcade']).optional(),
}).strict();

// An installation may copy one portrait. It never gets the member's
// collection, animation settings, chat preferences or permissions.
export const agentPortraitInput = z.object({
  revision: z.number().int().min(0).max(2147483646),
  look: look.nullable(),
}).strict();

const replyStyle = z.object({
  tone: z.enum(['friendly', 'direct', 'coach', 'curious']),
  length: z.enum(['auto', 'short', 'detailed']),
  teaching: z.enum(['auto', 'steps', 'example', 'practice']),
}).strict();

// Use only our own sentences in the system message. No account names, artwork,
// conversation summaries, free-form instructions or values from another space.
export function assistantInstructions(value: unknown) {
  const parsed = replyStyle.safeParse(value);
  if (!parsed.success) return '';
  const { tone, length, teaching } = parsed.data;
  const choices = [
    {
      friendly: '',
      direct: 'Lead with the answer. Use plain, direct language without small talk.',
      coach: 'Use an encouraging coaching tone. Recognize concrete progress and suggest one achievable next step.',
      curious: 'Invite reflection with a short, relevant question when it would help the learner.',
    }[tone],
    {
      auto: '',
      short: 'Prefer a one- or two-sentence answer when possible.',
      detailed: 'The user prefers detail. Include the reasoning and important caveats when explaining a topic.',
    }[length],
    {
      auto: '',
      steps: 'Explain procedures in numbered steps.',
      example: 'Include a concrete, clearly labeled example when teaching.',
      practice: 'Offer one optional practice question after an explanation. Wait for the learner to answer.',
    }[teaching],
  ].filter(Boolean);
  return choices.length ? '\nPersonal reply preferences, subject to the current request and all existing rules. ' + choices.join(' ') : '';
}

const settings = look.extend({
  assistant: replyStyle.optional(),
  enabled: z.boolean().optional(),
  animate: z.boolean().optional(),
  milestones: z.boolean().optional(),
  looks: z.array(look).max(12).optional(),
});
export const workspaceBotInput = z.object({
  revision: z.number().int().min(0).max(2147483646),
  profile: settings.nullable(),
}).strict();

export const mascotInput = settings.extend({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).optional(),
}).refine(value => (value.looks === undefined && value.assistant === undefined) || value.revision !== undefined,
  'Refresh before changing saved looks or reply preferences.');
