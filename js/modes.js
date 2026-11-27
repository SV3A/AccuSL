// Room modes (low-frequency wave acoustics) for the planner's room: the floor plan extruded to the
// ceiling height, with rigid walls, a flat floor and a flat ceiling.
// Such a room separates: p(x, y, z) = ψ(x, y) · cos(nπz / H), with k² = k_xy² + (nπ / H)².
// The plan modes ψ come from the 2D Helmholtz problem with Neumann (rigid) walls, solved on a grid
// (finite volumes, cells whose centre lies inside the room) by shift-invert Lanczos; a rectangular room
// uses the exact solution instead. Losses: per-mode damping from the absorption of the surfaces each
// mode presses on (Kuttruff: δ = c / 8V · Σ α ∫ψ² dS, ψ normalised to mean square 1).
// Response: modal sum for point sources at the speakers' acoustic centres, relative to the free field.
(function (RA) {
  'use strict';
  const G = RA.geom;
  const MO = (RA.modes = {});

  MO.C = 343;       // speed of sound, m/s (20 °C)
  MO.TARGET_CELLS = 3200;
  MO.FMAX_SOLVE = 500;
  // Low-frequency -3 dB point of each speaker model (free-field datasheet value); used as a 4th-order roll-off.
  MO.ROLLOFF = { 'Neumann KH 120 II': 44, Generic: 50 };

  const TWO_PI = 2 * Math.PI;

  // ------------------------------------------------------------------ grid over the floor plan
  MO.grid = (V, target) => {
    const bb = G.bbox(V), A = Math.abs(G.area(V));
    const h0 = Math.sqrt(A / (target || MO.TARGET_CELLS));
    const nx = Math.max(6, Math.round(bb.w / h0)), ny = Math.max(6, Math.round(bb.h / h0));
    const hx = bb.w / nx, hy = bb.h / ny;
    const id = new Int32Array(nx * ny).fill(-1);
    const ci = [], cj = [];
    let n = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (G.pointInPoly({ x: bb.x0 + (i + 0.5) * hx, y: bb.y0 + (j + 0.5) * hy }, V)) { id[j * nx + i] = n++; ci.push(i); cj.push(j); }
      }
    }
    return { V, bb, nx, ny, hx, hy, id, n, ci: Int32Array.from(ci), cj: Int32Array.from(cj) };
  };
  const cellAt = (gr, i, j) => (i < 0 || j < 0 || i >= gr.nx || j >= gr.ny ? -1 : gr.id[j * gr.nx + i]);
  MO.cellCentre = (gr, c) => ({ x: gr.bb.x0 + (gr.ci[c] + 0.5) * gr.hx, y: gr.bb.y0 + (gr.cj[c] + 0.5) * gr.hy });

  // Bilinear weights over cell centres for a plan point (cm); cells outside the room drop out.
  MO.sampler = (gr, p) => {
    const fx = (p.x - gr.bb.x0) / gr.hx - 0.5, fy = (p.y - gr.bb.y0) / gr.hy - 0.5;
    const i0 = Math.floor(fx), j0 = Math.floor(fy), tx = fx - i0, ty = fy - j0;
    const idx = [], w = [];
    let ws = 0;
    for (const [di, dj, ww] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
      const c = cellAt(gr, i0 + di, j0 + dj);
      if (c >= 0 && ww > 1e-9) { idx.push(c); w.push(ww); ws += ww; }
    }
    if (ws < 0.05) {
      // Near a corner of the staircase: take the nearest inside cell.
      let best = -1, bd = Infinity;
      const ic = Math.round(fx), jc = Math.round(fy);
      for (let r = 0; r <= 4 && best < 0; r++) {
        for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
          const c = cellAt(gr, ic + di, jc + dj);
          if (c < 0) continue;
          const d = Math.hypot(ic + di - fx, jc + dj - fy);
          if (d < bd) { bd = d; best = c; }
        }
      }
      return best < 0 ? { idx: [], w: [] } : { idx: [best], w: [1] };
    }
    return { idx, w: w.map((x) => x / ws) };
  };
  const sample = (u, s) => { let v = 0; for (let k = 0; k < s.idx.length; k++) v += u[s.idx[k]] * s.w[k]; return v; };

  // ------------------------------------------------------------------ sparse operator: banded Cholesky of K + εI
  // K is the finite-volume Laplacian with rigid walls (no flux through faces to outside cells), in 1/m².
  function bandedSystem(gr, eps) {
    const { n, nx } = gr;
    const ax = 1 / Math.pow(gr.hx / 100, 2), ay = 1 / Math.pow(gr.hy / 100, 2);
    let b = 1;
    for (let c = 0; c < n; c++) { const up = cellAt(gr, gr.ci[c], gr.cj[c] + 1); if (up >= 0) b = Math.max(b, up - c); }
    const W = b + 1, L = new Float64Array(n * W); // L[i*W + (i-j)] = element (i, j), j <= i
    for (let c = 0; c < n; c++) {
      const i = gr.ci[c], j = gr.cj[c];
      let diag = eps;
      const l = cellAt(gr, i - 1, j), r = cellAt(gr, i + 1, j), dn = cellAt(gr, i, j - 1), up = cellAt(gr, i, j + 1);
      if (l >= 0) { diag += ax; L[c * W + (c - l)] = -ax; }
      if (r >= 0) diag += ax;
      if (dn >= 0) { diag += ay; L[c * W + (c - dn)] = -ay; }
      if (up >= 0) diag += ay;
      L[c * W] = diag;
    }
    // In-place banded Cholesky.
    for (let i = 0; i < n; i++) {
      const j0 = Math.max(0, i - b);
      for (let j = j0; j <= i; j++) {
        let s = L[i * W + (i - j)];
        const k0 = Math.max(j0, j - b);
        for (let k = k0; k < j; k++) s -= L[i * W + (i - k)] * L[j * W + (j - k)];
        if (i === j) L[i * W] = Math.sqrt(Math.max(s, 1e-300));
        else L[i * W + (i - j)] = s / L[j * W];
      }
    }
    const solve = (x) => {
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let s = x[i];
        for (let k = Math.max(0, i - b); k < i; k++) s -= L[i * W + (i - k)] * y[k];
        y[i] = s / L[i * W];
      }
      for (let i = n - 1; i >= 0; i--) {
        let s = y[i];
        const k1 = Math.min(n - 1, i + b);
        for (let k = i + 1; k <= k1; k++) s -= L[k * W + (k - i)] * y[k];
        y[i] = s / L[i * W];
      }
      return y;
    };
    return { solve, band: b };
  }

  // ------------------------------------------------------------------ symmetric tridiagonal eigenproblem (implicit QL)
  // d: diagonal (m), e: off-diagonal (m-1). Z: rows to rotate along (each a Float64Array(m)); pass the full
  // identity for eigenvectors (Z[k][i] = component k of vector i), or only the last row for convergence tests.
  function tqli(d0, e0, Z) {
    const m = d0.length, d = Float64Array.from(d0), e = new Float64Array(m);
    for (let i = 0; i < m - 1; i++) e[i] = e0[i];
    for (let l = 0; l < m; l++) {
      let iter = 0, mm;
      do {
        for (mm = l; mm < m - 1; mm++) {
          const dd = Math.abs(d[mm]) + Math.abs(d[mm + 1]);
          if (Math.abs(e[mm]) <= 1e-15 * dd) break;
        }
        if (mm !== l) {
          if (iter++ === 60) break;
          let g = (d[l + 1] - d[l]) / (2 * e[l]);
          let r = Math.hypot(g, 1);
          g = d[mm] - d[l] + e[l] / (g + (g >= 0 ? Math.abs(r) : -Math.abs(r)));
          let s = 1, c = 1, p = 0, i;
          for (i = mm - 1; i >= l; i--) {
            let f = s * e[i];
            const bb = c * e[i];
            r = Math.hypot(f, g);
            e[i + 1] = r;
            if (r === 0) { d[i + 1] -= p; e[mm] = 0; break; }
            s = f / r; c = g / r;
            g = d[i + 1] - p;
            r = (d[i] - g) * s + 2 * c * bb;
            p = s * r;
            d[i + 1] = g + p;
            g = c * r - bb;
            for (const z of Z) { f = z[i + 1]; z[i + 1] = s * z[i] + c * f; z[i] = c * z[i] - s * f; }
          }
          if (r === 0 && i >= l) continue;
          d[l] -= p; e[l] = g; e[mm] = 0;
        }
      } while (mm !== l);
    }
    return d;
  }

  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const axpy = (y, a, x) => { for (let i = 0; i < y.length; i++) y[i] += a * x[i]; };
  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }

  // One Lanczos run on op = (K + εI)⁻¹, kept orthogonal to the already locked eigenvectors.
  // Returns the converged eigenpairs with λ ≤ lmax.
  function lanczosRun(op, n, locked, lmax, eps, seed) {
    const rand = rng(seed);
    let q = new Float64Array(n);
    for (let i = 0; i < n; i++) q[i] = rand();
    for (let pass = 0; pass < 2; pass++) for (const v of locked) axpy(q, -dot(v, q), v);
    let nq = Math.sqrt(dot(q, q));
    if (nq < 1e-12) return [];
    q = q.map((x) => x / nq);
    const Q = [q], al = [], be = [];
    const maxSteps = Math.max(1, n - locked.length);
    let prev = -1;
    const conv = (theta, res) => res <= 1e-8 * theta;
    for (let j = 0; j < maxSteps; j++) {
      const w = op(Q[j]);
      const a = dot(Q[j], w);
      al.push(a);
      axpy(w, -a, Q[j]);
      if (j > 0) axpy(w, -be[j - 1], Q[j - 1]);
      for (let pass = 0; pass < 2; pass++) {
        for (const v of locked) axpy(w, -dot(v, w), v);
        for (const v of Q) axpy(w, -dot(v, w), v);
      }
      const b = Math.sqrt(dot(w, w));
      const last = j === maxSteps - 1 || b <= 1e-12 * Math.abs(a);
      if (last || (j >= 19 && (j + 1) % 10 === 0)) {
        const m = j + 1, zl = new Float64Array(m);
        zl[m - 1] = 1;
        const th = tqli(al, be, [zl]);
        let below = 0, allConv = true;
        for (let i = 0; i < m; i++) {
          if (!(th[i] > 0) || 1 / th[i] - eps > lmax) continue;
          below++;
          if (!conv(th[i], b * Math.abs(zl[i]))) allConv = false;
        }
        if (last || (allConv && below === prev)) {
          const Z = [];
          for (let k = 0; k < m; k++) { const r = new Float64Array(m); r[k] = 1; Z.push(r); }
          const th2 = tqli(al, be, Z);
          const out = [];
          for (let i = 0; i < m; i++) {
            if (!(th2[i] > 0)) continue;
            const lam = 1 / th2[i] - eps;
            if (lam > lmax || !conv(th2[i], b * Math.abs(Z[m - 1][i]))) continue;
            const x = new Float64Array(n);
            for (let k = 0; k < m; k++) axpy(x, Z[k][i], Q[k]);
            const nx = Math.sqrt(dot(x, x));
            out.push({ lam: Math.max(0, lam), u: x.map((v) => v / nx) });
          }
          return out;
        }
        prev = below;
      }
      if (last) break;
      Q.push(w.map((x) => x / b));
      be.push(b);
    }
    return [];
  }

  // Rectangle with right angles (any orientation)? Returns its frame, or null.
  MO.rectFrame = (V) => {
    if (V.length !== 4) return null;
    for (let i = 0; i < 4; i++) {
      const a = G.norm(G.sub(V[(i + 1) % 4], V[i])), b = G.norm(G.sub(V[(i + 2) % 4], V[(i + 1) % 4]));
      if (Math.abs(G.dot(a, b)) > 1e-6) return null;
    }
    return { o: V[0], ex: G.norm(G.sub(V[1], V[0])), ey: G.norm(G.sub(V[3], V[0])), Lx: G.dist(V[0], V[1]), Ly: G.dist(V[0], V[3]) };
  };

  // ------------------------------------------------------------------ plan modes
  // Returns the grid, the 2D modes up to fmax (λ = k_xy² in 1/m², u normalised to mean square 1 over the
  // cells, approximate indices p, q along the plan's x and y) and per-wall ∫ψ² dl (m).
  MO.solvePlan = (V, fmax, opts) => {
    opts = opts || {};
    const gr = MO.grid(V, opts.cells);
    const kmax = (TWO_PI * fmax) / MO.C, lmax = kmax * kmax;
    const rect = opts.numeric ? null : MO.rectFrame(V);
    let raw = [];
    if (rect) {
      const Lx = rect.Lx / 100, Ly = rect.Ly / 100;
      for (let p = 0; (p * Math.PI) / Lx <= kmax; p++) {
        for (let q = 0; ; q++) {
          const lam = Math.pow((p * Math.PI) / Lx, 2) + Math.pow((q * Math.PI) / Ly, 2);
          if (lam > lmax) break;
          const u = new Float64Array(gr.n);
          for (let c = 0; c < gr.n; c++) {
            const d = G.sub(MO.cellCentre(gr, c), rect.o);
            u[c] = Math.cos((p * Math.PI * G.dot(d, rect.ex)) / rect.Lx) * Math.cos((q * Math.PI * G.dot(d, rect.ey)) / rect.Ly);
          }
          raw.push({ lam, u, p, q, exact: true });
        }
      }
    } else {
      const eps = Math.pow((TWO_PI * 10) / MO.C, 2);
      const sys = bandedSystem(gr, eps);
      const locked = [];
      for (let run = 0; run < 6; run++) {
        const got = lanczosRun(sys.solve, gr.n, locked.map((x) => x.u), lmax, eps, 12345 + run * 7919);
        if (!got.length) break;
        locked.push(...got);
      }
      raw = locked;
      // Name each mode after the mode of the bounding rectangle it most resembles (largest overlap).
      const Lx = gr.bb.w / 100, Ly = gr.bb.h / 100, cand = [];
      for (let p = 0; (p * Math.PI) / Lx <= 1.5 * kmax; p++) {
        for (let q = 0; Math.pow((p * Math.PI) / Lx, 2) + Math.pow((q * Math.PI) / Ly, 2) <= 2.25 * lmax; q++) {
          const v = new Float64Array(gr.n);
          for (let c = 0; c < gr.n; c++) v[c] = Math.cos((p * Math.PI * (gr.ci[c] + 0.5)) / gr.nx) * Math.cos((q * Math.PI * (gr.cj[c] + 0.5)) / gr.ny);
          cand.push({ p, q, v, vv: dot(v, v) });
        }
      }
      for (const md of raw) {
        const uu = dot(md.u, md.u);
        let best = cand[0], bs = -1;
        for (const cd of cand) { const o = dot(md.u, cd.v), s = (o * o) / (uu * cd.vv); if (s > bs) { bs = s; best = cd; } }
        md.p = best.p; md.q = best.q; md.share = bs; md.exact = false;
      }
    }
    raw.sort((a, b) => a.lam - b.lam);
    for (const md of raw) {
      const s = Math.sqrt(gr.n / dot(md.u, md.u));
      for (let c = 0; c < gr.n; c++) md.u[c] *= s;
      md.f = (MO.C * Math.sqrt(md.lam)) / TWO_PI;
    }
    // Boundary faces of the staircase, each assigned to its nearest wall; per-wall ∫ψ² dl scaled to the true wall length.
    const nW = V.length, faceLen = new Float64Array(nW), faces = [];
    for (let c = 0; c < gr.n; c++) {
      const C = MO.cellCentre(gr, c), i = gr.ci[c], j = gr.cj[c];
      for (const [di, dj, len] of [[-1, 0, gr.hy], [1, 0, gr.hy], [0, -1, gr.hx], [0, 1, gr.hx]]) {
        if (cellAt(gr, i + di, j + dj) >= 0) continue;
        const F = { x: C.x + (di * gr.hx) / 2, y: C.y + (dj * gr.hy) / 2 };
        let wi = 0, bd = Infinity;
        for (let k = 0; k < nW; k++) { const d = G.distSeg(F, V[k], V[(k + 1) % nW]); if (d < bd) { bd = d; wi = k; } }
        faces.push({ c, wi, len: len / 100 });
        faceLen[wi] += len / 100;
      }
    }
    const scale = V.map((a, k) => (faceLen[k] > 0 ? G.dist(a, V[(k + 1) % nW]) / 100 / faceLen[k] : 0));
    for (const md of raw) {
      const wi = new Float64Array(nW);
      for (const fc of faces) wi[fc.wi] += md.u[fc.c] * md.u[fc.c] * fc.len;
      for (let k = 0; k < nW; k++) wi[k] *= scale[k];
      md.wall = wi;
    }
    return { grid: gr, modes: raw, rect: !!rect, fmax };
  };

  // ψ_z for vertical order n (normalised to mean square 1 over the height).
  MO.psiZ = (n, z, H) => (n === 0 ? 1 : Math.SQRT2 * Math.cos((n * Math.PI * z) / H));

  // Absorption at frequency f from octave-band values (125 Hz … 8 kHz), constant below 125 Hz.
  const alphaAt = (a, f) => {
    if (f <= 125) return a[0];
    const x = Math.log2(f / 125), i = Math.min(a.length - 2, Math.floor(x)), t = Math.min(1, x - i);
    return a[i] + (a[i + 1] - a[i]) * t;
  };
  MO.alphaAt = alphaAt;

  // Lossy elements for the damping model, from the simulation's scene and room statistics (js/sim.js).
  MO.lossModel = (st, sc) => {
    const walls = [], flat = [], spots = [];
    for (const s of st.surfaces) {
      const pl = s.plane;
      if (!pl) continue; // open doors: below
      if (pl.kind === 'wall') walls.push({ i: pl.i, area: s.area, len: pl.len / 100, alpha: s.alpha, name: s.name });
      else if (pl.kind === 'floor' || pl.kind === 'ceiling') flat.push({ top: pl.kind === 'ceiling', area: s.area, alpha: s.alpha, name: s.name });
      else if (pl.kind === 'pane') spots.push({ p: G.mid(pl.a, pl.b), z: (pl.z0 + pl.z1) / 2, area: s.area, alpha: s.alpha, name: s.name });
      else if (pl.kind === 'reveal') { const c = G.bbox(pl.poly); spots.push({ p: { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 }, z: pl.z, area: s.area, alpha: s.alpha, name: s.name }); }
    }
    for (const h of sc.openings || []) {
      if (h.pane) continue;
      spots.push({ p: G.mid(h.inf.A0, h.inf.A1), z: (h.z0 + h.z1) / 2, area: ((h.u1 - h.u0) * (h.z1 - h.z0)) / 1e4, alpha: [1, 1, 1, 1, 1, 1, 1], name: h.o.name + ' (open)' });
    }
    for (const a of st.absorbers) {
      const fp = RA.model.footprint(a.o), c = G.bbox(fp);
      spots.push({ p: { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 }, z: a.o.z + a.o.h / 2, area: a.area, alpha: a.alpha, name: a.o.name });
    }
    return { walls, flat, spots, vol: st.vol };
  };

  // ------------------------------------------------------------------ 3D modes
  // damp: { kind: 'mat', loss } or { kind: 'fixed', t60 }. Includes the (0,0,0) "compression" mode (zero: true).
  MO.modes3D = (plan, H, fmax, damp) => {
    const gr = plan.grid, Hm = H / 100, vol = (Math.abs(G.area(gr.V)) / 1e4) * Hm;
    const kmax = (TWO_PI * fmax) / MO.C;
    const loss = damp.kind === 'mat' ? damp.loss : null;
    const spotS = loss ? loss.spots.map((s) => MO.sampler(gr, s.p)) : [];
    const out = [];
    plan.modes.forEach((md, mi) => {
      for (let n = 0; ; n++) {
        const lam = md.lam + Math.pow((n * Math.PI) / Hm, 2);
        if (Math.sqrt(lam) > kmax) break;
        const f = (MO.C * Math.sqrt(lam)) / TWO_PI;
        let delta;
        if (loss) {
          const fa = Math.max(f, 20);
          let s = 0;
          for (const w of loss.walls) if (w.len > 0) s += alphaAt(w.alpha, fa) * md.wall[w.i] * (w.area / w.len);
          for (const fl of loss.flat) s += alphaAt(fl.alpha, fa) * fl.area * Math.pow(MO.psiZ(n, fl.top ? H : 0, H), 2);
          loss.spots.forEach((sp, k) => { s += alphaAt(sp.alpha, fa) * sp.area * Math.pow(sample(md.u, spotS[k]) * MO.psiZ(n, sp.z, H), 2); });
          delta = (MO.C / (8 * vol)) * s;
        } else delta = 6.91 / Math.max(0.02, damp.t60);
        delta = Math.max(delta, 0.5);
        const idx = [md.p, md.q, n], nz = idx.filter((x) => x > 0).length;
        out.push({ mi, n, lam, f, w: TWO_PI * f, delta, t60: 6.91 / delta, bw: delta / Math.PI, idx, exact: md.exact,
          type: nz <= 1 ? 'axial' : nz === 2 ? 'tangential' : 'oblique', zero: mi === 0 && n === 0 && md.lam < 1e-6 });
      }
    });
    out.sort((a, b) => a.f - b.f);
    return { modes: out, vol, H, plan };
  };

  // ψ of every 3D mode at a point {x, y, z} (cm).
  MO.coeffs = (M3, pt) => {
    const s = MO.sampler(M3.plan.grid, pt);
    const xy = M3.plan.modes.map((md) => sample(md.u, s));
    const out = new Float64Array(M3.modes.length);
    M3.modes.forEach((m, k) => { out[k] = xy[m.mi] * MO.psiZ(m.n, pt.z, M3.H); });
    return out;
  };
  // 1 / (ω_N² − ω² + 2jδ_N ω) for every mode and frequency: {re, im} as [mode][freq].
  MO.denoms = (M3, freqs) => M3.modes.map((m) => {
    const re = new Float64Array(freqs.length), im = new Float64Array(freqs.length);
    freqs.forEach((f, i) => {
      const w = TWO_PI * f, a = m.w * m.w - w * w, b = 2 * m.delta * w, d = a * a + b * b;
      re[i] = a / d; im[i] = -b / d;
    });
    return { re, im };
  });
  // 4th-order Butterworth high-pass, dB.
  MO.rolloffDb = (f, fc) => (fc > 0 ? 10 * Math.log10(Math.pow(f / fc, 8) / (1 + Math.pow(f / fc, 8))) : 0);

  // Pressure at rcv from in-phase point sources, as dB re the free-field direct sound of the same sources
  // (0 dB = what an anechoic room would give at that distance). Returns per-source and combined curves.
  MO.response = (M3, D, srcs, rcv, freqs, fc) => {
    const cr = MO.coeffs(M3, rcv);
    const K = (4 * Math.PI * MO.C * MO.C) / M3.vol;
    const nf = freqs.length, NM = M3.modes.length;
    const sumRe = new Float64Array(nf), sumIm = new Float64Array(nf);
    let invR = 0;
    const per = srcs.map((s) => {
      const cs = MO.coeffs(M3, s), r = Math.max(0.05, G.dist3(s, rcv) / 100);
      invR += 1 / r;
      const re = new Float64Array(nf), im = new Float64Array(nf);
      for (let k = 0; k < NM; k++) {
        const a = cs[k] * cr[k];
        if (a === 0) continue;
        const dk = D[k];
        for (let i = 0; i < nf; i++) { re[i] += a * dk.re[i]; im[i] += a * dk.im[i]; }
      }
      for (let i = 0; i < nf; i++) { sumRe[i] += re[i]; sumIm[i] += im[i]; }
      return Float64Array.from(freqs, (f, i) => 20 * Math.log10(Math.max(1e-12, (K * r * Math.hypot(re[i], im[i])) / 1)) + MO.rolloffDb(f, fc));
    });
    const all = Float64Array.from(freqs, (f, i) => 20 * Math.log10(Math.max(1e-12, (K * Math.hypot(sumRe[i], sumIm[i])) / invR)) + MO.rolloffDb(f, fc));
    return { per, all, cr };
  };

  // Level (dB, arbitrary reference) of in-phase sources at many points: the modal sum only, no free-field
  // normalisation and no speaker roll-off (both are the same at all frequencies of one point or cancel out).
  MO.levelsAt = (M3, D, srcs, pts, nf) => {
    const NM = M3.modes.length, S = new Float64Array(NM);
    for (const s of srcs) { const c = MO.coeffs(M3, s); for (let k = 0; k < NM; k++) S[k] += c[k]; }
    const re = new Float64Array(nf), im = new Float64Array(nf);
    return pts.map((p) => {
      const c = MO.coeffs(M3, p);
      re.fill(0); im.fill(0);
      for (let k = 0; k < NM; k++) {
        const a = S[k] * c[k];
        if (a === 0) continue;
        const dk = D[k];
        for (let i = 0; i < nf; i++) { re[i] += a * dk.re[i]; im[i] += a * dk.im[i]; }
      }
      return Float64Array.from(re, (x, i) => 10 * Math.log10(Math.max(1e-30, x * x + im[i] * im[i])));
    });
  };

  // Schroeder frequency, Hz (T in s, V in m³).
  MO.schroeder = (T, V) => 2000 * Math.sqrt(T / V);
  MO.logFreqs = (f0, f1, n) => Array.from({ length: n }, (_, i) => f0 * Math.pow(f1 / f0, i / (n - 1)));
})((window.RA = window.RA || {}));
