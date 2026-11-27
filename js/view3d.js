// 3D view of the room (three.js). Follows the planner live, like the analysis window.
// World axes: plan x -> X, height z -> Y (up), plan y -> -Z. Units: metres (project is in cm).
// A classic script (not a module), so the page also works when opened from file://, where browsers refuse
// to load local files as modules. three.js itself is fetched from the CDN with dynamic import(), which is
// allowed there; the import map in view3d.html resolves 'three'.
(async function () {
'use strict';
let THREE, OrbitControls, CSS2DRenderer, CSS2DObject, RoomEnvironment, RectAreaLightUniformsLib, RoundedBoxGeometry;
try {
  THREE = await import('three');
  ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
  ({ CSS2DRenderer, CSS2DObject } = await import('three/addons/renderers/CSS2DRenderer.js'));
  ({ RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js'));
  ({ RectAreaLightUniformsLib } = await import('three/addons/lights/RectAreaLightUniformsLib.js'));
  RectAreaLightUniformsLib.init();
  ({ RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js'));
} catch (e) {
  const m = document.getElementById('msg3d');
  m.hidden = false;
  m.textContent = 'Could not load three.js from cdn.jsdelivr.net (' + (e && e.message ? e.message : e) + '). The 3D view needs an internet connection the first time; the browser caches it afterwards.';
  return;
}

const RA = window.RA, G = RA.geom, M = RA.model, A = RA.analysis;
const $ = (s) => document.querySelector(s);
const LS_KEY = 'roomplanner.project.v1';
const V3_KEY = 'roomplanner.view3d.v1';
const K = 0.01;
const W3 = (x, y, z) => new THREE.Vector3(x * K, z * K, -y * K);
const wdir = (v) => new THREE.Vector3(v.x, 0, -v.y).normalize(); // plan direction -> world
const SPK = ['#d0661c', '#2f6db5', '#8e44ad', '#16a085', '#c0392b', '#6d6d6d'];
const COL = {
  wall: '#efece6', floor: '#e3dccf', ceiling: '#f4f3f0', edge: '#3b3b3b',
  speaker: '#3f3e3a', listener: '#6a61c9', desk: '#b99b74', panel: '#5aa48b', trap: '#c97556',
  cloud: '#9c95d6', rug: '#b9abd5', box: '#c4c4c4',
};
const OPTS = [
  ['names', 'Names', false], ['cutaway', 'Hide walls in front', true], ['ceiling', 'Ceiling', false], ['grid', 'Grid', false],
  ['axes', 'Speaker axes', false], ['triangle', 'Listening triangle', false], ['refl', 'First reflections', false],
];

// ------------------------------------------------------------------ settings
const ST = {
  project: null, json: '', view: 'top', opt: {}, walls: [], ceiling: null, heads: [], first: true,
  // Listener view (first person): eye position, look direction (plan yaw and pitch, degrees), horizontal field of view
  fp: false, eye: null, look: { yaw: 0, pitch: 0 }, hfov: 90, screen: { w: 10, dist: 9 },
  dolly: 0, // cm along the listener's facing axis from the seat (negative: towards the rear wall)
};
// Lighting (Lighting panel). Sun direction: azimuth in plan degrees (0 = +x, counter-clockwise) and elevation.
// sunWindow: aim the sun in through the first window (sunSide: angle off the window's axis); otherwise sunAz.
// lampOn / lampX / lampY (cm; null = room centre) / lumens / kelvin: a ceiling lamp (3D view only).
const LIGHT_DEFAULTS = { tone: 'ACESFilmic', exposure: 0.65, env: 0.4, hemi: 0.65, sun: 3, bounce: 1.2, shadows: true, sunWindow: true, sunSide: 34, sunAz: 236, sunEl: 29, lampOn: true, lampShow: false, lampX: 191, lampY: 181, lumens: 1200, kelvin: 3000, lampSpread: 70, daylight: 1.5, sunSoft: 16 };
ST.light = Object.assign({}, LIGHT_DEFAULTS);
// One-click looks. "Original" started as the 3D view as it first was (no tone mapping, bright ambient light).
const LIGHT_PRESETS = [
  ['Studio', LIGHT_DEFAULTS],
  ['Original', { tone: 'No', exposure: 0.8, env: 0.4, hemi: 1.6, sun: 1.3, bounce: 4.45, shadows: true, sunWindow: true, sunSide: 42, sunAz: 236, sunEl: 35, lampOn: true, lampShow: false, lampX: null, lampY: 192, lumens: 800, kelvin: 3150, lampSpread: 85, daylight: 0, sunSoft: 9 }],
];
// Surface finishes (Surfaces panel), see js/surfaces3d.js.
const SF = RA.surfaces3d;
ST.finish = JSON.parse(JSON.stringify(SF.DEFAULTS));
const FINISH_PRESETS = () => ({ room: JSON.parse(JSON.stringify(SF.DEFAULTS)), plain: JSON.parse(JSON.stringify(LOOK_PLAIN)) });
// Each preset remembers its own settings: switching presets saves the active one and restores the other
// as it was last left. Kept in web storage with the rest.
const LIGHT_PRESET_DEFAULTS = () => Object.fromEntries(LIGHT_PRESETS.map(([n, v]) => [n, JSON.parse(JSON.stringify(v))]));
ST.lightPreset = 'Studio';
ST.lightSaved = LIGHT_PRESET_DEFAULTS();
ST.finishPreset = 'room';
const LOOK_PLAIN = { walls: { finish: 'paint', color: '#feffff' }, floor: { finish: 'plain', color: '#b6b6b6' }, ceiling: { finish: 'paint', color: '#f4f3f0' }, desk: { finish: 'laminate', color: '#b99b74' } };
ST.finishSaved = FINISH_PRESETS();
// Eyes relative to the listener's ear position (centre between the ears): forward and up, cm.
const EYE_FORWARD = 9, EYE_UP = 2.5;
for (const [k, , d] of OPTS) ST.opt[k] = d;
try {
  const s = JSON.parse(localStorage.getItem(V3_KEY));
  if (s) { Object.assign(ST.opt, s.opt || {}); ST.view = s.view || ST.view; if (s.hfov) ST.hfov = s.hfov; if (s.screen) ST.screen = s.screen; if (s.light) Object.assign(ST.light, s.light); if (s.finish) for (const k in ST.finish) Object.assign(ST.finish[k], s.finish[k] || {});
    if (s.lightPreset && ST.lightSaved[s.lightPreset]) ST.lightPreset = s.lightPreset;
    if (s.lightSaved) for (const n in ST.lightSaved) Object.assign(ST.lightSaved[n], s.lightSaved[n] || {});
    if (s.finishPreset && ST.finishSaved[s.finishPreset]) ST.finishPreset = s.finishPreset;
    if (s.finishSaved) for (const n in ST.finishSaved) for (const k in ST.finishSaved[n]) Object.assign(ST.finishSaved[n][k], (s.finishSaved[n] || {})[k] || {});
    // the active preset's memory is the current state
    ST.lightSaved[ST.lightPreset] = JSON.parse(JSON.stringify(ST.light));
    ST.finishSaved[ST.finishPreset] = JSON.parse(JSON.stringify(ST.finish));
  }
} catch (e) { /* none */ }
const saveOpts = () => {
  // The active presets always hold the current settings.
  ST.lightSaved[ST.lightPreset] = JSON.parse(JSON.stringify(ST.light));
  ST.finishSaved[ST.finishPreset] = JSON.parse(JSON.stringify(ST.finish));
  try {
    localStorage.setItem(V3_KEY, JSON.stringify({
      opt: ST.opt, view: ST.view, hfov: ST.hfov, screen: ST.screen, light: ST.light, finish: ST.finish,
      lightPreset: ST.lightPreset, lightSaved: ST.lightSaved, finishPreset: ST.finishPreset, finishSaved: ST.finishSaved,
    }));
  } catch (e) { /* storage unavailable */ }
};

// ------------------------------------------------------------------ renderer
const host = $('#gl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (e) {
  showMsg('This browser could not start WebGL, which the 3D view needs.');
  throw e;
}
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.shadowMap.enabled = true;
// PCF shadows: robust at corners and edges; shadow.radius blurs them (Sun softness).
// (VSM blurs more smoothly but leaks light and darkens edges where shadow casters meet.)
renderer.shadowMap.type = THREE.PCFShadowMap;
// Tone mapping, exposure and lights come from ST.light (Lighting panel); see applyLighting().
host.appendChild(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.style.position = 'absolute';
labels.domElement.style.inset = '0';
labels.domElement.style.pointerEvents = 'none';
host.appendChild(labels.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#ffffff');
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.screenSpacePanning = true;
// Render on demand: a frame is drawn only after something changed (invalidate()), not continuously.
// The orbit controls ask for the next frame themselves while they move or glide to a stop.
let dirty = false;
function invalidate() {
  if (dirty) return;
  dirty = true;
  requestAnimationFrame(tick);
}
function tick() {
  dirty = false;
  render();
}
controls.addEventListener('change', invalidate);
// Any interaction with the page (panels, toolbar, keys, wheel, drags) may change the view: redraw after it.
for (const ev of ['input', 'change', 'click', 'keydown', 'wheel', 'pointerdown', 'pointerup']) window.addEventListener(ev, invalidate, { capture: true, passive: true });
window.addEventListener('pointermove', (e) => { if (e.buttons) invalidate(); }, { capture: true, passive: true });
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
  pmrem.dispose();
}
const hemi = new THREE.HemisphereLight(0xffffff, 0xd9d3c7, 0.7);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);

sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.02;
// Walls, ceiling and window reveals cast shadows through invisible copies (always present, even where the
// visible wall is cut away for the view), so sunlight only gets in through window openings.
const shellMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
function shadowShell(geometry) {
  const m = new THREE.Mesh(geometry, shellMat);
  m.castShadow = true;
  m.receiveShadow = false;
  m.renderOrder = -1;
  root.add(m);
  return m;
}
scene.add(sun, sun.target);
const root = new THREE.Group();
scene.add(root);

function showMsg(t) { const m = $('#msg3d'); m.textContent = t; m.hidden = !t; }

// ------------------------------------------------------------------ helpers
const mat = (color, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.85, metalness: 0 }, extra || {}));
// Textured material for a surface kind ('walls', 'floor', 'ceiling', 'desk'). uvPerCm: UV units per cm
// of the geometry (walls are built in cm, floor / ceiling / desk in m). rotation: texture rotation (rad).
// Approximate colour of a light source at a colour temperature (K).
function kelvinColor(k) {
  const t = Math.max(1000, Math.min(40000, k)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return new THREE.Color(`rgb(${c(r)},${c(g)},${c(b)})`);
}
// Lamp brightness: candela = lumen / 4π, scaled to this scene's (uncalibrated) light levels.
const LAMP_SCALE = 0.015;
// Generated textures by finish and colour. Only those the current build uses are kept (pruneTextures):
// every colour or bagging slider step makes new ones, ~15 MB each for bagged brick.
const texCache = new Map(), texUsed = new Set();
function pruneTextures() {
  for (const [key, t] of texCache) {
    if (texUsed.has(key)) continue;
    t.map.dispose();
    if (t.bump) t.bump.dispose();
    texCache.delete(key);
  }
}
function surfaceMat(kind, uvPerCm, extra, rotation) {
  const s = ST.finish[kind], key = kind + '|' + s.finish + '|' + s.color + '|' + (s.finish === 'bagged' ? JSON.stringify(s.bag || {}) : '');
  texUsed.add(key);
  let t = texCache.get(key);
  if (!t) {
    const g = SF.generate(kind, s);
    const mk = (c, srgb) => {
      const tx = new THREE.CanvasTexture(c);
      tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
      tx.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (srgb) tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    };
    t = { g, map: mk(g.map, true), bump: g.bump ? mk(g.bump, false) : null };
    texCache.set(key, t);
  }
  const prep = (tx) => {
    if (!tx) return null;
    const c = rotation ? tx.clone() : tx;
    if (rotation) c.userData.ownClone = true; // disposed with its material (disposeRoot)
    c.repeat.set(1 / (t.g.size[0] * uvPerCm), 1 / (t.g.size[1] * uvPerCm));
    if (rotation) { c.rotation = rotation; c.needsUpdate = true; }
    return c;
  };
  return new THREE.MeshStandardMaterial(Object.assign({
    color: '#ffffff', map: prep(t.map), bumpMap: prep(t.bump), bumpScale: t.g.bumpScale, roughness: t.g.roughness, metalness: 0,
  }, extra || {}));
}
const lineMat = (color, opts) => (opts && opts.dashed
  ? new THREE.LineDashedMaterial({ color, dashSize: opts.dash || 0.04, gapSize: opts.gap || 0.03, transparent: true, opacity: opts.opacity ?? 1 })
  : new THREE.LineBasicMaterial({ color, transparent: true, opacity: (opts && opts.opacity) ?? 1 }));
function line(pts, color, opts) {
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const l = new THREE.Line(g, lineMat(color, opts));
  if (opts && opts.dashed) l.computeLineDistances();
  return l;
}
// Vertical prism from a plan polygon (cm), bottom z0 to top z1 (cm).
function prism(poly, z0, z1) {
  const sh = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x * K, p.y * K)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.1, z1 - z0) * K, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); // (x, y, depth) -> (x, depth, -y)
  g.translate(0, z0 * K, 0);
  return g;
}
const shadeHex = (hex, f) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.substr(i, 2), 16) * f).toString(16).padStart(2, '0')).join('');
function solid(poly, z0, z1, color, o) {
  const g = prism(poly, z0, z1);
  const m = new THREE.Mesh(g, (o && o.mesh) || mat(color, o && o.material));
  m.castShadow = !(o && o.noShadow);
  m.receiveShadow = true;
  const grp = new THREE.Group();
  grp.add(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), lineMat(o && o.edge || '#2d2d2d', { opacity: o && o.edgeOpacity || 0.55 }));
  grp.add(e);
  return grp;
}
function label(text, pos, cls) {
  const d = document.createElement('div');
  d.className = 'lbl3d' + (cls ? ' ' + cls : '');
  d.textContent = text;
  const o = new CSS2DObject(d);
  o.position.copy(pos);
  o.center.set(0.5, 1);
  o.userData.label = true;
  return o;
}
function disposeRoot() {
  const labelsToRemove = [];
  root.traverse((o) => {
    if (o.userData.label) labelsToRemove.push(o);
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
      for (const tx of [m.map, m.bumpMap]) if (tx && tx.userData.ownClone) tx.dispose();
      m.dispose();
    });
  });
  for (const l of labelsToRemove) l.removeFromParent(); // removes its DOM element too
  root.clear();
  ST.walls = [];
  ST.ceiling = null;
  ST.heads = [];
  ST.lamps = [];
}

// ------------------------------------------------------------------ scene from project
function build() {
  invalidate();
  disposeRoot();
  texUsed.clear();
  const P = ST.project;
  if (!P) return;
  const V = P.room.vertices, H = P.room.height;
  if (V.length < 3) { showMsg('The room has no floor plan yet.'); return; }
  showMsg('');
  const N = G.inwardNormals(V);
  const opt = ST.opt;

  // Floor, ceiling, walls
  const floorShape = new THREE.Shape(V.map((p) => new THREE.Vector2(p.x * K, p.y * K)));
  const fg = new THREE.ShapeGeometry(floorShape);
  fg.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(fg, surfaceMat('floor', 0.01, { side: THREE.DoubleSide }));
  floor.receiveShadow = true;
  root.add(floor);
  const cg = fg.clone();
  cg.translate(0, H * K, 0);
  const ceil = new THREE.Mesh(cg, surfaceMat('ceiling', 0.01, { side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false }));
  ceil.visible = opt.ceiling;
  root.add(ceil);
  ST.ceiling = ceil;
  {
    // Ceiling's shadow copy: 2 cm above the visible ceiling, covering the whole floor plan with a margin so it
    // meets the (outward-shifted) wall copies without a slit.
    const cb = G.bbox(V), m = 10;
    const cs = new THREE.PlaneGeometry((cb.w + 2 * m) * K, (cb.h + 2 * m) * K);
    cs.rotateX(-Math.PI / 2);
    cs.translate(((cb.x0 + cb.x1) / 2) * K, H * K + 0.02, -((cb.y0 + cb.y1) / 2) * K);
    shadowShell(cs);
  }
  const openings = P.objects.filter((o) => o.type === 'opening' && o.visible !== false)
    .map((o) => ({ o, inf: M.openingInfo(P.room, o) })).filter((x) => x.inf);
  const wallMat = surfaceMat('walls', 1, { side: THREE.DoubleSide });
  for (let i = 0; i < V.length; i++) {
    const a = V[i], b = V[(i + 1) % V.length];
    const len = G.dist(a, b), t = G.norm(G.sub(b, a));
    // Wall as a shape in (along-wall, height) with holes for its windows and doors.
    const sh = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(len, 0), new THREE.Vector2(len, H), new THREE.Vector2(0, H)]);
    const mine = openings.filter((x) => x.inf.i === i);
    for (const { inf } of mine) {
      sh.holes.push(new THREE.Path([new THREE.Vector2(inf.u0, inf.z0), new THREE.Vector2(inf.u1, inf.z0), new THREE.Vector2(inf.u1, inf.z1), new THREE.Vector2(inf.u0, inf.z1)]));
    }
    const g = new THREE.ShapeGeometry(sh);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const u = pos.getX(k), z = pos.getY(k);
      const w = W3(a.x + t.x * u, a.y + t.y * u, z);
      pos.setXYZ(k, w.x, w.y, w.z);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, wallMat);
    m.receiveShadow = true;
    root.add(m);
    const meshes = [m];
    // Shadow copy of the wall: 2 cm behind its surface (inside the wall) so it never coincides with the
    // visible wall, and 4 cm longer at each end so the corners are closed.
    {
      const ext = 4, off = 2;
      const s2 = new THREE.Shape([new THREE.Vector2(-ext, -ext), new THREE.Vector2(len + ext, -ext), new THREE.Vector2(len + ext, H + ext), new THREE.Vector2(-ext, H + ext)]);
      s2.holes = sh.holes;
      const g2 = new THREE.ShapeGeometry(s2), p2 = g2.attributes.position, n = N[i];
      for (let k = 0; k < p2.count; k++) {
        const u = p2.getX(k), z = p2.getY(k);
        const w = W3(a.x + t.x * u - n.x * off, a.y + t.y * u - n.y * off, z);
        p2.setXYZ(k, w.x, w.y, w.z);
      }
      shadowShell(g2);
    }
    for (const { o, inf } of mine) meshes.push(...addRecess(o, inf));
    const mid = G.mid(a, b);
    ST.walls.push({ meshes, mid: W3(mid.x, mid.y, H / 2), out: wdir({ x: -N[i].x, y: -N[i].y }) });
    if (opt.names) root.add(label(M.wallName(P.room, i), W3(mid.x, mid.y, 4), 'dim'));
  }
  // Room outline: floor and ceiling edges and the vertical corners
  const edges = [];
  for (let i = 0; i < V.length; i++) {
    const a = V[i], b = V[(i + 1) % V.length];
    edges.push(W3(a.x, a.y, 0), W3(b.x, b.y, 0), W3(a.x, a.y, H), W3(b.x, b.y, H), W3(a.x, a.y, 0), W3(a.x, a.y, H));
  }
  root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges), lineMat(COL.edge, { opacity: 0.8 })));

  const bb = G.bbox(V);
  if (opt.grid) {
    const step = 50, size = Math.ceil((Math.max(bb.w, bb.h) + 200) / step) * step;
    const grid = new THREE.GridHelper(size * K, size / step, 0xbdbdbd, 0xdedede);
    grid.position.set((bb.x0 + bb.x1) / 2 * K, 0.002, -(bb.y0 + bb.y1) / 2 * K);
    root.add(grid);
  }

  // Objects
  const objs = P.objects.filter((o) => M.isSolid(o) && o.visible !== false);
  const speakers = objs.filter((o) => o.type === 'speaker');
  for (const o of objs) {
    if (o.type === 'listener') { addListener(o, opt); continue; }
    if (o.type === 'desk') { addDesk(o, opt); continue; }
    if (o.type === 'opening') { if (opt.names) { const inf = M.openingInfo(P.room, o); if (inf) { const c = G.mid(inf.A0, inf.A1); root.add(label(o.name, W3(c.x, c.y, inf.z1 + 4))); } } continue; }
    if (o.type === 'speaker') { addSpeaker(o, speakers.indexOf(o), opt); continue; }
    const prop = propKind(o);
    if (prop) { (prop === 'monitor' ? addMonitor : addKeyboard)(o); if (opt.names) root.add(label(o.name, W3(o.x, o.y, o.z + o.h + 4))); continue; }
    const fp = M.footprint(o);
    let color = COL[o.type] || COL.box, extra = {}, z0 = o.z, z1 = o.z + o.h;
    if (o.type === 'shape') {
      const c = M.COLORS[o.color] || M.COLORS.gray;
      color = c[1];
      extra = { material: { transparent: true, opacity: 0.85 }, edge: c[1] };
      if (o.color === 'blue') extra = { material: { transparent: true, opacity: 0.35, color: '#8fb6e0' }, edge: '#4a78a8', noShadow: true };
      if (o.shape === 'door') { z1 = z0 + 1; extra = { material: { transparent: true, opacity: 0.35 }, noShadow: true }; }
    }
    if (o.type === 'cloud') extra = { material: { transparent: true, opacity: 0.75 } };
    if (o.type === 'rug') { z1 = Math.max(z1, z0 + 0.5); extra = { noShadow: true }; }
    const s = solid(fp, z0, z1, color, extra);
    root.add(s);
    if (opt.names) {
      const fb = G.bbox(fp);
      root.add(label(o.name, W3((fb.x0 + fb.x1) / 2, (fb.y0 + fb.y1) / 2, z1 + 4)));
    }
  }

  // Overlays
  const lis = objs.filter((o) => o.type === 'listener');
  const pair = P.settings.pair || {};
  const L = lis.find((l) => l.id === pair.l) || lis[0];
  if (opt.axes) {
    for (const s of speakers) {
      const S = M.source(s), F = G.dir(s.yaw);
      root.add(line([W3(S.x, S.y, S.z), W3(S.x + F.x * 300, S.y + F.y * 300, S.z)], SPK[speakers.indexOf(s) % SPK.length], { dashed: true, dash: 0.03, gap: 0.03, opacity: 0.8 }));
    }
  }
  if (opt.triangle && L && speakers.length >= 2) {
    const sa = speakers.find((s) => s.id === pair.a) || speakers[0];
    const sb = speakers.find((s) => s.id === pair.b && s !== sa) || speakers.find((s) => s !== sa);
    const p1 = M.source(sa), p2 = M.source(sb);
    root.add(line([W3(p1.x, p1.y, p1.z), W3(p2.x, p2.y, p2.z), W3(L.x, L.y, L.z), W3(p1.x, p1.y, p1.z)], '#52514e', { opacity: 0.9 }));
  }
  if (opt.refl) {
    const an = A.compute(P);
    for (const r of an.refl) {
      const col = SPK[r.si % SPK.length];
      const weak = r.covered || !r.inCone;
      root.add(line([W3(r.S.x, r.S.y, r.S.z), W3(r.P.x, r.P.y, r.P.z), W3(r.L.x, r.L.y, r.L.z)], col, weak ? { dashed: true, opacity: 0.55 } : { opacity: 0.95 }));
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), new THREE.MeshBasicMaterial({ color: r.covered ? '#2e7d32' : col }));
      dot.position.copy(W3(r.P.x, r.P.y, r.P.z));
      root.add(dot);
    }
  }

  addCeilingLamp();
  addWindowDaylight();
  placeSun();
  applyLighting();
  pruneTextures();

  if (ST.first) { ST.first = false; setView(ST.view); }
  else if (ST.fp) placeEye(); // the listener may have moved
}

// Ceiling lamp (Lighting panel): light shining downwards from 10 cm below the ceiling, brightest straight
// down and fading softly out to lampSpread degrees from vertical (like a shade or diffuser; nothing goes up).
// With lampShow, also a round 30 cm fitting flush with the ceiling (glowing, casts no shadow).
function lampPos() {
  const P = ST.project, bb = G.bbox(P.room.vertices), L = ST.light;
  return { x: L.lampX ?? (bb.x0 + bb.x1) / 2, y: L.lampY ?? (bb.y0 + bb.y1) / 2 };
}
// Diffuse daylight from the sky through each window: a soft area light filling the opening, facing into
// the room (slightly cool). It has no shadows; the walls around the window are behind its plane anyway.
const DAYLIGHT_COLOR = new THREE.Color('#e6eeff');
const DAYLIGHT_SCALE = 10; // area-light luminance per slider step, matched to the scene's other light levels
function addWindowDaylight() {
  ST.daylights = [];
  const P = ST.project;
  for (const o of P.objects) {
    if (o.type !== 'opening' || o.kind !== 'window' || o.visible === false) continue;
    const inf = M.openingInfo(P.room, o);
    if (!inf) continue;
    const w = (inf.u1 - inf.u0) * K, h = (inf.z1 - inf.z0) * K, mid = G.mid(inf.A0, inf.A1), zc = (inf.z0 + inf.z1) / 2;
    const rl = new THREE.RectAreaLight(DAYLIGHT_COLOR, 1, w, h);
    rl.position.copy(W3(mid.x + inf.n.x * 0.5, mid.y + inf.n.y * 0.5, zc));
    rl.lookAt(W3(mid.x + inf.n.x * 100, mid.y + inf.n.y * 100, zc));
    root.add(rl);
    ST.daylights.push(rl);
  }
}
function addCeilingLamp() {
  if (!ST.light.lampOn) return;
  const P = ST.project, H = P.room.height, c = lampPos(), kc = kelvinColor(ST.light.kelvin);
  if (ST.light.lampShow) {
    const r = 15, h = 8, poly = [];
    for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; poly.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }); }
    root.add(solid(poly, H - h, H, '#f4f1ea', { material: { emissive: kc, emissiveIntensity: 1.4 }, noShadow: true, edgeOpacity: 0.3 }));
  }
  const pl = new THREE.SpotLight(kc, 1, 0, Math.min(89, ST.light.lampSpread ?? 70) * Math.PI / 180, 1, 2);
  pl.position.copy(W3(c.x, c.y, H - 10));
  pl.target.position.copy(W3(c.x, c.y, 0));
  pl.shadow.mapSize.set(1024, 1024);
  pl.shadow.bias = -0.002;
  pl.shadow.normalBias = 0.02;
  pl.shadow.camera.near = 0.05;
  root.add(pl, pl.target);
  ST.lamps.push({ light: pl });
}

// The recess of a window or door: reveals, sill and head, and the glass or door leaf at the back.
function addRecess(o, inf) {
  const out = [];
  const quad = (p, color, extra) => {
    const g = new THREE.BufferGeometry().setFromPoints([p[0], p[1], p[2], p[0], p[2], p[3]]);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat(color, Object.assign({ side: THREE.DoubleSide }, extra || {})));
    m.receiveShadow = true;
    root.add(m);
    out.push(m);
    if (!(extra && extra.transparent)) shadowShell(g); // reveals, sill, head and door leaf block sunlight; glass does not
    return m;
  };
  const { A0, A1, B0, B1, z0, z1 } = inf;
  const P4 = (p, q, za, zb) => [W3(p.x, p.y, za), W3(q.x, q.y, za), W3(q.x, q.y, zb), W3(p.x, p.y, zb)];
  if (inf.depth > 0.5) {
    const wc = ST.finish.walls.color;
    quad(P4(A0, B0, z0, z1), wc);
    quad(P4(A1, B1, z0, z1), wc);
    quad([W3(A0.x, A0.y, z0), W3(A1.x, A1.y, z0), W3(B1.x, B1.y, z0), W3(B0.x, B0.y, z0)], o.kind === 'door' ? ST.finish.floor.color : wc);
    quad([W3(A0.x, A0.y, z1), W3(A1.x, A1.y, z1), W3(B1.x, B1.y, z1), W3(B0.x, B0.y, z1)], wc);
  }
  if (o.kind === 'door') {
    if (!o.open) quad(P4(B0, B1, z0, z1), '#a07a52');
  } else {
    const gl = quad(P4(B0, B1, z0, z1), '#dfe9f0', { transparent: true, opacity: 0.14, depthWrite: false, roughness: 0.05 });
    gl.receiveShadow = false;
    out.push(addWindowFrame(inf));
  }
  // Outline of the opening at the wall face and at the back
  const e = [];
  for (const [p, q] of [[A0, A1], [B0, B1]]) e.push(...P4(p, q, z0, z1), W3(p.x, p.y, z0));
  const l1 = line(e.slice(0, 5), COL.edge, { opacity: 0.7 }), l2 = line(e.slice(5), COL.edge, { opacity: 0.5 });
  root.add(l1, l2);
  out.push(l1, l2);
  return out;
}

// Divided-light window (sprossevindue): a painted wooden frame at the glass, split into casements by
// posts, each casement with its own frame and one glazing bar dividing off a small pane at the top.
// The wood casts shadows, so the sun comes in as a pattern of panes.
function addWindowFrame(inf) {
  let { B0, B1 } = inf;
  const W = G.dist(B0, B1), Hh = inf.z1 - inf.z0;
  // Local frame in cm: x along the window, y up, z into the room (right-handed, so faces are not mirrored).
  let ex = wdir(G.sub(B1, B0));
  const ey = new THREE.Vector3(0, 1, 0);
  if (new THREE.Vector3().crossVectors(ex, ey).dot(wdir(inf.n)) < 0) { [B0, B1] = [B1, B0]; ex = ex.negate(); }
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  const grp = new THREE.Group();
  grp.matrix.makeBasis(ex.multiplyScalar(K), ey.clone().multiplyScalar(K), ez.multiplyScalar(K)).setPosition(W3(B0.x, B0.y, inf.z0));
  grp.matrixAutoUpdate = false;
  root.add(grp);
  const wood = mat('#f3f2ee', { roughness: 0.5 });
  const bar = (x0, x1, y0, y1, depth, z) => {
    if (x1 - x0 < 0.1 || y1 - y0 < 0.1) return;
    propMesh(grp, new THREE.BoxGeometry(x1 - x0, y1 - y0, depth), wood, (x0 + x1) / 2, (y0 + y1) / 2, z);
  };
  // rectangle frame of width f around (x0..x1, y0..y1)
  const ring = (x0, x1, y0, y1, f, fb, depth, z) => {
    bar(x0, x1, y0, y0 + fb, depth, z); bar(x0, x1, y1 - f, y1, depth, z);
    bar(x0, x0 + f, y0 + fb, y1 - f, depth, z); bar(x1 - f, x1, y0 + fb, y1 - f, depth, z);
  };
  const kf = Math.min(5, W / 8, Hh / 8), sf = Math.min(4.5, W / 10, Hh / 10), mb = Math.min(2.2, W / 20);
  ring(0, W, 0, Hh, kf, kf * 1.2, 7, 1.5); // outer frame, a bit wider at the bottom
  const n = W > 200 ? 3 : W > 90 ? 2 : 1, iw = W - 2 * kf, post = n > 1 ? kf : 0, cw = (iw - (n - 1) * post) / n;
  const y0 = kf * 1.2, y1 = Hh - kf;
  for (let i = 0; i < n; i++) {
    const x0 = kf + i * (cw + post), x1 = x0 + cw;
    if (i > 0) bar(x0 - post, x0, y0, y1, 7, 1.5);
    ring(x0, x1, y0, y1, sf, sf * 1.15, 5, 2); // casement
    const gx0 = x0 + sf, gx1 = x1 - sf, gy0 = y0 + sf * 1.15, gy1 = y1 - sf;
    // one glazing bar near the top: a small top pane over a large one (with two casements, four panes)
    const rows = Math.max(2, Math.round((gy1 - gy0) / 32)), yTop = gy0 + ((gy1 - gy0) * (rows - 1)) / rows;
    bar(gx0, gx1, yTop - mb / 2, yTop + mb / 2, 3, 1);
    // handle on the casement's free side
    const hx = n === 1 ? x1 - sf / 2 : i % 2 ? x0 + sf / 2 : x1 - sf / 2;
    propMesh(grp, new THREE.BoxGeometry(1.2, 10, 1.6), mat('#8d8f91', { roughness: 0.35, metalness: 0.8 }), hx, (y0 + y1) / 2, 5.3);
  }
  // Shadow copy of the frame (like the walls' copies): it stays when the frame is cut away with its wall, so
  // the frame and glazing bars keep casting their shadow into the room. The visible frame then casts none.
  const shade = grp.clone();
  shade.traverse((m) => { if (m.isMesh) { m.material = shellMat; m.castShadow = true; m.receiveShadow = false; m.renderOrder = -1; } });
  root.add(shade);
  grp.traverse((m) => { if (m.isMesh) m.castShadow = false; });
  return grp;
}

// A desk is a table: a 4 cm top on four legs (the simulation treats it the same way).
function addDesk(o, opt) {
  const top = o.z + o.h, t = Math.min(4, o.h);
  const F = G.dir(o.yaw), Uang = Math.atan2(-F.x, F.y); // the desk's width direction in plan
  root.add(solid(M.footprint(o), top - t, top, null, { mesh: surfaceMat('desk', 0.01, null, -Uang) }));
  const leg = 5, inset = 4;
  if (o.h - t > 1 && o.w > 2 * (leg + inset) && o.d > 2 * (leg + inset)) {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const c = M.local(o, su * (o.w / 2 - inset - leg / 2), sv * (o.d / 2 - inset - leg / 2));
      const F = G.dir(o.yaw), U = { x: F.y, y: -F.x };
      const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: c.x + U.x * a * leg / 2 + F.x * b * leg / 2, y: c.y + U.y * a * leg / 2 + F.y * b * leg / 2 }));
      root.add(solid(sq, o.z, top - t, shadeHex(ST.finish.desk.color, 0.7), { edgeOpacity: 0.3 }));
    }
  }
  if (opt.names) root.add(label(o.name, W3(o.x, o.y, top + 4)));
}

// Speaker models with a known front (M.SPEAKERS[...].face) are drawn from that layout.
function speakerFace(o) {
  const m = M.SPEAKERS.find((x) => x.name === o.model && x.face);
  return m && Math.abs(m.w - o.w) < 0.05 && Math.abs(m.h - o.h) < 0.05 ? m.face : null;
}
function addModelSpeaker(o, i, opt, face) {
  // Local frame of the front face: x to the right as seen from the front, y up, z out of the face.
  const F = G.dir(o.yaw);
  const ex = wdir({ x: -F.y, y: F.x }), ey = new THREE.Vector3(0, 1, 0), ez = wdir(F);
  const c = M.local(o, 0, o.d / 2);
  const grp = new THREE.Group();
  grp.matrix.makeBasis(ex, ey, ez).setPosition(W3(c.x, c.y, o.z));
  grp.matrixAutoUpdate = false;
  root.add(grp);
  const S = (v) => v * K;
  // Cabinet: the front outline (rounded corners) extruded back through the depth.
  const w = o.w / 2, h = o.h, r = Math.min(face.corner || 0, w, h / 2);
  const outline = new THREE.Shape();
  outline.moveTo(S(-w + r), 0); outline.lineTo(S(w - r), 0); outline.quadraticCurveTo(S(w), 0, S(w), S(r));
  outline.lineTo(S(w), S(h - r)); outline.quadraticCurveTo(S(w), S(h), S(w - r), S(h));
  outline.lineTo(S(-w + r), S(h)); outline.quadraticCurveTo(S(-w), S(h), S(-w), S(h - r));
  outline.lineTo(S(-w), S(r)); outline.quadraticCurveTo(S(-w), 0, S(-w + r), 0);
  const cg = new THREE.ExtrudeGeometry(outline, { depth: S(o.d), bevelEnabled: false, curveSegments: 6 });
  cg.translate(0, 0, -S(o.d));
  const cab = new THREE.Mesh(cg, mat(face.color, { roughness: 0.55, metalness: 0.25 }));
  cab.castShadow = true; cab.receiveShadow = true;
  grp.add(cab);
  grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(cg, 40), lineMat('#111', { opacity: 0.7 })));
  // Flat features just in front of the face (stacked by a fraction of a millimetre).
  const flat = (shape, color, z, extra) => {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape, 32), mat(color, Object.assign({ roughness: 0.6 }, extra || {})));
    m.position.z = z;
    grp.add(m);
    return m;
  };
  const ellipse = (x, y, rx, ry) => { const sh = new THREE.Shape(); sh.absellipse(S(x), S(y), S(rx), S(ry), 0, Math.PI * 2); return sh; };
  const disc = (x, y, rr) => ellipse(x, y, rr, rr);
  const wg = face.waveguide, tw = face.tweeter, wf = face.woofer;
  if (wg) flat(ellipse(wg.x, wg.y, wg.rx, wg.ry), '#43464a', 0.0008);
  if (wf) {
    flat(disc(wf.x, wf.y, wf.ring), '#43464a', 0.0008);
    flat(disc(wf.x, wf.y, wf.r), '#232527', 0.0012, { roughness: 0.9 });
    flat(disc(wf.x, wf.y, wf.cone), '#1b1c1e', 0.0016, { roughness: 0.9 });
  }
  for (const pts of face.ports || []) flat(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(S(x), S(y)))), '#0b0b0c', 0.0008, { roughness: 1 });
  if (face.badge) {
    const b = face.badge, sh = new THREE.Shape([[0, -1], [1, 0], [0, 1], [-1, 0]].map(([x, y]) => new THREE.Vector2(S(b.x + x * b.r), S(b.y + y * b.r))));
    flat(sh, '#c9ccce', 0.0008, { roughness: 0.3, metalness: 0.5 });
  }
  if (tw) {
    // Domed tweeter grille
    const dome = new THREE.Mesh(new THREE.SphereGeometry(S(tw.r), 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#1e2022', { roughness: 0.45 }));
    dome.rotation.x = Math.PI / 2;
    dome.scale.set(1, 0.7, 1);
    dome.position.set(S(tw.x), S(tw.y), 0.0005);
    grp.add(dome);
  }
  // Acoustic centre (as in the planner), in the speaker's colour
  const src = M.source(o);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshBasicMaterial({ color: SPK[i % SPK.length] }));
  dot.position.copy(W3(src.x, src.y, src.z)).addScaledVector(ez, 0.004);
  root.add(dot);
  if (opt.names) root.add(label(o.name, W3(o.x, o.y, o.z + o.h + 4)));
}

function addSpeaker(o, i, opt) {
  const face = speakerFace(o);
  if (face) { addModelSpeaker(o, i, opt, face); return; }
  const fp = M.footprint(o);
  root.add(solid(fp, o.z, o.z + o.h, COL.speaker, { edge: '#111', edgeOpacity: 0.8 }));
  const F = G.dir(o.yaw);
  const n = wdir(F);
  const front = M.local(o, 0, o.d / 2 + 0.15);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  const disc = (r, z, color) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(r * K, 32), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
    m.quaternion.copy(q);
    m.position.copy(W3(front.x, front.y, z));
    root.add(m);
  };
  // Tweeter at the acoustic centre, woofer below it when there is room.
  const rT = Math.min(o.w * 0.16, 3.2);
  disc(rT * 1.6, o.z + o.tweeter, '#262626');
  disc(rT * 0.5, o.z + o.tweeter, '#8a8a8a');
  const rW = Math.min(o.w * 0.38, (o.tweeter - rT * 1.6 - 2) / 2);
  if (rW > 2) { disc(rW, o.z + 1 + rW, '#202020'); disc(rW * 0.35, o.z + 1 + rW, '#4a4a4a'); }
  const S = M.source(o);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: SPK[i % SPK.length] }));
  dot.position.copy(W3(S.x, S.y, S.z)).addScaledVector(n, 0.004);
  root.add(dot);
  if (opt.names) root.add(label(o.name, W3(o.x, o.y, o.z + o.h + 4)));
}

// Shapes drawn as the real thing, recognised by name: a monitor / screen / TV, or a keyboard.
function propKind(o) {
  if (o.type !== 'shape' || o.shape !== 'rect') return null;
  if (/keyboard/i.test(o.name || '')) return 'keyboard';
  if (/monitor|display|screen|\btv\b/i.test(o.name || '')) return 'monitor';
  return null;
}
// A group in the object's own frame, in cm: x to the right as seen from the front, y up from o.z, z out of the front.
function propGroup(o) {
  const F = G.dir(o.yaw);
  const grp = new THREE.Group();
  grp.matrix.makeBasis(wdir({ x: -F.y, y: F.x }).multiplyScalar(K), new THREE.Vector3(0, K, 0), wdir(F).multiplyScalar(K)).setPosition(W3(o.x, o.y, o.z));
  grp.matrixAutoUpdate = false;
  root.add(grp);
  return grp;
}
function propMesh(grp, geo, material, x, y, z) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  grp.add(m);
  return m;
}
const rbox = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, Math.max(0.01, Math.min(r, w / 2, h / 2, d / 2) - 0.001));
// The top of whatever the object stands on (a desk or table under it), else the floor.
function supportBelow(o, p) {
  let top = 0;
  for (const q of ST.project.objects) {
    if (q === o || q.visible === false || !(q.type === 'desk' || (q.type === 'shape' && !propKind(q)))) continue;
    const t = q.z + q.h;
    if (t <= o.z + 1 && t > top && G.pointInPoly(p, M.footprint(q))) top = t;
  }
  return top;
}
// Monitor: a slim panel filling the object's width and height at its front (thin bezels, a slightly deeper
// chin, a glossy black screen that is off), on an aluminium stand behind it down to the desk.
function addMonitor(o) {
  const grp = propGroup(o), w = o.w, h = o.h;
  const t = Math.max(1.2, Math.min(o.d * 0.6, 1.2 + w * 0.02, 5)), zf = o.d / 2, zc = zf - t / 2;
  const housing = mat('#1d1d1f', { roughness: 0.45, metalness: 0.2 });
  propMesh(grp, rbox(w, h, t, 0.5), housing, 0, h / 2, zc);
  const bez = Math.max(0.5, w * 0.012), chin = bez * 2;
  const screen = new THREE.MeshStandardMaterial({ color: '#06070a', roughness: 0.08, metalness: 0 });
  const sc = propMesh(grp, new THREE.PlaneGeometry(w - 2 * bez, h - bez - chin), screen, 0, chin + (h - bez - chin) / 2, zf + 0.02);
  sc.castShadow = false;
  // power light, bottom right of the chin
  const led = new THREE.Mesh(new THREE.CircleGeometry(0.12, 12), new THREE.MeshBasicMaterial({ color: '#e8f0ff' }));
  led.position.set(w / 2 - 3 * bez, chin / 2, zf + 0.02);
  grp.add(led);
  // Stand: a mount plate on the back, a neck down to a flat foot resting on the surface below.
  const alu = mat('#b8babd', { roughness: 0.3, metalness: 0.85 });
  const zb = zf - t, my = h * 0.5;
  propMesh(grp, rbox(Math.min(12, w * 0.3), Math.min(12, h * 0.35), 1, 0.3), housing, 0, my, zb - 0.5);
  const backPlan = M.local(o, 0, zb - 8);
  const baseY = supportBelow(o, backPlan) - o.z; // ≤ 0 (cm below the panel's bottom)
  const footD = Math.min(20, Math.max(12, h * 0.45)), footW = Math.min(26, Math.max(14, w * 0.38));
  const footZ = baseY > -3 ? zb - footD / 2 - 1 : zb - 4; // panel resting low: the foot reaches back behind it
  propMesh(grp, rbox(footW, 0.8, footD, 0.4), alu, 0, baseY + 0.4, footZ);
  const a = new THREE.Vector3(0, baseY + 0.8, footZ - footD * 0.15), b = new THREE.Vector3(0, my, zb - 1);
  const len = a.distanceTo(b);
  const neck = propMesh(grp, rbox(Math.min(7, w * 0.15), len, 1.6, 0.5), alu, 0, 0, 0);
  neck.position.copy(a).add(b).multiplyScalar(0.5);
  neck.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
}
// Keyboard: a low case with keycaps in a standard layout (main block; with navigation keys and a numeric
// pad when wide enough), spacebar towards the front. Dark shapes get a black keyboard, others aluminium
// with white keys.
const KB_MAIN = [
  [1, -1, 1, 1, 1, 1, -0.5, 1, 1, 1, 1, -0.5, 1, 1, 1, 1],
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
  [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5],
  [1.75, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.25],
  [2.25, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.75],
  [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25],
];
const KB_NAV = [[1, 1, 1], [1, 1, 1], [1, 1, 1], [], [-1, 1], [1, 1, 1]];
// numeric pad; [w, h] keys span rows downwards
const KB_PAD = [[], [1, 1, 1, 1], [1, 1, 1, [1, 2]], [1, 1, 1], [1, 1, 1, [1, 2]], [2, 1]];
function addKeyboard(o) {
  const grp = propGroup(o), w = o.w, d = o.d, h = o.h;
  const dark = o.color === 'dark';
  const m = Math.max(0.6, Math.min(1.5, w * 0.03));
  const layouts = [[15, false, false], [18.5, true, false], [23, true, true]];
  let lay = layouts[0];
  for (const L of layouts) if ((w - 2 * m) / L[0] >= 1.75) lay = L;
  const px = Math.min(1.95, (w - 2 * m) / lay[0]), py = Math.min(px, (d - 2 * m) / 6.5);
  const caseH = Math.max(0.5, h * (h >= 2.5 ? 0.5 : 0.6)), capH = Math.max(0.25, Math.min(1.2, h - caseH));
  propMesh(grp, rbox(w, caseH, d, Math.min(0.6, caseH / 2)), mat(dark ? '#222326' : '#c9cbce', { roughness: dark ? 0.55 : 0.3, metalness: dark ? 0.1 : 0.8 }), 0, caseH / 2, 0);
  const keys = [];
  const block = (rows, x0) => rows.forEach((row, r) => {
    let x = x0;
    for (const k of row) {
      const kw = Array.isArray(k) ? k[0] : k, kh = Array.isArray(k) ? k[1] : 1;
      if (kw > 0) keys.push({ x: x + kw / 2, r: r + (r > 0 ? 0.5 : 0) + (kh - 1) / 2, w: kw, h: kh });
      x += Math.abs(kw);
    }
  });
  block(KB_MAIN, 0);
  if (lay[1]) block(KB_NAV, 15.5);
  if (lay[2]) block(KB_PAD, 19);
  const gap = 0.3, x0 = -(lay[0] * px) / 2, z0 = -(6.5 * py) / 2;
  const cap = rbox(1, 1, 1, 0.12);
  const inst = new THREE.InstancedMesh(cap, mat(dark ? '#1b1c1f' : '#f3f3f1', { roughness: 0.55 }), keys.length);
  const M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  keys.forEach((k, i) => {
    sc.set(k.w * px - gap, capH, k.h * py - gap);
    pos.set(x0 + k.x * px, caseH + capH / 2, z0 + (k.r + 0.5) * py);
    inst.setMatrixAt(i, M4.compose(pos, q, sc));
  });
  inst.castShadow = inst.receiveShadow = true;
  grp.add(inst);
}

function addListener(o, opt) {
  const ear = W3(o.x, o.y, o.z);
  const r = (o.r || 9) * K;
  const head = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), mat(COL.listener, { roughness: 0.6 }));
  head.position.copy(ear);
  head.castShadow = true;
  root.add(head);
  ST.heads.push({ id: o.id, ear, r, parts: [head] });
  const n = wdir(G.dir(o.yaw));
  const nose = new THREE.Mesh(new THREE.ConeGeometry(r * 0.35, r * 0.8, 16), mat('#4b43a3'));
  nose.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
  nose.position.copy(ear).addScaledVector(n, r * 1.15);
  root.add(nose);
  ST.heads[ST.heads.length - 1].parts.push(nose);
  // Faint stem to the floor for depth
  const stem = line([W3(o.x, o.y, 0), W3(o.x, o.y, o.z - (o.r || 9))], COL.listener, { dashed: true, opacity: 0.5 });
  root.add(stem);
  ST.heads[ST.heads.length - 1].parts.push(stem);
  if (opt.names) root.add(label(o.name, W3(o.x, o.y, o.z + (o.r || 9) + 5)));
}

// ------------------------------------------------------------------ camera views
function frame() {
  const P = ST.project;
  const V = P.room.vertices, H = P.room.height;
  const bb = G.bbox(V);
  const lis = P.objects.filter((o) => o.type === 'listener' && o.visible !== false);
  const L = lis.find((l) => l.id === (P.settings.pair || {}).l) || lis[0];
  return { bb, H, L, c: { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 }, span: Math.max(bb.w, bb.h, H), F: L ? G.dir(L.yaw) : { x: 1, y: 0 } };
}
function setView(v) {
  invalidate();
  if (!ST.project || ST.project.room.vertices.length < 3) return;
  ST.view = v;
  document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  const { bb, H, L, c, span, F } = frame();
  setFirstPerson(v === 'ear' && !!L);
  if (ST.fp) { aimAtSpeakers(); placeEye(); saveOpts(); return; }
  const fov = 45;
  camera.fov = fov;
  camera.updateProjectionMatrix();
  const dist = (span * 1.15) / (2 * Math.tan((fov * Math.PI) / 360));
  const tgt = W3(c.x, c.y, H * 0.35);
  if (v === 'top') {
    const t = W3(c.x, c.y, 0);
    controls.target.copy(t);
    camera.position.set(t.x, (Math.max(bb.w, bb.h) * 1.25) / (2 * Math.tan((fov * Math.PI) / 360)) * K + H * K, t.z + 0.0001);
  } else if (v === 'front' || v === 'side') {
    const d = v === 'front' ? { x: -F.x, y: -F.y } : { x: F.y, y: -F.x }; // behind the listener, or to their right
    const eyeZ = L ? L.z : H / 2;
    const t = W3(c.x, c.y, eyeZ);
    controls.target.copy(t);
    camera.position.copy(t).add(wdir(d).multiplyScalar(dist * K));
  } else {
    // Overview: from behind and to the left of the listener's facing direction, above the room.
    const back = G.rot({ x: -F.x, y: -F.y }, -35);
    controls.target.copy(tgt);
    camera.position.copy(tgt).add(wdir(back).multiplyScalar(dist * K * 0.85)).add(new THREE.Vector3(0, dist * K * 0.65, 0));
  }
  controls.update();
  saveOpts();
}

// ------------------------------------------------------------------ lighting
const TONES = [['No', 'None'], ['Linear', 'Linear'], ['Reinhard', 'Reinhard'], ['Cineon', 'Cineon'], ['ACESFilmic', 'ACES Filmic'], ['AgX', 'AgX'], ['Neutral', 'Neutral']]
  .filter(([k]) => THREE[k + 'ToneMapping'] !== undefined);
// Put the sun at its azimuth / elevation around the room and size its shadow area to the room.
function placeSun() {
  invalidate();
  const P = ST.project;
  if (!P || P.room.vertices.length < 3) return;
  const bb = G.bbox(P.room.vertices), H = P.room.height;
  const c = W3((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2, 0);
  const span = Math.max(bb.w, bb.h) * K, dist = Math.max(span, H * K) * 3;
  let azDeg = ST.light.sunAz;
  const win = ST.light.sunWindow && P.objects.find((o) => o.type === 'opening' && o.kind === 'window' && o.visible !== false && M.openingInfo(P.room, o));
  if (win) {
    // Sun outside the window, shining in: the window wall's outward direction, turned by sunSide.
    const inf = M.openingInfo(P.room, win);
    azDeg = (Math.atan2(-inf.n.y, -inf.n.x) * 180) / Math.PI + ST.light.sunSide;
  }
  ST.sunAzNow = azDeg;
  const az = (azDeg * Math.PI) / 180, el = (ST.light.sunEl * Math.PI) / 180;
  sun.position.set(c.x + dist * Math.cos(el) * Math.cos(az), dist * Math.sin(el), c.z - dist * Math.cos(el) * Math.sin(az));
  sun.target.position.copy(c);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -span; sc.right = sc.top = span; sc.near = 0.1; sc.far = dist * 2 + span * 2;
  sc.updateProjectionMatrix();
  placeBounce(azDeg);
}

// Fake sun bounce. The renderer has no global illumination, so sunlight landing on the floor or a wall would
// light nothing else. Two stand-ins: (1) an area light over each sunlit patch, facing into the room, as bright
// as that surface looks there (radiance = reflectance × sun irradiance / π) and tinted by it; (2) an even fill
// for the further bounces between walls, ceiling and floor (bounced flux × ρ/(1−ρ) / room surface area).
// A patch is where the light through a window's room-side and outer openings lands: on the floor plan, or on
// another wall (clipped to that wall). Openings in the lit wall and objects in the way are ignored.
// A fixed pool of lights, always in the scene: changing the number of lights would recompile every shader,
// so moving the sun only moves and resizes these. Unused ones have intensity 0.
const BOUNCE_POOL = 3;
const bounceFill = new THREE.AmbientLight(0xffffff, 0);
scene.add(bounceFill);
ST.bounce = { lights: [], flux: 0, fill: 0 };
for (let i = 0; i < BOUNCE_POOL; i++) {
  const rl = new THREE.RectAreaLight(0xffffff, 0, 0.01, 0.01);
  rl.userData.rad = 0;
  scene.add(rl);
  ST.bounce.lights.push(rl);
}
// Clip polygon subj to the convex polygon clip (Sutherland–Hodgman); either orientation.
function clipConvex(subj, clip) {
  const s = Math.sign(G.area(clip)) || 1;
  let out = subj;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], e = G.sub(clip[(i + 1) % clip.length], a), side = (p) => s * G.cross(e, G.sub(p, a));
    const inp = out;
    out = [];
    for (let k = 0; k < inp.length; k++) {
      const p = inp[k], q = inp[(k + 1) % inp.length], sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) out.push(G.add(p, G.mul(G.sub(q, p), sp / (sp - sq))));
    }
  }
  return out;
}
function polyCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], c = p.x * q.y - q.x * p.y;
    a += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  return a ? { x: cx / (3 * a), y: cy / (3 * a) } : pts[0];
}
const linLum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const tintOf = (c) => c.clone().multiplyScalar(1 / Math.max(c.r, c.g, c.b, 1e-3));
function placeBounce(azDeg) {
  const B = ST.bounce, P = ST.project, V = P.room.vertices, H = P.room.height, N = G.inwardNormals(V);
  const az = (azDeg * Math.PI) / 180, el = (ST.light.sunEl * Math.PI) / 180, tanEl = Math.tan(el);
  const toSun = { x: Math.cos(az), y: Math.sin(az) }, h = { x: -toSun.x, y: -toSun.y }; // h: the light's way, in plan
  const floorCol = new THREE.Color(ST.finish.floor.color), wallCol = new THREE.Color(ST.finish.walls.color);
  const rhoF = linLum(floorCol), rhoW = linLum(wallCol);
  const patches = []; // { pos, normal (plan, or null = up), along (plan), w, h (cm), col, rad (radiance per unit sun), flux }
  // Equivalent rectangle of a patch: same area, extent along u, centred on it. pts in (u, v) coordinates.
  const rect = (pts) => {
    const a = pts.length > 2 ? Math.abs(G.area(pts)) : 0;
    if (a < 1) return null;
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, p.x); hi = Math.max(hi, p.x); }
    const c = polyCentroid(pts), w = Math.max(1, hi - lo);
    return { a, u: (lo + hi) / 2, v: c.y, w, h: a / w };
  };
  for (const o of P.objects) {
    if (o.type !== 'opening' || o.kind !== 'window' || o.visible === false) continue;
    const inf = M.openingInfo(P.room, o);
    if (!inf || G.dot(toSun, inf.n) >= 0) continue; // n points into the room: the sun must be outside
    const faces = [[inf.A0, inf.A1]];
    if (inf.depth > 0.5) faces.push([inf.B0, inf.B1]);
    // Floor: the openings projected down along the sun, inside the floor plan. Floor (u, v) = plan (x, y).
    {
      const cot = 1 / tanEl, proj = (p, z) => G.add(p, G.mul(h, z * cot));
      let pts = V;
      for (const [p, q] of faces) pts = clipConvex(pts, [proj(p, inf.z0), proj(q, inf.z0), proj(q, inf.z1), proj(p, inf.z1)]);
      const t = G.norm(G.sub(inf.A1, inf.A0)), nrm = G.perp(t), c0 = pts.length ? polyCentroid(pts) : null;
      // in window-aligned coordinates so the rectangle lies along the window wall
      const loc = pts.map((p) => ({ x: G.dot(G.sub(p, c0), t), y: G.dot(G.sub(p, c0), nrm) }));
      const r = c0 && rect(loc);
      if (r) {
        const E = Math.sin(el); // per unit sun
        patches.push({ pos: G.add(c0, G.add(G.mul(t, r.u), G.mul(nrm, r.v))), z: 1, normal: null, along: t, w: r.w, h: r.h, col: floorCol, rad: (rhoF * E) / Math.PI, flux: rhoF * E * r.a * K * K });
      }
    }
    // Walls the light is heading towards: the openings projected along the sun onto the wall's plane,
    // inside the wall. Wall (u, v) = (along the wall from its start, height).
    for (let j = 0; j < V.length; j++) {
      const n = N[j], hn = G.dot(h, n);
      if (j === inf.i || hn >= -1e-6) continue;
      const a0 = V[j], len = G.dist(a0, V[(j + 1) % V.length]), t = G.norm(G.sub(V[(j + 1) % V.length], a0));
      const proj = (p, z) => {
        const d = G.dot(G.sub(p, a0), n) / -hn, q = G.add(p, G.mul(h, d));
        return { x: G.dot(G.sub(q, a0), t), y: z - d * tanEl };
      };
      let pts = [{ x: 0, y: 0 }, { x: len, y: 0 }, { x: len, y: H }, { x: 0, y: H }];
      for (const [p, q] of faces) pts = clipConvex(pts, [proj(p, inf.z0), proj(q, inf.z0), proj(q, inf.z1), proj(p, inf.z1)]);
      const r = rect(pts);
      if (!r) continue;
      const E = Math.cos(el) * -hn; // per unit sun: cosine between the sun and the wall's normal
      patches.push({ pos: G.add(G.add(a0, G.mul(t, r.u)), G.mul(n, 1)), z: r.v, normal: n, along: t, w: r.w, h: r.h, col: wallCol, rad: (rhoW * E) / Math.PI, flux: rhoW * E * r.a * K * K });
    }
  }
  // The brightest patches get the pool's lights; all of them count for the fill.
  patches.sort((x, y) => y.flux - x.flux);
  B.flux = patches.reduce((s, x) => s + x.flux, 0);
  B.lights.forEach((rl, i) => {
    const x = patches[i];
    rl.userData.rad = x ? x.rad : 0;
    if (!x) { rl.width = rl.height = 0.01; return; }
    rl.width = x.w * K; rl.height = x.h * K;
    rl.color.copy(tintOf(x.col));
    rl.position.copy(W3(x.pos.x, x.pos.y, x.z));
    if (x.normal) rl.rotation.set(0, Math.atan2(-x.normal.x, x.normal.y), 0, 'YXZ'); // facing n, width along the wall
    else rl.rotation.set(Math.PI / 2, Math.atan2(x.along.y, x.along.x), 0, 'YXZ'); // facing up, width along the window wall
  });
  // Further bounces: area-weighted reflectance and colour of floor, ceiling and walls.
  const fa = Math.abs(G.area(V)) * K * K;
  let per = 0;
  for (let i = 0; i < V.length; i++) per += G.dist(V[i], V[(i + 1) % V.length]);
  const wa = per * K * H * K, tot = 2 * fa + wa;
  const avg = new THREE.Color(0, 0, 0);
  for (const [col, ar] of [[floorCol, fa], [new THREE.Color(ST.finish.ceiling.color), fa], [wallCol, wa]]) avg.add(col.clone().multiplyScalar(ar / tot));
  const rho = Math.min(0.85, linLum(avg));
  B.fill = rho / (1 - rho) / tot; // × bounced flux gives the fill irradiance
  bounceFill.color.copy(tintOf(avg));
}
function applyLighting() {
  invalidate();
  const L = ST.light;
  const tone = THREE[L.tone + 'ToneMapping'];
  const toneChanged = renderer.toneMapping !== (tone ?? THREE.ACESFilmicToneMapping);
  renderer.toneMapping = tone ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = L.exposure;
  hemi.intensity = L.hemi;
  sun.intensity = L.sun;
  for (const lp of ST.lamps || []) {
    // All the light goes downwards: peak (straight-down) intensity of a diffusing fitting ≈ lumen / π.
    lp.light.intensity = (L.lumens / Math.PI) * LAMP_SCALE;
    lp.light.castShadow = L.shadows;
  }
  const shadowsChanged = renderer.shadowMap.enabled !== L.shadows;
  for (const rl of ST.daylights || []) rl.intensity = (L.daylight ?? 0) * DAYLIGHT_SCALE;
  {
    const B = ST.bounce, k = (L.bounce ?? 0) * L.sun;
    for (const rl of B.lights) rl.intensity = k * rl.userData.rad;
    bounceFill.intensity = k * B.flux * B.fill;
  }
  sun.shadow.radius = Math.max(1, L.sunSoft ?? 1);
  renderer.shadowMap.enabled = L.shadows;
  sun.castShadow = L.shadows;
  scene.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m.isMeshStandardMaterial) m.envMapIntensity = L.env;
      if (toneChanged || shadowsChanged) m.needsUpdate = true; // shaders depend on these
    }
  });
}
const LIGHT_SLIDERS = [
  ['exposure', 'Exposure', 0.1, 3, 0.05], ['env', 'Environment light', 0, 3, 0.05], ['hemi', 'Ambient light', 0, 3, 0.05],
  ['sun', 'Sun', 0, 4, 0.05], ['bounce', 'Sun bounce', 0, 5, 0.05], ['sunSoft', 'Sun softness', 1, 25, 1], ['daylight', 'Window daylight', 0, 6, 0.1],
  ['sunSide', 'Sun angle at window', -70, 70, 1, 'win'], ['sunAz', 'Sun direction', 0, 360, 1, 'free'], ['sunEl', 'Sun height', 5, 90, 1],
];
function buildLightPanel() {
  const L = ST.light;
  $('#lightpanel').innerHTML = `
    <div class="lprow"><label>Look</label><span class="lppresets">${LIGHT_PRESETS.map(([n], i) => `<button data-lpreset="${i}"${n === ST.lightPreset ? ' class="on"' : ''}>${n}</button>`).join('')}<span class="lpmod" id="lpmod"></span></span></div>
    <div class="lprow"><label>Tone mapping</label><select data-l="tone">${TONES.map(([k, n]) => `<option value="${k}"${k === L.tone ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
    ${LIGHT_SLIDERS.filter((x) => !x[5] || (x[5] === 'win') === !!L.sunWindow).map(([k, n, lo, hi, st]) => `<div class="lprow"><label>${n}</label><input type="range" data-l="${k}" min="${lo}" max="${hi}" step="${st}" value="${L[k] ?? 0}"><span class="lpv" data-v="${k}">${fmtL(k, L[k] ?? 0)}</span></div>`).join('')}
    <div class="lprow"><label class="chk"><input type="checkbox" data-l="sunWindow"${L.sunWindow ? ' checked' : ''}>Sun through the window</label></div>
    <div class="lprow"><label class="chk"><input type="checkbox" data-l="shadows"${L.shadows ? ' checked' : ''}>Shadows</label></div>
    <div class="lprow lpsec"><label class="chk"><input type="checkbox" data-l="lampOn"${L.lampOn ? ' checked' : ''}>Ceiling lamp</label></div>
    ${L.lampOn ? lampRows() : ''}
    <div class="lprow lpbtns"><button data-lreset>Reset to defaults</button></div>`;
}
// Lamp controls: output, colour temperature and position (sliders over the room's extent).
function lampRows() {
  const L = ST.light, P = ST.project;
  const bb = P && P.room.vertices.length > 2 ? G.bbox(P.room.vertices) : { x0: 0, x1: 400, y0: 0, y1: 300 };
  const c = P ? lampPos() : { x: 200, y: 150 };
  const rows = [
    ['lumens', 'Light output', 100, 4000, 50, L.lumens], ['kelvin', 'Colour temperature', 2200, 6500, 50, L.kelvin],
    ['lampSpread', 'Beam spread', 20, 85, 1, L.lampSpread ?? 70],
    ['lampX', 'Position x', Math.floor(bb.x0), Math.ceil(bb.x1), 1, c.x], ['lampY', 'Position y', Math.floor(bb.y0), Math.ceil(bb.y1), 1, c.y],
  ];
  return rows.map(([k, n, lo, hi, st, v]) => `<div class="lprow bagrow"><label>${n}</label><input type="range" data-l="${k}" min="${lo}" max="${hi}" step="${st}" value="${v}"><span class="lpv" data-v="${k}">${fmtL(k, v)}</span></div>`).join('')
    + `<div class="lprow bagrow"><span></span><button class="lpsmall" data-lcentre>Centre of the room</button></div>`
    + `<div class="lprow bagrow"><label class="chk"><input type="checkbox" data-l="lampShow"${L.lampShow ? ' checked' : ''}>Show the lamp</label></div>`;
}
const fmtL = (k, v) => (k === 'sunSoft' ? Math.round(v) + ''
  : k === 'sunAz' || k === 'sunEl' || k === 'sunSide' || k === 'lampSpread' ? Math.round(v) + '°'
  : k === 'lumens' ? Math.round(v) + ' lm' : k === 'kelvin' ? Math.round(v) + ' K' : k === 'lampX' || k === 'lampY' ? Math.round(v) + ' cm' : (+v).toFixed(2));
$('#lightbtn').addEventListener('click', () => {
  const p = $('#lightpanel');
  p.hidden = !p.hidden;
  $('#lightbtn').classList.toggle('on', !p.hidden);
  if (!p.hidden) { buildLightPanel(); markLightModified(); }
});
$('#lightpanel').addEventListener('input', (e) => {
  const k = e.target.dataset.l;
  if (!k) return;
  ST.light[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.tagName === 'SELECT' ? e.target.value : parseFloat(e.target.value);
  const v = $(`#lightpanel [data-v="${k}"]`);
  if (v) v.textContent = fmtL(k, ST.light[k]);
  if (k === 'sunAz' || k === 'sunEl' || k === 'sunSide' || k === 'sunWindow') placeSun();
  if (k === 'sunWindow' || k === 'lampOn') buildLightPanel(); // show the matching controls
  if (k === 'lampOn' || k === 'lampShow' || k === 'lampX' || k === 'lampY' || k === 'kelvin' || k === 'lampSpread') { clearTimeout(lampTimer); lampTimer = setTimeout(() => build(), 40); }
  applyLighting();
  saveOpts();
  markLightModified();
});
function markLightModified() {
  const def = LIGHT_PRESETS.find(([n]) => n === ST.lightPreset)[1], el = $('#lpmod');
  if (el) el.textContent = JSON.stringify(def) === JSON.stringify(ST.light) ? '' : '(modified)';
}
let lampTimer = 0;
$('#lightpanel').addEventListener('click', (e) => {
  if (e.target.closest('[data-lcentre]')) { ST.light.lampX = ST.light.lampY = null; buildLightPanel(); build(); saveOpts(); return; }
  const pb = e.target.closest('[data-lpreset]');
  if (!pb && !e.target.closest('[data-lreset]')) return;
  if (pb) {
    // Remember the current preset as it is, then switch to the other one as it was last left.
    saveOpts();
    ST.lightPreset = LIGHT_PRESETS[+pb.dataset.lpreset][0];
    ST.light = Object.assign({}, LIGHT_PRESETS[+pb.dataset.lpreset][1], ST.lightSaved[ST.lightPreset]);
  } else {
    ST.light = Object.assign({}, LIGHT_PRESETS.find(([n]) => n === ST.lightPreset)[1]); // reset only the active preset
  }
  saveOpts(); buildLightPanel(); markLightModified();
  build(); // the lamp may have been switched on or off
});
// Keys typed in the panel must not move the listener view.
$('#lightpanel').addEventListener('keydown', (e) => e.stopPropagation());

// ------------------------------------------------------------------ surfaces panel
const SURF_ROWS = [['walls', 'Walls'], ['floor', 'Floor'], ['ceiling', 'Ceiling'], ['desk', 'Desk top']];
function buildSurfPanel() {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  $('#surfpanel').innerHTML = `
    <div class="lprow"><label>Preset</label><span class="lppresets"><button data-spreset="room"${ST.finishPreset === 'room' ? ' class="on"' : ''}>My room</button><button data-spreset="plain"${ST.finishPreset === 'plain' ? ' class="on"' : ''}>Plain colours</button><span class="lpmod" id="spmod">${same(ST.finish, FINISH_PRESETS()[ST.finishPreset]) ? '' : '(modified)'}</span></span></div>
    ${SURF_ROWS.map(([k, n]) => `<div class="sprow"><label>${n}</label>
      <select data-sk="${k}">${SF.FINISHES[k].map(([f, fn]) => `<option value="${f}"${f === ST.finish[k].finish ? ' selected' : ''}>${fn}</option>`).join('')}</select>
      <input type="color" data-sc="${k}" value="${ST.finish[k].color}" title="Colour"></div>${k === 'walls' && ST.finish.walls.finish === 'bagged' ? bagRows() : ''}`).join('')}
    <p class="lpnote">Brick 24 × 5.5 cm with 1 cm joints, running bond; carpet tiles 48 × 48 cm; wood grain along the desk.</p>
    <div class="lprow lpbtns"><button data-sreset>Reset to defaults</button></div>`;
}
// Bagged brick: how the bagging looks (see SF.BAG in js/surfaces3d.js).
const BAG_SLIDERS = [
  ['joint', 'Joints visible', 0, 0.5, 0.01, (v) => Math.round((v / 0.5) * 100) + ' %'],
  ['flush', 'Filled flush', 0, 0.8, 0.01, (v) => Math.round((v / 0.8) * 100) + ' %'],
  ['wobble', 'Edge irregularity', 0, 1.5, 0.05, (v) => v.toFixed(2) + ' cm'],
];
function bagRows() {
  const b = Object.assign({}, SF.BAG, ST.finish.walls.bag || {});
  return BAG_SLIDERS.map(([k, n, lo, hi, st, f]) => `<div class="lprow bagrow"><label>${n}</label><input type="range" data-sbag="${k}" min="${lo}" max="${hi}" step="${st}" value="${b[k]}"><span class="lpv" data-bv="${k}">${f(b[k])}</span></div>`).join('');
}
let surfTimer = 0;
function surfChanged() {
  saveOpts();
  clearTimeout(surfTimer);
  surfTimer = setTimeout(() => { build(); applyLighting(); }, 120); // colour pickers and sliders fire often
}
$('#surfbtn').addEventListener('click', () => {
  const p = $('#surfpanel');
  p.hidden = !p.hidden;
  $('#surfbtn').classList.toggle('on', !p.hidden);
  if (!p.hidden) { $('#lightpanel').hidden = true; $('#lightbtn').classList.remove('on'); buildSurfPanel(); }
});
$('#lightbtn').addEventListener('click', () => { $('#surfpanel').hidden = true; $('#surfbtn').classList.remove('on'); });
$('#surfpanel').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.sk) {
    const k = t.dataset.sk;
    ST.finish[k].finish = t.value;
    ST.finish[k].color = SF.FINISH_COLORS[t.value] || ST.finish[k].color;
    if (t.value === 'bagged' && !ST.finish[k].bag) ST.finish[k].bag = Object.assign({}, SF.DEFAULTS.walls.bag);
    buildSurfPanel();
  } else if (t.dataset.sbag) {
    const k = t.dataset.sbag, v = parseFloat(t.value);
    ST.finish.walls.bag = Object.assign({}, SF.BAG, ST.finish.walls.bag || {}, { [k]: v });
    const sl = BAG_SLIDERS.find((x) => x[0] === k);
    $(`#surfpanel [data-bv="${k}"]`).textContent = sl[5](v);
  }
  else if (t.dataset.sc) ST.finish[t.dataset.sc].color = t.value;
  else return;
  surfChanged();
  $('#spmod').textContent = JSON.stringify(ST.finish) === JSON.stringify(FINISH_PRESETS()[ST.finishPreset]) ? '' : '(modified)';
});
$('#surfpanel').addEventListener('click', (e) => {
  const b = e.target.closest('[data-spreset]');
  const reset = e.target.closest('[data-sreset]');
  if (!b && !reset) return;
  if (b) {
    saveOpts(); // remember the current preset as it is
    ST.finishPreset = b.dataset.spreset;
    ST.finish = JSON.parse(JSON.stringify(ST.finishSaved[ST.finishPreset]));
  } else ST.finish = FINISH_PRESETS()[ST.finishPreset]; // reset only the active preset
  buildSurfPanel();
  surfChanged();
});
$('#surfpanel').addEventListener('keydown', (e) => e.stopPropagation());

// ------------------------------------------------------------------ listener view (first person)
// The camera sits at the listener's eyes and turns in place: drag to look around, scroll to change the
// field of view, double-click to look at the speakers again.
const vfovFromH = (h) => (2 * Math.atan(Math.tan((h * Math.PI) / 360) / camera.aspect) * 180) / Math.PI;
function listenerObj() {
  const P = ST.project;
  const lis = P ? P.objects.filter((o) => o.type === 'listener' && o.visible !== false) : [];
  return lis.find((l) => l.id === (P.settings.pair || {}).l) || lis[0];
}
function eyePoint(L, dolly) {
  const F = G.dir(L.yaw), f = EYE_FORWARD + (dolly === undefined ? ST.dolly : dolly);
  return { x: L.x + F.x * f, y: L.y + F.y * f, z: L.z + EYE_UP };
}
// Move the eye along the listener's facing axis, stopping 15 cm short of any wall.
function moveEye(dcm) {
  const L = listenerObj();
  if (!L) return;
  const V = ST.project.room.vertices;
  const ok = (d) => {
    const e = eyePoint(L, d);
    if (!G.pointInPoly(e, V)) return false;
    for (let i = 0; i < V.length; i++) if (G.distSeg(e, V[i], V[(i + 1) % V.length]) < 15) return false;
    return true;
  };
  let d = ST.dolly + dcm;
  const step = Math.sign(dcm) || 1;
  while (!ok(d) && Math.abs(d - ST.dolly) > 0.5) d -= step * 0.5;
  if (ok(d)) ST.dolly = d;
  placeEye();
}
function showDolly() {
  const el = $('#fppos');
  if (!el) return;
  const d = Math.round(ST.dolly);
  el.textContent = d === 0 ? 'at the listening position' : `${Math.abs(d)} cm ${d < 0 ? 'behind' : 'in front of'} the listening position`;
  $('#fpseat').hidden = d === 0;
}
function setFirstPerson(on) {
  ST.fp = on;
  controls.enabled = !on;
  $('#fpctl').hidden = !on;
  $('#help3d').textContent = on
    ? 'Drag to look around · scroll (or ↑ ↓) to move towards the rear wall and back · ← → to turn · pinch or Ctrl+scroll for the field of view · double-click to look at the speakers'
    : 'Drag to orbit · right-drag or Shift-drag to pan · scroll to zoom';
  renderer.domElement.style.cursor = on ? 'grab' : '';
}
// Look at the midpoint between the speakers' acoustic centres (or straight ahead without speakers).
function aimAtSpeakers() {
  const L = listenerObj();
  if (!L) return;
  const e = eyePoint(L);
  const spk = ST.project.objects.filter((o) => o.type === 'speaker' && o.visible !== false).map(M.source);
  if (spk.length) {
    const m = spk.reduce((a, p) => ({ x: a.x + p.x / spk.length, y: a.y + p.y / spk.length, z: a.z + p.z / spk.length }), { x: 0, y: 0, z: 0 });
    const dx = m.x - e.x, dy = m.y - e.y, dz = m.z - e.z;
    ST.look = { yaw: (Math.atan2(dy, dx) * 180) / Math.PI, pitch: (Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI };
  } else ST.look = { yaw: L.yaw, pitch: 0 };
}
function placeEye() {
  invalidate();
  const L = listenerObj();
  if (!L) return;
  const e = eyePoint(L);
  camera.position.copy(W3(e.x, e.y, e.z));
  const y = (ST.look.yaw * Math.PI) / 180, p = (ST.look.pitch * Math.PI) / 180;
  const dir = new THREE.Vector3(Math.cos(p) * Math.cos(y), Math.sin(p), -Math.cos(p) * Math.sin(y));
  camera.up.set(0, 1, 0);
  camera.lookAt(camera.position.clone().add(dir));
  camera.fov = vfovFromH(ST.hfov);
  camera.updateProjectionMatrix();
  controls.target.copy(camera.position).add(dir); // so orbiting resumes sensibly after leaving this view
  showDolly();
  const f = $('#hfov');
  if (f && document.activeElement !== f) f.value = Math.round(ST.hfov);
}
{
  const el = renderer.domElement;
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (!ST.fp) return;
    drag = { x: e.clientX, y: e.clientY, yaw: ST.look.yaw, pitch: ST.look.pitch };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    el.style.cursor = 'grabbing';
  });
  el.addEventListener('pointermove', (e) => {
    if (!ST.fp || !drag) return;
    // Drag the scene: one window width of movement turns the view by the horizontal field of view.
    const r = el.getBoundingClientRect();
    ST.look.yaw = drag.yaw + ((e.clientX - drag.x) / r.width) * ST.hfov;
    ST.look.pitch = Math.max(-85, Math.min(85, drag.pitch + ((e.clientY - drag.y) / r.height) * vfovFromH(ST.hfov)));
    placeEye();
  });
  const end = () => { if (drag) { drag = null; el.style.cursor = ST.fp ? 'grab' : ''; } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', (e) => {
    if (!ST.fp) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (e.ctrlKey) {
      // Pinch on a trackpad (or Ctrl + wheel): field of view
      ST.hfov = Math.max(15, Math.min(140, ST.hfov * Math.exp(dy * 0.004)));
      placeEye();
      saveOpts();
      return;
    }
    // Wheel: move backwards (towards the rear wall) or forwards along the listening axis
    moveEye(-dy * (e.shiftKey ? 0.2 : 0.05));
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!ST.fp || (t && t.matches && t.matches('input, select, textarea')) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase(), step = e.shiftKey ? 20 : 5, turn = e.shiftKey ? 10 : 3;
    if (k === 'arrowup' || k === 'w') moveEye(step);
    else if (k === 'arrowdown' || k === 's') moveEye(-step);
    else if (k === 'arrowleft' || k === 'a') { ST.look.yaw += turn; placeEye(); }
    else if (k === 'arrowright' || k === 'd') { ST.look.yaw -= turn; placeEye(); }
    else return;
    e.preventDefault();
  });
  el.addEventListener('dblclick', () => { if (ST.fp) { aimAtSpeakers(); placeEye(); } });
}
$('#hfov').value = Math.round(ST.hfov);
$('#fpseat').addEventListener('click', () => { ST.dolly = 0; placeEye(); });
$('#scrw').value = ST.screen.w;
$('#scrd').value = ST.screen.dist;
$('#hfov').addEventListener('change', (e) => {
  const v = parseFloat(e.target.value);
  if (v > 0) { ST.hfov = Math.max(15, Math.min(140, v)); placeEye(); saveOpts(); }
});
// Match the screen: the 3D window should cover the same angle of your vision as the room would.
$('#scrapply').addEventListener('click', () => {
  const w = parseFloat($('#scrw').value), d = parseFloat($('#scrd').value);
  if (!(w > 0 && d > 0)) return;
  ST.screen = { w, dist: d };
  ST.hfov = (2 * Math.atan(w / (2 * d)) * 180) / Math.PI;
  placeEye();
  saveOpts();
});

// ------------------------------------------------------------------ UI
$('#toggles').innerHTML = OPTS.map(([k, l]) => `<label><input type="checkbox" data-opt="${k}"${ST.opt[k] ? ' checked' : ''}>${l}</label>`).join('');
$('#toggles').addEventListener('change', (e) => {
  const k = e.target.dataset.opt;
  if (!k) return;
  ST.opt[k] = e.target.checked;
  saveOpts();
  build();
});
$('#views').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]');
  if (b) setView(b.dataset.view);
});

function resize() {
  invalidate();
  const r = $('#stage3d').getBoundingClientRect();
  const w = Math.max(50, r.width), h = Math.max(50, r.height);
  renderer.setSize(w, h);
  labels.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (ST.fp) placeEye(); // keep the horizontal field of view when the window changes shape
}
new ResizeObserver(resize).observe($('#stage3d'));
resize();

const tmp = new THREE.Vector3();
function render() {
  if (!ST.fp) controls.update(); // dispatches 'change' while the camera is still gliding (damping), see invalidate()
  // Cut-away: hide walls between the camera and the room; hide the ceiling when looking from above.
  const H = ST.project ? ST.project.room.height * K : 0;
  for (const w of ST.walls) { const v = !(ST.opt.cutaway && tmp.copy(camera.position).sub(w.mid).dot(w.out) > 0); for (const m of w.meshes) m.visible = v; }
  if (ST.ceiling) {
    // Inside the room (listener view) the ceiling is always there and solid.
    ST.ceiling.visible = ST.fp || (ST.opt.ceiling && !(ST.opt.cutaway && camera.position.y > H));
    ST.ceiling.material.opacity = ST.fp ? 1 : 0.55;
    ST.ceiling.material.depthWrite = ST.fp;
  }
  // Hide a listener's head when the camera is inside or right at it (listener view).
  // Hide the listener you are seeing from (listener view), and any head the camera is inside.
  const me = ST.fp ? listenerObj() : null;
  for (const h of ST.heads) { const show = !(me && me.id === h.id) && camera.position.distanceTo(h.ear) > h.r * 3; for (const m of h.parts) m.visible = show; }
  renderer.render(scene, camera);
  labels.render(scene, camera);
}

// ------------------------------------------------------------------ project input (same protocol as analyse.html)
function setJSON(json, src) {
  if (!json) return;
  $('#srcinfo').textContent = '· ' + src;
  if (json === ST.json) return;
  let p;
  try { p = M.normalize(JSON.parse(json)); } catch (e) { return; }
  ST.json = json;
  ST.project = p;
  build();
}
try { setJSON(localStorage.getItem(LS_KEY), 'autosaved project'); } catch (e) { /* no storage */ }
const target = location.protocol === 'file:' || location.origin === 'null' ? '*' : location.origin;
window.addEventListener('message', (e) => {
  if (!window.opener || e.source !== window.opener) return;
  if (e.data && e.data.type === 'roomplanner:project') setJSON(e.data.json, 'live from the planner');
});
window.addEventListener('storage', (e) => {
  if (e.key === LS_KEY && e.newValue && !(window.opener && !window.opener.closed)) setJSON(e.newValue, 'autosaved project');
});
if (window.opener && !window.opener.closed) { try { window.opener.postMessage({ type: 'roomplanner:hello' }, target); } catch (e) { /* ignore */ } }
if (!ST.project) showMsg('No project yet. Open this window from the planner (3D).');

RA.view3d = { state: ST, build, setView, camera, renderer, scene, render, invalidate };
invalidate();
})();
