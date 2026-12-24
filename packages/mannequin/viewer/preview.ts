/**
 * Dev preview: renders a built body (OBJ from tools/mannequin) in the studio, for screenshots while the real viewer
 * is being built. Query: ?obj=<url>&tone=<hex>&yaw=<deg>&w=&h=
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const q = new URLSearchParams(location.search);
const W = Number(q.get('w') ?? 600), H = Number(q.get('h') ?? 900);

function parseObj(text: string) {
  const pos: number[] = [], idx: number[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) { const [, x, y, z] = line.split(/\s+/); pos.push(+x, +y, +z); }
    else if (line.startsWith('f ')) {
      const f = line.trim().split(/\s+/).slice(1).map((t) => parseInt(t, 10) - 1);
      for (let k = 1; k + 1 < f.length; k++) idx.push(f[0], f[k], f[k + 1]);
    }
  }
  // keep only vertices used by faces (the OBJ lists every vertex)
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

async function main() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bg = new THREE.Color('#E9E2D8');
  scene.background = bg;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  // seamless paper: a floor that curves up into the wall behind
  const cyc = new THREE.Shape();
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI / 2; prof.push(new THREE.Vector2(-3 - Math.sin(a) * 2, 2 - Math.cos(a) * 2)); }
  void cyc;
  const floorGeo = new THREE.PlaneGeometry(30, 30);
  const paper = new THREE.MeshStandardMaterial({ color: '#E6DED3', roughness: 0.95 });
  const floor = new THREE.Mesh(floorGeo, paper);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), paper);
  wall.position.set(0, 6, -4);
  wall.receiveShadow = true;
  scene.add(wall);
  const coveGeo = new THREE.CylinderGeometry(2, 2, 30, 32, 1, true, Math.PI, Math.PI / 2);
  const cove = new THREE.Mesh(coveGeo, paper);
  cove.rotation.z = Math.PI / 2;
  cove.position.set(0, 2, -2);
  scene.add(cove);

  const key = new THREE.DirectionalLight('#fff4ea', 2.4);
  key.position.set(-2.2, 4.2, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -1.5; key.shadow.camera.right = 1.5; key.shadow.camera.top = 2.2; key.shadow.camera.bottom = -0.5;
  key.shadow.radius = 10; key.shadow.blurSamples = 20; key.shadow.bias = -0.0005;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffffff', 1.1);
  rim.position.set(2.5, 3, -3);
  scene.add(rim);

  const tone = q.get('tone') ?? '#A39486';
  const skin = new THREE.MeshPhysicalMaterial({ color: tone, roughness: 0.48, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.45, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color('#ffffff') });
  const text = await (await fetch(q.get('obj')!)).text();
  const geo = parseObj(text);
  const body = new THREE.Mesh(geo, skin);
  body.castShadow = true; body.receiveShadow = true;
  body.rotation.y = (Number(q.get('yaw') ?? 0) * Math.PI) / 180;
  scene.add(body);

  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const h = Number(q.get('frame') ?? bb.max.y - bb.min.y);
  const cam = new THREE.PerspectiveCamera(24, W / H, 0.1, 50);
  const dist = (h * 1.12) / (2 * Math.tan((24 * Math.PI) / 360));
  cam.position.set(0, h * 0.56, dist);
  cam.lookAt(0, h * 0.5, 0);
  renderer.render(scene, cam);
  (window as unknown as { __ready: boolean }).__ready = true;
}
main().catch((e) => { document.title = 'ERROR ' + e; (window as unknown as { __error: string }).__error = String(e); });
