// Analysis window shell (analyse.html): project input from the planner, the controls shared by the
// reflection simulation (simapp.js) and the room mode analysis (modesapp.js), tabs and the source label.
// Both views register here; only the one whose tab is showing computes, the other catches up when shown.
(function (RA) {
  'use strict';
  const M = RA.model, SIM = RA.sim;
  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'roomplanner.project.v1';
  const SIM_KEY = 'roomplanner.sim.v1';
  const UI_KEY = 'roomplanner.analyse.v1';
  const GROUP = { etc: 'sim', surf: 'sim', room: 'sim', resp: 'modes', seat: 'modes' };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Simulation settings (speaker, listener, empty room, ...) are shared by both views. Surface materials are
  // part of the project (on its room); a 'mats' entry left in older saved settings is not used here, and
  // the planner moves it onto the autosaved project once (adoptSimMaterials in app.js).
  function loadSim() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SIM_KEY)); } catch (e) { s = null; }
    return Object.assign(JSON.parse(JSON.stringify(SIM.DEFAULTS)), s || {});
  }
  function initialTab() {
    const h = location.hash.slice(1);
    if (GROUP[h]) return h;
    let t = null;
    try { t = localStorage.getItem(UI_KEY); } catch (e) { t = null; }
    return GROUP[t] ? t : 'etc';
  }

  const views = {};             // group -> { update(what) }
  const pending = { sim: true, modes: true }; // changes a hidden view has not seen yet
  const S = { project: null, json: '', tab: initialTab() };

  const sh = {
    sim: loadSim(),
    get project() { return S.project; },
    get json() { return S.json; },
    get tab() { return S.tab; },
    active: (group) => GROUP[S.tab] === group,
    saveSim() { try { localStorage.setItem(SIM_KEY, JSON.stringify(sh.sim)); } catch (e) { /* storage unavailable */ } },
    register(group, view) { views[group] = view; },
    // Something changed that a view depends on ('project', 'spk', 'lis', 'empty').
    // `from` is the group that made the change and has already handled it.
    changed(what, from) {
      for (const g of Object.keys(views)) {
        if (g === from) continue;
        if (sh.active(g)) views[g].update(what);
        else pending[g] = true;
      }
    },
  };
  RA.analyse = sh;

  // ------------------------------------------------------------------ shared controls
  const speakers = () => (S.project ? S.project.objects.filter((o) => o.type === 'speaker' && o.visible !== false) : []);
  const listeners = () => (S.project ? S.project.objects.filter((o) => o.type === 'listener' && o.visible !== false) : []);
  function syncShared() {
    const sim = sh.sim, sp = speakers();
    if (sim.spk !== 'both' && !sp.some((s) => s.id === sim.spk)) sim.spk = 'both';
    $('#spksel').innerHTML = (sp.length > 1 ? '<option value="both">All speakers</option>' : '') + sp.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    $('#spksel').value = sp.length > 1 ? sim.spk : sp[0] ? sp[0].id : '';
    const ls = listeners();
    $('#lisctl').style.display = ls.length > 1 ? '' : 'none';
    $('#lissel').innerHTML = ls.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
    const L = ls.find((l) => l.id === sim.lis) || (S.project && ls.find((l) => l.id === S.project.settings.pair.l)) || ls[0];
    if (L) $('#lissel').value = L.id;
    $('#emptychk').checked = !!sim.empty;
  }
  $('#spksel').addEventListener('change', (e) => { sh.sim.spk = speakers().length > 1 ? e.target.value : 'both'; sh.saveSim(); sh.changed('spk'); });
  $('#lissel').addEventListener('change', (e) => { sh.sim.lis = e.target.value; sh.saveSim(); sh.changed('lis'); });
  $('#emptychk').addEventListener('change', (e) => { sh.sim.empty = e.target.checked; sh.saveSim(); sh.changed('empty'); });

  // ------------------------------------------------------------------ tabs
  function setTab(t) {
    S.tab = t;
    try { localStorage.setItem(UI_KEY, t); } catch (e) { /* storage unavailable */ }
    if (location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t);
    const g = GROUP[t];
    document.querySelectorAll('.simtabs [data-atab]').forEach((b) => b.classList.toggle('on', b.dataset.atab === t));
    for (const k of Object.keys(GROUP)) $('#tab-' + k).hidden = k !== t;
    document.querySelectorAll('[data-group]').forEach((el) => { el.hidden = el.dataset.group !== g; });
    const v = views[g];
    if (!v) return;
    const what = pending[g] ? 'project' : 'show';
    pending[g] = false;
    v.update(what);
  }
  document.querySelector('.simtabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-atab]');
    if (b && b.dataset.atab !== S.tab) setTab(b.dataset.atab);
  });
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (GROUP[h] && h !== S.tab) setTab(h); });

  // ------------------------------------------------------------------ project input
  function setJSON(json, src) {
    if (!json) return;
    $('#srcinfo').textContent = '· ' + src;
    if (json === S.json) return;
    let p;
    try { p = M.normalize(JSON.parse(json)); } catch (e) { return; }
    S.json = json;
    S.project = p;
    syncShared();
    sh.changed('project');
  }
  const target = location.protocol === 'file:' || location.origin === 'null' ? '*' : location.origin;
  window.addEventListener('message', (e) => {
    if (!window.opener || e.source !== window.opener) return;
    if (e.data && e.data.type === 'roomplanner:project') setJSON(e.data.json, 'live from the planner');
  });
  window.addEventListener('storage', (e) => {
    if (e.key === LS_KEY && e.newValue && !(window.opener && !window.opener.closed)) setJSON(e.newValue, 'autosaved project');
  });

  // ------------------------------------------------------------------ boot (after simapp.js and modesapp.js have registered)
  document.addEventListener('DOMContentLoaded', () => {
    syncShared();
    setTab(S.tab);
    try { setJSON(localStorage.getItem(LS_KEY), 'autosaved project'); } catch (e) { /* no storage */ }
    if (window.opener && !window.opener.closed) try { window.opener.postMessage({ type: 'roomplanner:hello' }, target); } catch (e) { /* ignore */ }
  });
})((window.RA = window.RA || {}));
