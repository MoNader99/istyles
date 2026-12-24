// The mannequin's data and maths, on the built body files: shapes, subdivision, bone frames, and that every pose
// stands on every body (feet on the floor, hanging arms clear of the hips, a hip hand on the waist).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyShape, morphWeights, parseBody, type BodyAsset } from '../src/asset';
import { CALIBRATION } from '../src/calibration';
import { DEFAULT_SHAPE, PRESETS, SHAPE_KEYS, heightCm, heightSlider, normalizeShape, type Base, type Shape } from '../src/body';
import { HIP_CONTACT, POSES, poseById } from '../src/poses';
import { boneFrame } from '../src/rig';
import { catmullClark, subdivideSkin, subdivideValues } from '../src/subdivide';
import { fitArms, fitData, fitFeet } from '../viewer/fit-pose';
import { lowestSole, restBones, soleVertices, stepsToQuaternions } from '../viewer/pose-math';

const cache = new Map<Base, BodyAsset>();
function body(base: Base) {
  if (!cache.has(base)) {
    const buf = readFileSync(new URL(`../assets/body-${base}.bin`, import.meta.url));
    cache.set(base, parseBody(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
  }
  return cache.get(base)!;
}
const BODY = 13380; // the body's own vertices; the helper shells follow them
const maxY = (p: Float32Array) => { let m = -Infinity; for (let i = 0; i < BODY; i++) m = Math.max(m, p[i * 3 + 1]); return m; };
const minY = (p: Float32Array) => { let m = Infinity; for (let i = 0; i < BODY; i++) m = Math.min(m, p[i * 3 + 1]); return m; };
const neutral = (base: Base): Shape => ({ ...DEFAULT_SHAPE[base], ...Object.fromEntries(SHAPE_KEYS.map((k) => [k, 0.5])) });

describe('body files', () => {
  it.each(['feminine', 'masculine'] as Base[])('%s parses: one mesh, a 53-bone rig, normalised skin', (base) => {
    const a = body(base);
    expect(a.base).toBe(base);
    expect(a.vertexCount).toBe(19158);
    expect(a.quads.body.length).toBe(13378 * 4);
    expect(a.bones.length).toBe(53);
    expect(a.bones[0].name).toBe('Root');
    expect(a.bones.every((b, i) => i === 0 || (b.parent >= 0 && b.parent < i))).toBe(true);
    for (let v = 0; v < a.vertexCount; v += 97) {
      const s = a.skinWeight[v * 4] + a.skinWeight[v * 4 + 1] + a.skinWeight[v * 4 + 2] + a.skinWeight[v * 4 + 3];
      expect(s).toBeCloseTo(1, 5);
    }
    // feet on the floor, standing as tall as the calibration says
    expect(minY(a.position)).toBeCloseTo(0, 2);
    expect(Math.abs(maxY(a.position) - CALIBRATION[base]['0'].height) * 100).toBeLessThan(0.5);
  });

  it('the neutral shape is the base body; every slider end moves it', () => {
    const a = body('feminine');
    const s = neutral('feminine');
    expect(morphWeights(a, s).every((w) => w === 0)).toBe(true);
    const out = applyShape(a, s).position;
    let d = 0;
    for (let i = 0; i < BODY * 3; i++) d = Math.max(d, Math.abs(out[i] - a.position[i]));
    expect(d).toBeLessThan(1e-6);
    for (const k of SHAPE_KEYS) for (const end of [0, 1]) {
      const moved = applyShape(a, { ...s, [k]: end }).position;
      let m = 0;
      for (let i = 0; i < BODY * 3; i++) m = Math.max(m, Math.abs(moved[i] - a.position[i]));
      expect(m, `${k}=${end}`).toBeGreaterThan(0.002);
    }
  });

  it.each(['feminine', 'masculine'] as Base[])('%s height slider reaches its calibrated ends', (base) => {
    const a = body(base);
    for (const end of [0, 1] as const) {
      const p = applyShape(a, { ...neutral(base), height: end }).position;
      expect((maxY(p) - minY(p)) * 100).toBeCloseTo(heightCm(end, base), -0.5); // within 1.6 cm
    }
  });
});

describe('body shapes', () => {
  it.each(['feminine', 'masculine'] as Base[])('%s height in cm and slider agree', (base) => {
    let last = 0;
    for (let s = 0; s <= 1.0001; s += 0.05) {
      const cm = heightCm(s, base);
      expect(cm).toBeGreaterThan(last);
      last = cm;
      expect(heightSlider(cm, base)).toBeCloseTo(s, 1);
    }
  });

  it('normalises what it is given: clamps sliders, rejects unknown keys and bases', () => {
    const s = normalizeShape({ base: 'masculine', height: 2, bust: -1, tone: 'neon', face: 1 } as never);
    expect(s.base).toBe('masculine');
    expect(s.height).toBe(1);
    expect(s.bust).toBe(0);
    expect(s.tone).toBe(DEFAULT_SHAPE.masculine.tone);
    expect('face' in s).toBe(false);
    expect(normalizeShape({ base: 'other' } as never).base).toBe('feminine');
  });

  it('presets name only real sliders, inside their range', () => {
    for (const p of PRESETS) for (const k of SHAPE_KEYS) {
      expect(p.values[k], `${p.id}.${k}`).toBeGreaterThanOrEqual(0);
      expect(p.values[k], `${p.id}.${k}`).toBeLessThanOrEqual(1);
    }
  });
});

describe('subdivision', () => {
  it('a cube becomes 26 points and 24 quads inside its bounds', () => {
    const quads = Uint32Array.from([0, 1, 3, 2, 4, 6, 7, 5, 0, 4, 5, 1, 2, 3, 7, 6, 0, 2, 6, 4, 1, 5, 7, 3]);
    const pos = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]);
    const s = catmullClark(quads);
    expect(s.vertexCount).toBe(26);
    expect(s.quads.length).toBe(24 * 4);
    const out = subdivideValues(s, pos, 3, new Float32Array(26 * 3));
    for (const v of out) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    const flat = subdivideValues(s, new Float32Array(8).fill(0.7), 1, new Float32Array(26));
    for (const v of flat) expect(v).toBeCloseTo(0.7, 6);
  });

  it('the body subdivides once with its skin still normalised', () => {
    const a = body('feminine');
    const s = catmullClark(a.quads.body);
    expect(s.vertexCount).toBeGreaterThan(53000);
    const sk = subdivideSkin(s, a.skinIndex, a.skinWeight);
    for (let v = 0; v < s.vertexCount; v += 211) {
      const t = sk.weight[v * 4] + sk.weight[v * 4 + 1] + sk.weight[v * 4 + 2] + sk.weight[v * 4 + 3];
      expect(t).toBeCloseTo(1, 4);
    }
  });
});

describe('bone frames', () => {
  it('are right-handed and run along their bones', () => {
    const a = body('masculine');
    a.bones.forEach((b, i) => {
      const J = a.joints;
      const [X, Y, Z] = boneFrame(J.subarray(i * 6, i * 6 + 3), J.subarray(i * 6 + 3, i * 6 + 6), b.roll).map((v) => new THREE.Vector3(...v));
      expect(X.length()).toBeCloseTo(1, 5);
      expect(X.dot(Y)).toBeCloseTo(0, 5);
      expect(new THREE.Vector3().crossVectors(X, Y).dot(Z)).toBeCloseTo(1, 5);
      const along = new THREE.Vector3(J[i * 6 + 3] - J[i * 6], J[i * 6 + 4] - J[i * 6 + 1], J[i * 6 + 5] - J[i * 6 + 2]);
      if (along.length() > 1e-6) expect(Y.dot(along.normalize())).toBeCloseTo(1, 4);
    });
  });
});

// ------------------------------------------------------------------------------------------- poses on every body
type Rig = { mesh: THREE.SkinnedMesh; asset: BodyAsset; coarse: Float32Array; joints: Float32Array };
function rig(base: Base, shape: Shape): Rig {
  const asset = body(base);
  const { position, joints } = applyShape(asset, shape);
  const bones = asset.bones.map((b) => Object.assign(new THREE.Bone(), { name: b.name }));
  asset.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  restBones(mesh, asset, joints);
  return { mesh, asset, coarse: position, joints };
}
const _m = new THREE.Matrix4();
function skinned(r: Rig, v: number) {
  const out = new THREE.Vector3(), p = new THREE.Vector3(), sk = r.mesh.skeleton;
  for (let k = 0; k < 4; k++) {
    const w = r.asset.skinWeight[v * 4 + k];
    if (!w) continue;
    const b = r.asset.skinIndex[v * 4 + k];
    _m.multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]);
    out.addScaledVector(p.set(r.coarse[v * 3], r.coarse[v * 3 + 1], r.coarse[v * 3 + 2]).applyMatrix4(_m), w);
  }
  return out;
}
/** Closest approach, in cm, of a hanging forearm and hand to the body beside them (sideways, in 1 x 2 cm cells). */
function armGap(r: Rig, side: 'l' | 'r') {
  const data = fitData(r.asset), cells = new Map<number, number>(), sign = side === 'l' ? 1 : -1;
  const key = (y: number, z: number) => Math.floor(y / 0.01) * 4096 + Math.floor(z / 0.02) + 2048;
  for (const v of data.body) {
    const p = skinned(r, v);
    if (sign * p.x <= 0.02) continue;
    const k = key(p.y, p.z);
    const cur = cells.get(k);
    if (cur === undefined || sign * p.x > sign * cur) cells.set(k, p.x);
  }
  let gap = Infinity;
  for (const v of data.arm[side]) {
    const p = skinned(r, v), k = key(p.y, p.z);
    for (let dz = -1; dz <= 1; dz++) { const c = cells.get(k + dz); if (c !== undefined) gap = Math.min(gap, sign * (p.x - c)); }
  }
  return gap * 100;
}

const BODIES: [string, Base, Shape][] = [
  ['f-average', 'feminine', DEFAULT_SHAPE.feminine],
  ...PRESETS.filter((p) => ['f-slim', 'f-plus', 'f-curvy', 'm-slim', 'm-broad', 'm-plus'].includes(p.id))
    .map((p): [string, Base, Shape] => [p.id, p.base, { ...DEFAULT_SHAPE[p.base], ...p.values }]),
  ['m-average', 'masculine', DEFAULT_SHAPE.masculine],
  ['f-long-legs', 'feminine', { ...DEFAULT_SHAPE.feminine, legs: 1, height: 1 }],
  ['m-short-legs', 'masculine', { ...DEFAULT_SHAPE.masculine, legs: 0, height: 0, weight: 1 }],
];

describe.each(BODIES)('poses on %s', (_name, base, shape) => {
  it.each(POSES.map((p) => p.id))('%s: feet down, arms clear, hip hand on the waist', (id) => {
    const r = rig(base, shape);
    const pose = poseById(id);
    const soles = soleVertices(r.asset);
    const arms = fitArms(r.mesh, r.asset, r.coarse, fitData(r.asset), stepsToQuaternions(r.asset, r.joints, pose.bones), pose.arms);
    const q = fitFeet(r.mesh, r.asset, r.coarse, r.joints, soles, arms, pose.feet);
    r.mesh.skeleton.bones.forEach((b, i) => b.quaternion.copy(q[i]));
    r.mesh.updateMatrixWorld(true);
    // both feet reach the floor (the stride's back foot on its toes)
    const l = lowestSole(r.mesh, r.asset, r.coarse, soles, 'l'), rr = lowestSole(r.mesh, r.asset, r.coarse, soles, 'r');
    expect(Math.abs(l - rr) * 100).toBeLessThan(1.2);
    for (const side of ['l', 'r'] as const) {
      if (pose.arms[side] === 'hang') {
        const g = armGap(r, side);
        expect(g, `${side} arm gap`).toBeGreaterThan(0.4);
        expect(g, `${side} arm gap`).toBeLessThan(3);
      } else {
        const P = skinned(r, HIP_CONTACT.vertex);
        const pelvis = r.mesh.skeleton.bones[r.asset.bones.findIndex((b) => b.name === 'pelvis')].getWorldQuaternion(new THREE.Quaternion());
        const target = new THREE.Vector3(...HIP_CONTACT.offset).applyQuaternion(pelvis).add(P);
        const wrist = r.mesh.skeleton.bones[r.asset.bones.findIndex((b) => b.name === 'hand_l')].getWorldPosition(new THREE.Vector3());
        expect(wrist.distanceTo(target) * 100, 'wrist from its waist target, cm').toBeLessThan(1);
      }
    }
  });
});
