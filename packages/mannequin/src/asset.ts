/**
 * The built body files (assets/body-<base>.bin, written by tools/mannequin/build.py): a JSON header and little-endian
 * arrays. Positions are metres with the feet on the floor, y up, the body facing +z; the character's left is +x.
 */
import { SHAPE_KEYS, type Base, type Shape, type ShapeKey } from './body';

type Ref = [offset: number, count: number];
type Header = {
  base: Base;
  vertexCount: number;
  position: Ref;
  skinIndex: Ref;
  skinWeight: Ref;
  meshes: Record<'body' | 'tights' | 'skirt', { quads: Ref }>;
  groups: Record<string, Ref>;
  bones: { name: string; parent: number; roll: number; head: number[]; tail: number[] }[];
  morphs: { key: ShapeKey; end: '-' | '+'; scale: number; idx: Ref; d: Ref; joints: number[][][] }[];
};

export type Morph = { key: ShapeKey; end: '-' | '+'; idx: Uint32Array; d: Float32Array; joints: Float32Array };
export type BodyAsset = {
  base: Base;
  vertexCount: number;
  position: Float32Array;
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  quads: Record<'body' | 'tights' | 'skirt', Uint32Array>;
  groups: Record<string, Uint32Array>;
  bones: { name: string; parent: number; roll: number }[];
  /** bone heads and tails of the base body: (bones × 2 × 3) */
  joints: Float32Array;
  morphs: Morph[];
};

export function parseBody(buf: ArrayBuffer): BodyAsset {
  const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
  if (magic !== 'IMQ1') throw new Error('not a mannequin body file');
  const hlen = new DataView(buf).getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen))) as Header;
  const base = 8 + hlen;
  const f32 = (r: Ref) => new Float32Array(buf, base + r[0], r[1]);
  const u32 = (r: Ref) => new Uint32Array(buf, base + r[0], r[1]);
  const u8 = (r: Ref) => new Uint8Array(buf, base + r[0], r[1]);
  const i16 = (r: Ref) => new Int16Array(buf, base + r[0], r[1]);
  const sw = u8(h.skinWeight);
  const skinWeight = new Float32Array(sw.length);
  for (let i = 0; i < sw.length; i += 4) {
    const s = sw[i] + sw[i + 1] + sw[i + 2] + sw[i + 3] || 1;
    for (let k = 0; k < 4; k++) skinWeight[i + k] = sw[i + k] / s;
  }
  const joints = new Float32Array(h.bones.length * 6);
  h.bones.forEach((b, i) => joints.set([...b.head, ...b.tail], i * 6));
  return {
    base: h.base,
    vertexCount: h.vertexCount,
    position: f32(h.position),
    skinIndex: u8(h.skinIndex),
    skinWeight,
    quads: { body: u32(h.meshes.body.quads), tights: u32(h.meshes.tights.quads), skirt: u32(h.meshes.skirt.quads) },
    groups: Object.fromEntries(Object.entries(h.groups).map(([k, r]) => [k, u32(r)])),
    bones: h.bones.map((b) => ({ name: b.name, parent: b.parent, roll: b.roll ?? 0 })),
    joints,
    morphs: h.morphs.map((m) => {
      const q = i16(m.d);
      const d = new Float32Array(q.length);
      for (let i = 0; i < q.length; i++) d[i] = q[i] * m.scale;
      return { key: m.key, end: m.end, idx: u32(m.idx), d, joints: new Float32Array(m.joints.flat(2)) };
    }),
  };
}

/** Each morph's weight for a shape: a slider below 0.5 drives its "-" target, above 0.5 its "+" target. */
export function morphWeights(asset: BodyAsset, shape: Pick<Shape, ShapeKey>): number[] {
  return asset.morphs.map((m) => {
    const t = ((shape[m.key] ?? 0.5) - 0.5) * 2;
    return m.end === '-' ? Math.max(0, -t) : Math.max(0, t);
  });
}

/** Vertex positions and joints for a shape (the base body plus its weighted morphs). */
export function applyShape(asset: BodyAsset, shape: Pick<Shape, ShapeKey>, out: Float32Array<ArrayBufferLike> = new Float32Array(asset.position.length)) {
  out.set(asset.position);
  const joints = asset.joints.slice();
  morphWeights(asset, shape).forEach((w, k) => {
    if (w <= 0) return;
    const { idx, d, joints: dj } = asset.morphs[k];
    for (let i = 0; i < idx.length; i++) {
      const o = idx[i] * 3;
      out[o] += d[i * 3] * w;
      out[o + 1] += d[i * 3 + 1] * w;
      out[o + 2] += d[i * 3 + 2] * w;
    }
    for (let i = 0; i < joints.length; i++) joints[i] += dj[i] * w;
  });
  return { position: out, joints };
}

export { SHAPE_KEYS };
