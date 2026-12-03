import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
// @ts-expect-error gltf-validator ships no types
import validator from 'gltf-validator';
import { Clay } from '../src/core/clay';
import type { GlbFile } from '../src/core/exportGlb';
import { parseProject, serializeProject } from '../src/core/project';
import { boneIndex, jointOf, skinPositions } from '../src/core/rig';

function readGlbJson(data: ArrayBuffer) {
  const view = new DataView(data);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
}

function sailor(skin = true) {
  const clay = new Clay();
  clay.run('rename', { name: 'sailor' });
  clay.run('new', { shape: 'figure' });
  clay.run('bones.template', { template: 'human' });
  clay.run('bones.fit');
  if (skin) clay.run('bones.autoskin');
  return clay;
}

const GODOT_HUMANOID = [
  'Root', 'Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head',
  'LeftShoulder', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand',
  'RightShoulder', 'RightUpperArm', 'RightLowerArm', 'RightHand',
  'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'LeftToes',
  'RightUpperLeg', 'RightLowerLeg', 'RightFoot', 'RightToes',
];

describe('bones', () => {
  it('the human template uses Godot humanoid bone names, left on +X, mirrored', () => {
    const clay = sailor(false);
    const rig = clay.model.rig!;
    expect([...rig.names].sort()).toEqual([...GODOT_HUMANOID].sort());
    const l = jointOf(rig, boneIndex(rig, 'LeftHand'));
    const r = jointOf(rig, boneIndex(rig, 'RightHand'));
    expect(l[0]).toBeGreaterThan(0.5);
    expect(r).toEqual([-l[0], l[1], l[2]]);
    expect(rig.names[rig.parents[boneIndex(rig, 'LeftLowerArm')]]).toBe('LeftUpperArm');
    // Joints sit inside the body: the elbow is in the middle of the arm.
    expect(l[1]).toBeCloseTo(1.4, 1);
    for (const n of ['Hips', 'Spine', 'Head']) expect(jointOf(rig, boneIndex(rig, n))[0]).toBe(0);
  });

  it('moves a joint and, with mirror, its twin', () => {
    const clay = sailor(false);
    clay.run('bones.move', { bone: 'LeftLowerArm', to: [0.5, 1.38, -0.02], mirror: true });
    const rig = clay.model.rig!;
    const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));
    close(jointOf(rig, boneIndex(rig, 'LeftLowerArm')), [0.5, 1.38, -0.02]);
    close(jointOf(rig, boneIndex(rig, 'RightLowerArm')), [-0.5, 1.38, -0.02]);
    clay.run('undo');
    expect(jointOf(clay.model.rig!, boneIndex(rig, 'LeftLowerArm'))[0]).not.toBe(0.5);
    expect(() => clay.run('bones.move', { bone: 'LeftWing', to: [0, 0, 0] })).toThrow(/no bone called "LeftWing"/);
  });

  it('auto-skin: weights add up to 1, at most 4 bones, never across the middle', () => {
    const clay = sailor();
    const { mesh, rig } = clay.model;
    const W = rig!.weights!, B = rig!.names.length, p = mesh!.positions;
    const left = rig!.names.map((n) => n.startsWith('Left'));
    for (let v = 0; v < mesh!.vertexCount; v++) {
      let sum = 0, nonzero = 0;
      for (let b = 0; b < B; b++) {
        const w = W[v * B + b];
        sum += w;
        if (w > 0) nonzero++;
        if (left[b] && p[v * 3] < -0.05) expect(w).toBe(0);
      }
      expect(sum).toBeCloseTo(1, 4);
      expect(nonzero).toBeLessThanOrEqual(4);
    }
    // The hand follows the hand bone; the head follows the head.
    const hand = (clay.run('bones.weights', { at: [0.75, 1.4, 0] }) as { bone: string }[])[0];
    expect(hand.bone).toBe('LeftHand');
    const head = (clay.run('bones.weights', { at: [0, 1.7, 0] }) as { bone: string }[])[0];
    expect(head.bone).toBe('Head');
    const shin = (clay.run('bones.weights', { at: [0.1, 0.3, 0.05] }) as { bone: string }[])[0];
    expect(shin.bone).toBe('LeftLowerLeg');
    // A checkpoint was set before auto-skin.
    expect(clay.project.checkpoints.at(-1)!.label).toBe('before auto-skin');
  });

  it('bends elbows and knees without collapsing them (pose test)', () => {
    const clay = sailor();
    const { mesh, rig } = clay.model;
    const elbow = new THREE.Vector3(...jointOf(rig!, boneIndex(rig!, 'LeftLowerArm')));
    const hand = new THREE.Vector3(...jointOf(rig!, boneIndex(rig!, 'LeftHand')));
    const forearm = hand.distanceTo(elbow);
    // Bend the forearm 90 degrees forward.
    clay.run('bones.pose', { bone: 'LeftHand', to: [elbow.x, elbow.y, elbow.z + forearm] });
    const posed = clay.posedPositions()!;
    expect(posed).not.toBeNull();
    // Edges near the elbow neither collapse nor stretch wildly.
    const ns = mesh!.neighbourStart, nl = mesh!.neighbourList, p = mesh!.positions;
    let worst = 1;
    for (let v = 0; v < mesh!.vertexCount; v++) {
      const at = new THREE.Vector3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
      if (at.distanceTo(elbow) > 0.08) continue;
      for (let k = ns[v]; k < ns[v + 1]; k++) {
        const w = nl[k];
        const rest = at.distanceTo(new THREE.Vector3(p[w * 3], p[w * 3 + 1], p[w * 3 + 2]));
        const now = Math.hypot(posed[v * 3] - posed[w * 3], posed[v * 3 + 1] - posed[w * 3 + 1], posed[v * 3 + 2] - posed[w * 3 + 2]);
        worst = Math.max(worst, now / rest, rest / Math.max(now, 1e-6));
      }
    }
    expect(worst).toBeLessThan(4);
    // The fingertips really moved forward; the other arm did not move.
    const tip = mesh!.nearestVertex([0.84, 1.4, 0]);
    expect(posed[tip * 3 + 2]).toBeGreaterThan(0.2);
    const other = mesh!.nearestVertex([-0.84, 1.4, 0]);
    expect(posed[other * 3]).toBeCloseTo(p[other * 3], 5);
    // Knee: lift the foot back and up; the shin swings behind, the knee goes forward.
    clay.run('bones.rest');
    const hip = new THREE.Vector3(...jointOf(rig!, boneIndex(rig!, 'LeftUpperLeg')));
    clay.run('bones.pose', { bone: 'LeftFoot', to: [hip.x, hip.y - 0.45, hip.z - 0.25] });
    const knee = clay.model.mesh!.nearestVertex([0.1, 0.5, 0.08]);
    const bent = clay.posedPositions()!;
    expect(bent[knee * 3 + 2]).toBeGreaterThan(p[knee * 3 + 2]);
    clay.run('bones.rest');
    expect(clay.posedPositions()).toBeNull();
  });

  it('the fix-up brush moves weight to the chosen bone and undo puts it back', () => {
    const clay = sailor();
    const before = clay.model.rig!.weights!.slice();
    const B = clay.model.rig!.names.length;
    const b = boneIndex(clay.model.rig!, 'LeftUpperArm');
    const v = clay.model.mesh!.nearestVertex([0.45, 1.4, 0.05]);
    clay.run('bones.paint', { path: [[0.42, 1.4, 0.05], [0.48, 1.4, 0.05]], bone: 'LeftUpperArm', mode: 'add', radius: 0.05, strength: 1, symmetry: true });
    const W = clay.model.rig!.weights!;
    expect(W[v * B + b]).toBeGreaterThan(before[v * B + b]);
    let sum = 0;
    for (let k = 0; k < B; k++) sum += W[v * B + k];
    expect(sum).toBeCloseTo(1, 4);
    // Symmetry on: the right arm got the same.
    const rb = boneIndex(clay.model.rig!, 'RightUpperArm');
    const rv = clay.model.mesh!.nearestVertex([-0.45, 1.4, 0.05]);
    expect(W[rv * B + rb]).toBeCloseTo(W[v * B + b], 3);
    clay.run('undo');
    expect(Array.from(clay.model.rig!.weights!)).toEqual(Array.from(before));
  });

  it('replaying a saved project rebuilds exactly the same skeleton and weights', () => {
    const clay = sailor();
    clay.run('bones.paint', { path: [[0.42, 1.4, 0.05], [0.48, 1.4, 0.05]], bone: 'LeftUpperArm', radius: 0.05 });
    const again = new Clay(parseProject(serializeProject(clay.project)));
    expect(Array.from(again.model.rig!.joints)).toEqual(Array.from(clay.model.rig!.joints));
    expect(Array.from(again.model.rig!.weights!)).toEqual(Array.from(clay.model.rig!.weights!));
  });

  it('raising the detail keeps the skin', () => {
    const clay = sailor();
    clay.run('detail', { level: 'medium' });
    const { mesh, rig } = clay.model;
    const B = rig!.names.length;
    expect(rig!.weights!.length).toBe(mesh!.vertexCount * B);
    const hand = (clay.run('bones.weights', { at: [0.75, 1.4, 0] }) as { bone: string }[])[0];
    expect(hand.bone).toBe('LeftHand');
    const posed = skinPositions(mesh!, rig!, new Map());
    expect(posed[30]).toBeCloseTo(mesh!.positions[30], 5);
  });

  it('exports a skinned .glb with the skeleton (valid glTF, Godot bone names)', async () => {
    const clay = sailor();
    clay.run('budget', { budget: 'character' });
    const file = (await clay.run('export')) as GlbFile;
    const report = await validator.validateBytes(new Uint8Array(file.data));
    const errors = report.issues.messages.filter((m: { severity: number }) => m.severity === 0);
    expect(errors).toEqual([]);
    expect(file.bones).toBe(GODOT_HUMANOID.length);
    const gltf = readGlbJson(file.data);
    expect(gltf.skins).toHaveLength(1);
    const joints = gltf.skins[0].joints.map((j: number) => gltf.nodes[j].name);
    expect([...joints].sort()).toEqual([...GODOT_HUMANOID].sort());
    const prim = gltf.meshes[0].primitives[0];
    expect(prim.attributes.JOINTS_0).toBeDefined();
    expect(prim.attributes.WEIGHTS_0).toBeDefined();
    // Bones rest unrotated.
    for (const j of gltf.skins[0].joints) expect(gltf.nodes[j].rotation).toBeUndefined();
    expect(file.triangles).toBeLessThanOrEqual(10_000);
  });

  it('a crate lid on a prop skeleton opens on its hinge', () => {
    const clay = new Clay();
    clay.run('new', { shape: 'crate' });
    clay.run('bones.template', { template: 'prop' });
    clay.run('bones.autoskin');
    const lid = (clay.run('bones.weights', { at: [0, 0.5, 0] }) as { bone: string }[])[0];
    expect(lid.bone).toBe('Lid');
    const base = (clay.run('bones.weights', { at: [0, 0.02, 0] }) as { bone: string }[])[0];
    expect(base.bone).toBe('Root');
  });
});
