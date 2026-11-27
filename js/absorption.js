// Absorption of porous absorbers per octave band (125 Hz … 8 kHz). Shared by the planner and the simulation.
//
// With a flow resistivity σ [Pa·s/m²] the layer is modelled physically: Miki's empirical model
// (Y. Miki, J. Acoust. Soc. Jpn. (E) 11(1), 1990) gives the material's characteristic impedance Zc and
// wavenumber k from f/σ. The layer (thickness d) sits on an air gap (depth g) in front of a rigid wall:
//   air gap at incidence θ (extended reaction): Zg = −j·ρ0c0·cot(k0·g·cosθ) / cosθ   (rigid wall: Zg → ∞)
//   porous layer over Zg (locally reacting):     Zs = Zc·(Zg·cos kd + j·Zc·sin kd) / (Zc·cos kd + j·Zg·sin kd)
// The absorption is the random-incidence (statistical) value (Paris formula), averaged over three
// 1/3-octave points per octave band. Without σ, typical published values by thickness are used; an
// absorber with an air gap but no σ is computed with an assumed σ (the table has no way to include a gap).
(function (RA) {
  'use strict';
  const AB = (RA.absorption = {});
  AB.BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];
  const RHO = 1.204, C0 = 343; // air at 20 °C

  // Typical values: porous absorber (mineral wool or foam) directly on a hard surface, by thickness in cm.
  const POROUS = [
    [2.5, [0.05, 0.15, 0.45, 0.80, 0.95, 0.95, 0.95]],
    [5, [0.15, 0.45, 0.85, 0.95, 0.95, 0.95, 0.95]],
    [10, [0.40, 0.85, 0.95, 0.95, 0.95, 0.95, 0.95]],
    [15, [0.60, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95]],
    [20, [0.80, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95]],
  ];
  // Room surfaces (walls, floor, ceiling, window glass, doors): energy absorption per octave band
  // (typical published values). Chosen per surface on the room in the planner; used by the simulation and the room modes.
  AB.MATERIALS = {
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
  };  AB.CARPET = [0.02, 0.06, 0.14, 0.37, 0.60, 0.65, 0.65]; // carpet on concrete, for rugs without σ
  const lerp = (a, b, t) => a + (b - a) * t;
  AB.typical = (t) => {
    if (t <= POROUS[0][0]) return POROUS[0][1].map((a) => (a * Math.max(0, t)) / POROUS[0][0]);
    for (let i = 1; i < POROUS.length; i++) {
      if (t <= POROUS[i][0]) {
        const u = (t - POROUS[i - 1][0]) / (POROUS[i][0] - POROUS[i - 1][0]);
        return POROUS[i][1].map((a, b) => lerp(POROUS[i - 1][1][b], a, u));
      }
    }
    return POROUS[POROUS.length - 1][1].slice();
  };

  // ---- complex numbers as [re, im]
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cdiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
  const csin = (z) => [Math.sin(z[0]) * Math.cosh(z[1]), Math.cos(z[0]) * Math.sinh(z[1])];
  const ccos = (z) => [Math.cos(z[0]) * Math.cosh(z[1]), -Math.sin(z[0]) * Math.sinh(z[1])];
  const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const J = [0, 1];
  const ccot = (z) => {
    const [x, y] = z;
    const sin = [Math.sin(x) * Math.cosh(y), Math.cos(x) * Math.sinh(y)];
    const cos = [Math.cos(x) * Math.cosh(y), -Math.sin(x) * Math.sinh(y)];
    return cdiv(cos, sin);
  };

  // Miki: normalised characteristic impedance and complex wavenumber (e^{jωt}) of the material.
  const miki = (sigma, f) => {
    const X = f / sigma;
    const a = Math.pow(X, -0.632), b = Math.pow(X, -0.618);
    const k0 = (2 * Math.PI * f) / C0;
    return { zc: [1 + 0.0699 * a, -0.1071 * a], k: [k0 * (1 + 0.1093 * b), -k0 * 0.1597 * b], k0 };
  };
  // Normalised surface impedance Zs/(ρ0·c0) of a layer (σ in Pa·s/m², d in m) on a rigid backing at f Hz.
  AB.surfaceImpedance = (sigma, d, f) => {
    const { zc, k } = miki(sigma, f);
    return cmul([0, -1], cmul(zc, ccot([k[0] * d, k[1] * d])));
  };
  // Same, with an air gap g (m) between the layer and the wall, for sound arriving at angle th (rad).
  AB.surfaceImpedanceGap = (sigma, d, g, f, th) => {
    const { zc, k, k0 } = miki(sigma, f);
    if (!(g > 0)) return cmul([0, -1], cmul(zc, ccot([k[0] * d, k[1] * d])));
    const c = Math.max(1e-6, Math.cos(th));
    const zg = cmul([0, -1 / c], ccot([k0 * g * c, 0]));
    const kd = [k[0] * d, k[1] * d], cs = ccos(kd), sn = csin(kd);
    const num = cadd(cmul(zg, cs), cmul(J, cmul(zc, sn)));
    const den = cadd(cmul(zc, cs), cmul(J, cmul(zg, sn)));
    return cmul(zc, cdiv(num, den));
  };
  // Absorption at angle θ (radians from the normal) of a locally reacting surface with impedance z.
  const alphaAt = (z, th) => {
    const c = Math.cos(th);
    const zc = [z[0] * c, z[1] * c];
    const r = cdiv([zc[0] - 1, zc[1]], [zc[0] + 1, zc[1]]);
    return 1 - (r[0] * r[0] + r[1] * r[1]);
  };
  AB.alphaNormal = (sigma, d, f) => alphaAt(AB.surfaceImpedance(sigma, d, f), 0);
  // Random incidence (Paris): α = ∫₀^{π/2} α(θ) sin 2θ dθ. g: air gap in m (0 = on the wall).
  AB.alphaRandom = (sigma, d, f, g) => {
    const N = 90, rigid = !(g > 0), z0 = rigid ? AB.surfaceImpedance(sigma, d, f) : null;
    let s = 0;
    for (let i = 0; i < N; i++) {
      const th = ((i + 0.5) / N) * (Math.PI / 2);
      s += alphaAt(rigid ? z0 : AB.surfaceImpedanceGap(sigma, d, g, f, th), th) * Math.sin(2 * th);
    }
    return Math.max(0, Math.min(1, (s * Math.PI) / 2 / N));
  };
  // Octave-band values for σ (Pa·s/m²), thickness t (cm) and air gap gap (cm).
  AB.fromFlowResistivity = (sigma, t, gap) => AB.BANDS.map((f) => {
    let s = 0;
    for (const m of [Math.pow(2, -1 / 3), 1, Math.pow(2, 1 / 3)]) s += AB.alphaRandom(sigma, t / 100, f * m, (gap || 0) / 100);
    return s / 3;
  });

  // Effective porous thickness of an absorbing object (cm).
  AB.thickness = (o) => {
    if (o.type === 'panel') return o.d;
    if (o.type === 'cloud' || o.type === 'rug') return o.h;
    if (o.type === 'trap') return o.shape === 'triangle' ? (o.w * o.d) / Math.hypot(o.w, o.d) : Math.min(o.w, o.d);
    return Math.min(o.w, o.d, o.h);
  };
  AB.SIGMA_RANGE = [500, 500000];
  AB.ASSUMED_SIGMA = 10000;  // used for an air gap when no σ is given
  AB.MAX_AUTO_GAP = 100;     // cm: farther from a wall than this counts as free-standing (no gap modelled)
  const hasSigma = (o) => typeof o.sigma === 'number' && o.sigma > 0;

  // Air gap behind an absorber (cm), measured from the drawing: clouds up to the ceiling, everything
  // else to the nearest wall. Rugs lie on the floor and have no air gap.
  AB.autoGap = (o, room) => {
    if (o.type === 'cloud') return room ? Math.max(0, room.height - (o.z + o.h)) : 0;
    if (o.type === 'rug') return 0;
    const V = room && room.vertices;
    if (!V || V.length < 3) return 0;
    const G = RA.geom, fp = RA.model.footprint(o);
    let best = Infinity;
    for (const p of fp) for (let i = 0; i < V.length; i++) best = Math.min(best, G.distSeg(p, V[i], V[(i + 1) % V.length]));
    return best <= AB.MAX_AUTO_GAP ? Math.max(0, best) : 0;
  };
  AB.gapOf = (o, room) => (o.type === 'rug' ? { gap: 0, measured: false }
    : typeof o.gap === 'number' ? { gap: Math.max(0, o.gap), measured: false } : { gap: AB.autoGap(o, room), measured: true });

  // Absorption of an object per band, and how it was obtained. room: for measuring the air gap.
  AB.forObject = (o, room) => {
    const t = AB.thickness(o);
    const { gap, measured } = AB.gapOf(o, room);
    const g = gap >= 0.5 ? gap : 0;
    if (hasSigma(o)) return { a: AB.fromFlowResistivity(o.sigma, t, g), model: 'flow', t, sigma: o.sigma, gap: g, measured };
    if (o.type === 'rug') return { a: AB.CARPET.slice(), model: 'carpet', t, gap: 0, measured };
    if (g) return { a: AB.fromFlowResistivity(AB.ASSUMED_SIGMA, t, g), model: 'flow', t, sigma: AB.ASSUMED_SIGMA, assumed: true, gap: g, measured };
    return { a: AB.typical(t), model: 'typical', t, gap: 0, measured };
  };
  const fmtGap = (r) => (r.gap ? ` + ${+r.gap.toFixed(1)} cm air gap${r.measured ? ' (measured)' : ''}` : '');
  AB.describe = (r) => (r.model === 'flow'
    ? `porous ${+r.t.toFixed(1)} cm${fmtGap(r)}, ${Math.round(r.sigma).toLocaleString('en')} Pa·s/m²${r.assumed ? ' (assumed)' : ''}`
    : r.model === 'carpet' ? 'carpet / rug (typical)' : `porous ${+r.t.toFixed(1)} cm (typical values)`);
})((window.RA = window.RA || {}));
