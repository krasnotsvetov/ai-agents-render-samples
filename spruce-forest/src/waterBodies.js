// Scene-level water bodies: fit every authored lake, bog and pond once per
// world revision and expose one reservation path, a hydrology adapter and
// the inspection rows. Pure CPU; the water renderer (t57) carves the basins
// from `earthwork` and draws the surfaces, the mire (t59) reads `bogs`.
import {BOG_DEFAULTS, fitWaterBody} from './bogFit.js';
import {waterBodies} from './bogDocument.js';
import {makeBaseHeight} from './terrain.js';
import {LAKE_LIMITS} from './lake.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function hash01(x, z, seed) {
  let k = Math.imul(Math.round(x * 97) | 0, 0x6d2b79f5) ^ Math.imul(Math.round(z * 97) | 0, 0x165667b1) ^ seed;
  k = Math.imul(k ^ (k >>> 16), 0x45d9f3b);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}

// settings: resolved ground settings ({ground, seed, water}); road: the road
// field (edgeDistanceAt/sample) or null; extent: playable patch width (m).
// The playable width the planner fits water on (the base landform outside it
// turns into the surrounding hills).
export const sceneWaterExtent = (settings, road) => Math.max(30, 2 * (settings.groundHalfExtent ?? 0), road?.extent ?? 0);

// cache (optional Map, the editor's): fits reused for unchanged bodies; the
// caller keeps one cache per road field.
export function fitSceneWater(settings, road, {extent = 30, heroRadius = 2.6, heightAt, cache = null} = {}) {
  const specs = settings.water === false ? [] : waterBodies(settings.ground);
  if (!specs.length) return null;
  const seed = settings.seed ?? 1729;
  let base = heightAt;
  const height = () => base ??= makeBaseHeight({road, seed, extent});
  const protect = [{kind: 'tree', id: 'hero', x: 0, z: 0, r: heroRadius}];
  const fits = [];
  for (const spec of specs) {
    // Forms and the shore seed shape the actual bank. Only population
    // densities may share a fitted grid across edits in the Water tool.
    const {shore = {}, ...basin} = spec;
    const {reeds, lilies, boulders, logs, ...bank} = shore;
    const key = cache && !heightAt ? JSON.stringify([basin, bank, seed, extent, heroRadius]) : null;
    const density = key && JSON.stringify([reeds, lilies, boulders, logs]);
    const hit = key && cache.get(key);
    let fit;
    if (hit) {
      fit = hit.fit;
      if (density !== hit.density && fit.shoreHabitat) {
        fit = {...fit, report: {...fit.report}, shoreHabitat: {...fit.shoreHabitat, shore}};
        cache.set(key, {...hit, fit, density});
      }
      fit.report.conflicts = hit.conflicts.map(c => ({...c}));
    } else {
      fit = fitWaterBody(spec, height(), {road: road?.edgeDistanceAt ? road : null, protect});
      if (key) cache.set(key, {fit, density, conflicts: fit.report.conflicts.map(c => ({...c}))});
    }
    // Bodies do not overlap: an earlier body keeps its ground.
    for (const other of fits) {
      if (!other.outline.length || !fit.outline.length) continue;
      const hit = fit.outline.find(([x, z]) => other.zones.at(x, z).d < 0);
      if (hit) fit.report.conflicts.push({kind: 'water', id: other.id, reason: 'shore overlaps an earlier water body', x: hit[0], z: hit[1]});
    }
    fits.push(fit);
  }
  const live = fits.filter(f => f.outline.length);
  const nearest = (x, z) => {
    let best = null, bd = Infinity;
    for (const f of live) {
      const b = f.earthwork.bounds;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const q = f.zones.at(x, z);
      if (q.d < bd) { bd = q.d; best = {fit: f, q}; }
    }
    return best;
  };
  const delta = (x, z) => {
    let s = 0;
    for (const f of live) s += f.earthwork.delta(x, z);
    return s;
  };
  const edgeAt = (x, z) => {
    let e = Infinity;
    for (const f of live) {
      const b = f.earthwork.bounds;
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) e = Math.min(e, f.earthwork.edgeAt(x, z));
    }
    return e;
  };
  // Open water at (x,z) after the earthwork: lakes/ponds at their level,
  // bog pools at their own level. Ground height is the caller's final surface.
  const waterAt = (x, z, ground = null) => {
    const n = nearest(x, z);
    if (!n) return null;
    const {fit, q} = n;
    if (fit.type === 'bog') {
      if (!(q.dp < 0) || !q.poolId) return null;
      const pool = fit.pools.find(p => p.id === q.poolId);
      return {id: pool.id, body: fit.id, kind: 'pool', level: pool.level, depth: ground == null ? undefined : Math.max(0, pool.level - ground)};
    }
    if (q.d >= 0) return null;
    return {id: fit.id, body: fit.id, kind: fit.type, level: fit.level, depth: ground == null ? q.depth : Math.max(0, fit.level - ground)};
  };
  // Interim hydrology for the mire until the water renderer publishes its
  // own: shore distance is to open water (+ on land), wetness the zone proxy.
  const bounds = live.reduce((b, f) => ({minX: Math.min(b.minX, f.earthwork.bounds.minX), maxX: Math.max(b.maxX, f.earthwork.bounds.maxX),
    minZ: Math.min(b.minZ, f.earthwork.bounds.minZ), maxZ: Math.max(b.maxZ, f.earthwork.bounds.maxZ)}),
  {minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity});
  const hydrology = live.length ? {
    bounds,
    shoreDistanceAt(x, z) {
      const n = nearest(x, z);
      if (!n) return 99;
      return n.fit.type === 'bog' ? (Number.isFinite(n.q.dp) ? n.q.dp : Math.max(3, n.q.d)) : n.q.d;
    },
    wetnessAt(x, z) {
      let w = 0;
      for (const f of live) {
        const b = f.earthwork.bounds;
        if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
        const edge = Math.min(x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z);
        w = Math.max(w, f.zones.at(x, z).w * clamp(edge / 1.5, 0, 1));
      }
      return w;
    },
    waterAt,
  } : null;

  // Reservation: spruce, natural logs/stones and dry-ground bushes stay off
  // the water; bog lagg and hummocks may keep sparse, stunted spruce.
  const treeSite = (x, z, r) => {
    const n = nearest(x, z);
    if (!n) return {ok: true};
    const {fit, q} = n;
    if (fit.type !== 'bog') return {ok: q.d >= 1.5 + r};
    const share = fit.marginTrees ?? BOG_DEFAULTS.marginTrees;
    if (q.d >= (fit.zones.widths.lagg ?? 5) + r) return {ok: true};
    const lagg = q.d >= 1.0 + r, hummock = q.zone === 'hummock' && q.d < -1.5;
    if (!lagg && !hummock) return {ok: false};
    const keep = hash01(x, z, fit.seed) < share * (hummock ? 0.4 : 1);
    return {ok: keep, stunt: hummock ? 0.38 + 0.2 * hash01(z, x, fit.seed + 1) : 0.5 + 0.3 * hash01(z, x, fit.seed + 2)};
  };
  const reserve = {
    intersects(x, z, r) { return !treeSite(x, z, r).ok; },
    // A bog retains a fraction of stems on lagg and raised hummocks. Root
    // discs belong to that same stem: their clearance depends on the wet
    // habitat and physical shore, never on a new establishment lottery.
    treeSite,
    rootIntersects(x,z,r) {
      const n = nearest(x,z);
      if (!n) return false;
      const {fit,q} = n;
      if (fit.type !== 'bog') return q.d < 1.5 + r;
      if (q.d >= 1 + r) return false;
      return q.zone !== 'hummock' || q.d >= -1.5-r || q.dp < r+1.1;
    },
    propClear(x, z, r) {
      const n = nearest(x, z);
      return !n || n.q.d >= r + 0.6;
    },
    bushReason(x, z, r) {
      const n = nearest(x, z);
      if (!n) return null;
      const {fit, q} = n;
      if (fit.type !== 'bog') return q.d < r + 0.2 ? 'water' : null;
      if (q.d >= 0) return null;
      return q.zone === 'hummock' || q.zone === 'lawn' ? null : 'bog';
    },
    // Scale down spruce that the margin share kept in the lagg or on hummocks.
    stunt(trees) {
      let n = 0;
      for (const [i, t] of trees.entries()) {
        if (!i || t.stunted) continue;
        const s = treeSite(t.x, t.z, 0);
        if (s.stunt) { t.scale *= s.stunt; t.stunted = true; n++; }
      }
      return n;
    },
  };

  const round = v => Math.round(v * 1e4) / 1e4;
  function inspect() {
    const lakes = [], bodies = [], bogs = [];
    for (const f of fits) {
      const r = f.report;
      const row = {id: f.id, type: f.type, requested: r.requested, fitted: r.fitted, level: Number.isFinite(f.level) ? round(f.level) : null,
        depth: r.depth ?? null, outline: f.outline.map(p => p.slice()), optics: {...f.optics},
        pools: f.pools.map(p => ({id: p.id, level: p.level, depth: p.depth, area: p.area, center: p.center.slice()})),
        report: structuredClone(r)};
      bodies.push(row);
      if (f.type === 'bog') {
        bogs.push(row);
        for (const p of f.pools) lakes.push({id: p.id, body: f.id, kind: 'pool', level: p.level, depth: p.depth, area: p.area,
          center: p.center.slice(), outline: p.outline.map(q => q.slice())});
      } else if (f.outline.length) {
        lakes.push({id: f.id, body: f.id, kind: f.type, level: round(f.level), depth: r.depth, area: r.fitted.area,
          center: centroid(f.outline), outline: f.outline.map(q => q.slice())});
      }
    }
    return {bodies, lakes, bogs};
  }
  // One effective wetness for vegetation: bog interior saturation from the
  // zone field (zones.w), lake/pond shore fringes, and (when the water
  // renderer publishes one) its lake-field wetness via setLakeField().
  let lakeField = null;
  const wetnessAt = (x, z, finishedHeightAt = null) => {
    const own = hydrology ? hydrology.wetnessAt(x, z) : 0;
    return Math.max(own, lakeField?.wetnessAt?.(x, z, finishedHeightAt) ?? 0);
  };
  // Entries for the shared lake field (src/lake.js), drawn as fitted: one per
  // lake/pond and one per bog pool at that pool's own level, so the drawn
  // surface, the carved bed and waterAt agree. Beyond the field's capacity,
  // bodies are reported, not drawn.
  function lakeEntries(authored = settings.ground?.water?.lakes?.length ?? 0) {
    const out = [];
    const full = f => {
      f.report.conflicts.push({kind: 'water', id: f.id, reason: 'the lake field holds at most ' + LAKE_LIMITS.maxSurfaces + ' water surfaces; this body has no water surface'});
    };
    for (const f of live) {
      const optics = f.optics?.preset;
      if (f.type === 'bog') {
        if (authored + out.length + f.pools.length > LAKE_LIMITS.maxSurfaces) { full(f); continue; }
        for (const p of f.pools) out.push({id: p.id, body: f.id, outline: p.outline, rings: [p.outline, ...(p.holes ?? [])], fitted: true, kind: 'pool',
          level: p.level, maxDepth: Math.max(0.2, p.depth), optics: optics ?? 'bogpool'});
      } else {
        if (authored + out.length >= LAKE_LIMITS.maxSurfaces) { full(f); continue; }
        out.push({id: f.id, body: f.id, outline: f.outline, fitted: true, kind: f.type, level: f.level, maxDepth: Math.max(0.2, f.depth), optics,
          beachAt: f.shoreHabitat?.beachAt ?? ((x, z) => { const q = f.zones.at(x, z); return q.bank === 'sand' ? 1 : q.bank === 'rock' ? 0.3 : 0; })});
      }
    }
    return out;
  }
  return {fits, bogs: live.filter(f => f.type === 'bog'), bodies: live, reserve, hydrology, wetnessAt, lakeEntries,
    setLakeField(field) { lakeField = field; }, earthwork: {delta, edgeAt, bounds},
    waterAt, zoneAt: (x, z) => nearest(x, z)?.q ?? null,
    shoreAt(x,z) {
      const r=nearest(x,z)?.fit.shoreHabitat?.near(x,z);
      return r ? {body:r.body,id:r.id,form:r.form,level:r.level} : null;
    }, inspect};
}

function centroid(ring) {
  let x = 0, z = 0;
  for (const p of ring) { x += p[0]; z += p[1]; }
  return [Math.round(x / ring.length * 100) / 100, Math.round(z / ring.length * 100) / 100];
}
