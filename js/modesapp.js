// Room modes window: frequency response at the listener, mode list and shapes, seat map.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model, SIM = RA.sim, MO = RA.modes;
  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'roomplanner.project.v1';
  const SIM_KEY = 'roomplanner.sim.v1';
  const MODES_KEY = 'roomplanner.modes.v1';
  const SPK = ['#d0661c', '#2f6db5', '#8e44ad', '#16a085', '#c0392b', '#6d6d6d'];
  const TYPE_COL = { axial: '#d9480f', tangential: '#1971c2', oblique: '#adb5bd' };
  const ACC = '#6557d2';
  const FONT = 'Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d) => (Math.abs(n) < 1e-9 ? 0 : n).toFixed(d === undefined ? 1 : d);
  const f1 = (n) => Math.round(n * 10) / 10;
  const dB = (x) => 20 * Math.log10(Math.max(1e-9, Math.abs(x)));
  const sgn = (x) => (x >= 0 ? '+' : '−') + fmt(Math.abs(x), 1);
  const FMIN = 20;
  const NSEAT_F = 160;

  // ------------------------------------------------------------------ state
  const DEF = { spk: 'both', lis: '', fmax: 200, damp: 'mat', t60: 0.3, hp: '', mapZ: '', seatZ: '', metric: 'std', sf1: 30, sf2: 150, sfreq: 60, empty: false };
  const ST = {
    project: null, json: '', src: '', set: loadSet(), sim: loadSim(), tab: 'resp',
    plan: null, planKey: '', planMs: 0, sc: null, st: null, M3: null, D: null, freqs: null, resp: null,
    sel: null, hover: null, probe: null, seat: null, seatKey: '', seatHover: null, ms: 0,
  };
  function loadSet() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(MODES_KEY)); } catch (e) { s = null; }
    return Object.assign({}, DEF, s || {});
  }
  function saveSet() { try { localStorage.setItem(MODES_KEY, JSON.stringify(ST.set)); } catch (e) { /* storage unavailable */ } }
  function loadSim() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SIM_KEY)); } catch (e) { s = null; }
    const d = JSON.parse(JSON.stringify(SIM.DEFAULTS));
    return s ? Object.assign(d, s, { mats: Object.assign(d.mats, s.mats || {}) }) : d;
  }

  const speakers = () => (ST.project ? ST.project.objects.filter((o) => o.type === 'speaker' && o.visible !== false) : []);
  const listeners = () => (ST.project ? ST.project.objects.filter((o) => o.type === 'listener' && o.visible !== false) : []);
  const chosenSpeakers = () => speakers().filter((s) => ST.set.spk === 'both' || ST.set.spk === s.id);
  function listener() {
    const ls = listeners();
    return ls.find((l) => l.id === ST.set.lis) || ls.find((l) => l.id === ST.project.settings.pair.l) || ls[0];
  }
  const ear = () => { const L = listener(); return L ? { x: L.x, y: L.y, z: L.z } : null; };
  const mapZ = () => (ST.set.mapZ !== '' && isFinite(+ST.set.mapZ) ? +ST.set.mapZ : (listener() || { z: 115 }).z);
  const seatZ = () => (ST.set.seatZ !== '' && isFinite(+ST.set.seatZ) ? +ST.set.seatZ : (listener() || { z: 115 }).z);
  function rolloff() {
    if (ST.set.hp !== '' && isFinite(+ST.set.hp)) return Math.max(0, +ST.set.hp);
    const s = chosenSpeakers()[0];
    return s && MO.ROLLOFF[s.model] !== undefined ? MO.ROLLOFF[s.model] : 0;
  }
  const modeKey = (m) => m.mi + ':' + m.n;
  const tableModes = () => (ST.M3 ? ST.M3.modes.filter((m) => !m.zero && m.f <= ST.set.fmax) : []);
  const selMode = () => (ST.M3 && ST.sel ? ST.M3.modes.find((m) => modeKey(m) === ST.sel) : null);
  const label = (m) => (m.exact ? '' : '≈') + '(' + m.idx.join(',') + ')';

  // ------------------------------------------------------------------ project input
  function setJSON(json, src) {
    if (!json) return;
    ST.src = src;
    if (json === ST.json) { $('#srcinfo').textContent = '· ' + src; return; }
    let p;
    try { p = M.normalize(JSON.parse(json)); } catch (e) { return; }
    ST.json = json;
    ST.project = p;
    $('#srcinfo').textContent = '· ' + src;
    schedule();
  }
  try { setJSON(localStorage.getItem(LS_KEY), 'autosaved project'); } catch (e) { /* no storage */ }
  const target = location.protocol === 'file:' || location.origin === 'null' ? '*' : location.origin;
  window.addEventListener('message', (e) => {
    if (!window.opener || e.source !== window.opener) return;
    if (e.data && e.data.type === 'roomplanner:project') setJSON(e.data.json, 'live from the planner');
  });
  window.addEventListener('storage', (e) => {
    if (e.key === LS_KEY && e.newValue && !(window.opener && !window.opener.closed)) setJSON(e.newValue, 'autosaved project');
    if (e.key === SIM_KEY) { ST.sim = loadSim(); schedule(); } // materials changed in the simulation window
  });
  if (window.opener && !window.opener.closed) try { window.opener.postMessage({ type: 'roomplanner:hello' }, target); } catch (e) { /* ignore */ }

  // ------------------------------------------------------------------ compute
  let timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = 0; compute(); }, 40);
  }
  function compute() {
    const P = ST.project;
    if (!P || P.room.vertices.length < 3) { renderAll(); return; }
    const t0 = performance.now();
    const flim = Math.min(MO.FMAX_SOLVE, Math.max(250, ST.set.fmax * 1.6));
    const key = JSON.stringify([P.room.vertices, flim]);
    if (key !== ST.planKey) {
      const t1 = performance.now();
      ST.plan = MO.solvePlan(P.room.vertices, flim);
      ST.planKey = key;
      ST.planMs = performance.now() - t1;
    }
    ST.sc = SIM.scene(P, { mats: ST.sim.mats, empty: !!ST.set.empty }); // empty: walls, floor and ceiling only
    ST.st = SIM.roomStats(ST.sc);
    const damp = ST.set.damp === 'fixed' ? { kind: 'fixed', t60: +ST.set.t60 || 0.3 } : { kind: 'mat', loss: MO.lossModel(ST.st, ST.sc) };
    ST.M3 = MO.modes3D(ST.plan, P.room.height, flim, damp);
    ST.gen = (ST.gen || 0) + 1;
    ST.freqs = MO.logFreqs(FMIN, ST.set.fmax, 600);
    ST.D = MO.denoms(ST.M3, ST.freqs);
    computeResp();
    ST.seatKey = '';
    if (!selMode()) { const first = tableModes()[0]; ST.sel = first ? modeKey(first) : null; }
    ST.ms = performance.now() - t0;
    renderAll();
  }
  function computeResp() {
    const r = ear(), srcs = chosenSpeakers().map(M.source);
    ST.resp = r && srcs.length ? MO.response(ST.M3, ST.D, srcs, r, ST.freqs, rolloff()) : null;
  }
  function schroeder() {
    if (!ST.st) return null;
    const T = ST.set.damp === 'fixed' ? +ST.set.t60 : (ST.st.bands[0].eyring + ST.st.bands[1].eyring) / 2;
    return { f: MO.schroeder(T, ST.st.vol), T };
  }

  // ------------------------------------------------------------------ controls
  function buildControls() {
    $('#fsel').value = String(ST.set.fmax);
    $('#dampsel').value = ST.set.damp;
    $('#emptychk').checked = !!ST.set.empty;
    $('#t60in').value = ST.set.t60;
    $('#hpin').value = ST.set.hp;
    $('#metricsel').value = ST.set.metric;
    $('#sf1').value = ST.set.sf1;
    $('#sf2').value = ST.set.sf2;
  }
  function syncControls() {
    const sp = speakers();
    $('#spksel').innerHTML = (sp.length > 1 ? `<option value="both">All speakers together</option>` : '') + sp.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if (ST.set.spk !== 'both' && !sp.some((s) => s.id === ST.set.spk)) ST.set.spk = 'both';
    $('#spksel').value = sp.length > 1 ? ST.set.spk : sp[0] ? sp[0].id : '';
    const ls = listeners();
    $('#lisctl').style.display = ls.length > 1 ? '' : 'none';
    $('#lissel').innerHTML = ls.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
    const L0 = ST.project && listener();
    if (L0) $('#lissel').value = L0.id;
    $('#t60wrap').style.display = ST.set.damp === 'fixed' ? '' : 'none';
    const hp = rolloff();
    $('#hpin').placeholder = ST.set.hp === '' ? (hp ? 'auto ' + hp : 'auto: flat') : 'auto';
    $('#mapz').placeholder = String(f1((listener() || { z: 115 }).z));
    $('#seatz').placeholder = $('#mapz').placeholder;
    if (document.activeElement !== $('#mapz')) $('#mapz').value = ST.set.mapZ;
    if (document.activeElement !== $('#seatz')) $('#seatz').value = ST.set.seatZ;
    $('#rangectl').style.display = ST.set.metric === 'std' ? '' : 'none';
    $('#freqctl').style.display = ST.set.metric === 'level' ? '' : 'none';
    const lf = Math.log(ST.set.fmax / FMIN);
    $('#sfr').value = String(Math.round((Math.log(Math.min(ST.set.fmax, Math.max(FMIN, ST.set.sfreq)) / FMIN) / lf) * 1000));
    $('#sfval').textContent = fmt(ST.set.sfreq, 1) + ' Hz';
  }
  const on = (sel, ev, fn) => $(sel).addEventListener(ev, fn);
  on('#spksel', 'change', (e) => { ST.set.spk = speakers().length > 1 ? e.target.value : 'both'; saveSet(); computeResp(); ST.seatKey = ''; renderAll(); });
  on('#lissel', 'change', (e) => { ST.set.lis = e.target.value; saveSet(); computeResp(); renderAll(); });
  on('#fsel', 'change', (e) => { ST.set.fmax = +e.target.value; saveSet(); compute(); });
  on('#dampsel', 'change', (e) => { ST.set.damp = e.target.value; saveSet(); compute(); });
  on('#emptychk', 'change', (e) => { ST.set.empty = e.target.checked; saveSet(); compute(); });
  on('#t60in', 'change', (e) => { const v = +e.target.value; if (v > 0) { ST.set.t60 = v; saveSet(); compute(); } });
  on('#hpin', 'change', (e) => { const v = e.target.value.trim(); ST.set.hp = v === '' || !isFinite(+v) ? '' : Math.max(0, +v); saveSet(); computeResp(); renderAll(); });
  const numSet = (k, after) => (e) => { const v = e.target.value.trim(); ST.set[k] = v === '' || !isFinite(+v) ? '' : +v; saveSet(); after(); };
  on('#mapz', 'change', numSet('mapZ', () => renderAll()));
  on('#seatz', 'change', numSet('seatZ', () => { ST.seatKey = ''; renderAll(); }));
  on('#metricsel', 'change', (e) => { ST.set.metric = e.target.value; saveSet(); renderAll(); });
  on('#sf1', 'change', (e) => { const v = +e.target.value; if (v >= FMIN) { ST.set.sf1 = v; saveSet(); renderAll(); } });
  on('#sf2', 'change', (e) => { const v = +e.target.value; if (v > FMIN) { ST.set.sf2 = v; saveSet(); renderAll(); } });
  on('#sfr', 'input', (e) => { ST.set.sfreq = FMIN * Math.pow(ST.set.fmax / FMIN, +e.target.value / 1000); saveSet(); $('#sfval').textContent = fmt(ST.set.sfreq, 1) + ' Hz'; renderSeat(); });
  document.querySelector('.simtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mtab]');
    if (!b) return;
    ST.tab = b.dataset.mtab;
    document.querySelectorAll('.simtabs button').forEach((x) => x.classList.toggle('on', x === b));
    for (const t of ['resp', 'seat']) $('#tab-' + t).hidden = t !== ST.tab;
    renderAll();
  });

  function renderAll() {
    syncControls();
    if (!ST.project) { $('#simstatus').textContent = 'No project yet. Open this window from the planner (Modes).'; return; }
    if (ST.project.room.vertices.length < 3 || !ST.M3) { $('#simstatus').textContent = 'Draw the room first.'; return; }
    if (ST.tab === 'resp') { renderChart(); renderTable(); renderModePlan(); renderModeInfo(); }
    else renderSeat();
    renderStatus();
  }
  function renderStatus() {
    const pl = ST.plan, gr = pl.grid, sh = schroeder();
    const parts = [
      pl.rect ? `Rectangular room: exact modes` : `Plan modes solved numerically on a ${fmt(gr.hx, 1)} × ${fmt(gr.hy, 1)} cm grid (${gr.n} cells, ${fmt(ST.planMs, 0)} ms)`,
      `${tableModes().length} modes up to ${ST.set.fmax} Hz (${ST.M3.modes.length - 1} up to ${fmt(ST.plan.fmax, 0)} Hz in the sum)`,
      `V = ${fmt(ST.M3.vol, 1)} m³`,
      ...(ST.set.empty ? ['Empty room: absorbers, windows and doors left out'] : []),
    ];
    if (sh) parts.push(`Schroeder frequency ≈ ${fmt(sh.f, 0)} Hz (RT60 ${fmt(sh.T, 2)} s): above it modes overlap and the reflection simulation takes over`);
    parts.push(fmt(ST.ms, 0) + ' ms');
    $('#simstatus').textContent = parts.join('  ·  ');
  }

  // ------------------------------------------------------------------ frequency response chart
  const TICKS = [20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 250, 300];
  const TICK_LABEL = new Set([20, 30, 40, 50, 60, 80, 100, 150, 200, 300]);
  function respChart(el, o) {
    const W = Math.max(300, el.clientWidth || 700), H = o.height || 320;
    const pl = 44, pr = 12, pt = 12, strip = o.markers ? 22 : 0, pb = 30 + strip;
    const fmax = ST.set.fmax, lf = Math.log(fmax / FMIN);
    const X = (f) => pl + (Math.log(f / FMIN) / lf) * (W - pl - pr);
    const Finv = (x) => FMIN * Math.exp(((x - pl) / (W - pl - pr)) * lf);
    let hi = -Infinity, lo = Infinity;
    for (const c of o.curves) for (let i = 0; i < c.db.length; i++) { hi = Math.max(hi, c.db[i]); lo = Math.min(lo, c.db[i]); }
    hi = Math.ceil((hi + 3) / 5) * 5;
    const span = Math.min(60, Math.max(30, Math.ceil((hi - lo) / 10) * 10));
    lo = hi - span;
    const plotB = H - pb;
    const Y = (d) => pt + ((hi - Math.max(lo, Math.min(hi, d))) / span) * (plotB - pt);
    const g = [`<rect width="${W}" height="${H}" fill="#fff"/>`];
    for (const t of TICKS) {
      if (t > fmax) continue;
      const x = f1(X(t));
      g.push(`<line x1="${x}" x2="${x}" y1="${pt}" y2="${plotB}" stroke="${TICK_LABEL.has(t) ? '#e6e6e6' : '#f3f3f3'}"/>`);
      if (TICK_LABEL.has(t)) g.push(`<text x="${x}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#777">${t}</text>`);
    }
    for (let d = hi; d >= lo; d -= span > 40 ? 10 : 5) {
      g.push(`<line x1="${pl}" x2="${W - pr}" y1="${f1(Y(d))}" y2="${f1(Y(d))}" stroke="${d === 0 ? '#bbb' : '#eee'}"/>`);
      g.push(`<text x="${pl - 6}" y="${f1(Y(d)) + 4}" text-anchor="end" font-size="11" fill="#777">${d}</text>`);
    }
    g.push(`<text x="${W - pr}" y="${H - 2}" text-anchor="end" font-size="11" fill="#777">Hz</text>`);
    g.push(`<text x="11" y="${f1((pt + plotB) / 2)}" text-anchor="middle" font-size="11" fill="#777" transform="rotate(-90 11 ${f1((pt + plotB) / 2)})">${esc(o.yLabel || 'dB re free field')}</text>`);
    const sh = schroeder();
    if (sh && sh.f > FMIN && sh.f < fmax) {
      const x = f1(X(sh.f));
      g.push(`<line x1="${x}" x2="${x}" y1="${pt}" y2="${plotB}" stroke="#999" stroke-dasharray="2 3"/><text x="${x - 4}" y="${pt + 10}" text-anchor="end" font-size="10.5" fill="#888">Schroeder ${fmt(sh.f, 0)} Hz</text>`);
    }
    const sel = selMode();
    if (o.markers && sel && sel.f <= fmax) {
      const x = f1(X(sel.f));
      g.push(`<line x1="${x}" x2="${x}" y1="${pt}" y2="${plotB + strip}" stroke="${TYPE_COL[sel.type]}" stroke-width="1.2" stroke-dasharray="4 3"/>`);
    }
    for (const c of o.curves) {
      let d = '';
      for (let i = 0; i < ST.freqs.length; i++) d += (i ? 'L' : 'M') + f1(X(ST.freqs[i])) + ' ' + f1(Y(c.db[i]));
      g.push(`<path d="${d}" fill="none" stroke="${c.col}" stroke-width="${c.w || 1.4}" stroke-opacity="${c.op || 1}" stroke-linejoin="round"${c.dash ? ' stroke-dasharray="5 3"' : ''}/>`);
    }
    // Mode markers: one tick per mode, height = how strongly the speakers couple to the listener through it.
    const marks = [];
    if (o.markers) {
      const y0 = plotB + strip - 2;
      g.push(`<line x1="${pl}" x2="${W - pr}" y1="${y0}" y2="${y0}" stroke="#ddd"/>`);
      for (const m of o.markers) {
        const x = X(m.f), h = 3 + 15 * Math.max(0, Math.min(1, (m.cdb + 24) / 36));
        marks.push({ m, x });
        const isSel = sel && modeKey(m) === modeKey(sel), isHov = ST.hover && modeKey(m) === ST.hover;
        g.push(`<line x1="${f1(x)}" x2="${f1(x)}" y1="${y0}" y2="${f1(y0 - h)}" stroke="${TYPE_COL[m.type]}" stroke-width="${isSel || isHov ? 3 : 1.6}"/>`);
      }
    }
    if (o.readout) {
      const { f, lines } = o.readout, x = X(f), right = x < W * 0.62;
      g.push(`<line x1="${f1(x)}" x2="${f1(x)}" y1="${pt}" y2="${plotB}" stroke="#555" stroke-opacity="0.35"/>`);
      lines.forEach((t, i) => g.push(`<text x="${f1(x + (right ? 7 : -7))}" y="${pt + 24 + i * 14}" text-anchor="${right ? 'start' : 'end'}" font-size="11" fill="#222" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(t)}</text>`));
    }
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">${g.join('')}</svg>`;
    el._hit = { X, Finv, W, H, marks, plotB };
  }
  function couplings(m, cs, cr) {
    const k = ST.M3.modes.indexOf(m);
    let s = 0;
    for (const c of cs) s += c[k];
    return { atL: cr ? cr[k] : 0, src: cs.map((c) => c[k]), cdb: dB((s / Math.max(1, cs.length)) * (cr ? cr[k] : 0)) };
  }
  function coeffSets() {
    const r = ear();
    return { cs: chosenSpeakers().map((s) => MO.coeffs(ST.M3, M.source(s))), cr: r ? MO.coeffs(ST.M3, r) : null };
  }
  function nearestIdx(f) {
    const fr = ST.freqs;
    let lo = 0, hi = fr.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fr[mid] < f) lo = mid; else hi = mid; }
    return f - fr[lo] < fr[hi] - f ? lo : hi;
  }
  function renderChart() {
    const el = $('#rchart');
    if (!ST.resp) { el.innerHTML = '<p class="empty">Needs at least one speaker and a listener.</p>'; $('#rlegend').innerHTML = ''; return; }
    const sp = chosenSpeakers(), all = speakers();
    const curves = [];
    if (sp.length > 1) sp.forEach((s, i) => curves.push({ db: ST.resp.per[i], col: SPK[all.indexOf(s) % SPK.length], w: 1, op: 0.75 }));
    curves.push({ db: ST.resp.all, col: ACC, w: 2 });
    const { cs, cr } = coeffSets();
    ST._cpl = { cs, cr };
    const markers = tableModes().map((m) => Object.assign(Object.create(m), { cdb: couplings(m, cs, cr).cdb }));
    let readout = null;
    if (ST.hoverF) {
      const i = nearestIdx(ST.hoverF), hm = ST.hover && ST.M3.modes.find((m) => modeKey(m) === ST.hover);
      const lines = [`${fmt(ST.freqs[i], 1)} Hz: ${sgn(ST.resp.all[i])} dB`];
      if (sp.length > 1) sp.forEach((s, j) => lines.push(`${s.name}: ${sgn(ST.resp.per[j][i])} dB`));
      if (hm) lines.push(`Mode ${label(hm)} ${hm.type}, ${fmt(hm.f, 1)} Hz`);
      readout = { f: ST.freqs[i], lines };
    }
    respChart(el, { curves, markers, readout });
    const hp = rolloff();
    $('#rlegend').innerHTML =
      (sp.length > 1 ? sp.map((s) => `<span><i style="background:${SPK[all.indexOf(s) % SPK.length]}"></i>${esc(s.name)} alone</span>`).join('') + `<span><i style="background:${ACC};height:3px"></i>All together (in phase)</span>`
        : `<span><i style="background:${ACC};height:3px"></i>${esc(sp[0].name)}</span>`) +
      `<span>at ${esc(listener().name)}, 0 dB = the level the same speaker${sp.length > 1 ? 's' : ''} would give in free field (no room)${hp ? `, ${hp} Hz speaker roll-off included` : ''}</span>` +
      Object.entries(TYPE_COL).map(([t, c]) => `<span><i style="background:${c};width:3px;height:11px"></i>${t} mode</span>`).join('') +
      `<span>Tick height: how strongly the mode links speaker and listener. Click a tick or peak to show the mode</span>`;
  }
  function chartEvent(e) {
    const el = $('#rchart'), h = el._hit;
    if (!h) return null;
    const r = el.querySelector('svg').getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * h.W, sy = ((e.clientY - r.top) / r.height) * h.H;
    if (sx < h.X(FMIN) - 4 || sx > h.X(ST.set.fmax) + 4) return null;
    // Nearest mode tick; within the plot, prefer the most strongly coupled mode nearby.
    let best = null, bd = sy > h.plotB ? 6 : 10;
    for (const mk of h.marks) {
      const d = Math.abs(mk.x - sx) - (sy > h.plotB ? 0 : Math.max(0, mk.m.cdb + 24) / 8);
      if (d < bd) { bd = d; best = mk.m; }
    }
    return { f: Math.max(FMIN, Math.min(ST.set.fmax, h.Finv(sx))), mode: best };
  }
  on('#rchart', 'mousemove', (e) => {
    const ev = chartEvent(e);
    ST.hoverF = ev ? ev.f : null;
    ST.hover = ev && ev.mode ? modeKey(ev.mode) : null;
    renderChart();
  });
  on('#rchart', 'mouseleave', () => { ST.hoverF = null; ST.hover = null; renderChart(); });
  on('#rchart', 'click', (e) => {
    const ev = chartEvent(e);
    if (!ev || !ev.mode) return;
    ST.sel = modeKey(ev.mode);
    renderChart(); renderTable(); renderModePlan(); renderModeInfo();
  });

  // ------------------------------------------------------------------ mode table
  function renderTable() {
    const { cs, cr } = ST._cpl || coeffSets();
    const sel = ST.sel, sp = chosenSpeakers();
    const rows = tableModes().map((m) => {
      const c = couplings(m, cs, cr);
      const bar = Math.max(0, Math.min(60, ((c.cdb + 24) / 36) * 60));
      const lis = dB(c.atL), node = lis < -20;
      const share = !m.exact && ST.plan.modes[m.mi].share !== undefined ? ` title="Looks most like mode (${m.idx[0]},${m.idx[1]}) of the ${fmt(ST.plan.grid.bb.w, 0)} × ${fmt(ST.plan.grid.bb.h, 0)} cm bounding rectangle (${fmt(ST.plan.modes[m.mi].share * 100, 0)} % overlap)"` : '';
      return `<tr data-k="${modeKey(m)}" class="mt-${m.type}${modeKey(m) === sel ? ' sel' : ''}">
        <td class="n">${fmt(m.f, 1)}</td><td${share}>${label(m)}</td><td>${m.type}</td>
        <td class="n">${fmt(m.t60, 2)}</td><td class="n">${fmt(m.bw, 1)}</td>
        <td class="n${node ? ' dim' : ''}">${node ? 'node' : sgn(lis)}</td>
        <td class="n">${c.src.map((v) => (dB(v) < -20 ? '<span class="dim">node</span>' : sgn(dB(v)))).join(' / ')}</td>
        <td><span class="bar" style="width:${f1(bar)}px"></span>${fmt(c.cdb, 0)}</td></tr>`;
    }).join('');
    const approx = !ST.plan.rect;
    $('#modetable').innerHTML = `<div class="sub">Modes up to ${ST.set.fmax} Hz (click a row to show its shape)</div>
      <div class="tablewrap"><table class="ptab"><thead><tr><th class="n">Hz</th><th>Mode (x,y,z)</th><th>Type</th><th class="n" title="Decay time of this mode (−60 dB)">RT60 s</th><th class="n" title="Half-power bandwidth = δ/π">Width Hz</th>
        <th class="n" title="Mode pressure at the ear, dB re its room average (+3 dB per index ≠ 0 at the walls, −∞ on a nodal line)">At ear dB</th>
        <th class="n" title="Mode pressure at each chosen speaker">${sp.map((s) => esc(s.name)).join(' / ')} dB</th><th title="Speaker × listener coupling (dB, all chosen speakers in phase)">Link</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="empty">No modes in range.</td></tr>'}</tbody></table></div>
      <p class="note">Indices count the half-wavelengths along the room's x and y axes and its height; axial modes run between two opposite surfaces, tangential ones between four, oblique ones between all six.${approx ? ' The room is not a rectangle, so x and y indices are approximate: they name the mode of the bounding rectangle each mode looks most like (hover for the overlap).' : ''}</p>`;
  }
  on('#modetable', 'click', (e) => {
    const tr = e.target.closest('tr[data-k]');
    if (!tr) return;
    ST.sel = tr.dataset.k;
    renderChart(); renderTable(); renderModePlan(); renderModeInfo();
  });

  // ------------------------------------------------------------------ plan heat maps
  const VIRIDIS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
  const seqCol = (t) => {
    t = Math.max(0, Math.min(1, t)) * (VIRIDIS.length - 1);
    const i = Math.min(VIRIDIS.length - 2, Math.floor(t)), u = t - i, a = VIRIDIS[i], b = VIRIDIS[i + 1];
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  };
  const NEG = [33, 102, 172], POS = [178, 24, 43];
  const divCol = (t) => {
    t = Math.max(-1, Math.min(1, t));
    const c = t < 0 ? NEG : POS, u = Math.pow(Math.abs(t), 0.85);
    return [255 + (c[0] - 255) * u, 255 + (c[1] - 255) * u, 255 + (c[2] - 255) * u];
  };
  // Paint a field given on an nx × ny grid over bb (NaN = outside), clipped to the room, then the overlays.
  function paintField(el, Wmax, field, color, extra) {
    const P = ST.project, V = P.room.vertices, bb = G.bbox(V);
    const W = Math.max(240, Math.min(Wmax, el.clientWidth || Wmax)), pad = 12;
    const k = (W - 2 * pad) / bb.w, H = Math.round(bb.h * k + 2 * pad);
    const T = (p) => ({ x: pad + (p.x - bb.x0) * k, y: pad + (bb.y1 - p.y) * k });
    let cv = el.querySelector('canvas');
    if (!cv) { cv = document.createElement('canvas'); el.innerHTML = ''; el.appendChild(cv); }
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Fill outside cells from inside neighbours so the smoothed image does not fade at the walls.
    const { nx, ny } = field, v = Float32Array.from(field.val);
    for (let pass = 0; pass < 3; pass++) {
      const src = Float32Array.from(v);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (!isNaN(src[j * nx + i])) continue;
        let s = 0, c = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const x = src[jj * nx + ii];
          if (!isNaN(x)) { s += x; c++; }
        }
        if (c) v[j * nx + i] = s / c;
      }
    }
    const off = document.createElement('canvas');
    off.width = nx; off.height = ny;
    const octx = off.getContext('2d'), img = octx.createImageData(nx, ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = v[j * nx + i], o = ((ny - 1 - j) * nx + i) * 4;
      if (isNaN(x)) continue;
      const c = color(x);
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    const poly = () => { ctx.beginPath(); V.forEach((p, i) => { const q = T(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.closePath(); };
    ctx.save(); poly(); ctx.clip();
    ctx.imageSmoothingEnabled = true;
    const fb = field.bb, a = T({ x: fb.x0, y: fb.y1 });
    ctx.drawImage(off, a.x, a.y, fb.w * k, fb.h * k);
    ctx.restore();
    // Overlays: absorbers, openings, desks, speakers, listener.
    ctx.lineWidth = 1;
    for (const o of P.objects) {
      if (o.visible === false || !M.isSolid(o) || o.type === 'speaker' || o.type === 'listener') continue;
      if (ST.set.empty || !(o.absorber || o.type === 'desk' || o.type === 'opening')) continue;
      const q = M.footprint(o).map(T);
      ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.setLineDash(o.type === 'cloud' || o.type === 'rug' ? [4, 3] : []);
      ctx.strokeStyle = o.absorber ? 'rgba(20,20,20,.75)' : 'rgba(20,20,20,.4)';
      ctx.stroke();
    }
    ctx.setLineDash([]);
    poly(); ctx.lineWidth = 2; ctx.strokeStyle = '#2b2b2b'; ctx.stroke();
    const all = speakers(), chosen = new Set(chosenSpeakers());
    for (const s of all) {
      const fp = M.footprint(s).map(T);
      ctx.beginPath(); fp.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.fillStyle = '#f1efe8'; ctx.fill(); ctx.strokeStyle = '#3f3e3a'; ctx.lineWidth = 0.8; ctx.stroke();
      const q = T(M.source(s));
      ctx.beginPath(); ctx.arc(q.x, q.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = chosen.has(s) ? SPK[all.indexOf(s) % SPK.length] : '#bbb'; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    for (const l of listeners()) {
      const q = T(l);
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(4, l.r * k), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(238,237,254,.85)'; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = '#534ab7'; ctx.stroke();
      ctx.beginPath(); ctx.arc(q.x, q.y, 2, 0, Math.PI * 2); ctx.fillStyle = '#534ab7'; ctx.fill();
    }
    if (extra) extra(ctx, T, k);
    el._map = { T, k, bb, pad, W, H };
    return el._map;
  }

  function renderModePlan() {
    const el = $('#modeplan'), m = selMode();
    $('#maptitle').textContent = m ? `Mode ${label(m)} at ${fmt(m.f, 1)} Hz` : 'Mode shape';
    if (!m) { el.innerHTML = '<p class="empty">No mode selected.</p>'; $('#modelegend').innerHTML = ''; return; }
    const gr = ST.plan.grid, md = ST.plan.modes[m.mi], z = mapZ(), H = ST.project.room.height;
    const pz = MO.psiZ(m.n, z, H);
    let mx = 0;
    for (let c = 0; c < gr.n; c++) mx = Math.max(mx, Math.abs(md.u[c]));
    const norm = mx * (m.n ? Math.SQRT2 : 1);
    const val = new Float32Array(gr.nx * gr.ny).fill(NaN);
    for (let c = 0; c < gr.n; c++) val[gr.cj[c] * gr.nx + gr.ci[c]] = (md.u[c] * pz) / norm;
    paintField(el, 356, { nx: gr.nx, ny: gr.ny, bb: gr.bb, val }, divCol);
    $('#modelegend').innerHTML = `<span>Sound pressure of the mode in a slice at ${fmt(z, 0)} cm:</span>
      <span>−<span class="grad" style="width:110px;background:linear-gradient(to right, rgb(${NEG}), #fff, rgb(${POS}))"></span>+</span>
      <span>white = nodal line (no pressure); red and blue swing in opposite directions</span>`;
  }
  function renderModeInfo() {
    const m = selMode();
    if (!m) { $('#modeinfo').innerHTML = ''; return; }
    const H = ST.project.room.height, z = mapZ();
    const { cs, cr } = ST._cpl || coeffSets();
    const c = couplings(m, cs, cr), sp = chosenSpeakers();
    const vert = m.n === 0 ? 'the same at every height' : `${m.n} half-wave${m.n > 1 ? 's' : ''} between floor and ceiling (nodes at ${Array.from({ length: m.n }, (_, i) => fmt(((i + 0.5) * H) / m.n, 0)).join(', ')} cm)`;
    const vz = MO.psiZ(m.n, z, H);
    const atLz = Math.abs(MO.psiZ(m.n, (listener() || { z }).z, H));
    $('#modeinfo').innerHTML = `
      <div><b>${fmt(m.f, 1)} Hz</b> · ${m.type} · RT60 ${fmt(m.t60, 2)} s · bandwidth ${fmt(m.bw, 1)} Hz</div>
      <div>Vertically: ${vert}${m.n ? `; at ${fmt(z, 0)} cm the pattern is ${fmt(Math.abs(vz) / Math.SQRT2 * 100, 0)} % of its strongest` : ''}.</div>
      <div>At the ear: ${dB(c.atL) < -20 ? 'on a node, so this mode is hardly heard there' : sgn(dB(c.atL)) + ' dB re the room average'}${m.n && atLz < 0.3 ? ' (close to a vertical node)' : ''}.</div>
      <div>${sp.map((s, i) => `${esc(s.name)}: ${dB(c.src[i]) < -20 ? 'on a node, hardly excites it' : sgn(dB(c.src[i])) + ' dB'}`).join(' · ')}${sp.length > 1 && Math.abs(c.src.reduce((a, b) => a + b, 0)) < 0.25 * c.src.reduce((a, b) => a + Math.abs(b), 0) ? ' · the speakers push it in opposite directions, so playing both cancels it' : ''}</div>
      <p class="note">Mode pressure is highest in every corner of the room. Pressure-based bass traps (membrane or Helmholtz) work best where the colour is strongest; a porous absorber needs to be thick or spaced from the wall to reach these frequencies. Moving the listener or a speaker onto a white nodal line takes this mode out of the link between them.</p>`;
  }

  // ------------------------------------------------------------------ seat map
  function seatData() {
    const key = ST.gen + '|' + JSON.stringify(chosenSpeakers().map(M.source)) + '|' + seatZ();
    if (ST.seat && ST.seatKey === key) return ST.seat;
    const gr = ST.plan.grid, s = Math.max(1, Math.round(Math.sqrt(gr.n / 1100)));
    const nx = Math.ceil(gr.nx / s), ny = Math.ceil(gr.ny / s), hx = gr.hx * s, hy = gr.hy * s, z = seatZ();
    const bb = { x0: gr.bb.x0, y0: gr.bb.y0, w: nx * hx, h: ny * hy, x1: gr.bb.x0 + nx * hx, y1: gr.bb.y0 + ny * hy };
    const pts = [], where = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const p = { x: bb.x0 + (i + 0.5) * hx, y: bb.y0 + (j + 0.5) * hy, z };
      if (G.pointInPoly(p, ST.project.room.vertices)) { pts.push(p); where.push(j * nx + i); }
    }
    const freqs = MO.logFreqs(FMIN, ST.set.fmax, NSEAT_F);
    const D = MO.denoms(ST.M3, freqs);
    const lev = MO.levelsAt(ST.M3, D, chosenSpeakers().map(M.source), pts, NSEAT_F);
    // Energy mean over the room per frequency, for the "level at one frequency" view.
    const mean = new Float64Array(NSEAT_F);
    for (const l of lev) for (let i = 0; i < NSEAT_F; i++) mean[i] += Math.pow(10, l[i] / 10);
    for (let i = 0; i < NSEAT_F; i++) mean[i] = 10 * Math.log10(mean[i] / Math.max(1, lev.length));
    const r = ear();
    const lisLev = r ? MO.levelsAt(ST.M3, D, chosenSpeakers().map(M.source), [{ x: r.x, y: r.y, z }], NSEAT_F)[0] : null;
    ST.seat = { nx, ny, bb, pts, where, freqs, lev, mean, lisLev, z };
    ST.seatKey = key;
    return ST.seat;
  }
  const stdOver = (l, freqs, a, b) => {
    let s = 0, s2 = 0, n = 0;
    for (let i = 0; i < freqs.length; i++) if (freqs[i] >= a && freqs[i] <= b) { s += l[i]; s2 += l[i] * l[i]; n++; }
    return n > 1 ? Math.sqrt(Math.max(0, s2 / n - (s / n) * (s / n))) : NaN;
  };
  function renderSeat() {
    if (!ST.M3 || !chosenSpeakers().length) { $('#seatmap').innerHTML = '<p class="empty">Needs at least one speaker.</p>'; return; }
    const sd = seatData(), metric = ST.set.metric;
    const a = Math.min(ST.set.sf1, ST.set.sf2), b = Math.max(ST.set.sf1, ST.set.sf2);
    const fi = sd.freqs.reduce((bi, f, i) => (Math.abs(Math.log(f / ST.set.sfreq)) < Math.abs(Math.log(sd.freqs[bi] / ST.set.sfreq)) ? i : bi), 0);
    const valOf = (l) => (metric === 'std' ? stdOver(l, sd.freqs, a, b) : l[fi] - sd.mean[fi]);
    const val = new Float32Array(sd.nx * sd.ny).fill(NaN);
    let lo = Infinity, hi = -Infinity;
    sd.lev.forEach((l, k) => { const v = valOf(l); val[sd.where[k]] = v; if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    const lisV = sd.lisLev ? valOf(sd.lisLev) : null;
    let color, legend;
    if (metric === 'std') {
      lo = Math.floor(lo); hi = Math.max(lo + 1, Math.ceil(hi));
      color = (v) => seqCol(1 - (v - lo) / (hi - lo));
      legend = `<span>Standard deviation of the level from ${fmt(a, 0)} to ${fmt(b, 0)} Hz at ${fmt(sd.z, 0)} cm (room only, without the speaker roll-off):</span>
        <span>${hi} dB<span class="grad" style="background:linear-gradient(to right, ${VIRIDIS.map((c) => `rgb(${c})`).join(', ')})"></span>${lo} dB (smoothest)</span>`;
    } else {
      const R = 12;
      color = (v) => divCol(v / R);
      legend = `<span>Level at ${fmt(sd.freqs[fi], 1)} Hz and ${fmt(sd.z, 0)} cm, relative to the room average:</span>
        <span>−${R} dB<span class="grad" style="background:linear-gradient(to right, rgb(${NEG}), #fff, rgb(${POS}))"></span>+${R} dB</span>`;
    }
    const probe = ST.probe;
    paintField($('#seatmap'), 760, { nx: sd.nx, ny: sd.ny, bb: sd.bb, val }, color, (ctx, T) => {
      if (!probe) return;
      const q = T(probe);
      ctx.lineWidth = 2; ctx.strokeStyle = '#111';
      ctx.beginPath(); ctx.moveTo(q.x - 7, q.y); ctx.lineTo(q.x + 7, q.y); ctx.moveTo(q.x, q.y - 7); ctx.lineTo(q.x, q.y + 7); ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(q.x, q.y, 9, 0, Math.PI * 2); ctx.stroke();
    });
    const hv = ST.seatHover;
    $('#seatlegend').innerHTML = legend +
      (lisV !== null && isFinite(lisV) ? `<span>At ${esc(listener().name)}: <b>${metric === 'std' ? fmt(lisV, 1) : sgn(lisV)} dB</b></span>` : '') +
      `<span>${hv ? `Pointer (${fmt(hv.x, 0)}, ${fmt(hv.y, 0)} cm): <b>${isFinite(hv.v) ? (metric === 'std' ? fmt(hv.v, 1) : sgn(hv.v)) + ' dB' : '–'}</b>` : 'Click the map to compare a seat with the listening position'}</span>`;
    ST._seatVal = (p) => {
      const i = Math.floor((p.x - sd.bb.x0) / (sd.bb.w / sd.nx)), j = Math.floor((p.y - sd.bb.y0) / (sd.bb.h / sd.ny));
      return i >= 0 && j >= 0 && i < sd.nx && j < sd.ny ? val[j * sd.nx + i] : NaN;
    };
    renderProbe();
  }
  function mapPoint(e) {
    const el = $('#seatmap'), m = el._map;
    if (!m) return null;
    const r = el.querySelector('canvas').getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const p = { x: m.bb.x0 + (x - m.pad) / m.k, y: m.bb.y1 - (y - m.pad) / m.k };
    return G.pointInPoly(p, ST.project.room.vertices) ? p : null;
  }
  on('#seatmap', 'mousemove', (e) => {
    const p = mapPoint(e);
    ST.seatHover = p && ST._seatVal ? { x: p.x, y: p.y, v: ST._seatVal(p) } : null;
    const lg = $('#seatlegend').lastElementChild;
    if (lg) lg.innerHTML = ST.seatHover ? `Pointer (${fmt(p.x, 0)}, ${fmt(p.y, 0)} cm): <b>${isFinite(ST.seatHover.v) ? (ST.set.metric === 'std' ? fmt(ST.seatHover.v, 1) : sgn(ST.seatHover.v)) + ' dB' : '–'}</b>` : 'Click the map to compare a seat with the listening position';
  });
  on('#seatmap', 'click', (e) => { const p = mapPoint(e); if (p) { ST.probe = p; renderSeat(); } });

  function renderProbe() {
    const el = $('#probechart'), r = ear(), srcs = chosenSpeakers().map(M.source);
    if (!r || !srcs.length) { el.innerHTML = ''; $('#probeinfo').innerHTML = ''; return; }
    const z = seatZ(), hp = rolloff();
    // Unevenness is the room's alone (as in the map); the curves include the speaker roll-off.
    const withHp = (d) => Float64Array.from(d, (x, i) => x + MO.rolloffDb(ST.freqs[i], hp));
    const atL = MO.response(ST.M3, ST.D, srcs, { x: r.x, y: r.y, z }, ST.freqs, 0).all;
    const curves = [{ db: withHp(atL), col: '#9b8bbf', w: 1.4, dash: true }];
    const pr = ST.probe;
    let pv = null;
    if (pr) curves.push({ db: withHp((pv = MO.response(ST.M3, ST.D, srcs, { x: pr.x, y: pr.y, z }, ST.freqs, 0).all)), col: ACC, w: 2 });
    respChart(el, { curves, height: 230 });
    const a = Math.min(ST.set.sf1, ST.set.sf2), b = Math.max(ST.set.sf1, ST.set.sf2);
    const sdv = (d) => fmt(stdOver(d, ST.freqs, a, b), 1);
    const V = ST.project.room.vertices;
    $('#probeinfo').innerHTML = `<div class="legendrow"><span><i style="background:${ACC};height:3px"></i>Probe point</span><span><i style="background:#9b8bbf"></i>${esc(listener().name)} (at ${fmt(z, 0)} cm)</span><span>dB re free field</span></div>
      ${pr ? `<div>Probe at x ${fmt(pr.x, 0)}, y ${fmt(pr.y, 0)} cm, height ${fmt(z, 0)} cm · ${fmt(G.distPolyEdge(pr, V), 0)} cm from the nearest wall</div>
      <div>Unevenness ${fmt(a, 0)}–${fmt(b, 0)} Hz: probe <b>${sdv(pv)} dB</b>, listening position <b>${sdv(atL)} dB</b></div>`
        : `<div>Click the map to place a probe point. Unevenness ${fmt(a, 0)}–${fmt(b, 0)} Hz at the listening position: <b>${sdv(atL)} dB</b></div>`}
      <p class="note">The speakers stay where they are in the planner; only the listening point moves. To try a seat, move the listener there in the planner.</p>`;
  }

  // ------------------------------------------------------------------ boot
  buildControls();
  new ResizeObserver(() => { if (ST.M3) renderAll(); }).observe($('#simmain'));
  RA.modesapp = { compute, state: ST, render: renderAll };
  if (ST.project) compute(); else renderAll();
})((window.RA = window.RA || {}));
