import { describe, expect, it } from 'vitest';
import { Clay, CommandError } from '../src/core/clay';
import { parseProject, slugify } from '../src/core/project';
import { SHAPE_NAMES } from '../src/core/shapes';

describe('command layer', () => {
  it('starts empty and builds a crate from a command', () => {
    const clay = new Clay();
    expect(clay.model.geometry).toBeNull();
    const info = clay.run('new', { shape: 'crate', size: [0.8, 0.5, 0.5] }) as { shape: string; triangles: number };
    expect(info.shape).toBe('crate');
    expect(info.triangles).toBeGreaterThan(0);
    const box = clay.model.geometry!.boundingBox!;
    expect(box.min.y).toBeCloseTo(0); // base on the ground
    expect(box.max.y).toBeCloseTo(0.5);
    expect(box.max.x - box.min.x).toBeCloseTo(0.8);
    expect(box.max.z - box.min.z).toBeCloseTo(0.5);
    expect((box.max.x + box.min.x) / 2).toBeCloseTo(0); // centred
  });

  it('builds every starting shape standing on y = 0 at its size', () => {
    for (const shape of SHAPE_NAMES) {
      const clay = new Clay();
      clay.run('new', { shape, size: [1, 2, 3] });
      const box = clay.model.geometry!.boundingBox!;
      expect(box.min.y, shape).toBeCloseTo(0);
      expect(box.max.y, shape).toBeCloseTo(2);
      expect(box.max.x - box.min.x, shape).toBeCloseTo(1);
      expect(box.max.z - box.min.z, shape).toBeCloseTo(3);
    }
  });

  it('undoes and redoes without limit, and a new step clears redo', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'crate' });
    clay.run('new', { shape: 'sphere' });
    clay.run('new', { shape: 'plank' });
    expect(clay.model.shape).toBe('plank');
    expect(clay.run('undo', { count: 2 })).toEqual({ undone: 2 });
    expect(clay.model.shape).toBe('crate');
    clay.run('redo');
    expect(clay.model.shape).toBe('sphere');
    clay.run('new', { shape: 'cube' });
    expect(clay.canRedo).toBe(false);
    clay.run('undo', { count: 99 });
    expect(clay.model.geometry).toBeNull();
  });

  it('reports bad input in plain words', () => {
    const clay = new Clay();
    expect(() => clay.run('new', { shape: 'dragon' })).toThrow(/must be one of/);
    expect(() => clay.run('new', { shape: 'crate', size: [1, 2] })).toThrow(/width, height, depth/);
    expect(() => clay.run('new', { shape: 'crate', colour: 'red' })).toThrow(/unknown option "colour"/);
    expect(() => clay.run('fly')).toThrow(CommandError);
    expect(() => clay.run('export')).toThrow(/no model yet/);
  });

  it('notifies listeners on every change', () => {
    const clay = new Clay();
    const reasons: string[] = [];
    clay.onChange((r) => reasons.push(r));
    clay.run('new', { shape: 'crate' });
    clay.run('rename', { name: 'Earth crate' });
    clay.run('undo');
    clay.run('redo');
    expect(reasons).toEqual(['step', 'settings', 'undo', 'redo']);
  });

  it('describes the model and its game budget', () => {
    const clay = new Clay();
    clay.run('rename', { name: 'earth crate' });
    clay.run('new', { shape: 'crate' });
    const d = clay.run('describe') as { game_ready: string; budget_triangles: number; text: string };
    expect(d.game_ready).toBe('green');
    expect(d.budget_triangles).toBe(3000);
    expect(d.text).toContain('earth crate');
    clay.run('new', { shape: 'sphere' });
    clay.run('budget', { budget: 'hero' });
    expect((clay.run('describe') as { budget_triangles: number }).budget_triangles).toBe(25000);
  });

  it('lists every command in help()', () => {
    const names = (new Clay().run('help') as { name: string }[]).map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['new', 'undo', 'redo', 'describe', 'save', 'open', 'export']));
  });
});

describe('.clay files', () => {
  it('round-trips a project through save and open', () => {
    const a = new Clay();
    a.run('rename', { name: 'Earth Crate' });
    a.run('new', { shape: 'crate', size: [0.9, 0.6, 0.6] });
    a.run('checkpoint', { label: 'before lid' });
    const { fileName, text } = a.run('save') as { fileName: string; text: string };
    expect(fileName).toBe('earth_crate.clay');
    expect(JSON.parse(text).steps).toEqual([{ cmd: 'new', args: { shape: 'crate', size: [0.9, 0.6, 0.6] } }]);

    const b = new Clay();
    b.run('open', { text });
    expect(b.project.name).toBe('Earth Crate');
    expect(b.project.checkpoints[0].label).toBe('before lid');
    expect(b.model.triangles).toBe(a.model.triangles);
  });

  it('rejects files that are not Clay projects, leaving the current one alone', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'cube' });
    expect(() => clay.run('open', { text: 'not json' })).toThrow(/not a Clay project/);
    expect(() => clay.run('open', { text: '{"format":"clay","version":7,"name":"x","steps":[]}' })).toThrow(/newer version/);
    expect(() =>
      clay.run('open', { text: '{"format":"clay","version":1,"name":"x","steps":[{"cmd":"warp","args":{}}]}' }),
    ).toThrow(/does not know yet/);
    expect(clay.model.shape).toBe('cube');
  });

  it('makes safe file names', () => {
    expect(slugify('Earth Crate!')).toBe('earth_crate');
    expect(slugify('Vampírinn')).toBe('vampirinn');
    expect(slugify('   ')).toBe('untitled');
    expect(parseProject('{"format":"clay","version":1,"name":"a","steps":[]}').settings.budget).toBe('prop');
  });
});
