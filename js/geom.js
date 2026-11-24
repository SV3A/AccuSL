// 2D/3D geometry helpers. World units are centimetres, x to the right, y up.
(function (RA) {
  'use strict';
  const G = (RA.geom = {});
  const D2R = Math.PI / 180;

  G.add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  G.sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  G.mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  G.dot = (a, b) => a.x * b.x + a.y * b.y;
  G.cross = (a, b) => a.x * b.y - a.y * b.x;
  G.len = (a) => Math.hypot(a.x, a.y);
  G.dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  G.mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  G.norm = (a) => {
    const l = Math.hypot(a.x, a.y) || 1;
    return { x: a.x / l, y: a.y / l };
  };
  G.rot = (a, deg) => {
    const r = deg * D2R, c = Math.cos(r), s = Math.sin(r);
    return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
  };
  G.perp = (a) => ({ x: -a.y, y: a.x }); // +90°
  G.dir = (deg) => ({ x: Math.cos(deg * D2R), y: Math.sin(deg * D2R) });
  G.angleOf = (v) => Math.atan2(v.y, v.x) / D2R;
  G.normDeg = (d) => ((d % 360) + 360) % 360;
  G.angleBetween = (a, b) => {
    const l = G.len(a) * G.len(b);
    if (!l) return 0;
    return Math.acos(Math.max(-1, Math.min(1, G.dot(a, b) / l))) / D2R;
  };
  // Signed angle from a to b, counter-clockwise positive, in (-180, 180].
  G.signedAngle = (a, b) => Math.atan2(G.cross(a, b), G.dot(a, b)) / D2R;

  // 3D
  G.dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

  G.area = (pts) => {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a.x * b.y - b.x * a.y;
    }
    return s / 2;
  };

  G.bbox = (pts) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x > x1) x1 = p.x;
      if (p.y > y1) y1 = p.y;
    }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  };

  G.pointInPoly = (p, pts) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };

  // Line-line intersection of p->p2 and q->q2. t along p, u along q (0..1 = on segment).
  G.segSeg = (p, p2, q, q2) => {
    const r = G.sub(p2, p), s = G.sub(q2, q);
    const d = G.cross(r, s);
    if (Math.abs(d) < 1e-12) return null;
    const qp = G.sub(q, p);
    const t = G.cross(qp, s) / d, u = G.cross(qp, r) / d;
    return { t, u, p: G.add(p, G.mul(r, t)) };
  };

  G.project = (p, a, b) => {
    const ab = G.sub(b, a);
    const L2 = G.dot(ab, ab) || 1;
    const t = G.dot(G.sub(p, a), ab) / L2;
    return { t, p: G.add(a, G.mul(ab, t)) };
  };

  G.distSeg = (p, a, b) => {
    const t = Math.max(0, Math.min(1, G.project(p, a, b).t));
    return G.dist(p, G.add(a, G.mul(G.sub(b, a), t)));
  };

  G.distPolyEdge = (p, poly) => {
    let d = Infinity;
    for (let i = 0; i < poly.length; i++) d = Math.min(d, G.distSeg(p, poly[i], poly[(i + 1) % poly.length]));
    return d;
  };

  // Mirror point p across the infinite line through a and b.
  G.reflect = (p, a, b) => {
    const pr = G.project(p, a, b).p;
    return { x: 2 * pr.x - p.x, y: 2 * pr.y - p.y };
  };

  G.segHitsPoly = (a, b, poly) => {
    if (G.pointInPoly(a, poly) || G.pointInPoly(b, poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      const h = G.segSeg(a, b, poly[i], poly[(i + 1) % poly.length]);
      if (h && h.t >= -1e-9 && h.t <= 1 + 1e-9 && h.u >= -1e-9 && h.u <= 1 + 1e-9) return true;
    }
    return false;
  };

  // Does the 3D segment A->B pass through the vertical prism (poly in plan, z0..z1)?
  G.segHitsPrism = (A, B, poly, z0, z1) => {
    let t0 = 0, t1 = 1;
    const dz = B.z - A.z;
    if (Math.abs(dz) < 1e-9) {
      if (A.z < z0 || A.z > z1) return false;
    } else {
      let ta = (z0 - A.z) / dz, tb = (z1 - A.z) / dz;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(0, ta);
      t1 = Math.min(1, tb);
      if (t0 > t1) return false;
    }
    const at = (t) => ({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t });
    return G.segHitsPoly(at(t0), at(t1), poly);
  };

  // Inward unit normals for each polygon edge i -> i+1.
  G.inwardNormals = (pts) => {
    const ccw = G.area(pts) > 0;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const t = G.norm(G.sub(pts[(i + 1) % pts.length], pts[i]));
      out.push(ccw ? { x: -t.y, y: t.x } : { x: t.y, y: -t.x });
    }
    return out;
  };

  // Nearest wall hit by a ray from p in direction d. Returns {dist, point, wall} or null.
  G.rayPoly = (p, d, pts) => {
    let best = null;
    const far = G.add(p, G.mul(d, 1e6));
    for (let i = 0; i < pts.length; i++) {
      const h = G.segSeg(p, far, pts[i], pts[(i + 1) % pts.length]);
      if (h && h.t > 1e-9 && h.u >= 0 && h.u <= 1) {
        const dist = h.t * 1e6;
        if (!best || dist < best.dist) best = { dist, point: h.p, wall: i };
      }
    }
    return best;
  };

  // "Nice" step (1, 2, 5 x 10^n) at least x.
  G.nice = (x) => {
    const e = Math.pow(10, Math.floor(Math.log10(x)));
    const m = x / e;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
  };
})((window.RA = window.RA || {}));
