export const characters = ['bot', 'cat', 'dog', 'fox', 'bunny', 'frog', 'owl', 'axolotl',
  'mouse', 'bird', 'dragon', 'raccoon', 'octopus', 'ghost', 'blob', 'bloub'] as const;
export const eyes = ['normal', 'happy', 'sleepy', 'visor', 'wink', 'hearts', 'stars', 'bright'] as const;
export const cheeks = ['none', 'blush', 'freckles', 'stars'] as const;
export const glasses = ['none', 'round', 'square', 'shades'] as const;
export const hats = ['none', 'antenna', 'halo', 'headphones', 'crown', 'sprout', 'beanie', 'cap',
  'flower', 'bow', 'hardhat', 'party'] as const;
export const outfits = ['none', 'scarf', 'bowtie', 'bandana', 'medal', 'satchel', 'collar', 'cape'] as const;
export const scenes = ['library', 'moonlight', 'meadow', 'studio', 'lookout', 'bay', 'orbit', 'arcade'] as const;
export const moods = ['idle', 'thinking', 'talking', 'celebrating'] as const;
export const maxLooks = 12;
export type MascotMood = typeof moods[number];
export interface BotLook {
  name: string;
  species: typeof characters[number];
  bodyColor: string;
  accentColor: string;
  gearColor: string | null;
  eyes: typeof eyes[number];
  cheeks: typeof cheeks[number];
  glasses: typeof glasses[number];
  accessory: typeof hats[number];
  outfit: typeof outfits[number];
  scene: typeof scenes[number];
}

export interface ReplyStyle {
  tone: 'friendly' | 'direct' | 'coach' | 'curious';
  length: 'auto' | 'short' | 'detailed';
  teaching: 'auto' | 'steps' | 'example' | 'practice';
}
export const defaultStyle: ReplyStyle = { tone: 'friendly', length: 'auto', teaching: 'auto' };

// Earlier servers saved just one accessory, including scarves.
export type MascotConfig = Pick<BotLook, 'name' | 'species' | 'bodyColor' | 'accentColor' | 'eyes'> &
  Partial<Pick<BotLook, 'gearColor' | 'glasses' | 'cheeks' | 'scene' | 'outfit'>> & {
    accessory: BotLook['accessory'] | 'scarf';
    enabled?: boolean;
    animate?: boolean;
    milestones?: boolean;
    assistant?: ReplyStyle;
    looks?: BotLook[];
    revision?: number;
  };

export const DEFAULT_MASCOT: BotLook & Pick<MascotConfig, 'enabled' | 'animate' | 'milestones'> = {
  name: 'Pixel', species: 'bot', bodyColor: '#6c8cff', accentColor: '#8b5cf6', gearColor: null,
  eyes: 'normal', cheeks: 'none', glasses: 'none', accessory: 'antenna', outfit: 'none', scene: 'library',
};

export type WorkspaceBot = { revision: number; profile: MascotConfig | null };
export function activeBot(state: {
  user: { mascot?: MascotConfig | null } | null;
  spaces: { id: string; personalBot?: WorkspaceBot }[];
  currentSpaceId: string | null;
}): MascotConfig {
  const current = state.user && state.spaces.find(space => space.id === state.currentSpaceId);
  return current?.personalBot?.profile ?? state.user?.mascot ?? DEFAULT_MASCOT;
}

// Select fields explicitly. Saving a look never captures other looks, the
// account's visibility, its revision, or the transient expression preview.
export function lookOf(config: MascotConfig): BotLook {
  const c = { ...DEFAULT_MASCOT, ...config };
  return {
    name: c.name.trim(), species: c.species, bodyColor: c.bodyColor.toLowerCase(), accentColor: c.accentColor.toLowerCase(),
    gearColor: c.gearColor?.toLowerCase() ?? null, eyes: c.eyes, cheeks: c.cheeks, glasses: c.glasses,
    accessory: c.accessory === 'scarf' ? 'none' : c.accessory,
    outfit: c.accessory === 'scarf' ? 'scarf' : c.outfit, scene: c.scene,
  };
}

export const palettes = [
  ['Blueberry', DEFAULT_MASCOT.bodyColor, DEFAULT_MASCOT.accentColor],
  ['Lagoon', '#45c4bd', '#3057b9'],
  ['Clover', '#9dce66', '#247860'],
  ['Honey', '#ffc659', '#df612c'],
  ['Rose', '#ff939e', '#ad3564'],
  ['Lilac', '#bc9af8', '#673cc1'],
  ['Ice', '#b6dffd', '#4a73c2'],
  ['Peach', '#ffad7c', '#cc434c'],
  ['Matcha', '#bbdb9b', '#af583e'],
  ['Pebble', '#a2aec2', '#41516b'],
  ['Pearl', '#eee4cf', '#bf8557'],
  ['Sorbet', '#fbafda', '#8357cb'],
] as const;

function preset(name: string, species: BotLook['species'], palette: typeof palettes[number][0], extra: Partial<BotLook>): BotLook {
  const [, bodyColor, accentColor] = palettes.find(item => item[0] === palette)!;
  return { ...DEFAULT_MASCOT, name, species, bodyColor, accentColor, accessory: 'none', ...extra };
}

export const starterLooks = [
  preset('Maple', 'owl', 'Honey', { glasses: 'round', outfit: 'scarf', gearColor: '#b44845' }),
  preset('Orbit', 'bot', 'Ice', { eyes: 'stars', accessory: 'headphones', scene: 'moonlight' }),
  preset('Pond', 'frog', 'Clover', { accessory: 'sprout', cheeks: 'freckles', outfit: 'satchel', scene: 'meadow' }),
  preset('Lyra', 'axolotl', 'Sorbet', { eyes: 'bright', cheeks: 'blush', accessory: 'crown', scene: 'moonlight' }),
  preset('Clover', 'fox', 'Peach', { eyes: 'happy', accessory: 'beanie', outfit: 'scarf', gearColor: '#168678', scene: 'meadow' }),
  preset('Bandit', 'raccoon', 'Pebble', { accessory: 'cap', outfit: 'bandana', gearColor: '#e64c56', scene: 'studio' }),
  preset('Mochi', 'bunny', 'Pearl', { cheeks: 'blush', accessory: 'flower', outfit: 'bowtie', gearColor: '#ec6383', scene: 'meadow' }),
  preset('Inky', 'octopus', 'Lilac', { eyes: 'wink', accessory: 'halo', cheeks: 'stars', scene: 'moonlight' }),
  preset('Pico', 'bird', 'Matcha', { eyes: 'bright', accessory: 'beanie', outfit: 'scarf', gearColor: '#e94727', scene: 'lookout' }),
  preset('Skipper', 'dog', 'Honey', { glasses: 'shades', accessory: 'cap', outfit: 'bandana', gearColor: '#36499a', scene: 'bay' }),
  preset('Nova', 'cat', 'Pearl', { eyes: 'stars', accessory: 'halo', outfit: 'cape', cheeks: 'stars', gearColor: '#8853ea', scene: 'orbit' }),
  preset('Chip', 'dragon', 'Lagoon', { eyes: 'visor', accessory: 'headphones', gearColor: '#ff843c', scene: 'arcade' }),
];

const pick = <T,>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];
export function randomName(current: string) {
  return pick(['Pixel', 'Flynn', 'Bit', 'Nova', 'Gears', 'Sprout', 'Ziggy', 'Tinker', 'Ember', 'Waffle', 'Comet',
    'Juno', 'Rune', 'Pip', 'Bolt', 'Fern', 'Echo', 'Mochi', 'Clank', 'Widget'].filter(n => n !== current));
}

// Shuffling clothes never changes a name or an account preference.
export function randomLook(current: BotLook, keepCharacter: boolean): BotLook {
  const [, bodyColor, accentColor] = pick(palettes.filter(p => p[1] !== current.bodyColor));
  return {
    ...current, species: keepCharacter ? current.species : pick(characters.filter(s => s !== current.species)),
    bodyColor, accentColor, gearColor: null, eyes: pick(eyes), cheeks: pick(cheeks),
    accessory: pick(hats), outfit: pick(outfits), glasses: pick(['none', 'none', 'none', 'round', 'square'] as const),
  };
}

export type BotDraft = BotLook & { enabled: boolean; animate: boolean; milestones: boolean; looks: BotLook[]; assistant: ReplyStyle };
export interface BotHistory {
  present: BotDraft;
  past: BotDraft[];
  future: BotDraft[];
  group?: string;
}
export function startDraft(config: MascotConfig | null | undefined): BotHistory {
  return {
    present: {
      ...lookOf(config ?? DEFAULT_MASCOT), enabled: config?.enabled !== false, animate: config?.animate !== false,
      milestones: config?.milestones !== false,
      assistant: config?.assistant ?? defaultStyle,
      looks: (config?.looks ?? []).map(lookOf),
    },
    past: [], future: [],
  };
}

export type BotAction = 'undo' | 'redo' | { edit: Partial<BotDraft>; group?: string } | { load: MascotConfig };
export function editDraft(state: BotHistory, action: BotAction): BotHistory {
  const { past, present, future } = state;
  if (action === 'undo') return past.length
    ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] } : state;
  if (action === 'redo') return future.length
    ? { past: [...past, present], present: future[0], future: future.slice(1) } : state;
  if ('load' in action) return startDraft(action.load);
  const next = { ...present, ...action.edit };
  if (JSON.stringify(present) === JSON.stringify(next)) return state;
  return {
    past: action.group && action.group === state.group ? past : [...past.slice(-39), present],
    present: next, group: action.group, future: [],
  };
}
