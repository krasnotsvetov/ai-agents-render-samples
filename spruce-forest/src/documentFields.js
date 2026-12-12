export function record(value, path) {
  if (!value || Array.isArray(value) || typeof value !== 'object')
    throw new TypeError(path + ' must be an object');
}

export function fields(value, path, allowed) {
  record(value, path);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(path + '.' + key + ' is unknown');
  }
}

export function finite(value, path, min = -Infinity, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError(path + ' must be a finite number in [' + min + ', ' + max + ']');
}

export function radialGeometry(region, path, ids) {
  if (typeof region.id !== 'string' || !region.id.trim() || ids.has(region.id))
    throw new TypeError(path + '.id must be a unique nonempty string');
  ids.add(region.id);
  finite(region.x, path + '.x');
  finite(region.z, path + '.z');
  finite(region.radius, path + '.radius');
  if (region.radius <= 0) throw new RangeError(path + '.radius must be positive');
  finite(region.feather, path + '.feather', 0, region.radius);
}

export function seed32(value, path) {
  if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)
    throw new RangeError(path + ' must be a signed 32-bit integer');
}

export function discHalfExtent(region) {
  return Math.max(Math.abs(region.x), Math.abs(region.z)) + region.radius;
}
