import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Game, W, D, N, TYPES, shapeCells, armToGrid, LOCK_DELAY, STONE, STALE_TIME } from './logic.js?v=6';
import { sfx } from './audio.js?v=6';
import { music } from './music.js?v=6';
import { leaderboard } from './leaderboard.js?v=6';

// ---------------------------------------------------------------- constants
const HALF = (N - 1) / 2;
const PIECE_COLORS = {
  I: '#3ec9ff', O: '#ffd23f', T: '#b065ff', S: '#6fdc3a',
  Z: '#ff3b5c', J: '#3d6bff', L: '#ff8a1f',
};
// Identity colours for the four sides of the core (original top, left, bottom, right).
const SIDE_COLORS = ['#ff6fa8', '#6fdc8c', '#ffcf40', '#4fb8ff'];
const isTouch = matchMedia('(hover: none)').matches;

// ---------------------------------------------------------------- renderer
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 1, 300);
const camBase = new THREE.Vector3();
const camShake = { x: 0, y: 0, vx: 0, vy: 0 };

scene.add(new THREE.HemisphereLight(0xfff0ff, 0xd8c8ff, 0.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-10, 18, 30);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 80 });
sun.shadow.bias = -0.0006;
sun.shadow.radius = 4;
scene.add(sun);

function fitCamera() {
  const aspect = innerWidth / innerHeight;
  camera.aspect = aspect;
  // Leave room for the HUD on wide screens and the touch bar on phones.
  const needH = N + (isTouch || innerWidth < 760 ? 9 : 3);
  const needW = N + (innerWidth >= 760 ? 14 : 0.5);
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const dist = Math.max(needH / 2 / t, needW / 2 / (t * aspect));
  const yShift = isTouch || innerWidth < 760 ? -2.2 : 0;
  camBase.set(0, yShift - dist * 0.12, dist);
  camera.position.copy(camBase);
  camera.lookAt(0, yShift, 0);
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
fitCamera();
addEventListener('resize', fitCamera);

// ---------------------------------------------------------------- materials
const blockGeo = new RoundedBoxGeometry(0.94, 0.94, 0.86, 5, 0.4);
const useTransmission = !isTouch;

function jellyMaterial(hex) {
  const c = new THREE.Color(hex);
  return new THREE.MeshPhysicalMaterial({
    color: c,
    roughness: 0.16,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    sheen: 1,
    sheenColor: c.clone().lerp(new THREE.Color('#ffffff'), 0.6),
    sheenRoughness: 0.35,
    emissive: c,
    emissiveIntensity: 0.14,
    transmission: useTransmission ? 0.22 : 0,
    thickness: 0.9,
    ior: 1.35,
    attenuationColor: c,
    attenuationDistance: 0.6,
  });
}
const MATS = [null, ...TYPES.map((t) => jellyMaterial(PIECE_COLORS[t]))];
// Each physical side of the core gets its own copy of the jelly materials so a
// neglected side can fade toward gray on its own.
const STALE_GRAY = new THREE.Color('#a29ea8');
const SIDE_MATS = [0, 1, 2, 3].map(() => [null, ...TYPES.map((t) => {
  const m = jellyMaterial(PIECE_COLORS[t]);
  m.userData.base = new THREE.Color(PIECE_COLORS[t]);
  m.userData.sheenBase = m.sheenColor.clone();
  return m;
})]);
const sideFade = [-1, -1, -1, -1];
function fadeSide(id, f) {
  if (Math.abs(sideFade[id] - f) < 0.002) return;
  sideFade[id] = f;
  const e = f * f * (3 - 2 * f) * 0.92; // smooth, and never quite as flat as real stone
  for (let i = 1; i < SIDE_MATS[id].length; i++) {
    const m = SIDE_MATS[id][i];
    m.color.copy(m.userData.base).lerp(STALE_GRAY, e);
    m.emissive.copy(m.color);
    m.emissiveIntensity = 0.14 * (1 - e);
    m.sheenColor.copy(m.userData.sheenBase).lerp(STALE_GRAY, e);
    m.roughness = 0.16 + 0.3 * e;
    m.attenuationColor.copy(m.color);
  }
}
const STONE_MAT = new THREE.MeshPhysicalMaterial({
  color: '#8d8894', roughness: 0.78, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.6,
});
MATS[STONE] = STONE_MAT;
const GHOST_MATS = [null, ...TYPES.map((t) => new THREE.MeshBasicMaterial({
  color: PIECE_COLORS[t], transparent: true, opacity: 0.22, depthWrite: false,
}))];

// ---------------------------------------------------------------- board group (rotates)
const board = new THREE.Group();
scene.add(board);
let orient = 0;          // number of clockwise board turns
let boardAngle = 0;      // current visual angle
let boardVel = 0;

function screenXY(r, c) { return [c - HALF, HALF - r]; }
function toLocal(x, y) {
  const a = orient * Math.PI / 2;
  const cs = Math.cos(a), sn = Math.sin(a);
  return [x * cs - y * sn, x * sn + y * cs];
}
function cellLocal(r, c) { return toLocal(...screenXY(r, c)); }

// Core: a big squishy pearl-jelly cube with a face and coloured edges.
const coreGroup = new THREE.Group();
board.add(coreGroup);
const coreMat = new THREE.MeshPhysicalMaterial({
  color: '#fff3fa', roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1,
  sheen: 1, sheenColor: new THREE.Color('#ffc4e1'), emissive: '#ffe3f1', emissiveIntensity: 0.15,
});
const core = new THREE.Mesh(new RoundedBoxGeometry(W - 0.1, W - 0.1, 1.4, 8, 0.6), coreMat);
core.castShadow = true;
core.receiveShadow = true;
core.userData = { s: 0, v: 0, off: new THREE.Vector2(), base: new THREE.Vector2() };
coreGroup.add(core);

function faceTexture(blink = false) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, 512, 512);
  g.fillStyle = '#4a2350';
  if (blink) {
    g.lineWidth = 16; g.lineCap = 'round'; g.strokeStyle = '#4a2350';
    for (const x of [176, 336]) { g.beginPath(); g.arc(x, 236, 30, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); }
  } else {
    for (const x of [176, 336]) {
      g.beginPath(); g.ellipse(x, 230, 30, 40, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(x - 10, 214, 11, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#4a2350';
    }
  }
  g.fillStyle = 'rgba(255,110,160,0.45)';
  for (const x of [128, 384]) { g.beginPath(); g.ellipse(x, 300, 40, 24, 0, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = '#4a2350'; g.lineWidth = 14; g.lineCap = 'round';
  g.beginPath(); g.arc(256, 292, 34, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const faceOpen = faceTexture(false);
const faceBlink = faceTexture(true);
const face = new THREE.Mesh(
  new THREE.PlaneGeometry(W * 0.8, W * 0.8),
  new THREE.MeshBasicMaterial({ map: faceOpen, transparent: true, depthWrite: false }),
);
face.position.z = 0.71;
coreGroup.add(face);

// Coloured edge stripes so you can tell the sides apart, plus tinted wells behind each arm.
const stripeGeo = new RoundedBoxGeometry(W - 1.4, 0.42, 0.5, 4, 0.2);
const wellGeo = new THREE.PlaneGeometry(W, D);
const gridLines = (() => {
  const pts = [];
  for (let i = 1; i < W; i++) pts.push(-W / 2 + i, -D / 2, 0, -W / 2 + i, D / 2, 0);
  for (let j = 1; j < D; j++) pts.push(-W / 2, -D / 2 + j, 0, W / 2, -D / 2 + j, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
})();
for (let k = 0; k < 4; k++) {
  // Arm k's centre in screen space at orient 0, then the same rotation applies forever (group rotates).
  const [r0, c0] = armToGrid(k, (D - 1) / 2, D + (W - 1) / 2);
  const [x, y] = screenXY(r0, c0);
  const angle = Math.atan2(y, x) - Math.PI / 2;
  const col = new THREE.Color(SIDE_COLORS[k]);

  const well = new THREE.Mesh(wellGeo, new THREE.MeshStandardMaterial({
    color: col.clone().lerp(new THREE.Color('#ffffff'), 0.55), roughness: 0.9, transparent: true, opacity: 0.55,
  }));
  well.position.set(x, y, -0.5);
  well.rotation.z = angle;
  well.receiveShadow = true;
  board.add(well);

  const lines = new THREE.LineSegments(gridLines, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.18 }));
  lines.position.set(x, y, -0.48);
  lines.rotation.z = angle;
  board.add(lines);

  const stripe = new THREE.Mesh(stripeGeo, jellyMaterial(SIDE_COLORS[k]));
  const dist = W / 2 - 0.45;
  const dir = new THREE.Vector2(x, y).normalize();
  stripe.position.set(dir.x * dist, dir.y * dist, 0.62);
  stripe.rotation.z = angle;
  stripe.castShadow = true;
  coreGroup.add(stripe);
}

// ---------------------------------------------------------------- springs / jiggle
function makeBlock(color, sideId = -1) {
  const mat = color === STONE ? STONE_MAT : (sideId >= 0 ? SIDE_MATS[sideId][color] : MATS[color]);
  const m = new THREE.Mesh(blockGeo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.userData = { color, s: 0, v: 0, off: new THREE.Vector2(), base: new THREE.Vector2() };
  return m;
}
function kick(m, amount) { m.userData.v += amount; }
function stepJiggle(m, dt) {
  const u = m.userData;
  if (Math.abs(u.s) > 1e-4 || Math.abs(u.v) > 1e-4) {
    const a = -320 * u.s - 11 * u.v;
    u.v += a * dt;
    u.s += u.v * dt;
    m.scale.set(1 + u.s * 0.7, 1 - u.s, 1 + u.s * 0.35);
  } else if (m.scale.x !== 1) {
    u.s = u.v = 0;
    m.scale.set(1, 1, 1);
  }
  if (u.off.lengthSq() > 1e-5) {
    u.off.multiplyScalar(Math.exp(-dt * 14));
    m.position.x = u.base.x + u.off.x;
    m.position.y = u.base.y + u.off.y;
  } else if (u.off.x || u.off.y) {
    u.off.set(0, 0);
    m.position.x = u.base.x; m.position.y = u.base.y;
  }
}

// ---------------------------------------------------------------- locked blocks
const blocks = new Map(); // grid index -> mesh
// Which physical side (0..3, fixed to the core) a screen cell belongs to right now.
function screenArm(r, c) {
  if (r < D) return 0;
  if (r >= D + W) return 2;
  return c < D ? 1 : 3;
}
function sideIdOf(r, c) { return (screenArm(r, c) + orient) % 4; }
function placeBlock(m, r, c) {
  const [x, y] = cellLocal(r, c);
  m.userData.base.set(x, y);
  m.position.set(x + m.userData.off.x, y + m.userData.off.y, 0);
}
function syncBlocks() {
  const g = game.grid;
  for (let i = 0; i < N * N; i++) {
    const v = g[i];
    let m = blocks.get(i);
    if (!v) {
      if (m) { board.remove(m); blocks.delete(i); }
      continue;
    }
    if (!m || m.userData.color !== v) {
      if (m) board.remove(m);
      m = makeBlock(v, sideIdOf(Math.floor(i / N), i % N));
      board.add(m);
      blocks.set(i, m);
    }
    placeBlock(m, Math.floor(i / N), i % N);
  }
}
// After a board turn the data moved, but in board-local space nothing moved, so just re-key.
function remapBlocks(dir) {
  const next = new Map();
  for (const [i, m] of blocks) {
    const r = Math.floor(i / N), c = i % N;
    const j = dir > 0 ? c * N + (N - 1 - r) : (N - 1 - c) * N + r;
    next.set(j, m);
  }
  blocks.clear();
  for (const [k, v] of next) blocks.set(k, v);
}

// ---------------------------------------------------------------- falling piece (screen space)
const pieceGroup = new THREE.Group();
scene.add(pieceGroup);
const pieceMeshes = [0, 1, 2, 3].map(() => { const m = makeBlock(1); pieceGroup.add(m); return m; });
const ghostMeshes = [0, 1, 2, 3].map(() => {
  const m = new THREE.Mesh(blockGeo, GHOST_MATS[1]);
  m.scale.setScalar(0.92);
  pieceGroup.add(m);
  return m;
});
let pieceSnap = true;

function updatePiece(dt) {
  const p = game.piece;
  const visible = !!p && !game.over;
  pieceMeshes.forEach((m) => (m.visible = visible));
  ghostMeshes.forEach((m) => (m.visible = visible));
  if (!visible) return;
  const color = TYPES.indexOf(p.type) + 1;
  const cells = game.cellsOf(p);
  const ghost = game.ghost();
  const gcells = game.cellsOf(ghost);
  const k = pieceSnap ? 1 : Math.min(1, dt * 28);
  // Lock-delay pulse: piece glows as it is about to set.
  const lockGlow = game.onGround() ? game.lockT / LOCK_DELAY : 0;
  cells.forEach(([r, c], i) => {
    const m = pieceMeshes[i];
    if (m.userData.color !== color) { m.material = MATS[color]; m.userData.color = color; }
    const [x, y] = screenXY(r, c);
    m.userData.base.x += (x - m.userData.base.x) * k;
    m.userData.base.y += (y - m.userData.base.y) * k;
    m.position.set(m.userData.base.x, m.userData.base.y, 0.15 + lockGlow * 0.1);
    stepJiggle(m, dt);
  });
  gcells.forEach(([r, c], i) => {
    const m = ghostMeshes[i];
    m.material = GHOST_MATS[color];
    const [x, y] = screenXY(r, c);
    m.position.set(x, y, -0.05);
    m.visible = r >= 0 && ghost.r !== p.r;
  });
  pieceSnap = false;
}

// ---------------------------------------------------------------- receiving-side frame (screen space)
const frame = (() => {
  const shape = new THREE.Shape();
  const w = W + 0.5, h = D + 0.5, r = 0.6;
  const x0 = -w / 2, y0 = -h / 2;
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x0 + w - r, y0); shape.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  shape.lineTo(x0 + w, y0 + h - r); shape.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  shape.lineTo(x0 + r, y0 + h); shape.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  shape.lineTo(x0, y0 + r); shape.quadraticCurveTo(x0, y0, x0 + r, y0);
  const pts = shape.getPoints(12);
  const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p.x, p.y, 0)));
  const line = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: '#ff4f8b', transparent: true, opacity: 0.8 }));
  const [x, y] = screenXY((D - 1) / 2, D + (W - 1) / 2);
  line.position.set(x, y, 0.5);
  scene.add(line);
  return line;
})();
const chevrons = [];
{
  const g = new THREE.ConeGeometry(0.45, 0.7, 3);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ff4f8b', transparent: true, opacity: 0.6 }));
    m.rotation.z = Math.PI;
    m.position.set(-1.2 + i * 1.2, HALF + 1.4, 0);
    scene.add(m);
    chevrons.push(m);
  }
}

// ---------------------------------------------------------------- particles (sugar sprinkles)
const MAX_P = 700;
const pGeo = new THREE.CapsuleGeometry(0.06, 0.18, 2, 6);
const pMat = new THREE.MeshStandardMaterial({ roughness: 0.4 });
const sprinkles = new THREE.InstancedMesh(pGeo, pMat, MAX_P);
sprinkles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
sprinkles.frustumCulled = false;
scene.add(sprinkles);
const parts = [];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _col = new THREE.Color();
for (let i = 0; i < MAX_P; i++) { _m.makeScale(0, 0, 0); sprinkles.setMatrixAt(i, _m); sprinkles.setColorAt(i, _col.set('#fff')); }
let pNext = 0;
function burst(pos, hex, n = 8) {
  for (let i = 0; i < n; i++) {
    const idx = pNext++ % MAX_P;
    const a = Math.random() * Math.PI * 2;
    const sp = 4 + Math.random() * 9;
    parts[idx] = {
      p: pos.clone(), v: new THREE.Vector3(Math.cos(a) * sp, Math.sin(a) * sp + 3, 3 + Math.random() * 6),
      r: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), life: 0.9 + Math.random() * 0.5, t: 0,
    };
    const pick = Math.random() < 0.4 ? '#ffffff' : (Math.random() < 0.5 ? hex : SIDE_COLORS[(Math.random() * 4) | 0]);
    sprinkles.setColorAt(idx, _col.set(pick));
  }
  sprinkles.instanceColor.needsUpdate = true;
}
function updateParticles(dt) {
  let any = false;
  for (let i = 0; i < MAX_P; i++) {
    const q = parts[i];
    if (!q) continue;
    q.t += dt;
    if (q.t >= q.life) { parts[i] = null; _m.makeScale(0, 0, 0); sprinkles.setMatrixAt(i, _m); any = true; continue; }
    q.v.y -= 22 * dt;
    q.v.multiplyScalar(Math.exp(-dt * 1.2));
    q.p.addScaledVector(q.v, dt);
    const sc = 1 - Math.pow(q.t / q.life, 3);
    _e.set(q.r.x * q.t, q.r.y * q.t, q.r.z * q.t);
    _q.setFromEuler(_e);
    _m.compose(q.p, _q, _s.set(sc, sc, sc));
    sprinkles.setMatrixAt(i, _m);
    any = true;
  }
  if (any) sprinkles.instanceMatrix.needsUpdate = true;
}

// Popping blocks from cleared lines.
const pops = [];
function popCell(r, c, v, delay) {
  const m = makeBlock(v);
  m.castShadow = false;
  const [x, y] = cellLocal(r, c);
  m.position.set(x, y, 0);
  board.add(m);
  pops.push({ m, t: -delay, spin: (Math.random() - 0.5) * 8 });
}
function updatePops(dt) {
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i];
    p.t += dt;
    if (p.t < 0) { p.m.scale.setScalar(1 + Math.sin(-p.t * 40) * 0.08); continue; }
    if (!p.burst) {
      p.burst = true;
      board.updateMatrixWorld();
      burst(p.m.getWorldPosition(new THREE.Vector3()), PIECE_COLORS[TYPES[p.m.userData.color - 1]], 7);
    }
    const k = p.t / 0.28;
    if (k >= 1) {
      board.remove(p.m);
      if (p.m.material.isCloned) p.m.material.dispose();
      pops.splice(i, 1);
      continue;
    }
    p.m.scale.setScalar(1 + k * 0.6);
    p.m.position.z = k * 2;
    p.m.rotation.z += p.spin * dt;
    p.m.material = p.m.material.isCloned ? p.m.material : Object.assign(p.m.material.clone(), { isCloned: true, transparent: true });
    p.m.material.opacity = 1 - k;
  }
}

// ---------------------------------------------------------------- HUD
const $ = (id) => document.getElementById(id);
const hud = { score: $('score'), level: $('level'), lines: $('lines'), best: $('best') };
const nextCv = $('next'), nextG = nextCv.getContext('2d');
const mapCv = $('map'), mapG = mapCv.getContext('2d');
const overlay = $('overlay');
let best = 0;
try { best = +(localStorage.getItem('jq-best') || 0); } catch (e) { /* storage unavailable */ }
hud.best.textContent = best;

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function drawBean(g, x, y, s, hex) {
  const grd = g.createLinearGradient(x, y, x, y + s);
  const c = new THREE.Color(hex);
  grd.addColorStop(0, '#' + c.clone().lerp(new THREE.Color('#fff'), 0.45).getHexString());
  grd.addColorStop(1, hex);
  g.fillStyle = grd;
  roundRect(g, x + 1, y + 1, s - 2, s - 2, s * 0.38);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.beginPath(); g.ellipse(x + s * 0.34, y + s * 0.28, s * 0.16, s * 0.09, -0.5, 0, Math.PI * 2); g.fill();
}
let lastNextKey = '';
function drawNext() {
  const q = game.upcoming;
  const key = q.join('');
  if (key === lastNextKey) return;
  lastNextKey = key;
  nextG.clearRect(0, 0, nextCv.width, nextCv.height);
  q.forEach((t, i) => {
    const cells = shapeCells(t, 0);
    const s = i === 0 ? 30 : 22;
    const minR = Math.min(...cells.map((c) => c[0])), maxR = Math.max(...cells.map((c) => c[0]));
    const minC = Math.min(...cells.map((c) => c[1])), maxC = Math.max(...cells.map((c) => c[1]));
    const w = (maxC - minC + 1) * s, h = (maxR - minR + 1) * s;
    const cy = i === 0 ? 50 : 140 + (i - 1) * 85;
    const ox = (nextCv.width - w) / 2, oy = cy - h / 2;
    g_alpha(nextG, i === 0 ? 1 : 0.7, () => cells.forEach(([r, c]) => drawBean(nextG, ox + (c - minC) * s, oy + (r - minR) * s, s, PIECE_COLORS[t])));
  });
}
function g_alpha(g, a, fn) { g.save(); g.globalAlpha = a; fn(); g.restore(); }

function drawMap() {
  const g = mapG, S = mapCv.width;
  g.clearRect(0, 0, S, S);
  const cw = S * 0.28, armLen = (S - cw) / 2 - 4;
  const c0 = (S - cw) / 2;
  const h = game.armHeights(); // screen sides: 0 top, 1 left, 2 bottom, 3 right
  const rects = [
    [c0, c0 - armLen - 2, cw, armLen, 'up'],
    [c0 - armLen - 2, c0, armLen, cw, 'left'],
    [c0, c0 + cw + 2, cw, armLen, 'down'],
    [c0 + cw + 2, c0, armLen, cw, 'right'],
  ];
  rects.forEach(([x, y, w, hh, d], k) => {
    const id = (k + orient) % 4;
    const col = SIDE_COLORS[id];
    g.fillStyle = 'rgba(120,80,150,0.10)';
    roundRect(g, x, y, w, hh, 6); g.fill();
    const f = h[k];
    const stale = game.staleness()[k];
    const fade = new THREE.Color(col).lerp(STALE_GRAY, stale * stale * (3 - 2 * stale));
    g.fillStyle = f > 0.75 ? '#ff3b5c' : '#' + fade.getHexString();
    // countdown to going stale along the outer edge of each side
    const left = 1 - stale;
    g.save();
    g.strokeStyle = left < 0.33 ? '#ff3b5c' : 'rgba(120,80,150,0.55)';
    g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath();
    if (d === 'up') { g.moveTo(x + 5, y + 4); g.lineTo(x + 5 + (w - 10) * left, y + 4); }
    if (d === 'down') { g.moveTo(x + 5, y + hh - 4); g.lineTo(x + 5 + (w - 10) * left, y + hh - 4); }
    if (d === 'left') { g.moveTo(x + 4, y + 5); g.lineTo(x + 4, y + 5 + (hh - 10) * left); }
    if (d === 'right') { g.moveTo(x + w - 4, y + 5); g.lineTo(x + w - 4, y + 5 + (hh - 10) * left); }
    if (left > 0.01) g.stroke();
    g.restore();
    if (f > 0) {
      if (d === 'up') { roundRect(g, x, y + hh * (1 - f), w, hh * f, 5); }
      if (d === 'down') { roundRect(g, x, y, w, hh * f, 5); }
      if (d === 'left') { roundRect(g, x + w * (1 - f), y, w * f, hh, 5); }
      if (d === 'right') { roundRect(g, x, y, w * f, hh, 5); }
      g.fill();
    }
    if (k === 0) { g.strokeStyle = '#ff4f8b'; g.lineWidth = 3; roundRect(g, x, y, w, hh, 6); g.stroke(); }
  });
  g.fillStyle = '#fff3fa';
  roundRect(g, c0, c0, cw, cw, 10); g.fill();
  g.strokeStyle = '#e6c6dd'; g.lineWidth = 2; g.stroke();
  // edge colours of the core, matching the 3D stripes
  for (let k = 0; k < 4; k++) {
    g.fillStyle = SIDE_COLORS[(k + orient) % 4];
    const t = 5;
    if (k === 0) g.fillRect(c0 + 6, c0 + 3, cw - 12, t);
    if (k === 2) g.fillRect(c0 + 6, c0 + cw - 3 - t, cw - 12, t);
    if (k === 1) g.fillRect(c0 + 3, c0 + 6, t, cw - 12);
    if (k === 3) g.fillRect(c0 + cw - 3 - t, c0 + 6, t, cw - 12);
  }
}

let shownScore = 0;
function updateHud(dt) {
  shownScore += (game.score - shownScore) * Math.min(1, dt * 12);
  if (Math.abs(game.score - shownScore) < 1) shownScore = game.score;
  hud.score.textContent = Math.round(shownScore).toLocaleString();
  hud.level.textContent = game.level;
  hud.lines.textContent = game.lines;
}

const banner = $('banner');
let bannerT = 0;
function showBanner(text) {
  banner.textContent = text;
  banner.classList.add('show');
  bannerT = 1.1;
}

// ---------------------------------------------------------------- game + events
const game = new Game();
let state = 'menu'; // menu | play | pause | over

function startGame() {
  sfx.unlock();
  game.reset();
  for (const m of blocks.values()) board.remove(m);
  blocks.clear();
  orient = 0; boardAngle = 0; boardVel = 0;
  board.rotation.z = 0;
  pieceSnap = true;
  lastNextKey = '';
  shownScore = 0;
  game.drainEvents();
  syncBlocks();
  state = 'play';
  overlay.classList.remove('show');
  $('lb-form').hidden = true;
  $('lb-msg').hidden = true;
  music.stop();
  music.setLevel(1);
  music.start(true);
}

function wobbleAll(amount) { for (const m of blocks.values()) kick(m, amount * (0.6 + Math.random() * 0.8)); }

function handleEvents() {
  const evs = game.drainEvents();
  if (!evs.length) return;
  let needSync = false;
  const lockedCells = [];
  for (const e of evs) {
    switch (e.type) {
      case 'move': sfx.move(); break;
      case 'rotate': sfx.rotate(); pieceMeshes.forEach((m) => kick(m, 2.2)); break;
      case 'board': {
        sfx.spin();
        orient = (orient + e.dir + 4) % 4;
        remapBlocks(e.dir);
        wobbleAll(1.6);
        kick(core, 1.2);
        break;
      }
      case 'boardblocked':
        sfx.blocked();
        boardVel += -e.dir * 1.6; // a little refusal shake
        break;
      case 'harddrop':
        sfx.drop();
        camShake.vy -= 6 + e.dist * 0.4;
        break;
      case 'lock':
        sfx.lock();
        lockedCells.push(...e.cells);
        needSync = true;
        break;
      case 'clear': {
        sfx.clear(e.total);
        e.cleared.forEach((cell, i) => {
          const idx = cell.r * N + cell.c;
          const m = blocks.get(idx);
          if (m) { board.remove(m); blocks.delete(idx); }
          popCell(cell.r, cell.c, cell.v, 0.02 * (i % W));
        });
        needSync = true;
        syncBlocks();
        // cleared rows: everything that was outside them slides in toward the core
        for (const { arm, rows } of e.armRows) {
          const maxRow = Math.max(...rows);
          const [ar, ac] = armToGrid(arm, 0, D), [br, bc] = armToGrid(arm, 1, D);
          const [ox, oy] = toLocal(ac - bc, -(ar - br)); // outward unit vector, board-local
          for (let r = 0; r <= maxRow; r++) {
            for (let c = D; c < D + W; c++) {
              const [gr, gc] = armToGrid(arm, r, c);
              const m = blocks.get(gr * N + gc);
              if (m) { m.userData.off.set(ox * rows.length, oy * rows.length); kick(m, 2); }
            }
          }
        }
        camShake.vy -= 4 * e.total;
        const words = ['', 'Sweet!', 'Double Yum!', 'Triple Treat!', 'QUADTRIS!'];
        showBanner(words[Math.min(e.total, 4)] + (e.arms > 1 ? ` ×${e.arms}` : ''));
        break;
      }
      case 'stale': {
        sfx.stale();
        needSync = true;
        syncBlocks();
        for (const [r, c] of e.cells) { const m = blocks.get(r * N + c); if (m) kick(m, 5); }
        camShake.vx += 3;
        showBanner('Gone stale!');
        break;
      }
      case 'levelup':
        sfx.level();
        music.setLevel(e.level);
        setTimeout(() => showBanner(`Level ${e.level}`), 500);
        break;
      case 'spawn':
        pieceSnap = true;
        break;
      case 'gameover':
        sfx.over();
        music.stop();
        state = 'over';
        if (game.score > best) {
          best = game.score;
          try { localStorage.setItem('jq-best', String(best)); } catch (err) { /* ignore */ }
          hud.best.textContent = best;
        }
        setTimeout(() => {
          $('ov-title').textContent = 'Sugar Crash!';
          $('ov-sub').textContent = `Score ${game.score.toLocaleString()} · ${game.lines} lines · best ${best.toLocaleString()}`;
          $('play').textContent = 'Play again';
          document.querySelector('.keys').classList.add('hide');
          showSubmit(game.score, game.lines, game.level);
          overlay.classList.add('show');
          if (!$('lb-form').hidden) setTimeout(() => $('lb-name').focus(), 50);
        }, 700);
        break;
    }
  }
  if (needSync) syncBlocks();
  for (const [r, c] of lockedCells) {
    const m = blocks.get(r * N + c);
    if (m) kick(m, 4.5);
  }
  if (lockedCells.length) {
    // the stack under the piece squishes too
    for (const [r, c] of lockedCells) {
      for (let d = 1; d <= 3; d++) { const m = blocks.get((r + d) * N + c); if (m) kick(m, 3 / d); }
    }
    kick(core, 0.5);
  }
}

// ---------------------------------------------------------------- input
const held = new Map(); // action -> repeat timer
const KEYMAP = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'rot', KeyX: 'rot', KeyZ: 'rotL',
  Space: 'drop', KeyA: 'spinL', KeyQ: 'spinL', KeyD: 'spinR', KeyE: 'spinR', KeyP: 'pause', Escape: 'pause',
  KeyM: 'mute', KeyN: 'music', Enter: 'start',
};
const DAS = 0.15, ARR = 0.045, SOFT = 0.035;

function press(action) {
  if (action === 'mute') { toggleMute(); return; }
  if (action === 'music') { toggleMusic(); return; }
  if (action === 'start') { if (state !== 'play') { state === 'pause' ? togglePause() : startGame(); } return; }
  if (action === 'pause') { togglePause(); return; }
  if (state !== 'play') return;
  if (held.has(action)) return;
  switch (action) {
    case 'left': game.move(-1); held.set(action, DAS); break;
    case 'right': game.move(1); held.set(action, DAS); break;
    case 'down': game.softDrop(); held.set(action, SOFT); break;
    case 'rot': game.rotate(1); held.set(action, Infinity); break;
    case 'rotL': game.rotate(-1); held.set(action, Infinity); break;
    case 'drop': game.hardDrop(); held.set(action, Infinity); break;
    case 'spinL': game.rotateBoard(-1); held.set(action, Infinity); break;
    case 'spinR': game.rotateBoard(1); held.set(action, Infinity); break;
  }
}
function release(action) { held.delete(action); }
function updateHeld(dt) {
  for (const [a, t] of held) {
    if (t === Infinity) continue;
    let nt = t - dt;
    while (nt <= 0) {
      if (a === 'left') game.move(-1);
      else if (a === 'right') game.move(1);
      else if (a === 'down') game.softDrop();
      nt += a === 'down' ? SOFT : ARR;
    }
    held.set(a, nt);
  }
}

addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return; // typing a name
  const a = KEYMAP[e.code];
  if (!a) return;
  e.preventDefault();
  if (e.repeat) return;
  press(a);
});
addEventListener('keyup', (e) => { const a = KEYMAP[e.code]; if (a) release(a); });
addEventListener('blur', () => { held.clear(); if (state === 'play') togglePause(); });

document.querySelectorAll('#touch button').forEach((b) => {
  const a = b.dataset.k;
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); sfx.unlock(); b.classList.add('pressed'); press(a); });
  const up = () => { b.classList.remove('pressed'); release(a); };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('pointerleave', up);
});

// Swipe on the playfield: horizontal swipe = spin the core, tap = rotate piece, swipe down = hard drop.
let touchStart = null;
renderer.domElement.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') touchStart = { x: e.clientX, y: e.clientY, t: performance.now() }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!touchStart || state !== 'play') { touchStart = null; return; }
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 14 && performance.now() - touchStart.t < 300) game.rotate(1);
  else if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50) game.rotateBoard(dx > 0 ? 1 : -1);
  else if (dy > 70) game.hardDrop();
  touchStart = null;
});

$('play').addEventListener('click', () => { if (state === 'pause') togglePause(); else startGame(); });
$('pause').addEventListener('click', () => togglePause());
$('mute').addEventListener('click', () => toggleMute());
$('music').addEventListener('click', () => toggleMusic());
function toggleMusic() {
  const on = music.toggle();
  $('music').classList.toggle('off', !on);
  if (on && state === 'play') music.start(); else if (!on) music.stop();
}
if (!music.enabled) $('music').classList.add('off');
function toggleMute() { const m = sfx.toggle(); $('mute').innerHTML = m ? '&#x1F507;' : '&#x1F50A;'; }
if (sfx.muted) $('mute').innerHTML = '&#x1F507;';

function togglePause() {
  if (state === 'play') {
    state = 'pause';
    held.clear();
    music.stop();
    document.querySelector('.keys').classList.remove('hide');
    $('lb-form').hidden = true;
    $('lb-msg').hidden = true;
    $('ov-title').textContent = 'Paused';
    $('ov-sub').textContent = 'Take a jelly break.';
    $('play').textContent = 'Resume';
    overlay.classList.add('show');
  } else if (state === 'pause') {
    state = 'play';
    overlay.classList.remove('show');
    music.start();
  }
}

// ---------------------------------------------------------------- leaderboard
let lastRun = null;
let savedName = '';
try { savedName = localStorage.getItem('jq-name') || ''; } catch (e) { /* storage unavailable */ }

function boardRow(s, rankLabel = null) {
  const li = document.createElement('li');
  const n = document.createElement('span'); n.className = 'n'; n.textContent = s.name;
  const v = document.createElement('span'); v.className = 's'; v.textContent = Number(s.score).toLocaleString();
  li.append(n, v);
  if (rankLabel) { li.classList.add('outside'); li.dataset.rank = rankLabel; }
  return li;
}

// scores come flagged with `me` by the server; `you` is this player's own entry if outside the list
function renderBoard(scores, me = null, you = null) {
  const list = $('lb-list');
  list.textContent = '';
  if (!scores.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No scores yet. Be the first!';
    list.appendChild(li);
    return;
  }
  let shown = false;
  scores.forEach((s) => {
    const li = boardRow(s);
    if (s.me || (me && s.name === me.name && s.score === me.score)) { li.classList.add('me'); shown = true; }
    list.appendChild(li);
  });
  if (you && !shown && you.rank > scores.length) {
    const li = boardRow(you, '#' + you.rank);
    li.classList.add('me');
    list.appendChild(li);
  }
  const hit = list.querySelector('.me');
  if (hit) hit.scrollIntoView({ block: 'nearest' });
}

async function loadBoard() {
  if (!leaderboard.enabled) return;
  $('lb').hidden = false;
  if (!$('lb-list').children.length) $('lb-list').innerHTML = '<li class="empty">Loading…</li>';
  try {
    const { scores, you } = await leaderboard.top(10);
    if (you && !savedName) savedName = you.name;
    renderBoard(scores, null, you);
  } catch (err) {
    $('lb-list').innerHTML = '<li class="empty">Leaderboard unavailable right now</li>';
  }
}

function showSubmit(score, lines, level) {
  lastRun = { score, lines, level };
  loadBoard();
  if (!leaderboard.enabled || score <= 0) return;
  $('lb-name').value = savedName;
  $('lb-save').disabled = false;
  $('lb-msg').hidden = true;
  $('lb-form').hidden = false;
}

$('lb-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!lastRun) return;
  const name = $('lb-name').value.trim();
  if (!name) { $('lb-name').focus(); return; }
  $('lb-save').disabled = true;
  $('lb-save').textContent = 'Saving…';
  try {
    const res = await leaderboard.submit({ name, ...lastRun });
    savedName = name;
    try { localStorage.setItem('jq-name', name); } catch (err) { /* ignore */ }
    $('lb-form').hidden = true;
    const improved = res.improved !== false;
    const best = res.best ?? lastRun.score;
    $('lb-msg').textContent = improved
      ? (res.rank <= 10 ? `New best! You're #${res.rank} on the board!` : `New best! You're #${res.rank}.`)
      : `Your best is still ${Number(best).toLocaleString()} (#${res.rank}).`;
    $('lb-msg').hidden = false;
    // older script versions don't flag `me`; fall back to matching this run's score
    const mine = res.scores.some((x) => x.me) ? null : (res.scores.find((x) => x.score === lastRun.score) || null);
    renderBoard(res.scores, mine, { name, score: best, rank: res.rank });
    lastRun = null;
  } catch (err) {
    $('lb-msg').textContent = err.message || 'Could not save score';
    $('lb-msg').hidden = false;
    $('lb-save').disabled = false;
  }
  $('lb-save').textContent = 'Save score';
});

loadBoard();

// ---------------------------------------------------------------- loop
let last = performance.now();
let time = 0;
let blinkT = 3;
function frameLoop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;

  if (state === 'play') {
    updateHeld(dt);
    game.tick(dt);
  }
  handleEvents();

  // board spin spring (slight overshoot = jelly)
  const target = -orient * Math.PI / 2;
  let diff = target - boardAngle;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  boardVel += (diff * 260 - boardVel * 20) * dt;
  boardAngle += boardVel * dt;
  board.rotation.z = boardAngle;

  // idle breathing on the core + face blink
  stepJiggle(core, dt);
  coreGroup.scale.set(1 + Math.sin(time * 2) * 0.008, 1 - Math.sin(time * 2) * 0.008, 1);
  blinkT -= dt;
  if (blinkT < 0) { face.material.map = faceBlink; if (blinkT < -0.12) { face.material.map = faceOpen; blinkT = 2 + Math.random() * 4; } }

  const st = game.staleness();
  for (let id = 0; id < 4; id++) fadeSide(id, st[(id - orient + 4) % 4]);
  for (const m of blocks.values()) stepJiggle(m, dt);
  updatePiece(dt);
  updatePops(dt);
  updateParticles(dt);

  // receiving side frame: pulse, red when the top arm is nearly full
  const topFill = game.armHeights()[0];
  const danger = topFill > 0.7;
  frame.material.color.set(danger ? '#ff2d55' : '#ff4f8b');
  frame.material.opacity = 0.45 + Math.sin(time * (danger ? 10 : 3)) * 0.25;
  chevrons.forEach((c, i) => {
    c.position.y = HALF + 1.5 + Math.sin(time * 4 - i * 0.7) * 0.25;
    c.material.color.set(danger ? '#ff2d55' : '#ff4f8b');
  });

  // camera shake spring
  camShake.vx += (-camShake.x * 300 - camShake.vx * 18) * dt;
  camShake.vy += (-camShake.y * 300 - camShake.vy * 18) * dt;
  camShake.x += camShake.vx * dt;
  camShake.y += camShake.vy * dt;
  camera.position.set(camBase.x + camShake.x * 0.1, camBase.y + camShake.y * 0.1, camBase.z);

  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) banner.classList.remove('show'); }

  updateHud(dt);
  drawNext();
  drawMap();

  renderer.render(scene, camera);
  requestAnimationFrame(frameLoop);
}
syncBlocks();
requestAnimationFrame(frameLoop);

// handy for debugging from the console
window.jq = { game, startGame };
