// Absorption of porous absorbers per octave band (125 Hz … 8 kHz). Shared by the planner and the simulation.
//
// With a flow resistivity σ [Pa·s/m²] the layer is modelled physically: Miki's empirical model
// (Y. Miki, J. Acoust. Soc. Jpn. (E) 11(1), 1990) gives the material's characteristic impedance and
// wavenumber from f/σ; a layer of thickness d on a rigid backing has surface impedance
// Zs = −j·Zc·cot(k·d). The absorption is the random-incidence (statistical) value for a locally
// reacting surface (Paris formula), averaged over three 1/3-octave points per octave band.
// Without σ, typical published values by thickness are used.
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
  AB.CARPET = [0.02, 0.06, 0.14, 0.37, 0.60, 0.65, 0.65]; // carpet on concrete, for rugs without σ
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
  const ccot = (z) => {
    const [x, y] = z;
    const sin = [Math.sin(x) * Math.cosh(y), Math.cos(x) * Math.sinh(y)];
    const cos = [Math.cos(x) * Math.cosh(y), -Math.sin(x) * Math.sinh(y)];
    return cdiv(cos, sin);
  };

  // Normalised surface impedance Zs/(ρ0·c0) of a layer (σ in Pa·s/m², d in m) on a rigid backing at f Hz.
  AB.surfaceImpedance = (sigma, d, f) => {
    const X = f / sigma;
    const a = Math.pow(X, -0.632), b = Math.pow(X, -0.618);
    const zc = [1 + 0.0699 * a, -0.1071 * a];           // Zc / (ρ0 c0)
    const k0 = (2 * Math.PI * f) / C0;
    const k = [k0 * (1 + 0.1093 * b), -k0 * 0.1597 * b]; // complex wavenumber (e^{jωt})
    return cmul([0, -1], cmul(zc, ccot([k[0] * d, k[1] * d])));
  };
  // Absorption at angle θ (radians from the normal) of a locally reacting surface with impedance z.
  const alphaAt = (z, th) => {
    const c = Math.cos(th);
    const zc = [z[0] * c, z[1] * c];
    const r = cdiv([zc[0] - 1, zc[1]], [zc[0] + 1, zc[1]]);
    return 1 - (r[0] * r[0] + r[1] * r[1]);
  };
  AB.alphaNormal = (sigma, d, f) => alphaAt(AB.surfaceImpedance(sigma, d, f), 0);
  // Random incidence (Paris): α = ∫₀^{π/2} α(θ) sin 2θ dθ.
  AB.alphaRandom = (sigma, d, f) => {
    const z = AB.surfaceImpedance(sigma, d, f), N = 90;
    let s = 0;
    for (let i = 0; i < N; i++) { const th = ((i + 0.5) / N) * (Math.PI / 2); s += alphaAt(z, th) * Math.sin(2 * th); }
    return Math.max(0, Math.min(1, (s * Math.PI) / 2 / N));
  };
  // Octave-band values for σ (Pa·s/m²) and thickness t (cm).
  AB.fromFlowResistivity = (sigma, t) => AB.BANDS.map((f) => {
    let s = 0;
    for (const m of [Math.pow(2, -1 / 3), 1, Math.pow(2, 1 / 3)]) s += AB.alphaRandom(sigma, t / 100, f * m);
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
  const hasSigma = (o) => typeof o.sigma === 'number' && o.sigma > 0;
  // Absorption of an object per band, and how it was obtained.
  AB.forObject = (o) => {
    const t = AB.thickness(o);
    if (hasSigma(o)) return { a: AB.fromFlowResistivity(o.sigma, t), model: 'flow', t, sigma: o.sigma };
    if (o.type === 'rug') return { a: AB.CARPET.slice(), model: 'carpet', t };
    return { a: AB.typical(t), model: 'typical', t };
  };
  AB.describe = (r) => (r.model === 'flow'
    ? `porous ${+r.t.toFixed(1)} cm, ${Math.round(r.sigma).toLocaleString('en')} Pa·s/m²`
    : r.model === 'carpet' ? 'carpet / rug (typical)' : `porous ${+r.t.toFixed(1)} cm (typical values)`);
})((window.RA = window.RA || {}));
