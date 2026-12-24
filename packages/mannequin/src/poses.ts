/**
 * Poses for the mannequin's skeleton (MakeHuman's game-engine rig), from its rest A-pose. Each bone's rotation is a list
 * of steps about the bone's own axes (Blender's: y runs along the bone, x is its main bending axis, z the other),
 * applied in order like Euler angles. Angles in degrees. The right side mirrors the left with y and z negated.
 *
 * The angles were solved offline against joint targets on the base body (wrists beside the thighs, a palm on the
 * waist, both feet on the floor); the viewer then fits the arms to each body shape (see `ArmRole`).
 */
export type Axis = 'x' | 'y' | 'z';
export type PoseSteps = Partial<Record<string, [Axis, number][]>>;
export type PoseId = 'relaxed' | 'easy' | 'hand-hip' | 'stride';
/** What the viewer does with an arm for the current body: hang it clear of the body, or put its palm on the waist. */
export type ArmRole = 'hang' | 'hip';
/**
 * The standing foot, and the foot the viewer brings to the floor by bending or straightening its knee (a free leg's
 * reach depends on the body's leg length).
 */
export type Feet = { plant: 'l' | 'r'; reach?: 'l' | 'r' };
export type Pose = { id: PoseId; label: string; bones: PoseSteps; arms: { l: ArmRole; r: ArmRole }; feet: Feet };
/**
 * Where a 'hip' hand goes: a skin vertex on the side of the waist (same index on every body, the mesh is shared) and
 * the wrist's offset from it in the pelvis's frame, metres, as solved on the base body (left side; the right mirrors x).
 */
export const HIP_CONTACT = { vertex: 10903, offset: [0.02, 0.037, 0.003] as const };

type Steps = [Axis, number][];
/** Adds the right side of every left-side bone that has none, mirrored. */
function mirrored(s: PoseSteps): PoseSteps {
  const out: PoseSteps = { ...s };
  for (const [bone, steps] of Object.entries(s)) {
    if (!bone.endsWith('_l') || !steps) continue;
    const right = `${bone.slice(0, -2)}_r`;
    out[right] ??= steps.map(([a, d]) => [a, a === 'x' ? d : -d] as [Axis, number]);
  }
  return out;
}
/** Relaxed fingers: each joint curls a little, the outer fingers more. */
function fingers(curl: number, side: 'l' | 'r'): PoseSteps {
  const out: PoseSteps = {};
  for (const [f, extra] of [['index', 0], ['middle', 2], ['ring', 4], ['pinky', 6]] as const) {
    out[`${f}_01_${side}`] = [['x', curl * 0.7 + extra]];
    out[`${f}_02_${side}`] = [['x', curl + extra]];
    out[`${f}_03_${side}`] = [['x', curl * 0.7]];
  }
  out[`thumb_01_${side}`] = [['x', 8]];
  return out;
}

const ARM_HANG: Record<'upperarm_l' | 'lowerarm_l' | 'hand_l', Steps> = {
  upperarm_l: [['z', -36], ['x', -7], ['y', -9.5]],
  lowerarm_l: [['x', -18], ['y', 15.5]],
  hand_l: [['x', -8], ['z', -9.5], ['y', 14]],
};
const HANDS: PoseSteps = { ...fingers(14, 'l'), ...fingers(14, 'r') };
/** Neck lifted out of the base mesh's forward lean, face level. */
const POSTURE: PoseSteps = { neck_01: [['x', -7]], head: [['x', 5]] };
/** Weight on the left leg: hip up and out, free right knee forward and in, shoulders tilted against the hips. */
const WEIGHT_LEFT: PoseSteps = {
  pelvis: [['z', 3.5], ['y', -2]],
  thigh_l: [['x', 6], ['z', 12], ['y', 5.5]], foot_l: [['x', 1.5], ['z', -17]],
  thigh_r: [['x', -10], ['z', 1], ['y', 1.5]], calf_r: [['x', 8.5]], foot_r: [['x', 2.5], ['z', 17]],
  spine_01: [['z', -2.5]], spine_02: [['z', -2.5]], spine_03: [['z', -2.5]],
  neck_01: [['x', -7], ['z', -2]],
};

export const POSES: Pose[] = [
  {
    id: 'relaxed', label: 'Relaxed', arms: { l: 'hang', r: 'hang' }, feet: { plant: 'l' },
    bones: { ...mirrored({ ...ARM_HANG, thigh_l: [['x', 2.5], ['z', 4], ['y', 1]], foot_l: [['x', 0.5], ['z', -9.5]] }), ...HANDS, ...POSTURE },
  },
  {
    id: 'easy', label: 'Easy', arms: { l: 'hang', r: 'hang' }, feet: { plant: 'l', reach: 'r' },
    bones: { ...mirrored(ARM_HANG), ...HANDS, ...WEIGHT_LEFT, head: [['x', 5], ['y', -8], ['z', 2]] },
  },
  {
    id: 'hand-hip', label: 'Hand on hip', arms: { l: 'hip', r: 'hang' }, feet: { plant: 'l', reach: 'r' },
    bones: {
      ...mirrored(ARM_HANG), ...HANDS, ...WEIGHT_LEFT,
      upperarm_l: [['z', -4.5], ['x', -20.5], ['y', 60]],
      lowerarm_l: [['x', 65], ['y', -3.5]],
      hand_l: [['x', -60], ['z', -22], ['y', -0.5]],
      ...fingers(6, 'l'),
      head: [['x', 5], ['y', -8], ['z', 2]],
    },
  },
  {
    id: 'stride', label: 'Stride', arms: { l: 'hang', r: 'hang' }, feet: { plant: 'l', reach: 'r' },
    bones: {
      ...HANDS, ...POSTURE,
      // left foot forward and flat, right foot back on its toes; hips turn with the front leg, shoulders against them
      pelvis: [['y', -6.5], ['z', -2]],
      thigh_l: [['x', -7.5], ['z', 11.5], ['y', -3.5]], calf_l: [['x', 2.5]], foot_l: [['x', 10.5], ['z', -11]],
      thigh_r: [['x', -2], ['z', -7], ['y', -4.5]], calf_r: [['x', 33.5]], foot_r: [['x', 1], ['z', 7]], ball_r: [['z', 33], ['x', -0.5]],
      spine_02: [['y', 5.5]], spine_03: [['y', 5.5]],
      head: [['x', 5], ['y', -4]],
      // arms swing against the legs
      upperarm_l: [['z', -36], ['x', -21], ['y', -9.5]], lowerarm_l: [['x', -12], ['y', 15.5]], hand_l: [['x', -8], ['z', -9.5], ['y', 14]],
      upperarm_r: [['z', 36], ['x', 9], ['y', 9.5]], lowerarm_r: [['x', 4], ['y', -15.5]], hand_r: [['x', -4], ['z', 9.5], ['y', -14]],
    },
  },
];

export const poseById = (id: string) => POSES.find((p) => p.id === id) ?? POSES[0];
