import {fields, finite, seed32} from './documentFields.js';

// The full-detail planting budget includes the protected hero at the origin.
export const MAX_PLAYABLE_TREES = 1000;
const MAX_RING_TREES = 32768;
const shapeFields = ['polygon', 'x', 'z', 'r'];

function point(value, path, limit = 1e5) {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError(path + ' must be [x,z]');
  value.forEach((v, i) => finite(v, path + '[' + i + ']', -limit, limit));
}

export function polygonArea(points) {
  const [ox, oz] = points[0];
  let sum = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, z] = points[i], [nx, nz] = points[i + 1];
    sum += (x - ox) * (nz - oz) - (nx - ox) * (z - oz);
  }
  return Math.abs(sum) / 2;
}

function validateShape(spec, path) {
  if ('polygon' in spec) {
    if (['x','z','r'].some(k => k in spec)) throw new TypeError(path + ' combines two shapes');
    const p = spec.polygon;
    if (!Array.isArray(p) || p.length < 3 || p.length > 4096) throw new RangeError(path + '.polygon needs 3–4096 vertices');
    p.forEach((v, i) => point(v, path + '.polygon[' + i + ']'));
    if (!polygonArea(p)) throw new RangeError(path + '.polygon has zero area');
  } else {
    point([spec.x, spec.z], path);
    finite(spec.r, path + '.r', .001, 1e5);
  }
}

export function validateTrees(section) {
  fields(section, 'trees', ['stand', 'regions', 'instances', 'exclude', 'farRing']);
  const ids = new Set();
  if ('stand' in section) {
    const s = section.stand;
    fields(s, 'trees.stand', ['count', 'center', 'radius']);
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > MAX_PLAYABLE_TREES)
      throw new RangeError('trees.stand.count must be an integer from 1 to ' + MAX_PLAYABLE_TREES + ' including the hero');
    if ('center' in s) point(s.center, 'trees.stand.center');
    if ('radius' in s) finite(s.radius, 'trees.stand.radius', .001, 1e5);
  }
  for (const key of ['instances', 'regions', 'exclude']) {
    if (!(key in section)) continue;
    if (!Array.isArray(section[key])) throw new TypeError('trees.' + key + ' must be an array');
    for (const [i, s] of section[key].entries()) {
      const path = `trees.${key}[${i}]`;
      if (key === 'exclude') { fields(s, path, shapeFields); validateShape(s, path); continue; }
      fields(s, path, key === 'instances' ? ['id','x','z','scale','seed','lean','bankRoots'] :
        ['id', ...shapeFields, 'density','seed','ageMix','minScale']);
      if (typeof s.id !== 'string' || !s.id.trim() || ids.has(s.id)) throw new TypeError(path + '.id must be a unique nonempty string');
      ids.add(s.id);
      if ('seed' in s) seed32(s.seed, path + '.seed');
      if (key === 'instances') {
        point([s.x, s.z], path);
        if('bankRoots' in s && typeof s.bankRoots!=='boolean')throw new TypeError(path+'.bankRoots must be boolean');
        if ('scale' in s) finite(s.scale, path + '.scale', .05, 2);
        if ('lean' in s) point(s.lean, path + '.lean', .5);
      } else {
        validateShape(s, path);
        finite(s.density, path + '.density', 0, 100);
        if ('minScale' in s) finite(s.minScale, path + '.minScale', .05, 2);
        if ('ageMix' in s) {
          fields(s.ageMix, path + '.ageMix', ['mature','young','recruit']);
          for (const [k,v] of Object.entries(s.ageMix)) finite(v, path + '.ageMix.' + k, 0, 1e6);
          if (!Object.values(s.ageMix).some(v => v > 0)) throw new RangeError(path + '.ageMix needs a positive weight');
        }
      }
    }
  }
  if ('farRing' in section) {
    const s = section.farRing;
    fields(s, 'trees.farRing', ['inner','outer','density','seed']);
    finite(s.inner, 'trees.farRing.inner', 0, 1e5);
    finite(s.outer, 'trees.farRing.outer', s.inner, 1e5);
    if (s.outer <= s.inner) throw new RangeError('trees.farRing.outer must exceed inner');
    finite(s.density, 'trees.farRing.density', 0, 100);
    if ('seed' in s) seed32(s.seed, 'trees.farRing.seed');
    if (ringCount(s) > MAX_RING_TREES) throw new RangeError('trees.farRing exceeds ' + MAX_RING_TREES + ' requested stems');
  }
}

export function ringCount(ring) {
  return Math.round(Math.PI * (ring.outer - ring.inner) * (ring.outer + ring.inner) * ring.density / 100);
}
