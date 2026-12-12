// The map's dashed line is the authored spline. The planner snaps tributary
// endpoints against that same line before displacing and grading the channels.
import {JOIN_SNAP, nearestOnLine, resolveLandform, smoothLine} from './landforms.js';

export function landformItem(form) {
  const [x, z] = form.centerline[0];
  return {layer: 'landform', ...form, x, z};
}

export function translatedLine(form, x, z) {
  const [ox, oz] = form.centerline[0];
  return form.centerline.map(([px, pz]) => [px + (x ?? ox) - ox, pz + (z ?? oz) - oz]);
}

const lineCache = new WeakMap();
export function authoredSpline(form) {
  let sampled = lineCache.get(form.centerline);
  if (!sampled) {
    sampled = smoothLine(form.centerline, .5);
    lineCache.set(form.centerline, sampled);
  }
  return sampled;
}

export function snapLandform(forms, point, type, skipId) {
  let best = {point, kind: 'free', distance: JOIN_SNAP};
  if (type !== 'ravine' && type !== 'gully') return best;
  for (const form of forms ?? []) {
    if (form.id === skipId || form.enabled === false || (form.type !== 'ravine' && form.type !== 'gully')) continue;
    const hit = nearestOnLine(authoredSpline(form).points, ...point);
    if (hit.d <= best.distance) best = {point: hit.p, kind: 'branch', distance: hit.d, id: form.id};
  }
  return best;
}

export function insertLandformPoint(form, point) {
  const spline = authoredSpline(form);
  const hit = nearestOnLine(spline.points, ...point);
  const station = (hit.i + hit.t) * spline.length / (spline.points.length - 1);
  let right = spline.controls.findIndex((s, i) => i > 0 && s >= station);
  if (right < 0) right = form.centerline.length - 1;
  const centerline = form.centerline.slice();
  centerline.splice(right, 0, point);
  const patch = {centerline};
  if (Array.isArray(form.depth)) {
    const t = (station - spline.controls[right - 1]) / Math.max(1e-8, spline.controls[right] - spline.controls[right - 1]);
    patch.depth = form.depth.slice();
    patch.depth.splice(right, 0, form.depth[right - 1] + t * (form.depth[right] - form.depth[right - 1]));
  }
  return {patch, index: right};
}

export function removeLandformPoint(form, index) {
  if (form.centerline.length <= 2) throw new RangeError('Keep at least two centreline points.');
  const patch = {centerline: form.centerline.filter((_, i) => i !== index)};
  if (Array.isArray(form.depth)) patch.depth = form.depth.filter((_, i) => i !== index);
  return patch;
}

export function setLandformDepth(form, index, meters) {
  const {depths} = resolveLandform(form);
  depths[index] = meters;
  return {depth: depths};
}
