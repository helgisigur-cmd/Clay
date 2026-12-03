import type { WearEffect } from './mesh/paint';
import type { ShapeName, Vec3 } from './types';

/**
 * Suggestions from plain words: a starting shape from a one-line request
 * ("an old waterlogged crate of earth"), paint from a mood ("waterlogged and
 * rotten"), and a skeleton for a shape. Each suggestion is a list of
 * ordinary commands, so it can be shown as a script, run, and undone.
 *
 * This is a small word library, not a language model: it knows the things
 * Clay's first project needs (crates, rocks, barrels, planks, figures,
 * animals) and the moods of a damp ship's hold. Claude, through the MCP
 * server, can do the rest with the same commands.
 */

export interface Call {
  name: string;
  args: Record<string, unknown>;
}

const call = (name: string, args: Record<string, unknown> = {}): Call => ({ name, args });

/** One script line, e.g. paint.region(region="lid", preset="earth"). */
export function formatCall(c: Call): string {
  const parts = Object.entries(c.args).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
  return `${c.name}(${parts.join(', ')})`;
}

export function formatScript(calls: Call[], comment?: string): string {
  return [...(comment ? [`# ${comment}`] : []), ...calls.map(formatCall)].join('\n');
}

/** A whole word, or its plural: "rock" matches "rocks" but "man" does not match "many". */
const wordRe = (w: string) => new RegExp(`\\b${w}(?:s|es)?\\b`, 'i');
const has = (text: string, words: string[]) => words.some((w) => wordRe(w).test(text));

interface Thing {
  words: string[];
  label: string;
  build(text: string, scale: number): Call[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sized = (s: Vec3, k: number): Vec3 => s.map((v) => r3(v * k)) as Vec3;

/** Body colours for a dressed figure, by bone region. */
function dress(regions: Record<string, string>): Call[] {
  return Object.entries(regions).map(([region, paint]) =>
    paint.startsWith('#') ? call('paint.region', { region, color: paint }) : call('paint.region', { region, preset: paint }));
}

const THINGS: Thing[] = [
  {
    words: ['crate', 'box', 'chest', 'coffin', 'case'],
    label: 'a wooden crate with a lid',
    build(text, k) {
      const coffin = has(text, ['coffin']);
      const size = sized(coffin ? [0.6, 0.45, 1.9] : [0.8, 0.5, 0.5], k);
      const [w, h, d] = size;
      const calls = [
        call('new', { shape: 'crate', size }),
        call('region.box', { name: 'lid', min: [r3(-w), r3(h * 0.88), r3(-d)], max: [r3(w), r3(h + 0.05), r3(d)] }),
        call('region.box', { name: 'bottom', min: [r3(-w), -0.05, r3(-d)], max: [r3(w), r3(h * 0.1), r3(d)] }),
        call('bones.template', { template: 'prop' }),
        call('bones.autoskin'),
      ];
      return calls;
    },
  },
  {
    words: ['rock', 'stone', 'boulder', 'pebble', 'cobble'],
    label: 'a rough rock',
    build(text, k) {
      const size = sized(has(text, ['pebble', 'cobble']) ? [0.18, 0.12, 0.15] : [0.55, 0.38, 0.48], k);
      return [
        call('new', { shape: 'sphere', size }),
        call('sculpt.region', { region: 'all', tool: 'roughen', strength: 1 }),
        call('sculpt.region', { region: 'all', tool: 'roughen', strength: 0.7 }),
        call('region.box', { name: 'bottom', min: [r3(-size[0]), -0.05, r3(-size[2])], max: [r3(size[0]), r3(size[1] * 0.12), r3(size[2])] }),
        call('sculpt.region', { region: 'bottom', tool: 'flatten', strength: 1 }),
        call('paint.region', { region: 'all', preset: 'stone' }),
        call('paint.wear', { effect: 'dirt_in_cracks', amount: 0.6 }),
      ];
    },
  },
  {
    words: ['barrel', 'keg', 'cask', 'tub', 'bucket'],
    label: 'a barrel with iron hoops',
    build(text, k) {
      const size = sized(has(text, ['bucket', 'tub']) ? [0.35, 0.35, 0.35] : [0.55, 0.85, 0.55], k);
      const [w, h, d] = size;
      const band = (y: number) => ({ min: [r3(-w), r3(h * (y - 0.035)), r3(-d)], max: [r3(w), r3(h * (y + 0.035)), r3(d)] });
      return [
        call('new', { shape: 'cylinder', size }),
        call('paint.region', { region: 'all', preset: 'wood' }),
        call('region.box', { name: 'hoops', ...band(0.15) }),
        call('region.box', { name: 'hoops', ...band(0.85), add: true }),
        call('region.box', { name: 'middle', min: [r3(-w), r3(h * 0.25), r3(-d)], max: [r3(w), r3(h * 0.75), r3(d)] }),
        call('sculpt.region', { region: 'middle', tool: 'inflate', strength: 0.8 }),
        call('sculpt.region', { region: 'hoops', tool: 'inflate', strength: 0.35 }),
        call('paint.region', { region: 'hoops', preset: 'rusty_iron' }),
      ];
    },
  },
  {
    words: ['plank', 'board', 'beam', 'shelf', 'door', 'oar'],
    label: 'a wooden plank',
    build(text, k) {
      const door = has(text, ['door']);
      return [
        call('new', { shape: 'plank', size: sized(door ? [0.9, 2, 0.06] : [1.2, 0.04, 0.2], k) }),
        ...(door ? [call('bones.template', { template: 'prop' })] : []),
      ];
    },
  },
  {
    words: ['vampire', 'dracula', 'nosferatu', 'undead', 'ghoul', 'zombie', 'corpse'],
    label: 'a pale figure in black (the vampire)',
    build(_text, k) {
      return [
        call('new', { shape: 'figure', size: sized([1.7, 1.82, 0.3], k) }),
        ...rigFor('figure'),
        call('paint.region', { region: 'all', preset: 'cloth' }),
        ...dress({ torso: '#17131c', arms: '#17131c', legs: '#1d1a22', feet: '#0e0c10', head: 'dead_skin', neck: 'dead_skin', hands: 'dead_skin' }),
      ];
    },
  },
  {
    words: ['sailor', 'captain', 'seaman', 'deckhand', 'fisherman', 'pirate'],
    label: 'a sailor figure',
    build(_text, k) {
      return [
        call('new', { shape: 'figure', size: sized([1.7, 1.75, 0.3], k) }),
        ...rigFor('figure'),
        call('paint.region', { region: 'all', preset: 'cloth' }),
        ...dress({ torso: '#26324d', arms: '#26324d', legs: '#cfc8b4', feet: '#2b211a', head: 'pale_skin', neck: 'pale_skin', hands: 'pale_skin' }),
      ];
    },
  },
  {
    words: ['person', 'people', 'man', 'men', 'woman', 'women', 'figure', 'character', 'human', 'body', 'villager', 'child', 'kid'],
    label: 'a plain figure with bones',
    build(text, k) {
      const child = has(text, ['child', 'kid']);
      return [
        call('new', { shape: 'figure', size: sized(child ? [1.0, 1.15, 0.22] : [1.7, 1.75, 0.3], k) }),
        ...rigFor('figure'),
        call('paint.region', { region: 'all', preset: 'cloth' }),
        ...dress({ head: 'pale_skin', neck: 'pale_skin', hands: 'pale_skin' }),
      ];
    },
  },
  {
    words: ['dog', 'cat', 'wolf', 'rat', 'fox', 'horse', 'pig', 'goat', 'sheep', 'animal', 'creature', 'beast', 'hound'],
    label: 'a four-legged animal',
    build(text, k) {
      const sizes: [string[], Vec3][] = [
        [['rat', 'mouse'], [0.08, 0.12, 0.25]],
        [['cat'], [0.16, 0.3, 0.5]],
        [['horse'], [0.6, 1.7, 2.2]],
        [['pig', 'goat', 'sheep'], [0.35, 0.7, 1.0]],
      ];
      const size = sizes.find(([w]) => has(text, w))?.[1] ?? [0.3, 0.6, 0.9];
      return [
        call('new', { shape: 'animal', size: sized(size, k) }),
        ...rigFor('animal'),
        call('paint.region', { region: 'all', color: has(text, ['wolf', 'rat']) ? '#5b5650' : '#7a5a3c' }),
      ];
    },
  },
  {
    words: ['ball', 'sphere', 'orb', 'head', 'skull', 'egg', 'apple'],
    label: 'a round shape',
    build(text, k) {
      const head = has(text, ['head', 'skull', 'face']);
      return [
        call('new', { shape: 'sphere', size: sized(head ? [0.2, 0.26, 0.23] : [0.3, 0.3, 0.3], k) }),
        ...(head ? [call('paint.region', { region: 'all', preset: has(text, ['skull']) ? 'stone' : 'pale_skin' })] : []),
      ];
    },
  },
  {
    words: ['post', 'pillar', 'column', 'log', 'pipe', 'mast', 'can', 'cylinder'],
    label: 'a cylinder',
    build(text, k) {
      const log = has(text, ['log', 'mast', 'post']);
      return [
        call('new', { shape: 'cylinder', size: sized(log ? [0.3, 1.6, 0.3] : [0.4, 0.8, 0.4], k) }),
        ...(log ? [call('paint.region', { region: 'all', preset: 'wood' })] : []),
      ];
    },
  },
  {
    words: ['cube', 'block', 'brick'],
    label: 'a block',
    build(text, k) {
      const brick = has(text, ['brick']);
      return [
        call('new', { shape: 'cube', size: sized(brick ? [0.22, 0.07, 0.11] : [0.5, 0.5, 0.5], k) }),
        ...(brick ? [call('paint.region', { region: 'all', color: '#8a4b34' })] : []),
      ];
    },
  },
];

/** The skeleton Clay suggests for a shape: template, fitted joints, auto-skin. */
export function rigFor(shape: ShapeName | null): Call[] {
  if (shape === 'figure') return [call('bones.template', { template: 'human' }), call('bones.fit'), call('bones.autoskin')];
  if (shape === 'animal') return [call('bones.template', { template: 'animal' }), call('bones.fit'), call('bones.autoskin')];
  return [call('bones.template', { template: 'prop' }), call('bones.autoskin')];
}

export const KNOWN_THINGS = THINGS.map((t) => t.words[0]);

/** A starting shape (with parts, paint and bones where it helps) from a one-line request. */
export function suggestShape(text: string): { label: string; calls: Call[] } {
  const t = text.toLowerCase();
  // The first thing named wins ("a sailor sitting on a crate" is a sailor).
  let best: { thing: Thing; at: number } | null = null;
  for (const thing of THINGS) {
    for (const w of thing.words) {
      const m = wordRe(w).exec(t);
      if (m && (!best || m.index < best.at)) best = { thing, at: m.index };
    }
  }
  if (!best) {
    throw new Error(
      `Clay does not know how to start "${text.trim()}" yet. It knows: ${THINGS.map((th) => th.words.slice(0, 3).join('/')).join(', ')}. ` +
      'Start from the nearest shape and sculpt the rest.',
    );
  }
  const scale = has(t, ['tiny']) ? 0.4 : has(t, ['small', 'little']) ? 0.65 : has(t, ['huge', 'giant']) ? 2 : has(t, ['big', 'large', 'tall']) ? 1.4 : 1;
  const calls = best.thing.build(t, scale);
  const mood = suggestMood(t);
  return { label: best.thing.label, calls: [...calls, ...mood.calls] };
}

interface Mood {
  words: string[];
  wear?: [WearEffect, number][];
  /** Material swaps: what is painted with the first preset becomes the second. */
  swap?: [string, string];
  roughen?: number;
}

const MOODS: Mood[] = [
  { words: ['waterlogged', 'wet', 'damp', 'soaked', 'sodden', 'drenched', 'sea-soaked', 'bilge'], swap: ['wood', 'wet_wood'], wear: [['grime_from_below', 0.8]] },
  { words: ['rotten', 'rotting', 'decayed', 'decaying', 'mouldy', 'moldy', 'mildew', 'festering'], wear: [['dirt_in_cracks', 0.9], ['grime_from_below', 0.45]], roughen: 0.35 },
  { words: ['old', 'worn', 'weathered', 'battered', 'ancient', 'aged', 'used', 'beaten'], wear: [['worn_edges', 0.6], ['dirt_in_cracks', 0.5]] },
  { words: ['dirty', 'muddy', 'grimy', 'filthy', 'soiled', 'earth', 'soil', 'dusty'], wear: [['dirt_in_cracks', 0.8], ['grime_from_below', 0.4]] },
  { words: ['rusty', 'rusted', 'corroded'], swap: ['clay', 'rusty_iron'], wear: [['worn_edges', 0.4]] },
  { words: ['scuffed', 'chipped', 'scratched'], wear: [['worn_edges', 0.8]] },
  { words: ['broken', 'cracked', 'damaged', 'smashed'], wear: [['dirt_in_cracks', 0.6]], roughen: 0.25 },
];

/**
 * Paint suggestions from a mood, like "waterlogged and rotten": material
 * swaps and wear effects, optionally only in one region.
 */
export function suggestMood(text: string, region?: string, materials: string[] = []): { calls: Call[]; moods: string[] } {
  const calls: Call[] = [];
  const moods: string[] = [];
  const wear = new Map<WearEffect, number>();
  let roughen = 0;
  for (const m of MOODS) {
    if (!has(text, m.words)) continue;
    moods.push(m.words[0]);
    if (m.swap && (materials.length === 0 || materials.includes(m.swap[0]))) {
      calls.push(call('paint.swap', { from: m.swap[0], to: m.swap[1], ...(region ? { region } : {}) }));
    }
    for (const [effect, amount] of m.wear ?? []) wear.set(effect, Math.max(wear.get(effect) ?? 0, amount));
    roughen = Math.max(roughen, m.roughen ?? 0);
  }
  if (roughen) calls.unshift(call('sculpt.region', { region: region ?? 'all', tool: 'roughen', strength: roughen }));
  // Dirt first, then grime, then worn edges on top.
  for (const effect of ['dirt_in_cracks', 'grime_from_below', 'worn_edges'] as WearEffect[]) {
    const amount = wear.get(effect);
    if (amount) calls.push(call('paint.wear', { effect, amount, ...(region ? { region } : {}) }));
  }
  return { calls, moods };
}
