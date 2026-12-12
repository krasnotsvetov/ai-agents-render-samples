// Shared terrain surface contributors (t69). A per-world list of local height
// contributors that the terrain applies inside its one height path
// (terrain.js writeSurface), so the drawn mesh, groundHeight/collision,
// normals, LOD tiles and adaptive refinement all see a single surface.
// Landforms (src/landforms.js) are the first client; a terrain-integrated lake
// shoreline (t70) or bog onset (t62) registers the same way. Contributors never
// build their own ground mesh: the terrain owns triangulation, refinement,
// LOD, collision and the single height query (groundHeight = drawn triangles).
//
// A contributor is a plain object:
//   {
//     id, kind,                        // strings ('landform', 'shore', 'mire', ...)
//     order: 0,                        // applied in ascending order (ties: registration)
//     stage: 'base' | 'finish',        // 'base' contributors are part of the base
//                                      // height the water planner fits on
//                                      // (makeBaseHeight); 'finish' run after
//                                      // water fitting. Default 'finish'.
//     bounds: {minX,maxX,minZ,maxZ},   // finite support (world metres)
//     apply(x, z, h, ctx) -> h',       // pure, deterministic, continuous. h is the
//                                      // macro height after earlier contributors;
//                                      // ctx.base is the height before any. Return
//                                      // h itself outside the support.
//     edgeAt?(x, z) -> metres,         // max triangle edge for local adaptive
//                                      // refinement (Infinity = none)
//     materialAt?(x, z, h) -> null | { // blended by the ground material:
//       exposedSoil,  // 0..1 bare steep mineral face (strata, roots)
//       exposure, peat, // optional exposed bank and organic fraction, 0..1
//       horizonY, formDepth, // intact surface elevation and profile depth, metres
//       wet,          // 0..1 damp floor / seep
//       rim,          // 0..1 rounded shoulder (moss, overhanging sod)
//       toe,          // 0..1 foot of a wall (accumulated litter, fines)
//       stream,       // 0..1 wet thalweg
//       carve,        // metres removed (>0) or filled (<0) at this point
//     },
//     retain?: boolean,                // keep fine triangles in distant LOD tiles
//     blocks?(x, z, r, kind) -> bool,  // reservation: 'tree' | 'root' | 'prop' | 'bush'
//     inspect?() -> rows for inspect().ground
//   }
//
// Scope: build the list per planned world from the ground document
// (planGroundScene). There is no process-global registry, so several worlds
// and editor destroy/reopen never share state. No contributors leave every
// height, vertex and index bit-identical.

const inside = (b, x, z, pad = 0) => x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;
const union = list => list.reduce((b, e) => ({minX: Math.min(b.minX, e.bounds.minX), maxX: Math.max(b.maxX, e.bounds.maxX),
  minZ: Math.min(b.minZ, e.bounds.minZ), maxZ: Math.max(b.maxZ, e.bounds.maxZ)}),
{minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity});

export function createSurfaceContributors(initial = []) {
  const list = [];
  const registry = {
    list,
    register(c) {
      if (!c || typeof c.apply !== 'function' || !c.bounds) throw new TypeError('A surface contributor needs apply(x,z,h,ctx) and bounds');
      if (typeof c.id !== 'string' || list.some(e => e.id === c.id)) throw new RangeError('Surface contributor ids must be unique strings: ' + c.id);
      for (const k of ['minX', 'maxX', 'minZ', 'maxZ']) if (!Number.isFinite(c.bounds[k])) throw new RangeError('Surface contributor ' + c.id + ' needs finite bounds');
      list.push(c);
      // Stable ascending order.
      list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      return registry;
    },
    get size() { return list.length; },
    stage(stage) { return list.filter(e => (e.stage ?? 'finish') === stage); },
    get bounds() { return list.length ? union(list) : null; },
  };
  for (const c of initial) registry.register(c);
  return registry;
}

// Compose contributors into the functions the terrain consumes. Returns null
// for an empty list so callers keep their original code path bit-identical.
export function composeSurface(contributors, stage = null) {
  let list = (contributors?.list ?? contributors ?? []).filter(Boolean);
  if (stage) list = list.filter(e => (e.stage ?? 'finish') === stage);
  if (!list.length) return null;
  const apply = (x, z, h) => {
    const ctx = {base: h};
    for (const e of list) if (inside(e.bounds, x, z)) h = e.apply(x, z, h, ctx);
    return h;
  };
  const edgeAt = (x, z, margin = 0) => {
    let edge = Infinity;
    for (const e of list) if (e.edgeAt && inside(e.bounds, x, z, margin)) edge = Math.min(edge, e.edgeAt(x, z, margin));
    return edge;
  };
  // The strongest weight wins per channel.
  const materialAt = (x, z, h) => {
    let out = null;
    for (const e of list) {
      if (!e.materialAt || !inside(e.bounds, x, z)) continue;
      const s = e.materialAt(x, z, h);
      if (!s) continue;
      if (!out) { out = {exposedSoil:0, wet:0, rim:0, toe:0, stream:0, ...s}; continue; }
      if (Number.isFinite(s.horizonY) && (!Number.isFinite(out.horizonY) || (s.exposure ?? 0) >= (out.exposure ?? 0))) {
        out.horizonY = s.horizonY;
        out.formDepth = s.formDepth;
      }
      for (const k of ['exposedSoil', 'wet', 'rim', 'toe', 'stream', 'exposure', 'peat', 'mineral']) out[k] = Math.max(out[k] ?? 0, s[k] ?? 0);
      if (Math.abs(s.carve ?? 0) > Math.abs(out.carve ?? 0)) out.carve = s.carve;
    }
    return out;
  };
  const retained = list.filter(e => e.retain);
  const retain = retained.length ? (x, z) => retained.some(e => inside(e.bounds, x, z) && Number.isFinite(e.edgeAt?.(x, z) ?? Infinity)) : null;
  const blocks = (x, z, r, kind) => list.some(e => e.blocks && inside(e.bounds, x, z, r) && e.blocks(x, z, r, kind));
  return {list, apply, edgeAt, materialAt, retain, blocks, bounds: union(list),
    inside: (x, z, pad = 0) => list.some(e => inside(e.bounds, x, z, pad))};
}
