import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { eyesOf } from '../src/core/eyes';
import { parseProject, serializeProject } from '../src/core/project';
import { headFrame } from '../src/core/proportions';

function head(style: 'realistic' | 'cartoon' = 'realistic'): Clay {
  const clay = new Clay();
  clay.run('new', { shape: 'figure' });
  clay.run('part.add', { part: 'head', style });
  return clay;
}

/** Edges used by one triangle only: holes. */
function openEdges(clay: Clay): number {
  const idx = clay.model.mesh!.index, V = clay.model.mesh!.vertexCount;
  const count = new Map<number, number>();
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k], b = idx[t + ((k + 1) % 3)];
      const key = Math.min(a, b) * V + Math.max(a, b);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const c of count.values()) if (c === 1) open++;
  return open;
}

function frameOf(clay: Clay) {
  return headFrame(clay.model.mesh!, clay.model.rig, clay.model.regions.get('head') ?? null);
}

function eyes(clay: Clay) {
  return eyesOf(clay.model.mesh!, clay.model.regions, frameOf(clay));
}

/** Largest movement of the points in (or out of) a mask. */
function most(delta: Float32Array, mask: Uint8Array, inside: boolean): number {
  let m = 0;
  for (let v = 0; v < mask.length; v++) {
    if (!!mask[v] !== inside) continue;
    m = Math.max(m, Math.hypot(delta[v * 3], delta[v * 3 + 1], delta[v * 3 + 2]));
  }
  return m;
}

describe('eyes that move', { timeout: 120_000 }, () => {
  it('finds the sculpted eyes of both heads, puts a ball in each and keeps the head closed', () => {
    for (const [style, at, size] of [['realistic', [0.135, 0.5, 0.275], 0.065], ['cartoon', [0.17, 0.43, 0.3], 0.11]] as const) {
      const clay = head(style);
      const before = openEdges(clay);
      const f = frameOf(clay);
      const H = f.crown - f.chin;
      const r = clay.run('eyes.add', { iris: 'blue' }) as { parts: string[]; eyes: string };
      expect(r.eyes).toBe('added');
      expect(r.parts).toEqual(expect.arrayContaining(['head', 'left_eye', 'right_eye']));
      expect(openEdges(clay)).toBe(before);
      const [left, right] = eyes(clay);
      expect(left.side).toBe('left');
      // Where the head template put its eyes (in head heights), mirrored.
      expect((left.centre[0] - f.x) / H).toBeCloseTo(at[0], 1);
      expect(Math.abs((left.centre[0] - f.x) - (f.x - right.centre[0]))).toBeLessThan(1e-4);
      expect((left.centre[1] - f.chin) / H).toBeCloseTo(at[1], 1);
      expect(Math.abs(left.radius / H - size)).toBeLessThan(0.012);
      expect(left.cartoon).toBe(style === 'cartoon');
      // The front of the ball is the iris colour, glossy; the eyeball is its own piece of the model.
      const m = clay.model.mesh!, mask = clay.model.regions.get('left_eye')!;
      let front = -1;
      for (let v = 0; v < mask.length; v++) if (mask[v] && (front < 0 || m.positions[v * 3 + 2] > m.positions[front * 3 + 2])) front = v;
      expect(m.colors[front * 3]).toBeLessThan(0.05); // the pupil
      expect(m.surface[front * 2]).toBeLessThan(0.2);
      expect(clay.model.regions.get('head')!.some((x, v) => x && mask[v])).toBe(false);
    }
  });

  it('on a plain head the eyes go where the proportion rules put them', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'figure' });
    clay.run('eyes.add', {});
    const [left] = eyes(clay);
    const f = frameOf(clay);
    expect(left.centre[0]).toBeGreaterThan(f.x);
    expect(left.centre[1]).toBeGreaterThan(f.chin + 0.35 * (f.crown - f.chin));
    expect(left.centre[1]).toBeLessThan(f.chin + 0.65 * (f.crown - f.chin));
  });

  it('blinks with the lids and looks with the balls; other expressions leave the balls alone', () => {
    const clay = head();
    clay.run('expression.new', { name: 'Before', start: 'smile' });
    clay.run('eyes.add', {});
    const balls = clay.model.regions.get('left_eye')!.map((x, v) => x | clay.model.regions.get('right_eye')![v]);
    const R = eyes(clay)[0].radius;
    for (const [name, start] of [['Blink', 'blink'], ['Wink left', 'wink_left'], ['Look left', 'look_left'], ['Smile', 'smile'], ['Squint', 'squint']]) {
      clay.run('expression.new', { name, start });
    }
    const get = (n: string) => clay.model.expressions.find((e) => e.name === n)!.delta;
    // An expression made before the eyes keeps still on them.
    expect(most(get('Before'), balls, true)).toBe(0);
    expect(most(get('Blink'), balls, true)).toBe(0);
    expect(most(get('Blink'), balls, false)).toBeGreaterThan(0.3 * R);
    expect(most(get('Smile'), balls, true)).toBe(0);
    expect(most(get('Look left'), balls, false)).toBe(0);
    expect(most(get('Look left'), balls, true)).toBeGreaterThan(0.2 * R);
    expect(most(get('Squint'), balls, false)).toBeLessThan(most(get('Blink'), balls, false));
    // The upper lid comes down: points just above the left eye's opening move down; the right eye stays open in a left wink.
    const [left, right] = eyes(clay);
    const m = clay.model.mesh!;
    const lid = (c: number[], d: Float32Array) => {
      let sum = 0, n = 0;
      for (let v = 0; v < m.vertexCount; v++) {
        if (balls[v]) continue;
        const q = [m.positions[v * 3] - c[0], m.positions[v * 3 + 1] - c[1], m.positions[v * 3 + 2] - c[2]];
        if (Math.abs(q[0]) < 0.3 * R && q[1] > 0.3 * R && q[1] < 0.8 * R && q[2] > 0.5 * R) { sum += d[v * 3 + 1]; n++; }
      }
      return sum / n;
    };
    expect(lid(left.centre, get('Blink'))).toBeLessThan(-0.2 * R);
    expect(lid(left.centre, get('Wink left'))).toBeLessThan(-0.2 * R);
    expect(Math.abs(lid(right.centre, get('Wink left')))).toBeLessThan(0.02 * R);
  });

  it('eye expressions need eyes; the iris takes a name or a colour', () => {
    const clay = head();
    expect(() => clay.run('expression.new', { name: 'Blink', start: 'blink' })).toThrow(/needs eyes/);
    expect(() => clay.run('eyes.add', { iris: 'purple-ish' })).toThrow(/iris/);
    clay.run('eyes.add', { iris: '#aa3355' });
    const tris = clay.model.triangles;
    // Again: only the colour changes.
    const r = clay.run('eyes.add', { iris: 'green' }) as { eyes: string };
    expect(r.eyes).toBe('recoloured');
    expect(clay.model.triangles).toBe(tris);
  });

  it('a human skeleton gets eye bones that carry only the balls; the .glb is valid', async () => {
    const clay = head();
    clay.run('eyes.add', {});
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin', {});
    const rig = clay.model.rig!;
    const le = rig.names.indexOf('LeftEye'), re = rig.names.indexOf('RightEye');
    expect(le).toBeGreaterThan(0);
    expect(rig.parents[le]).toBe(rig.names.indexOf('Head'));
    const B = rig.names.length, W = rig.weights!;
    const left = clay.model.regions.get('left_eye')!;
    for (let v = 0; v < left.length; v++) {
      if (left[v]) expect(W[v * B + le]).toBe(1);
      else expect(W[v * B + le]).toBe(0);
    }
    expect(W.some((w, i) => i % B === re && w === 1)).toBe(true);
    // Its joint is at the eye's centre.
    const c = eyes(clay)[0].centre;
    expect(Math.hypot(rig.joints[le * 3] - c[0], rig.joints[le * 3 + 1] - c[1], rig.joints[le * 3 + 2] - c[2])).toBeLessThan(0.002);
    clay.run('expression.new', { name: 'Blink', start: 'blink' });
    clay.run('budget', { budget: 'character' });
    const file = (await clay.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    expect(report.issues.messages.filter((m: { severity: number }) => m.severity === 0)).toEqual([]);
  });

  it('eyes put in after the bones keep painted weights and add eye bones', () => {
    const clay = head();
    clay.run('bones.template', { template: 'human' });
    clay.run('bones.autoskin', {});
    clay.run('eyes.add', {});
    expect(clay.model.rig!.names).toEqual(expect.arrayContaining(['LeftEye', 'RightEye']));
    expect(clay.model.rig!.weights!.length).toBe(clay.model.mesh!.vertexCount * clay.model.rig!.names.length);
  });

  it('melting the joins keeps the eyes loose; a new head takes the old eyes away; it replays and undoes', () => {
    const clay = head();
    clay.run('part.add', { part: 'hand' });
    clay.run('eyes.add', { iris: 'hazel' });
    clay.run('expression.new', { name: 'Look up', start: 'look_up' });
    const ballCount = clay.model.regions.get('left_eye')!.reduce((s, x) => s + x, 0);
    clay.run('part.fuse', {});
    const after = clay.model.regions.get('left_eye')!;
    expect(after.reduce((s, x) => s + x, 0)).toBe(ballCount);
    const look = clay.model.expressions.find((e) => e.name === 'Look up')!.delta;
    expect(most(look, after, true)).toBeGreaterThan(0);
    expect(openEdges(clay)).toBe(0);

    const copy = new Clay();
    copy.replaceProject(parseProject(serializeProject(clay.project)));
    expect(copy.model.mesh!.vertexCount).toBe(clay.model.mesh!.vertexCount);
    expect(copy.model.regions.has('right_eye')).toBe(true);

    clay.run('part.add', { part: 'head', style: 'cartoon' });
    expect(clay.model.regions.has('left_eye')).toBe(false);
    expect(clay.model.regions.has('right_eye')).toBe(false);
    clay.run('undo');
    expect(clay.model.regions.has('left_eye')).toBe(true);
  });
});
