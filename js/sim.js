// Geometric-acoustics simulation in octave bands (125 Hz … 8 kHz).
// Image sources up to a chosen order, with surface absorption, absorbers the sound passes through,
// speaker directivity, 1/r spreading and air absorption. Plus incident-level maps on the room
// surfaces and a statistical reverberation estimate. Valid above roughly the room's transition
// frequency (a few hundred Hz in a small room); below that, modes dominate and this is only a guide.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model;
  const SIM = (RA.sim = {});

  SIM.C = 34300; // speed of sound, cm/s
  SIM.BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];
  SIM.BAND_LABELS = ['125', '250', '500', '1k', '2k', '4k', '8k'];
  const NB = SIM.BANDS.length;

  // Energy absorption coefficients per octave band (typical published values).
  SIM.MATERIALS = {
    drywall: { name: 'Drywall on studs', a: [0.29, 0.10, 0.05, 0.04, 0.07, 0.09, 0.09] },
    plaster: { name: 'Plaster / painted concrete', a: [0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.03] },
    brick: { name: 'Brick, unpainted', a: [0.03, 0.03, 0.03, 0.04, 0.05, 0.07, 0.07] },
    woodpanel: { name: 'Wood panelling', a: [0.28, 0.22, 0.17, 0.09, 0.10, 0.11, 0.11] },
    glass: { name: 'Window glass', a: [0.35, 0.25, 0.18, 0.12, 0.07, 0.04, 0.04] },
    curtain: { name: 'Heavy curtain, gathered', a: [0.14, 0.35, 0.55, 0.72, 0.70, 0.65, 0.65] },
    woodfloor: { name: 'Wood floor', a: [0.15, 0.11, 0.10, 0.07, 0.06, 0.07, 0.07] },
    tiles: { name: 'Tiles / concrete floor', a: [0.01, 0.01, 0.015, 0.02, 0.02, 0.02, 0.02] },
    carpet: { name: 'Carpet on concrete', a: [0.02, 0.06, 0.14, 0.37, 0.60, 0.65, 0.65] },
    acoustictile: { name: 'Suspended acoustic tiles', a: [0.50, 0.70, 0.60, 0.70, 0.70, 0.50, 0.50] },
    door: { name: 'Wooden door', a: [0.14, 0.10, 0.06, 0.08, 0.10, 0.10, 0.10] },
  };
  SIM.DESK_TOP = 4; // cm, thickness of a desk top as an obstacle
  SIM.DESK = [0.10, 0.07, 0.06, 0.06, 0.06, 0.06, 0.06]; // desk top (wood / laminate)
  // Porous absorber (mineral wool or foam) directly on a hard surface, by thickness in cm.
  const POROUS = [
    [2.5, [0.05, 0.15, 0.45, 0.80, 0.95, 0.95, 0.95]],
    [5, [0.15, 0.45, 0.85, 0.95, 0.95, 0.95, 0.95]],
    [10, [0.40, 0.85, 0.95, 0.95, 0.95, 0.95, 0.95]],
    [15, [0.60, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95]],
    [20, [0.80, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95]],
  ];
  // Air absorption at 20 °C, 50 % RH, dB per metre.
  SIM.AIR = [0.0004, 0.0013, 0.0027, 0.0047, 0.0099, 0.0297, 0.105];

  SIM.DEFAULTS = { diffraction: true, order: 3, band: 4, spk: 'both', tmax: 60, range: 40, mats: { wall: {}, wallDefault: 'drywall', floor: 'woodfloor', ceiling: 'drywall' } };

  const lerp = (a, b, t) => a + (b - a) * t;
  const interp = (pts, x) => {
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (x <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
    }
    return pts[pts.length - 1][1];
  };
  const db = (e) => 10 * Math.log10(Math.max(e, 1e-30));

  // ------------------------------------------------------------------ absorbers
  SIM.porous = (t) => {
    if (t <= POROUS[0][0]) return POROUS[0][1].map((a) => a * Math.max(0, t) / POROUS[0][0]);
    for (let i = 1; i < POROUS.length; i++) {
      if (t <= POROUS[i][0]) {
        const u = (t - POROUS[i - 1][0]) / (POROUS[i][0] - POROUS[i - 1][0]);
        return POROUS[i][1].map((a, b) => lerp(POROUS[i - 1][1][b], a, u));
      }
    }
    return POROUS[POROUS.length - 1][1].slice();
  };
  // Effective porous thickness of an absorbing object (cm).
  SIM.thickness = (o) => {
    if (o.type === 'panel') return o.d;
    if (o.type === 'cloud') return o.h;
    if (o.type === 'trap') return o.shape === 'triangle' ? (o.w * o.d) / Math.hypot(o.w, o.d) : Math.min(o.w, o.d);
    return Math.min(o.w, o.d, o.h);
  };
  SIM.absorberAlpha = (o) => (o.type === 'rug' ? SIM.MATERIALS.carpet.a.slice() : SIM.porous(SIM.thickness(o)));

  // ------------------------------------------------------------------ directivity
  const GENERIC_W = [0.1, 0.2, 0.4, 0.7, 1, 1, 1];
  const genericTable = (half, b) => {
    const pts = [];
    for (let a = 0; a <= 90; a += 10) pts.push([a, -Math.min(25, 6 * Math.pow(a / Math.max(1, half), 2) * GENERIC_W[b])]);
    return pts;
  };
  SIM.directivity = (s) => {
    const m = M.SPEAKERS.find((x) => x.name === s.model && x.dir);
    if (m && s.hDisp === m.hDisp && s.vDisp === m.vDisp) return { name: m.name, measured: true, ...m.dir };
    const h = [], v = [];
    for (let b = 0; b < NB; b++) { h.push(genericTable(s.hDisp / 2, b)); v.push(genericTable(s.vDisp / 2, b)); }
    return { name: 'Generic from dispersion angles', measured: false, h, up: v, down: v, rear: [-2, -4, -8, -12, -18, -22, -25] };
  };
  // dB re on-axis for direction vector v (3D) from speaker s, in band b.
  SIM.dirDb = (dir, s, v, b) => {
    const F = G.dir(s.yaw);
    const a = v.x * F.x + v.y * F.y, side = v.x * F.y - v.y * F.x, up = v.z;
    const r = Math.hypot(v.x, v.y, v.z) || 1;
    const theta = (Math.acos(Math.max(-1, Math.min(1, a / r))) * 180) / Math.PI;
    const q = side * side + up * up;
    const wH = q > 1e-12 ? (side * side) / q : 1;
    const at = (t) => wH * interp(dir.h[b], t) + (1 - wH) * interp(up >= 0 ? dir.up[b] : dir.down[b], t);
    if (theta <= 90) return at(theta);
    return lerp(at(90), dir.rear[b], (theta - 90) / 90);
  };

  // ------------------------------------------------------------------ scene
  SIM.materialOf = (sim, plane) => {
    const mats = sim.mats || SIM.DEFAULTS.mats;
    let key;
    if (plane.kind === 'wall') key = (mats.wall && mats.wall[plane.i]) || mats.wallDefault || 'drywall';
    else if (plane.kind === 'floor') key = mats.floor || 'woodfloor';
    else if (plane.kind === 'ceiling') key = mats.ceiling || 'drywall';
    if (plane.kind === 'desk') return { key: 'desk', name: 'Desk top', a: SIM.DESK };
    if (plane.kind === 'pane' || plane.kind === 'reveal') {
      // Glass, a door leaf, or the recess's reveals (same material as the wall they are cut into).
      key = plane.mat === 'wall' ? (mats.wall && mats.wall[plane.wallI]) || mats.wallDefault || 'drywall' : plane.mat;
    }
    const m = SIM.MATERIALS[key] || SIM.MATERIALS.drywall;
    return { key, name: m.name, a: m.a };
  };

  SIM.scene = (P, sim) => {
    const room = P.room, V = room.vertices, H = room.height, n = V.length;
    const N = G.inwardNormals(V);
    const vis = (o) => o.visible !== false;
    const planes = [];
    for (let i = 0; i < n; i++) planes.push({ kind: 'wall', i, a: V[i], b: V[(i + 1) % n], n: N[i], name: M.wallName(room, i), len: G.dist(V[i], V[(i + 1) % n]) });
    planes.push({ kind: 'floor', name: 'Floor', z: 0 });
    planes.push({ kind: 'ceiling', name: 'Ceiling', z: H });
    const empty = !!(sim && sim.empty); // empty room: walls, floor and ceiling only
    const desks = empty ? [] : P.objects.filter((o) => o.type === 'desk' && vis(o) && !o.absorber);
    for (const o of desks) planes.push({ kind: 'desk', o, name: o.name + ' top', z: o.z + o.h, poly: M.footprint(o) });
    // Windows and doors: a hole in the wall plane, and the recess behind it: the glass or door leaf at
    // the back ('pane'), two side reveals and the sill and head ('reveal', horizontal). An open door has no leaf.
    const openings = [];
    if (!empty) {
      for (const o of P.objects.filter((x) => x.type === 'opening' && vis(x))) {
        const inf = M.openingInfo(room, o);
        if (!inf) continue;
        const wall = planes[inf.i], tdir = inf.t, d = inf.depth;
        const hole = { o, inf, u0: inf.u0, u1: inf.u1, z0: inf.z0, z1: inf.z1, pane: null };
        (wall.holes = wall.holes || []).push(hole);
        const what = o.kind === 'door' ? 'door' : 'window';
        if (!(o.kind === 'door' && o.open)) {
          hole.pane = { kind: 'pane', a: inf.B0, b: inf.B1, n: inf.n, z0: inf.z0, z1: inf.z1, len: inf.u1 - inf.u0, wallI: inf.i, o, mat: o.kind === 'door' ? 'door' : 'glass', name: o.name + (o.kind === 'door' ? ' (door leaf)' : ' (glass)') };
          planes.push(hole.pane);
        }
        if (d > 0.5) {
          planes.push({ kind: 'pane', a: inf.A0, b: inf.B0, n: tdir, z0: inf.z0, z1: inf.z1, len: d, wallI: inf.i, o, mat: 'wall', name: o.name + ' reveal', reveal: true });
          planes.push({ kind: 'pane', a: inf.A1, b: inf.B1, n: G.mul(tdir, -1), z0: inf.z0, z1: inf.z1, len: d, wallI: inf.i, o, mat: 'wall', name: o.name + ' reveal', reveal: true });
          const rect = [inf.A0, inf.A1, inf.B1, inf.B0];
          if (inf.z0 > 0.5) planes.push({ kind: 'reveal', up: true, z: inf.z0, poly: rect, wallI: inf.i, o, mat: 'wall', name: o.name + (what === 'window' ? ' sill' : ' threshold'), area: (inf.u1 - inf.u0) * d });
          if (inf.z1 < H - 0.5) planes.push({ kind: 'reveal', up: false, z: inf.z1, poly: rect, wallI: inf.i, o, mat: 'wall', name: o.name + ' head', area: (inf.u1 - inf.u0) * d });
        }
        openings.push(hole);
      }
    }
    for (const pl of planes) pl.alpha = SIM.materialOf(sim, pl).a;
    // A desk is a table: only its top blocks sound (legs are ignored), so there is open air below it.
    const occluders = planes.filter((pl) => pl.kind === 'desk').map((pl) => ({ plane: pl, poly: pl.poly, z0: Math.max(pl.o.z, pl.z - SIM.DESK_TOP), z1: pl.z }));
    const absorbers = empty ? [] : P.objects
      .filter((o) => o.absorber && vis(o) && M.isSolid(o) && o.type !== 'speaker' && o.type !== 'listener')
      .map((o) => {
        const alpha = SIM.absorberAlpha(o);
        return { o, poly: M.footprint(o), z0: o.z, z1: o.z + o.h, alpha, tdb: alpha.map((a) => 5 * Math.log10(Math.max(1e-6, 1 - a))) };
      });
    const sc = { P, room, V, H, n, N, planes, occluders, absorbers, empty, openings, diffraction: !!(sim && sim.diffraction), edges: [] };
    if (sc.diffraction) sc.edges = SIM.edges(sc);
    return sc;
  };

  // ------------------------------------------------------------------ edge diffraction
  // Edges sound can bend around: every edge of a desk block, and the vertical edge at each
  // inside-out (reflex) corner of the room, such as the corner of a niche.
  SIM.edges = (sc) => {
    const out = [];
    for (const oc of sc.occluders) {
      const fp = oc.poly, nm = oc.plane.o.name;
      // Slightly shrunk copy used to test whether a leg that touches the edge passes through the block itself.
      const c = fp.reduce((a, p) => ({ x: a.x + p.x / fp.length, y: a.y + p.y / fp.length }), { x: 0, y: 0 });
      oc.inset = { poly: fp.map((p) => { const d = G.dist(p, c) || 1; return G.add(c, G.mul(G.sub(p, c), Math.max(0, 1 - 0.5 / d))); }), z0: oc.z0 + 0.5, z1: oc.z1 - 0.5 };
      for (let i = 0; i < fp.length; i++) {
        const a = fp[i], b = fp[(i + 1) % fp.length];
        out.push({ a: { x: a.x, y: a.y, z: oc.z1 }, b: { x: b.x, y: b.y, z: oc.z1 }, owner: oc, name: nm + ' top, upper edge' });
        if (oc.z0 > 1) out.push({ a: { x: a.x, y: a.y, z: oc.z0 }, b: { x: b.x, y: b.y, z: oc.z0 }, owner: oc, name: nm + ' top, lower edge' });
        out.push({ a: { x: a.x, y: a.y, z: oc.z0 }, b: { x: a.x, y: a.y, z: oc.z1 }, owner: oc, name: nm + ' top, corner' });
      }
    }
    const { V, N, n, H } = sc;
    const ccw = G.area(V) > 0;
    for (let i = 0; i < n; i++) {
      const a = V[(i - 1 + n) % n], b = V[i], c = V[(i + 1) % n];
      const turn = G.cross(G.sub(b, a), G.sub(c, b));
      if (ccw ? turn >= 0 : turn <= 0) continue; // convex corner: nothing to bend around
      const inward = G.norm(G.add(N[(i - 1 + n) % n], N[i]));
      const p = G.add(b, G.mul(inward, 0.3));
      out.push({ a: { x: p.x, y: p.y, z: 0 }, b: { x: p.x, y: p.y, z: H }, owner: null, name: 'Corner ' + M.wallName(sc.room, (i - 1 + n) % n) + ' / ' + M.wallName(sc.room, i) });
    }
    // The four edges of a window recess at the wall surface (sides, sill, head). Each is nudged 2 mm into
    // the room and into the opening, so legs that touch it count as passing through the opening.
    for (const h of sc.openings || []) {
      const inf = h.inf;
      if (inf.depth <= 0.5) continue; // flush: no recess, nothing to bend round
      const e = 0.2, n_ = inf.n, t = inf.t, nm = h.o.name;
      const at = (q, du, dz, z) => ({ x: q.x + n_.x * e + t.x * du, y: q.y + n_.y * e + t.y * du, z: z + dz });
      out.push({ a: at(inf.A0, e, 0, inf.z0), b: at(inf.A0, e, 0, inf.z1), owner: null, name: nm + ' recess side edge' });
      out.push({ a: at(inf.A1, -e, 0, inf.z0), b: at(inf.A1, -e, 0, inf.z1), owner: null, name: nm + ' recess side edge' });
      if (inf.z0 > 0.5) out.push({ a: at(inf.A0, e, e, inf.z0), b: at(inf.A1, -e, e, inf.z0), owner: null, name: nm + ' sill edge' });
      if (inf.z1 < H - 0.5) out.push({ a: at(inf.A0, e, -e, inf.z1), b: at(inf.A1, -e, -e, inf.z1), owner: null, name: nm + ' head edge' });
    }
    return out;
  };
  // Loss for sound bent around one edge, per band (ISO 9613-2 barrier term, single diffraction):
  // Dz = 10·log10(3 + 20·δ/λ) dB, at most 20 dB, where δ is the detour compared with the straight line.
  SIM.diffractionLoss = (delta) => SIM.BANDS.map((f) => Math.min(20, 10 * Math.log10(3 + (20 * delta) / (SIM.C / f))));

  const lerp3 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
  // Shortest path A -> P -> B with P on segment E (the length is convex in P, so golden-section search).
  const viaEdge = (A, B, E) => {
    const f = (t) => { const P = lerp3(E.a, E.b, t); return G.dist3(A, P) + G.dist3(P, B); };
    const g = 0.6180339887;
    let lo = 0, hi = 1, x1 = hi - g, x2 = g, f1 = f(x1), f2 = f(x2);
    for (let i = 0; i < 32; i++) {
      if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = f(x1); }
      else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = f(x2); }
    }
    const t = (lo + hi) / 2;
    return { P: lerp3(E.a, E.b, t), len: f(t) };
  };
  // Like legBlocked, but the block that owns the edge is tested with its shrunk copy,
  // so a leg that only touches the edge is not counted as passing through it.
  const legBlockedEdge = (A, B, endA, endB, sc, owner) => {
    const { V, n } = sc;
    for (let j = 0; j < n; j++) {
      if ((endA && endA.kind === 'wall' && endA.i === j) || (endB && endB.kind === 'wall' && endB.i === j)) continue;
      if (crossesWall(A, B, j, sc)) return true;
    }
    for (const oc of sc.occluders) {
      if (oc.plane === endA || oc.plane === endB) continue;
      const q = oc === owner ? oc.inset : oc;
      if (G.segHitsPrism(A, B, q.poly, q.z0, q.z1)) return true;
    }
    return false;
  };
  // Best single-edge detour for a blocked leg A -> B, or null.
  SIM.diffractLeg = (A, B, endA, endB, sc) => {
    const straight = G.dist3(A, B);
    let best = null;
    for (const E of sc.edges) {
      const v = viaEdge(A, B, E);
      if (best && v.len >= best.len) continue;
      if (legBlockedEdge(A, v.P, endA, null, sc, E.owner) || legBlockedEdge(v.P, B, null, endB, sc, E.owner)) continue;
      best = { P: v.P, len: v.len, edge: E };
    }
    if (!best) return null;
    best.delta = Math.max(0, best.len - straight);
    best.dz = SIM.diffractionLoss(best.delta);
    return best;
  };

  const front = (p, pl, H) => {
    if (pl.kind === 'wall' || pl.kind === 'pane') return (p.x - pl.a.x) * pl.n.x + (p.y - pl.a.y) * pl.n.y > 1e-6;
    if (pl.kind === 'reveal') return pl.up ? p.z > pl.z + 1e-6 : p.z < pl.z - 1e-6;
    if (pl.kind === 'floor') return p.z > 1e-6;
    if (pl.kind === 'ceiling') return p.z < H - 1e-6;
    return p.z > pl.z + 1e-6; // desk top
  };
  const mirror = (p, pl, H) => {
    if (pl.kind === 'wall' || pl.kind === 'pane') { const q = G.reflect(p, pl.a, pl.b); return { x: q.x, y: q.y, z: p.z }; }
    if (pl.kind === 'floor') return { x: p.x, y: p.y, z: -p.z };
    if (pl.kind === 'ceiling') return { x: p.x, y: p.y, z: 2 * H - p.z };
    return { x: p.x, y: p.y, z: 2 * pl.z - p.z };
  };
  // Where does the segment A -> B (A inside, B an image) cross plane pl? Null if outside the face.
  const hitPlane = (A, B, pl, sc) => {
    if (pl.kind === 'wall' || pl.kind === 'pane') {
      const h = G.segSeg(A, B, pl.a, pl.b);
      if (!h || h.t <= 1e-9 || h.t >= 1 - 1e-9 || h.u < -1e-9 || h.u > 1 + 1e-9) return null;
      const z = A.z + (B.z - A.z) * h.t;
      if (pl.kind === 'pane' ? z < pl.z0 || z > pl.z1 : z < 0 || z > sc.H) return null;
      if (pl.holes && inHole(pl, h.u * pl.len, z)) return null; // no wall where the window or door is
      return { x: A.x + (B.x - A.x) * h.t, y: A.y + (B.y - A.y) * h.t, z };
    }
    const dz = B.z - A.z;
    if (Math.abs(dz) < 1e-12) return null;
    const t = (pl.z - A.z) / dz;
    if (t <= 1e-9 || t >= 1 - 1e-9) return null;
    const Q = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, z: pl.z };
    if (!G.pointInPoly(Q, pl.kind === 'desk' || pl.kind === 'reveal' ? pl.poly : sc.V)) return null;
    return Q;
  };
  const inHole = (wall, u, z) => wall.holes.some((h) => u >= h.u0 - 1e-6 && u <= h.u1 + 1e-6 && z >= h.z0 - 1e-6 && z <= h.z1 + 1e-6);
  // Does the leg A -> B cross wall plane j outside its openings?
  const crossesWall = (A, B, j, sc) => {
    const { V, n } = sc;
    const h = G.segSeg(A, B, V[j], V[(j + 1) % n]);
    if (!(h && h.t > 1e-6 && h.t < 1 - 1e-6 && h.u >= -1e-9 && h.u <= 1 + 1e-9)) return false;
    const wall = sc.planes[j];
    return !(wall.holes && inHole(wall, h.u * wall.len, A.z + (B.z - A.z) * h.t));
  };
  // Is the leg A -> B blocked by a wall (other than the ones its ends lie on) or a desk?
  const legBlocked = (A, B, endA, endB, sc) => {
    const { V, n } = sc;
    for (let j = 0; j < n; j++) {
      if ((endA && endA.kind === 'wall' && endA.i === j) || (endB && endB.kind === 'wall' && endB.i === j)) continue;
      if (crossesWall(A, B, j, sc)) return true;
    }
    for (const oc of sc.occluders) {
      if (oc.plane === endA || oc.plane === endB) continue;
      if (G.segHitsPrism(A, B, oc.poly, oc.z0, oc.z1)) return true;
    }
    return false;
  };

  // ------------------------------------------------------------------ image sources
  // Returns paths from every visible speaker to listener L: {spk, si, order, pts, planes, crossed, len, delay, db[7], dbAll}
  SIM.paths = (sc, L, opts) => {
    const order = Math.max(0, Math.min(6, opts.order | 0));
    const maxLen = SIM.C * ((opts.tmax || 100) + 20) / 1000 + 1000;
    const speakers = sc.P.objects.filter((o) => o.type === 'speaker' && o.visible !== false);
    const out = [];
    let images = 0, capped = false;
    speakers.forEach((s, si) => {
      const S = M.source(s);
      const dir = SIM.directivity(s);
      const direct = G.dist3(S, L);
      const dVec = { x: L.x - S.x, y: L.y - S.y, z: L.z - S.z };
      const dirDirect = SIM.BANDS.map((_, b) => SIM.dirDb(dir, s, dVec, b));
      // Reference: unobstructed on-axis direct sound at this distance, per band.
      const ref = SIM.BANDS.map((_, b) => SIM.dirDb(dir, s, { x: L.x - S.x, y: L.y - S.y, z: L.z - S.z }, b) - 20 * Math.log10(direct / 100) - SIM.AIR[b] * direct / 100);
      let frontier = [{ p: S, parent: null, plane: -1, order: 0 }];
      const all = [frontier[0]];
      for (let k = 1; k <= order && !capped; k++) {
        const next = [];
        for (const img of frontier) {
          for (let pi = 0; pi < sc.planes.length; pi++) {
            if (pi === img.plane) continue;
            const pl = sc.planes[pi];
            if (!front(img.p, pl, sc.H)) continue;
            const p = mirror(img.p, pl, sc.H);
            if (G.dist3(p, L) > maxLen) continue;
            const ch = { p, parent: img, plane: pi, order: k };
            next.push(ch);
          }
        }
        images += next.length;
        if (images > 400000) { capped = true; }
        for (const x of next) all.push(x);
        frontier = next;
      }
      for (const img of all) {
        // Trace back from the listener through each mirror plane.
        const chain = [];
        for (let x = img; x.parent; x = x.parent) chain.push(x);
        let target = L, ok = true;
        const pts = [L], pls = [];
        for (const x of chain) {
          const pl = sc.planes[x.plane];
          const Q = hitPlane(target, x.p, pl, sc);
          if (!Q) { ok = false; break; }
          pts.push(Q); pls.push(pl); target = Q;
        }
        if (!ok) continue;
        pts.push(S);
        pts.reverse(); pls.reverse(); // pts: S, Q1..Qk, L; pls[j] is the plane at pts[j+1]
        const crossed = [];
        let diff = null; // at most one leg bent around an edge
        for (let j = 0; j < pts.length - 1; j++) {
          const endA = j > 0 ? pls[j - 1] : null, endB = j < pls.length ? pls[j] : null;
          let legs = [[pts[j], pts[j + 1]]];
          if (legBlocked(pts[j], pts[j + 1], endA, endB, sc)) {
            if (!sc.diffraction || diff) { ok = false; break; }
            const d = SIM.diffractLeg(pts[j], pts[j + 1], endA, endB, sc);
            if (!d) { ok = false; break; }
            diff = Object.assign(d, { leg: j });
            legs = [[pts[j], d.P], [d.P, pts[j + 1]]];
          }
          for (const [a, b] of legs) for (const ab of sc.absorbers) if (G.segHitsPrism(a, b, ab.poly, ab.z0, ab.z1)) crossed.push(ab);
        }
        if (!ok) continue;
        let len = G.dist3(img.p, L);
        if (diff) {
          // Insert the edge as a pseudo-surface on the route.
          pts.splice(diff.leg + 1, 0, diff.P);
          pls.splice(diff.leg, 0, { kind: 'edge', name: diff.edge.name, alpha: SIM.BANDS.map(() => 0), dz: diff.dz });
          len += diff.delta;
        }
        const v = { x: pts[1].x - S.x, y: pts[1].y - S.y, z: pts[1].z - S.z };
        const dbs = [], dirRel = [];
        let eAll = 0;
        for (let b = 0; b < NB; b++) {
          const dv = SIM.dirDb(dir, s, v, b);
          dirRel.push(dv - dirDirect[b]);
          let d = dv - 20 * Math.log10(len / 100) - SIM.AIR[b] * len / 100;
          for (const pl of pls) d += 10 * Math.log10(Math.max(1e-6, 1 - pl.alpha[b]));
          for (const ab of crossed) d += ab.tdb[b];
          if (diff) d -= diff.dz[b];
          d -= ref[b];
          dbs.push(d);
          eAll += Math.pow(10, d / 10);
        }
        out.push({
          spk: s, si, order: img.order, pts, planes: pls, crossed: crossed.map((c) => c.o), diffracted: !!diff, diffDelta: diff ? diff.delta : 0,
          len, direct, delay: ((len - direct) / SIM.C) * 1000, offAxis: SIM.offAxis(s, v), db: dbs, dirRel, dbAll: db(eAll / NB),
        });
      }
    });
    out.sort((a, b) => a.delay - b.delay);
    return { paths: out, images, capped };
  };
  SIM.offAxis = (s, v) => {
    const F = G.dir(s.yaw);
    const r = Math.hypot(v.x, v.y, v.z) || 1;
    return (Math.acos(Math.max(-1, Math.min(1, (v.x * F.x + v.y * F.y) / r))) * 180) / Math.PI;
  };

  // Machine-readable result, e.g. for tools/pra_check.py.
  SIM.exportPaths = (P, sim, sc, res, L) => ({
    format: 'roomplanner.sim-paths.v1',
    note: 'Levels in dB re the direct sound of the same speaker. dir_rel_db is the speaker directivity part of db (leaving direction vs. direction to the ear); db - dir_rel_db is the purely geometric level.',
    project: P,
    settings: { order: sim.order, tmax: sim.tmax, empty: !!sim.empty, diffraction: !!sim.diffraction, mats: sim.mats, listener: L.id },
    bands: SIM.BANDS,
    air_db_per_m: SIM.AIR,
    materials: Object.fromEntries(Object.entries(SIM.MATERIALS).map(([k, m]) => [k, m.a])),
    surfaces: sc.planes.map((p) => ({ kind: p.kind, wall: p.kind === 'wall' ? p.i : null, name: p.name, alpha: p.alpha })),
    paths: res.paths.map((p) => ({
      speaker: p.spk.name, speaker_id: p.spk.id, order: p.order,
      route: p.planes.map((q) => q.name), surfaces: p.planes.map((q) => (q.kind === 'wall' ? 'wall' + q.i : q.kind)), diffracted: p.diffracted,
      points_cm: p.pts.map((q) => [+q.x.toFixed(2), +q.y.toFixed(2), +q.z.toFixed(2)]),
      delay_ms: +p.delay.toFixed(4), length_cm: +p.len.toFixed(3), direct_cm: +p.direct.toFixed(3),
      db: p.db.map((x) => +x.toFixed(3)), dir_rel_db: p.dirRel.map((x) => +x.toFixed(3)),
      through_absorbers: p.crossed.map((o) => o.name),
    })),
  });

  // ------------------------------------------------------------------ surface maps
  // Direct incident level from the chosen speakers on every surface, band b (or -1 = all bands).
  // Returns [{plane, kind, w, h, cols, rows, cell, val: Float32Array (dB, NaN outside), origin info}]
  SIM.surfaceMaps = (sc, speakers, b, cell) => {
    cell = cell || 5;
    const srcs = speakers.map((s) => ({ s, S: M.source(s), dir: SIM.directivity(s) }));
    const level = (Q, nrm, plane) => {
      let e = 0;
      for (const { s, S, dir } of srcs) {
        if (G.dist3(S, Q) < 1) continue;
        let v, r, arrive, dz = null;
        if (front(S, plane, sc.H) && !legBlocked(S, Q, null, plane, sc)) {
          v = { x: Q.x - S.x, y: Q.y - S.y, z: Q.z - S.z };
          r = Math.hypot(v.x, v.y, v.z);
          arrive = v;
        } else {
          // In the shadow: with diffraction on, take the shortest way round an edge.
          if (!sc.diffraction) continue;
          const d = SIM.diffractLeg(S, Q, null, plane, sc);
          if (!d || !front(d.P, plane, sc.H)) continue;
          v = { x: d.P.x - S.x, y: d.P.y - S.y, z: d.P.z - S.z };
          arrive = { x: Q.x - d.P.x, y: Q.y - d.P.y, z: Q.z - d.P.z };
          r = d.len;
          dz = d.dz;
        }
        const ra = Math.hypot(arrive.x, arrive.y, arrive.z) || 1;
        const cosI = Math.abs(arrive.x * nrm.x + arrive.y * nrm.y + arrive.z * nrm.z) / ra;
        const lb = (k) => SIM.dirDb(dir, s, v, k) - SIM.AIR[k] * r / 100 - (dz ? dz[k] : 0);
        let eb = 0;
        if (b < 0) { for (let k = 0; k < NB; k++) eb += Math.pow(10, lb(k) / 10); eb /= NB; }
        else eb = Math.pow(10, lb(b) / 10);
        e += (eb * cosI) / Math.pow(r / 100, 2);
      }
      return e;
    };
    const maps = [];
    for (const pl of sc.planes) {
      if (pl.kind === 'wall') {
        const cols = Math.max(1, Math.round(pl.len / cell)), rows = Math.max(1, Math.round(sc.H / cell));
        const val = new Float32Array(cols * rows);
        const t = G.norm(G.sub(pl.b, pl.a));
        const nrm = { x: pl.n.x, y: pl.n.y, z: 0 };
        for (let r = 0; r < rows; r++) {
          const z = sc.H - (r + 0.5) * (sc.H / rows);
          for (let c = 0; c < cols; c++) {
            const u = (c + 0.5) * (pl.len / cols);
            const Q = { x: pl.a.x + t.x * u, y: pl.a.y + t.y * u, z };
            const hole = pl.holes && pl.holes.find((h) => u >= h.u0 && u <= h.u1 && z >= h.z0 && z <= h.z1);
            if (hole) {
              // Inside a window or door: show what reaches the glass or leaf at the back of the recess.
              const dd = hole.inf.depth;
              val[r * cols + c] = hole.pane ? db(level({ x: Q.x - pl.n.x * dd, y: Q.y - pl.n.y * dd, z }, nrm, hole.pane)) : NaN;
              continue;
            }
            val[r * cols + c] = db(level(Q, nrm, pl));
          }
        }
        maps.push({ plane: pl, kind: 'wall', w: pl.len, h: sc.H, cols, rows, val });
      } else if (pl.kind === 'floor' || pl.kind === 'ceiling') {
        const bb = G.bbox(sc.V);
        const cols = Math.max(1, Math.round(bb.w / cell)), rows = Math.max(1, Math.round(bb.h / cell));
        const val = new Float32Array(cols * rows);
        const nrm = { x: 0, y: 0, z: 1 };
        for (let r = 0; r < rows; r++) {
          const y = bb.y1 - (r + 0.5) * (bb.h / rows);
          for (let c = 0; c < cols; c++) {
            const x = bb.x0 + (c + 0.5) * (bb.w / cols);
            const Q = { x, y, z: pl.z };
            val[r * cols + c] = G.pointInPoly(Q, sc.V) ? db(level(Q, nrm, pl)) : NaN;
          }
        }
        maps.push({ plane: pl, kind: pl.kind, w: bb.w, h: bb.h, cols, rows, val, bb });
      }
    }
    return maps;
  };

  // ------------------------------------------------------------------ reverberation (statistical)
  // Surfaces covered by absorbers are replaced by the absorber's exposed faces.
  SIM.roomStats = (sc) => {
    const { V, H, n } = sc;
    const areaFloor = Math.abs(G.area(V)) / 1e4; // m²
    const vol = areaFloor * H / 100;             // m³
    const wallArea = sc.planes.filter((p) => p.kind === 'wall').map((p) => (p.len * H) / 1e4);
    let floorArea = areaFloor, ceilArea = areaFloor;
    const abs = [];
    const near = 3; // cm: a face this close to a wall/floor/ceiling covers it
    for (const ab of sc.absorbers) {
      const o = ab.o, fp = ab.poly, hgt = ab.z1 - ab.z0;
      let exposed = 0;
      for (let i = 0; i < fp.length; i++) {
        const p = fp[i], q = fp[(i + 1) % fp.length], len = G.dist(p, q) / 100;
        const m = G.mid(p, q);
        let wi = -1;
        for (let j = 0; j < n; j++) if (G.distSeg(m, V[j], V[(j + 1) % n]) <= near) { wi = j; break; }
        if (wi >= 0) wallArea[wi] = Math.max(0, wallArea[wi] - (len * hgt) / 100);
        else exposed += (len * hgt) / 100;
      }
      const top = Math.abs(G.area(fp)) / 1e4;
      if (ab.z0 <= near) floorArea = Math.max(0, floorArea - top); else exposed += top;
      if (ab.z1 >= H - near) ceilArea = Math.max(0, ceilArea - top); else exposed += top;
      abs.push({ o, area: exposed, alpha: ab.alpha, thickness: o.type === 'rug' ? null : SIM.thickness(o) });
    }
    const surfaces = [];
    // Openings: the wall loses the opening's area; the glass / door leaf and the reveals are added below.
    for (const h of sc.openings || []) wallArea[h.inf.i] = Math.max(0, wallArea[h.inf.i] - ((h.u1 - h.u0) * (h.z1 - h.z0)) / 1e4);
    sc.planes.forEach((p) => {
      if (p.kind === 'pane') surfaces.push({ name: p.name, area: (p.len * (p.z1 - p.z0)) / 1e4, alpha: p.alpha, plane: p });
      else if (p.kind === 'reveal') surfaces.push({ name: p.name, area: p.area / 1e4, alpha: p.alpha, plane: p });
      else if (p.kind === 'wall') surfaces.push({ name: p.name, area: wallArea[p.i], alpha: p.alpha, plane: p });
      else if (p.kind === 'floor') surfaces.push({ name: 'Floor', area: floorArea, alpha: p.alpha, plane: p });
      else if (p.kind === 'ceiling') surfaces.push({ name: 'Ceiling', area: ceilArea, alpha: p.alpha, plane: p });
    });
    // An open door absorbs everything that goes through it.
    for (const h of sc.openings || []) {
      if (!h.pane) surfaces.push({ name: h.o.name + ' (open)', area: ((h.u1 - h.u0) * (h.z1 - h.z0)) / 1e4, alpha: SIM.BANDS.map(() => 1), plane: null, open: true });
    }
    const S = surfaces.reduce((t, s) => t + s.area, 0) + abs.reduce((t, a) => t + a.area, 0);
    const bands = SIM.BANDS.map((f, b) => {
      let A = 0;
      for (const s of surfaces) A += s.area * s.alpha[b];
      for (const a of abs) A += a.area * a.alpha[b];
      const m = SIM.AIR[b] / 4.343; // energy attenuation, 1/m
      const am = Math.min(0.99, A / S);
      return {
        f, A, alpha: am,
        sabine: (0.161 * vol) / (A + 4 * m * vol),
        eyring: (0.161 * vol) / (-S * Math.log(1 - am) + 4 * m * vol),
      };
    });
    // EBU Tech 3276 reference for listening rooms: Tm = 0.25 (V / 100 m³)^(1/3) s, ±0.05 s from 200 Hz to 4 kHz.
    const tm = 0.25 * Math.cbrt(vol / 100);
    return { vol, S, floorArea: areaFloor, surfaces, absorbers: abs, bands, tm };
  };
})((window.RA = window.RA || {}));
