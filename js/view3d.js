// 3D view of the room (three.js). Follows the planner live, like the simulation window.
// World axes: plan x -> X, height z -> Y (up), plan y -> -Z. Units: metres (project is in cm).
// A classic script (not a module), so the page also works when opened from file://, where browsers refuse
// to load local files as modules. three.js itself is fetched from the CDN with dynamic import(), which is
// allowed there; the import map in view3d.html resolves 'three'.
(async function () {
'use strict';
let THREE, OrbitControls, CSS2DRenderer, CSS2DObject, RoomEnvironment;
try {
  THREE = await import('three');
  ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js'));
  ({ CSS2DRenderer, CSS2DObject } = await import('three/addons/renderers/CSS2DRenderer.js'));
  ({ RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js'));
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
  ['names', 'Names', true], ['cutaway', 'Hide walls in front', true], ['ceiling', 'Ceiling', false], ['grid', 'Grid', false],
  ['axes', 'Speaker axes', true], ['triangle', 'Listening triangle', true], ['refl', 'First reflections', false],
];

// ------------------------------------------------------------------ settings
const ST = {
  project: null, json: '', view: 'persp', opt: {}, walls: [], ceiling: null, heads: [], first: true,
  // Listener view (first person): eye position, look direction (plan yaw and pitch, degrees), horizontal field of view
  fp: false, eye: null, look: { yaw: 0, pitch: 0 }, hfov: 75, screen: { w: '', dist: '' },
  dolly: 0, // cm along the listener's facing axis from the seat (negative: towards the rear wall)
};
// Lighting (Lighting panel). Sun direction: azimuth in plan degrees (0 = +x, counter-clockwise) and elevation.
const LIGHT_DEFAULTS = { tone: 'ACESFilmic', exposure: 0.8, env: 1, hemi: 0.7, sun: 1.3, shadows: true, sunAz: 236, sunEl: 60 };
ST.light = Object.assign({}, LIGHT_DEFAULTS);
// One-click looks. "Original" is the 3D view as it first was: no tone mapping, no environment light,
// bright ambient light and the sun from the same direction.
const LIGHT_PRESETS = [
  ['Studio', LIGHT_DEFAULTS],
  ['Original', { tone: 'No', exposure: 1, env: 0, hemi: 1.6, sun: 1.3, shadows: true, sunAz: 236, sunEl: 59 }],
];
// Eyes relative to the listener's ear position (centre between the ears): forward and up, cm.
const EYE_FORWARD = 9, EYE_UP = 2.5;
for (const [k, , d] of OPTS) ST.opt[k] = d;
try {
  const s = JSON.parse(localStorage.getItem(V3_KEY));
  if (s) { Object.assign(ST.opt, s.opt || {}); ST.view = s.view || ST.view; if (s.hfov) ST.hfov = s.hfov; if (s.screen) ST.screen = s.screen; if (s.light) Object.assign(ST.light, s.light); }
} catch (e) { /* none */ }
const saveOpts = () => { try { localStorage.setItem(V3_KEY, JSON.stringify({ opt: ST.opt, view: ST.view, hfov: ST.hfov, screen: ST.screen, light: ST.light })); } catch (e) { /* storage unavailable */ } };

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
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
scene.add(sun, sun.target);
const root = new THREE.Group();
scene.add(root);

function showMsg(t) { const m = $('#msg3d'); m.textContent = t; m.hidden = !t; }

// ------------------------------------------------------------------ helpers
const mat = (color, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.85, metalness: 0 }, extra || {}));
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
function solid(poly, z0, z1, color, o) {
  const g = prism(poly, z0, z1);
  const m = new THREE.Mesh(g, mat(color, o && o.material));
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
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
  });
  for (const l of labelsToRemove) l.removeFromParent(); // removes its DOM element too
  root.clear();
  ST.walls = [];
  ST.ceiling = null;
  ST.heads = [];
}

// ------------------------------------------------------------------ scene from project
function build() {
  disposeRoot();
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
  const floor = new THREE.Mesh(fg, mat(COL.floor, { side: THREE.DoubleSide }));
  floor.receiveShadow = true;
  root.add(floor);
  const cg = fg.clone();
  cg.translate(0, H * K, 0);
  const ceil = new THREE.Mesh(cg, mat(COL.ceiling, { side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false }));
  ceil.visible = opt.ceiling;
  root.add(ceil);
  ST.ceiling = ceil;
  const openings = P.objects.filter((o) => o.type === 'opening' && o.visible !== false)
    .map((o) => ({ o, inf: M.openingInfo(P.room, o) })).filter((x) => x.inf);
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
    const m = new THREE.Mesh(g, mat(COL.wall, { side: THREE.DoubleSide }));
    m.receiveShadow = true;
    root.add(m);
    const meshes = [m];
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

  placeSun();
  applyLighting();

  if (ST.first) { ST.first = false; setView(ST.view); }
  else if (ST.fp) placeEye(); // the listener may have moved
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
    return m;
  };
  const { A0, A1, B0, B1, z0, z1 } = inf;
  const P4 = (p, q, za, zb) => [W3(p.x, p.y, za), W3(q.x, q.y, za), W3(q.x, q.y, zb), W3(p.x, p.y, zb)];
  if (inf.depth > 0.5) {
    quad(P4(A0, B0, z0, z1), COL.wall);
    quad(P4(A1, B1, z0, z1), COL.wall);
    quad([W3(A0.x, A0.y, z0), W3(A1.x, A1.y, z0), W3(B1.x, B1.y, z0), W3(B0.x, B0.y, z0)], o.kind === 'door' ? COL.floor : COL.wall);
    quad([W3(A0.x, A0.y, z1), W3(A1.x, A1.y, z1), W3(B1.x, B1.y, z1), W3(B0.x, B0.y, z1)], COL.wall);
  }
  if (o.kind === 'door') {
    if (!o.open) quad(P4(B0, B1, z0, z1), '#a07a52');
  } else {
    const gl = quad(P4(B0, B1, z0, z1), '#9cc3e6', { transparent: true, opacity: 0.35, depthWrite: false, roughness: 0.1 });
    gl.receiveShadow = false;
  }
  // Outline of the opening at the wall face and at the back
  const e = [];
  for (const [p, q] of [[A0, A1], [B0, B1]]) e.push(...P4(p, q, z0, z1), W3(p.x, p.y, z0));
  const l1 = line(e.slice(0, 5), COL.edge, { opacity: 0.7 }), l2 = line(e.slice(5), COL.edge, { opacity: 0.5 });
  root.add(l1, l2);
  out.push(l1, l2);
  return out;
}

// A desk is a table: a 4 cm top on four legs (the simulation treats it the same way).
function addDesk(o, opt) {
  const top = o.z + o.h, t = Math.min(4, o.h);
  root.add(solid(M.footprint(o), top - t, top, COL.desk));
  const leg = 5, inset = 4;
  if (o.h - t > 1 && o.w > 2 * (leg + inset) && o.d > 2 * (leg + inset)) {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const c = M.local(o, su * (o.w / 2 - inset - leg / 2), sv * (o.d / 2 - inset - leg / 2));
      const F = G.dir(o.yaw), U = { x: F.y, y: -F.x };
      const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: c.x + U.x * a * leg / 2 + F.x * b * leg / 2, y: c.y + U.y * a * leg / 2 + F.y * b * leg / 2 }));
      root.add(solid(sq, o.z, top - t, '#8a6d4b', { edgeOpacity: 0.3 }));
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
  const P = ST.project;
  if (!P || P.room.vertices.length < 3) return;
  const bb = G.bbox(P.room.vertices), H = P.room.height;
  const c = W3((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2, 0);
  const span = Math.max(bb.w, bb.h) * K, dist = Math.max(span, H * K) * 3;
  const az = (ST.light.sunAz * Math.PI) / 180, el = (ST.light.sunEl * Math.PI) / 180;
  sun.position.set(c.x + dist * Math.cos(el) * Math.cos(az), dist * Math.sin(el), c.z - dist * Math.cos(el) * Math.sin(az));
  sun.target.position.copy(c);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -span; sc.right = sc.top = span; sc.near = 0.1; sc.far = dist * 2 + span * 2;
  sc.updateProjectionMatrix();
}
function applyLighting() {
  const L = ST.light;
  const tone = THREE[L.tone + 'ToneMapping'];
  const toneChanged = renderer.toneMapping !== (tone ?? THREE.ACESFilmicToneMapping);
  renderer.toneMapping = tone ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = L.exposure;
  hemi.intensity = L.hemi;
  sun.intensity = L.sun;
  const shadowsChanged = renderer.shadowMap.enabled !== L.shadows;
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
  ['sun', 'Sun', 0, 4, 0.05], ['sunAz', 'Sun direction', 0, 360, 1], ['sunEl', 'Sun height', 5, 90, 1],
];
function buildLightPanel() {
  const L = ST.light;
  $('#lightpanel').innerHTML = `
    <div class="lprow"><label>Look</label><span class="lppresets">${LIGHT_PRESETS.map(([n], i) => `<button data-lpreset="${i}"${JSON.stringify(LIGHT_PRESETS[i][1]) === JSON.stringify(L) ? ' class="on"' : ''}>${n}</button>`).join('')}</span></div>
    <div class="lprow"><label>Tone mapping</label><select data-l="tone">${TONES.map(([k, n]) => `<option value="${k}"${k === L.tone ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
    ${LIGHT_SLIDERS.map(([k, n, lo, hi, st]) => `<div class="lprow"><label>${n}</label><input type="range" data-l="${k}" min="${lo}" max="${hi}" step="${st}" value="${L[k]}"><span class="lpv" data-v="${k}">${fmtL(k, L[k])}</span></div>`).join('')}
    <div class="lprow"><label class="chk"><input type="checkbox" data-l="shadows"${L.shadows ? ' checked' : ''}>Shadows</label></div>
    <div class="lprow lpbtns"><button data-lreset>Reset to defaults</button></div>`;
}
const fmtL = (k, v) => (k === 'sunAz' || k === 'sunEl' ? Math.round(v) + '°' : (+v).toFixed(2));
$('#lightbtn').addEventListener('click', () => {
  const p = $('#lightpanel');
  p.hidden = !p.hidden;
  $('#lightbtn').classList.toggle('on', !p.hidden);
  if (!p.hidden) buildLightPanel();
});
$('#lightpanel').addEventListener('input', (e) => {
  const k = e.target.dataset.l;
  if (!k) return;
  ST.light[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.tagName === 'SELECT' ? e.target.value : parseFloat(e.target.value);
  const v = $(`#lightpanel [data-v="${k}"]`);
  if (v) v.textContent = fmtL(k, ST.light[k]);
  if (k === 'sunAz' || k === 'sunEl') placeSun();
  applyLighting();
  saveOpts();
  $('#lightpanel').querySelectorAll('[data-lpreset]').forEach((b) => b.classList.toggle('on', JSON.stringify(LIGHT_PRESETS[+b.dataset.lpreset][1]) === JSON.stringify(ST.light)));
});
$('#lightpanel').addEventListener('click', (e) => {
  const pb = e.target.closest('[data-lpreset]');
  if (!pb && !e.target.closest('[data-lreset]')) return;
  ST.light = Object.assign({}, pb ? LIGHT_PRESETS[+pb.dataset.lpreset][1] : LIGHT_DEFAULTS);
  buildLightPanel(); placeSun(); applyLighting(); saveOpts();
});
// Keys typed in the panel must not move the listener view.
$('#lightpanel').addEventListener('keydown', (e) => e.stopPropagation());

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
  if (!ST.fp) controls.update();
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
function tick() {
  render();
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ project input (same protocol as sim.html)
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

RA.view3d = { state: ST, build, setView, camera, renderer, scene, render };
tick();
})();
