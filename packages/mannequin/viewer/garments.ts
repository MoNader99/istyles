/**
 * The mannequin's clothes in three.js: one skinned mesh per garment shell (src/garment.ts), on the body's own
 * skeleton, smoothed like the body (one Catmull-Clark level), with the piece's product photo laid on by a shader
 * from the shell's texture parameters. The body is hidden under the clothes, so it never shows through.
 */
import * as THREE from 'three';
import type { BodyAsset } from '../src/asset';
import { catmullClark, subdivideSkin, subdivideValues, type Subdivision } from '../src/subdivide';
import { LAYER, SOLE, planGarment, shapeGarment, type CutLabels, type Fit, type GarmentKind, type Plan } from '../src/garment';

/** A piece to wear: its cut-out picture, its front view on an invisible mannequin when it has one, the API's fit and AI labels. */
export type WornInput = { id: string; kind: GarmentKind; image?: string; front?: string; fit?: unknown; labels?: unknown };
export type BodyCtx = { asset: BodyAsset; coarse: Float32Array; joints: Float32Array; mesh: THREE.SkinnedMesh; sub: Subdivision };
type ShellMesh = { sub: Subdivision; mesh: THREE.SkinnedMesh; coarse: Float32Array; skinI: Uint8Array; skinW: Float32Array };
type Dressed = { input: WornInput; plan: Plan; shells: ShellMesh[]; material: THREE.MeshPhysicalMaterial; under: Under[] };
type Under = { lo: number; hi: number; d: number };
/** Thickness a worn piece adds for the pieces over it, metres (in its own height range). */
const THICK: Record<GarmentKind, number> = { shoes: 0.007, bottom: 0.006, skirt: 0.007, top: 0.007, dress: 0.007, outer: 0.014 };

const texLoader = new THREE.TextureLoader();
/** No suit vertex near this body vertex (the head, the hands): never hidden. */
const NONE = 0xffffffff;

/** The garment shader: the photo's u,v from the shell's texture parameters (see Plan.rows and Plan.limbs). */
function garmentMaterial(plan: Plan, tex: THREE.Texture | null) {
  const [r, g, b] = plan.color.map((c) => c / 255);
  const m = new THREE.MeshPhysicalMaterial({
    color: tex ? '#ffffff' : new THREE.Color(r, g, b).convertSRGBToLinear(), roughness: plan.kind === 'shoes' ? 0.6 : 0.88, metalness: 0,
    sheen: 0.3, sheenRoughness: 0.8, sheenColor: new THREE.Color(r, g, b).convertSRGBToLinear().lerp(new THREE.Color(1, 1, 1), 0.15),
    side: THREE.DoubleSide,
  });
  const rows = plan.rows.slice(0, 6);
  const uniforms = {
    uPhoto: { value: tex },
    uUsePhoto: { value: tex ? 1 : 0 },
    uRows: { value: Array.from({ length: 6 }, (_, i) => new THREE.Vector4(...(rows[Math.min(i, rows.length - 1)] ?? [0, 0, 0, 1]))) },
    uRowCount: { value: rows.length },
    uLimbA: { value: [0, 1].map((i) => new THREE.Vector4(...(plan.limbs[i]?.slice(0, 4) ?? [0.2, 0.2, 0.1, 0.6]))) },
    uLimbW: { value: new THREE.Vector4(plan.limbs[0]?.[4] ?? 0.12, plan.limbs[0]?.[5] ?? 0.12, plan.limbs[1]?.[4] ?? 0.12, plan.limbs[1]?.[5] ?? 0.12) },
    uShoe: { value: plan.kind === 'shoes' ? 1 : 0 },
    uBox: { value: new THREE.Vector4(...plan.box) },
    uToe: { value: plan.toe === 'right' ? 1 : plan.toe === 'left' ? 2 : 0 },
    uSole: { value: (r + g + b) / 3 < 0.3 ? new THREE.Color(0.06, 0.06, 0.06) : new THREE.Color(0.86, 0.85, 0.82) },
    uBand: { value: plan.band },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 gA;\nattribute vec4 gB;\nvarying vec4 vGA;\nvarying vec4 vGB;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGA = gA;\nvGB = gB;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uPhoto;
uniform float uUsePhoto;
uniform vec4 uRows[6];
uniform int uRowCount;
uniform vec4 uLimbA[2];
uniform vec4 uLimbW;
uniform float uShoe;
uniform vec3 uSole;
uniform vec4 uBox;
uniform float uToe;
// a shoe: from the top (toe at the photo's bottom) or from the side (toe to the photo's right or left)
vec2 shoeUV(vec4 a) {
  vec2 f = uToe < 0.5 ? vec2(0.5 + 0.45 * clamp(a.x, -1.0, 1.0), mix(0.05, 0.95, a.y))
    : vec2(uToe < 1.5 ? mix(0.04, 0.96, a.y) : mix(0.96, 0.04, a.y), mix(0.96, 0.04, a.z));
  return mix(uBox.xy, uBox.zw, f);
}
uniform float uBand;
varying vec4 vGA;
varying vec4 vGB;
vec2 bodyUV(vec3 g) {
  vec4 a = uRows[0];
  vec4 b = uRows[0];
  for (int k = 0; k < 6; k++) {
    if (k >= uRowCount) break;
    b = uRows[k];
    if (g.z <= b.x) break;
    a = b;
  }
  float f = clamp((g.z - a.x) / max(1e-4, b.x - a.x), 0.0, 1.0);
  float v = mix(a.y, b.y, f), L = mix(a.z, b.z, f), R = mix(a.w, b.w, f);
  float s = clamp(g.x, -1.0, 1.0);
  // front: the photo across; back: the photo's side fabric, from each side seam to the back's middle
  float u = g.y >= 0.0 ? mix(L, R, 0.5 + 0.5 * s) : (s >= 0.0 ? R - (1.0 - s) * uBand * (R - L) : L + (1.0 + s) * uBand * (R - L));
  return vec2(u, v);
}
vec2 limbUV(vec4 l) {
  bool left = l.w > 0.0;
  vec4 A = left ? uLimbA[1] : uLimbA[0];
  float w = left ? mix(uLimbW.z, uLimbW.w, clamp(l.x, 0.0, 1.0)) : mix(uLimbW.x, uLimbW.y, clamp(l.x, 0.0, 1.0));
  vec2 d = A.zw - A.xy;
  d = length(d) > 1e-5 ? normalize(d) : vec2(0.0, 1.0);
  vec2 n = vec2(-d.y, d.x);
  if ((n.x > 0.0) != left) n = -n;
  return mix(A.xy, A.zw, clamp(l.x, 0.0, 1.0)) + n * clamp(l.y, -1.0, 1.0) * 0.5 * w;
}`)
      .replace('#include <map_fragment>', `
if (uUsePhoto > 0.5) {
  vec4 tc;
  if (uShoe > 0.5) tc = texture2D(uPhoto, shoeUV(vGA));
  else tc = mix(texture2D(uPhoto, bodyUV(vGA.xyz)), texture2D(uPhoto, limbUV(vGB)), smoothstep(0.3, 0.7, vGA.w));
  diffuseColor.rgb *= tc.rgb;
}
if (uShoe > 0.5 && uToe < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, uSole, smoothstep(0.35, 0.6, vGA.w));
if (!gl_FrontFacing) diffuseColor.rgb *= 0.5;`);
  };
  m.customProgramCacheKey = () => 'mq-garment-v2';
  return m;
}

export class Dresser {
  private worn: Dressed[] = [];
  private textures = new Map<string, Promise<THREE.Texture | null>>();
  private nearest = new WeakMap<BodyAsset, Uint32Array>();

  constructor(private group: THREE.Object3D, private changed: () => void) {}

  /** The pieces worn now, from the skin out. */
  get pieces() { return this.worn.map((w) => w.input); }
  /** The body mesh the clothes are bound to. */
  boundTo: THREE.SkinnedMesh | null = null;

  private texture(url?: string) {
    if (!url) return Promise.resolve(null);
    let t = this.textures.get(url);
    if (!t) {
      t = texLoader.loadAsync(url).then((tx) => {
        tx.colorSpace = THREE.SRGBColorSpace;
        tx.flipY = false;
        tx.anisotropy = 8;
        tx.needsUpdate = true;
        return tx;
      }).catch(() => null);
      this.textures.set(url, t);
    }
    return t;
  }

  /** Dresses `body` in `pieces` (one per kind; a dress replaces a top and a bottom). */
  async wear(body: BodyCtx, input: WornInput[]) {
    const pieces = pickOutfit(input);
    const tex = await Promise.all(pieces.map((p) => this.texture(p.image)));
    this.clear();
    this.boundTo = body.mesh;
    pieces.forEach((p, i) => {
      const plan = planGarment(body.asset, body.asset.position, body.asset.joints,
        { kind: p.kind, fit: (p.fit ?? null) as Fit | null, labels: (p.labels ?? null) as CutLabels | null });
      const material = garmentMaterial(plan, tex[i]);
      const shells = plan.shells.map((sh) => {
        const sub = catmullClark(sh.quads);
        const n = sh.src.length;
        const skinI = new Uint8Array(n * 4), skinW = new Float32Array(n * 4);
        for (let k = 0; k < n; k++) {
          const v = sh.t[k] < 0.5 ? sh.src[k] : sh.dst[k];
          skinI.set(body.asset.skinIndex.subarray(v * 4, v * 4 + 4), k * 4);
          skinW.set(body.asset.skinWeight.subarray(v * 4, v * 4 + 4), k * 4);
        }
        const sk = subdivideSkin(sub, skinI, skinW);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sub.vertexCount * 3), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sub.vertexCount * 3), 3));
        geo.setAttribute('gA', new THREE.BufferAttribute(subdivideValues(sub, sh.attrA, 4), 4));
        geo.setAttribute('gB', new THREE.BufferAttribute(subdivideValues(sub, sh.attrB, 4), 4));
        geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sk.index, 4));
        geo.setAttribute('skinWeight', new THREE.BufferAttribute(sk.weight, 4));
        geo.setIndex(new THREE.BufferAttribute(sub.index, 1));
        const mesh = new THREE.SkinnedMesh(geo, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.renderOrder = 1 + plan.layer;
        mesh.bind(body.mesh.skeleton, body.mesh.bindMatrix);
        this.group.add(mesh);
        return { sub, mesh, coarse: new Float32Array(n * 3), skinI, skinW };
      });
      this.worn.push({ input: p, plan, shells, material, under: [] });
    });
    // what each piece is worn over
    for (const w of this.worn) {
      w.under = this.worn.filter((o) => o !== w && o.plan.layer < w.plan.layer).map((o) => {
        const c = o.plan.cut;
        const hi = o.plan.kind === 'shoes' ? c.shoeTop : o.plan.kind === 'bottom' || o.plan.kind === 'skirt' ? c.waistBand : 9;
        const lo = o.plan.kind === 'shoes' ? -1 : c.hem;
        return { lo, hi, d: THICK[o.plan.kind] + c.ease * 0.5 };
      });
    }
    this.reshape(body);
  }

  clear() {
    for (const w of this.worn) {
      for (const s of w.shells) { this.group.remove(s.mesh); s.mesh.geometry.dispose(); }
      w.material.dispose();
    }
    this.worn = [];
    this.boundTo = null;
    this.changed();
  }

  /** Places every worn piece on the body's current shape. */
  reshape(body: BodyCtx) {
    for (const w of this.worn) {
      const pos = shapeGarment(w.plan, body.asset, body.coarse, body.joints, w.under);
      w.plan.shells.forEach((sh, i) => {
        const s = w.shells[i];
        s.coarse = pos[i];
        const geo = s.mesh.geometry;
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        subdivideValues(s.sub, s.coarse, 3, attr.array as Float32Array);
        attr.needsUpdate = true;
        geo.computeVertexNormals();
      });
    }
    this.changed();
  }

  /**
   * The body's coarse vertices hidden under the clothes (1) or shown (0): a vertex goes when the suit vertex nearest
   * to it is well inside a worn piece, or it sits inside a skirt tube's height range (legs, hips; never the arms).
   */
  covered(body: BodyCtx, out: Float32Array) {
    out.fill(0);
    if (!this.worn.length) return out;
    const near = this.nearestSuit(body.asset);
    const arm = armWeight(body.asset);
    const P = body.asset.position;
    for (const w of this.worn) {
      const tube = w.plan.tube;
      for (let v = 0; v < near.length; v++) {
        if (near[v] !== NONE && w.plan.covers[near[v]]) out[v] = 1;
        else if (tube && arm[v] < 0.2 && P[v * 3 + 1] < tube.top - 0.03 && P[v * 3 + 1] > tube.hem + 0.03) out[v] = 1;
      }
    }
    return out;
  }

  /** For each body vertex, the nearest vertex of the suit helper (base shape), cached per body. */
  private nearestSuit(asset: BodyAsset) {
    let near = this.nearest.get(asset);
    if (near) return near;
    let t0 = Infinity, t1 = -1;
    for (const v of asset.quads.tights) { t0 = Math.min(t0, v); t1 = Math.max(t1, v); }
    const P = asset.position, cell = 0.03;
    const grid = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let v = t0; v <= t1; v++) {
      const k = key(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(v);
    }
    let bodyN = 0;
    for (const v of asset.quads.body) bodyN = Math.max(bodyN, v + 1);
    near = new Uint32Array(bodyN);
    for (let v = 0; v < bodyN; v++) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      let best = NONE, bd = Infinity;
      for (let r = 1; r <= 3 && bd === Infinity; r++) {
        const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
        for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
          for (const u of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            const d = (P[u * 3] - x) ** 2 + (P[u * 3 + 1] - y) ** 2 + (P[u * 3 + 2] - z) ** 2;
            if (d < bd) { bd = d; best = u; }
          }
        }
      }
      near[v] = best;
    }
    this.nearest.set(asset, near);
    return near;
  }

  /**
   * What hanging arms must stay clear of: the worn torso and skirt shells (coarse, with their skin), and how much
   * thicker a sleeve makes the arm.
   */
  armRoom() {
    let sleeve = 0;
    const obstacles: { pos: Float32Array; skinI: Uint8Array; skinW: Float32Array }[] = [];
    for (const w of this.worn) {
      if (w.plan.kind === 'shoes' || w.plan.kind === 'bottom') continue;
      w.plan.shells.forEach((sh, i) => {
        const s = w.shells[i];
        // torso parts only: a sleeve moves with the arm
        const keep: number[] = [];
        for (let k = 0; k < sh.src.length; k++) if (sh.part[k] === 0) keep.push(k);
        const pos = new Float32Array(keep.length * 3), skinI = new Uint8Array(keep.length * 4), skinW = new Float32Array(keep.length * 4);
        keep.forEach((k, j) => {
          pos.set(s.coarse.subarray(k * 3, k * 3 + 3), j * 3);
          skinI.set(s.skinI.subarray(k * 4, k * 4 + 4), j * 4);
          skinW.set(s.skinW.subarray(k * 4, k * 4 + 4), j * 4);
        });
        obstacles.push({ pos, skinI, skinW });
      });
      if (w.plan.cut.sleeve > 0.35 && (w.plan.kind === 'top' || w.plan.kind === 'outer' || w.plan.kind === 'dress'))
        sleeve = Math.max(sleeve, 0.008 + w.plan.cut.ease + (w.plan.kind === 'outer' ? 0.012 : 0));
    }
    return { sleeve, obstacles };
  }

  /** How far the soles are lifted by shoes, metres. */
  get soleLift() { return this.worn.some((w) => w.plan.kind === 'shoes') ? SOLE : 0; }

  /** Extra distance for a hand resting on the hip: the clothes it rests on. */
  get hipOut() {
    let d = 0;
    for (const w of this.worn) if (['top', 'outer', 'dress', 'bottom', 'skirt'].includes(w.plan.kind)) d = Math.max(d, 0.008 + w.plan.cut.ease + (w.plan.kind === 'outer' ? 0.012 : 0));
    return d;
  }
}

/** One piece per kind, the last one given winning; a dress replaces a top and a bottom (and a skirt). */
export function pickOutfit(input: WornInput[]): WornInput[] {
  const by = new Map<GarmentKind, WornInput>();
  for (const p of input) if (p && p.kind in LAYER) by.set(p.kind, p);
  if (by.has('dress')) { by.delete('top'); by.delete('bottom'); by.delete('skirt'); }
  if (by.has('skirt') && by.has('bottom')) by.delete('bottom');
  return [...by.values()].sort((a, b) => LAYER[a.kind] - LAYER[b.kind]);
}

const armCache = new WeakMap<BodyAsset, Float32Array>();
function armWeight(asset: BodyAsset) {
  let a = armCache.get(asset);
  if (a) return a;
  const re = /^(upperarm|lowerarm|hand|thumb_\d\d|index_\d\d|middle_\d\d|ring_\d\d|pinky_\d\d)_(l|r)$/;
  const isArm = asset.bones.map((b) => re.test(b.name));
  a = new Float32Array(asset.vertexCount);
  for (let v = 0; v < asset.vertexCount; v++) for (let k = 0; k < 4; k++) if (isArm[asset.skinIndex[v * 4 + k]]) a[v] += asset.skinWeight[v * 4 + k];
  armCache.set(asset, a);
  return a;
}
