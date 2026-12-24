/**
 * Bone frames: MakeHuman's rigs carry Blender bone rolls, which fix each bone's own axes (y along the bone, x its main
 * bending axis). boneFrame rebuilds them the way Blender does (vec_roll_to_mat3), in the mannequin's y-up space;
 * poseAxes carries the reference body's frames to any body, so poses can be written per bone ("bend the elbow 30°")
 * whatever the body's shape.
 */
import { REF_FRAMES } from './rig-frames';

type V3 = [number, number, number];
const toBlender = (v: V3): V3 => [v[0], -v[2], v[1]];
const fromBlender = (v: V3): V3 => [v[0], v[2], -v[1]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Rodrigues: rotation matrix (rows) for angle t about unit axis k. */
function rot(t: number, k: V3): number[][] {
  const c = Math.cos(t), s = Math.sin(t), C = 1 - c, [x, y, z] = k;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}
const mul = (a: number[][], b: number[][]) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));

/** The bone's local x, y, z axes in the mannequin's space (y-up, facing +z), from its head, tail and Blender roll. */
export function boneFrame(head: ArrayLike<number>, tail: ArrayLike<number>, roll: number): [V3, V3, V3] {
  const nor = norm(toBlender([tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]]));
  const target: V3 = [0, 1, 0];
  const axis = cross(target, nor);
  let b: number[][];
  if (dot(axis, axis) > 1e-10) b = rot(Math.acos(Math.max(-1, Math.min(1, dot(target, nor)))), norm(axis));
  else b = dot(target, nor) > 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
  const m = mul(rot(roll, nor), b);
  const col = (j: number): V3 => fromBlender([m[0][j], m[1][j], m[2][j]]);
  return [col(0), col(1), col(2)];
}

/**
 * Bone `i`'s axes for a body whose bone runs from `head` to `tail`: the reference body's axes turned by the smallest
 * rotation that takes its bone direction onto this one. Unlike boneFrame, this never turns over between bodies.
 */
export function poseAxes(i: number, head: ArrayLike<number>, tail: ArrayLike<number>): [V3, V3, V3] {
  const ref = REF_FRAMES[i];
  const d: V3 = [tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]];
  if (Math.hypot(d[0], d[1], d[2]) < 1e-9) return [ref.x, ref.y, ref.z];
  const cur = norm(d), axis = cross(ref.y, cur), s = Math.hypot(axis[0], axis[1], axis[2]), c = dot(ref.y, cur);
  if (s < 1e-9) return c > 0 ? [ref.x, ref.y, ref.z] : [[-ref.x[0], -ref.x[1], -ref.x[2]], cur, ref.z];
  const m = rot(Math.atan2(s, c), norm(axis));
  const turn = (v: V3): V3 => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
  return [turn(ref.x), cur, turn(ref.z)];
}
