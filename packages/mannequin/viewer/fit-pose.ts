/**
 * Fits a pose to the current body, so one set of pose angles works for every shape. A hanging arm turns out or in at
 * the shoulder until its closest point sits just off the body (hips, thighs, chest); a 'hip' arm reaches its palm to
 * the waist with a two-bone IK; a free leg bends or straightens its knee until its foot meets the floor. Works on the
 * pose's target rotations, before any blending.
 */
import * as THREE from 'three';
import type { BodyAsset } from '../src/asset';
import { HIP_CONTACT, type ArmRole, type Feet } from '../src/poses';
import { poseAxes } from '../src/rig';
import { lowestSole } from './pose-math';

const ARM_BONE = /^(upperarm|lowerarm|hand|thumb_\d\d|index_\d\d|middle_\d\d|ring_\d\d|pinky_\d\d)_(l|r)$/;
export const BODY_VERTS = 13380;
/** The gap a hanging arm keeps from the body at its closest point, metres. */
const GAP = 0.01;
const TURN_MIN = THREE.MathUtils.degToRad(-12), TURN_MAX = THREE.MathUtils.degToRad(30);

export type FitData = { arm: Record<'l' | 'r', Uint32Array>; body: Uint32Array; bone: Record<string, number> };
/** What the clothes add: shells the arms must clear, how much a sleeve thickens the arm, how far out a hip hand rests. */
export type Room = {
  sleeve: number; hipOut: number; obstacles: { pos: Float32Array; skinI: Uint8Array; skinW: Float32Array }[];
  /** a hanging arm's angle from straight down (radians, outward), set by the sleeve it wears: the arm runs down the sleeve */
  aim?: Partial<Record<'l' | 'r', number>>;
};

export function fitData(asset: BodyAsset): FitData {
  const side = asset.bones.map((b) => ARM_BONE.exec(b.name)?.[2] as 'l' | 'r' | undefined);
  // the forearm and hand set the gap; the upper arm rests against the chest by nature
  const lower = asset.bones.map((b) => !b.name.startsWith('upperarm') && ARM_BONE.test(b.name));
  const arm = { l: [] as number[], r: [] as number[] }, body: number[] = [];
  for (let v = 0; v < BODY_VERTS; v++) {
    let l = 0, r = 0, low = 0;
    for (let k = 0; k < 4; k++) {
      const b = asset.skinIndex[v * 4 + k], s = side[b], w = asset.skinWeight[v * 4 + k];
      if (s === 'l') l += w; else if (s === 'r') r += w;
      if (lower[b]) low += w;
    }
    if (low > 0.6) (l > r ? arm.l : arm.r).push(v);
    else if (l + r < 0.05) body.push(v);
  }
  const bone: Record<string, number> = {};
  asset.bones.forEach((b, i) => { bone[b.name] = i; });
  return { arm: { l: Uint32Array.from(arm.l), r: Uint32Array.from(arm.r) }, body: Uint32Array.from(body), bone };
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
/** One coarse vertex, skinned with the bones' current world matrices. */
export function skinned(v: number, coarse: Float32Array, asset: BodyAsset, sk: THREE.Skeleton, out: THREE.Vector3) {
  out.set(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const w = asset.skinWeight[v * 4 + k];
    if (!w) continue;
    const b = asset.skinIndex[v * 4 + k];
    _m.multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]);
    _p.set(coarse[v * 3], coarse[v * 3 + 1], coarse[v * 3 + 2]).applyMatrix4(_m);
    out.addScaledVector(_p, w);
  }
  return out;
}

/** A vertex of another skinned shape (a garment's coarse shell), with the bones' current world matrices. */
function skinnedAt(pos: Float32Array, skinI: Uint8Array, skinW: Float32Array, i: number, sk: THREE.Skeleton, out: THREE.Vector3) {
  out.set(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const w = skinW[i * 4 + k];
    if (!w) continue;
    const b = skinI[i * 4 + k];
    _m.multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]);
    _p.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(_m);
    out.addScaledVector(_p, w);
  }
  return out;
}

/**
 * Adjusts `target` (one rotation per bone) for the body in `mesh`. `root` is the skeleton's top bone, whose parent
 * holds the mesh's transform.
 */
export function fitArms(mesh: THREE.SkinnedMesh, asset: BodyAsset, coarse: Float32Array, data: FitData, target: THREE.Quaternion[], arms: Record<'l' | 'r', ArmRole>, room?: Room) {
  const sk = mesh.skeleton, bones = sk.bones;
  const saved = bones.map((b) => b.quaternion.clone());
  bones.forEach((b, i) => b.quaternion.copy(target[i]));
  mesh.updateMatrixWorld(true);

  // the body's sides, sampled in 1 cm x 2 cm cells of height and depth: outermost x per cell, each side
  const cellL = new Map<number, number>(), cellR = new Map<number, number>();
  const key = (y: number, z: number) => Math.floor(y / 0.01) * 4096 + Math.floor(z / 0.02) + 2048;
  const v3 = new THREE.Vector3();
  const mark = (p: THREE.Vector3) => {
    const k = key(p.y, p.z);
    if (p.x > 0.02) { if (!(cellL.get(k)! >= p.x)) cellL.set(k, p.x); }
    else if (p.x < -0.02) { if (!(cellR.get(k)! <= p.x)) cellR.set(k, p.x); }
  };
  for (const v of data.body) mark(skinned(v, coarse, asset, sk, v3));
  // the clothes on the torso and hips count as body
  for (const o of room?.obstacles ?? []) for (let i = 0; i < o.pos.length / 3; i++) mark(skinnedAt(o.pos, o.skinI, o.skinW, i, sk, v3));
  const want = GAP + (room?.sleeve ?? 0);
  const S = new THREE.Vector3(), a = new THREE.Vector3();
  for (const s of ['l', 'r'] as const) {
    const up = bones[data.bone[`upperarm_${s}`]], fore = bones[data.bone[`lowerarm_${s}`]], hand = bones[data.bone[`hand_${s}`]];
    const sign = s === 'l' ? 1 : -1;
    up.getWorldPosition(S);
    if (arms[s] === 'hang') {
      const cells = s === 'l' ? cellL : cellR;
      const base = target[data.bone[`upperarm_${s}`]].clone();
      // turn about the body's forward axis in the parent's space (rest frames are the world's)
      const setTurn = (t: number) => {
        up.quaternion.copy(_q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * t)).multiply(base);
        up.updateMatrixWorld(true);
      };
      let turn = 0, least = TURN_MIN;
      const aim = room?.aim?.[s];
      if (aim !== undefined) {
        // down the middle of its sleeve: shoulder to wrist at the sleeve's angle; never closer to the body than that
        for (let it = 0; it < 3; it++) {
          const W = hand.getWorldPosition(new THREE.Vector3());
          const now = Math.atan2(sign * (W.x - S.x), S.y - W.y);
          turn = THREE.MathUtils.clamp(turn + aim - now, TURN_MIN, TURN_MAX);
          setTurn(turn);
        }
        least = turn;
      }
      for (let it = 0; it < 5; it++) {
        let gap = Infinity, reach = 0.3;
        for (const v of data.arm[s]) {
          skinned(v, coarse, asset, sk, a);
          const k = key(a.y, a.z);
          for (let dz = -1; dz <= 1; dz++) {
            const side = cells.get(k + dz);
            if (side === undefined) continue;
            const g = sign * (a.x - side);
            if (g < gap) { gap = g; reach = Math.hypot(a.x - S.x, a.y - S.y); }
          }
        }
        if (!Number.isFinite(gap)) break;
        const step = (want - gap) / Math.max(reach, 0.1);
        const next = THREE.MathUtils.clamp(turn + step, least, TURN_MAX);
        if (Math.abs(next - turn) < 0.002) break;
        turn = next;
        setTurn(turn);
      }
    } else {
      // palm on the waist: wrist target from the contact vertex, then a two-bone IK keeping the elbow's side
      const P = skinned(HIP_CONTACT.vertex + 0, coarse, asset, sk, new THREE.Vector3());
      if (s === 'r') P.copy(skinned(mirrorVertex(asset, HIP_CONTACT.vertex), coarse, asset, sk, new THREE.Vector3()));
      const [ox, oy, oz] = HIP_CONTACT.offset;
      const pelvis = bones[data.bone['pelvis']].getWorldQuaternion(new THREE.Quaternion());
      const wt = new THREE.Vector3(sign * (ox + (room?.hipOut ?? 0)), oy, oz + (room?.hipOut ?? 0) * 0.3).applyQuaternion(pelvis).add(P);
      const E0 = fore.getWorldPosition(new THREE.Vector3()), W0 = hand.getWorldPosition(new THREE.Vector3());
      const la = E0.distanceTo(S), lb = W0.distanceTo(E0);
      const toT = wt.clone().sub(S);
      const d = THREE.MathUtils.clamp(toT.length(), Math.abs(la - lb) + 1e-4, la + lb - 1e-4);
      const u = toT.normalize();
      const pole = E0.clone().sub(S);
      pole.addScaledVector(u, -pole.dot(u));
      if (pole.lengthSq() < 1e-10) pole.set(sign, 0, -1);
      pole.normalize();
      const x = (la * la - lb * lb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, la * la - x * x));
      const E = S.clone().addScaledVector(u, x).addScaledVector(pole, h);
      const W = S.clone().addScaledVector(u, d);
      // swing the upper arm onto the new elbow, then the forearm onto the wrist; twists stay as posed
      const pw = up.parent!.getWorldQuaternion(new THREE.Quaternion());
      const r1 = _q.setFromUnitVectors(E0.clone().sub(S).normalize(), E.clone().sub(S).normalize());
      up.quaternion.premultiply(_q2.copy(pw).invert().multiply(r1).multiply(pw));
      up.updateMatrixWorld(true);
      const e1 = fore.getWorldPosition(new THREE.Vector3()), w1 = hand.getWorldPosition(new THREE.Vector3());
      const uw = up.getWorldQuaternion(new THREE.Quaternion());
      const r2 = new THREE.Quaternion().setFromUnitVectors(w1.sub(e1).normalize(), W.clone().sub(E).normalize());
      fore.quaternion.premultiply(_q2.copy(uw).invert().multiply(r2).multiply(uw));
      fore.updateMatrixWorld(true);
    }
    target[data.bone[`upperarm_${s}`]] = up.quaternion.clone();
    target[data.bone[`lowerarm_${s}`]] = fore.quaternion.clone();
  }
  bones.forEach((b, i) => b.quaternion.copy(saved[i]));
  mesh.updateMatrixWorld(true);
  return target;
}

/** The vertex mirrored across x on the base mesh (nearest by position), cached. */
const mirrorCache = new WeakMap<BodyAsset, Map<number, number>>();
function mirrorVertex(asset: BodyAsset, v: number) {
  let m = mirrorCache.get(asset);
  if (!m) mirrorCache.set(asset, (m = new Map()));
  const hit = m.get(v);
  if (hit !== undefined) return hit;
  const p = asset.position, x = -p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
  let best = v, bd = Infinity;
  for (let i = 0; i < BODY_VERTS; i++) {
    const d = (p[i * 3] - x) ** 2 + (p[i * 3 + 1] - y) ** 2 + (p[i * 3 + 2] - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  m.set(v, best);
  return best;
}

/**
 * Brings the `reach` foot down (or up) to the standing foot's floor by changing its knee bend, the ankle turning back
 * by the same angle so the foot keeps its pitch (a heel stays lifted, toes stay flat). Adjusts `target` in place.
 */
export function fitFeet(mesh: THREE.SkinnedMesh, asset: BodyAsset, coarse: Float32Array, joints: Float32Array, soles: Uint32Array, target: THREE.Quaternion[], feet: Feet) {
  if (!feet.reach) return target;
  const bones = mesh.skeleton.bones;
  const index = (n: string) => asset.bones.findIndex((b) => b.name === n);
  const knee = index(`calf_${feet.reach}`), ankle = index(`foot_${feet.reach}`);
  if (knee < 0 || ankle < 0) return target;
  // each joint's own bending axis, as a rotation in the bone's rest frame
  const frame = (i: number) => {
    const [X, Y, Z] = poseAxes(i, joints.subarray(i * 6, i * 6 + 3), joints.subarray(i * 6 + 3, i * 6 + 6));
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...X), new THREE.Vector3(...Y), new THREE.Vector3(...Z)));
  };
  const fk = frame(knee), fa = frame(ankle);
  const bend = (f: THREE.Quaternion, deg: number) =>
    f.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(deg))).multiply(f.clone().invert());
  const saved = bones.map((b) => b.quaternion.clone());
  bones.forEach((b, i) => b.quaternion.copy(target[i]));
  const k0 = target[knee].clone(), a0 = target[ankle].clone();
  const gapAt = (d: number) => {
    bones[knee].quaternion.copy(k0).multiply(bend(fk, d));
    bones[ankle].quaternion.copy(a0).multiply(bend(fa, -d));
    mesh.updateMatrixWorld(true);
    return lowestSole(mesh, asset, coarse, soles, feet.reach) - lowestSole(mesh, asset, coarse, soles, feet.plant);
  };
  // Newton on the knee angle, with a numeric slope; the gap is smooth and monotonic over a knee's useful range
  let d = 0, g = gapAt(0);
  for (let it = 0; it < 8 && Math.abs(g) > 0.0015; it++) {
    const slope = (gapAt(d + 1) - g) / 1;
    if (Math.abs(slope) < 1e-5) break;
    d = THREE.MathUtils.clamp(d - g / slope, -30, 30);
    g = gapAt(d);
  }
  gapAt(d);
  target[knee] = bones[knee].quaternion.clone();
  target[ankle] = bones[ankle].quaternion.clone();
  bones.forEach((b, i) => b.quaternion.copy(saved[i]));
  mesh.updateMatrixWorld(true);
  return target;
}
