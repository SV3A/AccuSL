// Object types, footprints, anchors and the default project.
// Every object carries full 3D data: x, y = plan centre; z = bottom height above floor;
// w = width (across), d = depth (along facing), h = height; yaw = facing direction in degrees
// (0 = +x, counter-clockwise). Listener z is ear height.
(function (RA) {
  'use strict';
  const G = RA.geom;
  const M = (RA.model = {});

  M.TYPES = {
    speaker: { label: 'Speaker', def: { model: 'Neumann KH 120 II', w: 18.2, d: 22.7, h: 28.7, z: 85, yaw: 0, tweeter: 16.6, hDisp: 100, vDisp: 80, aim: false, absorber: false } },
    listener: { label: 'Listener', def: { z: 115, yaw: 0, r: 9, absorber: false } },
    desk: { label: 'Desk', def: { w: 140, d: 70, h: 75, z: 0, yaw: 0, absorber: false } },
    panel: { label: 'Panel', def: { w: 60, d: 10, h: 120, z: 60, yaw: 0, absorber: true } },
    trap: { label: 'Corner trap', def: { w: 30, d: 30, h: 200, z: 0, yaw: 0, shape: 'rect', absorber: true } },
    cloud: { label: 'Cloud', def: { w: 120, d: 120, h: 10, z: 230, yaw: 0, absorber: true } },
    rug: { label: 'Rug', def: { w: 200, d: 140, h: 1, z: 0, yaw: 0, absorber: true } },
    box: { label: 'Box', def: { w: 50, d: 50, h: 50, z: 0, yaw: 0, absorber: false } },
    // A window or door opening in a wall. The object sits in the wall's recess, outside the room:
    // its front (u axis, width w) lies on the wall surface, its back (depth d) is the glass or the door leaf.
    // Doors have no recess; a window's recess is optional (recess: false puts the glass flush with the wall).
    opening: { label: 'Opening', def: { kind: 'window', w: 120, d: 20, h: 130, z: 90, yaw: 0, recess: true, open: false, swing: true, flip: false, absorber: false } },
    shape: { label: 'Shape', def: { w: 60, d: 40, h: 50, z: 0, yaw: 90, shape: 'rect', color: 'gray', flip: false, absorber: false } },
    dim: { label: 'Distance', def: {} },
    angle: { label: 'Angle', def: {} },
  };

  // Property fields shown in the properties panel: [key, label, unit, kind]
  const P = (k, l, u, kind) => ({ k, l, u: u || '', kind: kind || 'num' });
  const pos = [P('x', 'X', 'cm'), P('y', 'Y', 'cm')];
  M.FIELDS = {
    speaker: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Height', 'cm'),
      P('tweeter', 'Acoustic centre above bottom', 'cm'), P('hDisp', 'Horizontal dispersion', '°'), P('vDisp', 'Vertical dispersion', '°'), P('aim', 'Keep aimed at listener', '', 'bool')],
    listener: [...pos, P('z', 'Ear height', 'cm'), P('yaw', 'Facing', '°'), P('r', 'Head radius', 'cm')],
    desk: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Height', 'cm'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    panel: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Length', 'cm'), P('d', 'Thickness', 'cm'), P('h', 'Height', 'cm'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    trap: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Height', 'cm'),
      P('shape', 'Shape', '', 'select:rect,triangle'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    cloud: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Rotation', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Thickness', 'cm'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    rug: [...pos, P('yaw', 'Rotation', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Thickness', 'cm'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²')],
    shape: [P('shape', 'Outline', '', 'select:rect,ellipse,polygon,door'), P('color', 'Colour', '', 'select:gray,dark,wood,blue,green,red,purple,yellow'),
      ...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Height', 'cm'),
      P('flip', 'Hinge on the other side', '', 'bool'), P('absorber', 'Absorbs (counts as treatment)', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    box: [...pos, P('z', 'Bottom height', 'cm'), P('yaw', 'Facing', '°'), P('w', 'Width', 'cm'), P('d', 'Depth', 'cm'), P('h', 'Height', 'cm'), P('absorber', 'Absorbs', '', 'bool'), P('sigma', 'Flow resistivity', 'Pa·s/m²'), P('gap', 'Air gap behind', 'cm')],
    opening: [P('along', 'Position along wall (from its start)', 'cm'), P('w', 'Width', 'cm'), P('h', 'Height', 'cm'),
      P('z', 'Bottom height (sill)', 'cm'), P('recess', 'Recessed (glass set back from the wall surface)', '', 'bool'), P('d', 'Recess depth to the glass', 'cm'),
      P('open', 'Door is open (sound leaves the room)', '', 'bool'), P('swing', 'Draw door swing', '', 'bool'), P('flip', 'Hinge on the other side', '', 'bool')],
    dim: [],
    angle: [],
  };

  M.isSolid = (o) => o.type !== 'dim' && o.type !== 'angle';
  M.hasYaw = (o) => M.isSolid(o) && o.type !== 'opening'; // openings take their wall's direction
  M.OPENING_DEFAULTS = { window: { w: 120, h: 130, z: 90, d: 20, recess: true }, door: { w: 80, h: 200, z: 0, d: 0, recess: false } };
  // Depth of an opening's recess as used everywhere: windows only, and only when recessed.
  M.openingDepth = (o) => (o.kind === 'window' && o.recess !== false ? Math.max(0, o.d || 0) : 0);

  M.frame = (o) => {
    const F = G.dir(o.yaw || 0);
    return { F, U: { x: F.y, y: -F.x } }; // U = F rotated -90° (to the right of facing)
  };
  M.local = (o, u, v) => {
    const { F, U } = M.frame(o);
    return { x: o.x + U.x * u + F.x * v, y: o.y + U.y * u + F.y * v };
  };

  // Fill / stroke pairs for reference shapes.
  M.COLORS = {
    gray: ['#efefef', '#777774'], dark: ['#dcdcdc', '#3a3a3a'], wood: ['#f4eee6', '#8a6d4b'], blue: ['#e7eef8', '#3d6aa3'],
    green: ['#e8f3e3', '#4f7d3a'], red: ['#fbe9e7', '#b3452e'], purple: ['#efeaf7', '#6b52a3'], yellow: ['#fdf6dc', '#a68a1f'],
  };

  // Typical sizes for reference objects: [name, outline, colour, w, d, h, z]
  // Speaker models: cabinet width x depth x height and acoustic centre above the bottom (cm).
  // The acoustic axis is assumed to be centred left-right on the front baffle.
  M.SPEAKERS = [
    // Datasheet: 287 x 182 x 227 mm, acoustic axis 91 mm from the side / 166 mm from the bottom.
    // Dispersion = full -6 dB beamwidth read from Neumann's isobar plots, typical over 2-10 kHz
    // (horizontal about ±50°, narrowing to ±45° at 10 kHz; vertical about ±40°).
    { name: 'Neumann KH 120 II', w: 18.2, d: 22.7, h: 28.7, tweeter: 16.6, hDisp: 100, vDisp: 80,
      // Octave-band directivity for the simulation, read by eye from Neumann's isobar plots:
      // [angle°, dB re on-axis] per band 125 Hz … 8 kHz. Horizontal is symmetric; vertical up/down differ.
      // Behind the speaker (90°…180°) is not in the plots; `rear` is an assumed level at 180°.
      dir: {
        h: [
          [[0, 0], [90, -1]],
          [[0, 0], [80, -3], [90, -3.5]],
          [[0, 0], [67, -3], [90, -5]],
          [[0, 0], [45, -3], [72, -6], [90, -8]],
          [[0, 0], [37, -3], [55, -6], [72, -9], [90, -11.5]],
          [[0, 0], [32, -3], [47, -6], [60, -9], [70, -12], [80, -15], [88, -18], [90, -18.5]],
          [[0, 0], [32, -3], [45, -6], [55, -9], [63, -12], [72, -15], [80, -18], [88, -21], [90, -22]],
        ],
        up: [
          [[0, 0], [90, -2]],
          [[0, 0], [85, -3], [90, -3.5]],
          [[0, 0], [55, -3], [85, -6], [90, -6.5]],
          [[0, 0], [40, -3], [60, -6], [75, -9], [88, -12], [90, -12.5]],
          [[0, 0], [20, -3], [35, -6], [55, -9], [75, -12], [90, -15]],
          [[0, 0], [27, -3], [37, -6], [50, -9], [60, -12], [75, -15], [85, -18], [90, -19]],
          [[0, 0], [28, -3], [35, -6], [45, -9], [55, -12], [65, -15], [80, -18], [90, -20]],
        ],
        down: [
          [[0, 0], [90, -1]],
          [[0, 0], [90, -2.5]],
          [[0, 0], [72, -3], [90, -4.5]],
          [[0, 0], [40, -3], [65, -6], [85, -9], [90, -9.5]],
          [[0, 0], [22, -3], [40, -6], [55, -9], [65, -12], [80, -15], [90, -17]],
          [[0, 0], [30, -3], [40, -6], [50, -9], [58, -12], [63, -15], [75, -18], [90, -21]],
          [[0, 0], [25, -3], [33, -6], [42, -9], [50, -12], [58, -15], [65, -18], [78, -21], [90, -23]],
        ],
        rear: [-3, -6, -10, -15, -20, -22, -25],
      },
      // Front-face layout for the 3D view, measured from a straight-on product photo scaled to the
      // datasheet size. cm; x = right of centre as seen from the front, y = above the bottom.
      // (The tweeter sits above the acoustic axis; Neumann's axis at 16.6 cm lies between the drivers.)
      face: {
        color: '#34373a', corner: 1.0,
        waveguide: { x: 0, y: 22.4, rx: 6.8, ry: 5.5 },
        tweeter: { x: 0, y: 22.8, r: 1.65 },
        woofer: { x: 0, y: 9.3, r: 6.1, ring: 6.8, cone: 3.1 },
        ports: [
          [[-7.41, 5.61], [-6.2, 5.38], [-5.06, 4.25], [-3.73, 3.12], [-2.3, 2.45], [-2.3, 1.64], [-7.11, 1.64], [-7.41, 2.17]],
          [[7.41, 5.61], [7.41, 2.17], [7.11, 1.64], [2.3, 1.64], [2.3, 2.45], [3.73, 3.12], [5.06, 4.25], [6.2, 5.38]],
        ],
        badge: { x: -6.5, y: 16.7, r: 1.2 },
      } },
    { name: 'Generic', w: 20, d: 25, h: 35, tweeter: 25, hDisp: 90, vDisp: 60 },
  ];
  // Switch a speaker to a model, keeping its acoustic centre where it is in 3D.
  M.applySpeakerModel = (o, m) => {
    const src = M.source(o);
    Object.assign(o, { model: m.name, w: m.w, d: m.d, h: m.h, tweeter: m.tweeter, hDisp: m.hDisp, vDisp: m.vDisp });
    const now = M.source(o);
    o.x += src.x - now.x;
    o.y += src.y - now.y;
    o.z = Math.max(0, src.z - o.tweeter);
  };

  M.PRESETS = [
    ['Screen / TV', 'rect', 'dark', 145, 8, 85, 70], ['Monitor', 'rect', 'dark', 60, 20, 40, 75], ['Keyboard', 'rect', 'gray', 45, 15, 3, 75],
    ['Mixing console', 'rect', 'dark', 90, 50, 10, 75], ['Sofa', 'rect', 'blue', 200, 90, 85, 0], ['Armchair', 'rect', 'blue', 85, 85, 85, 0],
    ['Chair', 'ellipse', 'gray', 55, 55, 90, 0], ['Coffee table', 'rect', 'wood', 100, 60, 45, 0], ['Table', 'rect', 'wood', 160, 90, 75, 0],
    ['Bed', 'rect', 'purple', 160, 200, 50, 0], ['Bookshelf', 'rect', 'wood', 80, 30, 200, 0], ['Rack / cabinet', 'rect', 'gray', 60, 45, 60, 0],
    ['Plant', 'ellipse', 'green', 40, 40, 120, 0], ['Lamp', 'ellipse', 'yellow', 30, 30, 160, 0], ['Door', 'door', 'wood', 90, 90, 210, 0],
    ['Window', 'rect', 'blue', 120, 6, 130, 90], ['Radiator', 'rect', 'red', 100, 10, 60, 15],
  ];

  M.footprint = (o) => {
    if (o.type === 'opening') {
      // The recess behind the wall; a flush opening gets a thin band across the wall line so it can be picked.
      const dep = M.openingDepth(o), w = o.w / 2;
      const v0 = dep > 6 ? -dep / 2 : -3, v1 = dep > 6 ? dep / 2 : 3;
      return [M.local(o, -w, v0), M.local(o, w, v0), M.local(o, w, v1), M.local(o, -w, v1)];
    }
    if (o.type === 'shape') {
      const w = o.w / 2, d = o.d / 2;
      if (o.shape === 'ellipse') {
        const out = [];
        for (let i = 0; i < 36; i++) { const a = (i * Math.PI) / 18; out.push(M.local(o, Math.cos(a) * w, Math.sin(a) * d)); }
        return out;
      }
      if (o.shape === 'polygon' && o.pts && o.pts.length >= 3) return o.pts.map((p) => M.local(o, p.u, p.v));
      if (o.shape === 'door') {
        // Hinge on the wall side; the leaf swings open into the room (+v) with radius w.
        const s = o.flip ? -1 : 1;
        const out = [M.local(o, -w * s, -d)];
        for (let i = 0; i <= 12; i++) {
          const a = (i / 12) * (Math.PI / 2);
          out.push(M.local(o, -w * s + s * o.w * Math.cos(a), -d + o.w * Math.sin(a)));
        }
        return out;
      }
    }
    if (o.type === 'listener') {
      const out = [];
      for (let i = 0; i < 20; i++) out.push(G.add(o, G.mul(G.dir(i * 18), o.r)));
      return out;
    }
    const w = o.w / 2, d = o.d / 2;
    if (o.type === 'trap' && o.shape === 'triangle') return [M.local(o, -w, -d), M.local(o, w, -d), M.local(o, -w, d)];
    return [M.local(o, -w, -d), M.local(o, w, -d), M.local(o, w, d), M.local(o, -w, d)];
  };

  // World <-> local (u across, v along facing) for an object's frame.
  M.toLocal = (o, p) => {
    const { F, U } = M.frame(o);
    const d = G.sub(p, o);
    return { u: G.dot(d, U), v: G.dot(d, F) };
  };
  M.isPolyShape = (o) => !!o && o.type === 'shape' && o.shape === 'polygon' && Array.isArray(o.pts) && o.pts.length >= 3;
  // Set a polygon shape's corners from world points; re-centres so x/y stay the bbox centre and w/d the bbox size.
  M.setShapeVertices = (o, world) => {
    const loc = world.map((p) => M.toLocal(o, p));
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const q of loc) { u0 = Math.min(u0, q.u); u1 = Math.max(u1, q.u); v0 = Math.min(v0, q.v); v1 = Math.max(v1, q.v); }
    const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    const c = M.local(o, cu, cv);
    o.x = c.x; o.y = c.y;
    o.pts = loc.map((q) => ({ u: q.u - cu, v: q.v - cv }));
    o.w = Math.max(0.1, u1 - u0);
    o.d = Math.max(0.1, v1 - v0);
  };

  // Acoustic source (speaker) or ear point (listener) in 3D.
  M.source = (o) => {
    if (o.type === 'speaker') {
      const p = M.local(o, 0, o.d / 2);
      return { x: p.x, y: p.y, z: o.z + o.tweeter };
    }
    return { x: o.x, y: o.y, z: o.z };
  };

  // Snap anchors on an object: [{key, p}]
  M.anchors = (o, project) => {
    if (o.type === 'dim' || o.type === 'angle') {
      return ['a', 'b', 'c'].filter((k) => o[k]).map((k) => ({ key: k, p: M.resolvePt(project, o[k]) }));
    }
    const out = [{ key: 'c', p: { x: o.x, y: o.y } }];
    if (o.type === 'speaker') out.push({ key: 's', p: M.source(o) });
    if (o.type !== 'listener') M.footprint(o).forEach((p, i) => out.push({ key: 'v' + i, p }));
    if (M.isSolid(o) && o.type !== 'listener') out.push({ key: 'f', p: M.local(o, 0, o.d / 2) }, { key: 'b', p: M.local(o, 0, -o.d / 2) });
    return out;
  };

  M.anchorPoint = (project, ref) => {
    if (!ref) return null;
    if (ref.id === 'room') {
      const v = project.room.vertices[+ref.key.slice(1)];
      return v ? { x: v.x, y: v.y } : null;
    }
    const o = project.objects.find((x) => x.id === ref.id);
    if (!o) return null;
    const a = M.anchors(o, project).find((x) => x.key === ref.key);
    return a ? { x: a.p.x, y: a.p.y } : null;
  };

  // Points of dims/angles may be attached to an anchor; fall back to stored coords.
  M.resolvePt = (project, pt) => {
    if (pt.ref) {
      const p = M.anchorPoint(project, pt.ref);
      if (p) return p;
    }
    return { x: pt.x, y: pt.y };
  };

  let counter = 1;
  M.newId = () => 'o' + counter++;
  M.syncIds = (project) => {
    for (const o of project.objects) {
      const n = parseInt(String(o.id).slice(1), 10);
      if (n >= counter) counter = n + 1;
    }
  };

  M.uniqueName = (project, base) => {
    const names = new Set(project.objects.map((o) => o.name));
    let i = 1;
    while (names.has(base + ' ' + i)) i++;
    return base + ' ' + i;
  };

  M.create = (project, type, props) => {
    const o = Object.assign({ id: M.newId(), type, name: M.uniqueName(project, M.TYPES[type].label), visible: true }, JSON.parse(JSON.stringify(M.TYPES[type].def)), props || {});
    return o;
  };

  M.wallName = (room, i) => (room.wallNames && room.wallNames[i]) || 'Wall ' + (i + 1);

  M.DEFAULT_SETTINGS = {
    grid: true, axes: true, snapGrid: true, gridStep: 5, snapWalls: true, labels: true,
    wallDims: true, liveDims: true, cones: true, refl: true, reflCeil: true, reflFloor: false,
    reflLabels: true, images: false, hideCovered: false, hideOutside: false, triangle: true, direct: false,
    pair: { a: '', b: '', l: '' },
  };

  M.normalize = (project) => {
    project.version = 1;
    project.units = 'cm';
    project.room = project.room || { vertices: [], height: 250 };
    project.room.height = project.room.height || 250;
    project.room.wallNames = project.room.wallNames || [];
    // Surface materials (keys of RA.absorption.MATERIALS); a wall without one is drywall.
    project.room.wallMats = project.room.wallMats || [];
    project.room.floorMat = project.room.floorMat || 'woodfloor';
    project.room.ceilingMat = project.room.ceilingMat || 'drywall';
    project.objects = project.objects || [];
    project.settings = Object.assign({}, M.DEFAULT_SETTINGS, project.settings || {});
    project.settings.pair = Object.assign({ a: '', b: '', l: '' }, project.settings.pair || {});
    for (const o of project.objects) {
      const t = M.TYPES[o.type];
      if (!t) continue;
      if (o.type === 'speaker' && o.model === undefined && o.w !== undefined) o.model = '';   // saved before models existed
      for (const k in t.def) if (o[k] === undefined) o[k] = t.def[k];
      if (o.visible === undefined) o.visible = true;
      if (!o.id) o.id = M.newId();
      if (!o.name) o.name = M.uniqueName(project, t.label);
    }
    for (const o of project.objects) {
      if (o.type === 'box') { // older projects: Box became the general Shape
        o.type = 'shape';
        for (const k in M.TYPES.shape.def) if (o[k] === undefined) o[k] = M.TYPES.shape.def[k];
        o.shape = 'rect';
      }
    }
    M.syncIds(project);
    return project;
  };

  // Place a rectangular / triangular object into polygon corner i. Returns {x, y, yaw} or null.
  M.cornerPlacement = (room, i, o) => {
    const V = room.vertices, n = V.length;
    const c = V[i];
    const t1 = G.norm(G.sub(V[(i + 1) % n], c));
    const t2 = G.norm(G.sub(V[(i - 1 + n) % n], c));
    let U = t1, F = t2;
    if (G.cross(t1, t2) < 0) { U = t2; F = t1; }
    const centre = G.add(c, G.add(G.mul(U, o.w / 2), G.mul(F, o.d / 2)));
    if (!G.pointInPoly(centre, V)) return null;
    return { x: centre.x, y: centre.y, yaw: G.normDeg(G.angleOf(F)) };
  };

  // Put an object flat against wall i at tangential parameter t (0..1). Returns {x, y, yaw}.
  M.wallPlacement = (room, i, t, o) => {
    const V = room.vertices, n = V.length;
    const a = V[i], b = V[(i + 1) % n];
    const N = G.inwardNormals(V)[i];
    const p = G.add(a, G.mul(G.sub(b, a), t));
    const c = G.add(p, G.mul(N, o.d / 2));
    return { x: c.x, y: c.y, yaw: G.normDeg(G.angleOf(N)) };
  };

  // Put an opening into wall i at parameter t: its front on the wall line, its recess behind the wall.
  M.openingPlacement = (room, i, t, o) => {
    const V = room.vertices, n = V.length;
    const a = V[i], b = V[(i + 1) % n], len = G.dist(a, b);
    const N = G.inwardNormals(V)[i];
    const h = Math.min(0.5, o.w / 2 / Math.max(len, 1e-9));
    const tt = Math.max(h, Math.min(1 - h, t));
    const p = G.add(a, G.mul(G.sub(b, a), tt));
    const c = G.sub(p, G.mul(N, M.openingDepth(o) / 2));
    return { x: c.x, y: c.y, yaw: G.normDeg(G.angleOf(N)) };
  };
  // Where an opening sits: wall index, span along the wall (u0..u1 cm from the wall's start), heights,
  // and the corners of the opening at the wall face (A0, A1) and at the back (B0, B1). Null if not in a wall.
  M.openingInfo = (room, o) => {
    const V = room.vertices, n = V.length;
    if (n < 3 || o.type !== 'opening') return null;
    const N = G.inwardNormals(V), F = G.dir(o.yaw);
    const depth = M.openingDepth(o);
    const C = G.add(o, G.mul(F, depth / 2)); // centre of the opening on the wall face
    for (let i = 0; i < n; i++) {
      const a = V[i], b = V[(i + 1) % n];
      if (G.distSeg(C, a, b) > 0.5 || G.dot(N[i], F) < 0.9998) continue;
      const len = G.dist(a, b), t = G.norm(G.sub(b, a));
      const uc = G.dot(G.sub(C, a), t);
      const u0 = Math.max(0, uc - o.w / 2), u1 = Math.min(len, uc + o.w / 2);
      const A0 = G.add(a, G.mul(t, u0)), A1 = G.add(a, G.mul(t, u1));
      const back = G.mul(N[i], -depth);
      return { i, a, b, len, t, n: N[i], u0, u1, uc, z0: o.z, z1: Math.min(room.height, o.z + o.h), depth, A0, A1, B0: G.add(A0, back), B1: G.add(A1, back) };
    }
    return null;
  };

  M.aimAt = (o, target) => {
    const s = M.source(o);
    o.yaw = G.normDeg(G.angleOf(G.sub(target, s)));
    // Re-centre so the source stays where it was after rotation.
    const F = G.dir(o.yaw);
    o.x = s.x - F.x * (o.d / 2);
    o.y = s.y - F.y * (o.d / 2);
  };

  // Based on the example drawing: 401 x 241 cm with a 72 cm deep niche.
  M.defaultProject = () => {
    const p = M.normalize({
      name: 'Listening room',
      room: {
        height: 250,
        vertices: [{ x: 0, y: 0 }, { x: 170, y: 0 }, { x: 170, y: 72 }, { x: 401, y: 72 }, { x: 401, y: 313 }, { x: 0, y: 313 }],
        wallNames: ['Niche back', 'Niche side', 'Right wall', 'Front wall', 'Left wall', 'Rear wall'],
      },
      objects: [],
    });
    const add = (type, props) => {
      const o = M.create(p, type, props);
      p.objects.push(o);
      return o;
    };
    const lis = add('listener', { name: 'Listener', x: 274.5, y: 192.5, z: 115, yaw: 0 });
    const sl = add('speaker', { name: 'Speaker L', z: 100.4 });   // KH 120 II, acoustic centre at 117 cm
    const sr = add('speaker', { name: 'Speaker R', z: 100.4 });
    // Place sources, then aim at the listener.
    for (const [s, y] of [[sl, 251.5], [sr, 133.5]]) {
      s.yaw = 180;
      s.x = 376.7 + s.d / 2;
      s.y = y;
      M.aimAt(s, lis);
    }
    const panel = (name, wall, t, w) => {
      const o = add('panel', { name, w, d: 10, h: 120, z: 60 });
      Object.assign(o, M.wallPlacement(p.room, wall, t, o));
      return o;
    };
    // Side walls: centre 85 cm from front, i.e. 52..118 cm.
    panel('Side panel L', 4, (401 - 316) / 401, 66);
    panel('Side panel R', 2, (316 - 170) / 231, 66);
    panel('Front panel', 3, 0.5, 66);
    panel('Rear panel', 5, 1 - (192.5 / 313), 120);
    for (const [name, i] of [['Trap front L', 4], ['Trap front R', 3], ['Trap rear L', 5], ['Trap niche', 0]]) {
      const o = add('trap', { name, w: 30, d: 30, h: 200, z: 0 });
      Object.assign(o, M.cornerPlacement(p.room, i, o));
    }
    add('cloud', { name: 'Cloud', x: 311, y: 192.5, w: 120, d: 120, h: 8, z: 232 });
    p.settings.pair = { a: sl.id, b: sr.id, l: lis.id };
    return p;
  };
})((window.RA = window.RA || {}));
