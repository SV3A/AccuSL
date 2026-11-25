// SVG renderer. The same code draws the interactive view and the exported SVG.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model;
  const R = (RA.render = {});

  const COL = {
    wall: '#2b2b2b', roomFill: 'rgba(153,51,0,0.045)', sel: '#6557d2', grid: '#efefef', gridMajor: '#d9d9d9',
    axis: '#6b6b6b', text: '#4a4945', textSoft: '#7a7974', point: '#1565c0', covered: '#2e7d32',
  };
  const STYLE = {
    speaker: ['#f1efe8', '#3f3e3a'], listener: ['#eeedfe', '#534ab7'], desk: ['#f4eee6', '#8a6d4b'],
    panel: ['#e1f5ee', '#0f6e56'], trap: ['#faece7', '#993c1d'], cloud: ['rgba(83,74,183,0.035)', '#52514e'],
    rug: ['rgba(140,110,180,0.07)', '#9b8bbf'], box: ['#efefef', '#777774'],
  };
  const SPK = ['#d0661c', '#2f6db5', '#8e44ad', '#16a085', '#c0392b', '#6d6d6d'];
  R.COL = COL; R.STYLE = STYLE; R.speakerColor = (i) => SPK[i % SPK.length];

  const f = (n) => Math.round(n * 10) / 10;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  R.esc = esc;
  const FONT = 'font-family="Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif"';
  const fmt = (n, d) => (Math.abs(n) < 1e-9 ? 0 : n).toFixed(d === undefined ? 1 : d).replace(/\.0+$/, '');
  R.fmt = fmt;

  const txt = (x, y, s, o) => {
    o = o || {};
    const halo = o.halo === false ? '' : ' stroke="#fff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"';
    return `<text x="${f(x)}" y="${f(y)}" font-size="${o.size || 12}" fill="${o.color || COL.text}" text-anchor="${o.anchor || 'middle'}"` +
      `${o.weight ? ` font-weight="${o.weight}"` : ''}${o.baseline ? ` dominant-baseline="${o.baseline}"` : ''}${halo}>${esc(s)}</text>`;
  };

  R.scene = function (c) {
    const P = c.project, st = P.settings, v = c.view, k = v.k, W = c.W, H = c.H, ex = !!c.exportMode;
    const an = c.analysis || { refl: [] };
    const T = (p) => ({ x: W / 2 + (p.x - v.cx) * k, y: H / 2 - (p.y - v.cy) * k });
    const pts = (arr) => arr.map((p) => { const q = T(p); return f(q.x) + ',' + f(q.y); }).join(' ');
    const room = P.room, V = room.vertices;
    const hasRoom = V.length >= 3;
    const N = hasRoom ? G.inwardNormals(V) : [];
    const o = [];
    const objs = P.objects.filter((x) => x.visible !== false);
    const byType = (t) => objs.filter((x) => x.type === t);
    const speakers = byType('speaker');
    const spkIndex = new Map(speakers.map((s, i) => [s.id, i]));

    o.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`);

    // ---- Grid & axes (GeoGebra style)
    if ((st.grid && !ex) || (ex && c.exportGrid)) {
      const major = G.nice(70 / k);
      const m = major / Math.pow(10, Math.floor(Math.log10(major)));
      const minor = major / (m === 2 ? 4 : 5);
      const x0 = v.cx - W / 2 / k, x1 = v.cx + W / 2 / k, y0 = v.cy - H / 2 / k, y1 = v.cy + H / 2 / k;
      const g1 = [], g2 = [];
      if (minor * k >= 6) {
        for (let x = Math.ceil(x0 / minor) * minor; x <= x1; x += minor) { const sx = Math.round(T({ x, y: 0 }).x) + 0.5; g1.push(`M${sx} 0V${H}`); }
        for (let y = Math.ceil(y0 / minor) * minor; y <= y1; y += minor) { const sy = Math.round(T({ x: 0, y }).y) + 0.5; g1.push(`M0 ${sy}H${W}`); }
      }
      for (let x = Math.ceil(x0 / major) * major; x <= x1; x += major) { const sx = Math.round(T({ x, y: 0 }).x) + 0.5; g2.push(`M${sx} 0V${H}`); }
      for (let y = Math.ceil(y0 / major) * major; y <= y1; y += major) { const sy = Math.round(T({ x: 0, y }).y) + 0.5; g2.push(`M0 ${sy}H${W}`); }
      o.push(`<path d="${g1.join('')}" stroke="${COL.grid}" stroke-width="1" fill="none" shape-rendering="crispEdges"/>`);
      o.push(`<path d="${g2.join('')}" stroke="${COL.gridMajor}" stroke-width="1" fill="none" shape-rendering="crispEdges"/>`);
      if (st.axes) {
        const O = T({ x: 0, y: 0 });
        const ax = Math.round(Math.min(Math.max(O.y, 0), H)) + 0.5, ay = Math.round(Math.min(Math.max(O.x, 0), W)) + 0.5;
        o.push(`<path d="M0 ${ax}H${W}M${ay} 0V${H}" stroke="${COL.axis}" stroke-width="1" fill="none" shape-rendering="crispEdges"/>`);
        const lab = [];
        const ly = Math.min(Math.max(O.y + 15, 14), H - 22);
        const lx = Math.min(Math.max(O.x - 5, 34), W - 4);
        const dec = major < 1 ? 1 : 0;
        for (let x = Math.ceil(x0 / major) * major; x <= x1; x += major) {
          if (Math.abs(x) < major / 1000) continue;
          lab.push(txt(T({ x, y: 0 }).x, ly, fmt(x, dec), { size: 11, color: '#555' }));
        }
        for (let y = Math.ceil(y0 / major) * major; y <= y1; y += major) {
          if (Math.abs(y) < major / 1000) continue;
          lab.push(txt(lx, T({ x: 0, y }).y + 4, fmt(y, dec), { size: 11, color: '#555', anchor: 'end' }));
        }
        lab.push(txt(Math.min(Math.max(O.x - 5, 10), W - 4), Math.min(Math.max(O.y + 15, 14), H - 22), '0', { size: 11, color: '#555', anchor: 'end' }));
        o.push(`<g ${FONT}>${lab.join('')}</g>`);
      }
    }

    // ---- Room
    if (hasRoom) {
      o.push(`<defs><clipPath id="roomclip"><polygon points="${pts(V)}"/></clipPath></defs>`);
      o.push(`<polygon points="${pts(V)}" fill="${COL.roomFill}" stroke="none"/>`);
    }

    // ---- Dispersion cones (drawn later: above furniture and reference shapes, below treatment)
    let coneLayer = '';
    if (st.cones && hasRoom) {
      const bb = G.bbox(V);
      const Rr = Math.hypot(bb.w, bb.h) * 1.3;
      const g = [];
      for (const s of speakers) {
        const col = SPK[spkIndex.get(s.id) % SPK.length];
        const S = M.source(s);
        const half = Math.min(179.5, s.hDisp / 2);
        const arc = [S];
        for (let i = 0; i <= 24; i++) arc.push(G.add(S, G.mul(G.dir(s.yaw - half + (2 * half * i) / 24), Rr)));
        g.push(`<polygon points="${pts(arc)}" fill="${col}" fill-opacity="0.035" stroke="none"/>`);
        const e1 = T(G.add(S, G.mul(G.dir(s.yaw - half), Rr))), e2 = T(G.add(S, G.mul(G.dir(s.yaw + half), Rr))), s0 = T(S);
        g.push(`<path d="M${f(e1.x)} ${f(e1.y)}L${f(s0.x)} ${f(s0.y)}L${f(e2.x)} ${f(e2.y)}" fill="none" stroke="${col}" stroke-opacity="0.45" stroke-width="0.8" stroke-dasharray="6 4"/>`);
        const ax = T(G.add(S, G.mul(G.dir(s.yaw), Rr)));
        g.push(`<line x1="${f(s0.x)}" y1="${f(s0.y)}" x2="${f(ax.x)}" y2="${f(ax.y)}" stroke="${col}" stroke-opacity="0.6" stroke-width="0.8" stroke-dasharray="1 3"/>`);
      }
      coneLayer = `<g clip-path="url(#roomclip)">${g.join('')}</g>`;
    }

    // A window or door in a wall (plan symbols in the usual architectural style).
    const drawOpening = (ob) => {
      const inf = M.openingInfo(room, ob);
      const g = [];
      const door = ob.kind === 'door';
      const col = door ? '#8a6d4b' : '#3d6aa3';
      if (!inf) {
        g.push(`<polygon points="${pts(M.footprint(ob))}" fill="none" stroke="#c62828" stroke-dasharray="4 3"/>`);
        g.push(label(ob, T(ob).x, T(ob).y - 8));
        return g.join('');
      }
      const { A0, A1, B0, B1 } = inf;
      g.push(`<polygon points="${pts([A0, A1, B1, B0])}" fill="${door ? '#f6f1ea' : '#eef4fb'}" stroke="none"/>`);
      // Erase the wall line across the opening, then draw the reveals.
      const a0 = T(A0), a1 = T(A1);
      g.push(`<line x1="${f(a0.x)}" y1="${f(a0.y)}" x2="${f(a1.x)}" y2="${f(a1.y)}" stroke="${door ? '#f6f1ea' : '#eef4fb'}" stroke-width="3.5"/>`);
      if (inf.depth > 0.5) g.push(`<polyline points="${pts([A0, B0, B1, A1])}" fill="none" stroke="${COL.wall}" stroke-width="1.4"/>`);
      else {
        // Flush opening: short jambs across the wall line at both ends.
        for (const q of [A0, A1]) {
          const p0 = T(G.add(q, G.mul(inf.n, 4))), p1 = T(G.sub(q, G.mul(inf.n, 4)));
          g.push(`<line x1="${f(p0.x)}" y1="${f(p0.y)}" x2="${f(p1.x)}" y2="${f(p1.y)}" stroke="${COL.wall}" stroke-width="1.4"/>`);
        }
      }
      if (!door) {
        // Sill line at the wall face, double glass line at the back.
        g.push(`<line x1="${f(a0.x)}" y1="${f(a0.y)}" x2="${f(a1.x)}" y2="${f(a1.y)}" stroke="#8a8a8a" stroke-width="0.75"/>`);
        const off = G.mul(inf.n, inf.depth > 0.5 ? Math.min(1.5, inf.depth / 4) : -1.2);
        for (const q of [[B0, B1], [G.add(B0, off), G.add(B1, off)]]) {
          const b0 = T(q[0]), b1 = T(q[1]);
          g.push(`<line x1="${f(b0.x)}" y1="${f(b0.y)}" x2="${f(b1.x)}" y2="${f(b1.y)}" stroke="${col}" stroke-width="1.2"/>`);
        }
      } else {
        const hinge = ob.flip ? B1 : B0, other = ob.flip ? B0 : B1;
        const wdt = G.dist(B0, B1);
        if (ob.swing) {
          // Leaf drawn open at 90° into the room, with the swing arc.
          const tip = G.add(hinge, G.mul(inf.n, wdt));
          const h_ = T(hinge), t_ = T(tip), o_ = T(other);
          g.push(`<line x1="${f(h_.x)}" y1="${f(h_.y)}" x2="${f(t_.x)}" y2="${f(t_.y)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`);
          const r = G.dist(hinge, tip) * k;
          const sweep = G.cross(G.sub(other, hinge), G.sub(tip, hinge)) > 0 ? 0 : 1;
          g.push(`<path d="M${f(o_.x)} ${f(o_.y)}A${f(r)} ${f(r)} 0 0 ${sweep} ${f(t_.x)} ${f(t_.y)}" fill="none" stroke="${col}" stroke-width="0.8" stroke-dasharray="4 3"/>`);
        } else if (!ob.open) {
          const b0 = T(B0), b1 = T(B1);
          g.push(`<line x1="${f(b0.x)}" y1="${f(b0.y)}" x2="${f(b1.x)}" y2="${f(b1.y)}" stroke="${col}" stroke-width="2.2"/>`);
        }
      }
      if (st.labels) {
        const m = T(G.mid(B0, B1)), out = G.mul(inf.n, -1);
        const vert = Math.abs(out.x) > 0.7;
        g.push(`<g ${FONT}>${txt(m.x + out.x * 10, m.y - out.y * 12 + 4, ob.name, { size: 11, color: col, anchor: vert ? (out.x > 0 ? 'start' : 'end') : 'middle' })}</g>`);
      }
      return g.join('');
    };

    // ---- Objects (floor level first)
    const label = (ob, sx, sy) => {
      if (!st.labels) return '';
      return txt(sx, sy, ob.name, { size: 11, color: COL.textSoft });
    };
    const drawSolid = (ob) => {
      const [fill, stroke] = ob.type === 'shape' ? M.COLORS[ob.color] || M.COLORS.gray : STYLE[ob.type];
      const fp = M.footprint(ob);
      const g = [];
      if (ob.type === 'listener') {
        const C = T(ob), r = Math.max(5, ob.r * k);
        const F = G.dir(ob.yaw);
        const nose = [G.add(ob, G.mul(G.rot(F, 28), ob.r * 0.95)), G.add(ob, G.mul(F, ob.r * 1.6)), G.add(ob, G.mul(G.rot(F, -28), ob.r * 0.95))];
        const sc = Math.max(1, 5 / (ob.r * k));
        const nose2 = sc > 1 ? nose.map((p) => G.add(ob, G.mul(G.sub(p, ob), sc))) : nose;
        g.push(`<polygon points="${pts(nose2)}" fill="${stroke}" stroke="none"/>`);
        g.push(`<circle cx="${f(C.x)}" cy="${f(C.y)}" r="${f(r)}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`);
        g.push(`<circle cx="${f(C.x)}" cy="${f(C.y)}" r="2.5" fill="${stroke}"/>`);
        g.push(label(ob, C.x + r + 6, C.y - r - 2).replace('text-anchor="middle"', 'text-anchor="start"'));
        return g.join('');
      }
      const dash = ob.type === 'cloud' ? ' stroke-dasharray="6 4"' : ob.type === 'rug' ? ' stroke-dasharray="3 3"' : '';
      if (ob.type === 'shape' && ob.shape === 'door') {
        // Swing area, leaf and arc
        g.push(`<polygon points="${pts(fp)}" fill="${fill}" fill-opacity="0.5" stroke="none"/>`);
        g.push(`<polyline points="${pts(fp.slice(1))}" fill="none" stroke="${stroke}" stroke-width="0.75" stroke-dasharray="4 3"/>`);
        g.push(`<polyline points="${pts([fp[0], fp[fp.length - 1]])}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round"/>`);
      } else {
        g.push(`<polygon points="${pts(fp)}" fill="${fill}" stroke="${stroke}" stroke-width="${ob.type === 'cloud' ? 1 : 0.75}"${dash}/>`);
      }
      if (ob.type === 'speaker') {
        const a = T(M.local(ob, -ob.w / 2, ob.d / 2)), b = T(M.local(ob, ob.w / 2, ob.d / 2));
        g.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round"/>`);
        const s = T(M.source(ob));
        g.push(`<circle cx="${f(s.x)}" cy="${f(s.y)}" r="2.5" fill="${SPK[spkIndex.get(ob.id) % SPK.length]}"/>`);
      }
      if (ob.type === 'desk' || ob.type === 'box') {
        const a = T(M.local(ob, -ob.w / 2, ob.d / 2 - Math.min(4, ob.d / 6))), b = T(M.local(ob, ob.w / 2, ob.d / 2 - Math.min(4, ob.d / 6)));
        g.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${stroke}" stroke-width="0.5"/>`);
      }
      const sp = fp.map(T);
      const bb = G.bbox(sp);
      if (ob.type === 'shape' && ob.shape !== 'door' && st.labels) {
        // Name inside the outline when it fits, otherwise above it.
        const fb = G.bbox(fp);
        const c = T(ob.shape === 'polygon' ? { x: (fb.x0 + fb.x1) / 2, y: (fb.y0 + fb.y1) / 2 } : ob);
        const tw = ob.name.length * 6.2;
        if (bb.w > tw + 8 && bb.h > 16 && G.pointInPoly(c, sp)) g.push(txt(c.x, c.y + 4, ob.name, { size: 11, color: stroke, halo: false }));
        else g.push(label(ob, (bb.x0 + bb.x1) / 2, bb.y0 - 5));
      } else g.push(label(ob, (bb.x0 + bb.x1) / 2, bb.y0 - 5));
      return g.join('');
    };
    for (const t of ['rug', 'desk', 'box', 'shape']) for (const ob of byType(t)) o.push(drawSolid(ob));
    o.push(coneLayer);
    for (const t of ['trap', 'panel']) for (const ob of byType(t)) o.push(drawSolid(ob));

    // ---- Walls on top of floor objects
    if (hasRoom) o.push(`<polygon points="${pts(V)}" fill="none" stroke="${COL.wall}" stroke-width="2.5" stroke-linejoin="miter"/>`);
    if (c.sel === 'room' && !ex) o.push(`<polygon points="${pts(V)}" fill="none" stroke="${COL.sel}" stroke-opacity="0.35" stroke-width="8"/>`);

    // ---- Windows and doors: a gap in the wall line, the recess behind it, the glass or door leaf
    for (const ob of byType('opening')) o.push(drawOpening(ob));

    // Wall dimensions
    if (st.wallDims && hasRoom) {
      const g = [];
      for (let i = 0; i < V.length; i++) {
        const a = V[i], b = V[(i + 1) % V.length];
        const L = G.dist(a, b);
        if (L * k < 24) continue;
        const m = T(G.mid(a, b));
        const nn = N[i];
        const out = { x: -nn.x, y: nn.y }; // outward, screen coords
        const vert = Math.abs(nn.x) > 0.7;
        const anchor = vert ? (out.x > 0 ? 'start' : 'end') : 'middle';
        const nm = room.wallNames && room.wallNames[i];
        // Keep the label clear of window and door recesses behind this wall.
        const deep = Math.max(0, ...byType('opening').map((ob) => { const inf = M.openingInfo(room, ob); return inf && inf.i === i ? inf.depth * k + (st.labels ? 14 : 0) : 0; }));
        const bx = m.x + out.x * ((vert ? 8 : 14) + deep), by = m.y + out.y * (14 + deep) + 4;
        g.push(txt(bx, by, fmt(L), { size: 11, color: COL.textSoft, anchor }));
        if (nm && !ex) g.push(txt(bx, vert ? by + 13 : by + out.y * 13, nm, { size: 10, color: '#a3a29d', anchor }));
      }
      o.push(`<g ${FONT}>${g.join('')}</g>`);
    }

    // ---- Listening triangle / direct paths
    const tri = an.triangle;
    if (st.direct) {
      const lis = byType('listener');
      for (const s of speakers) for (const l of lis) {
        const a = T(M.source(s)), b = T(l);
        o.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="#999" stroke-width="0.75"/>`);
      }
    }
    if (st.triangle && tri) {
      const A_ = T(tri.SA), B_ = T(tri.SB), L_ = T(tri.L);
      o.push(`<polygon points="${f(A_.x)},${f(A_.y)} ${f(B_.x)},${f(B_.y)} ${f(L_.x)},${f(L_.y)}" fill="none" stroke="#52514e" stroke-width="0.75"/>`);
      const cen = { x: (A_.x + B_.x + L_.x) / 3, y: (A_.y + B_.y + L_.y) / 3 };
      const sideLab = (p, q, val) => {
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        const d = G.norm(G.sub(m, cen));
        return txt(m.x + d.x * 12, m.y + d.y * 12 + 4, fmt(val), { size: 11, color: '#52514e' });
      };
      const g = [sideLab(A_, B_, tri.base), sideLab(A_, L_, tri.dA), sideLab(B_, L_, tri.dB)];
      // Angle at listener
      const a1 = Math.atan2(A_.y - L_.y, A_.x - L_.x), a2 = Math.atan2(B_.y - L_.y, B_.x - L_.x);
      let da = a2 - a1;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      const rr = 26, arc = [];
      for (let i = 0; i <= 16; i++) { const an_ = a1 + (da * i) / 16; arc.push(f(L_.x + Math.cos(an_) * rr) + ',' + f(L_.y + Math.sin(an_) * rr)); }
      g.push(`<polyline points="${arc.join(' ')}" fill="none" stroke="#52514e" stroke-width="0.75"/>`);
      const am = a1 + da / 2;
      g.push(txt(L_.x + Math.cos(am) * 42, L_.y + Math.sin(am) * 42 + 4, fmt(tri.angle) + '°', { size: 11, color: '#52514e' }));
      o.push(`<g ${FONT}>${g.join('')}</g>`);
    }

    // ---- Reflections
    const reflVisible = (r) => {
      if (r.surface === 'wall' && !st.refl) return false;
      if (r.surface === 'ceiling' && !st.reflCeil) return false;
      if (r.surface === 'floor' && !st.reflFloor) return false;
      if (st.hideCovered && r.covered) return false;
      if (st.hideOutside && !r.inCone) return false;
      return true;
    };
    const refl = an.refl.filter(reflVisible);

    // Mirror-image speakers: each visible wall reflection's speaker mirrored across that wall.
    // The image's acoustic centre lies on the straight line through the reflection point to the listener.
    if (st.images) {
      const g = [], labs = [], seen = new Set();
      for (const r of refl) {
        if (r.surface !== 'wall') continue;
        const col = SPK[r.si % SPK.length];
        const a = r.line ? r.line.a : V[r.wall], b = r.line ? r.line.b : V[(r.wall + 1) % V.length];
        const Si = G.reflect(r.S, a, b);
        const si = T(Si), p = T(r.P);
        g.push(`<line x1="${f(si.x)}" y1="${f(si.y)}" x2="${f(p.x)}" y2="${f(p.y)}" stroke="${col}" stroke-width="0.9" stroke-opacity="0.55" stroke-dasharray="2 3"/>`);
        const key = r.spk.id + '|' + r.wall + (r.opening ? 'o' + r.opening.id : '');
        if (seen.has(key)) continue;
        seen.add(key);
        const s = r.spk;
        const fp = M.footprint(s).map((q) => G.reflect(q, a, b));
        const f1 = T(G.reflect(M.local(s, -s.w / 2, s.d / 2), a, b)), f2 = T(G.reflect(M.local(s, s.w / 2, s.d / 2), a, b));
        g.push(`<polygon points="${pts(fp)}" fill="#fff" fill-opacity="0.6" stroke="${col}" stroke-opacity="0.7" stroke-width="0.9" stroke-dasharray="3 2"/>`);
        g.push(`<line x1="${f(f1.x)}" y1="${f(f1.y)}" x2="${f(f2.x)}" y2="${f(f2.y)}" stroke="${col}" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round"/>`);
        g.push(`<circle cx="${f(si.x)}" cy="${f(si.y)}" r="3" fill="#fff" stroke="${col}" stroke-width="1.3"/>`);
        if (st.labels) {
          const out = { x: -N[r.wall].x, y: N[r.wall].y };   // outward, screen coords
          const bb = G.bbox(fp.map(T));
          const lx = out.x > 0.7 ? bb.x1 + 6 : out.x < -0.7 ? bb.x0 - 6 : (bb.x0 + bb.x1) / 2;
          const ly = out.y > 0.7 ? bb.y1 + 13 : out.y < -0.7 ? bb.y0 - 6 : (bb.y0 + bb.y1) / 2 + 4;
          const anchor = out.x > 0.7 ? 'start' : out.x < -0.7 ? 'end' : 'middle';
          labs.push(txt(lx, ly, s.name + '′', { size: 10.5, color: col, anchor }));
        }
      }
      o.push(g.join(''));
      o.push(`<g ${FONT}>${labs.join('')}</g>`);
    }
    {
      const lines = [], marks = [], labs = [];
      for (const r of refl) {
        const col = SPK[r.si % SPK.length];
        const hl = c.hl === r.key;
        const p = T(r.P);
        if (r.surface === 'wall') {
          const a = T(r.S), b = T(r.L);
          let style = `stroke="${col}" stroke-width="${hl ? 3 : 1.4}"`;
          if (r.covered) style += ` stroke-dasharray="5 4" stroke-opacity="${hl ? 1 : 0.55}"`;
          else if (!r.inCone) style += ` stroke-dasharray="1.5 3" stroke-opacity="${hl ? 1 : 0.6}"`;
          lines.push(`<polyline points="${f(a.x)},${f(a.y)} ${f(p.x)},${f(p.y)} ${f(b.x)},${f(b.y)}" fill="none" ${style}/>`);
        }
        const fill = r.covered ? '#fff' : col;
        const stroke = r.covered ? COL.covered : '#fff';
        const sw = r.covered ? 1.6 : 1;
        const rad = hl ? 6 : 4;
        if (r.surface === 'wall') marks.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${rad}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
        else if (r.surface === 'ceiling') marks.push(`<path d="M${f(p.x)} ${f(p.y - rad - 1)}L${f(p.x + rad + 1)} ${f(p.y)}L${f(p.x)} ${f(p.y + rad + 1)}L${f(p.x - rad - 1)} ${f(p.y)}Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
        else marks.push(`<rect x="${f(p.x - rad)}" y="${f(p.y - rad)}" width="${rad * 2}" height="${rad * 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
        if (st.reflLabels) {
          if (r.surface === 'wall') {
            const nn = N[r.wall];
            labs.push(txt(p.x + nn.x * 16, p.y - nn.y * 16 + 4, fmt(r.inc, 0) + '°', { size: 10.5, color: col }));
          } else {
            labs.push(txt(p.x + 9, p.y - 7, (r.surface === 'ceiling' ? 'C ' : 'F ') + fmt(r.inc, 0) + '°', { size: 10.5, color: col, anchor: 'start' }));
          }
        }
      }
      o.push(lines.join(''));
      o.push(marks.join(''));
      o.push(`<g ${FONT}>${labs.join('')}</g>`);
    }

    // ---- Speakers, listeners, clouds on top
    for (const t of ['speaker', 'listener', 'cloud']) for (const ob of byType(t)) o.push(drawSolid(ob));

    // ---- Measurements
    const drawDim = (a, b, sel, preview) => {
      const A_ = T(a), B_ = T(b);
      const d = G.norm(G.sub(B_, A_)), nrm = { x: -d.y, y: d.x };
      const col = sel ? COL.sel : '#262626';
      const g = [`<line x1="${f(A_.x)}" y1="${f(A_.y)}" x2="${f(B_.x)}" y2="${f(B_.y)}" stroke="${col}" stroke-width="${sel ? 1.6 : 1}"${preview ? ' stroke-dasharray="4 3"' : ''}/>`];
      for (const q of [A_, B_]) g.push(`<line x1="${f(q.x - nrm.x * 6)}" y1="${f(q.y - nrm.y * 6)}" x2="${f(q.x + nrm.x * 6)}" y2="${f(q.y + nrm.y * 6)}" stroke="${col}" stroke-width="1"/>`);
      for (const q of [A_, B_]) g.push(`<circle cx="${f(q.x)}" cy="${f(q.y)}" r="3" fill="${COL.point}" stroke="#0d3c73" stroke-width="0.6"/>`);
      const m = G.mid(A_, B_);
      let side = nrm.y > 0 ? -1 : 1;
      g.push(txt(m.x + nrm.x * 11 * side, m.y + nrm.y * 11 * side + 4, fmt(G.dist(a, b)) + ' cm', { size: 11.5, color: col }));
      return g.join('');
    };
    const drawAngle = (a, b, cc, sel, preview) => {
      const A_ = T(a), B_ = T(b), C_ = T(cc);
      const col = sel ? COL.sel : '#262626';
      const g = [`<polyline points="${f(A_.x)},${f(A_.y)} ${f(B_.x)},${f(B_.y)} ${f(C_.x)},${f(C_.y)}" fill="none" stroke="${col}" stroke-width="${sel ? 1.6 : 1}"${preview ? ' stroke-dasharray="4 3"' : ''}/>`];
      const a1 = Math.atan2(A_.y - B_.y, A_.x - B_.x), a2 = Math.atan2(C_.y - B_.y, C_.x - B_.x);
      let da = a2 - a1;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      const arc = [`${f(B_.x)},${f(B_.y)}`];
      for (let i = 0; i <= 20; i++) { const t = a1 + (da * i) / 20; arc.push(f(B_.x + Math.cos(t) * 26) + ',' + f(B_.y + Math.sin(t) * 26)); }
      g.push(`<polygon points="${arc.join(' ')}" fill="#007a3d" fill-opacity="0.12" stroke="#007a3d" stroke-width="0.8"/>`);
      for (const q of [A_, B_, C_]) g.push(`<circle cx="${f(q.x)}" cy="${f(q.y)}" r="3" fill="${COL.point}" stroke="#0d3c73" stroke-width="0.6"/>`);
      const am = a1 + da / 2;
      g.push(txt(B_.x + Math.cos(am) * 44, B_.y + Math.sin(am) * 44 + 4, fmt(G.angleBetween(G.sub(a, b), G.sub(cc, b))) + '°', { size: 11.5, color: '#007a3d' }));
      return g.join('');
    };
    const dg = [];
    for (const ob of byType('dim')) dg.push(drawDim(M.resolvePt(P, ob.a), M.resolvePt(P, ob.b), c.sel === ob.id && !ex));
    for (const ob of byType('angle')) dg.push(drawAngle(M.resolvePt(P, ob.a), M.resolvePt(P, ob.b), M.resolvePt(P, ob.c), c.sel === ob.id && !ex));
    o.push(`<g ${FONT}>${dg.join('')}</g>`);

    if (!ex) {
      // ---- Selection, live dimensions, handles
      const selObj = P.objects.find((x) => x.id === c.sel);
      if (c.hover && c.hover !== c.sel) {
        const ho = P.objects.find((x) => x.id === c.hover);
        if (ho && M.isSolid(ho)) o.push(`<polygon points="${pts(M.footprint(ho))}" fill="none" stroke="${COL.sel}" stroke-opacity="0.55" stroke-width="1.5"/>`);
        if (c.hover === 'room' && hasRoom) o.push(`<polygon points="${pts(V)}" fill="none" stroke="${COL.sel}" stroke-opacity="0.25" stroke-width="6"/>`);
      }
      if (selObj && M.isSolid(selObj)) {
        o.push(`<polygon points="${pts(M.footprint(selObj))}" fill="${COL.sel}" fill-opacity="0.08" stroke="${COL.sel}" stroke-width="1.5"/>`);
        if (st.liveDims && hasRoom) o.push(R.liveDims(P, selObj, T, N));
        if (selObj.locked) {
          const q = T(R.rotHandle(selObj, k));
          o.push(`<g transform="translate(${f(q.x - 5)} ${f(q.y - 6)})"><title>Locked</title><rect x="0" y="5" width="10" height="7.5" rx="1.2" fill="${COL.sel}"/><path d="M2.3 5V3.4a2.7 2.7 0 0 1 5.4 0V5" fill="none" stroke="${COL.sel}" stroke-width="1.5"/></g>`);
        }
      }
      if (selObj && M.hasYaw(selObj) && !selObj.locked) {
        const hp = R.rotHandle(selObj, k);
        const base = T(selObj.type === 'listener' ? G.add(selObj, G.mul(G.dir(selObj.yaw), selObj.r)) : M.local(selObj, 0, selObj.d / 2));
        const h = T(hp);
        o.push(`<line x1="${f(base.x)}" y1="${f(base.y)}" x2="${f(h.x)}" y2="${f(h.y)}" stroke="${COL.sel}" stroke-width="1"/>`);
        o.push(`<circle cx="${f(h.x)}" cy="${f(h.y)}" r="5.5" fill="#fff" stroke="${COL.sel}" stroke-width="1.5"/>`);
        o.push(`<path d="M${f(h.x - 2.5)} ${f(h.y)}a2.5 2.5 0 1 1 2.5 2.5" fill="none" stroke="${COL.sel}" stroke-width="1"/>`);
      }
      if (M.isPolyShape(selObj) && !selObj.locked) {
        const Wp = M.footprint(selObj), g = [];
        for (let i = 0; i < Wp.length; i++) {
          const m = T(G.mid(Wp[i], Wp[(i + 1) % Wp.length]));
          g.push(`<circle cx="${f(m.x)}" cy="${f(m.y)}" r="4" fill="#fff" stroke="#999" stroke-width="1"/><path d="M${f(m.x - 2)} ${f(m.y)}h4M${f(m.x)} ${f(m.y - 2)}v4" stroke="#777" stroke-width="1"/>`);
        }
        Wp.forEach((p, i) => {
          const q = T(p);
          g.push(`<rect x="${f(q.x - 4)}" y="${f(q.y - 4)}" width="8" height="8" fill="${c.selVertex === i ? COL.sel : '#fff'}" stroke="${COL.sel}" stroke-width="1.5"/>`);
        });
        o.push(g.join(''));
      }
      if (c.sel === 'room' && hasRoom) {
        const g = [];
        for (let i = 0; i < V.length; i++) {
          const m = T(G.mid(V[i], V[(i + 1) % V.length]));
          g.push(`<circle cx="${f(m.x)}" cy="${f(m.y)}" r="4" fill="#fff" stroke="#999" stroke-width="1"/><path d="M${f(m.x - 2)} ${f(m.y)}h4M${f(m.x)} ${f(m.y - 2)}v4" stroke="#777" stroke-width="1"/>`);
        }
        V.forEach((p, i) => {
          const q = T(p);
          const act = c.selVertex === i;
          g.push(`<rect x="${f(q.x - 4.5)}" y="${f(q.y - 4.5)}" width="9" height="9" fill="${act ? COL.sel : '#fff'}" stroke="${COL.sel}" stroke-width="1.5"/>`);
        });
        o.push(g.join(''));
      }
      // ---- Tool preview
      const pv = c.preview;
      if (pv && pv.mouse) {
        if (pv.tool === 'shape' && pv.rect) {
          const a = pv.rect, b = pv.mouse;
          const q = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
          o.push(`<polygon points="${pts(q)}" fill="${COL.sel}" fill-opacity="0.06" stroke="${COL.sel}" stroke-width="1.2" stroke-dasharray="5 3"/>`);
          const m = T({ x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) });
          o.push(`<g ${FONT}>${txt(m.x, m.y - 6, fmt(Math.abs(b.x - a.x)) + ' × ' + fmt(Math.abs(b.y - a.y)) + ' cm', { size: 11.5, color: COL.sel })}</g>`);
        }
        if ((pv.tool === 'room' || pv.tool === 'outline') && pv.pts.length) {
          const all = pv.pts.concat([pv.mouse]);
          o.push(`<polyline points="${pts(all)}" fill="none" stroke="${pv.tool === 'room' ? COL.wall : COL.sel}" stroke-width="${pv.tool === 'room' ? 2 : 1.2}" stroke-dasharray="6 4"/>`);
          const lg = [];
          pv.pts.forEach((p, i) => {
            const q = T(p);
            lg.push(`<rect x="${f(q.x - 4)}" y="${f(q.y - 4)}" width="8" height="8" fill="${i === 0 ? COL.sel : '#fff'}" stroke="${COL.sel}" stroke-width="1.5"/>`);
          });
          const last = pv.pts[pv.pts.length - 1];
          const m = T(G.mid(last, pv.mouse));
          lg.push(`<g ${FONT}>${txt(m.x, m.y - 8, fmt(G.dist(last, pv.mouse)) + ' cm', { size: 11.5, color: COL.sel })}</g>`);
          o.push(lg.join(''));
        }
        if (pv.tool === 'dim' && pv.pts.length === 1) o.push(`<g ${FONT}>${drawDim(pv.pts[0], pv.mouse, true, true)}</g>`);
        if (pv.tool === 'angle' && pv.pts.length === 1) o.push(`<g ${FONT}>${drawDim(pv.pts[0], pv.mouse, true, true)}</g>`);
        if (pv.tool === 'angle' && pv.pts.length === 2) o.push(`<g ${FONT}>${drawAngle(pv.pts[0], pv.pts[1], pv.mouse, true, true)}</g>`);
      }
      if (c.align) {
        // Alignment guides: dashed line from the point lined up with, a little past the dragged point.
        for (const g of c.align) {
          const A_ = T(g.from), B_ = T(g.to);
          const dir = Math.sign(g.ax === 'x' ? B_.y - A_.y : B_.x - A_.x) || 1;
          const ext = 14 * dir;
          const x2 = g.ax === 'x' ? A_.x : B_.x + ext, y2 = g.ax === 'x' ? B_.y + ext : A_.y;
          o.push(`<line x1="${f(A_.x)}" y1="${f(A_.y)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${COL.sel}" stroke-width="1" stroke-dasharray="4 3"/>`);
          o.push(`<path d="M${f(A_.x - 3)} ${f(A_.y - 3)}l6 6M${f(A_.x + 3)} ${f(A_.y - 3)}l-6 6" stroke="${COL.sel}" stroke-width="1.3"/>`);
        }
      }
      if (c.guide) {
        const q = T(c.guide.p);
        o.push(c.guide.horiz
          ? `<line x1="0" y1="${f(q.y)}" x2="${W}" y2="${f(q.y)}" stroke="${COL.sel}" stroke-width="1" stroke-dasharray="6 4" stroke-opacity="0.7"/>`
          : `<line x1="${f(q.x)}" y1="0" x2="${f(q.x)}" y2="${H}" stroke="${COL.sel}" stroke-width="1" stroke-dasharray="6 4" stroke-opacity="0.7"/>`);
      }
      if (c.snap && c.snap.kind === 'anchor') {
        const q = T(c.snap.p);
        o.push(`<circle cx="${f(q.x)}" cy="${f(q.y)}" r="7" fill="none" stroke="${COL.sel}" stroke-width="1.5"/>`);
      } else if (c.snap && c.snap.kind === 'perp') {
        // Right-angle mark at the foot of the perpendicular, and the line it sits on.
        const q = T(c.snap.p), A_ = T(c.snap.a), B_ = T(c.snap.b), F_ = T(c.snap.from);
        const t = G.norm(G.sub(B_, A_)), nrm = G.norm(G.sub(F_, q));
        const s = 9;
        o.push(`<line x1="${f(A_.x)}" y1="${f(A_.y)}" x2="${f(B_.x)}" y2="${f(B_.y)}" stroke="${COL.sel}" stroke-opacity="0.5" stroke-width="3"/>`);
        o.push(`<path d="M${f(q.x + t.x * s)} ${f(q.y + t.y * s)}L${f(q.x + t.x * s + nrm.x * s)} ${f(q.y + t.y * s + nrm.y * s)}L${f(q.x + nrm.x * s)} ${f(q.y + nrm.y * s)}" fill="none" stroke="${COL.sel}" stroke-width="1.5"/>`);
        o.push(`<circle cx="${f(q.x)}" cy="${f(q.y)}" r="3.5" fill="${COL.sel}"/>`);
      } else if (c.snap && c.snap.kind === 'hit') {
        const q = T(c.snap.p);
        o.push(`<circle cx="${f(q.x)}" cy="${f(q.y)}" r="5" fill="none" stroke="${COL.sel}" stroke-width="1.5"/><circle cx="${f(q.x)}" cy="${f(q.y)}" r="2" fill="${COL.sel}"/>`);
      } else if (c.snap && c.snap.kind === 'wall') {
        const q = T(c.snap.p);
        o.push(`<path d="M${f(q.x - 5)} ${f(q.y - 5)}l10 10M${f(q.x + 5)} ${f(q.y - 5)}l-10 10" stroke="${COL.sel}" stroke-width="1.5"/>`);
      }
    }
    return o.join('');
  };

  R.rotHandle = (ob, k) => {
    const F = G.dir(ob.yaw);
    const r = ob.type === 'listener' ? ob.r : ob.d / 2;
    return G.add(ob, G.mul(F, r + 30 / k));
  };

  // Distances from the selected object to the nearest walls (dashed, purple).
  R.liveDims = (P, ob, T, N) => {
    const V = P.room.vertices, n = V.length;
    if (ob.type === 'opening') {
      // Distances along the wall from each end of the wall to the opening.
      const inf = M.openingInfo(P.room, ob);
      if (!inf) return '';
      const g = [], off = G.mul(inf.n, 14 / 1);
      for (const [p0, p1, d] of [[inf.a, inf.A0, inf.u0], [inf.A1, inf.b, inf.len - inf.u1]]) {
        if (d < 0.5) continue;
        const a = T(G.add(p0, off)), b = T(G.add(p1, off));
        g.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${COL.sel}" stroke-width="1" stroke-dasharray="3 2"/>`);
        const m = G.mid(a, b);
        g.push(txt(m.x, m.y - 5, fmt(d), { size: 11, color: COL.sel }));
      }
      return `<g ${FONT}>${g.join('')}</g>`;
    }
    const pts = ob.type === 'listener' ? [{ x: ob.x, y: ob.y }] : M.footprint(ob);
    const cands = [];
    for (let i = 0; i < n; i++) {
      const a = V[i], b = V[(i + 1) % n];
      let best = null;
      for (const p of pts) {
        const pr = G.project(p, a, b);
        if (pr.t < 0 || pr.t > 1) continue;
        const d = G.dot(G.sub(p, a), N[i]);
        if (d < -0.5) continue;
        if (!best || d < best.d) best = { d, p, foot: pr.p, i };
      }
      if (best) cands.push(best);
    }
    cands.sort((x, y) => x.d - y.d);
    const pick = [];
    for (const cnd of cands) {
      if (pick.length >= 2) break;
      if (pick.every((q) => Math.abs(G.dot(N[q.i], N[cnd.i])) < 0.87)) pick.push(cnd);
    }
    const g = [];
    for (const q of pick) {
      if (q.d < 0.05) continue;
      const a = T(q.p), b = T(q.foot);
      g.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${COL.sel}" stroke-width="1" stroke-dasharray="3 2"/>`);
      const m = G.mid(a, b);
      const horiz = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
      g.push(txt(m.x + (horiz ? 0 : 6), m.y + (horiz ? -6 : 4), fmt(q.d), { size: 11, color: COL.sel, anchor: horiz ? 'middle' : 'start' }));
    }
    return `<g ${FONT}>${g.join('')}</g>`;
  };

  // ---- Standalone SVG export
  R.exportSVG = (P, an, opts) => {
    opts = opts || {};
    const all = P.room.vertices.slice();
    for (const ob of P.objects) if (ob.visible !== false && M.isSolid(ob)) all.push(...M.footprint(ob));
    const bb = all.length ? G.bbox(all) : { x0: 0, y0: 0, x1: 400, y1: 300, w: 400, h: 300 };
    const k = Math.min(900 / Math.max(bb.w, 1), 650 / Math.max(bb.h, 1));
    const margin = 64;
    const planW = bb.w * k + margin * 2, planH = bb.h * k + margin * 2;
    const W = Math.max(Math.round(planW), 620);
    const titleH = 36;
    const view = { cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, k };
    const body = R.scene({ project: P, view, W, H: Math.round(planH), analysis: an, exportMode: true, exportGrid: opts.grid });

    // Legend
    const items = [];
    const present = (t) => P.objects.some((o) => o.type === t && o.visible !== false);
    for (const t of ['panel', 'trap', 'cloud', 'rug', 'desk']) if (present(t)) items.push({ kind: 'swatch', t, label: M.TYPES[t].label });
    const st = P.settings;
    const speakers = P.objects.filter((o) => o.type === 'speaker' && o.visible !== false);
    if (st.refl || st.reflCeil || st.reflFloor) {
      speakers.forEach((s, i) => items.push({ kind: 'line', col: SPK[i % SPK.length], label: 'Reflection, ' + s.name }));
      items.push({ kind: 'line', col: '#666', dash: '5 4', op: 0.55, label: 'Path hits absorber' });
      items.push({ kind: 'line', col: '#666', dash: '1.5 3', label: 'Outside dispersion' });
      items.push({ kind: 'mark', label: 'Reflection point: open = covered' });
      if (st.reflCeil) items.push({ kind: 'diamond', label: 'Ceiling reflection (C)' });
      if (st.reflFloor) items.push({ kind: 'square', label: 'Floor reflection (F)' });
    }
    const cols = Math.max(1, Math.floor((W - 40) / 210));
    const rows = Math.ceil(items.length / cols);
    const legH = rows * 22 + 54;
    const H = titleH + Math.round(planH) + legH;
    const lg = [];
    const ly0 = titleH + Math.round(planH) + 6;
    items.forEach((it, idx) => {
      const x = 24 + (idx % cols) * 210, y = ly0 + Math.floor(idx / cols) * 22;
      if (it.kind === 'swatch') {
        const [fill, stroke] = STYLE[it.t];
        lg.push(`<rect x="${x}" y="${y}" width="16" height="11" fill="${fill}" stroke="${stroke}" stroke-width="0.75"${it.t === 'cloud' ? ' stroke-dasharray="3 2"' : ''}/>`);
      } else if (it.kind === 'line') {
        lg.push(`<line x1="${x}" y1="${y + 6}" x2="${x + 24}" y2="${y + 6}" stroke="${it.col}" stroke-width="1.4"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}${it.op ? ` stroke-opacity="${it.op}"` : ''}/>`);
      } else if (it.kind === 'mark') {
        lg.push(`<circle cx="${x + 5}" cy="${y + 6}" r="4" fill="#666"/><circle cx="${x + 17}" cy="${y + 6}" r="4" fill="#fff" stroke="${COL.covered}" stroke-width="1.6"/>`);
      } else if (it.kind === 'diamond') {
        lg.push(`<path d="M${x + 8} ${y + 1}l5 5l-5 5l-5 -5z" fill="#666"/>`);
      } else {
        lg.push(`<rect x="${x + 4}" y="${y + 2}" width="8" height="8" fill="#666"/>`);
      }
      lg.push(txt(x + 32, y + 10, it.label, { size: 12, anchor: 'start', halo: false }));
    });
    // Scale bar
    const sbLen = G.nice(120 / k);
    const sy = H - 22;
    lg.push(`<path d="M24 ${sy}v-5M24 ${sy}h${f(sbLen * k)}v-5" fill="none" stroke="${COL.text}" stroke-width="1"/>`);
    lg.push(txt(24 + sbLen * k + 8, sy, fmt(sbLen) + ' cm', { size: 11, anchor: 'start', halo: false }));
    lg.push(txt(W - 24, sy, `Room height ${fmt(P.room.height)} cm · 1:${Math.round(37.795 / k)} at 96 dpi`, { size: 11, anchor: 'end', halo: false, color: COL.textSoft }));

    const title = esc(P.name || 'Room plan');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${FONT}>` +
      `<title>${title}</title><rect width="${W}" height="${H}" fill="#fff"/>` +
      txt(24, 24, P.name || 'Room plan', { size: 15, anchor: 'start', weight: 500, halo: false, color: '#222' }) +
      `<g transform="translate(0,${titleH})">${body}</g><g>${lg.join('')}</g></svg>`;
  };
})((window.RA = window.RA || {}));
