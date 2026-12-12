// Forest-floor volume layer (t67, docs in NOTES.md "Forest floor volume").
// A canopy-driven habitat decides, per square metre, how many feather-moss
// mats, needle-duff mounds, sod hummocks, cones, stripped cores, twigs, dead
// branches, scanned sticks and needle clumps lie on the floor. Pieces are
// instances of a few dozen prototypes (src/floor/pieces.js), generated
// lazily per 8 m cell from the world seed and the cell index (deterministic,
// no hand placement), seated on the finished terrain triangles and drawn
// through the scene's opaque pipeline with distance LOD: each type has a
// near and a far prototype and sinks into the floor over the last band of
// its range, so nothing pops. Water, the mire, the road bed, prop
// footprints, uproot pits, shrubs and stems keep their own ground.
import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox} from '../engine/math.js';
import {rng as randomSequence, clamp, TAU} from '../treeMath.js';
import {mossMat, duffMound, sodHummock, fallenCone, strippedCore, twig, deadBranch, needleClump, scannedStick, shrublet, litterCarpet, clod, valueNoise} from './pieces.js';

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const CELL = 8;

// nearRange: near prototype tier within it; range: last distance drawn;
// band: the sink band before range; shadow: cast range (cascade 0 only);
// burial: depth of the lowest support (rigid) or of the whole rim (cushion).
export const FLOOR_TYPES = {
  mat:     {variants: 10, build: (s, near) => mossMat(s, near), nearRange: 7, range: 45, band: 12, shadow: 20, burial: .004, cushion: true, sink: .1, moss: 2.92},
  hummock: {variants: 8, build: (s, near) => sodHummock(s, near), nearRange: 6, range: 40, band: 10, shadow: 16, burial: .004, cushion: true, sink: .1},
  mound:   {variants: 8, build: (s, near) => duffMound(s, near), nearRange: 6, range: 36, band: 10, shadow: 12, burial: .004, cushion: true, sink: .06},
  cone:    {variants: 8, build: (s, near) => fallenCone(s, near), nearRange: 3.5, range: 17, band: 5, shadow: 9, burial: .006, sink: .06},
  core:    {variants: 4, build: (s) => strippedCore(s), range: 10, band: 2.5, shadow: 0, burial: .002, sink: .04},
  twig:    {variants: 8, build: (s, near) => twig(s, near), nearRange: 8, range: 18, band: 5, shadow: 7, burial: .002, sink: .05},
  branch:  {variants: 8, build: (s) => deadBranch(s), range: 40, band: 10, shadow: 18, burial: .004, sink: .1},
  stick:   {variants: 3, build: (s, near, i) => scannedStick(s, i % 3), range: 15, band: 4, shadow: 7, burial: .002, sink: .08},
  shrublet: {variants: 9, build: (s, near, i) => shrublet(s, near, i % 3 === 2), nearRange: 6, range: 26, band: 7, shadow: 9, burial: .0, sink: .12},
  clod:    {variants: 8, build: (s, near, i) => clod(s, near, i < 4), nearRange: 5, range: 24, band: 6, shadow: 8, burial: .004, cushion: true, sink: .03},
  carpet:  {variants: 10, build: (s, near, i) => litterCarpet(s, i % 3 === 2), range: 8.5, band: 2.5, shadow: 0, burial: .0015, sink: .012, conform: true},
  needles: {variants: 8, build: (s) => needleClump(s), range: 10, band: 3, shadow: 0, burial: .0005, sink: .02},
};
const TYPE_NAMES = Object.keys(FLOOR_TYPES);

// Habitat densities (pieces per m2) from the shared fields at a point.
function densities(h, o) {
  const c = h.canopy, fall = h.fall, open = 1 - smooth(.05, .35, c);
  const moss = h.mossiness;
  // Feather moss thrives in moderate shade; the densest crown cores are duff.
  const bell = smooth(.12, .45, c) * (1 - .35 * smooth(.8, .97, c));
  // Open ground: moss and lichen cushions on their substrate patches, sod
  // hummocks in the sward; a little litter blows out from the stand.
  // Terrain form (t69a landforms): litter slides off steep walls and gathers
  // at the toe and in hollows; nothing rigid rests on near-vertical faces.
  const slope = h.slope ?? 0, gather = 1 + .8 * smooth(.01, .09, h.hollow ?? 0);
  const rigid = (1 - smooth(.38, .7, slope)) * gather, soft = 1 - smooth(.5, .95, slope);
  return {
    mat: o.moss * (moss * .8 * bell + open * (.05 + .45 * h.cushion)) * soft,
    hummock: o.duff * open * .26 * (1 - .6 * h.humus) * soft,
    mound: o.duff * (1 - .55 * moss) * .5 * smooth(.25, .75, c) * (1 - smooth(.35, .7, slope)) * gather,
    cone: o.cones * fall * (.35 + 2 * c) * (.55 + .9 * (h.patch ?? .5)) * rigid,
    core: o.cones * fall * .3 * c * rigid,
    twig: o.deadwood * (.1 + 1.3 * fall) * rigid,
    branch: o.deadwood * (.012 + .13 * fall * (.4 + .6 * c)) * rigid,
    stick: o.deadwood * (.02 + .13 * fall) * rigid,
    needles: o.litter * (.04 + 1.2 * fall * (.3 + .7 * c)) * (1 - .85 * smooth(.35, .75, slope)) * gather,
    // Clods and root bumps: the 1-30 cm relief of the floor everywhere.
    clod: o.duff * (.5 + .7 * c) * soft,
    // The loose litter layer itself, densest in the drip zone.
    carpet: o.litter * (.22 + 2.3 * fall * (.45 + .55 * c) + .5 * c) * (1 - .9 * smooth(.35, .75, slope)) * gather,
    // Dwarf shrubs: clonal patches in light shade and at gap edges; the
    // closed crown core and the open sward keep only stragglers.
    shrublet: o.shrublets * (.03 + 1.4 * smooth(.42, .7, h.patch ?? 0)) * (.12 + smooth(.08, .3, c) * (1 - .9 * smooth(.55, .88, c)) - .1 * smooth(.6, .9, c)) * soft,
  };
}

export function createFloorLayer(device, {seed, options, terrain, trees, road, half, wetnessAt, excluded}) {
  const o = options, sampleStamp = terrain.sampleStamp, groundHeight = terrain.groundHeight, substrate = terrain.substrate;
  // Crown sources of falling litter: a spatial hash of the stems.
  const stems = trees.map((t) => ({x: t.x ?? 0, z: t.z ?? 0, s: t.scale ?? 1, r: 3.9 * (t.scale ?? 1) * Math.max(t.widthX ?? 1, t.widthZ ?? 1)}));
  const buckets = new Map(), bucket = 10;
  for (const t of stems) for (let i = Math.floor((t.x - 2.3 * t.r) / bucket); i <= Math.floor((t.x + 2.3 * t.r) / bucket); i++)
    for (let j = Math.floor((t.z - 2.3 * t.r) / bucket); j <= Math.floor((t.z + 2.3 * t.r) / bucket); j++) {
      const k = i + ',' + j; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(t);
    }
  const near = (x, z) => buckets.get(Math.floor(x / bucket) + ',' + Math.floor(z / bucket)) ?? [];
  function habitat(x, z) {
    const st = sampleStamp(x, z);
    let fall = 0, stem = Infinity;
    for (const t of near(x, z)) {
      const d = Math.hypot(x - t.x, z - t.z);
      fall = Math.max(fall, 1 - smooth(.45, 2.2, d / t.r));
      stem = Math.min(stem, d / t.s);
    }
    const m1 = valueNoise(x * .31, z * .31, seed + 9101), m2 = valueNoise(x * .83 + 3, z * .83, seed + 9103);
    const mossiness = smooth(.3, .68, .68 * m1 + .32 * m2);
    const patch = .7 * valueNoise(x * .17 + 11, z * .17 - 5, seed + 9107) + .3 * valueNoise(x * .53, z * .53 + 7, seed + 9109);
    const sub = substrate ? substrate(x, z, st) : [0, 0, 0, 0];
    // Litter thins on the root collar, where the curated hero floor lives.
    const collar = smooth(.55, 1.5, stem);
    // Terrain form on the real surface: gradient (rise per metre) over 0.5 m
    // and hollowness (ring mean above the centre, m) over 1.5 m.
    const y = groundHeight(x, z), e = .5, q = 1.5;
    const slope = Math.hypot(groundHeight(x + e, z) - groundHeight(x - e, z), groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
    const ring = (groundHeight(x + q, z) + groundHeight(x - q, z) + groundHeight(x, z + q) + groundHeight(x, z - q)) / 4;
    return {canopy: Math.max(st.canopy, st.closure ?? 0), fall: fall * collar, mossiness, cushion: clamp(sub[0] + .8 * sub[1]), humus: sub[2], collar, slope, hollow: ring - y, patch};
  }
  // Prototypes: near and far tiers of every variant.
  const protos = {}, stats = {prototypes: 0, bytes: 0, vertices: 0, cells: 0, instances: 0};
  for (const [type, T] of Object.entries(FLOOR_TYPES)) {
    protos[type] = [];
    for (let i = 0; i < T.variants; i++) {
      const s = seed ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(type.length * 7919 + type.charCodeAt(0), 0x85ebca77);
      const tiers = T.nearRange ? [T.build(s, true, i), T.build(s, false, i)] : [T.build(s, false, i)];
      const gpu = tiers.map((m, k) => new GPUMesh(device, `Floor ${type} ${i}${tiers.length > 1 ? (k ? ' far' : ' near') : ''}`, m));
      for (const [k, g] of gpu.entries()) { stats.bytes += g.bytes; stats.vertices += tiers[k].vertexCount; }
      // Seat points: the supports of both tiers (lowest first), at most 12.
      const all = [...tiers[0].support, ...(tiers.length > 1 ? tiers[1].support : [])].sort((a, b) => a[1] - b[1]);
      const seat = all.length <= 12 ? all : Array.from({length: 12}, (_, k) => all[Math.floor(k * all.length / 12)]);
      protos[type].push({near: gpu[0], far: gpu.at(-1), info: tiers.at(-1), nearInfo: tiers[0], seat});
      stats.prototypes += tiers.length;
    }
  }
  const lim = half - 1;
  const cells = new Map();
  const world = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
  function seatInstance(type, variant, x, z, yaw, scale, depth = 1) {
    const T = FLOOR_TYPES[type], P = protos[type][variant], info = P.nearInfo;
    // Least-squares ground plane over the footprint.
    const r = Math.max(.05, info.footprint * scale * .6);
    let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0, n = 0;
    for (let k = 0; k <= 6; k++) {
      const a = k * TAU / 6 + yaw, px = k ? x + r * Math.cos(a) : x, pz = k ? z + r * Math.sin(a) : z, y = groundHeight(px, pz);
      const u = px - x, v = pz - z;
      sx += u; sz += v; sy += y; sxx += u * u; szz += v * v; sxz += u * v; sxy += u * y; szy += v * y; n++;
    }
    const mx = sx / n, mz = sz / n, my = sy / n;
    const cxx = sxx / n - mx * mx, czz = szz / n - mz * mz, cxz = sxz / n - mx * mz, cxy = sxy / n - mx * my, czy = szy / n - mz * my;
    const det = cxx * czz - cxz * cxz;
    let gx = det > 1e-9 ? (cxy * czz - czy * cxz) / det : 0, gz = det > 1e-9 ? (czy * cxx - cxy * cxz) / det : 0;
    gx = clamp(gx, -.9, .9); gz = clamp(gz, -.9, .9);
    const y0 = my - gx * mx - gz * mz;
    // Basis: up = plane normal, X = the yaw direction in the plane.
    let up = [-gx, 1, -gz]; const ul = Math.hypot(...up); up = up.map((q) => q / ul);
    let X = [Math.cos(yaw), 0, Math.sin(yaw)]; const dp = X[0] * up[0] + X[2] * up[2];
    X = [X[0] - dp * up[0], -dp * up[1], X[2] - dp * up[2]]; const xl = Math.hypot(...X); X = X.map((q) => q / xl);
    const Z = [X[1] * up[2] - X[2] * up[1], X[2] * up[0] - X[0] * up[2], X[0] * up[1] - X[1] * up[0]];
    const M = new Float32Array(16);
    M.set([X[0] * scale, X[1] * scale, X[2] * scale, 0, up[0] * scale, up[1] * scale, up[2] * scale, 0, -Z[0] * scale, -Z[1] * scale, -Z[2] * scale, 0, x, y0, z, 1]);
    // Seat on the actual triangles: a cushion buries its whole rim; a rigid
    // piece lowers until its lowest support is `burial` into the floor.
    let shift;
    if (T.cushion || T.conform) {
      let worst = -Infinity;
      for (const p of P.seat) { const w = world(M, p); worst = Math.max(worst, w[1] - groundHeight(w[0], w[2])); }
      shift = worst + T.burial;
    } else {
      // A rigid piece over a hollow: settle it part way, burying its ends in
      // the duff rather than bridging the hollow on two points.
      const gaps = P.seat.map((p) => { const w = world(M, p); return w[1] - groundHeight(w[0], w[2]); }).sort((a, b) => a - b);
      const low = gaps[0], median = gaps[gaps.length >> 1];
      shift = low + Math.min(.015, .55 * Math.max(0, median - low)) + T.burial * depth;
    }
    M[13] -= shift;
    return {M, x, y: M[13], z, slope: Math.hypot(gx, gz), radius: info.footprint * scale + .02, height: Math.max(info.hi[1], P.nearInfo.hi[1]) * scale, variant, sink: T.sink * scale,
      record: [M, [1, 1, 1], -1, 1, 0, T.moss ?? 0]};
  }
  function generate(ix, iz) {
    const x0 = ix * CELL, z0 = iz * CELL, out = {};
    for (const type of TYPE_NAMES) out[type] = [];
    if (Math.max(Math.abs(x0 + CELL / 2), Math.abs(z0 + CELL / 2)) > lim + CELL) return out;
    // Habitat on a 2 m lattice, bilinear inside the cell.
    const g = 4, H = [];
    for (let j = 0; j <= g; j++) for (let i = 0; i <= g; i++) H.push(habitat(x0 + i * CELL / g, z0 + j * CELL / g));
    const keys = ['canopy', 'fall', 'mossiness', 'cushion', 'humus', 'collar', 'slope', 'hollow', 'patch'];
    const lerpH = (x, z) => {
      const u = clamp((x - x0) / CELL * g, 0, g - 1e-6), v = clamp((z - z0) / CELL * g, 0, g - 1e-6), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
      const h = (k) => H[j * (g + 1) + i + k], r = {};
      for (const key of keys) r[key] = (1 - b) * ((1 - a) * h(0)[key] + a * h(1)[key]) + b * ((1 - a) * h(g + 1)[key] + a * h(g + 2)[key]);
      return r;
    };
    const placed = [];
    for (const [type, T] of Object.entries(FLOOR_TYPES)) {
      const rnd = randomSequence(seed ^ Math.imul(ix, 0x632be5ab) ^ Math.imul(iz, 0x85157af5) ^ Math.imul(type.charCodeAt(0) * 131 + type.length, 0x2c1b3c6d));
      // Candidates at the cell's peak density, thinned by the local one.
      let peak = 0; for (const h of H) peak = Math.max(peak, densities(h, o)[type]);
      if (type === 'mat') peak = Math.max(peak, densities({...H[0], cushion: 1, canopy: 0}, o).mat * .9);
      const count = Math.round(peak * CELL * CELL * 1.15 + rnd());
      for (let k = 0; k < count; k++) {
        const x = x0 + CELL * rnd(), z = z0 + CELL * rnd(), keep = rnd(), yaw = TAU * rnd();
        let variant = Math.floor(rnd() * T.variants);
        const scale = T.cushion ? .75 + .55 * rnd() : .82 + .36 * rnd(), jitter = rnd();
        if (Math.max(Math.abs(x), Math.abs(z)) > lim) continue;
        const h = lerpH(x, z);
        // Open-ground cushions sit on the substrate's own moss/lichen patches
        // (the terrain shades them with the same mosaic at that position).
        if ((type === 'mat' || type === 'hummock') && substrate && h.canopy < .35) {
          const sub = substrate(x, z);
          h.cushion = clamp(sub[0] + .8 * sub[1]); h.humus = sub[2];
          if (type === 'hummock' && sub[0] + sub[1] > .5) continue;
        }
        if (keep * peak * 1.15 >= densities(h, o)[type]) continue;
        // Clods take the duff variants under crowns and the sod ones outside.
        if (type === 'clod') variant = (h.canopy > .35 || h.fall > .4 ? 0 : 4) + variant % 4;
        const R = protos[type][variant].nearInfo.footprint * scale;
        // Cushions and shrubs keep off the root flare (the curated collar floor).
        if ((T.cushion || type === 'shrublet') && near(x, z).some((t) => Math.hypot(x - t.x, z - t.z) < 1.7 * t.s + .7 * R)) continue;
        if (excluded(x, z, type, R)) continue;
        if (wetnessAt && wetnessAt(x, z) > .5) continue;
        // Cushions do not overlap each other.
        if (T.cushion && placed.some((p) => Math.hypot(p.x - x, p.z - z) < .8 * (p.R + R))) continue;
        // Duff half-buries some cones, sticks and branches.
        const inst = seatInstance(type, variant, x, z, yaw, scale, type === 'cone' || type === 'stick' || type === 'branch' ? 1 + 4 * jitter * jitter : 1);
        // The footprint's own plane: no rigid piece on a face steeper than ~35 deg, no cushion past ~42 deg.
        if (inst.slope > (T.cushion ? .9 : .7)) continue;
        if (T.cushion) placed.push({x, z, R});
        out[type].push(inst);
      }
    }
    return out;
  }
  function cellAt(ix, iz) {
    const key = ix + ',' + iz; let c = cells.get(key);
    if (!c) {
      c = {ix, iz, items: generate(ix, iz), center: [ix * CELL + CELL / 2, 0, iz * CELL + CELL / 2], groups: {}};
      let lo = Infinity, hi = -Infinity, n = 0;
      for (const [type, list] of Object.entries(c.items)) {
        const byVariant = Array.from({length: FLOOR_TYPES[type].variants}, () => []);
        for (const it of list) { lo = Math.min(lo, it.y - .05); hi = Math.max(hi, it.y + it.height + .05); n++; byVariant[it.variant].push(it.record); }
        c.groups[type] = byVariant.map((records, v) => ({variant: v, records})).filter((g) => g.records.length);
      }
      if (!n) { const y = groundHeight(c.center[0], c.center[2]); lo = y - 1; hi = y + 1; }
      c.center[1] = (lo + hi) / 2; c.extent = [CELL / 2 + 1.2, (hi - lo) / 2 + .1, CELL / 2 + 1.2]; c.count = n;
      cells.set(key, c); stats.cells++; stats.instances += n;
    }
    return c;
  }
  // Records of sinking pieces are rebuilt each frame from a pool.
  const pool = [];
  let poolUsed = 0;
  const sunkRecord = (record, depth) => {
    let r = pool[poolUsed]; if (!r) pool[poolUsed] = r = [new Float32Array(16), [1, 1, 1], -1, 1, 0, 0]; poolUsed++;
    r[0].set(record[0]); r[0][13] -= depth; r[5] = record[5]; return r;
  };
  const maxRange = Math.max(...Object.values(FLOOR_TYPES).map((t) => t.range));
  let pass = {drawn: 0, cells: 0, generated: 0, ms: 0};
  function collect(list, planes, eye, {shadow = false, cascade = 0, screenScale = 1, ids = false} = {}) {
    if (shadow && cascade > 0) return;
    if (!shadow) poolUsed = 0;
    const kind = ids && !shadow ? 'debris' : 'solid';
    const reach = maxRange * screenScale + CELL;
    const i0 = Math.floor((eye[0] - reach) / CELL), i1 = Math.floor((eye[0] + reach) / CELL);
    const j0 = Math.floor((eye[2] - reach) / CELL), j1 = Math.floor((eye[2] + reach) / CELL);
    const t0 = performance.now(), half = CELL * .7072;
    let drawn = 0, visited = 0, generated = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = i * CELL + CELL / 2, cz = j * CELL + CELL / 2, flat = Math.hypot(eye[0] - cx, eye[2] - cz);
      if (flat - half > maxRange * screenScale) continue;
      let c = cells.get(i + ',' + j);
      if (!c) {
        // Near cells always exist before they are drawn; distant ones are
        // generated within a per-frame budget (they carry only far pieces).
        if (shadow || (flat - half > 18 && performance.now() - t0 > 3)) continue;
        c = cellAt(i, j); generated++;
      }
      if (!c.count || !intersectsBox(planes, ...c.center, ...c.extent)) continue;
      visited++;
      const dy = Math.max(0, Math.abs(eye[1] - c.center[1]) - c.extent[1]);
      const dMin = Math.hypot(Math.max(0, flat - half - 1.2), dy), dMax = Math.hypot(flat + half + 1.2, Math.abs(eye[1] - c.center[1]) + c.extent[1]);
      for (const type of TYPE_NAMES) {
        const groups = c.groups[type]; if (!groups.length) continue;
        const T = FLOOR_TYPES[type], range = (shadow ? T.shadow : T.range) * screenScale;
        if (dMin > range) continue;
        const P = protos[type], nearR = !shadow && T.nearRange ? T.nearRange * screenScale : 0, start = (T.range - T.band) * screenScale;
        const allNear = nearR && dMax < nearR, allFar = !nearR || dMin >= nearR;
        if (dMax < (shadow ? range : start) && (allNear || allFar)) {
          for (const g of groups) {
            const mesh = allNear ? P[g.variant].near : P[g.variant].far;
            for (const rec of g.records) list.addRecord(mesh, kind, rec);
            drawn += g.records.length;
          }
          continue;
        }
        for (const it of c.items[type]) {
          const d = Math.max(0, Math.hypot(eye[0] - it.x, eye[1] - it.y, eye[2] - it.z) - it.radius);
          if (d > range) continue;
          const proto = P[it.variant], mesh = nearR && d < nearR ? proto.near : proto.far;
          list.addRecord(mesh, kind, !shadow && d > start ? sunkRecord(it.record, it.sink * smooth(start, T.range * screenScale, d)) : it.record);
          drawn++;
        }
      }
    }
    if (!shadow) pass = {drawn, cells: visited, generated, ms: +(performance.now() - t0).toFixed(2)};
  }
  // Prime the cells around the origin (the hero and the default cameras).
  for (let j = -3; j <= 2; j++) for (let i = -3; i <= 2; i++) cellAt(i, j);
  function inspect(x, z) {
    const h = habitat(x, z);
    return {canopy: h.canopy, fall: h.fall, mossiness: h.mossiness, cushion: h.cushion, humus: h.humus, slope: h.slope, hollow: h.hollow, densities: densities(h, o)};
  }
  return {collect, bytes: stats.bytes, stats, inspect, habitat: inspect, get pass() { return pass; }, options: {...o},
    pieces(x, z, r = 4) {
      const out = [];
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
        for (const [type, list] of Object.entries(cellAt(i, j).items)) for (const it of list)
          if (Math.hypot(it.x - x, it.z - z) <= r) {
            // Contact: the gaps (m) between the support points and the finished terrain.
            const gaps = protos[type][it.variant].nearInfo.support.map((p) => { const w = world(it.M, p); return w[1] - groundHeight(w[0], w[2]); }).sort((a, b) => a - b);
            out.push({type, x: it.x, y: it.y, z: it.z, radius: it.radius, height: it.height, variant: it.variant, lowGap: gaps[0], medianGap: gaps[gaps.length >> 1]});
          }
      return out;
    }};
}
