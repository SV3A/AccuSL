// Geometric analysis only: first-order specular reflections, listening triangle, positions.
(function (RA) {
  'use strict';
  const G = RA.geom, M = RA.model;
  const A = (RA.analysis = {});
  const C = 34300; // speed of sound, cm/s (used only to express path differences as time)

  const vis = (o) => o.visible !== false;

  A.compute = (P) => {
    const room = P.room;
    const V = room.vertices;
    const ok = V.length >= 3;
    const res = { refl: [], triangle: null, listeners: [], speakers: [], walls: [] };
    if (!ok) return res;
    const N = G.inwardNormals(V);
    const n = V.length;
    for (let i = 0; i < n; i++) res.walls.push({ i, a: V[i], b: V[(i + 1) % n], n: N[i], name: M.wallName(room, i), len: G.dist(V[i], V[(i + 1) % n]) });

    const speakers = P.objects.filter((o) => o.type === 'speaker' && vis(o));
    const listeners = P.objects.filter((o) => o.type === 'listener' && vis(o));
    const absorbers = P.objects
      .filter((o) => o.absorber && vis(o) && M.isSolid(o))
      .map((o) => ({ o, poly: M.footprint(o), z0: o.z, z1: o.z + o.h }));

    // Windows and doors: holes in their walls, with the glass or door leaf set back by the recess depth.
    const openings = P.objects.filter((o) => o.type === 'opening' && vis(o))
      .map((o) => ({ o, inf: M.openingInfo(room, o) })).filter((x) => x.inf);
    const inHole = (j, u, z) => openings.some(({ inf }) => inf.i === j && u >= inf.u0 && u <= inf.u1 && z >= inf.z0 && z <= inf.z1);

    // Does the segment p->q cross a wall other than `skip`? Crossing through an opening is allowed
    // (needs heights on both ends; plan-only points are tested against the wall line alone).
    const blocked = (p, q, skip) => {
      for (let j = 0; j < n; j++) {
        if (j === skip) continue;
        const h = G.segSeg(p, q, V[j], V[(j + 1) % n]);
        if (h && h.t > 1e-6 && h.t < 1 - 1e-6 && h.u >= -1e-9 && h.u <= 1 + 1e-9) {
          if (p.z !== undefined && q.z !== undefined && inHole(j, h.u * G.dist(V[j], V[(j + 1) % n]), p.z + (q.z - p.z) * h.t)) continue;
          return true;
        }
      }
      return false;
    };
    const coveredBy = (S, Pp, L) => {
      for (const ab of absorbers) {
        if (G.segHitsPrism(S, Pp, ab.poly, ab.z0, ab.z1) || G.segHitsPrism(Pp, L, ab.poly, ab.z0, ab.z1)) return ab.o;
      }
      return null;
    };

    speakers.forEach((s, si) => {
      const S = M.source(s);
      const F = G.dir(s.yaw);
      const offAxis = (Pp) => {
        const offH = G.angleBetween(F, G.sub(Pp, S));
        const offV = (Math.atan2(Pp.z - S.z, G.dist(Pp, S)) * 180) / Math.PI;
        return { offH, offV, inCone: offH <= s.hDisp / 2 + 1e-6 && Math.abs(offV) <= s.vDisp / 2 + 1e-6 };
      };
      listeners.forEach((l) => {
        const L = { x: l.x, y: l.y, z: l.z };
        const direct = G.dist3(S, L);
        const push = (r) => {
          r.extra = r.path - direct;
          r.delay = (r.extra / C) * 1000;
          r.level = 20 * Math.log10(direct / r.path);
          r.direct = direct;
          Object.assign(r, offAxis(r.P));
          r.covered = coveredBy(S, r.P, L);
          r.spk = s; r.si = si; r.lis = l; r.S = S; r.L = L;
          r.key = s.id + '|' + l.id + '|' + r.surface + (r.wall >= 0 ? r.wall : '') + (r.opening ? 'o' + r.opening.id : '');
          res.refl.push(r);
        };

        // Walls
        for (let i = 0; i < n; i++) {
          const a = V[i], b = V[(i + 1) % n], nn = N[i];
          if (G.dot(G.sub(S, a), nn) <= 0 || G.dot(G.sub(L, a), nn) <= 0) continue;
          const Si = G.reflect(S, a, b);
          const h = G.segSeg(Si, L, a, b);
          if (!h || h.u < 0 || h.u > 1 || h.t <= 0 || h.t >= 1) continue;
          const z = S.z + (L.z - S.z) * h.t;
          if (z < 0 || z > room.height) continue;
          if (inHole(i, h.u * G.dist(a, b), z)) continue; // lands in a window or door opening: no wall there
          const Pp = { x: h.p.x, y: h.p.y, z };
          if (blocked(S, Pp, i) || blocked(Pp, L, i)) continue;
          const inc = G.angleBetween(
            { x: S.x - Pp.x, y: S.y - Pp.y },
            nn
          );
          // 3D incidence angle relative to the wall normal
          const v = { x: S.x - Pp.x, y: S.y - Pp.y, z: S.z - Pp.z };
          const vl = Math.hypot(v.x, v.y, v.z) || 1;
          const inc3 = (Math.acos(Math.min(1, Math.abs(v.x * nn.x + v.y * nn.y) / vl)) * 180) / Math.PI;
          push({ surface: 'wall', wall: i, wallName: M.wallName(room, i), P: Pp, path: G.dist3({ x: Si.x, y: Si.y, z: S.z }, L), inc: inc3, incPlan: inc });
        }

        // Window glass and closed doors, at the back of their recess
        for (const { o, inf } of openings) {
          if (o.kind === 'door' && o.open) continue; // an open door reflects nothing back
          const a = inf.B0, b = inf.B1, nn = inf.n;
          if (G.dot(G.sub(S, a), nn) <= 0 || G.dot(G.sub(L, a), nn) <= 0) continue;
          const Si = G.reflect(S, a, b);
          const h = G.segSeg(Si, L, a, b);
          if (!h || h.u < 0 || h.u > 1 || h.t <= 0 || h.t >= 1) continue;
          const z = S.z + (L.z - S.z) * h.t;
          if (z < inf.z0 || z > inf.z1) continue;
          const Pp = { x: h.p.x, y: h.p.y, z };
          // Both legs must pass through the opening (the reveals block the rest).
          if (blocked(S, Pp, -1) || blocked(Pp, L, -1)) continue;
          const v = { x: S.x - Pp.x, y: S.y - Pp.y, z: S.z - Pp.z };
          const vl = Math.hypot(v.x, v.y, v.z) || 1;
          const inc3 = (Math.acos(Math.min(1, Math.abs(v.x * nn.x + v.y * nn.y) / vl)) * 180) / Math.PI;
          push({
            surface: 'wall', wall: inf.i, opening: o, line: { a, b },
            wallName: M.wallName(room, inf.i) + ' ' + (o.kind === 'door' ? 'door' : 'window'),
            P: Pp, path: G.dist3({ x: Si.x, y: Si.y, z: S.z }, L), inc: inc3, incPlan: G.angleBetween({ x: v.x, y: v.y }, nn),
          });
        }

        // Ceiling and floor (plan position lies on the S-L line)
        if (!blocked(S, L, -1)) {
          const Hh = room.height;
          const planes = [
            { surface: 'ceiling', z: Hh, a: Hh - S.z, b: Hh - L.z },
            { surface: 'floor', z: 0, a: S.z, b: L.z },
          ];
          for (const pl of planes) {
            if (pl.a <= 0 || pl.b <= 0) continue;
            const t = pl.a / (pl.a + pl.b);
            const Pp = { x: S.x + (L.x - S.x) * t, y: S.y + (L.y - S.y) * t, z: pl.z };
            if (!G.pointInPoly(Pp, V)) continue;
            const hd = G.dist(S, L);
            const path = Math.hypot(hd, pl.a + pl.b);
            const inc = (Math.atan2(hd * t, pl.a) * 180) / Math.PI;
            push({ surface: pl.surface, wall: -1, wallName: pl.surface === 'ceiling' ? 'Ceiling' : 'Floor', P: Pp, path, inc, incPlan: inc });
          }
        }
      });
    });

    res.triangle = A.triangle(P, speakers, listeners);
    res.listeners = listeners.map((l) => A.listenerPos(P, l));
    res.speakers = speakers.map((s) => ({ o: s, walls: A.wallDistances(P, M.source(s), 3) }));
    return res;
  };

  // Perpendicular distances from point p to walls whose span it projects onto.
  A.wallDistances = (P, p, count) => {
    const V = P.room.vertices, n = V.length;
    const N = G.inwardNormals(V);
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = V[i], b = V[(i + 1) % n];
      const pr = G.project(p, a, b);
      if (pr.t < 0 || pr.t > 1) continue;
      const d = G.dot(G.sub(p, a), N[i]);
      if (d < 0) continue;
      out.push({ wall: i, name: M.wallName(P.room, i), d, foot: pr.p });
    }
    out.sort((x, y) => x.d - y.d);
    return out.slice(0, count || out.length);
  };

  A.listenerPos = (P, l) => {
    const V = P.room.vertices;
    const F = G.dir(l.yaw), U = { x: F.y, y: -F.x };
    const ray = (d) => G.rayPoly(l, d, V);
    const front = ray(F), back = ray(G.mul(F, -1)), right = ray(U), left = ray(G.mul(U, -1));
    const r = { o: l, front, back, left, right };
    if (front && back) r.pct = front.dist / (front.dist + back.dist);
    return r;
  };

  A.triangle = (P, speakers, listeners) => {
    const pr = P.settings.pair || {};
    const find = (id, list) => list.find((o) => o.id === id);
    let a = find(pr.a, speakers) || speakers[0];
    let b = find(pr.b, speakers);
    if (!b || b === a) b = speakers.find((o) => o !== a);
    const l = find(pr.l, listeners) || listeners[0];
    if (!a || !b || !l) return null;
    const Lp = { x: l.x, y: l.y, z: l.z };
    // Order so that `a` is on the listener's left.
    const FL = G.dir(l.yaw);
    if (G.cross(FL, G.sub(M.source(a), Lp)) < G.cross(FL, G.sub(M.source(b), Lp))) [a, b] = [b, a];
    const SA = M.source(a), SB = M.source(b);
    const base = G.dist(SA, SB);
    const dA = G.dist(SA, Lp), dB = G.dist(SB, Lp);
    const angle = G.angleBetween(G.sub(SA, Lp), G.sub(SB, Lp));
    const mid = G.mid(SA, SB);
    const t = G.norm(G.sub(SB, SA));
    let nb = G.perp(t);
    if (G.dot(G.sub(Lp, mid), nb) < 0) nb = G.mul(nb, -1);
    const toe = (s, other) => {
      const F = G.dir(s.yaw);
      const mag = G.angleBetween(nb, F);
      const inward = G.dot(F, G.sub(M.source(other), M.source(s))) > 0;
      return inward ? mag : -mag;
    };
    const aim = (s) => {
      const F = G.dir(s.yaw);
      return G.signedAngle(G.sub(Lp, M.source(s)), F);
    };
    // Where the two speaker axes cross, relative to the listener.
    let cross = null;
    const h = G.segSeg(SA, G.add(SA, G.dir(a.yaw)), SB, G.add(SB, G.dir(b.yaw)));
    if (h && h.t > 0 && h.u > 0) {
      const toL = G.norm(G.sub(Lp, mid));
      cross = { p: h.p, behind: G.dot(G.sub(h.p, mid), toL) - G.dist(mid, Lp) };
    }
    return {
      a, b, l, SA, SB, L: Lp, base, dA, dB, angle,
      depth: G.dot(G.sub(Lp, mid), nb),
      offset: G.dot(G.sub(Lp, mid), t),
      toeA: toe(a, b), toeB: toe(b, a), aimA: aim(a), aimB: aim(b),
      cross, earDA: SA.z - Lp.z, earDB: SB.z - Lp.z,
    };
  };
})((window.RA = window.RA || {}));
