// Simulation window UI: reflectogram, surface maps, room statistics.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model, SIM = RA.sim;
  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'roomplanner.project.v1';
  const SIM_KEY = 'roomplanner.sim.v1';
  const SPK = ['#d0661c', '#2f6db5', '#8e44ad', '#16a085', '#c0392b', '#6d6d6d'];
  const ORDER_COL = ['#1f1f1f', '#d9480f', '#1971c2', '#2f9e44', '#ae3ec9', '#868e96', '#868e96'];
  const STYLE = {
    speaker: ['#f1efe8', '#3f3e3a'], listener: ['#eeedfe', '#534ab7'], desk: ['#f4eee6', '#8a6d4b'],
    panel: ['#e1f5ee', '#0f6e56'], trap: ['#faece7', '#993c1d'], cloud: ['rgba(83,74,183,0.05)', '#52514e'],
    rug: ['rgba(140,110,180,0.08)', '#9b8bbf'], box: ['#efefef', '#777774'], shape: ['#efefef', '#9a9a9a'],
    opening: ['#eaf2fb', '#3d6aa3'],
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d) => (Math.abs(n) < 1e-9 ? 0 : n).toFixed(d === undefined ? 1 : d);
  const f1 = (n) => Math.round(n * 10) / 10;
  const NB = SIM.BANDS.length;

  // ------------------------------------------------------------------ state
  const ST = {
    project: null, json: '', src: '', sim: loadSim(), tab: 'etc',
    res: null, sc: null, selKey: null, hoverKey: null, maps: null, mapsKey: '', stats: null, ms: 0,
  };
  function loadSim() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SIM_KEY)); } catch (e) { s = null; }
    const d = JSON.parse(JSON.stringify(SIM.DEFAULTS));
    if (!s) return d;
    return Object.assign(d, s, { mats: Object.assign(d.mats, s.mats || {}) });
  }
  function saveSim() { try { localStorage.setItem(SIM_KEY, JSON.stringify(ST.sim)); } catch (e) { /* storage unavailable */ } }

  const pathKey = (p) => p.si + ':' + p.planes.map((pl) => pl.kind + (pl.kind === 'wall' ? pl.i : pl.kind === 'desk' ? pl.o.id : pl.kind === 'edge' || pl.kind === 'pane' || pl.kind === 'reveal' ? pl.name + (pl.reveal ? pl.a.x.toFixed(1) : '') : '')).join('>');
  const bandIdx = () => ST.sim.band;           // 0..6, or 7 = all bands
  const lvl = (p) => (bandIdx() >= NB ? p.dbAll : p.db[bandIdx()]);
  const bandName = () => (bandIdx() >= NB ? 'all bands' : SIM.BAND_LABELS[bandIdx()] + ' Hz');
  const speakers = () => (ST.project ? ST.project.objects.filter((o) => o.type === 'speaker' && o.visible !== false) : []);
  const listeners = () => (ST.project ? ST.project.objects.filter((o) => o.type === 'listener' && o.visible !== false) : []);
  const chosenSpeakers = () => speakers().filter((s) => ST.sim.spk === 'both' || ST.sim.spk === s.id);
  function listener() {
    const ls = listeners();
    return ls.find((l) => l.id === ST.sim.lis) || ls.find((l) => l.id === ST.project.settings.pair.l) || ls[0];
  }
  const visiblePaths = () => {
    if (!ST.res) return [];
    const ids = new Set(chosenSpeakers().map((s) => s.id));
    return ST.res.paths.filter((p) => ids.has(p.spk.id) && p.delay <= ST.sim.tmax + 1e-9 && lvl(p) >= -ST.sim.range);
  };
  const findPath = (k) => (ST.res && k ? ST.res.paths.find((p) => pathKey(p) === k) : null);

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
  });
  function hello() { if (window.opener && !window.opener.closed) try { window.opener.postMessage({ type: 'roomplanner:hello' }, target); } catch (e) { /* ignore */ } }
  hello();

  // ------------------------------------------------------------------ compute
  let timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = 0; compute(); }, 30);
  }
  function compute() {
    const P = ST.project;
    if (!P || P.room.vertices.length < 3) { renderAll(); return; }
    const t0 = performance.now();
    ST.sc = SIM.scene(P, ST.sim);
    const L0 = listener();
    ST.res = L0 ? SIM.paths(ST.sc, { x: L0.x, y: L0.y, z: L0.z }, { order: ST.sim.order, tmax: Math.max(ST.sim.tmax, 100) }) : { paths: [], images: 0 };
    ST.stats = SIM.roomStats(ST.sc);
    ST.ms = performance.now() - t0;
    ST.mapsKey = '';
    if (ST.selKey && !findPath(ST.selKey)) ST.selKey = null;
    renderAll();
  }

  // ------------------------------------------------------------------ controls
  function buildControls() {
    $('#bands').innerHTML = SIM.BAND_LABELS.map((l, i) => `<button data-band="${i}">${l}</button>`).join('') + `<button data-band="${NB}" title="Average of all octave bands">All</button>`;
    $('#ordsel').value = String(ST.sim.order);
    $('#tsel').value = String(ST.sim.tmax);
    $('#rsel').value = String(ST.sim.range);
    $('#emptychk').checked = !!ST.sim.empty;
    $('#diffchk').checked = !!ST.sim.diffraction;
  }
  function syncControls() {
    document.querySelectorAll('#bands button').forEach((b) => b.classList.toggle('on', +b.dataset.band === bandIdx()));
    const sp = speakers();
    $('#spksel').innerHTML = `<option value="both">All speakers</option>` + sp.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if (ST.sim.spk !== 'both' && !sp.some((s) => s.id === ST.sim.spk)) ST.sim.spk = 'both';
    $('#spksel').value = ST.sim.spk;
    const ls = listeners();
    $('#lisctl').style.display = ls.length > 1 ? '' : 'none';
    $('#lissel').innerHTML = ls.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
    const L0 = ST.project && listener();
    if (L0) $('#lissel').value = L0.id;
  }
  $('#bands').addEventListener('click', (e) => {
    const b = e.target.closest('[data-band]');
    if (!b) return;
    ST.sim.band = +b.dataset.band; saveSim(); renderAll();
  });
  $('#spksel').addEventListener('change', (e) => { ST.sim.spk = e.target.value; saveSim(); renderAll(); });
  $('#lissel').addEventListener('change', (e) => { ST.sim.lis = e.target.value; saveSim(); compute(); });
  $('#ordsel').addEventListener('change', (e) => { ST.sim.order = +e.target.value; saveSim(); compute(); });
  $('#tsel').addEventListener('change', (e) => { ST.sim.tmax = +e.target.value; saveSim(); compute(); });
  $('#diffchk').addEventListener('change', (e) => { ST.sim.diffraction = e.target.checked; saveSim(); compute(); });
  $('#emptychk').addEventListener('change', (e) => { ST.sim.empty = e.target.checked; saveSim(); compute(); });
  $('#exportbtn').addEventListener('click', () => {
    const L0 = ST.project && listener();
    if (!ST.res || !L0) return;
    const data = SIM.exportPaths(ST.project, ST.sim, ST.sc, ST.res, L0);
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (ST.project.name || 'room').replace(/[^\w-]+/g, '-').toLowerCase() + '-sim-paths' + (ST.sim.empty ? '-empty' : '') + (ST.sim.diffraction ? '-diffraction' : '') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#rsel').addEventListener('change', (e) => { ST.sim.range = +e.target.value; saveSim(); renderAll(); });
  document.querySelector('.simtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-stab]');
    if (!b) return;
    ST.tab = b.dataset.stab;
    document.querySelectorAll('.simtabs button').forEach((x) => x.classList.toggle('on', x === b));
    for (const t of ['etc', 'surf', 'room']) $('#tab-' + t).hidden = t !== ST.tab;
    renderAll();
  });

  function renderAll() {
    syncControls();
    if (!ST.project) { $('#simstatus').textContent = 'No project yet. Open this window from the planner (Simulate).'; return; }
    if (ST.tab === 'etc') { renderChart(); renderTable(); renderPlan(); renderInfo(); }
    else if (ST.tab === 'surf') renderMaps();
    else renderRoom();
    renderStatus();
  }
  function renderStatus() {
    const r = ST.res, st = ST.stats;
    const parts = [];
    if (r) parts.push(`${r.paths.length} valid paths from ${r.images} image sources${r.capped ? ' (capped)' : ''} · ${fmt(ST.ms, 0)} ms`);
    if (st) {
      const mid = (st.bands[2].eyring + st.bands[3].eyring) / 2;
      const fs = 2000 * Math.sqrt(mid / st.vol);
      parts.push(`Schroeder frequency ≈ ${fmt(fs, 0)} Hz: below it room modes dominate and these results are only indicative`);
    }
    $('#simstatus').textContent = parts.join('  ·  ');
  }

  // ------------------------------------------------------------------ reflectogram
  function renderChart() {
    const el = $('#chart');
    const W = Math.max(320, el.clientWidth || 800), H = 320;
    const pl = 46, pr = 14, pt = 14, pb = 34;
    const tmax = ST.sim.tmax, range = ST.sim.range;
    const X = (ms) => pl + (Math.max(0, ms) / tmax) * (W - pl - pr);
    const Y = (d) => pt + (Math.min(0, Math.max(-range, d)) / -range) * (H - pt - pb);
    const g = [];
    g.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`);
    const step = tmax <= 20 ? 2 : tmax <= 40 ? 5 : tmax <= 100 ? 10 : 20;
    for (let t = 0; t <= tmax + 1e-9; t += step) {
      g.push(`<line x1="${f1(X(t))}" y1="${pt}" x2="${f1(X(t))}" y2="${H - pb}" stroke="#eee"/>`);
      g.push(`<text x="${f1(X(t))}" y="${H - pb + 15}" text-anchor="middle" font-size="11" fill="#777">${t}</text>`);
    }
    for (let d = 0; d >= -range; d -= 10) {
      g.push(`<line x1="${pl}" y1="${f1(Y(d))}" x2="${W - pr}" y2="${f1(Y(d))}" stroke="${d === 0 ? '#ccc' : '#eee'}"/>`);
      g.push(`<text x="${pl - 6}" y="${f1(Y(d)) + 4}" text-anchor="end" font-size="11" fill="#777">${d}</text>`);
    }
    g.push(`<text x="${W - pr}" y="${H - 4}" text-anchor="end" font-size="11" fill="#777">ms after the direct sound</text>`);
    g.push(`<text x="12" y="${pt + (H - pt - pb) / 2}" text-anchor="middle" font-size="11" fill="#777" transform="rotate(-90 12 ${pt + (H - pt - pb) / 2})">dB re direct</text>`);
    // Reflection-free-zone guide: early reflections at least 20 dB down for the first 20 ms.
    if (tmax >= 10) {
      const x2 = X(Math.min(20, tmax));
      g.push(`<rect x="${X(0)}" y="${f1(Y(-20))}" width="${f1(x2 - X(0))}" height="${f1(Y(-range) - Y(-20))}" fill="#2e7d32" fill-opacity="0.04"/>`);
      g.push(`<line x1="${X(0)}" y1="${f1(Y(-20))}" x2="${f1(x2)}" y2="${f1(Y(-20))}" stroke="#2e7d32" stroke-width="1" stroke-dasharray="5 3"/>`);
      g.push(`<text x="${f1(x2) - 4}" y="${f1(Y(-20)) - 5}" text-anchor="end" font-size="10.5" fill="#2e7d32">reflection-free zone guide: −20 dB for 20 ms</text>`);
    }
    const paths = visiblePaths();
    // Energy envelope in 1 ms bins.
    const bins = new Float64Array(Math.ceil(tmax) + 1);
    for (const p of paths) { const i = Math.floor(p.delay); if (i >= 0 && i < bins.length) bins[i] += Math.pow(10, lvl(p) / 10); }
    let env = `M${X(0)} ${f1(Y(-range))}`;
    for (let i = 0; i < bins.length; i++) {
      const y = bins[i] > 0 ? Y(10 * Math.log10(bins[i])) : Y(-range);
      env += `L${f1(X(i))} ${f1(y)}L${f1(X(Math.min(tmax, i + 1)))} ${f1(y)}`;
    }
    env += `L${f1(X(tmax))} ${f1(Y(-range))}Z`;
    g.push(`<path d="${env}" fill="#6557d2" fill-opacity="0.07" stroke="#6557d2" stroke-opacity="0.25" stroke-width="0.8"/>`);
    const sorted = paths.slice().sort((a, b) => lvl(a) - lvl(b));
    const sel = ST.selKey, hov = ST.hoverKey;
    for (const p of sorted) {
      const k = pathKey(p);
      const on = k === sel || k === hov;
      const col = ORDER_COL[Math.min(p.order, ORDER_COL.length - 1)];
      const x = f1(X(p.delay));
      g.push(`<line x1="${x}" y1="${f1(Y(-range))}" x2="${x}" y2="${f1(Y(lvl(p)))}" stroke="${col}" stroke-width="${on ? 3 : p.order <= 1 ? 1.6 : 1.1}" stroke-opacity="${on ? 1 : p.order <= 1 ? 0.95 : 0.7}"${p.diffracted ? ' stroke-dasharray="3 2"' : ''}/>`);
      if (p.order === 1 || on) g.push(`<circle cx="${x}" cy="${f1(Y(lvl(p)))}" r="${on ? 4 : 2.2}" fill="${col}"/>`);
    }
    for (const k of [hov, sel]) {
      const p = findPath(k);
      if (!p || !paths.includes(p)) continue;
      const x = X(p.delay), y = Y(lvl(p));
      const label = `${p.order === 0 ? 'Direct' : p.planes.map((q) => q.name).join(' → ')}  ${fmt(p.delay, 2)} ms, ${fmt(lvl(p), 1)} dB`;
      const right = x < W * 0.6;
      g.push(`<text x="${f1(x + (right ? 8 : -8))}" y="${f1(Math.max(pt + 10, y - 6))}" text-anchor="${right ? 'start' : 'end'}" font-size="11" fill="#222" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(label)}</text>`);
    }
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif">${g.join('')}</svg>`;
    el._hit = { X, Y, paths, W };
    const sp = chosenSpeakers();
    $('#chartlegend').innerHTML =
      ['Direct', '1st order', '2nd', '3rd', '4th', '5th+'].slice(0, ST.sim.order + 1).map((l, i) => `<span><i style="background:${ORDER_COL[i]}"></i>${l}</span>`).join('') +
      `<span><i style="background:#6557d2;opacity:.35;height:8px"></i>Energy per 1 ms</span>` +
      (ST.sim.diffraction ? `<span><i style="background:repeating-linear-gradient(90deg,#555 0 3px,transparent 3px 5px)"></i>Bent round an edge (diffraction)</span>` : '') +
      `<span>${bandName()} · ${sp.map((s) => esc(s.name)).join(' + ') || 'no speaker'} → ${esc((listener() || {}).name || 'no listener')}</span>` +
      `<span>Paths with more than ${ST.sim.order} bounce${ST.sim.order > 1 ? 's' : ''} are left out, so later arrivals thin out (raise Order to include them)</span>`;
  }
  function chartPick(e) {
    const el = $('#chart'), h = el._hit;
    if (!h) return null;
    const svg = el.querySelector('svg');
    const r = svg.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * h.W, sy = ((e.clientY - r.top) / r.height) * (r.height / r.width * h.W);
    let best = null, bd = 7;
    for (const p of h.paths) {
      const dx = Math.abs(h.X(p.delay) - sx);
      if (dx > 6) continue;
      const top = h.Y(lvl(p));
      const d = dx + (sy < top - 4 ? (top - sy) * 0.3 : 0);
      if (d < bd || (best && Math.abs(d - bd) < 1 && lvl(p) > lvl(best))) { bd = d; best = p; }
    }
    return best;
  }
  $('#chart').addEventListener('mousemove', (e) => {
    const p = chartPick(e);
    const k = p ? pathKey(p) : null;
    if (k !== ST.hoverKey) { ST.hoverKey = k; renderChart(); renderPlan(); }
  });
  $('#chart').addEventListener('mouseleave', () => { if (ST.hoverKey) { ST.hoverKey = null; renderChart(); renderPlan(); } });
  $('#chart').addEventListener('click', (e) => {
    const p = chartPick(e);
    ST.selKey = p ? pathKey(p) : null;
    renderChart(); renderTable(); renderPlan(); renderInfo();
  });

  function routeText(p) { return p.order === 0 ? 'Direct' : p.planes.map((q) => esc(q.name)).join(' → '); }
  function renderTable() {
    const paths = visiblePaths().filter((p) => p.order > 0).sort((a, b) => lvl(b) - lvl(a)).slice(0, 40);
    const sel = ST.selKey;
    const rows = paths.map((p) => `<tr data-k="${esc(pathKey(p))}"${pathKey(p) === sel ? ' class="sel"' : ''}>
      <td><span class="sw" style="background:${SPK[p.si % SPK.length]}"></span>${esc(p.spk.name)}</td>
      <td class="n">${fmt(p.delay, 2)}</td><td class="n">${fmt(lvl(p), 1)}</td><td class="n">${p.order}</td>
      <td>${routeText(p)}</td><td class="thr">${p.crossed.map((o) => esc(o.name)).join(', ')}</td></tr>`).join('');
    $('#pathtable').innerHTML = `<div class="sub">Strongest reflections at ${bandName()} (click to show the path)</div>
      <table class="ptab"><thead><tr><th>Speaker</th><th class="n">Delay ms</th><th class="n">dB</th><th class="n">Order</th><th>Route</th><th>Through absorber</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">No reflections in range.</td></tr>'}</tbody></table>`;
  }
  $('#pathtable').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-k]');
    if (!tr) return;
    ST.selKey = tr.dataset.k === ST.selKey ? null : tr.dataset.k;
    renderChart(); renderTable(); renderPlan(); renderInfo();
  });

  // ------------------------------------------------------------------ plan with path
  function renderPlan() {
    const el = $('#plan');
    const P = ST.project, V = P.room.vertices;
    if (V.length < 3) { el.innerHTML = ''; return; }
    const W = Math.max(260, el.clientWidth || 356);
    const bb = G.bbox(V), pad = 14;
    const k = (W - 2 * pad) / bb.w;
    const H = Math.round(bb.h * k + 2 * pad);
    const T = (p) => ({ x: pad + (p.x - bb.x0) * k, y: pad + (bb.y1 - p.y) * k });
    const pts = (a) => a.map((p) => { const q = T(p); return f1(q.x) + ',' + f1(q.y); }).join(' ');
    const g = [];
    g.push(`<polygon points="${pts(V)}" fill="#f7f5f2" stroke="#2b2b2b" stroke-width="2"/>`);
    for (const t of ['opening', 'rug', 'desk', 'box', 'shape', 'trap', 'panel', 'cloud', 'speaker']) {
      for (const o of P.objects) {
        if (o.type !== t || o.visible === false) continue;
        const [fill, stroke] = STYLE[t] || STYLE.box;
        g.push(`<polygon points="${pts(M.footprint(o))}" fill="${fill}" stroke="${stroke}" stroke-width="0.8"${t === 'cloud' ? ' stroke-dasharray="4 3"' : ''}/>`);
      }
    }
    const drawPath = (p, strong) => {
      const col = ORDER_COL[Math.min(p.order, ORDER_COL.length - 1)];
      const q = p.pts.map(T);
      g.push(`<polyline points="${q.map((a) => f1(a.x) + ',' + f1(a.y)).join(' ')}" fill="none" stroke="${col}" stroke-width="${strong ? 2 : 1}" stroke-opacity="${strong ? 0.95 : 0.35}" stroke-linejoin="round"/>`);
      if (strong) {
        q.slice(1, -1).forEach((a, i) => {
          const pl = p.planes[i];
          const shape = pl.kind === 'edge' ? `<path d="M${f1(a.x - 4)} ${f1(a.y - 4)}L${f1(a.x + 4)} ${f1(a.y + 4)}M${f1(a.x - 4)} ${f1(a.y + 4)}L${f1(a.x + 4)} ${f1(a.y - 4)}" stroke-linecap="round"` : pl.kind === 'ceiling' ? `<rect x="${f1(a.x - 4)}" y="${f1(a.y - 4)}" width="8" height="8" transform="rotate(45 ${f1(a.x)} ${f1(a.y)})"` : pl.kind === 'floor' || pl.kind === 'desk' ? `<rect x="${f1(a.x - 4)}" y="${f1(a.y - 4)}" width="8" height="8"` : `<circle cx="${f1(a.x)}" cy="${f1(a.y)}" r="4.5"`;
          g.push(`${shape} fill="#fff" stroke="${col}" stroke-width="1.5"/>`);
          g.push(`<text x="${f1(a.x + 7)}" y="${f1(a.y - 6)}" font-size="10.5" fill="${col}" stroke="#fff" stroke-width="3" paint-order="stroke">${i + 1}</text>`);
        });
      }
    };
    const vis = visiblePaths();
    const sel = findPath(ST.selKey), hov = findPath(ST.hoverKey);
    if (!sel && !hov) for (const p of vis.filter((p) => p.order > 0).sort((a, b) => lvl(b) - lvl(a)).slice(0, 12)) drawPath(p, false);
    if (sel) drawPath(sel, true);
    if (hov && hov !== sel) drawPath(hov, true);
    for (const s of speakers()) {
      const q = T(M.source(s)), i = speakers().indexOf(s);
      g.push(`<circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="3.5" fill="${SPK[i % SPK.length]}"/>`);
    }
    for (const l of listeners()) {
      const q = T(l);
      g.push(`<circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="${Math.max(4, l.r * k)}" fill="#eeedfe" stroke="#534ab7" stroke-width="1"/><circle cx="${f1(q.x)}" cy="${f1(q.y)}" r="2" fill="#534ab7"/>`);
    }
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif">${g.join('')}</svg>`;
  }
  function renderInfo() {
    const el = $('#pathinfo');
    const p = findPath(ST.selKey);
    if (!p) {
      el.innerHTML = `<div class="note">Plan view of the 12 strongest reflections. Hover or click a spike in the reflectogram, or a row in the table, to see one path with its bounce points and heights.</div>`;
      return;
    }
    const b = bandIdx();
    const steps = [`<div><b>${esc(p.spk.name)}</b> · z ${fmt(p.pts[0].z, 0)} cm · leaves ${fmt(p.offAxis, 0)}° off axis</div>`];
    p.planes.forEach((pl, i) => {
      const Q = p.pts[i + 1];
      if (pl.kind === 'edge') {
        const lossTxt = b >= NB ? SIM.BAND_LABELS.map((l, k) => `${l} −${fmt(pl.dz[k], 1)}`).join(', ') : `−${fmt(pl.dz[b], 1)} dB`;
        steps.push(`<div>${i + 1}. bends round ${esc(pl.name)} at (${fmt(Q.x, 0)}, ${fmt(Q.y, 0)}), z ${fmt(Q.z, 0)} cm · ${fmt(p.diffDelta, 1)} cm detour · ${lossTxt}</div>`);
        return;
      }
      const a = b >= NB ? '' : ` · α ${fmt(pl.alpha[b], 2)}`;
      steps.push(`<div>${i + 1}. ${esc(pl.name)} at (${fmt(Q.x, 0)}, ${fmt(Q.y, 0)}), z ${fmt(Q.z, 0)} cm${a}</div>`);
    });
    steps.push(`<div><b>${esc((listener() || {}).name || 'Listener')}</b> · ear z ${fmt(p.pts[p.pts.length - 1].z, 0)} cm</div>`);
    const head = SIM.BAND_LABELS.map((l, i) => `<th class="${i === b ? 'on' : ''}">${l}</th>`).join('') + `<th class="${b >= NB ? 'on' : ''}">All</th>`;
    const row = p.db.map((d, i) => `<td class="${i === b ? 'on' : ''}">${fmt(d, 1)}</td>`).join('') + `<td class="${b >= NB ? 'on' : ''}">${fmt(p.dbAll, 1)}</td>`;
    el.innerHTML = `<div class="sub" style="margin-top:0">${p.order === 0 ? 'Direct sound' : `Order ${p.order} reflection`}${p.diffracted ? ', diffracted' : ''}</div>
      <div class="route">${steps.join('')}</div>
      <div>Path ${fmt(p.len, 0)} cm (direct ${fmt(p.direct, 0)} cm) · arrives ${fmt(p.delay, 2)} ms after the direct sound</div>
      ${p.crossed.length ? `<div class="thr">Passes through: ${p.crossed.map((o) => esc(o.name)).join(', ')}</div>` : ''}
      <table class="bandtab"><tr><th class="l">Hz</th>${head}</tr><tr><td class="l">dB</td>${row}</tr></table>`;
  }

  // ------------------------------------------------------------------ surface maps
  const VIRIDIS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
  const heat = (t) => {
    t = Math.max(0, Math.min(1, t)) * (VIRIDIS.length - 1);
    const i = Math.min(VIRIDIS.length - 2, Math.floor(t)), u = t - i;
    const a = VIRIDIS[i], b = VIRIDIS[i + 1];
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  };
  function renderMaps() {
    const sc = ST.sc;
    if (!sc) return;
    const sp = chosenSpeakers();
    const key = ST.json + '|' + bandIdx() + '|' + sp.map((s) => s.id).join(',') + '|' + JSON.stringify(ST.sim.mats) + '|' + !!ST.sim.diffraction + '|' + !!ST.sim.empty;
    if (ST.mapsKey !== key) {
      ST.maps = SIM.surfaceMaps(sc, sp, bandIdx() >= NB ? -1 : bandIdx(), 5);
      ST.mapsKey = key;
    }
    const maps = ST.maps;
    let max = -Infinity;
    for (const m of maps) for (const v of m.val) if (isFinite(v) && v > max) max = v;
    const range = ST.sim.range;
    const container = $('#maps');
    const avail = Math.max(400, ($('#tab-surf').clientWidth || 1000) - 40);
    const maxDim = Math.max(...maps.map((m) => m.w));
    const s = Math.max(0.6, Math.min(1.6, (avail * 0.48) / maxDim)); // px per cm
    const dpr = window.devicePixelRatio || 1;
    const paths = visiblePaths().filter((p) => p.order > 0);
    container.innerHTML = '';
    const order = maps.filter((m) => m.kind === 'wall').concat(maps.filter((m) => m.kind === 'ceiling'), maps.filter((m) => m.kind === 'floor'));
    for (const m of order) {
      const cw = Math.round(m.w * s), ch = Math.round(m.h * s);
      const card = document.createElement('div');
      card.className = 'mapcard';
      const pl = m.plane;
      const sub = m.kind === 'wall' ? `${fmt(pl.len, 0)} × ${fmt(sc.H, 0)} cm, seen from inside the room` : 'seen from above, as in the plan';
      card.innerHTML = `<div class="mt">${esc(pl.name)}<small>${sub}</small></div>`;
      const cv = document.createElement('canvas');
      cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
      cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
      card.appendChild(cv);
      container.appendChild(card);
      const ctx = cv.getContext('2d');
      ctx.scale(dpr, dpr);
      // Mapping from surface coordinates to canvas.
      let toC, flip = false, t = null;
      if (m.kind === 'wall') {
        t = G.norm(G.sub(pl.b, pl.a));
        const right = { x: -pl.n.y, y: pl.n.x };
        flip = G.dot(t, right) < 0;
        toC = (Q) => { const u = G.dot(G.sub(Q, pl.a), t); return { x: (flip ? pl.len - u : u) * s, y: (sc.H - Q.z) * s }; };
      } else {
        toC = (Q) => ({ x: (Q.x - m.bb.x0) * s, y: (m.bb.y1 - Q.y) * s });
      }
      const cwc = cw / m.cols, chc = ch / m.rows;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
      for (let r = 0; r < m.rows; r++) {
        for (let c = 0; c < m.cols; c++) {
          const v = m.val[r * m.cols + c];
          if (!isFinite(v)) continue;
          const [R, Gc, B] = heat(1 + (v - max) / range);
          ctx.fillStyle = `rgb(${R | 0},${Gc | 0},${B | 0})`;
          const cc = flip ? m.cols - 1 - c : c;
          ctx.fillRect(Math.floor(cc * cwc), Math.floor(r * chc), Math.ceil(cwc) + 1, Math.ceil(chc) + 1);
        }
      }
      // Absorbers covering this surface.
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.setLineDash([]);
      for (const ab of sc.absorbers) {
        if (m.kind === 'wall') {
          const near = ab.poly.filter((q) => G.distSeg(q, pl.a, pl.b) <= 3);
          if (near.length < 2) continue;
          const us = near.map((q) => toC({ x: q.x, y: q.y, z: ab.z1 }).x);
          const x0 = Math.min(...us), x1 = Math.max(...us);
          if (x1 - x0 < 1) continue;
          const y0 = (sc.H - ab.z1) * s, y1 = (sc.H - ab.z0) * s;
          ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
          label(ctx, ab.o.name, x0 + 3, y0 + 11);
        } else {
          const show = m.kind === 'ceiling' ? ab.o.type === 'cloud' || ab.z1 >= sc.H - 30 : ab.z0 <= 3;
          if (!show) continue;
          const q = ab.poly.map((p) => toC(p));
          ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
          if (ab.o.type !== 'trap') { const b2 = G.bbox(q); label(ctx, ab.o.name, b2.x0 + 3, b2.y0 + 11); }
        }
      }
      if (m.kind === 'wall') {
        // Windows and doors in this wall: dashed outline; inside it the map shows the glass / door leaf.
        for (const h of pl.holes || []) {
          const p0 = toC({ x: pl.a.x + t.x * h.u0, y: pl.a.y + t.y * h.u0, z: h.z1 }), p1 = toC({ x: pl.a.x + t.x * h.u1, y: pl.a.y + t.y * h.u1, z: h.z0 });
          ctx.setLineDash([5, 3]); ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff';
          ctx.strokeRect(Math.min(p0.x, p1.x), p0.y, Math.abs(p1.x - p0.x), p1.y - p0.y);
          ctx.setLineDash([]);
          label(ctx, h.o.name + (h.pane ? '' : ' (open)'), Math.min(p0.x, p1.x) + 3, p1.y - 4);
        }
      }
      if (m.kind === 'floor') {
        ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1;
        for (const pl2 of sc.planes.filter((x) => x.kind === 'desk')) {
          const q = pl2.poly.map((p) => toC(p));
          ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      // Specular hits that reach the ear (strongest drawn last).
      const hits = [];
      for (const p of paths) p.planes.forEach((q, i) => { if (q === pl || (m.kind === 'wall' && (q.kind === 'pane' || q.kind === 'reveal') && q.wallI === pl.i)) hits.push({ p, Q: p.pts[i + 1], bounce: i + 1 }); });
      hits.sort((a, b) => lvl(a.p) - lvl(b.p));
      for (const h of hits) {
        const c = toC(h.Q);
        const r = 2 + 5 * Math.max(0, Math.min(1, (lvl(h.p) + range) / range));
        ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        if (h.p.order === 1) { ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = SPK[h.p.si % SPK.length]; ctx.stroke(); }
        else { ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); }
      }
    }
    $('#maplegend').innerHTML = `<span>Direct sound arriving on each surface, ${bandName()}, ${sp.map((s) => esc(s.name)).join(' + ')}:</span>
      <span>−${range} dB<span class="grad" style="background:linear-gradient(to right, rgb(68,1,84), rgb(59,82,139), rgb(33,145,140), rgb(94,201,98), rgb(253,231,37))"></span>0 dB (loudest spot)</span>
      <span><span class="mk" style="background:#fff;border:1.5px solid ${SPK[0]}"></span>first-order reflection point reaching the ear (size = level)</span>
      <span><span class="mk" style="background:#555;border:1.5px solid #fff"></span>higher-order bounce point</span>
      <span>White outline: absorber</span>
      <span>${ST.sim.diffraction ? 'Shadows include sound bent round desk edges, room corners and window recesses (single-edge diffraction)' : 'Diffraction off: shadows are hard, as if sound were light'}</span>`;
  }
  function label(ctx, text, x, y) {
    ctx.font = '10.5px Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = '#fff'; ctx.fillText(text, x, y);
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff';
  }

  // ------------------------------------------------------------------ room & RT60
  function renderRoom() {
    const st = ST.stats, sc = ST.sc;
    if (!st) return;
    const mats = ST.sim.mats;
    const opt = (sel) => Object.entries(SIM.MATERIALS).map(([k, m]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
    const bandHead = SIM.BAND_LABELS.map((l) => `<th class="n">${l}</th>`).join('');
    const aRow = (a) => a.map((x) => `<td class="n">${fmt(x, 2)}</td>`).join('');
    const surfRows = st.surfaces.map((s) => {
      const pl = s.plane;
      if (!pl || pl.kind === 'pane' || pl.kind === 'reveal') {
        // Windows, doors and their reveals: material follows from the opening (reveals: the wall's).
        const what = !pl ? 'open (absorbs all)' : pl.mat === 'wall' ? 'as its wall' : SIM.MATERIALS[pl.mat].name;
        return `<tr><td>${esc(s.name)}</td><td class="n">${fmt(s.area, 2)}</td><td class="note">${esc(what)}</td>${aRow(s.alpha)}</tr>`;
      }
      const key = pl.kind === 'wall' ? (mats.wall[pl.i] || mats.wallDefault) : pl.kind === 'floor' ? mats.floor : mats.ceiling;
      const sel = pl.kind === 'wall' ? `data-mat="wall" data-i="${pl.i}"` : `data-mat="${pl.kind}"`;
      return `<tr><td>${esc(s.name)}</td><td class="n">${fmt(s.area, 1)}</td><td><select ${sel}>${opt(key)}</select></td>${aRow(s.alpha)}</tr>`;
    }).join('');
    const absRows = st.absorbers.map((a) => `<tr><td>${esc(a.o.name)}</td><td class="n">${fmt(a.area, 2)}</td><td>${esc(RA.absorption.describe(a.info))}</td>${aRow(a.alpha)}</tr>`).join('');
    const tol = (f, t) => (f >= 200 && f <= 4000 ? (Math.abs(t - st.tm) <= 0.05 ? 'ok' : 'bad') : '');
    const rtRow = (name, key) => `<tr><td>${name}</td><td></td><td></td>${st.bands.map((b) => `<td class="n ${tol(b.f, b[key])}">${fmt(b[key], 2)}</td>`).join('')}</tr>`;
    $('#roomstats').innerHTML = `
      <div class="sec"><h3>Room</h3>
        <div>Floor area ${fmt(st.floorArea, 2)} m² · volume ${fmt(st.vol, 1)} m³ · total surface ${fmt(st.S, 1)} m²</div></div>
      <div class="sec"><h3>Surfaces</h3>
        <table class="ptab"><thead><tr><th>Surface</th><th class="n">Area m²</th><th>Material</th>${bandHead}</tr></thead><tbody>${surfRows}</tbody></table>
        <p class="note">Areas exclude the parts covered by absorbers. Desk tops are treated as reflecting wood. Materials are stored with this window, not in the project file.</p></div>
      <div class="sec"><h3>Absorbers (objects marked Absorbs)</h3>
        <table class="ptab"><thead><tr><th>Object</th><th class="n">Exposed m²</th><th>Model</th>${bandHead}</tr></thead><tbody>${absRows || '<tr><td colspan="10" class="empty">None.</td></tr>'}</tbody></table>
        <p class="note">Absorbers with a flow resistivity are computed from it (Miki model, layer on a hard surface, random incidence); the others use typical values for mineral wool or foam by thickness. Panels use their depth as thickness, clouds and rugs their height, corner traps their depth across the corner. A sound path passing through an absorber loses √(1−α) of its energy per pass, so a reflection off the wall behind a panel loses (1−α).</p></div>
      <div class="sec"><h3>Reverberation estimate</h3>
        <table class="ptab"><thead><tr><th></th><th></th><th></th>${bandHead}</tr></thead><tbody>
          <tr><td>Absorption A (m²)</td><td></td><td></td>${st.bands.map((b) => `<td class="n">${fmt(b.A, 2)}</td>`).join('')}</tr>
          <tr><td>Mean α</td><td></td><td></td>${st.bands.map((b) => `<td class="n">${fmt(b.alpha, 2)}</td>`).join('')}</tr>
          ${rtRow('RT60 Sabine (s)', 'sabine')}${rtRow('RT60 Eyring (s)', 'eyring')}
        </tbody></table>
        ${rtChart(st)}
        <p class="note">EBU Tech 3276 reference for this volume: T<sub>m</sub> = 0.25·(V/100 m³)<sup>1/3</sup> = ${fmt(st.tm, 2)} s, ±0.05 s from 200 Hz to 4 kHz (green within, red outside). These are statistical estimates that assume a diffuse sound field, which a small room does not really have; use them to compare treatment options rather than as measurements.</p></div>`;
  }
  function rtChart(st) {
    const W = 560, H = 180, pl = 40, pr = 10, pt = 10, pb = 26;
    const maxT = Math.max(0.3, ...st.bands.map((b) => Math.max(b.sabine, b.eyring)), st.tm + 0.1) * 1.1;
    const X = (i) => pl + (i / (NB - 1)) * (W - pl - pr);
    const Y = (t) => pt + (1 - t / maxT) * (H - pt - pb);
    const g = [];
    for (let t = 0; t <= maxT; t += maxT > 1 ? 0.2 : 0.1) {
      g.push(`<line x1="${pl}" x2="${W - pr}" y1="${f1(Y(t))}" y2="${f1(Y(t))}" stroke="#eee"/><text x="${pl - 5}" y="${f1(Y(t)) + 4}" font-size="10.5" text-anchor="end" fill="#777">${fmt(t, 1)}</text>`);
    }
    SIM.BAND_LABELS.forEach((l, i) => g.push(`<text x="${f1(X(i))}" y="${H - 8}" font-size="10.5" text-anchor="middle" fill="#777">${l}</text>`));
    const xa = X(Math.log2(200 / 125)), xb = X(Math.log2(4000 / 125));
    g.push(`<rect x="${f1(xa)}" y="${f1(Y(st.tm + 0.05))}" width="${f1(xb - xa)}" height="${f1(Y(st.tm - 0.05) - Y(st.tm + 0.05))}" fill="#2e7d32" fill-opacity="0.1"/>`);
    g.push(`<line x1="${f1(xa)}" x2="${f1(xb)}" y1="${f1(Y(st.tm))}" y2="${f1(Y(st.tm))}" stroke="#2e7d32" stroke-dasharray="4 3"/>`);
    const line = (key, col, dash) => `<polyline points="${st.bands.map((b, i) => `${f1(X(i))},${f1(Y(b[key]))}`).join(' ')}" fill="none" stroke="${col}" stroke-width="1.8"${dash ? ' stroke-dasharray="5 3"' : ''}/>` +
      st.bands.map((b, i) => `<circle cx="${f1(X(i))}" cy="${f1(Y(b[key]))}" r="2.5" fill="${col}"/>`).join('');
    g.push(line('sabine', '#9b8bbf', true));
    g.push(line('eyring', '#6557d2', false));
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:100%;margin-top:10px" font-family="Roboto, -apple-system, Segoe UI, Helvetica, Arial, sans-serif">${g.join('')}</svg>
      <div class="legendrow"><span><i style="background:#6557d2"></i>Eyring</span><span><i style="background:#9b8bbf"></i>Sabine</span><span><i style="background:#2e7d32;opacity:.4;height:8px"></i>EBU target ±0.05 s</span><span>RT60 in seconds per octave band (Hz)</span></div>`;
  }
  $('#roomstats').addEventListener('change', (e) => {
    const t = e.target.closest('select[data-mat]');
    if (!t) return;
    const m = ST.sim.mats;
    if (t.dataset.mat === 'wall') m.wall[t.dataset.i] = t.value;
    else m[t.dataset.mat] = t.value;
    saveSim();
    compute();
  });

  // ------------------------------------------------------------------ boot
  buildControls();
  new ResizeObserver(() => { if (ST.project) renderAll(); }).observe($('#simmain'));
  RA.simapp = { compute, state: ST, render: renderAll };
  if (ST.project) compute(); else renderAll();
})((window.RA = window.RA || {}));
