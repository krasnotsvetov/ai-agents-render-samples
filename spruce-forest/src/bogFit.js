// Bog generator: one authored perimeter -> fitted shoreline, water-table
// level, seeded pools, terrain earthwork and a zone field. Pure and
// deterministic CPU code (no GPU, no DOM); the single source of bog geometry
// for water (t57), mire surface (t59), shrubs (t55) and the scene (t58).
//
// Units are world metres. Outlines are [[x,z],...] rings, closed implicitly,
// with positive shoelace sum(x_i*z_{i+1}-x_{i+1}*z_i). Signed distances are
// negative inside. heightAt(x,z) is the terrain BEFORE the bog; the earthwork
// is an additive delta on it (apply(x,z,h) = h + delta(x,z)).
import {fitShoreHabitat} from './shore/habitat.js';

export const BOG_ZONES = ['pool', 'mat', 'hollow', 'lawn', 'hummock', 'lagg', 'forest'];
export const BOG_DEFAULTS = Object.freeze({
  pools: {coverage: 0.15},
  zones: {laggWidth: 5, matWidth: 1.2, hummockiness: 0.5, bandWidth: 6},
  fit: {maxCut: 0.6, maxFill: 0.45, maxSlope: 0.35, lobes: 0.15},
  marginTrees: 0,
});

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function hash2(x, z, seed) {
  let k = Math.imul(x, 0x6d2b79f5) ^ Math.imul(z, 0x165667b1) ^ seed;
  k = Math.imul(k ^ (k >>> 16), 0x45d9f3b);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  // smooth(0, 1, t) for t in [0, 1), without the clamp (identical values).
  const u = x - ix, v = z - iz, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  const x0 = hash2(ix, iz, seed) * (1 - a) + hash2(ix + 1, iz, seed) * a;
  const x1 = hash2(ix, iz + 1, seed) * (1 - a) + hash2(ix + 1, iz + 1, seed) * a;
  return x0 * (1 - b) + x1 * b;
}
// Two-octave value noise in [0,1], rotated between octaves.
function fbm(x, z, seed) {
  return 0.65 * vnoise(x, z, seed) + 0.35 * vnoise(0.8 * x - 0.6 * z + 17.3, 0.6 * x + 0.8 * z - 4.1, seed + 77) * 1;
}
function stringSeed(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h | 0;
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- polygon helpers ----------
export function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    s += x0 * z1 - x1 * z0;
  }
  return 0.5 * s;
}
function ringLength(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
  const t = l > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}
function ringDistance(ring, x, z) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    best = Math.min(best, segDist(x, z, a[0], a[1], b[0], b[1]));
  }
  return best;
}
function windingNumber(ring, x, z) {
  let w = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
    if (az <= z) {
      if (bz > z && (bx - ax) * (z - az) - (x - ax) * (bz - az) > 0) w++;
    } else if (bz <= z && (bx - ax) * (z - az) - (x - ax) * (bz - az) < 0) w--;
  }
  return w;
}
function resampleRing(ring, step) {
  const n = ring.length, cum = [0];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[n], m = Math.max(12, Math.round(total / step)), out = [];
  let k = 0;
  for (let i = 0; i < m; i++) {
    const s = total * i / m;
    while (k < n - 1 && cum[k + 1] < s) k++;
    const a = ring[k], b = ring[(k + 1) % n], t = (s - cum[k]) / ((cum[k + 1] - cum[k]) || 1);
    out.push([round4(a[0] + t * (b[0] - a[0])), round4(a[1] + t * (b[1] - a[1]))]);
  }
  return out;
}
const round4 = v => Math.round(v * 1e4) / 1e4;
function densify(ring, step) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
// Symmetric Hausdorff distance between two closed polylines (metres).
export function hausdorff(a, b, step = 0.2) {
  if (!a.length || !b.length) return Infinity;
  let h = 0;
  for (const p of densify(a, step)) h = Math.max(h, ringDistance(b, p[0], p[1]));
  for (const p of densify(b, step)) h = Math.max(h, ringDistance(a, p[0], p[1]));
  return h;
}
function segmentsCross(p, q, r, s) {
  const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  return o(p, q, r) * o(p, q, s) < 0 && o(r, s, p) * o(r, s, q) < 0;
}
function selfIntersections(ring) {
  let count = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segmentsCross(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) count++;
  }
  return count;
}

// ---------- raster helpers ----------
function makeGrid(minX, minZ, maxX, maxZ, h) {
  const nx = Math.ceil((maxX - minX) / h) + 1, nz = Math.ceil((maxZ - minZ) / h) + 1;
  return {x0: minX, z0: minZ, h, nx, nz, n: nx * nz};
}
// Nonzero-winding scanline fill of node centres; independent of orientation
// and of self-intersections (a bow-tie fills both lobes).
function rasterize(ring, g) {
  const mask = new Uint8Array(g.n), xs = [];
  for (let j = 0; j < g.nz; j++) {
    const z = g.z0 + j * g.h;
    xs.length = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
      if ((az <= z) === (bz <= z)) continue;
      xs.push([ax + (z - az) * (bx - ax) / (bz - az), bz > az ? 1 : -1]);
    }
    xs.sort((p, q) => p[0] - q[0]);
    let w = 0;
    for (let k = 0; k < xs.length - 1; k++) {
      w += xs[k][1];
      if (!w) continue;
      const i0 = Math.max(0, Math.ceil((xs[k][0] - g.x0) / g.h));
      const i1 = Math.min(g.nx - 1, Math.floor((xs[k + 1][0] - g.x0) / g.h));
      for (let i = i0; i <= i1; i++) mask[j * g.nx + i] = 1;
    }
  }
  return mask;
}
// Felzenszwalb-Huttenlocher squared Euclidean distance transform, in cells,
// to the nearest node where feature[i] is set.
const INF = 1e20;
const edtScratch = {m: 0};
// Optional index[i] receives the flat index of the nearest feature node.
function edt(feature, nx, nz, index = null) {
  const n = nx * nz, f = new Float64Array(n), m = Math.max(nx, nz);
  for (let i = 0; i < n; i++) f[i] = feature[i] ? 0 : INF;
  if (edtScratch.m < m) Object.assign(edtScratch, {m, line: new Float64Array(m), out: new Float64Array(m),
    v: new Int32Array(m), zb: new Float64Array(m + 1), src: new Int32Array(m), arg: new Int32Array(m)});
  const {line, out, v, zb, src, arg} = edtScratch;
  const pass = len => {
    let k = -1;
    for (let q = 0; q < len; q++) {
      if (line[q] >= INF) continue;
      let s = 0;
      while (k >= 0) {
        const p = v[k];
        s = ((line[q] + q * q) - (line[p] + p * p)) / (2 * q - 2 * p);
        if (s <= zb[k]) k--; else break;
      }
      if (k < 0) { k = 0; v[0] = q; zb[0] = -INF; zb[1] = INF; }
      else { k++; v[k] = q; zb[k] = s; zb[k + 1] = INF; }
    }
    if (k < 0) { for (let q = 0; q < len; q++) { out[q] = INF; arg[q] = -1; } return; }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (zb[k + 1] < q) k++;
      const d = q - v[k];
      out[q] = d * d + line[v[k]];
      arg[q] = v[k];
    }
  };
  const rowSite = index ? new Int32Array(n) : null;
  for (let j = 0; j < nz; j++) {
    const o = j * nx;
    for (let i = 0; i < nx; i++) line[i] = f[o + i];
    pass(nx);
    for (let i = 0; i < nx; i++) { f[o + i] = out[i]; if (rowSite) rowSite[o + i] = arg[i] < 0 ? -1 : o + arg[i]; }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) line[j] = f[j * nx + i];
    pass(nz);
    for (let j = 0; j < nz; j++) { f[j * nx + i] = out[j]; if (index) index[j * nx + i] = arg[j] < 0 ? -1 : rowSite[arg[j] * nx + i]; }
  }
  return f;
}
// Morphology by a disk of radius r (cells within r of a set cell). Small
// disks stamp their offsets from boundary cells only; this is exact: the
// nearest set cell to any unset cell has an unset 4-neighbour (one lattice
// step towards the query is strictly closer). Large disks use the EDT.
const disks = new Map();
function disk(rr) {
  let d = disks.get(rr);
  if (!d) {
    const R = Math.floor(Math.sqrt(rr + 1e-9)), list = [];
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di * di + dj * dj <= rr + 1e-9) list.push(di, dj);
    disks.set(rr, d = {R, list: Int32Array.from(list)});
  }
  return d;
}
// Sets (val=1: dilation) or clears (val=0: erosion) every cell within the
// disk of a cell whose value is val.
function morph(mask, nx, nz, rr, val) {
  const D = disk(rr), list = D.list, out = Uint8Array.from(mask);
  for (let j = 0, p = 0; j < nz; j++) for (let i = 0; i < nx; i++, p++) {
    if (mask[p] !== val) continue;
    if (!((i > 0 && mask[p - 1] !== val) || (i < nx - 1 && mask[p + 1] !== val) ||
      (j > 0 && mask[p - nx] !== val) || (j < nz - 1 && mask[p + nx] !== val))) continue;
    const inner = i >= D.R && i < nx - D.R && j >= D.R && j < nz - D.R;
    for (let k = 0; k < list.length; k += 2) {
      const a = i + list[k], b = j + list[k + 1];
      if (inner || (a >= 0 && a < nx && b >= 0 && b < nz)) out[b * nx + a] = val;
    }
  }
  return out;
}
const SMALL_DISK = 40; // cells²: up to ~6.3 cells radius
function dilate(mask, g, r) {
  const rr = (r / g.h) ** 2;
  if (rr <= SMALL_DISK) return morph(mask, g.nx, g.nz, rr, 1);
  const d = edt(mask, g.nx, g.nz), out = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) out[i] = d[i] <= rr + 1e-9 ? 1 : 0;
  return out;
}
const invert = m => { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = 1 - m[i]; return o; };
const erode = (mask, g, r) => {
  const rr = (r / g.h) ** 2;
  return rr <= SMALL_DISK ? morph(mask, g.nx, g.nz, rr, 0) : invert(dilate(invert(mask), g, r));
};
const opening = (mask, g, r) => dilate(erode(mask, g, r), g, r);
const closing = (mask, g, r) => erode(dilate(mask, g, r), g, r);
function signedDistance(mask, g, index = null) {
  const out = edt(mask, g.nx, g.nz, index), inn = edt(invert(mask), g.nx, g.nz), sd = new Float32Array(g.n);
  for (let i = 0; i < g.n; i++)
    sd[i] = mask[i] ? -(Math.sqrt(inn[i]) - 0.5) * g.h : (Math.sqrt(out[i]) - 0.5) * g.h;
  return sd;
}
function components(mask, nx, nz) {
  const label = new Int32Array(nx * nz).fill(-1), sizes = [], stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    stack.push(s); label[s] = id;
    while (stack.length) {
      const p = stack.pop(); size++;
      const i = p % nx, j = (p - i) / nx;
      if (i > 0 && mask[p - 1] && label[p - 1] < 0) { label[p - 1] = id; stack.push(p - 1); }
      if (i < nx - 1 && mask[p + 1] && label[p + 1] < 0) { label[p + 1] = id; stack.push(p + 1); }
      if (j > 0 && mask[p - nx] && label[p - nx] < 0) { label[p - nx] = id; stack.push(p - nx); }
      if (j < nz - 1 && mask[p + nx] && label[p + nx] < 0) { label[p + nx] = id; stack.push(p + nx); }
    }
    sizes.push(size);
  }
  return {label, sizes};
}
function largest(mask, g) {
  const {label, sizes} = components(mask, g.nx, g.nz);
  if (!sizes.length) return {mask, dropped: [], kept: 0};
  let best = 0;
  for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[best]) best = i;
  const out = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) out[i] = label[i] === best ? 1 : 0;
  return {mask: out, kept: sizes[best], dropped: sizes.filter((_, i) => i !== best)};
}
// The body with its enclosed islands: everything not reachable from the border.
function fillHoles(mask, nx, nz) {
  const out = new Uint8Array(mask.length).fill(1), stack = [];
  const push = p => { if (!mask[p] && out[p]) { out[p] = 0; stack.push(p); } };
  for (let i = 0; i < nx; i++) { push(i); push((nz - 1) * nx + i); }
  for (let j = 0; j < nz; j++) { push(j * nx); push(j * nx + nx - 1); }
  while (stack.length) {
    const p = stack.pop(), i = p % nx, j = (p - i) / nx;
    if (i > 0) push(p - 1); if (i < nx - 1) push(p + 1);
    if (j > 0) push(p - nx); if (j < nz - 1) push(p + nx);
  }
  return out;
}
function blur(field, g, sigma) {
  const s = sigma / g.h;
  if (s < 0.3) return field;
  const r = Math.ceil(3 * s), w = [];
  let sum = 0;
  for (let k = -r; k <= r; k++) { const v = Math.exp(-0.5 * (k / s) ** 2); w.push(v); sum += v; }
  for (let k = 0; k < w.length; k++) w[k] /= sum;
  // Same taps in the same order as clamping every index; only cells within
  // r of the border clamp.
  const tmp = new Float32Array(g.n), out = new Float32Array(g.n), nx = g.nx, nz = g.nz, W = Float64Array.from(w);
  for (let j = 0; j < nz; j++) {
    const o = j * nx;
    for (let i = 0; i < nx; i++) {
      let a = 0;
      if (i >= r && i < nx - r) for (let k = -r; k <= r; k++) a += W[k + r] * field[o + i + k];
      else for (let k = -r; k <= r; k++) a += W[k + r] * field[o + clamp(i + k, 0, nx - 1)];
      tmp[o + i] = a;
    }
  }
  for (let j = 0; j < nz; j++) {
    const inner = j >= r && j < nz - r;
    for (let i = 0; i < nx; i++) {
      let a = 0;
      if (inner) for (let k = -r; k <= r; k++) a += W[k + r] * tmp[(j + k) * nx + i];
      else for (let k = -r; k <= r; k++) a += W[k + r] * tmp[clamp(j + k, 0, nz - 1) * nx + i];
      out[j * nx + i] = a;
    }
  }
  return out;
}
function bilinear(field, g, x, z, outside = 0) {
  const u = (x - g.x0) / g.h, v = (z - g.z0) / g.h;
  if (u < 0 || v < 0 || u > g.nx - 1 || v > g.nz - 1) return outside;
  const i = Math.min(g.nx - 2, Math.floor(u)), j = Math.min(g.nz - 2, Math.floor(v));
  const a = u - i, b = v - j, p = j * g.nx + i;
  return (field[p] * (1 - a) + field[p + 1] * a) * (1 - b) + (field[p + g.nx] * (1 - a) + field[p + g.nx + 1] * a) * b;
}
// Marching squares of field = 0 (negative inside). Returns closed loops.
function contours(field, g) {
  const {nx, nz, h, x0, z0} = g, H = (nx - 1) * nz;
  const pt = new Map(), next = new Map();
  const edgePoint = id => {
    if (pt.has(id)) return pt.get(id);
    let i, j, i2, j2;
    if (id < H) { j = Math.floor(id / (nx - 1)); i = id % (nx - 1); i2 = i + 1; j2 = j; }
    else { const k = id - H; j = Math.floor(k / nx); i = k % nx; i2 = i; j2 = j + 1; }
    const a = field[j * nx + i], b = field[j2 * nx + i2], t = a / (a - b);
    const p = [x0 + (i + t * (i2 - i)) * h, z0 + (j + t * (j2 - j)) * h];
    pt.set(id, p);
    return p;
  };
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v00 = field[j * nx + i], v10 = field[j * nx + i + 1], v01 = field[(j + 1) * nx + i], v11 = field[(j + 1) * nx + i + 1];
    const c = (v00 < 0 ? 1 : 0) | (v10 < 0 ? 2 : 0) | (v11 < 0 ? 4 : 0) | (v01 < 0 ? 8 : 0);
    if (c === 0 || c === 15) continue;
    const bottom = j * (nx - 1) + i, top = (j + 1) * (nx - 1) + i, left = H + j * nx + i, right = H + j * nx + i + 1;
    // Directed segments keep the inside (negative) on a consistent side.
    const segs = {
      1: [[left, bottom]], 2: [[bottom, right]], 3: [[left, right]], 4: [[right, top]],
      6: [[bottom, top]], 7: [[left, top]], 8: [[top, left]], 9: [[top, bottom]], 11: [[top, right]],
      12: [[right, left]], 13: [[right, bottom]], 14: [[bottom, left]],
    };
    let list = segs[c];
    if (c === 5 || c === 10) {
      const centre = (v00 + v10 + v01 + v11) / 4 < 0;
      if (c === 5) list = centre ? [[left, top], [right, bottom]] : [[left, bottom], [right, top]];
      else list = centre ? [[bottom, left], [top, right]] : [[bottom, right], [top, left]];
    }
    for (const [a, b] of list) next.set(a, b);
  }
  const loops = [], seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop = [];
    let e = start;
    while (e !== undefined && !seen.has(e)) { seen.add(e); loop.push(edgePoint(e)); e = next.get(e); }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}
function orientPositive(ring) {
  return ringArea(ring) < 0 ? ring.slice().reverse() : ring;
}

// ---------- spec ----------
export const WATER_TYPES = ['lake', 'bog', 'pond'];
export const LAKE_ZONES = ['water', 'shallows', 'reed', 'beach', 'forest'];
// Bank classes of zones.at(): the shore habitat's forms, or plain.
const BANKS = ['sand', 'rock', 'reed', 'peat'];
const FORM_BANK = {beach: 'sand', rocky: 'rock', reedy: 'reed', peat: 'peat'};
const TYPE_DEFAULTS = {
  bog: {optics: {preset: 'bogpool'}},
  lake: {depth: 2.5, profile: 'shelf', shoreBand: {beach: 0.3, rock: 0.15, reed: 0.35}, optics: {preset: 'humic'},
    zones: {laggWidth: 3, bandWidth: 6, matWidth: 1.2, hummockiness: 0}},
  pond: {depth: 1.0, profile: 'bowl', shoreBand: {beach: 0.1, rock: 0.05, reed: 0.6}, optics: {preset: 'humic'},
    zones: {laggWidth: 2, bandWidth: 5, matWidth: 1.2, hummockiness: 0}},
};
// Resolve a water body (any type) with its defaults. A bare bog spec (the
// ground.water.bogs alias) resolves as type 'bog'.
export function resolveWaterSpec(spec) {
  const type = spec.type ?? 'bog';
  if (type === 'river') throw new RangeError('water type river is not supported yet (planned: centerline, width and a graded falling level)');
  if (!WATER_TYPES.includes(type)) throw new RangeError('water type must be lake, bog or pond');
  const td = TYPE_DEFAULTS[type];
  const pools = {...BOG_DEFAULTS.pools, ...spec.pools};
  // shore.width is the shore band (lake shore, bog lagg) unless zones set it;
  // shore.lobes the lobe amplitude of the fitted shore unless fit sets it.
  const shore = {...spec.shore};
  const zones = {...BOG_DEFAULTS.zones, ...td.zones, ...(Number.isFinite(shore.width) ? {laggWidth: shore.width} : {}), ...spec.zones};
  const fit = {...BOG_DEFAULTS.fit, ...(Number.isFinite(shore.lobes) ? {lobes: shore.lobes} : {}), ...spec.fit};
  const seed = Number.isInteger(spec.seed) ? spec.seed : stringSeed(String(spec.id ?? type));
  const out = {id: String(spec.id ?? type), type, perimeter: spec.perimeter, seed, level: spec.level,
    pools, zones, fit, marginTrees: spec.marginTrees ?? BOG_DEFAULTS.marginTrees,
    optics: {...td.optics, ...spec.optics}, shore};
  if (type !== 'bog') {
    out.depth = spec.depth ?? td.depth;
    out.profile = spec.profile ?? td.profile;
    out.shoreBand = {...td.shoreBand, ...spec.shoreBand};
    // The older shoreBand {beach, rock, reed} shares: a seeded site hint
    // for the shore habitat's reaches (which come from shore.forms).
    out.banks = {sand: out.shoreBand.beach ?? 0, rock: out.shoreBand.rock ?? 0, reed: out.shoreBand.reed ?? 0, peat: 0};
  }
  return out;
}
export const resolveBogSpec = spec => resolveWaterSpec({...spec, type: spec.type ?? 'bog'});
export function waterPerimeterBounds(spec) {
  const s = resolveWaterSpec(spec);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of s.perimeter) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const m = s.zones.laggWidth * 1.3 + s.zones.bandWidth;
  return {minX: minX - m, maxX: maxX + m, minZ: minZ - m, maxZ: maxZ + m};
}
export const bogPerimeterBounds = waterPerimeterBounds;

// ---------- the fit ----------
// opts: {road: {edgeDistanceAt(x,z), project?}, protect: [{x,z,r,kind,id}],
//        roadMargin (m from the road edge kept dry, default 4), cell (m)}
export function fitBog(spec, heightAt, opts = {}) {
  return fitWaterBody({...spec, type: spec.type ?? 'bog'}, heightAt, opts);
}
export function fitWaterBody(specIn, heightAt, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const spec = resolveWaterSpec(specIn);
  const isBog = spec.type === 'bog';
  const {fit, zones: zp} = spec;
  const ring = (spec.perimeter ?? []).map(p => [Number(p[0]), Number(p[1])]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const reasons = [], repairs = [], conflicts = [];
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const timing = {}; let tMark = t0;
  const mark = name => { const t = now(); timing[name] = round1(t - tMark); tMark = t; };
  const requestedArea = Math.abs(ringArea(ring));
  const requested = {area: round2(requestedArea), perimeter: round2(ringLength(ring)), vertices: ring.length};
  if (ring.length < 3) return emptyBog(spec, requested, ['degenerate perimeter (fewer than 3 points or < 1 m²)'], t0);
  if (ringArea(ring) < 0) repairs.push('reversed winding');
  const crossings = selfIntersections(ring);
  if (crossings) repairs.push('self-intersection (' + crossings + ' crossing' + (crossings > 1 ? 's' : '') + ')');

  // Grid over the perimeter plus the lagg/forest band.
  const b = bogPerimeterBounds(spec);
  const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
  const h = opts.cell ?? clamp(span / 250, 0.25, 1.0);
  const g = makeGrid(b.minX, b.minZ, b.maxX, b.maxZ, h);
  const k = Math.max(1, Math.round(Math.max(0.8, span / 85) / h)); // coarse factor for heights and the level search
  const gc = {x0: g.x0, z0: g.z0, h: h * k, nx: Math.ceil((g.nx - 1) / k) + 1, nz: Math.ceil((g.nz - 1) / k) + 1};
  gc.n = gc.nx * gc.nz;
  const h0c = new Float32Array(gc.n);
  for (let j = 0; j < gc.nz; j++) for (let i = 0; i < gc.nx; i++) h0c[j * gc.nx + i] = heightAt(gc.x0 + i * gc.h, gc.z0 + j * gc.h);
  const h0 = new Float32Array(g.n);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) h0[j * g.nx + i] = bilinear(h0c, gc, g.x0 + i * h, g.z0 + j * h);

  // Protected ground: road corridor and tree bases. Lock = 1 -> never moved.
  const roadMargin = opts.roadMargin ?? 4;
  const road = opts.road && typeof opts.road.edgeDistanceAt === 'function' ? opts.road : null;
  const edgeC = road ? new Float32Array(gc.n) : null;
  if (road) for (let j = 0; j < gc.nz; j++) for (let i = 0; i < gc.nx; i++)
    edgeC[j * gc.nx + i] = road.edgeDistanceAt(gc.x0 + i * gc.h, gc.z0 + j * gc.h);
  const protect = (opts.protect ?? []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.z) && p.r > 0);
  const lock = new Float32Array(g.n), dry = new Uint8Array(g.n), dryKind = new Int8Array(g.n).fill(-1);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const x = g.x0 + i * h, z = g.z0 + j * h, p = j * g.nx + i;
    if (edgeC) {
      const e = bilinear(edgeC, gc, x, z, 99);
      lock[p] = Math.max(lock[p], 1 - smooth(1.5 + gc.h, 3.5 + gc.h, e));
      if (e < roadMargin) { dry[p] = 1; dryKind[p] = 0; }
    }
    for (let q = 0; q < protect.length; q++) {
      const t = protect[q], d = Math.hypot(x - t.x, z - t.z);
      lock[p] = Math.max(lock[p], 1 - smooth(t.r + 1.5 * h, t.r + 1.5 * h + 1.5, d));
      if (d < t.r + 2.5) { dry[p] = 1; dryKind[p] = 1 + q; }
    }
  }

  mark('setup');
  // ---- repair: nonzero fill, close necks/gaps, open slivers, keep one body
  const raw = rasterize(ring, g);
  const rawArea = count(raw) * h * h;
  requested.area = round2(rawArea);
  if (rawArea < 1) return emptyBog(spec, requested, ['degenerate perimeter (< 1 m² enclosed)'], t0, repairs, conflicts);
  let mask = opening(closing(raw, g, 1.0), g, 1.0);
  // Join comparable lobes (a bow-tie, a figure-eight) through a natural neck.
  for (const r of [1.8, 2.6, 3.4, 4.2, 5.0]) {
    const {sizes} = components(mask, g.nx, g.nz);
    if (sizes.length < 2) break;
    const sorted = sizes.slice().sort((x, y) => y - x);
    if (sorted[1] < 0.2 * sorted[0]) break;
    const joined = opening(closing(raw, g, r), g, 1.0);
    if (components(opening(joined, g, 1.6), g.nx, g.nz).sizes.length < sizes.length) {
      mask = joined;
      repairs.push('joined lobes through a neck (closing ' + r + ' m)');
    }
  }
  const opened = count(mask) * h * h;
  if (Math.abs(opened - rawArea) > Math.max(1, 0.01 * rawArea))
    repairs.push((opened < rawArea ? 'removed slivers narrower than 2 m (' : 'closed narrow gaps (') + round1(Math.abs(opened - rawArea)) + ' m²)');
  // Dry reservations: road corridor and protected tree bases.
  let overlapRoad = 0;
  const overlapTree = new Map();
  for (let i = 0; i < g.n; i++) if (mask[i] && dry[i]) {
    if (dryKind[i] === 0) overlapRoad++;
    else overlapTree.set(dryKind[i] - 1, (overlapTree.get(dryKind[i] - 1) ?? 0) + 1);
    mask[i] = 0;
  }
  if (overlapRoad) {
    let id = 'road', at = null;
    for (let i = 0; i < g.n && !at; i++) if (raw[i] && dryKind[i] === 0) at = [g.x0 + (i % g.nx) * h, g.z0 + Math.floor(i / g.nx) * h];
    if (at && road.project) id = road.project(at[0], at[1])?.edgeId ?? 'road';
    conflicts.push({kind: 'road', id, layer: 'roads', reason: 'perimeter crosses the road corridor (' + roadMargin + ' m from its edge stays dry)',
      overlap: round2(overlapRoad * h * h), x: at && round2(at[0]), z: at && round2(at[1])});
    reasons.push('excluded the road corridor');
  }
  for (const [q, n] of overlapTree) {
    const t = protect[q];
    conflicts.push({kind: t.kind ?? 'tree', id: t.id ?? 'protected', reason: 'perimeter covers a protected base', overlap: round2(n * h * h), x: t.x, z: t.z});
    reasons.push('excluded the ' + (t.kind ?? 'tree') + ' base ' + (t.id ?? ''));
  }
  if (overlapRoad || overlapTree.size) mask = opening(mask, g, 0.8);
  let body = largest(mask, g);
  for (const n of body.dropped) if (n * h * h > 1) repairs.push('dropped a detached part (' + round1(n * h * h) + ' m²)');
  mask = body.mask;
  const minArea = 12;
  if (count(mask) * h * h < minArea) return emptyBog(spec, requested, [...reasons, 'nothing feasible left after repair'], t0, repairs, conflicts);

  mark('repair');
  // ---- hydrology: choose the level on the coarse grid
  const maskC = new Uint8Array(gc.n);
  for (let j = 0; j < gc.nz; j++) for (let i = 0; i < gc.nx; i++) maskC[j * gc.nx + i] = mask[Math.min(g.nz - 1, j * k) * g.nx + Math.min(g.nx - 1, i * k)];
  const inside = [];
  for (let i = 0; i < gc.n; i++) if (maskC[i]) inside.push(h0c[i]);
  inside.sort((a, c) => a - c);
  const rise = 0.06, rimW = 1.5, damFrac = fit.damFraction ?? 0.45;
  const lockC = new Float32Array(gc.n);
  for (let j = 0; j < gc.nz; j++) for (let i = 0; i < gc.nx; i++) lockC[j * gc.nx + i] = lock[Math.min(g.nz - 1, j * k) * g.nx + Math.min(g.nx - 1, i * k)];
  // A level L holds if the rim around the body needs at most maxFill (none
  // on locked ground) and at most damFrac of the rim is dammed at all: a bog
  // sits in a depression, not on a crest behind a ring dyke.
  let bestSoFar = 0;
  const evaluate = L => {
    let C = new Uint8Array(gc.n);
    for (let i = 0; i < gc.n; i++) C[i] = maskC[i] && h0c[i] <= L + fit.maxCut ? 1 : 0;
    let leaked = false, dammed = 0, rimCount = 0;
    C = largest(opening(C, gc, 1.0), gc).mask;
    for (let it = 0; it < 16; it++) {
      if (it) C = largest(C, gc).mask;
      // Bodies already smaller than a held candidate cannot be chosen.
      if (count(C) * gc.h * gc.h < 0.85 * bestSoFar) { C.fill(0); break; }
      const body = fillHoles(C, gc.nx, gc.nz);
      // A body around a summit (an enclosed island cut off as too high) is a
      // moat on a hill flank, not a mire: reject this level.
      let summit = 0;
      for (let i = 0; i < gc.n; i++) if (body[i] && !C[i] && h0c[i] > L + fit.maxCut) summit++;
      if (summit * gc.h * gc.h > 2) { C.fill(0); break; }
      const near = edt(body, gc.nx, gc.nz), leak = new Uint8Array(gc.n), needs = [];
      const r2 = (rimW / gc.h) ** 2, s2 = Math.max(0, rimW / gc.h - 1.01) ** 2;
      let any = false;
      rimCount = 0; dammed = 0;
      for (let i = 0; i < gc.n; i++) {
        if (near[i] === 0 || near[i] > r2) continue;
        const need = L + rise - h0c[i];
        // The dammed share (rim ground below the level) is measured on the
        // outer shell of the rim.
        if (near[i] > s2) { rimCount++; if (need > rise + 0.02) { dammed++; needs.push([need, i]); } }
        if (need > fit.maxFill * (1 - lockC[i]) + 1e-6 && need > 0.01) { leak[i] = 1; any = true; }
      }
      if (!any && dammed > damFrac * rimCount) {
        needs.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
        const excess = Math.ceil(Math.min(dammed - damFrac * rimCount, Math.max(4, 0.25 * dammed)));
        for (let q = 0; q < excess; q++) leak[needs[q][1]] = 1;
        any = true;
      }
      if (!any) break;
      leaked = true;
      const wet = dilate(leak, gc, rimW + gc.h);
      for (let i = 0; i < gc.n; i++) if (wet[i]) C[i] = 0;
    }
    if (leaked) C = largest(opening(C, gc, 1.0), gc).mask;
    let area = 0, cut = 0, peat = 0, fill = 0;
    const rim = dilate(C, gc, rimW);
    for (let i = 0; i < gc.n; i++) {
      if (C[i]) { area++; const t = L - 0.1; if (h0c[i] > t) cut += h0c[i] - t; else peat += t - h0c[i]; }
      else if (rim[i] && h0c[i] < L + rise) fill += L + rise - h0c[i];
    }
    const a2 = gc.h * gc.h;
    bestSoFar = Math.max(bestSoFar, area * a2);
    return {L, C, area: area * a2, volume: (cut + fill + 0.05 * peat) * a2, leaked, dammed: rimCount ? dammed / rimCount : 0};
  };
  let candidates;
  const pinned = Number.isFinite(spec.level);
  if (pinned) candidates = [evaluate(spec.level)];
  else {
    const lo = inside[0] - rise - 0.12, hi = inside[inside.length - 1] + fit.maxFill;
    const levels = [];
    const nL = 8;
    for (let i = 0; i <= nL; i++) levels.push(lo + (hi - lo) * i / nL);
    candidates = levels.map(evaluate);
    const best = candidates.reduce((a, c) => c.area > a.area ? c : a);
    const step = (hi - lo) / nL;
    for (const f of [-0.6, -0.3, 0.3, 0.6]) candidates.push(evaluate(best.L + f * step));
  }
  // Prefer the largest held body; among near-equal ones the least mean
  // earthwork, then the lower level (water gathers downhill).
  const maxArea = Math.max(...candidates.map(c => c.area));
  const near = candidates.filter(c => c.area >= 0.75 * maxArea && c.area > 0);
  const Lmin = Math.min(...near.map(c => c.L));
  const cost = c => c.volume / c.area + 0.15 * (c.L - Lmin) + 0.3 * (1 - c.area / maxArea);
  const chosen = near.length ? near.reduce((a, c) => cost(c) < cost(a) ? c : a) : candidates[0];
  if (opts.debug) for (const c of candidates) console.log("L", c.L.toFixed(3), "area", c.area.toFixed(1), "vol", c.volume.toFixed(1), "dam", c.dammed.toFixed(2), c === chosen ? "*" : "");
  const L = chosen.L;
  if (chosen.area < minArea) return emptyBog(spec, requested, [...reasons, 'no level holds water inside this perimeter (no depression within the earthwork limits)'], t0, repairs, conflicts);

  mark('level');
  // ---- fitted body on the fine grid
  let F = new Uint8Array(g.n);
  let cutUphill = 0, leakCut = 0;
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const p = j * g.nx + i;
    if (!mask[p]) continue;
    const keep = bilinear(chosen.C, gc, g.x0 + i * h, g.z0 + j * h) >= 0.5;
    if (h0[p] > L + fit.maxCut) { cutUphill++; continue; }
    if (!keep) { leakCut++; continue; }
    F[p] = 1;
  }
  if (cutUphill || leakCut) F = largest(opening(F, g, 0.8), g).mask;
  const fittedMaskArea = count(F) * h * h;
  if (cutUphill * h * h > 1) reasons.push('shrunk uphill: ' + round1(cutUphill * h * h) + ' m² would need more than ' + fit.maxCut + ' m of cut');
  if (leakCut * h * h > 1) reasons.push('shrunk: ' + round1(leakCut * h * h) + ' m² would spill over a rim needing more than ' + fit.maxFill + ' m of fill');
  if (pinned) reasons.push('level pinned at ' + round2(L) + ' m');

  mark('body');
  // Signed distance, smoothed into a natural lobed shore, area preserved.
  const sdF = signedDistance(F, g);
  let d = blur(sdF, g, cutUphill || leakCut ? 1.0 : 0.7);
  const lobeSeed = spec.seed ^ 0x51ed27;
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const x = g.x0 + i * h, z = g.z0 + j * h, p = j * g.nx + i;
    d[p] += fit.lobes * (2 * fbm(x / 6.5, z / 6.5, lobeSeed) - 1);
  }
  const areaOf = (field, t = 0) => { let n = 0; for (let i = 0; i < g.n; i++) if (field[i] < t) n++; return n * h * h; };
  for (let it = 0; it < 3; it++) {
    const A = areaOf(d), P = Math.max(1, Math.sqrt(4 * Math.PI * A));
    const shift = (A - fittedMaskArea) / (P * 1.2);
    if (Math.abs(A - fittedMaskArea) < 0.003 * fittedMaskArea) break;
    for (let i = 0; i < g.n; i++) d[i] += shift;
  }
  // Where a road corridor or a protected base cut the requested outline, the
  // shore would follow the reservation in a straight line: carve seeded
  // embayments into the body along the cut, inward only (never towards the
  // reserved ground).
  if (overlapRoad || overlapTree.size) {
    const cut = new Uint8Array(g.n);
    let any = false;
    for (let i = 0; i < g.n; i++) if (raw[i] && dry[i]) { cut[i] = 1; any = true; }
    if (any) {
      const dc = edt(cut, g.nx, g.nz), cutSeed = spec.seed ^ 0x3b9aca07, reach = 8 / h;
      for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
        const p = j * g.nx + i;
        if (dc[p] > reach * reach) continue;
        const dist = Math.sqrt(dc[p]) * h, x = g.x0 + i * h, z = g.z0 + j * h;
        d[p] += (1 - smooth(2.5, 7.5, dist)) * 1.8 * smooth(0.3, 0.8, fbm(x / 3.4, z / 3.4, cutSeed));
      }
      repairs.push('lobed the shore along the cut');
    }
  }
  const loops = contours(d, g).map(l => ({l, a: Math.abs(ringArea(l))}));
  if (!loops.length) return emptyBog(spec, requested, [...reasons, 'fitted body vanished'], t0, repairs, conflicts);
  const outer = loops.reduce((a, c) => c.a > a.a ? c : a).l;
  const outline = resampleRing(orientPositive(outer), 0.6);
  // Inside test consistent with the outline: the field.
  const fittedArea = Math.abs(ringArea(outline));

  mark('shore');
  // ---- pools
  const pools = isBog ? generatePools(spec, g, d, h0c, gc, L)
    : {list: [], label: new Int32Array(g.n).fill(-1), dp: new Float32Array(g.n).fill(99), minShore: 0};
  // Lake and pond basins: depth profile by distance from the shore.
  let reach = 0;
  for (let i = 0; i < g.n; i++) reach = Math.max(reach, -d[i]);
  const basinSeed = spec.seed ^ 0x1b873593;
  const lakeDepthAt = (x, z, dd) => {
    const u = -dd, D = spec.depth * (0.85 + 0.3 * fbm(x / 9, z / 9, basinSeed));
    if (spec.profile === 'steep') return D * smooth(0, Math.min(3, 0.35 * reach), u);
    if (spec.profile === 'bowl') return D * Math.pow(Math.sin(0.5 * Math.PI * Math.min(1, u / Math.max(0.5, 0.85 * reach))), 1.2);
    // shelf: a shallow littoral shelf, then a drop-off to the deep basin.
    const sw = clamp(0.25 * reach, 1.2, 6), s0 = Math.min(0.45, 0.25 * D);
    return s0 * smooth(0, 0.6 * sw, u) + (D - s0) * smooth(sw, sw + Math.max(1, 0.45 * reach), u);
  };

  // ---- bank forms (lakes, ponds). The shore habitat (src/shore/habitat.js,
  // t63) splits the fitted shore into reaches of shore.forms (rocky, reedy,
  // peat, beach); the bank earthwork and the zone field follow the same
  // reaches, so terrain, zones and the shore dressing agree. The older
  // seeded classification from shoreBand is only its site hint.
  const zoneSeed = spec.seed ^ 0x7f4a7c15;
  const NO_MIX = {sand: 0, rock: 0, reed: 0, peat: 0};
  let habitat = null, bankAt = () => 'plain', bankMix = () => NO_MIX;
  if (!isBog) {
    const hint = spec.banks ?? NO_MIX, hintSum = Math.max(1, BANKS.reduce((a, k) => a + hint[k], 0)), hintSeed = zoneSeed + 11;
    const hintAt = (x, z) => {
      const q = clamp((fbm(x / 7.5, z / 7.5, hintSeed) - 0.18) / 0.64, 0, 0.999) * hintSum;
      let acc = 0;
      for (const k of BANKS) { acc += hint[k]; if (q < acc) return k; }
      return 'plain';
    };
    habitat = fitShoreHabitat({id: spec.id, type: spec.type, seed: spec.seed, outline, level: L,
      inside: (x, z) => bilinear(d, g, x, z, 1) < 0, zones: {at: (x, z) => ({bank: hintAt(x, z)})}}, spec.shore, heightAt);
    if (habitat?.reaches.length) {
      // Form of each outline vertex by arc length (the reaches tile the ring
      // from reaches[0].start), then soft shares over ±1.5 m of shore.
      const n = outline.length, arc = new Float64Array(n + 1);
      for (let k = 0; k < n; k++) { const [x, z] = outline[k], [u, v] = outline[(k + 1) % n]; arc[k + 1] = arc[k] + Math.hypot(u - x, v - z); }
      const total = arc[n], r0 = habitat.reaches[0].start;
      const form = new Array(n);
      for (let k = 0, ri = 0; k < n; k++) {
        const rel = ((arc[k] - r0) % total + total) % total;
        ri = habitat.reaches.findIndex(r => rel < r.start - r0 + r.length);
        form[k] = FORM_BANK[habitat.reaches[ri < 0 ? habitat.reaches.length - 1 : ri].form];
      }
      const mix = Array.from({length: n}, (_, k) => {
        const m = {sand: 0, rock: 0, reed: 0, peat: 0};
        let wsum = 0;
        for (let o = -6; o <= 6; o++) {
          const q = ((k + o) % n + n) % n;
          let ds = Math.abs(arc[q] - arc[k]); ds = Math.min(ds, total - ds);
          const w = Math.max(0, 1 - ds / 1.5);
          if (w > 0) { m[form[q]] += w; wsum += w; }
        }
        for (const b of BANKS) m[b] /= wsum;
        return m;
      });
      // Nearest outline vertex, binned (2 m), searched out to 12 m.
      const pitch = 2, bins = new Map(), key = (i, j) => i * 131072 + j;
      outline.forEach(([x, z], k) => { const id = key(Math.floor(x / pitch), Math.floor(z / pitch)); (bins.get(id) ?? bins.set(id, []).get(id)).push(k); });
      const nearest = (x, z) => {
        const ix = Math.floor(x / pitch), iz = Math.floor(z / pitch);
        let best = -1, bd = 144;
        for (let r = 0; r <= 6 && (best < 0 || (r - 1) * pitch * ((r - 1) * pitch) <= bd); r++)
          for (let j = iz - r; j <= iz + r; j++) for (let i = ix - r; i <= ix + r; i++) {
            if (Math.max(Math.abs(i - ix), Math.abs(j - iz)) !== r) continue;
            const row = bins.get(key(i, j));
            if (row) for (const k of row) { const dd = (outline[k][0] - x) ** 2 + (outline[k][1] - z) ** 2; if (dd < bd) { bd = dd; best = k; } }
          }
        return best;
      };
      bankAt = (x, z) => { const k = nearest(x, z); return k < 0 ? 'plain' : form[k]; };
      bankMix = (x, z) => { const k = nearest(x, z); return k < 0 ? NO_MIX : mix[k]; };
    }
  }
  // Water-side depth by bank form: a peat bank drops off at once, rock is a
  // steep stony drop, reeds root on a wide shallow shelf, beach is the shelf.
  const bankDepth = (x, z, u, D) => {
    if (u > 8) return D;
    const m = bankMix(x, z), Dmax = spec.depth;
    if (m.peat) D += m.peat * (Math.max(D, Math.min(0.7, Dmax) * smooth(0.1, 0.8, u)) - D);
    if (m.rock) D += m.rock * (Math.max(D, Math.min(1.2, Dmax) * smooth(0.1, 1.6, u)) - D);
    if (m.reed) D += m.reed * (Math.min(D, 0.35 + Math.max(0, D - 0.35) * smooth(3.5, 7, u)) - D);
    return D;
  };
  // Land-side bank: a low peat step at the waterline, a slight stony lip,
  // or a low flat reedy shore (never below the level, within the limits).
  const bankLand = (x, z, dd, t, base) => {
    if (dd > 5) return t;
    const m = bankMix(x, z);
    const lift = 0.28 * m.peat * smooth(0.15, 0.5, dd) * (1 - smooth(2, 4.5, dd)) + 0.1 * m.rock * smooth(0.15, 0.6, dd) * (1 - smooth(1.5, 3.5, dd));
    if (lift > 0) t = Math.max(t, Math.min(L + lift, base + fit.maxFill));
    if (m.reed) {
      const low = Math.max(L + 0.02, base - fit.maxCut, Math.min(t, L + 0.05 + 0.1 * Math.max(0, dd - 1.5)));
      t += m.reed * (1 - smooth(3, 5, dd)) * (low - t);
    }
    return t;
  };

  mark('pools');
  // ---- mire surface, pool basins, rim; earthwork delta
  const peatDrop = 0.14, shelf = 2.5, undSeed = spec.seed ^ 0x2c1b3c6d;
  const surfaceAt = (x, z, dd) => L - peatDrop * smooth(0, shelf, -dd)
    + 0.05 * (2 * fbm(x / 7, z / 7, undSeed) - 1) * smooth(0.5, 3, -dd);
  const delta = new Float32Array(g.n);
  const stats = {cutMax: 0, fillMax: 0, peatMax: 0, cut: 0, fill: 0, peat: 0, basin: 0};
  const lockHits = new Map();
  // Pool levels first (min mire surface around each rim, minus 2 cm).
  for (const pool of pools.list) pool.level = Infinity;
  for (let p = 0; p < g.n; p++) {
    const q = pools.label[p], e = pools.dp[p];
    if (q < 0 || e <= 0 || e > 1.0) continue;
    const x = g.x0 + (p % g.nx) * h, z = g.z0 + Math.floor(p / g.nx) * h;
    pools.list[q].level = Math.min(pools.list[q].level, surfaceAt(x, z, d[p]) - 0.02);
  }
  for (const pool of pools.list) if (!Number.isFinite(pool.level)) pool.level = L - peatDrop - 0.02;
  const soft = 0.08;
  const smax = (a, c) => { const t = clamp(0.5 + 0.5 * (a - c) / soft, 0, 1); return c + (a - c) * t + soft * t * (1 - t) * 0.5; };
  const smin = (a, c) => -smax(-a, -c);
  const T = new Float32Array(g.n), basinDepth = new Float32Array(g.n);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const p = j * g.nx + i, x = g.x0 + i * h, z = g.z0 + j * h, dd = d[p], base = h0[p];
    let t;
    if (dd < 0 && !isBog) {
      // Shoreline at the level; the open-water basin counts as basin volume.
      t = Math.min(L - 0.02 * smooth(0, 1, -dd), L - bankDepth(x, z, -dd, lakeDepthAt(x, z, dd)));
    } else if (dd < 0) {
      t = surfaceAt(x, z, dd);
      const q = pools.label[p];
      if (q >= 0) {
        const pool = pools.list[q], e = pools.dp[p];
        const basin = e >= 0 ? pool.level + 0.55 * e : pool.level - pool.depth * Math.pow(smooth(0, pool.bank, -e), 0.75);
        if (basin < t) { basinDepth[p] = t - basin; t = basin; }
      }
    } else if (isBog) {
      // The bog's perimeter is a saturation contour. Grade out through the
      // lagg with a level tangent there and recover the adjoining woodland
      // slope at the other end. On a falling site preserve the low spill sill.
      const span = Math.max(3, Math.min(8, zp.laggWidth * 1.2),
        1.5 * Math.abs(base - L) / fit.maxSlope);
      const above = Math.max(0, base - L), below = Math.min(0, base - L);
      const rim = rise * smooth(0, rimW, dd) * (1 - smooth(rimW, span, dd));
      const grade = L + above * smooth(0, span, dd) + below * smooth(rimW, span, dd) + rim;
      t = clamp(grade, base - fit.maxCut, base + fit.maxFill);
    } else {
      const lo = L + rise * smooth(0, rimW, dd) - fit.maxSlope * Math.max(0, dd - rimW);
      const hi = L + fit.maxSlope * dd + 0.02;
      t = Math.min(smin(smax(base, lo), hi), base + fit.maxFill);
      t = bankLand(x, z, dd, t, base);
      if (dd < 0.05) t = Math.max(t, L); // the shoreline itself is the level set
    }
    T[p] = t;
  }
  for (let p = 0; p < g.n; p++) {
    const need = T[p] - h0[p];
    const lk = lock[p];
    if (lk > 0 && Math.abs(need) > 0.01) {
      const key = dryKind[p] >= 1 ? 'tree:' + (dryKind[p] - 1) : 'road';
      const prev = lockHits.get(key);
      if (!prev || Math.abs(need) * lk > prev.need) lockHits.set(key, {need: Math.abs(need) * lk, p});
    }
    const v = lk >= 0.999 ? 0 : need * (1 - lk);
    delta[p] = v;
    const a = h * h;
    // Pool basins are natural open water, reported apart from the shaping.
    if (!isBog && d[p] < 0) {
      // Above the water: cut; below it: the open-water basin; under the
      // basin floor where the ground was deeper: sediment infill.
      const floor = h0[p] + v, top = Math.min(h0[p], L);
      const cutAbove = Math.max(0, h0[p] - Math.max(L, floor)), infill = Math.max(0, floor - h0[p]);
      stats.basin += Math.max(0, top - floor) * a;
      if (cutAbove > 0) { stats.cut += cutAbove * a; stats.cutMax = Math.max(stats.cutMax, cutAbove); }
      if (infill > 0) { stats.peat += infill * a; stats.peatMax = Math.max(stats.peatMax, infill); }
      continue;
    }
    const pit = basinDepth[p] * (1 - lk), shape = v + pit;
    stats.basin += pit * a;
    if (d[p] < 0) {
      if (shape < 0) { stats.cut -= shape * a; stats.cutMax = Math.max(stats.cutMax, -shape); }
      else { stats.peat += shape * a; stats.peatMax = Math.max(stats.peatMax, shape); }
    } else if (v < 0) { stats.cut -= v * a; stats.cutMax = Math.max(stats.cutMax, -v); }
    else { stats.fill += v * a; stats.fillMax = Math.max(stats.fillMax, v); }
  }
  // Fade the delta to exactly zero at the grid border.
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const e = Math.min(i, j, g.nx - 1 - i, g.nz - 1 - j) * h;
    delta[j * g.nx + i] *= smooth(0, 1.5, e);
  }
  for (const [key, hit] of lockHits) {
    if (hit.need < 0.01) continue;
    const x = round2(g.x0 + (hit.p % g.nx) * h), z = round2(g.z0 + Math.floor(hit.p / g.nx) * h);
    if (key === 'road') conflicts.push({kind: 'road', id: road?.project?.(x, z)?.edgeId ?? 'road', layer: 'roads',
      reason: 'earthwork held back at the road surface', need: round2(hit.need), x, z});
    else {
      const t = protect[Number(key.slice(5))];
      conflicts.push({kind: t.kind ?? 'tree', id: t.id ?? 'protected', reason: 'earthwork held back at a protected base', need: round2(hit.need), x, z});
    }
  }

  mark('earthwork');
  // ---- zones
  const widths = isBog ? {mat: zp.matWidth, lagg: zp.laggWidth, band: zp.bandWidth, minShore: pools.minShore}
    : {shore: zp.laggWidth, band: zp.bandWidth, reed: 4};
  const hk = clamp(zp.hummockiness, 0, 1);
  const tHollow = 0.36 - 0.08 * hk, tHummock = 0.70 - 0.30 * hk;
  // Lakes and ponds: open water, shallows, reed beds, beach or rock banks
  // and forest, by water depth and a seeded shore classification.
  function lakeAt(x, z, dd) {
    const bank = bankAt(x, z), n1 = fbm(x / 3.1, z / 3.1, zoneSeed);
    if (dd < 0) {
      const depth = L - (bilinear(h0, g, x, z, L) + bilinear(delta, g, x, z, 0));
      const w = 1;
      if (bank === 'reed' && depth < 0.9 * (0.7 + 0.6 * n1) && -dd < 4) return {zone: 'reed', d: dd, w, depth, bank};
      return {zone: depth < 0.5 ? 'shallows' : 'water', d: dd, w, depth, bank};
    }
    const bw = zp.laggWidth * (0.7 + 0.6 * n1);
    const w = dd < bw ? 0.75 - 0.4 * dd / bw : 0.35 * Math.exp(-(dd - bw) / 4);
    if (bank === 'reed' && dd < 0.35 * bw) return {zone: 'reed', d: dd, w, depth: 0, bank};
    if ((bank === 'sand' || bank === 'rock') && dd < bw) return {zone: 'beach', d: dd, w, depth: 0, bank};
    if (bank === 'peat' && dd < 0.6 * bw) return {zone: 'forest', d: dd, w: Math.max(w, 0.8), depth: 0, bank};
    return {zone: 'forest', d: dd, w, depth: 0, bank};
  }
  function at(x, z) {
    const inGrid = x >= g.x0 && z >= g.z0 && x <= g.x0 + (g.nx - 1) * h && z <= g.z0 + (g.nz - 1) * h;
    let dd, dp = Infinity, poolId = null;
    if (inGrid) {
      dd = bilinear(d, g, x, z);
      dp = bilinear(pools.dp, g, x, z, Infinity);
      const i = clamp(Math.round((x - g.x0) / h), 0, g.nx - 1), j = clamp(Math.round((z - g.z0) / h), 0, g.nz - 1);
      const q = pools.label[j * g.nx + i];
      if (q >= 0) poolId = pools.list[q].id; else dp = Infinity;
    } else {
      dd = ringDistance(outline, x, z) * (windingNumber(outline, x, z) ? -1 : 1);
    }
    if (!isBog) return lakeAt(x, z, dd);
    const n1 = fbm(x / 3.1, z / 3.1, zoneSeed), n2 = vnoise(x / 2.3, z / 2.3, zoneSeed + 5);
    if (dd >= 0) {
      const lw = zp.laggWidth * (0.7 + 0.6 * n1);
      const w = dd < lw ? 0.78 - 0.33 * dd / lw : 0.45 * Math.exp(-(dd - lw) / 5);
      return {zone: dd < lw ? 'lagg' : 'forest', d: dd, w, dp, poolId};
    }
    if (dp < 0) return {zone: 'pool', d: dd, w: 1, dp, poolId};
    const mw = zp.matWidth * (0.6 + 0.8 * n2);
    const q = 0.62 * n1 + 0.38 * n2 + 0.18 * smooth(0.5, 7, dp) - 0.12 + 0.14 * (1 - smooth(0.5, 5, -dd));
    const w = clamp(1 - 0.03 * Math.min(dp, 10) - 0.5 * smooth(tHollow - 0.1, tHummock + 0.1, q), 0.3, 1);
    if (dp < mw) return {zone: 'mat', d: dd, w: Math.max(w, 0.92), dp, poolId};
    const zone = q < tHollow ? 'hollow' : q > tHummock ? 'hummock' : 'lawn';
    return {zone, d: dd, w, dp, poolId};
  }

  const deltaAt = (x, z) => bilinear(delta, g, x, z, 0);
  const edgeAt = (x, z) => {
    const dd = bilinear(d, g, x, z, 99), dp = bilinear(pools.dp, g, x, z, 99);
    return Math.min(0.2 + 0.25 * Math.abs(dd), 0.15 + 0.2 * Math.abs(dp), 2);
  };
  const bounds = {minX: g.x0, minZ: g.z0, maxX: g.x0 + (g.nx - 1) * h, maxZ: g.z0 + (g.nz - 1) * h};
  const poolRows = pools.list.map(p => ({id: p.id, outline: p.outline, holes: p.holes, level: round4(p.level),
    depth: round2(p.depth), area: round2(p.area), center: p.center, parts: p.parts}));
  const water = pools.list.reduce((s, p) => s + p.area, 0);
  if (isBog && spec.pools.count === undefined && spec.pools.coverage - water / Math.max(1, fittedArea) > 0.05)
    reasons.push('open water capped at ' + Math.round(100 * water / Math.max(1, fittedArea)) + '% (requested ' + Math.round(100 * spec.pools.coverage) +
      '%): pools keep a ' + round2(pools.minShore) + ' m mire strip along the margin');
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  let spill = Infinity;
  for (let i = 0; i < g.n; i++) if (sdF[i] > 0 && sdF[i] <= rimW) spill = Math.min(spill, h0[i]);
  let maxDepth = 0;
  if (!isBog) for (let i = 0; i < g.n; i++) if (d[i] < 0) maxDepth = Math.max(maxDepth, L - (h0[i] + delta[i]));
  mark('zones+stats');
  const report = {
    requested, fitted: {area: round2(fittedArea), perimeter: round2(ringLength(outline)), vertices: outline.length},
    hausdorff: round2(hausdorff(ring, outline)), level: round4(L), spillLevel: round4(spill), pinned,
    maxCut: round2(stats.cutMax), maxFill: round2(stats.fillMax), maxPeat: round2(stats.peatMax),
    volume: {cut: round1(stats.cut), fill: round1(stats.fill), peat: round1(stats.peat), basins: round1(stats.basin)},
    pools: {count: poolRows.length, area: round2(water), coverage: round2(water / Math.max(1, fittedArea)), requested: spec.pools.coverage},
    reasons, repairs, conflicts, feasible: true, cell: h, ms: round1(ms), timing, type: spec.type,
    depth: isBog ? undefined : round2(maxDepth),
  };
  return {
    id: spec.id, type: spec.type, seed: spec.seed, outline, level: L, pools: poolRows,
    optics: spec.optics, depth: isBog ? Math.max(0, ...poolRows.map(p => p.depth)) : maxDepth,
    earthwork: {cutMax: stats.cutMax, fillMax: stats.fillMax, volume: {cut: stats.cut, fill: stats.fill, peat: stats.peat, basins: stats.basin},
      delta: deltaAt, apply: (x, z, hh) => hh + deltaAt(x, z), edgeAt, bounds},
    zones: {at, widths, names: isBog ? BOG_ZONES : LAKE_ZONES},
    inside: (x, z) => bilinear(d, g, x, z, 1) < 0,
    distance: (x, z) => at(x, z).d,
    marginTrees: spec.marginTrees,
    // Lakes and ponds: the shore reaches the banks above follow (t63).
    ...(isBog ? {} : {shoreHabitat: habitat}),
    report,
    raster: {grid: g, d, dp: pools.dp, label: pools.label, delta, h0},
  };
}

function generatePools(spec, g, d, h0c, gc, L) {
  const {coverage = 0.15, count: fixedCount} = spec.pools;
  const h = g.h, matW = spec.zones.matWidth;
  const minShore = matW + 1.0;
  const rand = mulberry(spec.seed ^ 0x3c6ef372);
  let bogArea = 0;
  const interior = [];
  for (let i = 0; i < g.n; i++) { if (d[i] < 0) bogArea++; if (d[i] < -minShore) interior.push(i); }
  bogArea *= h * h;
  const empty = {list: [], label: new Int32Array(g.n).fill(-1), dp: new Float32Array(g.n).fill(99), minShore};
  if (!interior.length || coverage <= 0 || fixedCount === 0) return empty;
  const target = clamp(coverage, 0, 0.95) * bogArea;
  // Contour direction from the broad slope; else parallel to the shore.
  const hs = blur(h0c, gc, 3);
  const dirAt = (x, z) => {
    const e = gc.h;
    const gx = (bilinear(hs, gc, x + e, z, NaN) - bilinear(hs, gc, x - e, z, NaN)) / (2 * e);
    const gz = (bilinear(hs, gc, x, z + e, NaN) - bilinear(hs, gc, x, z - e, NaN)) / (2 * e);
    if (Number.isFinite(gx) && Number.isFinite(gz) && Math.hypot(gx, gz) > 0.015) {
      const l = Math.hypot(gx, gz); return [-gz / l, gx / l];
    }
    const dx = bilinear(d, g, x + h, z) - bilinear(d, g, x - h, z), dz = bilinear(d, g, x, z + h) - bilinear(d, g, x, z - h);
    const l = Math.hypot(dx, dz) || 1;
    return [-dz / l, dx / l];
  };
  // Implicit field: smooth union of warped ellipses, softly clipped to the
  // interior so pools keep a strip of mire from the margin. Seeds are added
  // (truncated Pareto sizes: many small, a few large) until the requested
  // open-water fraction is reached; joins grow with coverage.
  const F = new Float32Array(g.n).fill(50), Fc = new Float32Array(g.n).fill(50), clip = new Float32Array(g.n);
  for (let i = 0; i < g.n; i++) clip[i] = d[i] + minShore;
  const ks = 0.5, kc = 0.6;
  const smin = (a, c) => { const t = clamp(0.5 + 0.5 * (c - a) / ks, 0, 1); return c + (a - c) * t - ks * t * (1 - t); };
  const smaxC = (a, c) => { const t = clamp(0.5 + 0.5 * (a - c) / kc, 0, 1); return c + (a - c) * t + kc * t * (1 - t); };
  let wet = 0;
  const stamp = s => {
    const R = s.a * 1.7 + 2;
    const i0 = Math.max(0, Math.floor((s.x - R - g.x0) / h)), i1 = Math.min(g.nx - 1, Math.ceil((s.x + R - g.x0) / h));
    const j0 = Math.max(0, Math.floor((s.z - R - g.z0) / h)), j1 = Math.min(g.nz - 1, Math.ceil((s.z + R - g.z0) / h));
    const wl = Math.max(1.2, 0.9 * s.b);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = g.x0 + i * h - s.x, z = g.z0 + j * h - s.z;
      let u = x * s.dir[0] + z * s.dir[1], v = -x * s.dir[1] + z * s.dir[0];
      u += 0.35 * s.b * (2 * vnoise(u / wl, v / wl, s.warp) - 1);
      v += 0.30 * s.b * (2 * vnoise(u / wl + 9.1, v / wl - 3.7, s.warp + 1) - 1);
      const e = Math.hypot(u / s.a, v / s.b);
      const gr = Math.hypot(u / (s.a * s.a), v / (s.b * s.b));
      const sd = e < 1e-3 ? -s.b : (e - 1) * e / Math.max(gr, 1e-6);
      const p = j * g.nx + i;
      F[p] = smin(F[p], Math.max(-s.b, sd));
      const was = Fc[p] < 0;
      Fc[p] = smaxC(F[p], clip[p]);
      wet += (Fc[p] < 0) - was;
    }
  };
  const amin = 1.0 + 3 * coverage, amax = Math.max(3, Math.min(0.3 * target + 2, 0.4 * interior.length * h * h, 600));
  const pJoin = 0.22 + 0.45 * coverage, gap = matW * (1.2 - coverage);
  const seeds = [];
  let sizes = null;
  if (fixedCount !== undefined) {
    sizes = Array.from({length: Math.min(fixedCount, 200)}, () => Math.min(amax, amin * Math.pow(1 - rand(), -1 / 1.15)));
    const total = sizes.reduce((x, y) => x + y, 0);
    sizes = sizes.map(a => a * clamp(target / total, 0.3, 3)).sort((x, y) => y - x);
  }
  for (let n = 0, fails = 0; fails < 60 && n < 220; n++) {
    if (sizes ? n >= sizes.length : wet * h * h >= target) break;
    const area = sizes ? sizes[n] : Math.min(amax, amin * Math.pow(1 - rand(), -1 / 1.15));
    const ar = 1.5 + 2.0 * rand();
    const a = Math.sqrt(area * ar / Math.PI), b = area / (Math.PI * a);
    let placed = null;
    const join = seeds.length && rand() < pJoin;
    for (let tr = 0; tr < 40 && !placed; tr++) {
      let x, z;
      const joining = join && tr < 12;
      if (joining) {
        const o = seeds[Math.floor(rand() * seeds.length)], sg = rand() < 0.5 ? -1 : 1;
        const lat = (rand() - 0.5) * o.b;
        x = o.x + o.dir[0] * sg * (o.a + 0.7 * a) - o.dir[1] * lat;
        z = o.z + o.dir[1] * sg * (o.a + 0.7 * a) + o.dir[0] * lat;
      } else {
        const p = interior[Math.floor(rand() * interior.length)];
        x = g.x0 + (p % g.nx) * h + (rand() - 0.5) * h; z = g.z0 + Math.floor(p / g.nx) * h + (rand() - 0.5) * h;
      }
      if (bilinear(d, g, x, z, 1) > -(minShore + 0.6 * b)) continue;
      if (!joining && seeds.some(o => Math.hypot(o.x - x, o.z - z) < 0.8 * (o.b + b) + 0.25 * (o.a + a) + gap)) continue;
      placed = [x, z];
    }
    if (!placed) { fails++; continue; }
    const dir = dirAt(...placed), turn = (rand() - 0.5) * 0.6;
    const c = Math.cos(turn), sn = Math.sin(turn);
    const s = {x: placed[0], z: placed[1], a, b, dir: [c * dir[0] - sn * dir[1], sn * dir[0] + c * dir[1]], warp: rand() * 1000 | 0};
    seeds.push(s);
    stamp(s);
  }
  if (globalThis.__bogDebug) console.log("seeds", seeds.length, "wet", wet * h * h, "target", target, seeds[0]);
  if (!seeds.length) return empty;
  const thr = 0;
  for (let i = 0; i < g.n; i++) F[i] = Fc[i];
  let W = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) W[i] = F[i] < thr ? 1 : 0;
  W = opening(W, g, 0.4); // no slivers of water narrower than ~0.8 m
  const {label: lab, sizes: cs} = components(W, g.nx, g.nz);
  // Order pools deterministically: largest first.
  const order = cs.map((n, i) => ({n, i})).filter(o => o.n * h * h >= 0.6).sort((a, c) => c.n - a.n || a.i - c.i);
  const remap = new Int32Array(cs.length).fill(-1);
  order.forEach((o, r) => { remap[o.i] = r; });
  for (let i = 0; i < g.n; i++) if (W[i] && remap[lab[i]] < 0) W[i] = 0;
  const nearest = new Int32Array(g.n);
  let dp = signedDistance(W, g, nearest);
  const sq = new Float32Array(g.n);
  for (let i = 0; i < g.n; i++) sq[i] = dp[i] > 0 ? (dp[i] / h + 0.5) ** 2 : 0;
  dp = blur(dp, g, 0.25);
  // Nearest pool label within 3 m (exact, from the distance transform).
  const label = new Int32Array(g.n).fill(-1), maxD2 = (3 / h) ** 2 + 1e-6;
  for (let i = 0; i < g.n; i++) if (nearest[i] >= 0 && sq[i] <= maxD2) label[i] = remap[lab[nearest[i]]];
  const list = order.map((o, r) => ({id: spec.id + '-pool-' + (r + 1), area: o.n * h * h, parts: 0, holes: [], outline: [], center: [0, 0]}));
  for (const s of seeds) {
    const i = clamp(Math.round((s.x - g.x0) / h), 0, g.nx - 1), j = clamp(Math.round((s.z - g.z0) / h), 0, g.nz - 1);
    const q = label[j * g.nx + i];
    if (q >= 0 && W[j * g.nx + i]) list[q].parts++;
  }
  const cx = new Float64Array(list.length), cz = new Float64Array(list.length);
  for (let i = 0; i < g.n; i++) if (W[i]) { const q = label[i]; cx[q] += g.x0 + (i % g.nx) * h; cz[q] += g.z0 + Math.floor(i / g.nx) * h; }
  for (let q = 0; q < list.length; q++) {
    const n = list[q].area / (h * h);
    list[q].center = [round2(cx[q] / n), round2(cz[q] / n)];
    const a = list[q].area;
    list[q].depth = clamp(0.3 + 0.12 * Math.sqrt(a), 0.3, 1.1);
    list[q].bank = clamp(0.35 + 0.12 * Math.sqrt(a), 0.45, 1.5);
  }
  const loopsP = contours(dp, g);
  // The marching-squares direction convention: outer rings share the sign
  // of the largest loop; opposite loops are islands.
  const sgn = Math.sign(loopsP.reduce((a, l) => { const v = ringArea(l); return Math.abs(v) > Math.abs(a) ? v : a; }, 0)) || 1;
  // Owner of a loop: the majority label along it (labels reach 3 m out).
  // Pools a few cm apart can share one loop after the blur; the loop then
  // belongs to the pool with most of its rim and the other pool is folded
  // into it (one water surface, one level), never dropped.
  const votesOf = loop => {
    const votes = new Map();
    for (const [x, z] of loop) {
      const i = clamp(Math.round((x - g.x0) / h), 0, g.nx - 1), j = clamp(Math.round((z - g.z0) / h), 0, g.nz - 1);
      const q = label[j * g.nx + i];
      if (q >= 0) votes.set(q, (votes.get(q) ?? 0) + 1);
    }
    return votes;
  };
  const owned = [];
  for (const loop of loopsP) {
    const area = sgn * ringArea(loop);
    const votes = votesOf(loop);
    if (!votes.size) continue;
    const q = [...votes].reduce((a, c) => c[1] > a[1] || (c[1] === a[1] && c[0] < a[0]) ? c : a)[0];
    const ringR = resampleRing(orientPositive(loop), 0.35);
    if (area > 0) {
      owned.push({q, votes});
      if (area > Math.abs(ringArea(list[q].outline))) list[q].outline = ringR;
    } else if (-area > 0.3) list[q].holes.push(ringR);
  }
  const into = list.map((_, q) => q);
  for (let q = 0; q < list.length; q++) {
    if (list[q].outline.length) continue;
    let best = -1, n = 0;
    for (const o of owned) if (list[o.q].outline.length && (o.votes.get(q) ?? 0) > n) { n = o.votes.get(q); best = o.q; }
    if (best < 0) continue;
    into[q] = best;
    const a = list[best], b = list[q], w = a.area + b.area;
    a.center = [round2((a.center[0] * a.area + b.center[0] * b.area) / w), round2((a.center[1] * a.area + b.center[1] * b.area) / w)];
    a.area = w; a.parts += b.parts;
    a.depth = clamp(0.3 + 0.12 * Math.sqrt(w), 0.3, 1.1);
    a.bank = clamp(0.35 + 0.12 * Math.sqrt(w), 0.45, 1.5);
  }
  for (const p of list) {
    // A hole is any loop that is not the outer one.
    p.holes = p.holes.filter(hh => Math.abs(ringArea(hh)) < Math.abs(ringArea(p.outline)));
  }
  // Keep label indices aligned with the returned list.
  const keep = new Int32Array(list.length).fill(-1), kept = [];
  list.forEach((p, q) => { if (p.outline.length) { keep[q] = kept.length; kept.push(p); } });
  for (let q = 0; q < list.length; q++) if (keep[q] < 0 && into[q] !== q) keep[q] = keep[into[q]];
  kept.forEach((p, q) => { p.id = spec.id + '-pool-' + (q + 1); });
  for (let i = 0; i < g.n; i++) if (label[i] >= 0) label[i] = keep[label[i]];
  return {list: kept, label, dp, minShore};
}

function emptyBog(spec, requested, reasons, t0, repairs = [], conflicts = []) {
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return {
    id: spec.id, type: spec.type, seed: spec.seed, outline: [], level: NaN, pools: [], optics: spec.optics, depth: 0,
    earthwork: {cutMax: 0, fillMax: 0, volume: {cut: 0, fill: 0, peat: 0}, delta: () => 0, apply: (x, z, h) => h, edgeAt: () => Infinity, bounds: null},
    zones: {at: () => ({zone: 'forest', d: Infinity, w: 0.3, dp: Infinity, poolId: null}), widths: {}, names: spec.type === 'bog' ? BOG_ZONES : LAKE_ZONES},
    inside: () => false, distance: () => Infinity, marginTrees: spec.marginTrees,
    report: {requested, fitted: {area: 0, perimeter: 0, vertices: 0}, hausdorff: Infinity, level: null, maxCut: 0, maxFill: 0,
      volume: {cut: 0, fill: 0, peat: 0}, pools: {count: 0, area: 0, coverage: 0}, reasons, repairs, conflicts, feasible: false, ms: round1(ms), type: spec.type},
  };
}
function count(m) { let n = 0; for (let i = 0; i < m.length; i++) n += m[i]; return n; }
const round1 = v => Math.round(v * 10) / 10;
const round2 = v => Math.round(v * 100) / 100;
