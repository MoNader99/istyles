/**
 * The mannequin viewer: a three.js page the app shows in a WebView (assets/viewer.html, built by
 * scripts/build-viewer.mjs). It owns the 3D scene only; the app drives it with ViewerCommand messages.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { applyShape, parseBody, type BodyAsset } from '../src/asset';
import { catmullClark, subdivideSkin, subdivideValues, type Subdivision } from '../src/subdivide';
import { poseById, type Axis, type PoseId, type PoseSteps } from '../src/poses';
import { DEFAULT_SHAPE, TONES, heightCm, normalizeShape, presetById, type Base, type Shape } from '../src/body';
import type { Backdrop, ViewerCommand, ViewerEvent } from '../src/protocol';
import { mountDevPanel, type PanelState } from './dev-panel';
import { fitArms, fitData, fitFeet, type FitData } from './fit-pose';
import { lowestSole, restBones, soleVertices, stepsToQuaternions } from './pose-math';
import { Dresser, pickOutfit, type BodyCtx, type WornInput } from './garments';
import { PhotoDresser, measureBody } from './photos';

type Win = Window & {
  __MQ_ASSETS__?: Partial<Record<Base, string>>;
  ReactNativeWebView?: { postMessage(s: string): void };
  __mq?: { send(c: ViewerCommand): void; ready: boolean; error?: string };
};
const win = window as Win;
const post = (e: ViewerEvent) => {
  if (win.ReactNativeWebView) win.ReactNativeWebView.postMessage(JSON.stringify(e));
  else if (window.parent !== window) window.parent.postMessage(e, '*');
};

// ------------------------------------------------------------------------------------------------------- renderer
/** The page area the scene fills: #mq-stage when the page has one (the browser playground), else the whole window. */
const stage = document.getElementById('mq-stage') ?? document.body;
const stageSize = (): [number, number] =>
  stage === document.body ? [window.innerWidth, window.innerHeight] : [Math.max(1, stage.clientWidth), Math.max(1, stage.clientHeight)];
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(...stageSize());
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(26, stageSize()[0] / stageSize()[1], 0.05, 60);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false;
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.55;
controls.minPolarAngle = Math.PI * 0.38;
controls.maxPolarAngle = Math.PI * 0.54;

let dirty = true;
controls.addEventListener('change', () => { dirty = true; });
// The camera only tilts and zooms; a sideways drag spins the mannequin on a turntable, so the back of an outfit is
// seen against the backdrop and under the same studio light.
controls.minAzimuthAngle = 0;
controls.maxAzimuthAngle = 0;
const turntable = new THREE.Group();
let yaw = 0, yawVel = 0, lastX = 0, lastT = 0;
const pointers = new Set<number>();
renderer.domElement.addEventListener('pointerdown', (e) => {
  pointers.add(e.pointerId);
  lastX = e.clientX; lastT = performance.now(); yawVel = 0;
});
window.addEventListener('pointermove', (e) => {
  if (pointers.size !== 1 || !pointers.has(e.pointerId)) return;
  const now = performance.now();
  const d = ((e.clientX - lastX) / Math.max(320, renderer.domElement.clientWidth)) * Math.PI * 1.5;
  yaw += d;
  yawVel = (d / Math.max(8, now - lastT)) * 1000;
  lastX = e.clientX; lastT = now;
  turntable.rotation.y = yaw;
  dirty = true;
});
const release = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (performance.now() - lastT > 80) yawVel = 0; // held still before letting go: no fling
};
window.addEventListener('pointerup', release);
window.addEventListener('pointercancel', release);

// ------------------------------------------------------------------------------------------------------- backdrop
/** Seamless paper: a floor that curves up into the wall behind, so there is never a horizon line. */
function cyclorama() {
  const prof: [number, number][] = [];
  prof.push([7, 0], [-1.6, 0]);
  const R = 1.4;
  for (let i = 1; i <= 16; i++) { const a = (i / 16) * Math.PI / 2; prof.push([-1.6 - Math.sin(a) * R, R - Math.cos(a) * R]); }
  prof.push([-3, 9]);
  const W = 18, cols = 2;
  const pos: number[] = [], idx: number[] = [];
  prof.forEach(([z, y]) => { for (let c = 0; c <= cols; c++) pos.push(-W / 2 + (W * c) / cols, y, z); });
  for (let r = 0; r < prof.length - 1; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const paper = new THREE.MeshStandardMaterial({ color: '#E7E0D6', roughness: 0.96, metalness: 0 });
const cyc = new THREE.Mesh(cyclorama(), paper);
cyc.receiveShadow = true;
scene.add(cyc);
scene.add(turntable);

const key = new THREE.DirectionalLight('#FFF3E6', 2.3);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 2.3, bottom: -0.4, near: 0.5, far: 14 });
key.shadow.radius = 14;
key.shadow.blurSamples = 24;
key.shadow.bias = -0.0004;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight('#FFFFFF', 1.0);
scene.add(rim);
const pool = new THREE.SpotLight('#FFE9D2', 0, 9, Math.PI / 7, 0.9, 1.2);
pool.position.set(0, 4.2, 1.5);
pool.target.position.set(0, 1.2, -2.8);
scene.add(pool, pool.target);

const BACKDROPS: Record<Backdrop, { paper: string; bg: string; key: [string, number, [number, number, number]]; rim: [string, number, [number, number, number]]; env: number; pool: number }> = {
  studio: { paper: '#E7E0D6', bg: '#E7E0D6', key: ['#FFF3E6', 2.3, [-2.4, 4.4, 3.4]], rim: ['#FFFFFF', 1.0, [2.6, 3.2, -3]], env: 0.55, pool: 0 },
  gallery: { paper: '#C9C6C1', bg: '#C9C6C1', key: ['#FFFFFF', 2.0, [-1.6, 4.8, 3.0]], rim: ['#E8EEFF', 1.3, [2.8, 3.0, -2.6]], env: 0.45, pool: 14 },
  dusk: { paper: '#B99C8A', bg: '#B99C8A', key: ['#FFC08A', 2.6, [-3.4, 2.4, 3.0]], rim: ['#9DB7FF', 1.6, [3, 2.6, -2.4]], env: 0.4, pool: 0 },
};
function setBackdrop(b: Backdrop) {
  const d = BACKDROPS[b] ?? BACKDROPS.studio;
  paper.color.set(d.paper);
  scene.background = new THREE.Color(d.bg);
  key.color.set(d.key[0]); key.intensity = d.key[1]; key.position.set(...d.key[2]);
  rim.color.set(d.rim[0]); rim.intensity = d.rim[1]; rim.position.set(...d.rim[2]);
  scene.environmentIntensity = d.env;
  pool.intensity = d.pool;
  dirty = true;
}

// ------------------------------------------------------------------------------------------------------------ body
const skin = new THREE.MeshPhysicalMaterial({
  color: TONES.stone.hex, roughness: 0.5, metalness: 0, clearcoat: 0.22, clearcoatRoughness: 0.42,
  sheen: 0.35, sheenRoughness: 0.65, sheenColor: new THREE.Color('#FFFFFF'),
});

// the body is hidden where clothes cover it (attribute 'covered', 1 = under a piece), so it never shows through
skin.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float covered;\nvarying float vCovered;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCovered = covered;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vCovered;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vCovered > 0.5) discard;');
};
skin.customProgramCacheKey = () => 'mq-skin-v1';

type Body = {
  asset: BodyAsset; sub: Subdivision; mesh: THREE.SkinnedMesh; bones: THREE.Bone[]; coarse: Float32Array; fit: FitData;
  joints: Float32Array; soles: Uint32Array; restRootY: number; cover: Float32Array;
};
const bodies: Partial<Record<Base, Body>> = {};
let body: Body | undefined;

function makeBody(asset: BodyAsset): Body {
  const sub = catmullClark(asset.quads.body);
  const sk = subdivideSkin(sub, asset.skinIndex, asset.skinWeight);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sub.vertexCount * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sub.vertexCount * 3), 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sk.index, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sk.weight, 4));
  geo.setAttribute('covered', new THREE.BufferAttribute(new Float32Array(sub.vertexCount), 1));
  geo.setIndex(new THREE.BufferAttribute(sub.index, 1));
  const bones = asset.bones.map((b) => Object.assign(new THREE.Bone(), { name: b.name }));
  asset.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  const mesh = new THREE.SkinnedMesh(geo, skin);
  mesh.add(bones[0]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  return { asset, sub, mesh, bones, coarse: new Float32Array(asset.position.length), fit: fitData(asset), joints: asset.joints, soles: soleVertices(asset), restRootY: 0,
           cover: new Float32Array(asset.vertexCount) };
}

function restSkeleton(b: Body) {
  // bone inverses are world matrices: take them with the turntable squared, like the skin's rest positions
  const spin = turntable.rotation.y;
  turntable.rotation.y = 0;
  turntable.updateMatrixWorld(true);
  restBones(b.mesh, b.asset, b.joints);
  b.restRootY = b.bones[0].position.y;
  turntable.rotation.y = spin;
  turntable.updateMatrixWorld(true);
}

// --------------------------------------------------------------------------------------------------------- clothes
const dresser = new Dresser(turntable, () => { dirty = true; });
/** Pieces with a picture are worn as that picture (photos.ts); shoes, and pieces whose picture cannot be read, as 3D shells. */
const photos = new PhotoDresser(turntable, () => { dirty = true; });
let outfit: WornInput[] = [];
const ctx = (b: Body): BodyCtx => ({ asset: b.asset, coarse: b.coarse, joints: b.joints, mesh: b.mesh, sub: b.sub });
function updateCover(b: Body) {
  dresser.covered(ctx(b), b.cover);
  photos.covered(ctx(b), b.cover);
  const attr = b.mesh.geometry.getAttribute('covered') as THREE.BufferAttribute;
  subdivideValues(b.sub, b.cover, 1, attr.array as Float32Array);
  attr.needsUpdate = true;
  dirty = true;
}
/** Puts the outfit on this body, then lets the pose make room for it (arms clear of the clothes, soles on shoes). */
async function dressBody(b: Body, animate = true) {
  const shown = pickOutfit(outfit);
  const failed = await photos.load(shown.filter((p) => photos.takes(p)));
  await dresser.wear(ctx(b), [...shown.filter((p) => !photos.takes(p)), ...failed]);
  const rejected = bindPhotos(b);
  if (rejected.length) await dresser.wear(ctx(b), [...dresser.pieces, ...rejected]);
  updateCover(b);
  post({ type: 'unworn', ids: photos.refused.map((p) => p.id) });
  if (body !== b) return;
  const to = poseTargets(b, poseId);
  if (animate) { poseFrom = b.bones.map((bn) => bn.quaternion.clone()); poseTo = to; poseT = 0; }
  else { poseTo = to; applyPoseBlend(1); }
}

/**
 * Fits the photo pieces to this body: read standing relaxed, the arms turned to run down their sleeves, the shells
 * built and bound to the bones there. Returns the pieces whose photo could not be read.
 */
function bindPhotos(b: Body): WornInput[] {
  if (!photos.count) return [];
  const spin = turntable.rotation.y;
  turntable.rotation.y = 0;
  turntable.updateMatrixWorld(true);
  const saved = b.bones.map((bn) => bn.quaternion.clone());
  const rootY = b.bones[0].position.y;
  const put = (q: THREE.Quaternion[]) => { b.bones.forEach((bn, i) => bn.quaternion.copy(q[i])); groundFeet(b); };
  try {
    photos.aims = {};
    put(poseTargets(b, 'relaxed'));
    const rejected = photos.plan(measureBody(ctx(b)));
    put(poseTargets(b, 'relaxed'));
    photos.build(ctx(b), measureBody(ctx(b)));
    return rejected;
  } finally {
    b.bones.forEach((bn, i) => bn.quaternion.copy(saved[i]));
    b.bones[0].position.y = rootY;
    turntable.rotation.y = spin;
    turntable.updateMatrixWorld(true);
  }
}
/** A slider moved: the photo pieces are fitted again once it rests (until then they follow the bones). */
let photoTimer = 0;
function refitPhotos(b: Body) {
  clearTimeout(photoTimer);
  photoTimer = window.setTimeout(() => {
    if (body !== b || !photos.count) return;
    bindPhotos(b);
    updateCover(b);
    poseTo = poseTargets(b, poseId);
    if (poseT >= 1) applyPoseBlend(1);
    dirty = true;
  }, 140);
}

function setShape(b: Body, s: Shape) {
  const { joints } = applyShape(b.asset, s, b.coarse);
  b.joints = joints;
  const geo = b.mesh.geometry;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  subdivideValues(b.sub, b.coarse, 3, pos.array as Float32Array);
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  restSkeleton(b);
  if (body === b && dresser.pieces.length) dresser.reshape(ctx(b));
  if (body === b && photos.count) refitPhotos(b);
  for (let i = 0; i < b.bones.length; i++) b.bones[i].quaternion.copy(poseNow[i] ?? new THREE.Quaternion());
  groundFeet(b);
  dirty = true;
}

// ----------------------------------------------------------------------------------------------------------- poses
let poseNow: THREE.Quaternion[] = [];
let poseFrom: THREE.Quaternion[] = [];
let poseTo: THREE.Quaternion[] = [];
let poseT = 1;
let poseId: PoseId = 'relaxed';
let poseNone = new URLSearchParams(location.search).get('pose') === 'none';

/** Extra steps from the page's address (?steps=bone:axis:deg,...), for authoring poses. */
const urlSteps: PoseSteps = {};
for (const part of (new URLSearchParams(location.search).get('steps') ?? '').split(',').filter(Boolean)) {
  const [bone, axis, deg] = part.split(':');
  (urlSteps[bone] ??= []).push([axis as Axis, Number(deg)]);
}
const noFit = new URLSearchParams(location.search).has('nofit');
function poseTargets(b: Body, id: PoseId) {
  const pose = poseById(id);
  const steps: PoseSteps = { ...(poseNone ? {} : pose.bones), ...urlSteps };
  // a photo sleeve is a shell over the front and back of its arm: a hand on the hip keeps the upper arm's twist small
  if (id === 'hand-hip' && body === b && photos.sleeved) {
    for (const name of ['upperarm_l', 'upperarm_r']) {
      const list = steps[name];
      if (list) steps[name] = list.map(([axis, deg]) => [axis, axis === 'y' ? deg * 0.4 : deg] as [typeof axis, number]);
    }
  }
  // a long skirt, dress or coat (photo-dressed) keeps a stride short: it hangs from the hips and cannot follow a leg far
  if (id === 'stride' && body === b && photos.long) {
    for (const [name, list] of Object.entries(steps)) {
      if (list && /^(pelvis|thigh|calf|foot|ball)_?/.test(name)) steps[name] = list.map(([axis, deg]) => [axis, deg * 0.35] as [typeof axis, number]);
    }
  }
  const q = stepsToQuaternions(b.asset, b.joints, steps);
  // one set of angles for every body: arms hang clear of this body's hips, a hip hand finds this body's waist.
  // The fit reads the body in its own frame, so the turntable is squared for it.
  if (poseNone || noFit) return q;
  const spin = turntable.rotation.y;
  turntable.rotation.y = 0;
  turntable.updateMatrixWorld(true);
  const dressed = body === b && (dresser.pieces.length > 0 || photos.count > 0);
  const room = dressed ? { ...dresser.armRoom(), hipOut: Math.max(dresser.hipOut, photos.hipOut), aim: photos.aims } : undefined;
  if (room) room.sleeve = Math.max(room.sleeve, photos.sleeveRoom);
  try { return fitFeet(b.mesh, b.asset, b.coarse, b.joints, b.soles, fitArms(b.mesh, b.asset, b.coarse, b.fit, q, pose.arms, room), pose.feet); }
  finally { turntable.rotation.y = spin; turntable.updateMatrixWorld(true); }
}

function setPose(id: PoseId, instant = false) {
  poseId = id;
  poseNone = false;
  if (!body) return;
  poseTo = poseTargets(body, id);
  poseFrom = body.bones.map((bn) => bn.quaternion.clone());
  poseT = instant ? 1 : 0;
  if (instant) applyPoseBlend(1);
  dirty = true;
}

function applyPoseBlend(t: number) {
  if (!body) return;
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  poseNow = body.bones.map((bn, i) => {
    const q = (poseFrom[i] ?? new THREE.Quaternion()).clone().slerp(poseTo[i] ?? new THREE.Quaternion(), e);
    bn.quaternion.copy(q);
    return q;
  });
  groundFeet(body);
}

/** Keeps the lowest sole vertex on the floor for the current pose. */
function groundFeet(b: Body) {
  b.bones[0].position.y = b.restRootY;
  b.mesh.updateMatrixWorld(true);
  const minY = lowestSole(b.mesh, b.asset, b.coarse, b.soles);
  if (Number.isFinite(minY)) b.bones[0].position.y = b.restRootY - minY + (body === b ? dresser.soleLift : 0);
  b.mesh.updateMatrixWorld(true);
}

// ---------------------------------------------------------------------------------------------------------- camera
let zoom: 'full' | 'upper' = 'full';
let framedHeight = 0, framedDist = 0;
/** Fits the camera to a body of this height; keepZoom keeps how far the person had zoomed in or out. */
function frame(height: number, keepAngle = true, keepZoom = false) {
  const [sw, sh] = stageSize();
  const aspect = sw / sh;
  const fovV = THREE.MathUtils.degToRad(camera.fov);
  const fit = zoom === 'full' ? height * 1.14 : height * 0.62;
  const fitW = zoom === 'full' ? 1.1 : 0.75;
  const dist = Math.max(fit / (2 * Math.tan(fovV / 2)), fitW / (2 * Math.tan(fovV / 2) * aspect));
  const ty = zoom === 'full' ? height * 0.5 : height * 0.72;
  const az = keepAngle ? controls.getAzimuthalAngle() : 0;
  const k = keepZoom && framedDist ? THREE.MathUtils.clamp(controls.getDistance() / framedDist, 0.45, 1.08) : 1;
  framedHeight = height;
  framedDist = dist;
  controls.target.set(0, ty, 0);
  camera.position.set(Math.sin(az) * dist * k, ty + height * 0.03, Math.cos(az) * dist * k);
  controls.minDistance = dist * 0.45;
  controls.maxDistance = dist * 1.08;
  controls.update();
  dirty = true;
}
let shapeNow: Shape = DEFAULT_SHAPE.feminine;
const heightOf = () => heightCm(shapeNow.height, shapeNow.base) / 100;

// --------------------------------------------------------------------------------------------------------- loading
/** Download progress for pages that show it (the playground): window events 'mq-progress' {base, loaded, total}. */
const progress = (base: Base, loaded: number, total: number) =>
  window.dispatchEvent(new CustomEvent('mq-progress', { detail: { base, loaded, total } }));
async function fetchBin(url: string, base: Base): Promise<ArrayBuffer> {
  try {
    const r = await fetch(url);
    if (r.ok) {
      const total = Number(r.headers.get('content-length')) || 0;
      const reader = r.body?.getReader();
      if (!reader) return await r.arrayBuffer();
      const parts: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.length;
        progress(base, loaded, total);
      }
      const all = new Uint8Array(loaded);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      return all.buffer;
    }
  } catch { /* file:// in WKWebView: fall back to XHR */ }
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('GET', url);
    x.responseType = 'arraybuffer';
    x.onload = () => (x.response ? res(x.response as ArrayBuffer) : rej(new Error('empty ' + url)));
    x.onerror = () => rej(new Error('cannot load ' + url));
    x.send();
  });
}
const loading: Partial<Record<Base, Promise<Body>>> = {};
function loadBody(base: Base) {
  loading[base] ??= fetchBin(win.__MQ_ASSETS__?.[base] ?? `body-${base}.bin`, base).then((buf) => {
    const b = makeBody(parseBody(buf));
    bodies[base] = b;
    window.dispatchEvent(new CustomEvent('mq-loaded', { detail: { base } }));
    return b;
  });
  return loading[base]!;
}

async function show(s: Shape) {
  const b = await loadBody(s.base);
  const first = !body;
  if (body !== b) {
    if (body) turntable.remove(body.mesh);
    turntable.add(b.mesh);
    body = b;
  }
  shapeNow = s;
  skin.color.set(TONES[s.tone].hex);
  const switched = (dresser.pieces.length > 0 && dresser.boundTo !== b.mesh) || (photos.count > 0 && photos.boundTo !== b.mesh);
  if (switched) { dresser.clear(); photos.clear(); }
  if (first || poseTo.length !== b.bones.length) {
    setShape(b, s);
    poseTo = poseTargets(b, poseId);
    poseFrom = poseTo.map((q) => q.clone());
    applyPoseBlend(1);
    poseT = 1;
  } else setShape(b, s);
  // pose steps that twist about a bone depend on the shape's bone directions
  poseTo = poseTargets(b, poseId);
  if (poseT >= 1) applyPoseBlend(1);
  if ((switched || (first && outfit.length)) && outfit.length) await dressBody(b, false);
  if (first) frame(heightOf(), false);
  else if (Math.abs(heightOf() - framedHeight) > 0.004) frame(heightOf(), true, true); // taller or shorter: keep it all in view
}

// -------------------------------------------------------------------------------------------------------- commands
let queue = Promise.resolve();
function handle(c: ViewerCommand) {
  queue = queue.then(async () => {
    switch (c.type) {
      case 'shape': await show(normalizeShape(c.shape)); break;
      case 'pose': setPose(c.pose); break;
      case 'view':
        if (c.backdrop) setBackdrop(c.backdrop);
        if (c.zoom) { zoom = c.zoom; frame(heightOf()); }
        if (typeof c.turn === 'number') { yaw = -THREE.MathUtils.degToRad(c.turn); yawVel = 0; turntable.rotation.y = yaw; }
        break;
      case 'snapshot': {
        renderer.render(scene, camera);
        post({ type: 'snapshot', dataUrl: renderer.domElement.toDataURL('image/jpeg', 0.9) });
        break;
      }
      case 'outfit':
        outfit = Array.isArray(c.pieces) ? (c.pieces as WornInput[]) : [];
        if (body) await dressBody(body);
        break;
    }
    dirty = true;
  }).catch((e) => { post({ type: 'error', message: String(e?.message ?? e) }); win.__mq!.error = String(e); });
}
const onMessage = (e: MessageEvent) => {
  try { handle(typeof e.data === 'string' ? JSON.parse(e.data) : e.data); } catch { /* not ours */ }
};
window.addEventListener('message', onMessage);
document.addEventListener('message', onMessage as unknown as EventListener);
win.__mq = { send: handle, ready: false };

// ------------------------------------------------------------------------------------------------------------ loop
let last = performance.now();
function tick(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (poseT < 1) { poseT = Math.min(1, poseT + dt / 0.45); applyPoseBlend(poseT); dirty = true; }
  if (pointers.size === 0 && Math.abs(yawVel) > 0.02) {
    yaw += yawVel * dt;
    yawVel *= Math.pow(0.05, dt);
    turntable.rotation.y = yaw;
    dirty = true;
  }
  if (controls.update()) dirty = true;
  if (dirty && body) { renderer.render(scene, camera); dirty = false; }
  requestAnimationFrame(tick);
}
function resize() {
  const [w, h] = stageSize();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  frame(heightOf());
}
window.addEventListener('resize', resize);
if (stage !== document.body) new ResizeObserver(resize).observe(stage);

// ----------------------------------------------------------------------------------------------------------- start
/** The browser playground (dist/playground) docks the panel in #mq-panel and keeps its state between visits. */
type Playground = { initial: Promise<Partial<PanelState> | null>; save(s: PanelState): void };
const playground = (window as Window & { __MQ_PLAYGROUND__?: Playground }).__MQ_PLAYGROUND__;
const panelHost = document.getElementById('mq-panel');
const q = new URLSearchParams(location.search);

async function start() {
  const saved = playground ? await playground.initial.catch(() => null) : null;
  const startPreset = presetById(saved?.preset ?? q.get('preset') ?? '');
  const startBase: Base = startPreset?.base ?? (q.get('base') === 'masculine' ? 'masculine' : 'feminine');
  const shape = saved?.shape ? normalizeShape(saved.shape) : normalizeShape({ ...DEFAULT_SHAPE[startBase], ...startPreset?.values });
  const asked = saved?.backdrop ?? q.get('backdrop');
  const backdrop: Backdrop = asked === 'gallery' || asked === 'dusk' ? asked : 'studio';
  setBackdrop(backdrop);
  const pose = saved?.pose ?? q.get('pose');
  if (pose && pose !== 'none') poseId = poseById(pose).id;
  await show(shape);
  if (q.get('turn')) handle({ type: 'view', turn: Number(q.get('turn')) });
  renderer.render(scene, camera);
  win.__mq!.ready = true;
  post({ type: 'ready' });
  window.dispatchEvent(new Event('mq-ready'));
  if (panelHost || q.get('dev')) {
    mountDevPanel(handle, { shape, pose: poseId, backdrop, preset: startPreset?.id ?? saved?.preset ?? '' }, panelHost ?? undefined, playground?.save);
  }
  requestAnimationFrame(tick);
}
start().catch((e) => { win.__mq!.error = String(e); post({ type: 'error', message: String(e) }); window.dispatchEvent(new CustomEvent('mq-error', { detail: String(e) })); });
