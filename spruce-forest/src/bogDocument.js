// ground.water: authored water bodies (lake, bog, pond) and their generator
// settings. The fitted shore, level, pools, earthwork and zones are derived
// on load (src/bogFit.js) and never stored, except an optional pinned level.
//
//   water.bodies: [{id, type:'lake'|'bog'|'pond', perimeter:[[x,z]...], ...}]
//   water.bogs:   alias, entries without `type` are bogs
//   water.lakes:  authored lake outlines drawn as given (src/lake.js schema)
// Lists roundtrip unchanged; waterBodies() returns the fitted ones, typed.
// A river (type 'river': centerline + width + a graded falling level, reusing
// the road spline) is a planned extension and is rejected until it exists.
import {fields, finite, seed32} from './documentFields.js';
import {validateShore} from './shore/habitat.js';
import {waterPerimeterBounds} from './bogFit.js';

const COMMON = ['id', 'type', 'perimeter', 'seed', 'level', 'fit', 'optics', 'shore', 'enabled'];
const BY_TYPE = {
  bog: ['pools', 'zones', 'marginTrees'],
  lake: ['depth', 'profile', 'shoreBand'],
  pond: ['depth', 'profile', 'shoreBand'],
};
const PRESETS = ['clear', 'humic', 'bogpool'];
// Shore schema: validated by the shore habitat (t63, src/shore/habitat.js).
export {shoreForms as SHORE_FORMS} from './shore/habitat.js';
export const SHORE_DRESSING = ['reeds', 'lilies', 'boulders', 'logs'];

function validateBody(body, path, ids, aliasType) {
  const type = body?.type ?? aliasType;
  if (type === 'river') throw new RangeError(path + '.type river is not supported yet (planned: centerline, width and a graded falling level)');
  if (!BY_TYPE[type]) throw new TypeError(path + '.type must be lake, bog or pond');
  if (aliasType && 'type' in body && body.type !== aliasType) throw new TypeError(path + '.type must be ' + aliasType + ' in this list');
  fields(body, path, [...COMMON, ...BY_TYPE[type]]);
  if (typeof body.id !== 'string' || !body.id.trim() || ids.has(body.id))
    throw new TypeError(path + '.id must be a unique nonempty string (across all water bodies)');
  ids.add(body.id);
  if (!Array.isArray(body.perimeter) || body.perimeter.length < 3 || body.perimeter.length > 4096)
    throw new TypeError(path + '.perimeter must list 3 to 4096 [x,z] points');
  for (const [k, p] of body.perimeter.entries()) {
    if (!Array.isArray(p) || p.length !== 2) throw new TypeError(path + '.perimeter[' + k + '] must be [x,z]');
    finite(p[0], path + '.perimeter[' + k + '][0]', -1e5, 1e5);
    finite(p[1], path + '.perimeter[' + k + '][1]', -1e5, 1e5);
  }
  if ('seed' in body) seed32(body.seed, path + '.seed');
  if ('level' in body) finite(body.level, path + '.level', -1e4, 1e4);
  if ('enabled' in body && typeof body.enabled !== 'boolean') throw new TypeError(path + '.enabled must be a boolean');
  if ('fit' in body) {
    fields(body.fit, path + '.fit', ['maxCut', 'maxFill', 'maxSlope', 'lobes', 'damFraction']);
    if ('maxCut' in body.fit) finite(body.fit.maxCut, path + '.fit.maxCut', 0, 3);
    if ('maxFill' in body.fit) finite(body.fit.maxFill, path + '.fit.maxFill', 0, 3);
    if ('maxSlope' in body.fit) finite(body.fit.maxSlope, path + '.fit.maxSlope', 0.05, 1.5);
    if ('lobes' in body.fit) finite(body.fit.lobes, path + '.fit.lobes', 0, 1);
    if ('damFraction' in body.fit) finite(body.fit.damFraction, path + '.fit.damFraction', 0, 1);
  }
  if ('optics' in body) {
    // Water optics belong to the water renderer; presets plus finite tuning.
    const o = body.optics;
    fields(o, path + '.optics', ['preset', 'tint', 'clarity', 'absorption', 'scatter', 'roughness']);
    if ('preset' in o && !PRESETS.includes(o.preset)) throw new TypeError(path + '.optics.preset must be clear, humic or bogpool');
    for (const k of ['clarity', 'absorption', 'scatter', 'roughness']) if (k in o) finite(o[k], path + '.optics.' + k, 0, 1e3);
    if ('tint' in o) {
      if (!Array.isArray(o.tint) || o.tint.length !== 3) throw new TypeError(path + '.optics.tint must be [r,g,b]');
      o.tint.forEach((v, i) => finite(v, path + '.optics.tint[' + i + ']', 0, 1));
    }
  }
  if ('shore' in body) validateShore(body.shore, path + '.shore', type === 'bog');
  if (type === 'bog') {
    if ('marginTrees' in body) finite(body.marginTrees, path + '.marginTrees', 0, 1);
    if ('pools' in body) {
      fields(body.pools, path + '.pools', ['coverage', 'count']);
      if ('coverage' in body.pools) finite(body.pools.coverage, path + '.pools.coverage', 0, 0.95);
      if ('count' in body.pools && (!Number.isSafeInteger(body.pools.count) || body.pools.count < 0 || body.pools.count > 200))
        throw new RangeError(path + '.pools.count must be an integer in [0, 200]');
    }
    if ('zones' in body) {
      fields(body.zones, path + '.zones', ['laggWidth', 'matWidth', 'hummockiness', 'bandWidth']);
      if ('laggWidth' in body.zones) finite(body.zones.laggWidth, path + '.zones.laggWidth', 0, 30);
      if ('matWidth' in body.zones) finite(body.zones.matWidth, path + '.zones.matWidth', 0.2, 6);
      if ('hummockiness' in body.zones) finite(body.zones.hummockiness, path + '.zones.hummockiness', 0, 1);
      if ('bandWidth' in body.zones) finite(body.zones.bandWidth, path + '.zones.bandWidth', 0, 30);
    }
  } else {
    if ('depth' in body) finite(body.depth, path + '.depth', 0.2, 30);
    if ('profile' in body && !['shelf', 'bowl', 'steep'].includes(body.profile)) throw new TypeError(path + '.profile must be shelf, bowl or steep');
    if ('shoreBand' in body) {
      fields(body.shoreBand, path + '.shoreBand', ['beach', 'rock', 'reed']);
      for (const k of ['beach', 'rock', 'reed']) if (k in body.shoreBand) finite(body.shoreBand[k], path + '.shoreBand.' + k, 0, 1);
    }
  }
}

// Validates water.bodies and the water.bogs alias. water.lakes (authored
// outlines for src/lake.js) is validated there; pass its IDs as `taken`.
export function validateWater(water, taken = new Set()) {
  fields(water, 'water', ['bodies', 'bogs']);
  const ids = new Set(taken);
  for (const [key, alias] of [['bodies', undefined], ['bogs', 'bog']]) {
    if (!(key in water)) continue;
    if (!Array.isArray(water[key])) throw new TypeError('water.' + key + ' must be an array');
    water[key].forEach((body, i) => validateBody(body, 'water.' + key + '[' + i + ']', ids, alias));
  }
}

// One typed list of fitted bodies in document order: bodies, then bogs.
// Authored water.lakes go to the lake field as drawn (src/lake.js).
export function waterBodies(ground, {all = false} = {}) {
  const w = ground?.water;
  if (!w) return [];
  const list = [...(w.bodies ?? []), ...(w.bogs ?? []).map(b => ({...b, type: b.type ?? 'bog'}))];
  return all ? list : list.filter(b => b.enabled !== false);
}
export const activeBogs = ground => waterBodies(ground).filter(b => b.type === 'bog');

// Half extent of the playable patch the water bodies (with their shore band)
// ask for; 0 without water so old documents keep their extent.
export function waterHalfExtent(ground) {
  let half = 0;
  for (const body of waterBodies(ground)) {
    const b = waterPerimeterBounds(body);
    half = Math.max(half, -b.minX, -b.minZ, b.maxX, b.maxZ);
  }
  return half;
}
export const bogHalfExtent = waterHalfExtent;
