// Forest-floor piece prototypes (t67). Each is built once at the origin on a
// flat floor (y = 0 is the ground plane, +y up) and drawn as instances that
// the layer seats on the finished terrain. The generators reuse the litter
// builders of the hero floor (groundDebris, groundCones, fallenWood) so the
// instanced pieces carry the same materials as the curated ones.
import {DetailMesh, addTwig, addTwigSegment, addRetainedNeedles, addNeedle, addFragment, addMoss, addGrass} from '../groundDebris.js';
import {addCone, addDistantCone} from '../groundCones.js';
import {addScannedWindfall} from '../fallenWood.js';
import {TAU, clamp, cross, sub, norm as unit, rng as randomSequence} from '../treeMath.js';

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const flat = () => 0;

function hash2(i, j, seed) {
  let k = Math.imul(i, 0x632be5ab) ^ Math.imul(j, 0x85157af5) ^ seed;
  k = Math.imul(k ^ (k >>> 16), 0x21f0aaad);
  k = Math.imul(k ^ (k >>> 15), 0x735a2d97);
  return ((k ^ (k >>> 15)) >>> 0) / 4294967296;
}
export function valueNoise(x, z, seed) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const a = fx * fx * (3 - 2 * fx), b = fz * fz * (3 - 2 * fz);
  const lo = (1 - a) * hash2(i, j, seed) + a * hash2(i + 1, j, seed);
  const hi = (1 - a) * hash2(i, j + 1, seed) + a * hash2(i + 1, j + 1, seed);
  return lo * (1 - b) + hi * b;
}

// Smooth per-vertex normals from the faces of a range of a DetailMesh.
function faceNormals(mesh, first, faces) {
  const v = mesh.vertices, count = v.length / 12 - first, acc = new Float32Array(count * 3);
  for (let i = 0; i < faces.length; i += 3) {
    const ids = [faces[i], faces[i + 1], faces[i + 2]], p = ids.map((k) => [v[12 * k], v[12 * k + 1], v[12 * k + 2]]);
    let n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    if (n[1] < 0) n = n.map((x) => -x);
    for (const id of ids) for (let d = 0; d < 3; d++) acc[(id - first) * 3 + d] += n[d];
  }
  for (let k = 0; k < count; k++) {
    const n = unit([acc[3 * k], acc[3 * k + 1], acc[3 * k + 2]]);
    for (let d = 0; d < 3; d++) v[(first + k) * 12 + 3 + d] = n[d];
  }
  for (let i = 0; i < faces.length; i += 3) mesh.triangle(faces[i], faces[i + 1], faces[i + 2]);
}

// A raised cushion in the terrain's own scanned material (mat 3): the top
// carries the moss/sod scan (cover 0) or the needle-duff scan (cover 1). The
// edge feathers into the floor over the outer `feather` share of the radius
// (a cosine shoulder, no wall) and its last ring sits 6 mm under the ground,
// so the seam is an irregular intersection on a low slope rather than a cut
// sod edge. Returns the surface height function of the top for the shoots
// and needles that sit on it.
const RINGS = {fine: [0, .15, .3, .42, .52, .61, .69, .76, .82, .87, .91, .945, .975, 1], coarse: [0, .3, .52, .69, .82, .91, .975, 1], small: [0, .35, .6, .8, .93, 1]};
function cushion(mesh, rng, {radius, height, cover, lobes, lumps, rimDuff, tone, chart, feather = .45, segs = 30, rings = RINGS.fine}) {
  const first = mesh.vertices.length / 12;
  const ph = [TAU * rng(), TAU * rng(), TAU * rng(), TAU * rng()];
  const stretch = .72 + .5 * rng();
  const boundary = (a) => 1 + lobes * (.55 * Math.sin(3 * a + ph[0]) + .35 * Math.sin(5 * a + ph[1]) + .22 * Math.sin(8 * a + ph[2]) + .12 * Math.sin(13 * a + ph[3]));
  const seed = Math.floor(rng() * 1e9), f0 = 1 - feather;
  const shoulder = (rho) => rho <= f0 ? 1 : .5 + .5 * Math.cos(Math.PI * (rho - f0) / feather);
  const profile = (rho) => (1 - .18 * rho * rho) * shoulder(rho);
  const grid = [], heights = [];
  const centre = mesh.vertex([0, height, 0], [0, 1, 0], [chart[0], chart[1]], [cover, tone, 1], 3);
  for (let r = 1; r < rings.length; r++) {
    const rho = rings[r], row = [];
    for (let s = 0; s < segs; s++) {
      const a = (s + .23 * Math.sin(r * 1.7 + s)) * TAU / segs, b = boundary(a);
      const x = Math.cos(a) * radius * rho * b, z = Math.sin(a) * radius * rho * b * stretch;
      const sh = shoulder(rho);
      const lump = lumps * (valueNoise(x * 11 + 3, z * 11, seed) - .5 + .6 * (valueNoise(x * 27, z * 27 + 5, seed + 7) - .5));
      const y = rho === 1 ? -.006 : height * profile(rho) * (1 + lump * sh) - .006 * (1 - sh);
      const duff = rimDuff * smooth(.75, 1, rho);
      const occl = 1 - .28 * smooth(.85, 1, rho);
      // The wall's texture is unrolled outward by the drop below the crest,
      // so a steep side keeps the scan's scale instead of a vertical smear.
      const drop = Math.max(0, height - y) * (1 - sh * sh), ux = x + Math.cos(a) * drop, uz = z + Math.sin(a) * drop;
      row.push(mesh.vertex([x, y, z], [0, 1, 0], [chart[0] + .5 * ux, chart[1] + .5 * uz], [clamp(cover + duff, 0, 1), tone * (1 - .06 * smooth(.85, 1, rho)), occl], 3));
      heights.push([x, y, z]);
    }
    grid.push(row);
  }
  const faces = [];
  for (let s = 0; s < segs; s++) faces.push(centre, grid[0][s], grid[0][(s + 1) % segs]);
  for (let r = 1; r < grid.length; r++) for (let s = 0; s < segs; s++) {
    const o = (s + 1) % segs;
    faces.push(grid[r - 1][s], grid[r][s], grid[r - 1][o], grid[r - 1][o], grid[r][s], grid[r][o]);
  }
  faceNormals(mesh, first, faces);
  const v = mesh.vertices;
  // Upper envelope of the top faces (for seating shoots/needles on it).
  const top = (px, pz) => {
    let best = -Infinity;
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i] * 12, b = faces[i + 1] * 12, d = faces[i + 2] * 12;
      const ex = v[b] - v[a], ez = v[b + 2] - v[a + 2], fx = v[d] - v[a], fz = v[d + 2] - v[a + 2];
      const den = ex * fz - ez * fx; if (Math.abs(den) < 1e-12) continue;
      const xx = px - v[a], zz = pz - v[a + 2], u = (xx * fz - zz * fx) / den, w = (ex * zz - ez * xx) / den;
      if (u >= -1e-6 && w >= -1e-6 && u + w <= 1 + 1e-6) best = Math.max(best, v[a + 1] + u * (v[b + 1] - v[a + 1]) + w * (v[d + 1] - v[a + 1]));
    }
    return Number.isFinite(best) ? best : 0;
  };
  const rim = grid.at(-1).map((id) => [v[12 * id], v[12 * id + 2]]);
  return {top, boundary, stretch, rim};
}

// Duff banked against a resting piece: a low ridge of needle duff in the
// terrain's own material (mat 3, cover 1, graded by the floor mosaic at its
// world position like the ground around it) that hugs the piece's contact
// footprint, rises `hb` against it and feathers out over `halfW`, with
// contact darkening where it meets the piece. The piece sinks into it, so
// cones, sticks and branches read as lying in the litter, not on a sheet.
function duffBank(mesh, rng, {hb, halfW, band = .012, cover = 1}) {
  const v = mesh.vertices, n = v.length / 12;
  let low = Infinity; for (let i = 0; i < n; i++) low = Math.min(low, v[12 * i + 1]);
  const bins = new Map();
  for (let i = 0; i < n; i++) {
    if (v[12 * i + 1] > low + band) continue;
    const x = v[12 * i], z = v[12 * i + 2], k = Math.round(x / .006) + ',' + Math.round(z / .006);
    if (!bins.has(k)) bins.set(k, [x, z]);
  }
  const C = [...bins.values()];
  if (!C.length) return;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of C) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  x0 -= halfW; x1 += halfW; z0 -= halfW; z1 += halfW;
  const step = clamp(halfW / 2.5, .008, .02), nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
  const seed = Math.floor(rng() * 1e9), chart = [37 * rng(), 41 * rng()], first = n;
  const ids = new Int32Array((nx + 1) * (nz + 1)).fill(-1), dist = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + i * step, z = z0 + j * step;
    let d = Infinity; for (const c of C) { const e = (x - c[0]) ** 2 + (z - c[1]) ** 2; if (e < d) d = e; }
    dist[j * (nx + 1) + i] = Math.sqrt(d) / halfW;
  }
  const faces = [];
  const vid = (i, j) => {
    const k = j * (nx + 1) + i; if (ids[k] >= 0) return ids[k];
    const x = x0 + i * step, z = z0 + j * step, t = Math.min(1, dist[k]);
    const wobble = .75 + .5 * valueNoise(x * 23 + 1, z * 23, seed);
    const y = low + hb * wobble * (.5 + .5 * Math.cos(Math.PI * t)) - .004 * smooth(.7, 1, t);
    const occl = .48 + .52 * smooth(.04, .6, t);
    return ids[k] = mesh.vertex([x, y, z], [0, 1, 0], [chart[0] + .5 * x, chart[1] + .5 * z], [cover, .92 + .1 * wobble, occl], 3);
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const d = [dist[j * (nx + 1) + i], dist[j * (nx + 1) + i + 1], dist[(j + 1) * (nx + 1) + i], dist[(j + 1) * (nx + 1) + i + 1]];
    if (Math.max(...d) > 1.05) continue;
    const a = vid(i, j), b = vid(i + 1, j), c = vid(i, j + 1), e = vid(i + 1, j + 1);
    faces.push(a, c, b, b, c, e);
  }
  if (faces.length) faceNormals(mesh, first, faces);
}

// Feather-moss mat (Hylocomium/Pleurozium): a lobed carpet 3-7 cm thick
// with a short rounded side (unrolled texture) and a fringe of fronds
// overhanging it.
export function mossMat(seed, near) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const radius = .24 + .5 * rng() ** 1.3, height = .026 + .04 * rng() * (.6 + .6 * radius);
  const c = cushion(mesh, rng, {radius, height, cover: .03 + .08 * rng(), lobes: .16 + .1 * rng(), lumps: .55, rimDuff: .45,
    tone: .9 + .16 * rng(), chart: [37 * rng(), 41 * rng()], feather: .24, ...(near ? {} : {segs: 16, rings: RINGS.coarse})});
  if (near) {
    // Frond tufts on the crest and a fringe of fronds overhanging the rim.
    const tufts = Math.round(8 + 30 * radius);
    for (let k = 0; k < tufts; k++) {
      const a = TAU * rng(), rho = k < tufts * .6 ? .86 + .12 * rng() : .7 * Math.sqrt(rng());
      const x = Math.cos(a) * radius * rho * c.boundary(a), z = Math.sin(a) * radius * rho * c.boundary(a) * c.stretch;
      addMoss(mesh, x, z, c.top, rng, .012 + .02 * rng(), k % 3 !== 0);
    }
    const loose = 3 + Math.floor(8 * rng());
    for (let k = 0; k < loose; k++) {
      const a = TAU * rng(), rho = .8 * Math.sqrt(rng());
      addNeedle(mesh, Math.cos(a) * radius * rho, Math.sin(a) * radius * rho * c.stretch, c.top, rng, TAU * rng(), .6 + .4 * rng());
    }
  }
  return finish(mesh, {kind: 'mat', radius: radius * 1.35, height, rim: c.rim});
}

// Needle-duff mound: litter drifted into a low heap against a root, in a
// hollow or at a stem base; the near tier adds loose needles and scales.
export function duffMound(seed, near) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const radius = .22 + .5 * rng(), height = .014 + .03 * rng() * (.5 + radius);
  const c = cushion(mesh, rng, {radius, height, cover: 1, lobes: .1 + .08 * rng(), lumps: .32, rimDuff: 0,
    tone: .88 + .18 * rng(), chart: [37 * rng(), 41 * rng()], feather: .6, ...(near ? {segs: 20, rings: RINGS.coarse} : {segs: 12, rings: RINGS.small})});
  if (near) {
    const n = Math.round(30 + 90 * radius), drift = TAU * rng(), age = rng();
    for (let k = 0; k < n; k++) {
      const a = TAU * rng(), rho = .95 * Math.sqrt(rng());
      addNeedle(mesh, Math.cos(a) * radius * rho * c.boundary(a), Math.sin(a) * radius * rho * c.stretch, c.top, rng, drift, Math.min(1, age + .4 * rng()));
    }
    const f = 2 + Math.floor(5 * rng());
    for (let k = 0; k < f; k++) {
      const a = TAU * rng(), rho = .8 * Math.sqrt(rng());
      addFragment(mesh, Math.cos(a) * radius * rho, Math.sin(a) * radius * rho * c.stretch, (x, z) => c.top(x, z) + .0012, rng, rng() < .35, TAU * rng());
    }
  }
  return finish(mesh, {kind: 'mound', radius: radius * 1.3, height, rim: c.rim});
}

// Clod / root bump: a small lump of duff (variants 0-3) or sod (4-7),
// 12-32 cm across and 1-3 cm high, the 1-30 cm relief between the cushions.
export function clod(seed, near, duff) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const radius = .06 + .1 * rng(), height = .01 + .022 * rng();
  const c = cushion(mesh, rng, {radius, height, cover: duff ? 1 : .15 + .25 * rng(), lobes: .2 + .1 * rng(), lumps: .9, rimDuff: duff ? 0 : .3,
    tone: .84 + .2 * rng(), chart: [37 * rng(), 41 * rng()], feather: .4, segs: near ? 14 : 9, rings: RINGS.small});
  if (near) {
    const n = Math.round(6 + 30 * radius), drift = TAU * rng();
    for (let k = 0; k < n; k++) {
      const a = TAU * rng(), rho = .9 * Math.sqrt(rng());
      addNeedle(mesh, Math.cos(a) * radius * rho, Math.sin(a) * radius * rho * c.stretch, c.top, rng, drift, rng());
    }
  }
  return finish(mesh, {kind: 'clod', radius: radius * 1.3, height, rim: c.rim});
}

// Sod hummock of the open ground: a lumpy tussock base in the sod/moss scan
// (4-9 cm) with a few grass tufts and moss fronds on its crown.
export function sodHummock(seed, near) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const radius = .18 + .36 * rng(), height = .035 + .05 * rng() * (.6 + radius);
  const c = cushion(mesh, rng, {radius, height, cover: .12 + .2 * rng(), lobes: .14 + .1 * rng(), lumps: .8, rimDuff: .35,
    tone: .86 + .16 * rng(), chart: [37 * rng(), 41 * rng()], feather: .22, ...(near ? {} : {segs: 16, rings: RINGS.coarse})});
  if (near) {
    const tufts = 2 + Math.floor(4 * rng());
    for (let k = 0; k < tufts; k++) {
      const a = TAU * rng(), rho = .7 * Math.sqrt(rng());
      addGrass(mesh, Math.cos(a) * radius * rho, Math.sin(a) * radius * rho * c.stretch, c.top, rng);
    }
    const fronds = 3 + Math.floor(5 * rng());
    for (let k = 0; k < fronds; k++) {
      const a = TAU * rng(), rho = .5 + .4 * rng();
      addMoss(mesh, Math.cos(a) * radius * rho * c.boundary(a), Math.sin(a) * radius * rho * c.boundary(a) * c.stretch, c.top, rng, .01 + .015 * rng(), true);
    }
  }
  return finish(mesh, {kind: 'hummock', radius: radius * 1.35, height, rim: c.rim});
}

export function fallenCone(seed, near) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const length = .10 + .06 * rng(), radius = near ? length * (.11 + .027 * rng()) : .016 + .008 * rng();
  if (near) addCone(mesh, 0, 0, flat, rng, 0, length, radius, .3 + .6 * rng());
  // Fallen in the stand's damp duff: a darker, browner specimen than the
  // sunlit drip-line cones of the hero floor.
  if (near) for (let i = 0; i < mesh.vertices.length; i += 12) { mesh.vertices[i + 6 + 2] *= .7; mesh.vertices[i + 6 + 3] *= .66; mesh.vertices[i + 6 + 4] *= .66; }
  else addDistantCone(mesh, 0, 0, flat, rng, 0, length, radius * 1.3);
  duffBank(mesh, randomSequence(seed + 77), {hb: radius * (.35 + .4 * rng()), halfW: .022 + .02 * rng(), band: radius * .5});
  centreXZ(mesh);
  return finish(mesh, {kind: 'cone', radius: length * .6 + .04, height: radius * 2.6});
}

// Squirrel-stripped core: the spindle with ragged scale bases and the
// uneaten apex tuft.
export function strippedCore(seed) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const length = .065 + .045 * rng(), core = .0042 + .0018 * rng(), segs = 8, rows = 22;
  const fresh = rng(), color = [.30 + .12 * fresh, .15 + .06 * fresh, .075 + .03 * fresh];
  const bend = (rng() - .5) * .012, rings = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows, x = (t - .5) * length, apex = smooth(.8, .9, t) * (1 - smooth(.97, 1, t));
    const base = smooth(0, .06, t);
    const ring = [];
    for (let k = 0; k < segs; k++) {
      const a = k * TAU / segs + j * 1.3;
      const stub = ((k + j) % 2 === 0 ? 1 : .55) * (.0026 + .0016 * rng());
      const r = (core + stub * (1 - apex) + apex * (.009 + .004 * rng())) * base + .0012;
      const n = [0, Math.cos(a), Math.sin(a)];
      ring.push(mesh.vertex([x, core + .009 + r * n[1] + bend * Math.sin(Math.PI * t), r * n[2]], unit([.0, n[1], n[2]]), [k / segs, t * 3],
        color.map((c) => c * (apex > .3 ? .62 + .3 * rng() : .8 + .35 * rng())), 11));
    }
    rings.push(ring);
  }
  for (let j = 1; j < rings.length; j++) for (let k = 0; k < segs; k++) {
    const o = (k + 1) % segs;
    mesh.triangle(rings[j - 1][k], rings[j][k], rings[j - 1][o]); mesh.triangle(rings[j - 1][o], rings[j][k], rings[j][o]);
  }
  for (const [ring, dir] of [[rings[0], -1], [rings.at(-1), 1]]) {
    const p = mesh.vertices.slice(ring[0] * 12, ring[0] * 12 + 3);
    const c = mesh.vertex([p[0] + dir * .002, core + .009, 0], [dir, 0, 0], [0, 0], color, 11);
    for (let k = 0; k < segs; k++) mesh.triangle(c, ring[k], ring[(k + 1) % segs]);
  }
  return finish(mesh, {kind: 'core', radius: length * .6, height: .03});
}

// Small fallen twigs (the hero floor's own generator, flat floor).
export function twig(seed, detailed) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  addTwig(mesh, 0, 0, flat, rng, detailed);
  if (detailed) duffBank(mesh, randomSequence(seed + 77), {hb: .0025 + .003 * rng(), halfW: .014 + .01 * rng(), band: .004});
  centreXZ(mesh);
  return finish(mesh, {kind: 'twig', radius: .4, height: .03});
}

// A fallen dead spruce branch: a tapering limb with alternate dead laterals
// (a "fishbone"), some carrying sub-laterals and a few brown needle tufts.
export function deadBranch(seed) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const L = .55 + .9 * rng(), r0 = .006 + .012 * rng() * (.5 + L), weather = rng();
  const bark = [.075 + .08 * weather, .052 + .07 * weather, .036 + .06 * weather];
  const lichen = rng() < .45;
  const pts = [], n = 7, yaw = 0, bow = (rng() - .5) * .22;
  for (let j = 0; j < n; j++) {
    const t = j / (n - 1), x = (t - .5) * L, z = bow * L * Math.sin(Math.PI * t) * .3;
    pts.push([x, r0 * (1 - .6 * t) * .7 + .006 * Math.sin(Math.PI * t), z]);
  }
  addTwigSegment(mesh, pts, r0, bark, flat, .72);
  const laterals = Math.round(L / (.07 + .04 * rng()));
  for (let i = 1; i < laterals; i++) {
    const t = i / laterals; if (t > .94) break;
    const along = (t - .5) * L, side = i % 2 ? 1 : -1, len = L * (.14 + .2 * rng()) * (1.05 - .55 * t);
    if (rng() < .18) continue;
    const a = side * (.55 + .5 * rng()), lift = rng() < .35 ? .03 + .08 * rng() : .004;
    const p0 = [along, r0 * (1 - .6 * t) * .9, bow * L * Math.sin(Math.PI * t) * .3];
    const dx = Math.cos(a) * .85 + .15, dz = Math.sin(a);
    const p2 = [p0[0] + dx * len, Math.max(.0025, lift * (.5 + rng()) * len / .2), p0[2] + dz * len];
    const p1 = [(p0[0] + p2[0]) / 2, Math.max(p0[1], p2[1]) * .9 + .004, (p0[2] + p2[2]) / 2];
    const rr = Math.max(.0016, r0 * (.32 - .18 * t));
    const shade = lichen && rng() < .5 ? [.11, .115, .085] : bark;
    addTwigSegment(mesh, [p0, p1, p2], rr, shade, flat, .8);
    if (len > .12 && rng() < .7) {
      for (let s = 0; s < 2; s++) {
        const q = s ? p1 : [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
        const b = Math.atan2(dz, dx) + (s ? 1 : -1) * (.6 + .4 * rng()), l2 = len * (.25 + .2 * rng());
        const e = [q[0] + Math.cos(b) * l2, Math.max(.0016, q[1] * .4), q[2] + Math.sin(b) * l2];
        addTwigSegment(mesh, [q, [(q[0] + e[0]) / 2, (q[1] + e[1]) / 2 + .002, (q[2] + e[2]) / 2], e], rr * .55, bark, flat, .8);
      }
    }
    if (rng() < .22) addRetainedNeedles(mesh, [p1, p2], flat, rng, .8 + .2 * rng());
  }
  duffBank(mesh, rng, {hb: .005 + .6 * r0 * rng(), halfW: .03 + .025 * rng(), band: .006});
  return finish(mesh, {kind: 'branch', radius: L * .62 + .05, height: .06});
}

// A fallen sprig with retained brown needles plus loose needles around it.
export function needleClump(seed) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const L = .06 + .1 * rng(), age = .55 + .45 * rng();
  const bark = [.13, .075, .04].map((c) => c * (.8 + .4 * rng()));
  const pts = [[-L / 2, .0022, 0], [0, .0035, (rng() - .5) * .02], [L / 2, .0022, (rng() - .5) * .03]];
  addTwigSegment(mesh, pts, .0018, bark, flat, .5);
  addRetainedNeedles(mesh, pts, flat, rng, age);
  addRetainedNeedles(mesh, pts.slice(0, 2), flat, rng, age);
  const loose = 14 + Math.floor(26 * rng()), drift = TAU * rng();
  for (let k = 0; k < loose; k++) {
    const a = TAU * rng(), r = .11 * Math.sqrt(rng());
    addNeedle(mesh, Math.cos(a) * r, Math.sin(a) * r * .7, flat, rng, drift, Math.min(1, age + .3 * (rng() - .5)));
  }
  return finish(mesh, {kind: 'needles', radius: .14, height: .01});
}

// Needle carpet: a 0.5-0.9 m patch of the loose litter layer itself.
// Needles are dropped one by one onto a stacking height grid, so later ones
// rest across earlier ones and some tips rise (the layer has depth and
// gaps, not a painted sheet); shed cone scales, bark chips and a few short
// twig pieces lie in and on it. The patch is 2-8 mm deep in the middle and
// thins to nothing at its lobed edge.
export function litterCarpet(seed, sparse) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const radius = .26 + .2 * rng(), stretch = .7 + .45 * rng(), age = rng(), drift = TAU * rng();
  const ph = [TAU * rng(), TAU * rng(), TAU * rng()], s0 = Math.floor(rng() * 1e9);
  const edge = (x, z) => {
    const a = Math.atan2(z / stretch, x), b = 1 + .18 * Math.sin(3 * a + ph[0]) + .1 * Math.sin(5 * a + ph[1]) + .06 * Math.sin(9 * a + ph[2]);
    return Math.hypot(x, z / stretch) / (radius * b);
  };
  const cell = .008, stack = new Map(), key = (x, z) => Math.floor(x / cell) + ',' + Math.floor(z / cell);
  const depth = (x, z) => {
    const e = edge(x, z), body = 1 - smooth(.55, 1, e);
    return body * (.002 + .006 * valueNoise(x * 9 + 2, z * 9, s0) + .002 * valueNoise(x * 31, z * 31 + 4, s0 + 3));
  };
  const h = (x, z) => depth(x, z) + .0009 * Math.min(6, stack.get(key(x, z)) ?? 0);
  const inside = () => { for (;;) { const x = (rng() * 2 - 1) * radius * 1.3, z = (rng() * 2 - 1) * radius * 1.3 * stretch; if (edge(x, z) < 1 - .35 * rng() ** 2) return [x, z]; } };
  const n = Math.round((sparse ? 90 : 190) + (sparse ? 60 : 160) * rng() * radius / .4);
  for (let k = 0; k < n; k++) {
    const [x, z] = inside(), tilt = rng() < .16 ? .2 + .5 * rng() : 0;
    const hh = tilt ? (px, pz) => h(px, pz) + tilt * Math.hypot(px - x, pz - z) : h;
    addNeedle(mesh, x, z, hh, rng, drift, Math.min(1, age * .7 + .5 * rng()));
    for (const t of [.2, .5, .8]) { const q = key(x + Math.cos(drift) * .02 * t, z + Math.sin(drift) * .02 * t); stack.set(q, (stack.get(q) ?? 0) + 1); }
    const q = key(x, z); stack.set(q, (stack.get(q) ?? 0) + 1);
  }
  const chips = Math.round((sparse ? 2 : 5) + 10 * rng());
  for (let k = 0; k < chips; k++) {
    // Mostly shed cone scales, some bark flakes; shrunk and stained by the duff.
    const [x, z] = inside(), first = mesh.vertices.length;
    addFragment(mesh, x / .7, z / .7, (u, v) => (h(u * .7, v * .7) + .0008) / .7, rng, rng() < .25, TAU * rng());
    for (let i = first; i < mesh.vertices.length; i += 12) { mesh.vertices[i] *= .7; mesh.vertices[i + 1] *= .7; mesh.vertices[i + 2] *= .7; for (let c = 8; c < 11; c++) mesh.vertices[i + c] *= .62; }
  }
  const sticks = Math.floor(3 * rng());
  for (let k = 0; k < sticks; k++) {
    const [x, z] = inside(), a = TAU * rng(), L = .03 + .05 * rng(), c = [.12, .08, .05].map((q) => q * (.7 + .5 * rng()));
    const p0 = [x, h(x, z) + .0012, z], p1 = [x + Math.cos(a) * L, h(x + Math.cos(a) * L, z + Math.sin(a) * L) + .0012 + .004 * rng(), z + Math.sin(a) * L];
    addTwigSegment(mesh, [p0, p1], .0011 + .0008 * rng(), c, flat, .4);
  }
  return finish(mesh, {kind: 'carpet', radius: radius * 1.3, height: .012, rim: Array.from({length: 16}, (_, i) => {
    const a = i * TAU / 16; let r = radius; for (let it = 0; it < 6; it++) r *= 1 / Math.max(.5, edge(Math.cos(a) * r, Math.sin(a) * r * stretch)) ** .5;
    return [Math.cos(a) * r, Math.sin(a) * r * stretch]; }), rimY: 0});
}

// The hero floor's scanned broken branches (0.25-0.5 m).
export function scannedStick(seed, specimen) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  addScannedWindfall(mesh, 0, 0, flat, rng, 0, specimen);
  duffBank(mesh, rng, {hb: .006 + .008 * rng(), halfW: .03 + .02 * rng(), band: .008});
  centreXZ(mesh);
  return finish(mesh, {kind: 'stick', radius: .32, height: .05});
}

// Dwarf shrub clump: bilberry (Vaccinium myrtillus: green angular stems,
// thin light-green ovate leaves) or lingonberry (V. vitis-idaea: shorter,
// dark glossy leathery leaves). Clonal shoots from one rhizome patch; the far
// tier keeps the same shoots and leaves (no pop at the switch) as plain
// two-triangle blades on single-segment stems.
export function shrublet(seed, near, lingon) {
  const rng = randomSequence(seed), mesh = new DetailMesh();
  const shoots = lingon ? 7 + Math.floor(9 * rng()) : 5 + Math.floor(7 * rng());
  const spread = (lingon ? .07 : .09) + .1 * rng();
  const stemColor = lingon ? [.15, .09, .05] : [.12, .25, .06];
  const leafBase = lingon ? [.07, .16, .045] : [.17, .34, .07];
  const leafSize = lingon ? .016 : .022, autumn = rng() * .25;
  const leaf = (p, dir, side, L, color) => {
    // An ovate blade: midrib fold, tip drooping; both faces.
    const W = L * (lingon ? .5 : .58), up = [0, 1, 0];
    let s = unit(cross(dir, up)); if (!Number.isFinite(s[0])) s = [1, 0, 0];
    const tilt = .35 + .4 * rng();
    const f = unit([dir[0] + s[0] * side * .6, tilt, dir[2] + s[2] * side * .6]);
    const w = unit(cross(f, up)).map((q) => q * W / 2);
    const nrm = unit(cross(w, f)), n = nrm[1] < 0 ? nrm.map((q) => -q) : nrm;
    const at = (t, o, lift) => [p[0] + f[0] * L * t + w[0] * o, p[1] + f[1] * L * t + w[1] * o - .25 * L * t * t + lift, p[2] + f[2] * L * t + w[2] * o];
    const c = color.map((q) => q * (.82 + .36 * rng()));
    const pts = [at(0, 0, 0), at(.35, 1, -.002), at(.35, -1, -.002), at(.72, .82, -.002), at(.72, -.82, -.002), at(1, 0, 0), at(.5, 0, .0025)];
    // One face: the solid pipeline does not cull and shades the back side.
    const id = pts.map((q, k) => mesh.vertex(q, n, [k / 7, 0], c, 4));
    const tri = near ? [[0, 1, 6], [0, 6, 2], [1, 3, 6], [6, 4, 2], [3, 5, 6], [6, 5, 4]] : [[0, 1, 5], [0, 5, 2]];
    for (const [a, b, d] of tri) mesh.triangle(id[a], id[b], id[d]);
  };
  for (let i = 0; i < shoots; i++) {
    const a = TAU * rng(), r = spread * Math.sqrt(rng()), x = Math.cos(a) * r, z = Math.sin(a) * r;
    const H = (lingon ? .07 + .1 * rng() : .12 + .2 * rng()) * (1 - .4 * r / spread);
    const lean = (.15 + .35 * rng()) * (r / spread + .3), la = a + (rng() - .5);
    const pts = [];
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, bend = lean * t * t;
      pts.push([x + Math.cos(la) * bend * H, -.01 + (H + .01) * t * (1 - .12 * lean * t), z + Math.sin(la) * bend * H]);
    }
    addTwigSegment(mesh, near ? pts : [pts[0], pts[2], pts[4]], lingon ? .0016 : .0019, stemColor, flat, .5);
    const twigs = lingon ? 0 : Math.floor(3 * rng());
    const axes = [pts];
    for (let k = 0; k < twigs; k++) {
      const t = .4 + .4 * rng(), q = pts[Math.round(t * 4)], b = la + (rng() < .5 ? 1 : -1) * (.6 + .6 * rng()), l = H * (.3 + .25 * rng());
      const e = [q[0] + Math.cos(b) * l * .8, q[1] + l * .45, q[2] + Math.sin(b) * l * .8];
      const branch = [q, [(q[0] + e[0]) / 2, (q[1] + e[1]) / 2 + .004, (q[2] + e[2]) / 2], e];
      if (near) addTwigSegment(mesh, branch, .0012, stemColor, flat, .5); axes.push(branch);
    }
    for (const axis of axes) {
      const n = axis.length - 1, step = lingon ? .011 : .016;
      let len = 0; const seg = [];
      for (let j = 1; j <= n; j++) { const d = Math.hypot(...sub(axis[j], axis[j - 1])); seg.push(d); len += d; }
      let side = 1;
      for (let d = len * (axis === pts ? (lingon ? .25 : .38) : .2); d < len; d += step * (.8 + .4 * rng())) {
        let rem = d, j = 0; while (j < seg.length - 1 && rem > seg[j]) { rem -= seg[j]; j++; }
        const t = Math.min(1, rem / seg[j]), A = axis[j], B = axis[j + 1];
        const p = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
        const dir = unit([Math.cos(la + side * 1.4 + (rng() - .5)), 0, Math.sin(la + side * 1.4 + (rng() - .5))]);
        const tint = rng() < autumn ? [.36, .2, .06] : leafBase;
        leaf(p, dir, side, leafSize * (.75 + .5 * rng()) * (1 - .3 * (d / len - .5) ** 2), tint);
        side = -side;
      }
    }
  }
  return finish(mesh, {kind: 'shrublet', radius: spread + .05, height: .3});
}

function centreXZ(mesh) {
  const v = mesh.vertices; let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 12) { lo = [Math.min(lo[0], v[i]), Math.min(lo[1], v[i + 2])]; hi = [Math.max(hi[0], v[i]), Math.max(hi[1], v[i + 2])]; }
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[1] + hi[1]) / 2;
  for (let i = 0; i < v.length; i += 12) { v[i] -= cx; v[i + 2] -= cz; }
}

// Bounds plus the support points the seat uses: the lowest vertices in a
// coarse XZ grid (the rim ring for cushions).
function finish(mesh, info) {
  const v = mesh.vertices, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 12) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[i + k]); hi[k] = Math.max(hi[k], v[i + k]); }
  let support;
  if (info.rim) support = info.rim.filter((_, i) => i % 2 === 0).map(([x, z]) => [x, info.rimY ?? -.006, z]);
  else {
    const cell = Math.max(.012, Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 7), bins = new Map();
    for (let i = 0; i < v.length; i += 12) {
      const key = Math.floor(v[i] / cell) + ',' + Math.floor(v[i + 2] / cell), b = bins.get(key);
      if (!b || v[i + 1] < b[1]) bins.set(key, [v[i], v[i + 1], v[i + 2]]);
    }
    support = [...bins.values()].filter((p) => p[1] < lo[1] + .02);
  }
  const radius = Math.max(Math.hypot(lo[0], lo[2]), Math.hypot(hi[0], hi[2]), Math.hypot(lo[0], hi[2]), Math.hypot(hi[0], lo[2]));
  delete info.rim; delete info.rimY;
  return {...mesh.finish(), ...info, lo, hi, footprint: radius, support, vertexCount: v.length / 12};
}
