import {createIncision} from './incisionField.js';
// Terrain landforms (t69): ravines, gullies, banks and forest-edge terrace
// breaks carved into the one terrain surface through the shared surface
// contributor path (src/surfaceEdits.js). Pure CPU and deterministic.
//
// Document: ground.landforms = [{
//   id, type: 'ravine'|'gully'|'bank'|'edge',
//   centerline: [[x,z], ...]       control points (centripetal Catmull-Rom);
//                                  for bank/edge the line is the crest
//   depth: m | [m per control point]   0.3..4 (may vary along the line)
//   width?: top width, m            rim-to-rim on cuts, crest-to-toe on a bank or edge
//   floorWidth?: m                  flat floor (0 = young V gully)
//   sideSlope?: deg | [left,right] | {left,right}   wall steepness
//   meander?: 0..1, roughness?: 0..1, slumps?: 0..1, sideGullies?: 0..1
//   seed?: int, stream?: bool, flow?: 'auto'|'forward'|'reverse',
//   side?: 'left'|'right'           bank/edge: the low side (looking along the line)
//   enabled?: bool
// }]
// Branching: an endpoint lying on another landform's centerline (within
// JOIN_SNAP m) joins it; the tributary's floor grades into the parent floor.
// Absent or empty means no contributor at all (bit-identical terrain).
import {createCliffChart} from './cliffChart.js';
import {createBankRelief} from './bankRelief.js';
import {fields, finite, seed32} from './documentFields.js';

export const LANDFORM_TYPES = ['ravine', 'gully', 'bank', 'edge'];
export const LANDFORM_LIMITS = {depth: [0.3, 4], maxPoints: 256, maxLandforms: 64, maxLength: 600};
export const JOIN_SNAP = 1.2;
// Defaults per type. Slopes in degrees.
export const LANDFORM_PRESETS = {
  ravine: {depth: 2.5, floorWidth: 2.4, sideSlope: 42, meander: 0.35, roughness: 0.55, slumps: 0.5, sideGullies: 0.45, stream: false},
  gully: {depth: 0.8, floorWidth: 0.25, sideSlope: 38, meander: 0.3, roughness: 0.45, slumps: 0.2, sideGullies: 0.15, stream: false},
  bank: {depth: 1.2, floorWidth: 5, sideSlope: 34, meander: 0.15, roughness: 0.45, slumps: 0.35, sideGullies: 0.2, stream: false},
  edge: {depth: 0.5, floorWidth: 6, sideSlope: 20, meander: 0.12, roughness: 0.35, slumps: 0.1, sideGullies: 0, stream: false},
};

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const bump = x => { const a = Math.abs(x); return a >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * a); };

function hash(x, z, seed) {
  let k = Math.imul(x | 0, 0x6d2b79f5) ^ Math.imul(z | 0, 0x165667b1) ^ seed;
  k = Math.imul(k ^ (k >>> 16), 0x45d9f3b);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}
function noise2(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let a = x - ix, b = z - iz;
  a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
  const x0 = hash(ix, iz, seed) * (1 - a) + hash(ix + 1, iz, seed) * a;
  const x1 = hash(ix, iz + 1, seed) * (1 - a) + hash(ix + 1, iz + 1, seed) * a;
  return x0 * (1 - b) + x1 * b;
}
const noise1 = (s, seed) => noise2(s, 0.37, seed);
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; s ^= s >>> 12; s = Math.imul(s, 0x297a2d39); return ((s ^ (s >>> 15)) >>> 0) / 4294967296; };
}
// Polynomial smooth minimum with compact support: exact min when |a-b| >= k.
export function smin(a, b, k) {
  if (!(k > 0)) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
const smax = (a, b, k) => -smin(-a, -b, k);

// ---------------------------------------------------------------- document

function point(p, path) {
  if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) throw new TypeError(path + ' must be a finite [x,z] point');
}
function sidePair(value, path, lo, hi) {
  if (Number.isFinite(value)) { finite(value, path, lo, hi); return; }
  if (Array.isArray(value)) {
    if (value.length !== 2) throw new TypeError(path + ' must be a number, [left,right] or {left,right}');
    value.forEach((v, i) => finite(v, path + '[' + i + ']', lo, hi)); return;
  }
  fields(value, path, ['left', 'right']);
  for (const k of ['left', 'right']) if (k in value) finite(value[k], path + '.' + k, lo, hi);
}

export function validateLandforms(list) {
  if (!Array.isArray(list)) throw new TypeError('ground.landforms must be an array');
  if (list.length > LANDFORM_LIMITS.maxLandforms) throw new RangeError('ground.landforms holds at most ' + LANDFORM_LIMITS.maxLandforms + ' landforms');
  const ids = new Set();
  for (const [i, f] of list.entries()) {
    const path = 'landforms[' + i + ']';
    fields(f, path, ['id', 'type', 'centerline', 'depth', 'width', 'floorWidth', 'sideSlope', 'meander', 'roughness', 'slumps',
      'sideGullies', 'seed', 'stream', 'flow', 'side', 'enabled', 'name', 'undercuts','incision']);
    if (typeof f.id !== 'string' || !f.id.trim() || ids.has(f.id)) throw new TypeError(path + '.id must be a unique nonempty string');
    ids.add(f.id);
    if (!LANDFORM_TYPES.includes(f.type)) throw new TypeError(path + '.type must be one of ' + LANDFORM_TYPES.join(', '));
    if (!Array.isArray(f.centerline) || f.centerline.length < 2 || f.centerline.length > LANDFORM_LIMITS.maxPoints)
      throw new TypeError(path + '.centerline needs 2..' + LANDFORM_LIMITS.maxPoints + ' points');
    f.centerline.forEach((p, j) => point(p, path + '.centerline[' + j + ']'));
    let length = 0;
    for (let j = 1; j < f.centerline.length; j++) length += Math.hypot(f.centerline[j][0] - f.centerline[j - 1][0], f.centerline[j][1] - f.centerline[j - 1][1]);
    if (!(length > 0.5)) throw new RangeError(path + '.centerline must be longer than 0.5 m');
    if (length > LANDFORM_LIMITS.maxLength) throw new RangeError(path + '.centerline must be shorter than ' + LANDFORM_LIMITS.maxLength + ' m');
    const [dlo, dhi] = LANDFORM_LIMITS.depth;
    if ('depth' in f) {
      if (Array.isArray(f.depth)) {
        if (f.depth.length !== f.centerline.length) throw new RangeError(path + '.depth list must have one depth per centerline point');
        f.depth.forEach((d, j) => finite(d, path + '.depth[' + j + ']', dlo, dhi));
      } else finite(f.depth, path + '.depth', dlo, dhi);
    }
    if ('incision' in f) {
      const e=f.incision,key=path+'.incision';
      if(!['ravine','gully'].includes(f.type))throw new TypeError(key+' requires a ravine or gully');
      fields(e,key,['start','end','halfWidth','forcing','relief']);
      finite(e.start,key+'.start',0,LANDFORM_LIMITS.maxLength);
      finite(e.end,key+'.end',e.start+3,Math.min(e.start+120,LANDFORM_LIMITS.maxLength));
      finite(e.halfWidth,key+'.halfWidth',1,12);
      if('forcing' in e)finite(e.forcing,key+'.forcing',0,2);
      if('relief' in e && e.relief!==true && e.relief!==false) {
        if(!e.relief || typeof e.relief!=='object')throw new TypeError(key+'.relief must be a boolean or an object');
        fields(e.relief,key+'.relief',['pitch','upright','lip','rills','blocks','plan','talus']);
        if('pitch' in e.relief)finite(e.relief.pitch,key+'.relief.pitch',.03,.2);
        for(const k of ['upright','lip','rills','blocks','plan','talus'])if(k in e.relief)finite(e.relief[k],key+'.relief.'+k,0,2);
      }
    }
    if ('undercuts' in f) {
      if (!Array.isArray(f.undercuts) || f.undercuts.length > 32) throw new RangeError(path + '.undercuts needs at most 32 reaches');
      const cutIds = new Set();
      for (const [j, cut] of f.undercuts.entries()) {
        const key = path + '.undercuts[' + j + ']';
        fields(cut, key, ['id', 'side', 'station', 'length', 'projection', 'thickness', 'erosion']);
        if (typeof cut.id !== 'string' || !cut.id.trim() || cutIds.has(cut.id)) throw new TypeError(key + '.id must be unique and nonempty');
        cutIds.add(cut.id);
        if (!['left', 'right'].includes(cut.side)) throw new TypeError(key + '.side must be left or right');
        finite(cut.station, key + '.station', 0, 1000);
        finite(cut.length, key + '.length', 1, 80);
        finite(cut.projection, key + '.projection', 0, 6);
        finite(cut.thickness, key + '.thickness', .1, 3);
        if ('erosion' in cut) {
          const event = cut.erosion;
          fields(event, key + '.erosion', ['forcing', 'cohesion', 'rootStrength', 'seed', 'substrate', 'pulse']);
          for (const k of ['forcing', 'cohesion', 'rootStrength']) {
            if (k in event) finite(event[k], key + '.erosion.' + k, 0, 4);
          }
          if ('substrate' in event && event.substrate !== 'graded') throw new TypeError(key + '.erosion.substrate must be graded');
          if ('pulse' in event && !['channel','full'].includes(event.pulse)) throw new TypeError(key + '.erosion.pulse must be channel or full');
          if ('seed' in event) seed32(event.seed, key + '.erosion.seed');
        }
      }
    }
    if ('width' in f) finite(f.width, path + '.width', 0.3, 80);
    if ('floorWidth' in f) finite(f.floorWidth, path + '.floorWidth', 0, 40);
    if ('sideSlope' in f) sidePair(f.sideSlope, path + '.sideSlope', 8, 72);
    for (const k of ['meander', 'roughness', 'slumps', 'sideGullies']) if (k in f) finite(f[k], path + '.' + k, 0, 1);
    if ('seed' in f) seed32(f.seed, path + '.seed');
    for (const k of ['stream', 'enabled']) if (k in f && typeof f[k] !== 'boolean') throw new TypeError(path + '.' + k + ' must be a boolean');
    if ('flow' in f && !['auto', 'forward', 'reverse'].includes(f.flow)) throw new TypeError(path + '.flow must be auto, forward or reverse');
    if ('side' in f && !['left', 'right'].includes(f.side)) throw new TypeError(path + '.side must be left or right');
    if ('name' in f && typeof f.name !== 'string') throw new TypeError(path + '.name must be a string');
  }
  return list;
}

// Lateral reach of a landform beyond its centerline (m), for extents/bounds.
function reachOf(f) {
  const r = resolveLandform(f);
  const t = Math.tan(Math.min(r.slope[0], r.slope[1]) * Math.PI / 180);
  const width = r.width ?? 0;
  // The playable patch must hold the walls and the shoulder; the gentle
  // return of a bank or berm may continue on the coarse surround.
  if (r.berm || r.bank) return Math.max(width, r.depthMax / Math.max(0.15, t)) + 5;
  return Math.max(width, r.floorWidth * 0.5 + r.depthMax / Math.max(0.18, t)) + 2.5;
}
const BANK_RETURN = Math.tan(13 * Math.PI / 180);
const bankReach = (D, t, T) => D / Math.max(0.15, t) + T * 1.25 + D / BANK_RETURN + 3;
const bermReach = (D, t, T) => Math.max(4 + 2 * D, D / Math.max(0.15, t) + T + 10 + 6 * D) + 1;
export function landformHalfExtent(list) {
  let half = 0;
  for (const f of list ?? []) {
    if (f.enabled === false) continue;
    const reach = reachOf(f) + 3;
    for (const [x, z] of f.centerline) half = Math.max(half, Math.abs(x) + reach, Math.abs(z) + reach);
  }
  return half;
}

export function resolveLandform(f, worldSeed = 1729) {
  const preset = LANDFORM_PRESETS[f.type] ?? LANDFORM_PRESETS.ravine;
  const depths = Array.isArray(f.depth) ? f.depth.slice() : f.centerline.map(() => f.depth ?? preset.depth);
  const slope = Number.isFinite(f.sideSlope) ? [f.sideSlope, f.sideSlope] :
    Array.isArray(f.sideSlope) ? f.sideSlope.slice() :
      f.sideSlope ? [f.sideSlope.left ?? preset.sideSlope, f.sideSlope.right ?? preset.sideSlope] : [preset.sideSlope, preset.sideSlope];
  const depthMax = Math.max(...depths);
  const floorWidth = f.floorWidth ?? preset.floorWidth;
  // bank: a one-sided cut scarp with a lowered terrace. edge: an additive
  // terrace break / berm at a stand edge (crest raised, low side lowered).
  const bank = f.type === 'bank', berm = f.type === 'edge';
  // Bank/edge: the drawn line is the crest. The internal axis runs along the
  // terrace (low side) at the toe plus half the terrace.
  const lowSide = f.side === 'left' ? -1 : 1;
  const bankOffset = 0;
  return {
    id: f.id, type: f.type, centerline: f.centerline, depths, depthMax, slope, floorWidth, bank, berm, lowSide, bankOffset,
    width: f.width ?? null,
    meander: f.meander ?? preset.meander, roughness: f.roughness ?? preset.roughness, slumps: f.slumps ?? preset.slumps,
    sideGullies: f.sideGullies ?? preset.sideGullies, stream: f.stream ?? preset.stream, flow: f.flow ?? 'auto',
    seed: (f.seed ?? (hash(f.id.length, [...f.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261), worldSeed) * 2147483647)) | 0,
  };
}

// ---------------------------------------------------------------- geometry

// Centripetal Catmull-Rom through the control points, resampled uniformly by
// arc length. Returns points and the arc-length station of every control point.
export function smoothLine(controls, spacing) {
  const P = controls.map(p => [p[0], p[1]]);
  const dense = [P[0].slice()], controlAt = [0];
  const steps = 24;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] ?? [2 * P[i][0] - P[i + 1][0], 2 * P[i][1] - P[i + 1][1]];
    const p1 = P[i], p2 = P[i + 1];
    const p3 = P[i + 2] ?? [2 * P[i + 1][0] - P[i][0], 2 * P[i + 1][1] - P[i][1]];
    const knot = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    for (let k = 1; k <= steps; k++) {
      const t = t1 + (t2 - t1) * k / steps;
      const A1 = [0, 1].map(c => (t1 - t) / (t1 - t0) * p0[c] + (t - t0) / (t1 - t0) * p1[c]);
      const A2 = [0, 1].map(c => (t2 - t) / (t2 - t1) * p1[c] + (t - t1) / (t2 - t1) * p2[c]);
      const A3 = [0, 1].map(c => (t3 - t) / (t3 - t2) * p2[c] + (t - t2) / (t3 - t2) * p3[c]);
      const B1 = [0, 1].map(c => (t2 - t) / (t2 - t0) * A1[c] + (t - t0) / (t2 - t0) * A2[c]);
      const B2 = [0, 1].map(c => (t3 - t) / (t3 - t1) * A2[c] + (t - t1) / (t3 - t1) * A3[c]);
      dense.push([0, 1].map(c => (t2 - t) / (t2 - t1) * B1[c] + (t - t1) / (t2 - t1) * B2[c]));
    }
    controlAt.push(dense.length - 1);
  }
  const arc = [0];
  for (let i = 1; i < dense.length; i++) arc.push(arc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const length = arc.at(-1);
  const n = Math.max(2, Math.ceil(length / spacing) + 1);
  const points = [];
  let j = 1;
  for (let i = 0; i < n; i++) {
    const s = length * i / (n - 1);
    while (j < arc.length - 1 && arc[j] < s) j++;
    const t = (s - arc[j - 1]) / Math.max(1e-9, arc[j] - arc[j - 1]);
    points.push([lerp(dense[j - 1][0], dense[j][0], t), lerp(dense[j - 1][1], dense[j][1], t)]);
  }
  return {points, length, controls: controlAt.map(k => arc[k])};
}

function tangents(points) {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  });
}

// Signed curvature (1/m) smoothed over a few metres.
function curvatures(points, spacing) {
  const tan = tangents(points), n = points.length, raw = new Float64Array(n), out = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const a = tan[i - 1], b = tan[i + 1];
    raw[i] = (a[0] * b[1] - a[1] * b[0]) / (2 * spacing);
  }
  const w = Math.max(1, Math.round(3 / spacing));
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = -w; k <= w; k++) { const j = i + k; if (j < 0 || j >= n) continue; const g = 1 - Math.abs(k) / (w + 1); s += g * raw[j]; c += g; }
    out[i] = s / c;
  }
  return out;
}

// Pool-adjacent-violators: the non-increasing sequence nearest to y (L2).
function isotonicDecreasing(y) {
  const blocks = [];
  for (let i = 0; i < y.length; i++) {
    blocks.push({sum: y[i], n: 1});
    while (blocks.length > 1) {
      const b = blocks.at(-1), a = blocks.at(-2);
      if (a.sum / a.n >= b.sum / b.n) break;
      a.sum += b.sum; a.n += b.n; blocks.pop();
    }
  }
  const out = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.sum / b.n);
  return out;
}

export function nearestOnLine(points, x, z) {
  let best = {d: Infinity, i: 0, t: 0, p: points[0]};
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dx = b[0] - a[0], dz = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = {d, i: i - 1, t, p: [px, pz]};
  }
  return best;
}

// The concave toe meets the steep face; above the rim it keeps rising and the
// smooth minimum with the ground forms the rounded convex shoulder.
function wallRise(u, t, toe) {
  if (u <= 0) return 0;
  if (u < toe) return t * u * u / (2 * toe);
  return t * (u - toe * 0.5);
}
function wallSlopeAt(u, t, toe) {
  if (u <= 0) return 0;
  return u < toe ? t * u / toe : t;
}

const SPACING = 0.6;
const rillDepth = (depth, roughness) => roughness * clamp(0.11 * depth, 0, 0.4);

// Build one landform's sampled axis: points, stations, floor elevations and
// per-sample side parameters. parentOf resolves joins to already-built axes.
function buildAxis(r, baseHeight, joins) {
  const {points: line0, length, controls} = smoothLine(r.centerline, SPACING * 0.5);
  // Depth along the line from the per-control-point depths.
  const depthAt = s => {
    if (s <= 0) return r.depths[0];
    for (let i = 1; i < controls.length; i++) if (s <= controls[i]) {
      const t = (s - controls[i - 1]) / Math.max(1e-6, controls[i] - controls[i - 1]);
      const u = t * t * (3 - 2 * t);
      return lerp(r.depths[i - 1], r.depths[i], u);
    }
    return r.depths.at(-1);
  };
  const tan0 = tangents(line0);
  const meanderAmp = r.meander * (r.floorWidth * 0.5 + r.depthMax * 0.6 + 0.4);
  const joinedStart = !!joins.start, joinedEnd = !!joins.end;
  const fadeEnds = s => (joinedStart ? smooth(0, 6, s) : smooth(0, 2.5, s)) * (joinedEnd ? smooth(0, 6, length - s) : smooth(0, 2.5, length - s));
  // Meander and (bank/edge) axis offset to the terrace.
  const shifted = line0.map((p, i) => {
    const s = length * i / (line0.length - 1);
    const wave = meanderAmp ? meanderAmp * (2 * (0.65 * noise1(s / 11 + 0.3, r.seed + 11) + 0.35 * noise1(s / 4.3, r.seed + 13)) - 1) * fadeEnds(s) : 0;
    const off = wave + r.bankOffset * r.lowSide;
    const [tx, tz] = tan0[i];
    // Left normal is (-tz, tx); positive offset = right side = (tz, -tx).
    return [p[0] + tz * off, p[1] - tx * off];
  });
  // Joined ends snap to the parent's axis so the floors merge.
  for (const [end, parent] of [['start', joins.start], ['end', joins.end]]) {
    if (!parent) continue;
    const q = end === 'start' ? shifted[0] : shifted.at(-1);
    const hit = nearestOnLine(parent.points, q[0], q[1]);
    const delta = [hit.p[0] - q[0], hit.p[1] - q[1]];
    const reach = Math.min(length * 0.5, 4 + Math.hypot(...delta));
    for (let i = 0; i < shifted.length; i++) {
      const s = length * i / (shifted.length - 1);
      const w = 1 - smooth(0, reach, end === 'start' ? s : length - s);
      shifted[i][0] += delta[0] * w; shifted[i][1] += delta[1] * w;
    }
  }
  // Uniform resample of the shifted axis.
  const arc = [0];
  for (let i = 1; i < shifted.length; i++) arc.push(arc[i - 1] + Math.hypot(shifted[i][0] - shifted[i - 1][0], shifted[i][1] - shifted[i - 1][1]));
  const L = arc.at(-1), n = Math.max(2, Math.ceil(L / SPACING) + 1);
  const points = [], stations = [], src = [];
  let j = 1;
  for (let i = 0; i < n; i++) {
    const s = L * i / (n - 1);
    while (j < arc.length - 1 && arc[j] < s) j++;
    const t = (s - arc[j - 1]) / Math.max(1e-9, arc[j] - arc[j - 1]);
    points.push([lerp(shifted[j - 1][0], shifted[j][0], t), lerp(shifted[j - 1][1], shifted[j][1], t)]);
    stations.push(s);
    src.push(length * ((j - 1 + t) / (shifted.length - 1)));
  }
  const kappa = curvatures(points, L / (n - 1));
  // Flow: the mouth is the joined end, else the lower end (or as authored).
  const h0 = points.map(p => baseHeight(p[0], p[1]));
  let forward;
  if (r.flow === 'forward') forward = true;
  else if (r.flow === 'reverse') forward = false;
  else if (joinedEnd !== joinedStart) forward = joinedEnd;
  else forward = h0.at(-1) - depthAt(length) <= h0[0] - depthAt(0);
  if (r.bank || r.berm) forward = true;
  // Raw floor: original ground minus depth; free heads taper to a short
  // amphitheatre headcut, free mouths open out onto the ground.
  const depth = src.map(s => depthAt(s));
  const mouthIsEnd = forward;
  for (let i = 0; i < n; i++) {
    const s = stations[i];
    const fromHead = mouthIsEnd ? s : L - s, fromMouth = mouthIsEnd ? L - s : s;
    const headJoined = mouthIsEnd ? joinedStart : joinedEnd, mouthJoined = mouthIsEnd ? joinedEnd : joinedStart;
    const d = depth[i];
    if (r.berm) {
      depth[i] *= smooth(0, 3 + 2 * d, s) * smooth(0, 3 + 2 * d, L - s);
    } else if (!r.bank) {
      if (!headJoined) depth[i] *= r.headTaper ? smooth(0, 0.6 * L, fromHead) : 0.35 + 0.65 * smooth(0, 0.6 + 0.9 * d, fromHead);
      if (!mouthJoined) depth[i] *= smooth(0, 1.5 + 3.5 * d, fromMouth) * 0.9 + 0.1 * smooth(0, 0.6, fromMouth);
    } else {
      depth[i] *= smooth(0, 1 + 2.5 * d, s) * smooth(0, 1 + 2.5 * d, L - s);
    }
  }
  if (r.berm) return {points, stations, length: L, floor: h0.slice(), h0, carve: depth.slice(), kappa, forward, depth};
  let floor = h0.map((h, i) => h - depth[i]);
  // Tributary mouths grade into the parent floor (a small lip, no hanging step).
  for (const [end, parent] of [['start', joins.start], ['end', joins.end]]) {
    if (!parent) continue;
    const q = end === 'start' ? points[0] : points.at(-1);
    const target = parent.floorAt(q[0], q[1]) + 0.03;
    const reach = Math.min(L * 0.6, 2 + 3 * r.depthMax);
    for (let i = 0; i < n; i++) {
      const s = end === 'start' ? stations[i] : L - stations[i];
      const w = 1 - smooth(0, reach, s);
      floor[i] = lerp(floor[i], target, w);
    }
  }
  if (!r.bank) {
    // Monotone downhill toward the mouth with a minimum grade and small
    // knickpoint steps (riffles) every few metres.
    const order = mouthIsEnd ? [...floor.keys()] : [...floor.keys()].reverse();
    const grade = 0.006;
    const rand = rng(r.seed + 77);
    const steps = new Float64Array(n);
    let cum = 0, next = 3 + 7 * rand();
    for (let k = 0; k < n; k++) {
      const s = k * L / (n - 1);
      if (s > next) { cum += 0.04 + 0.12 * rand() * Math.min(1, r.depthMax); next = s + 4 + 9 * rand(); }
      steps[k] = cum;
    }
    // Smooth each step over ~0.5 m.
    const soft = Float64Array.from(steps, (_, k) => {
      let a = 0, c = 0;
      for (let q = -1; q <= 1; q++) { const m = clamp(k + q, 0, n - 1); a += steps[m]; c++; }
      return a / c;
    });
    const y = order.map((i, k) => floor[i] + grade * k * (L / (n - 1)) + soft[k]);
    const iso = isotonicDecreasing(y);
    const out = new Float64Array(n);
    order.forEach((i, k) => { out[i] = iso[k] - grade * k * (L / (n - 1)) - soft[k]; });
    floor = Array.from(out);
  } else {
    // A terrace follows the ground: smooth its elevation along the line.
    const w = Math.max(1, Math.round(4 / (L / (n - 1))));
    floor = floor.map((_, i) => { let a = 0, c = 0; for (let k = -w; k <= w; k++) { const m = clamp(i + k, 0, n - 1); a += floor[m]; c++; } return a / c; });
    // Keep the end taper exact after smoothing (no cut at the drawn ends).
    floor = floor.map((f, i) => h0[i] - Math.max(0, h0[i] - f) * smooth(0, 1 + 2.5 * r.depthMax, stations[i]) * smooth(0, 1 + 2.5 * r.depthMax, L - stations[i]));
  }
  // Effective depth after grading (for materials and inspection).
  const carve = floor.map((f, i) => h0[i] - f);
  return {points, stations, length: L, floor, h0, carve, kappa, forward, depth};
}

// Plan all landforms of a document on the base height (without landforms).
// Returns null when nothing is enabled.
export function planLandforms(specs, baseHeight, {seed = 1729, road = null, protectedRoot = null, undercuts = true, bankErosion = true, bankRelief = true} = {}) {
  const enabled = (specs ?? []).filter(f => f.enabled !== false);
  if (!enabled.length) return null;
  const resolved = enabled.map(f => resolveLandform(f, seed));
  // Joins: an endpoint on another landform's (raw) centerline.
  const raw = resolved.map(r => smoothLine(r.centerline, 0.5).points);
  const parentIds = resolved.map(() => ({start: null, end: null}));
  for (const [i, r] of resolved.entries()) {
    if (r.bank || r.berm) continue;
    for (const end of ['start', 'end']) {
      const q = end === 'start' ? r.centerline[0] : r.centerline.at(-1);
      let best = null;
      for (const [j, other] of resolved.entries()) {
        if (j === i || other.bank || other.berm) continue;
        const hit = nearestOnLine(raw[j], q[0], q[1]);
        if (hit.d <= JOIN_SNAP && (!best || hit.d < best.d)) best = {j, d: hit.d};
      }
      if (best) parentIds[i][end] = best.j;
    }
  }
  // Order parents before children; drop joins that would form a cycle.
  const order = [], state = new Map();
  const visit = i => {
    if (state.get(i) === 2) return true;
    if (state.get(i) === 1) return false;
    state.set(i, 1);
    for (const end of ['start', 'end']) {
      const p = parentIds[i][end];
      if (p !== null && !visit(p)) parentIds[i][end] = null;
    }
    state.set(i, 2); order.push(i); return true;
  };
  for (let i = 0; i < resolved.length; i++) visit(i);

  const forms = new Array(resolved.length);
  for (const i of order) {
    const r = resolved[i];
    const joins = {start: parentIds[i].start !== null ? forms[parentIds[i].start] : null, end: parentIds[i].end !== null ? forms[parentIds[i].end] : null};
    forms[i] = makeForm(r, baseHeight, joins, null);
    forms[i].joins = {start: joins.start?.id ?? null, end: joins.end?.id ?? null};
  }
  // Side gullies: short seeded notches down the walls, joined to their parent.
  const children = [];
  for (const form of forms) {
    const r = form.r;
    if (!(r.sideGullies > 0) || r.bank || r.berm || form.axis.length < 8) continue;
    const rand = rng(r.seed + 401);
    const {points, stations, length} = form.axis;
    const tan = tangents(points);
    const count = Math.round(r.sideGullies * length / 14 * (0.7 + 0.6 * rand()));
    for (let k = 0; k < count; k++) {
      const s = length * (0.12 + 0.76 * (k + rand()) / Math.max(1, count));
      const i = clamp(Math.round(s / length * (points.length - 1)), 1, points.length - 2);
      const local = form.sampleAxis(i);
      if (local.carve < 0.7) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const [tx, tz] = tan[i];
      // Point the notch head upslope and a little upstream.
      const up = (form.axis.forward ? -1 : 1) * (0.25 + 0.35 * rand());
      let nx = side * tz + up * tx, nz = -side * tx + up * tz;
      const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
      const wallRun = local.floorHalf[side > 0 ? 1 : 0] + local.carve / local.t[side > 0 ? 1 : 0];
      const len = wallRun + 0.8 + 2.6 * rand() * Math.min(1, local.carve / 2);
      const p0 = points[i];
      // A curved notch: the head swings a little, the mouth meets the axis.
      const bendA = (rand() - 0.5) * 0.5 * len, bendB = (rand() - 0.5) * 0.3 * len;
      const head = [p0[0] + nx * len + tx * bendA, p0[1] + nz * len + tz * bendA];
      const mid = [p0[0] + nx * len * 0.55 + tx * bendB, p0[1] + nz * len * 0.55 + tz * bendB];
      const d = clamp(0.3 + 0.25 * rand() * Math.min(1, local.carve / 2.5), 0.3, 0.6);
      const cr = resolveLandform({id: form.id + '~g' + k, type: 'gully', centerline: [head, mid, [p0[0], p0[1]]], depth: [0.3, d, d],
        floorWidth: 0, sideSlope: 34 + 8 * rand(), meander: 0.15, roughness: 0.35, slumps: 0, sideGullies: 0, seed: (r.seed + 1009 * (k + 1)) | 0}, seed);
      cr.headTaper = true;
      const child = makeForm(cr, baseHeight, {start: null, end: form}, form);
      child.joins = {start: null, end: form.id};
      child.generated = true;
      children.push(child);
    }
  }
  const all = forms.concat(children);
  return assembleField(all, {road, specs: enabled, baseHeight, protectedRoot, undercuts, bankErosion, bankRelief});
}

function makeForm(r, baseHeight, joins, parent) {
  const axis = buildAxis(r, baseHeight, joins);
  const {points, floor, kappa, carve} = axis;
  const n = points.length;
  const rand = rng(r.seed + 211);
  // Side parameters per sample: floor half widths and wall slope (tan) on
  // the left [0] and right [1], with the outer bend steeper and the floor
  // shifted toward it; variable width along the path.
  const tBase = r.slope.map(a => Math.tan(a * Math.PI / 180));
  const floorHalf = [], t = [], toe = [];
  for (let i = 0; i < n; i++) {
    const s = axis.stations[i];
    const widthVar = 1 + r.roughness * 0.7 * (2 * noise1(s / 9 + 3.1, r.seed + 31) - 1);
    const floorWidth = r.width && !(r.bank || r.berm) ? Math.min(r.floorWidth, r.width * 0.8) : r.floorWidth;
    const fh = floorWidth * 0.5 * widthVar;
    // Positive kappa turns left: the right bank is the outer (cut) bank.
    const bend = clamp(kappa[i] * (fh + 2 + carve[i]), -1, 1);
    const outerR = Math.max(0, bend), outerL = Math.max(0, -bend);
    let tl = tBase[0] * (1 + 0.45 * outerL - 0.35 * outerR), tr = tBase[1] * (1 + 0.45 * outerR - 0.35 * outerL);
    const dep = Math.max(0.02, carve[i]);
    const toeFraction = r.floorWidth > 0.8 ? 0.45 : 0.18;
    if (r.width) {
      // Width owns the nominal rim positions. Side slopes set their asymmetry.
      // Account for the rounded toe's half-run before the linear face begins.
      const oneSided = r.bank || r.berm;
      const run = oneSided ? dep / (r.lowSide > 0 ? tr : tl) :
        dep * (1 + toeFraction / 2) * (1 / tl + 1 / tr);
      const available = oneSided ? r.width : Math.max(0.12, r.width * widthVar - 2 * fh);
      const scale = run / available;
      tl *= scale; tr *= scale;
    }
    t.push([clamp(tl, 0.03, 6), clamp(tr, 0.03, 6)]);
    const shift = bend * fh * 0.35;
    floorHalf.push([Math.max(0.04, fh + shift), Math.max(0.04, fh - shift)]);
    toe.push([0, 1].map(k => clamp(toeFraction * dep / t[i][k], 0.08, 2.5)));
  }
  const rimK = carve.map(c => clamp(0.25 + 0.22 * Math.max(0.3, c), 0.18, r.bank ? 1.6 : 2.2));
  // Slumps: debris lobes at the toe and a retreated scarp above.
  const slumps = [];
  const nSlumps = Math.round(r.slumps * axis.length / 11 * (0.6 + 0.8 * rand()));
  for (let k = 0; k < nSlumps; k++) {
    const s = axis.length * (0.1 + 0.8 * rand());
    const i = clamp(Math.round(s / axis.length * (n - 1)), 0, n - 1);
    if (carve[i] < 0.45) continue;
    const side = r.bank ? (r.lowSide > 0 ? 0 : 1) : (rand() < 0.5 ? 0 : 1);
    slumps.push({s, side, half: 1.2 + 2.4 * rand() * Math.min(1.4, carve[i] / 2), amp: 0.25 + 0.4 * rand()});
  }
  // Bare windows follow the recently failed headwalls and undercut outer
  // bends. Intervening metres can retain litter and a rooted humus cover.
  const erosion = axis.stations.map((station, i) => [0,1].map(side => {
    const worldSeed = r.seed + side * 197;
    const bend = clamp((side ? 1 : -1) * kappa[i] * (2 + carve[i] + floorHalf[i][side]), 0, 1);
    let slip = 0;
    for (const slump of slumps) {
      if (slump.side === side) slip = Math.max(slip, bump((station - slump.s) / slump.half));
    }
    return .66 * noise1(station / 8.3, worldSeed + 571) + .21 * noise1(station / 3.4, worldSeed + 579) +
      .30 * bend + .39 * slip;
  }));
  const stream = r.stream;
  const form = {id: r.id, r, axis, floorHalf, t, toe, rimK, slumps, erosion, stream, parent: parent?.id ?? null};
  form.sampleAxis = i => ({carve: carve[i], floorHalf: floorHalf[i], t: t[i], toe: toe[i], floor: floor[i]});
  form.floorAt = (x, z) => {
    const hit = nearestOnLine(points, x, z);
    return lerp(floor[hit.i], floor[hit.i + 1], hit.t);
  };
  form.points = points;
  return form;
}

// ---------------------------------------------------------------- the field

function assembleField(forms, {road, specs, baseHeight, protectedRoot, undercuts, bankErosion, bankRelief}) {
  // Segment arrays.
  const segs = [];
  for (const [fi, f] of forms.entries()) {
    const {points, stations, floor} = f.axis;
    // Lateral reach per sample: the wall run up to the highest nearby
    // ground plus the shoulder, slump retreat and roughness.
    const local = points.map((_, i) => {
      if (f.r.berm) return bermReach(Math.max(f.axis.carve[i], 0.1), Math.min(f.t[i][0], f.t[i][1]), f.r.floorWidth);
      if (f.r.bank) return bankReach(Math.max(f.axis.carve[i], 0.1), Math.min(f.t[i][0], f.t[i][1]), f.r.floorWidth) + f.rimK[i];
      const c = Math.max(f.axis.carve[i], 0.2) + f.rimK[i] + 0.5;
      return Math.max(f.floorHalf[i][0] + c / f.t[i][0], f.floorHalf[i][1] + c / f.t[i][1]) + f.rimK[i] + 1.0;
    });
    f.reach = Math.max(...local);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1e-6;
      segs.push({f: fi, i, ax: a[0], az: a[1], dx: dx / len, dz: dz / len, len, s0: stations[i - 1], f0: floor[i - 1], f1: floor[i],
        reach: Math.max(local[Math.max(0, i - 3)], local[i - 1], local[i], local[Math.min(points.length - 1, i + 2)])});
      segs.at(-1).reach2 = segs.at(-1).reach ** 2;
      segs.at(-1).first = i === 1; segs.at(-1).last = i === points.length - 1;
    }
  }
  // Bucket grid (3 m) of segments whose capsule reaches the cell.
  const cell = 3;
  const buckets = new Map();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [k, s] of segs.entries()) {
    const R = s.reach;
    const x0 = Math.min(s.ax, s.ax + s.dx * s.len) - R, x1 = Math.max(s.ax, s.ax + s.dx * s.len) + R;
    const z0 = Math.min(s.az, s.az + s.dz * s.len) - R, z1 = Math.max(s.az, s.az + s.dz * s.len) + R;
    minX = Math.min(minX, x0); maxX = Math.max(maxX, x1); minZ = Math.min(minZ, z0); maxZ = Math.max(maxZ, z1);
    for (let ix = Math.floor(x0 / cell); ix <= Math.floor(x1 / cell); ix++) for (let iz = Math.floor(z0 / cell); iz <= Math.floor(z1 / cell); iz++) {
      const key = ix * 73856093 ^ iz * 19349663;
      let list = buckets.get(key);
      if (!list) buckets.set(key, list = []);
      list.push(k);
    }
  }
  const bounds = {minX, maxX, minZ, maxZ};
  const cellOf = (x, z) => buckets.get(Math.floor(x / cell) * 73856093 ^ Math.floor(z / cell) * 19349663);

  // Evaluate the valley surface V (absolute elevation) of every landform at
  // (x,z). Within one landform the cut is the minimum over its segments;
  // landforms combine with a small fillet at confluences.
  // One-entry memo: apply/material/refinement query the same point in turn.
  let memoX = NaN, memoZ = NaN, memo = null;
  function valley(x, z) {
    if (x === memoX && z === memoZ) return memo;
    memoX = x; memoZ = z;
    return memo = evaluate(x, z);
  }
  // Per form: the true distance to its axis polyline, a soft-min station
  // (continuous across bends and segment joints) and the signed lateral
  // offset of the nearest segment. The profile is evaluated once at that
  // station, so no segment's floor reaches past its ends.
  const TAU_S = 0.35;
  const accM = new Float64Array(forms.length), accS = new Float64Array(forms.length), accSS = new Float64Array(forms.length), accLat = new Float64Array(forms.length), accOver = new Float64Array(forms.length), accRef = new Float64Array(forms.length);
  const touched = [];
  accM.fill(-1);
  const interp = (arr, q) => { const i = Math.min(arr.length - 2, Math.max(0, Math.floor(q))), t = clamp(q - i, 0, 1); return lerp(arr[i], arr[i + 1], t); };
  const interpSide = (arr, q, k) => { const i = Math.min(arr.length - 2, Math.max(0, Math.floor(q))), t = clamp(q - i, 0, 1); return lerp(arr[i][k], arr[i + 1][k], t); };
  function evaluate(x, z) {
    const list = cellOf(x, z);
    if (!list) return null;
    touched.length = 0;
    // Pass 1: nearest distance per form (squared, no allocation).
    for (let n = 0; n < list.length; n++) {
      const s = segs[list[n]];
      const px = x - s.ax, pz = z - s.az;
      let along = px * s.dx + pz * s.dz;
      along = along < 0 ? 0 : along > s.len ? s.len : along;
      const cx = px - s.dx * along, cz = pz - s.dz * along;
      const d2 = cx * cx + cz * cz;
      if (d2 > s.reach2) continue;
      const fi = s.f;
      if (accS[fi] === 0) { touched.push(fi); accS[fi] = 1; accM[fi] = d2; }
      else if (d2 < accM[fi]) accM[fi] = d2;
    }
    if (!touched.length) return null;
    for (const fi of touched) { accM[fi] = Math.sqrt(accM[fi]); accS[fi] = 0; accSS[fi] = 0; accLat[fi] = 0; accOver[fi] = 0; accRef[fi] = Infinity; }
    // Pass 2: soft-min station over segments near the nearest distance.
    for (let n = 0; n < list.length; n++) {
      const s = segs[list[n]];
      const fi = s.f, m = accM[fi];
      if (!(m >= 0) || m > s.reach) continue;
      const px = x - s.ax, pz = z - s.az;
      const along = px * s.dx + pz * s.dz;
      const tt = along < 0 ? 0 : along > s.len ? s.len : along;
      const cx = px - s.dx * tt, cz = pz - s.dz * tt;
      const dist = Math.sqrt(cx * cx + cz * cz);
      const over = along < 0 ? -along : along > s.len ? along - s.len : 0;
      // Past a free end of the whole line there is no competing segment.
      const endCap = (along < 0 && s.first) || (along > s.len && s.last);
      const a = (dist - m) / TAU_S + (endCap ? 0 : over / 0.12);
      if (dist === m) { accLat[fi] = s.dx * pz - s.dz * px; accOver[fi] = endCap ? over : 0; }
      // Log-sum-exp relative to the best weight so far.
      if (a < accRef[fi]) {
        if (accS[fi] > 0) { const k = Math.exp(a - accRef[fi]); accS[fi] *= k; accSS[fi] *= k; }
        accRef[fi] = a;
      }
      const ra = a - accRef[fi];
      if (ra > 9) continue;
      const w = Math.exp(-ra);
      accS[fi] += w; accSS[fi] += w * (s.s0 + tt);
    }
    for (const fi of touched) if (!(accS[fi] > 0)) { accS[fi] = 1; accSS[fi] = 0; }

    const rough1 = noise2(x * 0.9, z * 0.9, 501), rough2 = noise2(x * 2.3 + 7.1, z * 2.3, 503), rough3 = noise2(x * 0.35, z * 0.35, 509);
    let V = Infinity, rimK = 0, best = -1, bestInfo = null, E = 0, edge = null;
    for (const fi of touched) {
      const f = forms[fi];
      const dist = accM[fi], st = accSS[fi] / accS[fi], lat = accLat[fi];
      accS[fi] = 0; accM[fi] = -1;
      const ax = f.axis, h = ax.length / (ax.points.length - 1), q = st / h;
      if (f.r.berm) {
        // Terrace break: a rounded crest raised on the stand side, a scarp,
        // a lowered terrace and a long gentle return. l > 0 on the low side.
        const D = interp(ax.carve, q) * (1 + f.r.roughness * 0.6 * (noise1(st / 7 + 1.3, f.r.seed + 41) - 0.5));
        if (D <= 0.002) continue;
        const l = (accOver[fi] > 0 ? -lat : lat < 0 ? dist : -dist) * f.r.lowSide;
        const tw = interpSide(f.t, q, f.r.lowSide > 0 ? 1 : 0);
        const sw = D / tw, T = f.r.floorWidth, W1 = 4 + 2 * D, W2 = 10 + 6 * D;
        const up = 0.45 * D, down = D - up;
        let e;
        if (l < 0) e = up * smooth(-W1, 0, l);
        else if (l < sw) e = up - D * smooth(0, sw, l);
        else if (l < sw + T) e = -down;
        else e = -down * (1 - smooth(sw + T, sw + T + W2, l));
        e += 0.05 * D * (rough1 - 0.5) * bump(l / 2.2);
        E += e;
        if (!edge || Math.abs(e) > Math.abs(edge.e)) edge = {form: f, l, sw, T, D, e, st, slope: l >= 0 && l < sw ? 1.5 * D / sw * 4 * smooth(0, sw, l) * (1 - smooth(0, sw, l)) : 0};
        continue;
      }
      let v, info;
      if (f.r.bank) {
        // One-sided bank around its drawn crest: the wall falls to the low
        // side (l > 0), a lowered terrace, then a long gentle return.
        const l = (accOver[fi] > 0 ? -lat : lat < 0 ? dist : -dist) * f.r.lowSide;
        const D = interp(ax.carve, q), floor = interp(ax.floor, q), k = interp(f.rimK, q);
        const tw = interpSide(f.t, q, f.r.lowSide > 0 ? 1 : 0);
        const toe = clamp(0.4 * D / tw, 0.15, 2);
        const wob = f.r.roughness * (noise1(st / 8 + 2.1, f.r.seed + 51) - 0.5);
        const sw = D / tw * (1 + 0.3 * wob), T = f.r.floorWidth * (1 + 0.5 * wob);
        let u = sw - l;
        let lobe = 0;
        for (const sl of f.slumps) {
          const g = bump((st - sl.s) / sl.half);
          if (!g) continue;
          u -= sl.amp * 0.8 * g * smooth(0.35 * sw, sw + 0.3, u);
          lobe += sl.amp * D * 0.38 * g * bump((u - 0.15 * sw) / (0.55 * sw + 0.4));
        }
        const rough = f.r.roughness * (0.07 + 0.06 * Math.min(D, 3)) * ((rough1 - 0.5) * 1.6 + (rough2 - 0.5) * 0.7 + (rough3 - 0.5) * 1.2);
        v = floor + wallRise(u, tw, toe) + rough * smooth(0, toe + 0.25, u) * tw + lobe;
        const beyond = l - sw - T;
        if (beyond > 0) v += wallRise(beyond, BANK_RETURN, 3);
        // Past the drawn ends the bank closes: its terrace must not fan out
        // radially at the end's elevation.
        v += 0.7 * accOver[fi];
        info = {u, side: f.r.lowSide > 0 ? 0 : 1, tw, toe, fh: T, carve: D, st, dist, k, lobe, lat, l};
      } else {
      // Right side (negative lateral) weight; both sides blend near the
      // axis and on the extended axis beyond the ends.
      const fhL = interpSide(f.floorHalf, q, 0), fhR = interpSide(f.floorHalf, q, 1);
      const a = 0.5 * Math.min(fhL, fhR) + 0.3;
      const wr = smooth(-a, a, -lat);
      const fh = lerp(fhL, fhR, wr);
      const tw = lerp(interpSide(f.t, q, 0), interpSide(f.t, q, 1), wr);
      const toe = lerp(interpSide(f.toe, q, 0), interpSide(f.toe, q, 1), wr);
      const carve = interp(ax.carve, q);
      const floor = interp(ax.floor, q);
      const k = interp(f.rimK, q);
      let u = dist - fh;
      // Slump scarps retreat the upper wall; lobes bulge from the toe.
      let lobe = 0;
      const run = carve / tw;
      for (const sl of f.slumps) {
        const g = bump((st - sl.s) / sl.half) * (sl.side ? wr : 1 - wr);
        if (!g) continue;
        u -= sl.amp * 0.8 * g * smooth(0.35 * run, run + 0.3, u);
        // The moving mass deposits on the lower face and tapers into the bed.
        lobe += sl.amp * carve * 0.48 * g * bump((u - 0.24 * run) / (0.62 * run + 0.4)) *
          smooth(-0.15 * fh, toe * 0.5, u);
      }
      // Wall roughness: rills and ribs on the face, none on the floor.
      const rough = f.r.roughness * (0.07 + 0.06 * Math.min(carve, 3)) * ((rough1 - 0.5) * 1.6 + (rough2 - 0.5) * 0.7 + (rough3 - 0.5) * 1.2);
      const face = smooth(0, toe + 0.25, u);
      // Runoff scars widen towards the toe. Indexing the rills by arc
      // length keeps them descending each wall around a bend.
      const wallLevel = clamp(u / Math.max(0.15, run), 0, 1);
      const scarStation = st + (wr - 0.5) * 2.4 * wallLevel;
      const scar = smooth(0.38, 0.8, noise1(scarStation / 2.3, f.r.seed + (wr > 0.5 ? 151 : 153)));
      const rill = rillDepth(carve, f.r.roughness) * scar * face * bump((wallLevel - 0.6) / 0.58);
      v = floor + wallRise(u, tw, toe) + rough * face * tw + lobe - rill;
      // A shallow dish on the floor; a meandering thalweg if the form runs water.
      if (u < 0) {
        const qq = dist / Math.max(0.05, fh);
        v -= 0.035 * Math.min(1, carve, fh) * (1 - qq * qq) ** 2;
      }
      if (f.stream) {
        const wob = Math.sin(st / 3.1 + f.r.seed) * 0.5 + 0.5 * (noise1(st / 5, f.r.seed + 3) - 0.5);
        const signed = lat >= 0 ? dist : -dist;
        const off = signed - wob * Math.max(0, fh - 0.35) * 0.8;
        v -= (0.08 + 0.05 * Math.min(1, carve)) * bump(off / 0.42);
      }
      info = {u, side: wr > 0.5 ? 1 : 0, tw, toe, fh, carve, st, dist, k, lobe, lat};
      }
      if (best < 0) { V = v; rimK = info.k; best = fi; bestInfo = info; continue; }
      // A saddle fillet is useful on the banks, but lowering two coincident
      // beds at a confluence excavates a sump that water must climb out of.
      const fillet = 0.02 + 0.43 * Math.min(smooth(0, 0.55, info.u), smooth(0, 0.55, bestInfo.u));
      const blend = clamp(0.5 + 0.5 * (V - v) / fillet, 0, 1);
      rimK = lerp(rimK, info.k, blend);
      if (v < V) { best = fi; bestInfo = info; }
      V = smin(V, v, fillet);
    }
    if (best < 0 && !edge && E === 0) return null;
    return best < 0 ? {V: Infinity, form: null, info: null, E, edge} : {V, k: rimK, form: forms[best], info: bestInfo, E, edge};
  }
  const rimKAt = (x, z) => valley(x, z)?.k ?? 0.3;
  // Road crossings: an embankment fill keeps the road at grade and slopes
  // into the cut (a culvert-like crossing). Reported in inspection.
  const crossings = [];
  if (road?.edgeDistanceAt) {
    for (const f of forms) {
      const {points, carve} = f.axis;
      let inside = false;
      for (let i = 0; i < points.length; i++) {
        const e = road.edgeDistanceAt(points[i][0], points[i][1]);
        if (e < 0.5 && carve[i] > 0.15) {
          if (!inside) crossings.push({landform: f.id, at: points[i].map(v => Math.round(v * 100) / 100), depth: Math.round(carve[i] * 100) / 100, kind: f.r.berm ? 'grade' : 'fill'});
          inside = true;
        } else inside = false;
      }
    }
  }
  const fills = !!road?.edgeDistanceAt;
  const FILL_T = 0.72, FILL_K = 0.35;

  function unprotectedHeight(x, z, h) {
    const d = valley(x, z);
    if (!d) return h;
    let y = h;
    if (d.form && d.V < h + d.k) {
      y = smin(h, d.V, d.k);
      if (fills) {
        const e = road.edgeDistanceAt(x, z);
        if (e < 12) y = smax(y, h - FILL_T * Math.max(0, e - 0.6), FILL_K);
        if (y > h) y = h;
      }
    }
    // Terrace breaks keep a road at grade across them.
    if (d.E) y += road?.edgeDistanceAt ? d.E * smooth(0.4, 3.5, road.edgeDistanceAt(x, z)) : d.E;
    return y;
  }
  // Protect fixed root plates using their measured discs. The protective
  // slope exists only beside discs whose original seat the cut intersects.
  const rootConflicts = new Set(), guards = [];
  let guardBox = null;
  for (const [cx, cz, radius] of protectedRoot?.discs ?? []) {
    if (cx+radius<minX || cx-radius>maxX || cz+radius<minZ || cz-radius>maxZ) continue;
    let disturbance = 0;
    for (let k=-1;k<16;k++) {
      const a=k*TAU/16, x=cx+(k<0 ? 0 : radius*Math.cos(a)), z=cz+(k<0 ? 0 : radius*Math.sin(a));
      const h=baseHeight(x,z), delta=Math.abs(unprotectedHeight(x,z,h)-h);
      if (delta < 0.00001) continue;
      const d=valley(x,z), form=d.form ?? d.edge.form;
      rootConflicts.add(form.parent ?? form.id);
      disturbance=Math.max(disturbance,delta);
    }
    if (!disturbance) continue;
    const feather=0.55+0.9*disturbance, r=radius+feather;
    guards.push([cx,cz,radius,feather]);
    if (!guardBox) guardBox={minX:cx-r,maxX:cx+r,minZ:cz-r,maxZ:cz+r};
    else {
      guardBox.minX=Math.min(guardBox.minX,cx-r); guardBox.maxX=Math.max(guardBox.maxX,cx+r);
      guardBox.minZ=Math.min(guardBox.minZ,cz-r); guardBox.maxZ=Math.max(guardBox.maxZ,cz+r);
    }
  }
  function rootWeight(x,z) {
    if (!guardBox || x<guardBox.minX || x>guardBox.maxX || z<guardBox.minZ || z>guardBox.maxZ) return 1;
    let weight=1;
    for (const [cx,cz,r,feather] of guards) weight=Math.min(weight,smooth(r+.04,r+feather,Math.hypot(x-cx,z-cz)));
    return weight;
  }
  const incisedReaches=[];
  function incoming(x,z,h) {
    const y=unprotectedHeight(x,z,h);
    if (!guardBox || y===h) return y;
    const weight=rootWeight(x,z);
    return weight===1 ? y : lerp(h,y,weight);
  }
  for(const spec of specs) {
    if(!spec.incision || spec.incision.forcing===0 || !bankErosion)continue;
    const form=forms.find(f=>f.id===spec.id);
    const settings={...spec.incision,end:Math.min(spec.incision.end,form.axis.length)};
    if(settings.end-settings.start<3)continue;
    incisedReaches.push(createIncision(form,settings,s=>section(form.id,s),
      (x,z)=>incoming(x,z,baseHeight(x,z))));
  }
  function incisionAt(x,z) {
    for(const reach of incisedReaches) {
      const hit=reach.sampleWorld(x,z);
      if(hit && hit.disturbance>0)return hit;
    }
    return null;
  }
  function apply(x,z,h) {
    const y=incoming(x,z,h);
    if(!incisedReaches.length)return y;
    const hit=incisionAt(x,z);
    if(!hit)return y;
    const roadWeight=fills?smooth(.8,2.4,road.edgeDistanceAt(x,z)):1;
    return y+hit.delta*roadWeight*rootWeight(x,z);
  }
  // Refinement: walls and shoulders need short edges to hold their shape.
  function edgeAt(x, z, margin = 0) {
    for(const reach of incisedReaches) {
      const p=reach.coordinates(x,z);
      if(p && Math.abs(p.lateral)<reach.halfWidth+margin) return .13;
    }
    const d = valley(x, z);
    if (!d) return Infinity;
    let edge = Infinity;
    if (d.edge) {
      const {l, sw, D} = d.edge;
      if (l > -1.6 - 0.6 * D - margin && l < sw + 1.4 + margin) edge = clamp(0.12 + 0.25 * sw, 0.23, 0.34);
    }
    if (!d.form) return edge;
    return Math.min(edge, cutEdge(d, margin));
  }
  function cutEdge(d, margin) {
    const {info, form} = d;
    const run = Math.max(0, info.carve / info.tw);
    // Flat terraces and their long colluvial return need far fewer vertices
    // than a stream thread or a rounded scarp lip.
    if (form.r.bank && info.u < -1 - margin) {
      const returnRun = -info.u - info.fh;
      if (returnRun > info.carve / BANK_RETURN + 3 + margin) return Infinity;
      return Math.abs(returnRun) < 2 + margin ? 0.65 : 1.15;
    }
    // Distance (horizontal) from the active band: floor edge .. rim + k.
    if (info.u > run + info.k * 1.3 + 0.35 + margin) return Infinity;
    if (info.u < -0.5 - margin) {
      // The floor: a thalweg needs the finer edge near its line.
      return d.form.stream && info.dist < 0.9 + margin ? 0.24 : 0.65;
    }
    const facePitch = 0.43 / Math.sqrt(1 + info.tw * info.tw);
    // Guarantee several samples across a narrow sharp gully and its shoulder.
    const toePitch = Math.max(0.14, 0.32 * run);
    return clamp(Math.min(facePitch, toePitch), 0.14, 0.43);
  }
  function sample(x,z,h) {
    const weight=guardBox ? rootWeight(x,z) : 1;
    if (weight===0) return null;
    let m=unprotectedMaterial(x,z,h);
    const hit=incisedReaches.length ? incisionAt(x,z) : null;
    if(hit) {
      const wall=hit.material==='wall',toe=hit.material==='toe',groove=hit.material==='groove';
      const exposure=hit.disturbance*(wall?Math.max(.85,hit.exposure):toe?.74:groove?.44:.2);
      m={...m,form:m?.form??'incision',carve:Math.max(m?.carve??0,-hit.delta),
        exposedSoil:Math.max(m?.exposedSoil??0,exposure),incision:wall || toe ? hit.disturbance : 0,
        wet:hit.moisture,rim:hit.material==='rim'?Math.max(.4,m?.rim??0):0,
        stream:groove?.24:0,toe:toe?1:0,slope:hit.slope,
        formDepth:Math.max(1,m?.formDepth??0,-hit.delta),horizonY:incoming(x,z,h)};
    }
    if (m && weight<1) {
      for (const channel of ['exposedSoil','wet','rim','toe','stream','slope']) m[channel]*=weight;
    }
    return m;
  }
  function unprotectedMaterial(x, z, h) {
    const d = valley(x, z);
    if (!d) return null;
    const cut = d.form ? cutSample(d, x, z, h) : null;
    if (!d.edge) return cut;
    const {l, sw, D, form, slope} = d.edge;
    const y = apply(x, z, h);
    const berm = {carve: h - y, exposedSoil: smooth(0.75, 1.3, slope) * 0.5, wet: 0, rim: 0.75 * bump(l / (1.3 + 0.3 * D)),
      toe: bump((l - sw) / 1.4) * 0.8, stream: 0, slope, form: form.id, u: l, formDepth: D};
    if (!cut) return berm;
    for (const k of ['exposedSoil', 'wet', 'rim', 'toe', 'stream', 'slope']) cut[k] = Math.max(cut[k], berm[k]);
    cut.carve = h - y;
    return cut;
  }
  function cutSample(d, x, z, h) {
    const {info, form} = d;
    const k = d.k;
    if (d.V >= h + k) {
      // Just outside the cut: the rim's moss shoulder reaches a little farther.
      const run = info.carve / info.tw;
      const near = 1 - smooth(run + k, run + k + 1.4, info.u);
      return near > 0 ? {carve: 0, exposedSoil: 0, wet: 0, rim: 0.55 * near, toe: 0, stream: 0, slope: 0, form: form.id, u: info.u, formDepth: info.carve} : null;
    }
    const y = apply(x, z, h) - (d.E || 0);
    const carve = h - y;
    const gap = h - d.V; // > 0 inside the cut
    // Shoulder: where the smooth minimum blends the ground into the wall.
    const rim = carve > 0 ? clamp(1 - Math.abs(gap) / k, 0, 1) : 0;
    const slope = wallSlopeAt(info.u, info.tw, info.toe) * (1 - rim * 0.6);
    const q = info.st * (form.axis.points.length - 1) / form.axis.length;
    const wallLevel = clamp(info.u * info.tw / Math.max(.15, info.carve), 0, 1);
    const erosion = interpSide(form.erosion, q, info.side);
    const activity = smooth(.40, .65, erosion + .16 * (noise2(x*.49, z*.49, form.r.seed + 893)-.5) + .07*wallLevel);
    const steepFace = smooth(.45, .95, slope) * smooth(.04, .22, carve) * (1 - smooth(.55, .95, rim));
    const exposedSoil = steepFace * (.04 + .96 * activity);
    const toe = info.carve > 0.3 ? bump((info.u - info.toe * 0.5) / (info.toe + 0.5)) * smooth(0.1, 0.4, info.carve) : 0;
    const floor = info.u < 0 ? smooth(0.15, 0.6, carve) : 0;
    let stream = 0;
    if (form.stream && info.u < 0) stream = smooth(0.1, 0.5, carve) * (1 - smooth(0.1, 0.5, info.dist / Math.max(0.3, info.fh)));
    const damp = form.r.bank ? 0.25 : 0.45 + 0.35 * Math.min(1, info.carve);
    return {carve, exposedSoil, wet: Math.max(floor * damp, stream), rim: Math.max(rim, .48 * steepFace * (1 - activity)), toe, stream, slope, form: form.id, u: info.u, formDepth: info.carve};
  }
  // Reservation: stems and root plates stay off the cut and its shoulder.
  function blocks(x, z, r, kind) {
    if(kind==='incision-root' && incisedReaches.some(reach=>reach.coordinates(x,z)))return false;
    const pts = [[x, z]];
    if (r > 0.05) for (let a = 0; a < 6; a++) pts.push([x + r * Math.cos(a * TAU / 6), z + r * Math.sin(a * TAU / 6)]);
    for (const [px, pz] of pts) {
      const d = valley(px, pz);
      if (!d) continue;
      const margin = kind === 'tree' || kind === 'root' ? 0.35 : kind === 'bush' ? 0.15 : 0;
      if (d.edge) {
        // The stand stops at the crest; shrubs and props avoid the scarp.
        const {l, sw, T} = d.edge;
        if (kind === 'tree' || kind === 'root') { if (l > -0.6 - margin && l < sw + T) return true; }
        else if (l > -0.3 && l < sw + 0.3) return true;
      }
      if (!d.form) continue;
      const run = d.info.carve / d.info.tw;
      // Props may rest on the floor and at the toe; not on the face.
      if (kind === 'prop' || kind === 'bush') {
        if (d.info.u > d.info.toe * 0.6 && d.info.u < run + d.info.k * 0.5 + margin) return true;
        continue;
      }
      if (d.info.u < run + d.info.k * 0.8 + margin && !(d.form.r.bank && d.info.u < -1.2)) return true;
    }
    return false;
  }
  // Where a cut drains: its mouth end, and whether the finished ground just
  // beyond it is low enough to let water out. A free mouth on flat ground
  // stays a closed basin (the floor never runs uphill): end the line at
  // lower ground, a bank or a joined channel to open it.
  function mouthOf(f) {
    const end = f.axis.forward ? 'end' : 'start';
    if (f.r.bank || f.r.berm) return {end, joined: false, closed: false, sill: 0};
    const pts = f.axis.points, p = end === 'end' ? pts.at(-1) : pts[0], q = end === 'end' ? pts.at(-2) : pts[1];
    const joined = !!f.joins?.[end];
    const floor = end === 'end' ? f.axis.floor.at(-1) : f.axis.floor[0];
    const dx = p[0] - q[0], dz = p[1] - q[1], dl = Math.hypot(dx, dz) || 1;
    let rim = Infinity;
    if (!joined && baseHeight) for (const ahead of [2, 4, 6]) {
      const x = p[0] + dx / dl * ahead, z = p[1] + dz / dl * ahead;
      rim = Math.min(rim, apply(x, z, baseHeight(x, z)));
    }
    const sill = joined ? 0 : Math.max(0, rim - floor);
    return {end, joined, closed: sill > 0.35, sill: Math.round(sill * 100) / 100};
  }
  const rows = forms.filter(f => !f.generated).map(f => {
    const carve = f.axis.carve.filter((_, i) => i > 0 && i < f.axis.carve.length - 1 && (!f.r.berm || f.axis.carve[i] > 0.05));
    if (!carve.length) carve.push(...f.axis.carve);
    const spec = specs.find(s => s.id === f.id);
    return {id: f.id, type: f.r.type, centerline: spec.centerline.map(p => p.slice()),
      ...(spec.incision?{incision:{...spec.incision}}:{}),
      ...(spec.undercuts ? {undercuts: spec.undercuts.map(c => ({...c}))} : {}),
      depthRange: [Math.round(Math.min(...carve) * 100) / 100, Math.round(Math.max(...carve) * 100) / 100],
      length: Math.round(f.axis.length * 100) / 100, ...(rootConflicts.has(f.id) ? {conflicts:[{kind:'protected-root',target:protectedRoot.id}]} : {}),
      joins: {...f.joins}, mouth: f.axis.forward ? 'end' : 'start', drainage: mouthOf(f),
      sideGullies: forms.filter(c => c.generated && c.parent === f.id).length, slumps: f.slumps.length};
  });
  // Adapt this host's surveyed wall into the terrain generator's local frame.
  // The straight frame covers one reach and fades back to the existing cut.
  const charts = [];
  if (undercuts) for (const spec of specs) for (const cut of spec.undercuts ?? []) {
    const f = forms.find(form => form.id === spec.id);
    if (!cut.projection || cut.station > f.axis.length) continue;
    if (bankErosion && cut.erosion?.substrate==='graded' && cut.erosion.forcing===0) continue;
    // A relief-faced incision owns its walls; an older fold chart inside it is superseded.
    const relief = bankRelief && bankErosion && spec.incision?.relief && spec.incision.forcing!==0 ? spec.incision : null;
    if (relief && cut.station > relief.start - 2 && cut.station < relief.end + 2) continue;
    const {at, normal} = section(f.id, cut.station);
    const i = Math.round(cut.station / f.axis.length * (f.points.length - 1));
    const singleBank = f.r.bank || f.r.berm;
    const sign = singleBank ? f.r.lowSide : cut.side === 'right' ? 1 : -1;
    const k = sign > 0 ? 1 : 0;
    const run = f.axis.carve[i] / f.t[i][k];
    const toeOffset = singleBank ? run + .6 : .6 * f.floorHalf[i][k];
    const width = singleBank ? toeOffset + .6 : f.floorHalf[i][k] + run + .5 * f.toe[i][k] + .7 - toeOffset;
    const direction = singleBank ? sign : -sign;
    const outward=normal.map(n=>n*direction);
    const tributaries=forms.filter(other=>other!==f && (other.parent===f.id || Object.values(other.joins??{}).includes(f.id)));
    // Project the incoming momentum of the resolved valley axis against the
    // bank. The upstream chord spans one channel-floor width and sees bends.
    function incoming(form,hit,fetch) {
      const flow=form.axis.forward?1:-1;
      const station=lerp(form.axis.stations[hit.i],form.axis.stations[hit.i+1],hit.t);
      const upstream=clamp(station-flow*fetch,0,form.axis.length);
      const st=form.axis.stations;
      let j=hit.i;
      while(j>0 && st[j]>upstream)j--;
      while(j<st.length-2 && st[j+1]<upstream)j++;
      const v=(upstream-st[j])/(st[j+1]-st[j]||1);
      const ux=lerp(form.points[j][0],form.points[j+1][0],v),uz=lerp(form.points[j][1],form.points[j+1][1],v);
      let dx=hit.p[0]-ux,dz=hit.p[1]-uz;
      if(Math.hypot(dx,dz)<1e-5){dx=flow*(form.points[hit.i+1][0]-form.points[hit.i][0]);dz=flow*(form.points[hit.i+1][1]-form.points[hit.i][1]);}
      const len=Math.hypot(dx,dz)||1;
      return [dx/len,dz/len];
    }
    function flowAt(x,z) {
      const hit=nearestOnLine(f.points,x,z);
      const floorWidth=lerp(f.floorHalf[hit.i][0]+f.floorHalf[hit.i][1],f.floorHalf[hit.i+1][0]+f.floorHalf[hit.i+1][1],hit.t);
      const v=incoming(f,hit,Math.max(.5,floorWidth));
      const bankward=-(v[0]*outward[0]+v[1]*outward[1]);
      let tributaryDistance=Infinity,tributaryBankward=0,tributaryId=null;
      for(const child of tributaries){
        const q=nearestOnLine(child.points,x,z);
        if(q.d>=tributaryDistance)continue;
        const t=incoming(child,q,Math.max(.5,floorWidth));
        tributaryDistance=q.d;tributaryId=child.id;
        tributaryBankward=-(t[0]*outward[0]+t[1]*outward[1]);
      }
      return {channelDistance:hit.d,channelWidth:floorWidth,bankward,
        alongFlow:-outward[1]*v[0]+outward[0]*v[1],
        signedOffset:-(x-hit.p[0])*outward[0]-(z-hit.p[1])*outward[1],
        outerCurvature:sign*lerp(f.axis.kappa[hit.i],f.axis.kappa[hit.i+1],hit.t),
        tributaryDistance,tributaryBankward,tributaryId};
    }
    charts.push(createCliffChart({id: f.id + '/' + cut.id,
      toe: [at[0] + normal[0] * sign * toeOffset, at[1] + normal[1] * sign * toeOffset],
      outward, width, length: cut.length, flowAt,
      thickness: cut.thickness, projection: cut.projection, seed: f.r.seed,
      erosion: bankErosion && ['ravine', 'gully'].includes(f.r.type) ? cut.erosion : null,
      eroded: f.r.type === 'ravine' || f.r.type === 'gully'}));
  }
  // Face-frame relief charts on incised walls (src/bankRelief.js).
  const reliefCharts = [];
  if (bankRelief) for (const reach of incisedReaches) {
    const spec = specs.find(s => s.id === reach.id);
    const relief = spec?.incision?.relief;
    if (!relief) continue;
    reliefCharts.push(createBankRelief(reach, {seed: spec.seed ?? 1, ...(typeof relief === 'object' ? relief : {})}));
  }
  const contributor = {
    id: 'landforms', kind: 'landform', order: 10, stage: 'base', bounds, retain: true, hasIncision:incisedReaches.length>0,
    ...(reliefCharts.length ? {reliefCharts} : {}),
    ...(charts.length ? {undercuts: charts} : {}),
    apply: (x, z, h) => apply(x, z, h),
    edgeAt: (x, z, margin) => edgeAt(x, z, margin),
    materialAt: (x, z, h) => sample(x, z, h),
    blocks,
    inspect: () => rows,
  };
  // Cross-sections for inspection and tests: centre-bed and both rims at a
  // station of a landform on the finished surface heightAt(x,z).
  function section(id, station, heightAt = null, {span = 15, step = 0.25} = {}) {
    const f = forms.find(g => g.id === id);
    if (!f) return null;
    const {points, stations} = f.axis;
    // Interpolated point and tangent at the station.
    const st = clamp(station, 0, f.axis.length);
    let i = 0;
    while (i < stations.length - 2 && stations[i + 1] < st) i++;
    const t = clamp((st - stations[i]) / Math.max(1e-9, stations[i + 1] - stations[i]), 0, 1);
    const at = [lerp(points[i][0], points[i + 1][0], t), lerp(points[i][1], points[i + 1][1], t)];
    const tx = points[i + 1][0] - points[i][0], tz = points[i + 1][1] - points[i][1], tl = Math.hypot(tx, tz) || 1;
    const normal = [tz / tl, -tx / tl]; // right of the flow-wise drawing direction
    const out = {id, station: st, at, normal, tangent: [tx / tl, tz / tl]};
    if (!heightAt) return out;
    const prof = [];
    for (let k = -Math.round(span / step); k <= Math.round(span / step); k++) {
      const o = k * step;
      prof.push([o, heightAt(at[0] + normal[0] * o, at[1] + normal[1] * o)]);
    }
    const bedAt = prof.reduce((m, q) => (Math.abs(q[0]) < span * 0.6 && q[1] < m[1] ? q : m), [0, Infinity]);
    const bed = bedAt[1];
    const left = Math.max(...prof.filter(q => q[0] < bedAt[0]).map(q => q[1]));
    const right = Math.max(...prof.filter(q => q[0] > bedAt[0]).map(q => q[1]));
    // Top width: where each side regains 90% of its depth.
    const reach = (sgn, top) => { const lim = bed + 0.9 * (top - bed); const q = prof.filter(r => sgn * (r[0] - bedAt[0]) > 0).sort((a, b) => sgn * (a[0] - b[0])).find(r => r[1] >= lim); return q ? Math.abs(q[0]) : span; };
    const halfWidth = 0.5 * (reach(-1, left) + reach(1, right));
    return {...out, bed, bedOffset: bedAt[0], left, right, depthLeft: left - bed, depthRight: right - bed, halfWidth, profile: prof};
  }
  // Distance of a point beyond the rim (m, >0 outside the cut) and the
  // horizontal direction toward the landform axis, for rim vegetation.
  function rimInfo(x, z) {
    const d = valley(x, z);
    if (!d) return null;
    if (!d.form) {
      // Stand-edge stems lean out toward the light over the low side.
      const e = 0.2, f = (a, b) => valley(a, b)?.edge?.l ?? 0;
      const gx = f(x + e, z) - f(x - e, z), gz = f(x, z + e) - f(x, z - e), g = Math.hypot(gx, gz) || 1;
      return {beyond: -d.edge.l - 0.6, depth: d.edge.D * 2, dir: [gx / g, gz / g], form: d.edge.form.id};
    }
    const run = d.info.carve / d.info.tw;
    const beyond = d.info.u - run - d.info.k * 0.5;
    const e = 0.2, f = (a, b) => valley(a, b)?.info?.dist ?? d.info.dist;
    let gx = f(x + e, z) - f(x - e, z), gz = f(x, z + e) - f(x, z - e);
    const g = Math.hypot(gx, gz) || 1;
    return {beyond, depth: d.info.carve, dir: [-gx / g, -gz / g], form: d.form.id};
  }
  return {forms, contributor, rows, crossings, bounds, incisedReaches, sample, blocks, section, valley, rimKAt, rimInfo,
    axis: id => forms.find(f => f.id === id)?.axis ?? null};
}
