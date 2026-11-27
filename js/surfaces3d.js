// Procedural surface finishes for the 3D view: generated on a canvas (no image files), to scale.
// Each finish returns { map, bump, size: [w, h] in cm covered by one texture tile, roughness, bumpScale }.
(function (RA) {
  'use strict';
  const SF = (RA.surfaces3d = {});

  SF.FINISHES = {
    walls: [['paint', 'Smooth paint'], ['bagged', 'Bagged brick (painted)'], ['brick', 'Exposed brick'], ['concrete', 'Concrete']],
    floor: [['carpettiles', 'Carpet tiles'], ['carpet', 'Carpet'], ['planks', 'Wood planks'], ['concrete', 'Concrete'], ['plain', 'Plain']],
    ceiling: [['paint', 'Paint']],
    desk: [['oak', 'Oak'], ['walnut', 'Walnut'], ['laminate', 'Laminate']],
  };
  SF.DEFAULTS = {
    walls: { finish: 'bagged', color: '#f8f7f4', bag: { joint: 0.05, flush: 0.24, wobble: 0.8 } },
    floor: { finish: 'carpettiles', color: '#515459' },
    ceiling: { finish: 'paint', color: '#f6f5f2' },
    desk: { finish: 'laminate', color: '#e9cdb7' },
  };
  // Suggested colour when a finish is picked (the colour can still be changed afterwards).
  SF.FINISH_COLORS = { bagged: '#f3f1ec', paint: '#efece6', brick: '#9a4f37', concrete: '#a9a6a0', carpettiles: '#4a4c50', carpet: '#6b6660', planks: '#b48a5a', plain: '#e3dccf', oak: '#c9a36b', walnut: '#6b4a32', laminate: '#e9e6df' };

  // ---- helpers
  const rnd = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const css = ([r, g, b], f = 1) => `rgb(${Math.max(0, Math.min(255, r * f)) | 0},${Math.max(0, Math.min(255, g * f)) | 0},${Math.max(0, Math.min(255, b * f)) | 0})`;
  // Add per-pixel noise (amp in 0..255) to a canvas; grey = same offset on all channels.
  function noise(c, amp, seed) {
    const ctx = c.getContext('2d'), d = ctx.getImageData(0, 0, c.width, c.height), a = d.data, r = rnd(seed);
    for (let i = 0; i < a.length; i += 4) { const n = (r() - 0.5) * amp; a[i] += n; a[i + 1] += n; a[i + 2] += n; }
    ctx.putImageData(d, 0, 0);
  }
  // Soft low-frequency blotches (e.g. bagging, concrete).
  function blotches(c, count, rmin, rmax, alpha, seed, dark) {
    const ctx = c.getContext('2d'), r = rnd(seed);
    for (let i = 0; i < count; i++) {
      const x = r() * c.width, y = r() * c.height, rad = rmin + r() * (rmax - rmin);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const col = (dark ?? r() < 0.5) ? '0,0,0' : '255,255,255';
      g.addColorStop(0, `rgba(${col},${alpha * r()})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      for (const dx of [-c.width, 0, c.width]) for (const dy of [-c.height, 0, c.height]) { ctx.save(); ctx.translate(dx, dy); ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2); ctx.restore(); }
    }
  }

  // ---- walls: brick in running bond, bagged (slurry rubbed over, then painted) or exposed.
  // Brick face 24 × 5.5 cm with ~1 cm joints: a 25 × 6.5 cm module.
  SF.BRICK = { w: 24, h: 5.5, joint: 1 };
  // Bagging: how dark the remaining joints show, and how much of the wall has its joints filled flush (0..1).
  SF.BAG = { joint: 0.05, flush: 0.24, wobble: 0.8 };

  // Tileable value noise (fractal), values about 0..1. Lattice wraps at the texture size.
  function fbm(W, H, cell, octaves, seed) {
    const r = rnd(seed), out = new Float32Array(W * H);
    let amp = 1, total = 0;
    for (let o = 0; o < octaves; o++, cell /= 2, amp *= 0.5) {
      const gx = Math.max(1, Math.round(W / cell)), gy = Math.max(1, Math.round(H / cell));
      const lat = new Float32Array(gx * gy).map(() => r());
      const sm = (t) => t * t * (3 - 2 * t);
      for (let y = 0; y < H; y++) {
        const fy = (y / H) * gy, y0 = Math.floor(fy), ty = sm(fy - y0), ya = y0 % gy, yb = (y0 + 1) % gy;
        for (let x = 0; x < W; x++) {
          const fx = (x / W) * gx, x0 = Math.floor(fx), tx = sm(fx - x0), xa = x0 % gx, xb = (x0 + 1) % gx;
          const v = lat[ya * gx + xa] * (1 - tx) * (1 - ty) + lat[ya * gx + xb] * tx * (1 - ty) + lat[yb * gx + xa] * (1 - tx) * ty + lat[yb * gx + xb] * tx * ty;
          out[y * W + x] += v * amp;
        }
      }
      total += amp;
    }
    for (let k = 0; k < out.length; k++) out[k] /= total;
    return out;
  }
  // Draw an irregular brick: rectangle with wobbly, slightly chipped edges (also wrapped across the tile edges).
  function brickShape(ctx, x, y, w, h, r, wob, W, H) {
    const pts = [];
    const edge = (ax, ay, bx, by, nx, ny) => {
      // points about every 6 wobble widths along the edge (at least every 6 px, so no wobble cannot mean endless points)
      const n = Math.max(2, Math.min(400, Math.round(Math.hypot(bx - ax, by - ay) / Math.max(6, wob * 6))));
      for (let k = 0; k < n; k++) {
        const t = k / n, d = (r() - 0.5) * wob * (r() < 0.12 ? 3 : 1); // occasional chip
        pts.push([ax + (bx - ax) * t + nx * d, ay + (by - ay) * t + ny * d]);
      }
    };
    edge(x, y, x + w, y, 0, 1); edge(x + w, y, x + w, y + h, -1, 0); edge(x + w, y + h, x, y + h, 0, -1); edge(x, y + h, x, y, 1, 0);
    for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) {
      ctx.beginPath();
      pts.forEach(([px, py], k) => (k ? ctx.lineTo(px + dx, py + dy) : ctx.moveTo(px + dx, py + dy)));
      ctx.closePath(); ctx.fill();
    }
  }
  function brickWall(color, bagged, bag) {
    bag = Object.assign({}, SF.BAG, bag || {});
    // stored values may be anything: keep each within its slider's range
    const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : d);
    bag = { joint: clamp(bag.joint, 0, 0.5, SF.BAG.joint), flush: clamp(bag.flush, 0, 0.8, SF.BAG.flush), wobble: clamp(bag.wobble, 0, 1.5, SF.BAG.wobble) };
    const PX = 8, B = SF.BRICK, mw = B.w + B.joint, mh = B.h + B.joint, cols = 6, rows = 14;
    const W = Math.round(mw * cols * PX), H = Math.round(mh * rows * PX);
    const r = rnd(bagged ? 41 : 7), base = rgb(color);
    // 1) Joint mask: white joints, black bricks with irregular outlines.
    const jm = canvas(W, H), j = jm.getContext('2d');
    j.fillStyle = '#fff'; j.fillRect(0, 0, W, H);
    const tones = [];
    let y = 0;
    for (let row = 0; row < rows; row++) {
      const ch = (H - y) / (rows - row) + (row < rows - 1 ? (r() - 0.5) * 0.3 * PX : 0); // courses not perfectly even
      const jt = (B.joint * (0.7 + r() * 0.6)) * PX;
      const off = (row % 2 ? mw / 2 : 0) * PX + (r() - 0.5) * 3 * PX; // head joints not exactly at half-bond
      for (let col = -1; col <= cols; col++) {
        const jh = (B.joint * (0.7 + r() * 0.6)) * PX;
        const x = col * mw * PX + off;
        const tone = bagged ? (r() - 0.5) * 0.05 : (r() - 0.5) * 0.35;
        j.fillStyle = '#000';
        brickShape(j, x + jh / 2, y + jt / 2, mw * PX - jh, ch - jt, r, (bagged ? bag.wobble : 0.2) * PX, W, H);
        tones.push({ x: x + jh / 2, y: y + jt / 2, w: mw * PX - jh, h: ch - jt, tone });
      }
      y += ch;
    }
    // Bagging fills and smears the joints: blur the mask strongly.
    const soft = canvas(W, H), sc = soft.getContext('2d');
    sc.filter = bagged ? 'blur(5px)' : 'blur(1px)';
    sc.drawImage(jm, 0, 0);
    const jd = sc.getImageData(0, 0, W, H).data;
    // Per-brick tone (subtle under bagging) as a canvas too.
    const tc = canvas(W, H), t = tc.getContext('2d');
    t.fillStyle = 'rgb(128,128,128)'; t.fillRect(0, 0, W, H);
    for (const b of tones) {
      const v = Math.round(128 + b.tone * 255);
      t.fillStyle = `rgb(${v},${v},${v})`;
      for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) t.fillRect(b.x + dx, b.y + dy, b.w, b.h);
    }
    if (bagged) { const t2 = canvas(W, H), c2 = t2.getContext('2d'); c2.filter = 'blur(6px)'; c2.drawImage(tc, 0, 0); t.drawImage(t2, 0, 0); }
    const td = t.getImageData(0, 0, W, H).data;
    // 2) Slurry: where the joints were filled flush (mask), blotches, swirls and sand.
    const fill = fbm(W, H, 70 * PX, 4, 91);   // joint visibility, large patches
    const fillMid = fbm(W, H, 14 * PX, 3, 94); // … and along single joints
    const mott = fbm(W, H, 30 * PX, 4, 92);   // tone mottling
    const swirl = fbm(W, H, 6 * PX, 3, 93);   // rubbing marks
    const map = canvas(W, H), bump = canvas(W, H);
    const md = map.getContext('2d').createImageData(W, H), bd = bump.getContext('2d').createImageData(W, H);
    const sand = rnd(5), mortar = bagged ? null : [200, 196, 188];
    for (let k = 0, p = 0; k < W * H; k++, p += 4) {
      const jv = jd[p] / 255;                          // 0 brick … 1 joint
      let vis, v;
      if (bagged) {
        vis = Math.max(0, Math.min(1, (0.65 * fill[k] + 0.35 * fillMid[k] - bag.flush) * 2.5)); // 0: filled flush, 1: still visible
        const jointDark = bag.joint * jv * vis;
        const tone = ((td[p] - 128) / 255) * (0.4 + 0.6 * vis);
        v = 1 - jointDark + tone + (mott[k] - 0.5) * 0.06 + (swirl[k] - 0.5) * 0.04 + (sand() - 0.5) * 0.05;
        for (let c = 0; c < 3; c++) md.data[p + c] = Math.max(0, Math.min(255, base[c] * v));
        const h = 150 - 55 * jv * vis + (swirl[k] - 0.5) * 50 + (sand() - 0.5) * 70;
        bd.data[p] = bd.data[p + 1] = bd.data[p + 2] = Math.max(0, Math.min(255, h));
      } else {
        const tone = (td[p] - 128) / 255;
        const bv = 1 + tone + (mott[k] - 0.5) * 0.12 + (sand() - 0.5) * 0.1;
        for (let c = 0; c < 3; c++) {
          const brick = base[c] * bv, mort = mortar[c] * (0.95 + (sand() - 0.5) * 0.1);
          md.data[p + c] = Math.max(0, Math.min(255, brick * (1 - jv) + mort * jv));
        }
        const h = 200 - 140 * jv + (sand() - 0.5) * 60;
        bd.data[p] = bd.data[p + 1] = bd.data[p + 2] = Math.max(0, Math.min(255, h));
      }
      md.data[p + 3] = bd.data[p + 3] = 255;
    }
    map.getContext('2d').putImageData(md, 0, 0);
    bump.getContext('2d').putImageData(bd, 0, 0);
    return { map, bump, size: [mw * cols, mh * rows], roughness: 0.95, bumpScale: bagged ? 1.0 : 2.5 };
  }
  function paint(color, size = 100) {
    const c = canvas(256, 256), ctx = c.getContext('2d');
    ctx.fillStyle = color; ctx.fillRect(0, 0, 256, 256);
    noise(c, 4, 9);
    const bump = canvas(256, 256); const bc = bump.getContext('2d'); bc.fillStyle = '#808080'; bc.fillRect(0, 0, 256, 256); noise(bump, 30, 4);
    return { map: c, bump, size: [size, size], roughness: 0.9, bumpScale: 0.4 };
  }
  function concrete(color) {
    const c = canvas(512, 512), ctx = c.getContext('2d');
    ctx.fillStyle = color; ctx.fillRect(0, 0, 512, 512);
    blotches(c, 120, 15, 80, 0.12, 21); noise(c, 16, 2);
    const bump = canvas(512, 512); const bc = bump.getContext('2d'); bc.fillStyle = '#808080'; bc.fillRect(0, 0, 512, 512); noise(bump, 60, 8);
    return { map: c, bump, size: [120, 120], roughness: 0.9, bumpScale: 0.8 };
  }

  // ---- floors
  // Office carpet tiles: 50 cm tiles laid with the pile direction turned 90° from tile to tile.
  // Office carpet tiles: 48 cm square, all the same colour; fine fibre texture and slightly darker seams.
  SF.CARPET_TILE = 48;
  function carpetTiles(color) {
    const PX = 8, tile = SF.CARPET_TILE, n = 2, S = tile * n * PX;
    const map = canvas(S, S), bump = canvas(S, S), m = map.getContext('2d'), b = bump.getContext('2d');
    const base = rgb(color), r = rnd(5);
    m.fillStyle = css(base); m.fillRect(0, 0, S, S);
    b.fillStyle = '#808080'; b.fillRect(0, 0, S, S);
    // short fibre flecks, no direction
    for (let k = 0; k < 6000; k++) {
      const x = r() * S, y = r() * S, a = r() * Math.PI, len = 2 + r() * 4;
      m.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
      m.lineWidth = 1; m.beginPath(); m.moveTo(x, y); m.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); m.stroke();
    }
    noise(map, 34, 6); noise(bump, 120, 7);
    // seams
    m.strokeStyle = css(base, 0.72); b.strokeStyle = '#404040'; m.lineWidth = b.lineWidth = 1.5;
    for (let k = 0; k <= n; k++) for (const ctx of [m, b]) { ctx.beginPath(); ctx.moveTo(k * tile * PX, 0); ctx.lineTo(k * tile * PX, S); ctx.moveTo(0, k * tile * PX); ctx.lineTo(S, k * tile * PX); ctx.stroke(); }
    return { map, bump, size: [tile * n, tile * n], roughness: 1, bumpScale: 0.8 };
  }
  function carpet(color) {
    const c = canvas(512, 512), ctx = c.getContext('2d');
    ctx.fillStyle = color; ctx.fillRect(0, 0, 512, 512);
    blotches(c, 40, 20, 60, 0.05, 31); noise(c, 30, 12);
    const bump = canvas(512, 512); const bc = bump.getContext('2d'); bc.fillStyle = '#808080'; bc.fillRect(0, 0, 512, 512); noise(bump, 120, 13);
    return { map: c, bump, size: [60, 60], roughness: 1, bumpScale: 0.8 };
  }
  // Wood grain running along x: fine, nearly straight late-wood lines of varying spacing and strength,
  // a slight drift over the length, broad colour bands and pores. pxPerMm: texture resolution.
  function grain(ctx, x0, y0, w, h, base, r, dark, pxPerMm) {
    const ppm = pxPerMm || 1;
    // 1-D darkness profile across the grain (oversampled ×4).
    const N = h * 4, prof = new Float32Array(N);
    for (let p = 0; p < N;) {
      const width = (0.25 + r() * 0.6) * ppm * 4, strength = 0.25 + r() * 0.75;
      for (let q = -Math.ceil(width * 2); q <= Math.ceil(width * 2); q++) {
        const k = p + q;
        if (k >= 0 && k < N) prof[k] += strength * Math.exp(-(q * q) / (width * width));
      }
      p += Math.round((1.2 + r() * r() * 6) * ppm * 4); // 1.2–7 mm between lines, mostly close
    }
    const bands = [r() * 6.28, r() * 6.28], f1 = (0.4 + r() * 0.5) / (10 * ppm), f2 = (1.5 + r()) / (10 * ppm);
    const drift = (x) => (2.5 * Math.sin(x / (180 * ppm) + bands[0]) + 1.2 * Math.sin(x / (55 * ppm) + bands[1])) * ppm;
    const d = ctx.getImageData(x0, y0, w, h), a = d.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let yy = (y + drift(x)) * 4;
        yy = ((yy % N) + N) % N;
        const g = Math.min(1, prof[yy | 0]);
        const band = 0.05 * Math.sin(y * f1 + bands[0]) + 0.03 * Math.sin(y * f2 + bands[1]);
        const k = 1 - dark * g + band + (r() - 0.5) * 0.035;
        const i = (y * w + x) * 4;
        a[i] = base[0] * k; a[i + 1] = base[1] * k * 0.995; a[i + 2] = base[2] * k * 0.98; a[i + 3] = 255;
      }
    }
    // Pores: short dark dashes along the grain.
    for (let n = 0; n < (w * h) / (60 * ppm); n++) {
      const x = (r() * w) | 0, y = (r() * h) | 0, len = (1 + r() * 4) * ppm;
      for (let t = 0; t < len && x + t < w; t++) { const i = (y * w + x + t) * 4; a[i] *= 0.85; a[i + 1] *= 0.85; a[i + 2] *= 0.85; }
    }
    ctx.putImageData(d, x0, y0);
  }
  function planks(color) {
    const PX = 5, len = 120, wid = 15, S = len * PX;
    const map = canvas(S, S), m = map.getContext('2d'), base = rgb(color), r = rnd(17);
    const rows = Math.round(S / (wid * PX));
    for (let j = 0; j < rows; j++) {
      const off = (j % 3) * (len * PX) / 3;
      for (let k = -1; k < 2; k++) {
        const x = k * len * PX + off, tone = 0.88 + r() * 0.2;
        const cx = Math.max(0, x), cw = Math.min(S, x + len * PX) - cx;
        if (cw > 0) grain(m, cx, j * wid * PX, cw, wid * PX, base.map((v) => v * tone), r, 0.22, PX / 10);
        m.fillStyle = 'rgba(0,0,0,0.35)'; m.fillRect(x, j * wid * PX, 1.5, wid * PX);
      }
      m.fillRect(0, j * wid * PX, S, 1.5);
    }
    const bump = canvas(S, S); const bc = bump.getContext('2d'); bc.drawImage(map, 0, 0);
    return { map, bump, size: [len, len], roughness: 0.55, bumpScale: 0.5 };
  }

  // ---- desk tops (grain along the desk's width)
  function wood(color, dark) {
    const PX = 10, cm = 60, S = cm * PX; // 1 px per mm, 60 cm tile
    const map = canvas(S, S), m = map.getContext('2d'), r = rnd(23);
    grain(m, 0, 0, S, S, rgb(color), r, dark, PX / 10);
    const bump = canvas(S, S); bump.getContext('2d').drawImage(map, 0, 0);
    return { map, bump, size: [cm, cm], roughness: 0.5, bumpScale: 0.15 };
  }
  function laminate(color) { const p = paint(color, 100); p.roughness = 0.45; return p; }

  SF.generate = (kind, s) => {
    const c = s.color;
    switch (s.finish) {
      case 'bagged': return brickWall(c, true, s.bag);
      case 'brick': return brickWall(c, false);
      case 'concrete': return concrete(c);
      case 'carpettiles': return carpetTiles(c);
      case 'carpet': return carpet(c);
      case 'planks': return planks(c);
      case 'oak': return wood(c, 0.22);
      case 'walnut': return wood(c, 0.32);
      case 'laminate': return laminate(c);
      default: return paint(c);
    }
  };
})((window.RA = window.RA || {}));
