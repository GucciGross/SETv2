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
  scene: z.enum(['moonlight', 'library', 'meadow', 'studio']).optional(),
}).strict();

export const mascotInput = look.extend({
  enabled: z.boolean().optional(),
  animate: z.boolean().optional(),
  milestones: z.boolean().optional(),
  looks: z.array(look).max(12).optional(),
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1).optional(),
}).refine(value => value.looks === undefined || value.revision !== undefined,
  'Refresh before changing saved looks.');
