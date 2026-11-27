// Application: state, interaction, panels, files.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model, A = RA.analysis, R = RA.render;
  const $ = (s, el) => (el || document).querySelector(s);
  const svg = $('#canvas'), viewEl = $('#view');
  const LS_KEY = 'roomplanner.project.v1';
  const fmt = R.fmt;

  const S = (RA.state = {
    project: null, sel: null, selVertex: -1, tool: 'select', shapeMode: 'rect',
    view: { cx: 200, cy: 150, k: 2 }, W: 800, H: 600,
    drag: null, hover: null, preview: { tool: null, pts: [], mouse: null }, snap: null, hl: null,
    an: null, stack: [], idx: -1, space: false, tab: 'object', dirty: true, rebuild: true,
  });

  // ------------------------------------------------------------------ tools
  const ic = (body) => `<svg viewBox="0 0 28 28" fill="none" stroke="#3a3a3a" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
  const TOOLS = [
    { id: 'select', label: 'Move', key: 'v', icon: ic('<path d="M8 4v18l4.6-4.4 3.4 7.2 3-1.4-3.4-7.1H22z" fill="#fff"/>'),
      hint: 'Click to select, drag to move. Drag empty space to pan, scroll to zoom. Hold Shift while dragging to move straight sideways or up/down. Round handle rotates (Shift: 15° steps). Alt places freely.' },
    { id: 'window', label: 'Window', key: 'i', icon: ic('<path d="M3 9h22" stroke-width="2.4"/><rect x="8" y="9" width="12" height="6" fill="#eaf2fb" stroke="#3d6aa3"/><path d="M8 13.6h12" stroke="#3d6aa3"/>'),
      hint: 'Click on a wall to put a window (opening with a recess and glass) into it; drag it along the wall. Set width, height, sill height and recess depth in the properties.' },
    { id: 'door', label: 'Door', key: 'r', icon: ic('<path d="M3 9h5M20 9h5" stroke-width="2.4"/><path d="M8 9v12" stroke="#8a6d4b" stroke-width="1.8"/><path d="M8 21a12 12 0 0 0 12-12" stroke-dasharray="2 2"/>'),
      hint: 'Click on a wall to put a door opening into it; drag it along the wall. Closed doors reflect like wood; tick Open to let sound leave the room there.' },
    { sep: true },
    { id: 'speaker', label: 'Speaker', key: 's', icon: ic('<rect x="8" y="3.5" width="12" height="21" rx="1.5" fill="#f1efe8"/><circle cx="14" cy="9" r="2.2"/><circle cx="14" cy="17.5" r="4"/>'),
      hint: 'Click to place a speaker. It is aimed at the listener when one exists.' },
    { id: 'listener', label: 'Listener', key: 'l', icon: ic('<path d="M11 9.5 14 4l3 5.5z" fill="#534ab7" stroke="none"/><circle cx="14" cy="15" r="6.5" fill="#eeedfe" stroke="#534ab7"/><circle cx="14" cy="15" r="1.4" fill="#534ab7" stroke="none"/>'),
      hint: 'Click to place the listening position. Its z value is ear height.' },
    { id: 'desk', label: 'Desk', key: 'k', icon: ic('<rect x="3.5" y="8" width="21" height="12" fill="#f4eee6" stroke="#8a6d4b"/><path d="M3.5 17.5h21" stroke="#8a6d4b" stroke-width=".8"/>'),
      hint: 'Click to place a desk. Near a wall it snaps flush against it.' },
    { sep: true },
    { id: 'panel', label: 'Panel', key: 'p', icon: ic('<path d="M3 6h22" stroke-width="2.4"/><rect x="7" y="7.3" width="14" height="4.5" fill="#e1f5ee" stroke="#0f6e56"/>'),
      hint: 'Click near a wall to mount an absorber panel flush against it.' },
    { id: 'trap', label: 'Trap', key: 't', icon: ic('<path d="M5 24V5h19" stroke-width="2.4"/><path d="M6.3 6.3h9l-9 9z" fill="#faece7" stroke="#993c1d"/>'),
      hint: 'Click near a corner to fit a corner trap into it.' },
    { id: 'cloud', label: 'Cloud', key: 'c', icon: ic('<rect x="5" y="5" width="18" height="18" stroke-dasharray="3 2.2" fill="rgba(83,74,183,.06)"/>'),
      hint: 'Click to place a ceiling cloud. Set its bottom height in the properties.' },
    { id: 'rug', label: 'Rug', key: 'u', icon: ic('<rect x="3.5" y="7" width="21" height="14" fill="rgba(140,110,180,.1)" stroke="#9b8bbf" stroke-dasharray="2.4 2"/>'),
      hint: 'Click to place a rug (absorbs floor reflections).' },
    { id: 'shape', label: 'Shape', key: 'b', icon: ic('<rect x="4" y="7" width="13" height="10" fill="#efefef"/><ellipse cx="18.5" cy="17.5" rx="6" ry="5" fill="#e7eef8" stroke="#3d6aa3"/>'),
      hint: '' }, // see SHAPE_MODES
    { sep: true },
    { id: 'dim', label: 'Distance', key: 'd', icon: ic('<path d="M5 21 23 7"/><path d="M3.2 18.6l3.6 4.8M21.2 4.6l3.6 4.8"/><circle cx="5" cy="21" r="1.8" fill="#1565c0" stroke="none"/><circle cx="23" cy="7" r="1.8" fill="#1565c0" stroke="none"/>'),
      hint: 'Click two points to measure. Snaps to corners, sources and walls (and stays attached), and to the perpendicular foot on nearby lines. Shift: straight sideways or up/down, stopping at walls.' },
    { id: 'angle', label: 'Angle', key: 'a', icon: ic('<path d="M24 22H5L19 7"/><path d="M12 22a8 8 0 0 0-2.3-5.6" stroke="#007a3d"/><circle cx="5" cy="22" r="1.8" fill="#1565c0" stroke="none"/>'),
      hint: 'Click three points: first arm, vertex, second arm. Shift: straight sideways or up/down from the previous point.' },
  ];

  // The Shape tool draws one of these; the buttons float at the top of the drawing, B cycles through them.
  const SHAPE_MODES = [
    { id: 'rect', label: 'Rect', hint: 'Drag to draw a rectangle, or click for a default size. Pick a preset (screen, sofa, keyboard…) in the properties.' },
    { id: 'ellipse', label: 'Ellipse', hint: 'Drag to draw an ellipse, or click for a default size.' },
    { id: 'polygon', label: 'Polygon', hint: 'Click points to draw any outline. Click the first point, double-click or press Enter to finish. Shift: 45° steps. Esc cancels.' },
  ];
  const drawingPoly = () => S.tool === 'shape' && S.shapeMode === 'polygon';
  const toolOpts = document.createElement('div');
  toolOpts.id = 'toolopts';
  toolOpts.hidden = true;
  viewEl.appendChild(toolOpts);
  function renderToolOpts() {
    const el = toolOpts;
    el.hidden = S.tool !== 'shape';
    el.innerHTML = S.tool !== 'shape' ? '' : SHAPE_MODES.map((m) => `<button data-shapemode="${m.id}"${m.id === S.shapeMode ? ' class="on"' : ''}>${m.label}</button>`).join('');
    const t = TOOLS.find((x) => x.id === S.tool);
    $('#hint').textContent = S.tool === 'shape' ? SHAPE_MODES.find((m) => m.id === S.shapeMode).hint : t ? t.hint : '';
  }
  function setShapeMode(id) {
    S.shapeMode = id;
    S.preview = { tool: 'shape', mode: id, pts: [], mouse: S.preview.mouse };
    S.align = null;
    renderToolOpts();
    req();
  }
  toolOpts.addEventListener('click', (e) => {
    const b = e.target.closest('[data-shapemode]');
    if (b) setShapeMode(b.dataset.shapemode);
  });
  function buildToolbar() {
    $('#tools').innerHTML = TOOLS.map((t) =>
      t.sep ? '<div class="tsep"></div>' : `<button class="tool" data-tool="${t.id}" title="${t.label} (${t.key.toUpperCase()})">${t.icon}<span>${t.label}</span></button>`
    ).join('');
    $('#tools').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tool]');
      if (b) setTool(b.dataset.tool);
    });
  }
  function setTool(id) {
    S.tool = id;
    S.preview = { tool: id, mode: S.shapeMode, pts: [], mouse: null };
    S.snap = null;
    S.guide = null;
    S.align = null;
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === id));
    renderToolOpts();
    svg.style.cursor = id === 'select' ? 'default' : 'crosshair';
    req();
  }

  // ------------------------------------------------------------------ state helpers
  const P = () => S.project;
  const get = (id) => P().objects.find((o) => o.id === id);
  const selObj = () => (S.sel && S.sel !== 'room' ? get(S.sel) : null);
  function select(id) {
    if (S.sel !== id) { S.sel = id; S.selVertex = -1; S.rebuild = true; }
    if (id) {
      showTab('object');
      if (document.body.classList.contains('props-hidden')) setSideHidden('props', false);
    }
    changed();
  }
  function changed() { S.dirty = true; req(); }

  function commit() {
    const s = JSON.stringify(P());
    if (S.stack[S.idx] === s) return;
    S.stack = S.stack.slice(0, S.idx + 1);
    S.stack.push(s);
    if (S.stack.length > 300) S.stack.shift();
    S.idx = S.stack.length - 1;
    persist(s);
    updateUndo();
  }
  function persist(s) { try { localStorage.setItem(LS_KEY, s || JSON.stringify(P())); } catch (e) { /* storage unavailable */ } }
  function restore(s) {
    S.project = M.normalize(JSON.parse(s));
    if (S.sel && S.sel !== 'room' && !get(S.sel)) S.sel = null;
    S.rebuild = true;
    buildViewPane();
    persist(s);
    updateUndo();
    changed();
  }
  function undo() { if (S.idx > 0) { S.idx--; restore(S.stack[S.idx]); } }
  function redo() { if (S.idx < S.stack.length - 1) { S.idx++; restore(S.stack[S.idx]); } }
  function updateUndo() {
    $('[data-action=undo]').disabled = S.idx <= 0;
    $('[data-action=redo]').disabled = S.idx >= S.stack.length - 1;
  }
  function setProject(p, keepView) {
    S.project = M.normalize(p);
    S.sel = null; S.selVertex = -1; S.rebuild = true;
    buildViewPane();
    if (!keepView) fit();
    commit();
    changed();
  }

  // Derived constraints: speakers kept aimed, attached measurement points.
  function applyConstraints() {
    const p = P();
    const lis = p.objects.filter((o) => o.type === 'listener' && o.visible !== false);
    const target = lis.find((l) => l.id === p.settings.pair.l) || lis[0];
    for (const o of p.objects) {
      if (o.type === 'opening' && !M.openingInfo(p.room, o)) {
        // The wall moved: put the opening back into the nearest wall, at the same place along it.
        const r = openingSnap(o, M.local(o, 0, M.openingDepth(o) / 2));
        if (r) Object.assign(o, r);
      }
      if (o.type === 'speaker' && o.aim && target) M.aimAt(o, target);
      if (o.type === 'dim' || o.type === 'angle') {
        for (const key of ['a', 'b', 'c']) {
          const pt = o[key];
          if (!pt) continue;
          if (pt.ref) {
            const q = M.anchorPoint(p, pt.ref);
            if (q) { pt.x = q.x; pt.y = q.y; } else delete pt.ref;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ view transform
  const toWorld = (sx, sy) => ({ x: S.view.cx + (sx - S.W / 2) / S.view.k, y: S.view.cy - (sy - S.H / 2) / S.view.k });
  function evPos(e) {
    const r = svg.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    return { sx, sy, w: toWorld(sx, sy) };
  }
  function zoomAt(sx, sy, factor) {
    S.userView = true;
    const w = toWorld(sx, sy);
    const k = Math.min(80, Math.max(0.05, S.view.k * factor));
    S.view.k = k;
    S.view.cx = w.x - (sx - S.W / 2) / k;
    S.view.cy = w.y + (sy - S.H / 2) / k;
    req();
  }
  function fit() {
    const p = P();
    let pts = p.room.vertices.slice();
    for (const o of p.objects) if (M.isSolid(o) && o.visible !== false) pts.push(...M.footprint(o));
    if (p.settings.images && p.settings.refl && p.room.vertices.length > 2) {   // include mirror-image speakers
      const V = p.room.vertices;
      for (const r of A.compute(p).refl) {
        if (r.surface === 'wall') pts.push(...M.footprint(r.spk).map((q) => G.reflect(q, V[r.wall], V[(r.wall + 1) % V.length])));
      }
    }
    if (!pts.length) pts = [{ x: 0, y: 0 }, { x: 400, y: 300 }];
    const bb = G.bbox(pts);
    const pad = 70;
    S.view.k = Math.max(0.05, Math.min((S.W - pad * 2) / Math.max(bb.w, 10), (S.H - pad * 2 - 24) / Math.max(bb.h, 10)));
    S.view.cx = (bb.x0 + bb.x1) / 2;
    S.view.cy = (bb.y0 + bb.y1) / 2 - 12 / S.view.k;
    req();
  }

  // ------------------------------------------------------------------ snapping
  const gridStep = () => +P().settings.gridStep || 1;
  const roundTo = (v, s) => Math.round(v / s) * s;
  const gridSnap = (p) => ({ x: roundTo(p.x, gridStep()), y: roundTo(p.y, gridStep()) });

  // Snap a free point (room corners, measurement points).
  function snapPoint(w, opts, e) {
    opts = opts || {};
    if (e && e.altKey) return { p: { x: w.x, y: w.y }, kind: 'free' };
    const p = P(), k = S.view.k;
    let best = null, bd = 10 / k;
    const consider = (q, ref) => {
      const d = G.dist(q, w);
      if (d < bd) { bd = d; best = { p: { x: q.x, y: q.y }, ref, kind: 'anchor' }; }
    };
    p.room.vertices.forEach((q, i) => { if (opts.excludeVertex !== i) consider(q, { id: 'room', key: 'r' + i }); });
    if (!opts.noObjects) {
      for (const o of p.objects) {
        if (o.visible === false || o.id === opts.exclude || !M.isSolid(o)) continue;
        for (const a of M.anchors(o, p)) consider(a.p, { id: o.id, key: a.key });
      }
    }
    if (best) return best;
    const V = p.room.vertices;
    if (V.length >= 2 && !opts.noWalls) {
      for (let i = 0; i < V.length; i++) {
        if (opts.excludeVertex === i || opts.excludeVertex === (i + 1) % V.length) continue;
        const a = V[i], b = V[(i + 1) % V.length];
        const pr = G.project(w, a, b);
        if (pr.t < 0 || pr.t > 1 || G.dist(pr.p, w) > 8 / k) continue;
        const q = { x: pr.p.x, y: pr.p.y };
        if (p.settings.snapGrid) {
          if (Math.abs(a.x - b.x) < 1e-6) q.y = roundTo(q.y, gridStep());
          else if (Math.abs(a.y - b.y) < 1e-6) q.x = roundTo(q.x, gridStep());
        }
        return { p: q, kind: 'wall' };
      }
    }
    return { p: p.settings.snapGrid ? gridSnap(w) : { x: w.x, y: w.y }, kind: 'grid' };
  }

  // Wall / corner snapping for mountable objects.
  function wallSnap(o, c) {
    const room = P().room, V = room.vertices;
    if (V.length < 3) return null;
    const thr = 18 / S.view.k;
    if (o.type === 'trap') {
      for (let i = 0; i < V.length; i++) {
        const pl = M.cornerPlacement(room, i, o);
        if (pl && G.dist(pl, c) < Math.max(thr * 1.5, Math.min(o.w, o.d) * 0.7)) return pl;
      }
    }
    const N = G.inwardNormals(V);
    let best = null;
    for (let i = 0; i < V.length; i++) {
      const a = V[i], b = V[(i + 1) % V.length];
      const pr = G.project(c, a, b);
      if (pr.t < 0 || pr.t > 1) continue;
      const gap = G.dot(G.sub(c, a), N[i]) - o.d / 2;
      if (gap > -o.d && Math.abs(gap) < thr && (!best || Math.abs(gap) < best.g)) best = { g: Math.abs(gap), i, t: pr.t };
    }
    return best ? M.wallPlacement(room, best.i, best.t, o) : null;
  }
  // Wall the object currently sits flush against (back face on the wall, facing into the room).
  function mountedWall(o) {
    const V = P().room.vertices;
    if (V.length < 3) return null;
    const N = G.inwardNormals(V);
    for (let i = 0; i < V.length; i++) {
      const a = V[i], b = V[(i + 1) % V.length];
      const pr = G.project(o, a, b);
      if (pr.t < 0 || pr.t > 1) continue;
      const facing = Math.abs(G.signedAngle(N[i], G.dir(o.yaw))) < 1;
      if (facing && Math.abs(G.dot(G.sub(o, a), N[i]) - o.d / 2) < 0.5) return { i, t: pr.t };
    }
    return null;
  }
  const MOUNTABLE = new Set(['panel', 'trap', 'desk', 'box', 'shape']);
  // Openings always sit in a wall: the nearest one, by the point c (their position on the wall face).
  function openingSnap(o, c) {
    const room = P().room, V = room.vertices;
    if (V.length < 3) return null;
    let best = null;
    for (let i = 0; i < V.length; i++) {
      const a = V[i], b = V[(i + 1) % V.length];
      const pr = G.project(c, a, b);
      const t = Math.max(0, Math.min(1, pr.t));
      const d = G.dist(c, G.add(a, G.mul(G.sub(b, a), t)));
      if (!best || d < best.d) best = { d, i, t };
    }
    return best ? M.openingPlacement(room, best.i, best.t, o) : null;
  }

  // lock: 'x' or 'y' keeps that coordinate exactly as given (straight dragging).
  function moveObject(o, c, e, lock) {
    const st = P().settings;
    const free = e && e.altKey;
    const p = st.snapGrid && !free ? gridSnap(c) : { x: c.x, y: c.y };
    if (lock) p[lock] = c[lock];
    if (o.type === 'opening') { const r = openingSnap(o, p); if (r) Object.assign(o, r); else { o.x = p.x; o.y = p.y; } return; }
    o.x = p.x; o.y = p.y;
    if (st.snapWalls && !free && MOUNTABLE.has(o.type)) {
      const r = wallSnap(o, p);
      if (r && (!lock || Math.abs(r[lock] - c[lock]) < 0.01)) Object.assign(o, r);
    }
  }

  // Shift while dragging: constrain to purely horizontal or vertical movement from the start.
  function straight(d, w, e) {
    if (!e.shiftKey || !d.start || !d.base) { S.guide = null; return null; }
    const dx = w.x - d.start.x, dy = w.y - d.start.y;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    S.guide = { p: d.base, horiz };
    return {
      p: horiz ? { x: d.base.x + dx, y: d.base.y } : { x: d.base.x, y: d.base.y + dy },
      lock: horiz ? 'y' : 'x',
      delta: horiz ? { x: dx, y: 0 } : { x: 0, y: dy },
    };
  }
  const snapFree = (p, lock, e) => {
    if (!P().settings.snapGrid || e.altKey) return p;
    const q = gridSnap(p);
    q[lock] = p[lock];
    return q;
  };
  // Line a point up with other points: when the cursor is within 8 px of another point's x (or y),
  // take that exact x (or y). Neighbours win ties. Sets S.align for the dashed guides.
  // axes: which coordinates may change ('xy', or only 'x' / 'y' when the other one is locked).
  function alignTo(p, cursor, others, e, axes, neighbours) {
    S.align = null;
    if (e.altKey || !others.length) return p;
    const tol = 8 / S.view.k, out = { x: p.x, y: p.y }, guides = [];
    for (const ax of ['x', 'y']) {
      if (!axes.includes(ax)) continue;
      let best = null, bd = tol;
      for (const q of others) {
        const d = Math.abs(q[ax] - cursor[ax]) * (neighbours && neighbours.includes(q) ? 0.6 : 1);
        if (d < bd) { bd = d; best = q; }
      }
      if (best) { out[ax] = best[ax]; guides.push({ from: best, ax }); }
    }
    if (guides.length) S.align = guides.map((g) => ({ from: g.from, to: out, ax: g.ax }));
    return out;
  }
  // Snapping for a point being drawn with the Shape tool in polygon mode.
  function polyDrawSnap(w, e) {
    const pts = S.preview.pts;
    let sp = snapPoint(w, {}, e);
    S.align = null;
    if (e.shiftKey && pts.length) return { p: constrain45(pts[pts.length - 1], sp.p), kind: 'grid' };
    if (sp.kind === 'grid' || sp.kind === 'free') sp = { p: alignTo(sp.p, w, pts, e, 'xy', pts.length ? [pts[pts.length - 1], pts[0]] : []), kind: sp.kind };
    return sp;
  }

  // ------------------------------------------------------------------ hit testing
  const HIT_ORDER = ['listener', 'speaker', 'dim', 'angle', 'opening', 'trap', 'panel', 'shape', 'box', 'desk', 'rug', 'cloud'];
  function hitObj(o, w, tol) {
    const p = P();
    if (o.type === 'dim') return G.distSeg(w, M.resolvePt(p, o.a), M.resolvePt(p, o.b)) < tol;
    if (o.type === 'angle') {
      const a = M.resolvePt(p, o.a), b = M.resolvePt(p, o.b), c = M.resolvePt(p, o.c);
      return G.distSeg(w, a, b) < tol || G.distSeg(w, b, c) < tol;
    }
    if (o.type === 'listener') return G.dist(w, o) <= Math.max(o.r, 6 / S.view.k) + tol;
    const fp = M.footprint(o);
    if (o.type === 'cloud' || o.type === 'rug') return G.distPolyEdge(w, fp) < tol * 1.5 || (S.sel === o.id && G.pointInPoly(w, fp));
    return G.pointInPoly(w, fp) || G.distPolyEdge(w, fp) < tol;
  }
  function hitTest(w) {
    const tol = 6 / S.view.k;
    const objs = P().objects.filter((o) => o.visible !== false);
    // Selected object first so overlapping things stay grabbable.
    const so = selObj();
    if (so && so.visible !== false && hitObj(so, w, tol)) return so;
    for (const t of HIT_ORDER) {
      const list = objs.filter((o) => o.type === t);
      for (let i = list.length - 1; i >= 0; i--) if (hitObj(list[i], w, tol)) return list[i];
    }
    return null;
  }
  function hitRoom(w) {
    const V = P().room.vertices;
    for (let i = 0; i < V.length; i++) if (G.distSeg(w, V[i], V[(i + 1) % V.length]) < 7 / S.view.k) return true;
    return false;
  }

  // ------------------------------------------------------------------ pointer
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('pointerdown', (e) => {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
    const { sx, sy, w } = evPos(e);
    if (e.button === 1 || e.button === 2 || S.space) { startPan(sx, sy); return; }
    if (e.button !== 0) return;
    if (S.tool === 'select') return selectDown(e, w, sx, sy);
    if (drawingPoly()) return polyClick(e, w);
    if (S.tool === 'shape') {
      const sp = snapPoint(w, {}, e);
      S.preview.rect = sp.p;
      S.preview.mouse = sp.p;
      S.drag = { kind: 'rect', start: sp.p, sx, sy };
      return;
    }
    if (S.tool === 'dim' || S.tool === 'angle') return measureClick(e, w);
    if (S.tool === 'window' || S.tool === 'door') return placeObject('opening', e, w, S.tool);
    placeObject(S.tool, e, w);
  });

  function startPan(sx, sy) {
    S.drag = { kind: 'pan', sx, sy, cx0: S.view.cx, cy0: S.view.cy };
    S.userView = true;
    svg.style.cursor = 'grabbing';
  }

  function selectDown(e, w, sx, sy) {
    const k = S.view.k, p = P();
    const so = selObj();
    const free = so && !so.locked;
    if (free && M.hasYaw(so) && so.visible !== false && G.dist(R.rotHandle(so, k), w) < 9 / k) {
      S.drag = { kind: 'rotate', id: so.id };
      return;
    }
    if (S.sel === 'room') {
      const V = p.room.vertices;
      for (let i = 0; i < V.length; i++) {
        if (G.dist(V[i], w) < 8 / k) { S.selVertex = i; S.drag = { kind: 'vertex', i, start: w, base: { x: V[i].x, y: V[i].y } }; S.rebuild = true; changed(); return; }
      }
      for (let i = 0; i < V.length; i++) {
        const m = G.mid(V[i], V[(i + 1) % V.length]);
        if (G.dist(m, w) < 7 / k) {
          V.splice(i + 1, 0, { x: m.x, y: m.y });
          p.room.wallNames.splice(i + 1, 0, '');
          p.room.wallMats.splice(i + 1, 0, p.room.wallMats[i] || ''); // the new wall is part of the one it splits
          S.selVertex = i + 1;
          S.drag = { kind: 'vertex', i: i + 1, moved: true, start: w, base: { x: m.x, y: m.y } };
          S.rebuild = true;
          changed();
          return;
        }
      }
    }
    if (free && M.isPolyShape(so) && so.visible !== false) {
      const Wp = M.footprint(so);
      for (let i = 0; i < Wp.length; i++) {
        if (G.dist(Wp[i], w) < 8 / k) {
          S.selVertex = i; S.rebuild = true;
          S.drag = { kind: 'svertex', id: so.id, i, start: w, base: { x: Wp[i].x, y: Wp[i].y } };
          changed();
          return;
        }
      }
      for (let i = 0; i < Wp.length; i++) {
        const m = G.mid(Wp[i], Wp[(i + 1) % Wp.length]);
        if (G.dist(m, w) < 7 / k) {
          Wp.splice(i + 1, 0, m);
          M.setShapeVertices(so, Wp);
          S.selVertex = i + 1; S.rebuild = true;
          S.drag = { kind: 'svertex', id: so.id, i: i + 1, moved: true, start: w, base: { x: m.x, y: m.y } };
          changed();
          return;
        }
      }
    }
    if (free && (so.type === 'dim' || so.type === 'angle')) {
      for (const key of ['a', 'b', 'c']) {
        if (so[key] && G.dist(M.resolvePt(p, so[key]), w) < 8 / k) { const b = M.resolvePt(p, so[key]); S.drag = { kind: 'pt', id: so.id, key, start: w, base: b }; return; }
      }
    }
    const hit = hitTest(w);
    if (hit) {
      if (hit.id === S.sel && S.selVertex >= 0) { S.selVertex = -1; S.rebuild = true; }
      select(hit.id);
      if (hit.locked) return;   // locked: select only
      if (hit.type === 'dim' || hit.type === 'angle') {
        S.drag = { kind: 'movePts', id: hit.id, start: w, base: w, orig: JSON.parse(JSON.stringify({ a: hit.a, b: hit.b, c: hit.c })) };
      } else {
        S.drag = { kind: 'move', id: hit.id, off: { x: hit.x - w.x, y: hit.y - w.y }, start: w, base: { x: hit.x, y: hit.y } };
      }
      svg.style.cursor = 'move';
      return;
    }
    if (hitRoom(w)) { select('room'); return; }
    if (S.sel) select(null);
    startPan(sx, sy);
  }

  function polyClick(e, w) {
    const pv = S.preview;
    const sp = polyDrawSnap(w, e);
    if (pv.pts.length >= 3 && G.dist(sp.p, pv.pts[0]) * S.view.k < 10) return closePoly();
    const last = pv.pts[pv.pts.length - 1];
    if (last && G.dist(last, sp.p) < 1e-6) return;
    pv.pts.push(sp.p);
    req();
  }
  function constrain45(from, to) {
    const d = G.sub(to, from), L = G.len(d);
    const a = Math.round(G.angleOf(d) / 45) * 45;
    const q = G.add(from, G.mul(G.dir(a), L));
    return P().settings.snapGrid && a % 90 === 0 ? gridSnap(q) : q;
  }
  function closePoly() {
    const pts = S.preview.pts;
    if (pts.length < 3) return;
    const bb = G.bbox(pts);
    const c = { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 };
    // yaw 90: local u = +x, v = +y
    const o = M.create(P(), 'shape', { shape: 'polygon', x: c.x, y: c.y, yaw: 90, w: bb.w, d: bb.h, pts: pts.map((p) => ({ u: p.x - c.x, v: p.y - c.y })) });
    P().objects.push(o);
    S.preview.pts = [];
    commit();
    S.sel = o.id; S.selVertex = -1; S.rebuild = true;
    showTab('object');
    changed();
  }

  // Line segments measurements can snap to: walls, object outlines, other measurements.
  function snapSegments(excludeId) {
    const p = P(), segs = [];
    const V = p.room.vertices;
    for (let i = 0; i < V.length && V.length >= 2; i++) segs.push([V[i], V[(i + 1) % V.length]]);
    for (const o of p.objects) {
      if (o.visible === false || o.id === excludeId) continue;
      if (o.type === 'dim') { segs.push([M.resolvePt(p, o.a), M.resolvePt(p, o.b)]); continue; }
      if (o.type === 'angle') { const b = M.resolvePt(p, o.b); segs.push([b, M.resolvePt(p, o.a)], [b, M.resolvePt(p, o.c)]); continue; }
      if (o.type === 'listener' || (o.type === 'shape' && o.shape !== 'rect' && o.shape !== 'polygon')) continue;
      const fp = M.footprint(o);
      for (let i = 0; i < fp.length; i++) segs.push([fp[i], fp[(i + 1) % fp.length]]);
    }
    return segs;
  }

  // Snapping for measurement points. `from` is the point measured from (previous click / other end).
  // Shift: straight horizontal / vertical from `from`, stopping on lines it crosses.
  // Otherwise: anchors, the foot of the perpendicular from `from` onto a nearby line, walls, grid.
  function measureSnap(w, from, e, excludeId) {
    S.guide = null;
    if (e.altKey) return { p: { x: w.x, y: w.y }, kind: 'free' };
    const k = S.view.k;
    if (from && e.shiftKey) {
      const horiz = Math.abs(w.x - from.x) >= Math.abs(w.y - from.y);
      const q = horiz ? { x: w.x, y: from.y } : { x: from.x, y: w.y };
      S.guide = { p: from, horiz };
      const far = horiz ? { x: from.x + 1, y: from.y } : { x: from.x, y: from.y + 1 };
      let best = null, bd = 12 / k;
      for (const [a, b] of snapSegments(excludeId)) {
        const h = G.segSeg(from, far, a, b);
        if (!h || h.u < -1e-6 || h.u > 1 + 1e-6) continue;
        const d = G.dist(h.p, q);
        if (d < bd) { bd = d; best = { p: h.p, kind: 'hit' }; }
      }
      if (best) return best;
      return { p: snapFree(q, horiz ? 'y' : 'x', e), kind: 'grid' };
    }
    const base = snapPoint(w, { exclude: excludeId }, e);
    if (from) {
      const dAnchor = base.kind === 'anchor' ? G.dist(base.p, w) : Infinity;
      let best = null, bd = Math.min(14 / k, dAnchor);
      for (const [a, b] of snapSegments(excludeId)) {
        const pr = G.project(from, a, b);
        if (pr.t < -1e-6 || pr.t > 1 + 1e-6 || G.dist(pr.p, from) < 1e-6) continue;
        const d = G.dist(pr.p, w);
        if (d < bd) { bd = d; best = { p: pr.p, kind: 'perp', a, b, from }; }
      }
      if (best) return best;
    }
    return base;
  }

  function measureClick(e, w) {
    const pv = S.preview;
    const sp = measureSnap(w, pv.pts[pv.pts.length - 1], e);
    S.guide = null;
    const pt = { x: sp.p.x, y: sp.p.y };
    if (sp.ref) pt.ref = sp.ref;
    pv.pts.push(pt);
    const need = S.tool === 'dim' ? 2 : 3;
    if (pv.pts.length >= need) {
      const o = M.create(P(), S.tool, {});
      o.a = pv.pts[0]; o.b = pv.pts[1];
      if (need === 3) o.c = pv.pts[2];
      P().objects.push(o);
      pv.pts = [];
      commit();
      S.sel = o.id; S.rebuild = true;
      changed();
    }
    req();
  }

  function placeObject(type, e, w, kind) {
    const p = P();
    const o = type === 'opening'
      ? M.create(p, type, Object.assign({ x: w.x, y: w.y, kind, name: M.uniqueName(p, kind === 'door' ? 'Door' : 'Window') }, M.OPENING_DEFAULTS[kind]))
      : M.create(p, type, { x: w.x, y: w.y });
    const lis = p.objects.find((x) => x.type === 'listener' && x.visible !== false);
    if (type === 'speaker' && lis) o.yaw = G.normDeg(G.angleOf(G.sub(lis, w)));
    if (type === 'listener') {
      const sp = p.objects.filter((x) => x.type === 'speaker');
      if (sp.length) {
        const c = sp.map(M.source).reduce((a, b) => G.add(a, b), { x: 0, y: 0 });
        o.yaw = G.normDeg(G.angleOf(G.sub(G.mul(c, 1 / sp.length), w)));
      }
    }
    if (type === 'cloud') o.z = Math.max(0, p.room.height - o.h - 10);
    moveObject(o, { x: w.x, y: w.y }, e);
    p.objects.push(o);
    S.sel = o.id; S.selVertex = -1; S.rebuild = true;
    S.drag = { kind: 'move', id: o.id, off: { x: o.x - w.x, y: o.y - w.y }, moved: true, start: w, base: { x: o.x, y: o.y } };
    showTab('object');
    changed();
  }

  svg.addEventListener('pointermove', (e) => {
    const { sx, sy, w } = evPos(e);
    S.mouse = w;
    $('#coords').textContent = `x ${fmt(w.x)}   y ${fmt(w.y)} cm`;
    const d = S.drag, k = S.view.k, p = P();
    if (d) {
      d.moved = true;
      if (d.kind === 'rect') {
        S.preview.mouse = snapPoint(w, {}, e).p;
        req();
        return;
      }
      if (d.kind === 'pan') {
        S.view.cx = d.cx0 - (sx - d.sx) / k;
        S.view.cy = d.cy0 + (sy - d.sy) / k;
        req();
        return;
      }
      if (d.kind === 'move') {
        const o = get(d.id);
        const st = straight(d, w, e);
        if (o) { if (st) moveObject(o, st.p, e, st.lock); else moveObject(o, { x: w.x + d.off.x, y: w.y + d.off.y }, e); }
      } else if (d.kind === 'rotate') {
        const o = get(d.id);
        if (o) {
          const pivot = o.type === 'speaker' ? M.source(o) : { x: o.x, y: o.y };
          let a = G.angleOf(G.sub(w, pivot));
          if (e.shiftKey) a = Math.round(a / 15) * 15;
          else if (!e.altKey) a = Math.round(a);
          a = G.normDeg(a);
          if (o.type === 'speaker') {
            o.aim = false;
            const F = G.dir(a);
            o.yaw = a;
            o.x = pivot.x - F.x * (o.d / 2);
            o.y = pivot.y - F.y * (o.d / 2);
          } else o.yaw = a;
        }
      } else if (d.kind === 'vertex') {
        const V = p.room.vertices, n = V.length;
        const others = V.filter((_, j) => j !== d.i), nb = [V[(d.i - 1 + n) % n], V[(d.i + 1) % n]];
        const st = straight(d, w, e);
        if (st) {
          S.snap = null;
          V[d.i] = alignTo(snapFree(st.p, st.lock, e), w, others, e, st.lock === 'y' ? 'x' : 'y', nb);
        } else {
          const sp = snapPoint(w, { excludeVertex: d.i, noWalls: true }, e);
          S.snap = sp.kind === 'anchor' ? sp : null;
          V[d.i] = sp.kind === 'anchor' ? { x: sp.p.x, y: sp.p.y } : alignTo({ x: sp.p.x, y: sp.p.y }, w, others, e, 'xy', nb);
          if (sp.kind === 'anchor') S.align = null;
        }
      } else if (d.kind === 'svertex') {
        const o = get(d.id);
        const st = straight(d, w, e);
        let q;
        const Wp0 = o ? M.footprint(o) : [], n = Wp0.length;
        const others = Wp0.filter((_, j) => j !== d.i), nb = n ? [Wp0[(d.i - 1 + n) % n], Wp0[(d.i + 1) % n]] : [];
        if (st) { S.snap = null; q = alignTo(snapFree(st.p, st.lock, e), w, others, e, st.lock === 'y' ? 'x' : 'y', nb); }
        else {
          const sp = snapPoint(w, { exclude: d.id }, e);
          S.snap = sp.kind === 'grid' || sp.kind === 'free' ? null : sp;
          q = sp.kind === 'grid' || sp.kind === 'free' ? alignTo(sp.p, w, others, e, 'xy', nb) : (S.align = null, sp.p);
        }
        if (o) { const Wp = M.footprint(o); Wp[d.i] = q; M.setShapeVertices(o, Wp); }
      } else if (d.kind === 'pt') {
        const o = get(d.id);
        // Measure relative to the other end (dims) or the vertex (angle arms).
        const otherKey = o.type === 'dim' ? (d.key === 'a' ? 'b' : 'a') : d.key === 'b' ? null : 'b';
        const from = otherKey ? M.resolvePt(p, o[otherKey]) : null;
        let sp;
        if (!from) {
          const st = straight(d, w, e);
          sp = st ? { p: snapFree(st.p, st.lock, e), kind: 'grid' } : snapPoint(w, { exclude: d.id }, e);
        } else sp = measureSnap(w, from, e, d.id);
        S.snap = sp.kind === 'grid' || sp.kind === 'free' ? null : sp;
        o[d.key] = { x: sp.p.x, y: sp.p.y };
        if (sp.ref) o[d.key].ref = sp.ref;
      } else if (d.kind === 'movePts') {
        const o = get(d.id);
        const st = straight(d, w, e);
        let dl = st ? st.delta : G.sub(w, d.start);
        if (p.settings.snapGrid && !e.altKey) dl = st ? snapFree(dl, st.lock, e) : gridSnap(dl);
        for (const key of ['a', 'b', 'c']) if (d.orig[key]) o[key] = { x: d.orig[key].x + dl.x, y: d.orig[key].y + dl.y };
      }
      changed();
      return;
    }
    // Hover feedback
    if (S.tool === 'select') {
      const so = selObj();
      let cur = 'default';
      if (so && M.hasYaw(so) && G.dist(R.rotHandle(so, k), w) < 9 / k) cur = 'crosshair';
      const h = hitTest(w);
      const hv = h ? h.id : hitRoom(w) ? 'room' : null;
      if (h) cur = cur === 'default' ? 'move' : cur;
      else if (hv === 'room') cur = 'pointer';
      if (S.sel === 'room' && p.room.vertices.some((v) => G.dist(v, w) < 8 / k)) cur = 'move';
      svg.style.cursor = S.space ? 'grab' : cur;
      if (hv !== S.hover) { S.hover = hv; req(); }
    } else if (S.tool === 'dim' || S.tool === 'angle') {
      const pts = S.preview.pts;
      const sp = measureSnap(w, pts[pts.length - 1], e);
      S.snap = sp.kind === 'grid' || sp.kind === 'free' ? null : sp;
      S.preview.mouse = sp.p;
      req();
    } else if (S.tool === 'shape') {
      const sp = drawingPoly() ? polyDrawSnap(w, e) : snapPoint(w, {}, e);
      S.snap = sp.kind === 'grid' || sp.kind === 'free' ? null : sp;
      S.preview.mouse = sp.p;
      req();
    }
  });

  const endDrag = () => {
    const d = S.drag;
    S.drag = null;
    S.guide = null;
    S.align = null;
    if (d && d.kind === 'rect') { finishRect(d); return; }
    S.snap = S.tool === 'select' ? null : S.snap;
    if (d && d.moved && d.kind !== 'pan') commit();
    if (S.tool === 'select') svg.style.cursor = 'default';
    req();
  };
  function finishRect(d) {
    const a = d.start, b = S.preview.mouse || a;
    S.preview.rect = null;
    let o;
    if (Math.abs(b.x - a.x) * S.view.k < 6 || Math.abs(b.y - a.y) * S.view.k < 6) {
      o = M.create(P(), 'shape', { x: a.x, y: a.y, shape: S.shapeMode });
      moveObject(o, a, {});
    } else {
      o = M.create(P(), 'shape', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, yaw: 90, w: Math.abs(b.x - a.x), d: Math.abs(b.y - a.y), shape: S.shapeMode });
    }
    P().objects.push(o);
    commit();
    S.sel = o.id; S.selVertex = -1; S.rebuild = true;
    showTab('object');
    changed();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('pointerleave', () => { if (S.hover) { S.hover = null; req(); } });
  svg.addEventListener('dblclick', (e) => {
    if (drawingPoly() && S.preview.pts.length >= 3) closePoly();
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const { sx, sy } = evPos(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(sx, sy, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });

  $('#zoombtns').addEventListener('click', (e) => {
    const b = e.target.closest('[data-zoom]');
    if (!b) return;
    if (b.dataset.zoom === 'fit') fit();
    else zoomAt(S.W / 2, S.H / 2, b.dataset.zoom === 'in' ? 1.25 : 0.8);
  });

  const LOCK_ICON = '<svg class="lock" viewBox="0 0 10 12" width="9" height="11" aria-label="locked"><rect x="1" y="5" width="8" height="6.5" rx="1" fill="currentColor"/><path d="M3 5V3.5a2 2 0 0 1 4 0V5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';

  // ------------------------------------------------------------------ collapsible side panels
  const SIDES = { objects: 1000, props: 0 };   // auto-hide below this window width on first visit
  const sideKey = (side) => 'roomplanner.ui.' + side + 'Hidden';
  function setSideHidden(side, hidden) {
    document.body.classList.toggle(side + '-hidden', hidden);
    try { localStorage.setItem(sideKey(side), hidden ? '1' : '0'); } catch (e) { /* storage unavailable */ }
  }
  const toggleSide = (side) => setSideHidden(side, !document.body.classList.contains(side + '-hidden'));
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-side]');
    if (b) toggleSide(b.dataset.side);
  });
  for (const side in SIDES) {
    let saved = null;
    try { saved = localStorage.getItem(sideKey(side)); } catch (e) { saved = null; }
    setSideHidden(side, saved === null ? window.innerWidth < SIDES[side] : saved === '1');
  }

  // ------------------------------------------------------------------ keyboard
  document.addEventListener('keydown', (e) => {
    const inField = e.target.matches && e.target.matches('input, select, textarea');
    if (inField) {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur();
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod) {
      if (key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (key === 'y') { e.preventDefault(); redo(); }
      else if (key === 'd') { e.preventDefault(); duplicate(); }
      else if (key === 's') { e.preventDefault(); saveFile(); }
      else if (key === 'o') { e.preventDefault(); $('#fileinput').click(); }
      return;
    }
    if (e.key === ' ') { S.space = true; svg.style.cursor = 'grab'; e.preventDefault(); return; }
    if (e.key === 'Escape') {
      if (S.preview.pts.length) { S.preview.pts = []; req(); }
      else { setTool('select'); select(null); }
      return;
    }
    if (e.key === 'Enter' && drawingPoly()) { closePoly(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowDown' ? -step : e.key === 'ArrowUp' ? step : 0;
      nudge(dx, dy);
      return;
    }
    if (key === 'f') { fit(); return; }
    if (e.key === '\\') { toggleSide('objects'); return; }
    if (e.key === '|') { toggleSide('props'); return; }
    const t = TOOLS.find((x) => x.key === key);
    if (t && t.id === 'shape' && S.tool === 'shape') { // B again: next shape mode
      const i = SHAPE_MODES.findIndex((m) => m.id === S.shapeMode);
      setShapeMode(SHAPE_MODES[(i + 1) % SHAPE_MODES.length].id);
    } else if (t) setTool(t.id);
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === ' ') { S.space = false; svg.style.cursor = S.tool === 'select' ? 'default' : 'crosshair'; }
  });

  function nudge(dx, dy) {
    const p = P();
    if (S.sel === 'room') {
      const idx = S.selVertex >= 0 ? [S.selVertex] : p.room.vertices.map((_, i) => i);
      for (const i of idx) { p.room.vertices[i].x += dx; p.room.vertices[i].y += dy; }
    } else {
      const o = selObj();
      if (!o || o.locked) return;
      if (M.isPolyShape(o) && S.selVertex >= 0) {
        const Wp = M.footprint(o);
        Wp[S.selVertex] = { x: Wp[S.selVertex].x + dx, y: Wp[S.selVertex].y + dy };
        M.setShapeVertices(o, Wp);
      } else if (M.isSolid(o)) { o.x += dx; o.y += dy; }
      else for (const k of ['a', 'b', 'c']) if (o[k]) { o[k].x += dx; o[k].y += dy; delete o[k].ref; }
    }
    commit();
    changed();
  }

  // ------------------------------------------------------------------ object actions
  function deleteSelection() {
    const p = P();
    if (S.sel === 'room') {
      if (S.selVertex >= 0 && p.room.vertices.length > 3) {
        p.room.vertices.splice(S.selVertex, 1);
        p.room.wallNames.splice(S.selVertex, 1);
        p.room.wallMats.splice(S.selVertex, 1);
        S.selVertex = -1; S.rebuild = true;
        commit(); changed();
      }
      return;
    }
    const o = selObj();
    if (!o) return;
    if (M.isPolyShape(o) && S.selVertex >= 0) {
      if (o.pts.length > 3) removeShapeVertex(o, S.selVertex);
      return;
    }
    p.objects = p.objects.filter((x) => x !== o);
    S.sel = null; S.rebuild = true;
    commit(); changed();
  }
  function removeShapeVertex(o, i) {
    const Wp = M.footprint(o);
    Wp.splice(i, 1);
    M.setShapeVertices(o, Wp);
    S.selVertex = -1; S.rebuild = true;
    commit(); changed();
  }
  function duplicate() {
    const o = selObj();
    if (!o) return;
    const c = JSON.parse(JSON.stringify(o));
    c.id = M.newId();
    delete c.locked;
    c.name = M.uniqueName(P(), M.TYPES[o.type].label);
    if (M.isSolid(c)) { c.x += 20; c.y -= 20; }
    else for (const k of ['a', 'b', 'c']) if (c[k]) { c[k].x += 20; c[k].y -= 20; delete c[k].ref; }
    P().objects.push(c);
    S.sel = c.id; S.rebuild = true;
    commit(); changed();
  }
  function listenerFor() {
    const p = P();
    const lis = p.objects.filter((o) => o.type === 'listener');
    return lis.find((l) => l.id === p.settings.pair.l) || lis[0];
  }
  function mirrorCopy() {
    const o = selObj(), l = listenerFor();
    if (!o || !l || !M.isSolid(o)) return;
    const F = G.dir(l.yaw);
    const a = { x: l.x, y: l.y }, b = G.add(a, F);
    const c = JSON.parse(JSON.stringify(o));
    c.id = M.newId();
    delete c.locked;
    const q = G.reflect(o, a, b);
    c.x = q.x; c.y = q.y;
    c.yaw = G.normDeg(2 * l.yaw - o.yaw);
    if (c.pts) c.pts = c.pts.map((q) => ({ u: -q.u, v: q.v }));
    c.name = mirroredName(o.name);
    P().objects.push(c);
    S.sel = c.id; S.rebuild = true;
    commit(); changed();
  }
  function mirroredName(n) {
    const swap = n.replace(/\b([LR])\b/g, (m) => (m === 'L' ? 'R' : 'L')).replace(/\b(Left|Right)\b/g, (m) => (m === 'Left' ? 'Right' : 'Left'));
    const names = new Set(P().objects.map((o) => o.name));
    if (swap !== n && !names.has(swap)) return swap;
    let i = 2;
    while (names.has(n + ' (' + i + ')')) i++;
    return n + ' (' + i + ')';
  }

  // ------------------------------------------------------------------ expression input
  function evalExpr(s) {
    s = String(s).trim().replace(/,/g, '.');
    if (!s) return null;
    if (!/^[0-9+\-*/().\s eE]+$/.test(s)) return null;
    try {
      const v = Function('"use strict";return (' + s + ')')();
      return typeof v === 'number' && isFinite(v) ? v : null;
    } catch (e) { return null; }
  }

  // ------------------------------------------------------------------ object list (algebra view)
  const GROUPS = [
    ['Room', ['opening']], // the room itself is listed first in this group
    ['Sources and listeners', ['speaker', 'listener']],
    ['Treatment', ['panel', 'trap', 'cloud', 'rug']],
    ['Furniture and reference', ['desk', 'shape', 'box']],
    ['Measurements', ['dim', 'angle']],
  ];
  function marbleColor(o, an) {
    if (o.type === 'speaker') {
      const i = P().objects.filter((x) => x.type === 'speaker' && x.visible !== false).indexOf(o);
      return R.speakerColor(Math.max(0, i));
    }
    if (o.type === 'dim' || o.type === 'angle') return '#1565c0';
    if (o.type === 'shape') return (M.COLORS[o.color] || M.COLORS.gray)[1];
    if (o.type === 'opening') return o.kind === 'door' ? '#8a6d4b' : '#3d6aa3';
    return (R.STYLE[o.type] || ['#ccc', '#666'])[1];
  }
  function valueText(o) {
    const p = P();
    const xy = M.isSolid(o) ? `(${fmt(o.x)}, ${fmt(o.y)})` : "";
    switch (o.type) {
      case 'speaker': return `${xy} · ${fmt(o.yaw)}° · ${fmt(o.z + o.tweeter)} high`;
      case 'listener': return `${xy} · ${fmt(o.yaw)}° · ear ${fmt(o.z)}`;
      case 'dim': return fmt(G.dist(M.resolvePt(p, o.a), M.resolvePt(p, o.b))) + ' cm';
      case 'angle': return fmt(G.angleBetween(G.sub(M.resolvePt(p, o.a), M.resolvePt(p, o.b)), G.sub(M.resolvePt(p, o.c), M.resolvePt(p, o.b)))) + '°';
      case 'cloud': return `${fmt(o.w)} × ${fmt(o.d)} at ${fmt(o.z)} · ${xy}`;
      case 'opening': {
        const inf = M.openingInfo(p.room, o);
        const dep = M.openingDepth(o);
        const extra = o.kind === 'door' ? (o.open ? ' · open' : '') : dep ? ` · ${fmt(dep)} deep` : ' · flush';
        return `${fmt(o.w)} × ${fmt(o.h)}${o.z ? ' at ' + fmt(o.z) : ''}${extra} · ${inf ? M.wallName(p.room, inf.i) : 'not in a wall'}`;
      }
      default: return `${fmt(o.w)} × ${fmt(o.d)} × ${fmt(o.h)} · ${xy}`;
    }
  }
  function renderList() {
    const p = P();
    const h = [];
    const V = p.room.vertices;
    const roomRow = `<div class="row${S.sel === 'room' ? ' sel' : ''}" data-id="room"><span class="marble" style="background:#2b2b2b"></span><span class="txt"><span class="nm">Room</span><span class="val">${V.length} walls · ${fmt(Math.abs(G.area(V)) / 10000, 2)} m² · h ${fmt(p.room.height)}</span></span></div>`;
    for (const [title, types] of GROUPS) {
      const items = p.objects.filter((o) => types.includes(o.type));
      const isRoom = title === 'Room';
      if (!items.length && !isRoom) continue;
      h.push(`<div class="grp">${title}</div>`);
      if (isRoom) h.push(roomRow);
      for (const o of items) {
        h.push(`<div class="row${S.sel === o.id ? ' sel' : ''}" data-id="${o.id}"><span class="marble${o.visible === false ? ' off' : ''}" data-vis="${o.id}" title="Show / hide" style="background:${marbleColor(o)}"></span>` +
          `<span class="txt"><span class="nm">${o.locked ? LOCK_ICON : ''}${R.esc(o.name)}</span><span class="val">${valueText(o)}</span></span></div>`);
      }
    }
    if (!p.objects.length) h.push('<div class="empty" style="padding:12px">No objects yet. Pick a tool in the toolbar and click in the drawing.</div>');
    $('#objlist').innerHTML = h.join('');
  }
  $('#objlist').addEventListener('click', (e) => {
    const vis = e.target.closest('[data-vis]');
    if (vis) {
      const o = get(vis.dataset.vis);
      if (o) { o.visible = o.visible === false; commit(); changed(); }
      return;
    }
    const row = e.target.closest('[data-id]');
    if (row) select(row.dataset.id === S.sel ? S.sel : row.dataset.id);
  });

  // ------------------------------------------------------------------ properties pane
  function showTab(t) {
    if (S.tab === t) return;
    S.tab = t;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    for (const id of ['object', 'view', 'analysis']) $('#pane-' + id).hidden = id !== t;
    S.dirty = true;
    req();
  }
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) showTab(b.dataset.tab);
  });

  const numIn = (k, extra) => `<input type="text" class="num" data-k="${k}" ${extra || ''}>`;
  function fieldRow(f) {
    if (f.kind === 'bool') return `<tr><td colspan="3"><label class="chk"><input type="checkbox" data-k="${f.k}">${f.l}</label></td></tr>`;
    if (f.kind.startsWith('select:')) {
      const opts = f.kind.slice(7).split(',').map((v) => `<option value="${v}">${v}</option>`).join('');
      return `<tr><td class="l">${f.l}</td><td class="in"><select data-k="${f.k}">${opts}</select></td><td class="u"></td></tr>`;
    }
    if (f.k === 'gap') return `<tr><td class="l">${f.l}</td><td class="in">${numIn(f.k, 'placeholder="measured"')}</td><td class="u">${f.u}</td></tr>`;
    if (f.k === 'sigma') return `<tr><td class="l">${f.l}</td><td class="in">${numIn(f.k, 'placeholder="typical"')}</td><td class="u" style="white-space:nowrap">${f.u}</td></tr>`;
    return `<tr><td class="l">${f.l}</td><td class="in">${numIn(f.k)}</td><td class="u">${f.u}</td></tr>`;
  }

  function buildProps() {
    const el = $('#pane-object');
    const p = P();
    if (S.sel === 'room') {
      const V = p.room.vertices;
      const rows = V.map((v, i) => {
        const nxt = V[(i + 1) % V.length];
        return `<tr${S.selVertex === i ? ' style="background:var(--accent-soft)"' : ''}><td>${i + 1}</td><td>${numIn('vx' + i)}</td><td>${numIn('vy' + i)}</td><td>${V.length > 3 ? `<button class="x" data-delv="${i}" title="Remove corner">×</button>` : ''}</td></tr>` +
          `<tr class="wall"><td></td><td colspan="2"><input type="text" data-k="wn${i}" placeholder="${R.esc(M.wallName(p.room, i))}"></td><td class="len" data-len="${i}">${fmt(G.dist(v, nxt))}</td></tr>`;
      }).join('');
      el.innerHTML = `
        <div class="namerow"><span class="marble" style="background:#2b2b2b"></span><input type="text" data-k="pname" placeholder="Project name"></div>
        <div class="typ">Room · project name is used in exports</div>
        <table class="kv"><tr><td class="l">Ceiling height</td><td class="in">${numIn('rh')}</td><td class="u">cm</td></tr></table>
        <div class="sec"><h3>Corners and walls</h3>
          <table class="vt"><tr><th>#</th><th>X</th><th>Y</th><th></th></tr>${rows}</table>
          <p class="note">Corners accept expressions such as <code>401-52</code>. Drag square handles in the drawing; click a ⊕ midpoint to insert a corner; Delete removes the active corner. Wall names under each corner are for the wall to the next corner.</p>
        </div>
        <div class="sec"><h3>Surface materials</h3>
          <table class="kv">${V.map((v, i) => matRow(M.wallName(p.room, i), 'w' + i, p.room.wallMats[i] || 'drywall')).join('')}
            ${matRow('Floor', 'floor', p.room.floorMat)}${matRow('Ceiling', 'ceiling', p.room.ceilingMat)}</table>
          <div class="inline" style="margin-top:6px"><span class="note" style="margin:0">All walls</span><select data-mat="all"><option value="">Choose…</option>${matOpts('')}</select></div>
          <p class="note">Absorption per octave band of the bare surfaces, used by the simulation and the room modes (Analyse ↗); the Room &amp; RT60 tab there shows the values. Window glass and doors have their own; a window recess's reveals take its wall's material.</p>
        </div>
        <div class="sec"><h3>Replace with rectangle</h3>
          <div class="inline"><input type="text" class="num" id="rw" value="400"> × <input type="text" class="num" id="rd" value="300"> cm <button data-act="rect">Apply</button></div>
        </div>`;
    } else {
      const o = selObj();
      if (!o) {
        el.innerHTML = `<div class="empty">Nothing selected.</div>
          <table class="kv"><tr><td class="l">Project name</td><td class="in" style="width:160px"><input type="text" data-k="pname"></td></tr>
          <tr><td class="l">Ceiling height</td><td class="in">${numIn('rh')}</td><td class="u">cm</td></tr></table>
          <p class="note">Pick a tool in the toolbar and click in the drawing to add objects. Click an object, or its row on the left, to edit its dimensions, height and orientation. All values are in centimetres and degrees; facing 0° points along +x, counter-clockwise.</p>
          <div class="btns"><button data-act="selroom">Edit room</button><button data-act="example">Load example room</button></div>`;
      } else {
        const fields = (M.FIELDS[o.type] || []).filter((f) => (o.type === 'opening'
          ? (['open', 'swing', 'flip'].includes(f.k) ? o.kind === 'door' : f.k === 'recess' ? o.kind !== 'door' : f.k === 'd' ? o.kind !== 'door' && o.recess !== false : true)
          : (f.k !== 'sigma' && f.k !== 'gap') || o.absorber));
        const nSpk = P().objects.filter((x) => x.type === 'speaker').length;
        const preset = o.type === 'shape'
          ? `<table class="kv"><tr><td class="l">Preset</td><td class="in" style="width:160px"><select data-preset><option value="">Choose…</option>${M.PRESETS.map((q, i) => `<option value="${i}">${R.esc(q[0])}</option>`).join('')}</select></td></tr></table>`
          : o.type === 'speaker'
            ? `<table class="kv"><tr><td class="l">Model</td><td class="in" style="width:180px"><select data-spkmodel>${M.SPEAKERS.some((m) => m.name === o.model) ? '' : '<option value="" selected>Custom</option>'}${M.SPEAKERS.map((m, i) => `<option value="${i}"${m.name === o.model ? ' selected' : ''}>${R.esc(m.name)}</option>`).join('')}</select></td></tr></table>
              ${nSpk > 1 && M.SPEAKERS.some((m) => m.name === o.model) ? '<div class="btns" style="margin:4px 0 6px"><button data-act="spkall">Use this model for all speakers</button></div>' : ''}`
            : '';
        let extra = '';
        if (o.type === 'speaker') {
          extra = `<div class="sec"><h3>Acoustic centre</h3><table class="kv">
            <tr><td class="l">X</td><td class="in">${numIn('sx')}</td><td class="u">cm</td></tr>
            <tr><td class="l">Y</td><td class="in">${numIn('sy')}</td><td class="u">cm</td></tr></table>
            <div class="derived" data-derived></div></div>`;
        } else if (o.type === 'dim' || o.type === 'angle') {
          const keys = o.type === 'dim' ? ['a', 'b'] : ['a', 'b', 'c'];
          const lab = o.type === 'dim' ? { a: 'Start', b: 'End' } : { a: 'Arm 1', b: 'Vertex', c: 'Arm 2' };
          extra = `<table class="kv">${keys.map((k) => `<tr><td class="l">${lab[k]} X</td><td class="in">${numIn(k + '.x')}</td><td class="u">cm</td></tr><tr><td class="l">${lab[k]} Y</td><td class="in">${numIn(k + '.y')}</td><td class="u">cm</td></tr><tr><td></td><td colspan="2" class="derived" data-att="${k}"></td></tr>`).join('')}</table>
            <div class="derived" data-derived></div>`;
        } else {
          extra = '<div class="derived" data-derived></div>';
        }
        const hasL = !!listenerFor();
        el.innerHTML = `
          <div class="namerow"><span class="marble" style="background:${marbleColor(o)}"></span><input type="text" data-k="name"></div>
          <div class="typ">${o.type === 'opening' ? (o.kind === 'door' ? 'Door' : 'Window') : M.TYPES[o.type].label}</div>
          ${preset}
          <table class="kv">${fieldRow({ k: 'locked', l: 'Lock position', kind: 'bool' })}${fields.map(fieldRow).join('')}</table>
          ${extra}
          ${o.type === 'shape' ? shapeCorners(o) : ''}
          <div class="btns">
            ${o.type === 'speaker' && hasL ? '<button data-act="aim">Aim at listener</button>' : ''}
            ${M.isSolid(o) && hasL && o.type !== 'listener' ? '<button data-act="mirror" title="Copy mirrored across the listener\'s facing axis">Mirror copy</button>' : ''}
            <button data-act="dup">Duplicate</button>
            <button data-act="del" class="danger">Delete</button>
          </div>`;
      }
    }
    S.rebuild = false;
    refreshProps();
  }

  function shapeCorners(o) {
    if (!M.isPolyShape(o)) return '<p class="note">Set Outline to <b>polygon</b> to edit individual corners.</p>';
    const n = o.pts.length;
    const rows = o.pts.map((_, i) => `<tr${S.selVertex === i ? ' style="background:var(--accent-soft)"' : ''}><td>${i + 1}</td><td>${numIn('px' + i)}</td><td>${numIn('py' + i)}</td>` +
      `<td>${n > 3 ? `<button class="x" data-delp="${i}" title="Remove corner">×</button>` : ''}</td></tr>`).join('');
    return `<div class="sec"><h3>Corners</h3><table class="vt"><tr><th>#</th><th>X</th><th>Y</th><th></th></tr>${rows}</table>
      <p class="note">Room coordinates in cm; expressions work. In the drawing, drag the square handles, click a ⊕ midpoint to add a corner, and press Delete to remove the active one. Shift while dragging moves a corner straight.</p></div>`;
  }

  // Room surface materials: options for the selects in the room's properties.
  const matOpts = (sel) => Object.entries(RA.absorption.MATERIALS).map(([k, m]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${R.esc(m.name)}</option>`).join('');
  const matRow = (label, key, sel) => `<tr><td class="l">${R.esc(label)}</td><td class="in" style="width:190px"><select data-mat="${key}">${matOpts(sel)}</select></td></tr>`;
  // Until the analysis window was merged, the surface materials were kept with the simulation window
  // (roomplanner.sim.v1), not in the project. Move them onto the autosaved project once, at start-up.
  function adoptSimMaterials(raw) {
    if (!raw || !raw.room || raw.room.floorMat !== undefined) return;
    let s = null;
    try { s = JSON.parse(localStorage.getItem('roomplanner.sim.v1')); } catch (e) { s = null; }
    const m = s && s.mats;
    if (!m) return;
    const known = (k) => (k && RA.absorption.MATERIALS[k] ? k : '');
    raw.room.wallMats = (raw.room.vertices || []).map((v, i) => known((m.wall && m.wall[i]) || m.wallDefault));
    if (known(m.floor)) raw.room.floorMat = m.floor;
    if (known(m.ceiling)) raw.room.ceilingMat = m.ceiling;
  }

  function getField(o, k) {
    const p = P();
    if (k === 'along' && o) { const inf = M.openingInfo(p.room, o); return inf ? inf.uc : ''; }
    if (k === 'pname') return p.name || '';
    if (k === 'rh') return p.room.height;
    if (/^v[xy]\d+$/.test(k)) { const v = p.room.vertices[+k.slice(2)]; return v ? v[k[1]] : ''; }
    if (/^wn\d+$/.test(k)) return p.room.wallNames[+k.slice(2)] || '';
    if (!o) return '';
    if (k === 'sx' || k === 'sy') return M.source(o)[k[1]];
    if (/^p[xy]\d+$/.test(k)) { const q = M.isPolyShape(o) && M.footprint(o)[+k.slice(2)]; return q ? q[k[1]] : ''; }
    if (/^[abc]\.[xy]$/.test(k)) return o[k[0]] ? M.resolvePt(p, o[k[0]])[k[2]] : '';
    return o[k];
  }
  function setField(o, k, val) {
    const p = P();
    if (o && o.type === 'opening') {
      const inf = M.openingInfo(p.room, o);
      if (k === 'along') { if (inf) Object.assign(o, M.openingPlacement(p.room, inf.i, val / inf.len, o)); return; }
      if (k === 'w' || k === 'd' || k === 'recess') {
        // Keep the opening where it was on its wall when its width or recess changes.
        o[k] = k === 'recess' ? !!val : Math.max(k === 'd' ? 0 : 1, val);
        if (inf) Object.assign(o, M.openingPlacement(p.room, inf.i, inf.uc / inf.len, o));
        if (k === 'recess') S.rebuild = true; // show or hide the depth field
        return;
      }
    }
    if (k === 'pname') { p.name = val; return; }
    if (k === 'rh') { p.room.height = Math.max(1, val); return; }
    if (/^v[xy]\d+$/.test(k)) { const v = p.room.vertices[+k.slice(2)]; if (v) v[k[1]] = val; return; }
    if (/^wn\d+$/.test(k)) { p.room.wallNames[+k.slice(2)] = val; return; }
    if (!o) return;
    if (/^p[xy]\d+$/.test(k)) {
      if (!M.isPolyShape(o)) return;
      const Wp = M.footprint(o), i = +k.slice(2);
      if (!Wp[i]) return;
      Wp[i] = Object.assign({}, Wp[i], { [k[1]]: val });
      M.setShapeVertices(o, Wp);
      return;
    }
    if (o.type === 'speaker' && ['w', 'd', 'h', 'tweeter', 'hDisp', 'vDisp'].includes(k) && o.model) {
      const m = M.SPEAKERS.find((x) => x.name === o.model);
      if (!m || Math.abs(m[k] - val) > 1e-9) { o.model = ''; S.rebuild = true; }
    }
    if (k === 'sx' || k === 'sy') {
      const s = M.source(o);
      const d = val - s[k[1]];
      o[k[1]] += d;
      return;
    }
    if (/^[abc]\.[xy]$/.test(k)) {
      const pt = o[k[0]];
      const cur = M.resolvePt(p, pt);
      o[k[0]] = { x: cur.x, y: cur.y };
      o[k[0]][k[2]] = val;
      return;
    }
    if (k === 'sigma') {
      const [lo, hi] = RA.absorption.SIGMA_RANGE;
      if (val === null) delete o.sigma; else o.sigma = Math.max(lo, Math.min(hi, val));
      return;
    }
    if (k === 'gap') {
      if (val === null) delete o.gap; else o.gap = Math.max(0, Math.min(200, val));
      return;
    }
    if (k === 'absorber') { o.absorber = !!val; S.rebuild = true; return; } // show or hide the flow resistivity field
    if (k === 'yaw') { o.yaw = G.normDeg(val); if (o.type === 'speaker') o.aim = false; return; }
    if (o.type === 'shape') {
      if (k === 'shape') {
        if (val === 'polygon' && !(o.pts && o.pts.length >= 3)) o.pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({ u: (u * o.w) / 2, v: (v * o.d) / 2 }));
        S.rebuild = true;
      }
      if ((k === 'w' || k === 'd') && val > 0) {
        if (o.shape === 'polygon' && o.pts) {
          const r = val / (o[k] || 1);
          o.pts = o.pts.map((q) => (k === 'w' ? { u: q.u * r, v: q.v } : { u: q.u, v: q.v * r }));
        }
      }
    }
    if (['w', 'd', 'h', 'r', 'hDisp', 'vDisp'].includes(k)) val = Math.max(k === 'hDisp' || k === 'vDisp' ? 1 : 0.1, val);
    if (k === 'hDisp' || k === 'vDisp') val = Math.min(360, val);
    o[k] = val;
  }

  function refreshProps() {
    const el = $('#pane-object');
    const o = selObj();
    el.querySelectorAll('[data-k]').forEach((inp) => {
      if (inp === document.activeElement) return;
      const v = getField(o, inp.dataset.k);
      if (inp.type === 'checkbox') inp.checked = !!v;
      else if (inp.tagName === 'SELECT') inp.value = v;
      else inp.value = typeof v === 'number' ? fmt(v, 2) : v == null ? '' : v;
      inp.classList.remove('err');
    });
    const p = P();
    el.querySelectorAll('[data-len]').forEach((td) => {
      const i = +td.dataset.len, V = p.room.vertices;
      if (V[i]) td.textContent = fmt(G.dist(V[i], V[(i + 1) % V.length]));
    });
    const der = el.querySelector('[data-derived]');
    if (der && o) {
      if (o.type === 'speaker') {
        const s = M.source(o);
        der.innerHTML = `Height of acoustic centre: ${fmt(s.z)} cm<br>Top of cabinet: ${fmt(o.z + o.h)} cm`;
      } else if (o.type === 'dim') {
        der.innerHTML = `Length: <b>${fmt(G.dist(M.resolvePt(p, o.a), M.resolvePt(p, o.b)), 2)} cm</b>`;
      } else if (o.type === 'angle') {
        der.innerHTML = `Angle: <b>${fmt(G.angleBetween(G.sub(M.resolvePt(p, o.a), M.resolvePt(p, o.b)), G.sub(M.resolvePt(p, o.c), M.resolvePt(p, o.b))), 2)}°</b>`;
      } else if (o.type === 'listener') {
        der.innerHTML = '';
      } else {
        let h = `Covers height ${fmt(o.z)} to ${fmt(o.z + o.h)} cm`;
        if (o.absorber && o.type !== 'opening') {
          // Absorption per octave band, as the simulation uses it.
          const AB = RA.absorption, r = AB.forObject(o, p.room);
          const gi = el.querySelector('input[data-k=gap]');
          if (gi) gi.placeholder = `measured: ${fmt(AB.autoGap(o, p.room), 1)}`;
          h += `<table class="vt" style="margin-top:6px"><tr><th>Hz</th>${AB.BANDS.map((f) => `<th style="text-align:right">${f >= 1000 ? f / 1000 + 'k' : f}</th>`).join('')}</tr>
            <tr><td>α</td>${r.a.map((x) => `<td style="text-align:right">${x.toFixed(2)}</td>`).join('')}</tr></table>
            <span>${AB.describe(r)}${r.model === 'flow' ? ', random incidence' : ''}</span>${r.assumed ? '<br><span>Enter the flow resistivity for exact values; the typical table has no air gap.</span>' : ''}`;
        }
        der.innerHTML = h;
      }
    }
    if (o && (o.type === 'dim' || o.type === 'angle')) {
      el.querySelectorAll('[data-att]').forEach((td) => {
        const pt = o[td.dataset.att];
        if (!pt || !pt.ref) { td.textContent = ''; return; }
        const t = pt.ref.id === 'room' ? 'room corner ' + (+pt.ref.key.slice(1) + 1) : (get(pt.ref.id) || {}).name;
        const ak = { c: 'centre', s: 'acoustic centre', f: 'front', b: 'back' }[pt.ref.key] || (pt.ref.key[0] === 'v' ? 'corner ' + (+pt.ref.key.slice(1) + 1) : '');
        td.textContent = `attached to ${t}${pt.ref.id === 'room' ? '' : ', ' + ak}`;
      });
    }
  }

  $('#pane-object').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.mat !== undefined) { // room surface materials
      const r = P().room, k = t.dataset.mat, v = t.value;
      if (k === 'floor') r.floorMat = v;
      else if (k === 'ceiling') r.ceilingMat = v;
      else if (k === 'all') { if (!v) return; r.wallMats = r.vertices.map(() => v); S.rebuild = true; }
      else r.wallMats[+k.slice(1)] = v;
      commit(); changed();
      return;
    }
    if (t.dataset.spkmodel !== undefined) {
      const o = selObj(), m = M.SPEAKERS[+t.value];
      if (!o || !m || t.value === '') return;
      M.applySpeakerModel(o, m);
      S.rebuild = true;
      commit(); changed();
      return;
    }
    if (t.dataset.preset !== undefined) {
      const o = selObj(), q = M.PRESETS[+t.value];
      if (!o || !q) return;
      const [name, shape, color, w, d, h, z] = q;
      const presetNames = M.PRESETS.map((x) => x[0]);
      if (/^Shape \d+$/.test(o.name) || presetNames.some((n) => o.name === n || o.name.startsWith(n + ' '))) {
        o.name = P().objects.some((x) => x !== o && x.name === name) ? M.uniqueName(P(), name) : name;
      }
      const mount = mountedWall(o);
      Object.assign(o, { shape, color, w, d, h, z });
      if (shape !== 'polygon') delete o.pts;
      // Keep wall-mounted things on their wall; otherwise try to snap with the new size.
      if (mount) Object.assign(o, M.wallPlacement(P().room, mount.i, mount.t, o));
      else if (P().settings.snapWalls) { const r = wallSnap(o, { x: o.x, y: o.y }); if (r) Object.assign(o, r); }
      S.rebuild = true;
      commit();
      changed();
      return;
    }
    const k = t.dataset.k;
    if (!k) return;
    const o = selObj();
    let val;
    if (t.type === 'checkbox') val = t.checked;
    else if (t.tagName === 'SELECT') val = t.value;
    else if (k === 'name' || k === 'pname' || /^wn\d+$/.test(k)) val = t.value;
    else if ((k === 'sigma' || k === 'gap') && !t.value.trim()) val = null; // empty: typical values / measured gap
    else {
      val = evalExpr(t.value);
      if (val === null) { t.classList.add('err'); return; }
    }
    if (k === 'name') { if (!val.trim()) { t.value = o.name; return; } o.name = val.trim(); }
    else setField(o, k, val);
    commit();
    changed();
  });
  $('#pane-object').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act], [data-delv], [data-delp]');
    if (!b) return;
    const p = P();
    if (b.dataset.delp !== undefined) {
      const o = selObj();
      if (M.isPolyShape(o) && o.pts.length > 3) removeShapeVertex(o, +b.dataset.delp);
      return;
    }
    if (b.dataset.delv !== undefined) {
      const i = +b.dataset.delv;
      if (p.room.vertices.length > 3) {
        p.room.vertices.splice(i, 1);
        p.room.wallNames.splice(i, 1);
        p.room.wallMats.splice(i, 1);
        S.selVertex = -1; S.rebuild = true;
        commit(); changed();
      }
      return;
    }
    const act = b.dataset.act, o = selObj();
    if (act === 'del') deleteSelection();
    else if (act === 'dup') duplicate();
    else if (act === 'mirror') mirrorCopy();
    else if (act === 'selroom') select('room');
    else if (act === 'example') loadExample();
    else if (act === 'aim' && o) { M.aimAt(o, listenerFor()); commit(); changed(); }
    else if (act === 'spkall' && o) {
      const m = M.SPEAKERS.find((x) => x.name === o.model);
      if (!m) return;
      for (const s of p.objects) if (s.type === 'speaker' && s !== o) M.applySpeakerModel(s, m);
      commit(); changed();
    }
    else if (act === 'rect') {
      const w = evalExpr($('#rw').value), d = evalExpr($('#rd').value);
      if (!w || !d) return;
      p.room.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
      p.room.wallNames = [];
      p.room.wallMats = [];
      S.rebuild = true;
      commit(); changed(); fit();
    }
  });

  // ------------------------------------------------------------------ view pane
  const VIEW_OPTS = [
    ['Drawing', [
      ['grid', 'Grid'], ['axes', 'Axes'], ['labels', 'Object names'], ['wallDims', 'Wall lengths'],
      ['liveDims', 'Distances from selection to walls'],
    ]],
    ['Snapping', [['snapGrid', 'Snap to grid'], ['snapWalls', 'Snap panels, traps, desks to walls and corners']]],
    ['Geometry overlays', [
      ['cones', 'Speaker dispersion and axis'], ['triangle', 'Listening triangle'], ['direct', 'Direct paths (all pairs)'],
      ['refl', 'First reflections: walls'], ['reflCeil', 'First reflections: ceiling'], ['reflFloor', 'First reflections: floor'],
      ['reflLabels', 'Incidence angles at reflection points'], ['images', 'Mirror-image speakers outside the walls'], ['hideCovered', 'Hide reflections already covered'], ['hideOutside', 'Hide reflections outside dispersion'],
    ]],
  ];
  function buildViewPane() {
    const st = P().settings;
    const h = VIEW_OPTS.map(([title, opts]) => `<div class="sec"><h3>${title}</h3>${opts.map(([k, l]) => `<label class="chk"><input type="checkbox" data-set="${k}"${st[k] ? ' checked' : ''}>${l}</label>`).join('')}` +
      (title === 'Snapping' ? `<table class="kv" style="margin-top:4px"><tr><td class="l">Grid step</td><td class="in"><select data-set="gridStep">${[0.5, 1, 2, 5, 10, 25, 50].map((v) => `<option value="${v}"${+st.gridStep === v ? ' selected' : ''}>${v} cm</option>`).join('')}</select></td></tr></table><p class="note">Hold Alt while dragging to place freely.</p>` : '') + '</div>').join('');
    $('#pane-view').innerHTML = h + `<div class="sec"><h3>Export</h3><label class="chk"><input type="checkbox" id="exgrid">Include grid in SVG export</label>
      <p class="note">The export uses the overlays switched on above and adds a legend and scale bar.</p></div>`;
  }
  $('#pane-view').addEventListener('change', (e) => {
    const k = e.target.dataset.set;
    if (!k) return;
    const st = P().settings;
    st[k] = e.target.tagName === 'SELECT' ? +e.target.value : e.target.checked;
    commit();
    changed();
  });

  // ------------------------------------------------------------------ analysis pane
  function renderAnalysis() {
    const an = S.an, p = P();
    const el = $('#pane-analysis');
    const speakers = p.objects.filter((o) => o.type === 'speaker' && o.visible !== false);
    const listeners = p.objects.filter((o) => o.type === 'listener' && o.visible !== false);
    const pr = p.settings.pair;
    const opt = (list, cur) => list.map((o) => `<option value="${o.id}"${o.id === cur ? ' selected' : ''}>${R.esc(o.name)}</option>`).join('');
    const h = [];
    h.push(`<div class="sec"><h3>Listening triangle</h3>`);
    if (speakers.length >= 2 && listeners.length) {
      h.push(`<div class="pairsel"><div><label>Speaker</label><select data-pair="a"><option value="">auto</option>${opt(speakers, pr.a)}</select></div>
        <div><label>Speaker</label><select data-pair="b"><option value="">auto</option>${opt(speakers, pr.b)}</select></div>
        <div><label>Listener</label><select data-pair="l"><option value="">auto</option>${opt(listeners, pr.l)}</select></div></div>`);
    }
    const t = an.triangle;
    if (t) {
      const rows = [
        ['Speaker spacing', fmt(t.base) + ' cm'],
        [`Distance ${R.esc(t.a.name)} → ear`, fmt(t.dA) + ' cm'],
        [`Distance ${R.esc(t.b.name)} → ear`, fmt(t.dB) + ' cm'],
        ['Angle at listener', fmt(t.angle) + '°'],
        ['Listener to speaker line', fmt(t.depth) + ' cm'],
        ['Listener off centre line', fmt(t.offset) + ' cm'],
        [`Toe-in ${R.esc(t.a.name)}`, fmt(t.toeA) + '°'],
        [`Toe-in ${R.esc(t.b.name)}`, fmt(t.toeB) + '°'],
        [`Axis vs ear ${R.esc(t.a.name)}`, fmt(t.aimA) + '°'],
        [`Axis vs ear ${R.esc(t.b.name)}`, fmt(t.aimB) + '°'],
        ['Axes cross', t.cross ? (Math.abs(t.cross.behind) < 0.5 ? 'at the listener' : fmt(Math.abs(t.cross.behind)) + (t.cross.behind > 0 ? ' cm behind listener' : ' cm in front of listener')) : 'not in front'],
        ['Acoustic centre vs ear', `${fmt(t.earDA, 1)} / ${fmt(t.earDB, 1)} cm`],
      ];
      h.push(`<table class="kv">${rows.map(([l, v]) => `<tr><td class="l">${l}</td><td class="r">${v}</td></tr>`).join('')}</table>`);
      const tt = p.settings.tri || {};
      const outside = [t.a, t.b].filter((s) => p.room.vertices.length >= 3 && M.footprint(s).some((q) => !G.pointInPoly(q, p.room.vertices) && G.distPolyEdge(q, p.room.vertices) > 0.5));
      h.push(`<div class="triset"><div class="trih">Place speakers</div>
        <div class="inline"><label>Side <input type="text" class="num" id="triSide" value="${fmt(tt.side || t.dA, 1)}"></label> cm
        <label>Angle <input type="text" class="num" id="triAng" value="${fmt(tt.angle || 60, 1)}"></label>°
        <button data-act="tri">Apply</button></div>
        <p class="note">Moves ${R.esc(t.a.name)} and ${R.esc(t.b.name)} so that each acoustic centre is <i>side</i> from the listener's ear (in plan), symmetric about the direction the listener faces, and aims them at the listener. At 60° the triangle is equilateral, so the spacing equals the side. The listener stays put.</p>
        ${outside.length ? `<p class="note warn">${outside.map((s) => R.esc(s.name)).join(' and ')} ${outside.length > 1 ? 'extend' : 'extends'} outside the room.</p>` : ''}</div>`);
      h.push('<p class="note">Toe-in is measured from the normal of the line between the speakers. 0° axis vs ear means the speaker points straight at the listener; positive values point to the listener\'s left of the ear.</p>');
    } else h.push('<div class="empty">Add two speakers and a listener.</div>');
    h.push('</div>');

    for (const lp of an.listeners) {
      const d = (r) => (r ? `${fmt(r.dist)} cm <span style="color:#999">${R.esc(M.wallName(p.room, r.wall))}</span>` : '–');
      h.push(`<div class="sec"><h3>${R.esc(lp.o.name)} position</h3><table class="kv">
        <tr><td class="l">Ahead to wall</td><td class="r">${d(lp.front)}</td></tr>
        <tr><td class="l">Behind to wall</td><td class="r">${d(lp.back)}</td></tr>
        <tr><td class="l">Left to wall</td><td class="r">${d(lp.left)}</td></tr>
        <tr><td class="l">Right to wall</td><td class="r">${d(lp.right)}</td></tr>
        ${lp.pct !== undefined ? `<tr><td class="l">Along room length</td><td class="r">${fmt(lp.pct * 100)} % from the wall ahead</td></tr>` : ''}
      </table></div>`);
    }
    if (an.speakers.length) {
      h.push('<div class="sec"><h3>Speaker distances to walls</h3><table class="kv">');
      for (const s of an.speakers) {
        h.push(`<tr><td class="l">${R.esc(s.o.name)}</td><td class="r">${s.walls.slice(0, 3).map((w) => `${fmt(w.d)} <span style="color:#999">${R.esc(w.name)}</span>`).join('<br>')}</td></tr>`);
      }
      h.push('</table><p class="note">From the acoustic centre, perpendicular to each wall.</p></div>');
    }

    const refl = an.refl;
    const cov = refl.filter((r) => r.covered).length;
    const open = refl.filter((r) => !r.covered && r.inCone).length;
    h.push(`<div class="sec"><h3>First reflections</h3><p class="note">${refl.length} paths · <span class="st-cov">${cov} hit an absorber</span> · <span class="st-open">${open} open inside dispersion</span>. Hover a row to highlight it.</p>`);
    if (refl.length) {
      h.push('<table class="rt"><tr><th>From</th><th>Surface</th><th title="Angle of incidence to the surface normal">Inc.</th><th title="Off-axis angle at the speaker (horizontal)">Off-ax.</th><th title="Arrival after the direct sound">Delay</th><th title="Level vs direct sound from distance only, no absorption or directivity">Level</th><th></th></tr>');
      const order = refl.slice().sort((a, b) => a.si - b.si || a.delay - b.delay);
      for (const r of order) {
        const st = r.covered ? `<span class="st-cov" title="${R.esc(r.covered.name)}">covered</span>` : r.inCone ? '<span class="st-open">open</span>' : '<span class="st-out" title="Outside the speaker\'s dispersion angle">outside</span>';
        const lis = listeners.length > 1 ? ' → ' + R.esc(r.lis.name) : '';
        h.push(`<tr data-key="${r.key}"><td><span class="sw" style="background:${R.speakerColor(r.si)}"></span>${R.esc(r.spk.name)}${lis}</td><td>${R.esc(r.wallName)}</td><td>${fmt(r.inc, 0)}°</td><td>${fmt(r.offH, 0)}°</td><td title="${fmt(r.extra, 1)} cm longer than direct">${fmt(r.delay, 2)} ms</td><td>${fmt(r.level, 1)} dB</td><td>${st}</td></tr>`);
      }
      h.push('</table>');
    }
    h.push('</div>');
    el.innerHTML = h.join('');
  }
  $('#pane-analysis').addEventListener('change', (e) => {
    const k = e.target.dataset.pair;
    if (!k) return;
    P().settings.pair[k] = e.target.value;
    commit();
    changed();
  });
  // Place the triangle's speakers at a given distance and included angle from the listener.
  function placeTriangle() {
    const t = S.an && S.an.triangle;
    if (!t) return;
    const side = evalExpr($('#triSide').value), ang = evalExpr($('#triAng').value);
    if (!(side > 0)) { $('#triSide').classList.add('err'); return; }
    if (!(ang > 0 && ang < 180)) { $('#triAng').classList.add('err'); return; }
    const l = t.l, F = G.dir(l.yaw);
    for (const [s, sign] of [[t.a, 1], [t.b, -1]]) {
      const src = G.add(l, G.mul(G.rot(F, (sign * ang) / 2), side));
      s.yaw = G.normDeg(G.angleOf(G.sub(l, src)));
      const Fs = G.dir(s.yaw);
      s.x = src.x - Fs.x * (s.d / 2);
      s.y = src.y - Fs.y * (s.d / 2);
    }
    P().settings.tri = { side, angle: ang };
    commit();
    changed();
  }
  $('#pane-analysis').addEventListener('click', (e) => {
    if (e.target.closest('[data-act=tri]')) placeTriangle();
  });
  $('#pane-analysis').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target.id === 'triSide' || e.target.id === 'triAng')) { e.preventDefault(); placeTriangle(); }
  });
  $('#pane-analysis').addEventListener('mouseover', (e) => {
    const tr = e.target.closest('[data-key]');
    const key = tr ? tr.dataset.key : null;
    if (key !== S.hl) { S.hl = key; req(); }
  });
  $('#pane-analysis').addEventListener('mouseleave', () => { S.hl = null; req(); });

  // ------------------------------------------------------------------ files
  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const fileBase = () => (P().name || 'room-plan').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'room-plan';
  function saveFile() { download(fileBase() + '.json', JSON.stringify(P(), null, 2), 'application/json'); }
  function exportSVG() {
    applyConstraints();
    const an = A.compute(P());
    const ex = $('#exgrid');
    download(fileBase() + '.svg', R.exportSVG(P(), an, { grid: ex && ex.checked }), 'image/svg+xml');
  }
  $('#fileinput').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const data = JSON.parse(rd.result);
        if (!data.room || !Array.isArray(data.objects)) throw new Error('Not a room planner project');
        setProject(data);
      } catch (err) { alert('Could not open this file: ' + err.message); }
    };
    rd.readAsText(f);
    e.target.value = '';
  });
  $('#actions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action;
    if (a === 'undo') undo();
    else if (a === 'redo') redo();
    else if (a === 'save') saveFile();
    else if (a === 'open') $('#fileinput').click();
    else if (a === 'export') exportSVG();
    else if (a === 'analyse') openAnalyse();
    else if (a === 'view3d') open3d();
    else if (a === 'new') {
      if (confirm('Start a new project with an empty 400 × 300 cm room? You can undo this.')) {
        setProject({ name: 'Room plan', room: { height: 250, vertices: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }] }, objects: [] });
      }
    }
  });

  function loadExample() {
    if (confirm('Replace the current project with the example room? You can undo this.')) setProject(M.defaultProject());
  }

  // ------------------------------------------------------------------ companion windows (analyse.html, view3d.html)
  // A window asks for the project with a 'hello' message; afterwards every change is pushed to it.
  const peers = new Map(); // window -> last JSON sent
  const named = {};        // page -> window, to focus an open one instead of reloading it
  let peerTimer = 0;
  const msgTarget = location.protocol === 'file:' || location.origin === 'null' ? '*' : location.origin;
  function openPeer(page, name) {
    const w = named[page];
    if (w && !w.closed) { w.focus(); postPeers(true); return; }
    named[page] = window.open(page, name);
  }
  const openAnalyse = () => openPeer('analyse.html', 'roomanalyse');
  const open3d = () => openPeer('view3d.html', 'room3d');
  function postPeers(force) {
    const json = JSON.stringify(P());
    for (const [w, sent] of peers) {
      if (w.closed) { peers.delete(w); continue; }
      if (!force && sent === json) continue;
      peers.set(w, json);
      try { w.postMessage({ type: 'roomplanner:project', json }, msgTarget); } catch (e) { peers.delete(w); }
    }
  }
  function queueSim() {
    if (!peers.size || peerTimer) return;
    peerTimer = setTimeout(() => { peerTimer = 0; postPeers(false); }, 120);
  }
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'roomplanner:hello') return;
    let mine = false;
    try { mine = !!e.source && (e.source.opener === window || e.source.parent === window); } catch (err) { mine = false; } // a window we opened, or a frame we embed
    if (!mine) return;
    peers.set(e.source, '');
    postPeers(false);
  });

  // ------------------------------------------------------------------ render loop
  let pending = false;
  function req() { if (!pending) { pending = true; requestAnimationFrame(draw); } }
  function draw() {
    pending = false;
    if (S.dirty || !S.an) {
      applyConstraints();
      S.an = A.compute(P());
    }
    svg.setAttribute('viewBox', `0 0 ${S.W} ${S.H}`);
    svg.innerHTML = R.scene({
      project: P(), view: S.view, W: S.W, H: S.H, analysis: S.an, sel: S.sel, selVertex: S.selVertex,
      hover: S.drag ? null : S.hover, hl: S.hl, preview: S.tool === S.preview.tool ? S.preview : null, snap: S.snap, guide: S.guide, align: S.align,
    });
    if (S.dirty) {
      renderList();
      if (S.rebuild) buildProps(); else refreshProps();
      if (S.tab === 'analysis') renderAnalysis();
      S.dirty = false;
      queueSim();
    }
  }

  new ResizeObserver(() => {
    const r = viewEl.getBoundingClientRect();
    S.W = Math.max(50, Math.round(r.width));
    S.H = Math.max(50, Math.round(r.height));
    if (!S.userView) fit();
    req();
  }).observe(viewEl);

  RA.app = { draw: () => { pending = false; draw(); }, fit, setTool, select, undo, redo };

  // ------------------------------------------------------------------ boot
  buildToolbar();
  let initial = null;
  try { const s = localStorage.getItem(LS_KEY); if (s) initial = JSON.parse(s); } catch (e) { initial = null; }
  adoptSimMaterials(initial);
  S.project = M.normalize(initial && initial.room ? initial : M.defaultProject());
  buildViewPane();
  commit();
  setTool('select');
  changed();
})((window.RA = window.RA || {}));
