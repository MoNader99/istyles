/**
 * Pose steps to bone rotations, for the viewer's skeleton: bones rest with identity rotations at their joints, so a
 * bone's rotation is expressed in its rest frame turned into the world (the reference body's roll frame, carried to
 * this body: rig.ts poseAxes).
 */
import * as THREE from 'three';
import type { BodyAsset } from '../src/asset';
import type { Axis, PoseSteps } from '../src/poses';
import { poseAxes } from '../src/rig';

const AXES: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const _mb = new THREE.Matrix4();

/** One rotation per bone of `asset` (identity where the pose says nothing), for joints `joints` (bones x 6). */
export function stepsToQuaternions(asset: BodyAsset, joints: Float32Array, steps: PoseSteps): THREE.Quaternion[] {
  return asset.bones.map((bone, i) => {
    const list = steps[bone.name];
    if (!list?.length) return new THREE.Quaternion();
    // the bone's own axes at rest (y along it, x its bending axis), then the steps in that frame
    const [X, Y, Z] = poseAxes(i, joints.subarray(i * 6, i * 6 + 3), joints.subarray(i * 6 + 3, i * 6 + 6));
    _mb.makeBasis(new THREE.Vector3(...X), new THREE.Vector3(...Y), new THREE.Vector3(...Z));
    const qR = new THREE.Quaternion().setFromRotationMatrix(_mb);
    const ql = new THREE.Quaternion();
    for (const [axis, deg] of list) ql.multiply(new THREE.Quaternion().setFromAxisAngle(AXES[axis], THREE.MathUtils.degToRad(deg)));
    return qR.clone().multiply(ql).multiply(qR.invert());
  });
}

/** Puts the bones at the joints of the current shape, unrotated, and rebinds the skin to that rest. */
export function restBones(mesh: THREE.SkinnedMesh, asset: BodyAsset, joints: Float32Array) {
  mesh.skeleton.bones.forEach((bone, i) => {
    const p = asset.bones[i].parent;
    const hx = joints[i * 6], hy = joints[i * 6 + 1], hz = joints[i * 6 + 2];
    if (p < 0) bone.position.set(hx, hy, hz);
    else bone.position.set(hx - joints[p * 6], hy - joints[p * 6 + 1], hz - joints[p * 6 + 2]);
    bone.quaternion.identity();
  });
  mesh.updateMatrixWorld(true);
  mesh.skeleton.calculateInverses();
}

/** The coarse body's lowest skin vertices (the soles), used to keep the feet on the floor in any pose. */
export function soleVertices(asset: BodyAsset) {
  const soles: number[] = [];
  for (let i = 0; i < 13380; i++) if (asset.position[i * 3 + 1] < 0.035) soles.push(i);
  return Uint32Array.from(soles);
}

const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _acc = new THREE.Vector3();
/** The lowest point of the given soles for the bones' current pose, in the mesh's parent space (CPU skinning). */
export function lowestSole(mesh: THREE.SkinnedMesh, asset: BodyAsset, coarse: Float32Array, soles: Uint32Array, side?: 'l' | 'r') {
  const sk = mesh.skeleton;
  let minY = Infinity;
  for (let s = 0; s < soles.length; s++) {
    const i = soles[s];
    if (side && (asset.position[i * 3] > 0) !== (side === 'l')) continue;
    _acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = asset.skinWeight[i * 4 + k];
      if (!w) continue;
      const bi = asset.skinIndex[i * 4 + k];
      _m.multiplyMatrices(sk.bones[bi].matrixWorld, sk.boneInverses[bi]);
      _v.set(coarse[i * 3], coarse[i * 3 + 1], coarse[i * 3 + 2]).applyMatrix4(_m);
      _acc.addScaledVector(_v, w);
    }
    if (_acc.y < minY) minY = _acc.y;
  }
  return minY;
}
