import {discHalfExtent, fields, finite, radialGeometry, seed32} from './documentFields.js';
import {createRegionQuery} from './radialRegions.js';

export function validateGrassDocument(section) {
  fields(section, 'grass', ['enabled', 'seed', 'density', 'regions']);
  if ('enabled' in section && typeof section.enabled !== 'boolean')
    throw new TypeError('grass.enabled must be a boolean');
  if ('seed' in section) seed32(section.seed, 'grass.seed');
  if ('density' in section) finite(section.density, 'grass.density', 0);
  if (!('regions' in section)) return;
  if (!Array.isArray(section.regions)) throw new TypeError('grass.regions must be an array');
  const ids = new Set();
  for (const [i, region] of section.regions.entries()) {
    const path = 'grass.regions[' + i + ']';
    fields(region, path, ['id', 'x', 'z', 'radius', 'feather', 'density', 'cover']);
    radialGeometry(region, path, ids);
    // density multiplies the natural growth; cover sets the final cover.
    if (('density' in region) === ('cover' in region))
      throw new TypeError(path + ' needs exactly one of density or cover');
    if ('density' in region) finite(region.density, path + '.density', 0);
    else finite(region.cover, path + '.cover', 0, 1);
  }
}

// Regions blend in painter's order. A density region scales the natural
// habitat; a cover region interpolates toward a target final cover. The
// result is affine in the natural value v: final = densityAt * v + coverAt,
// before the generator's stem and road tread exclusions. Habitat
// suitability, soil and road exclusion remain the generator's.
export function resolveGrassSettings(section, {enabled = true, seed = 1729} = {}) {
  if (section !== undefined) validateGrassDocument(section);
  const regions = section?.regions ?? [];
  if (section !== undefined) enabled = section.enabled ??
    (section.seed !== undefined || section.density !== undefined || regions.length > 0);
  seed = section?.seed ?? seed;
  const background = section?.density ?? 1;
  let halfExtent = 0;
  if (enabled) for (const region of regions) halfExtent = Math.max(halfExtent, discHalfExtent(region));
  const query = enabled && regions.length ? createRegionQuery(regions) : null;
  function densityAt(x, z) {
    if (!enabled) return 0;
    let value = background;
    if (query) for (const {region, opacity} of query(x, z))
      value = (1 - opacity) * value + opacity * (region.density ?? 0);
    return value;
  }
  const targets = regions.some(region => 'cover' in region);
  function coverAt(x, z) {
    if (!enabled || !targets) return 0;
    let value = 0;
    for (const {region, opacity} of query(x, z))
      value = (1 - opacity) * value + opacity * (region.cover ?? 0);
    return value;
  }
  return {enabled, seed, densityAt, coverAt: targets ? coverAt : undefined, halfExtent};
}
