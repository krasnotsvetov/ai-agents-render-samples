// Map overlay of the editor's Water tool (browser only): per water body the
// zone field as a raster image, the fitted shore (solid), the pools, the
// requested perimeter (dashed) and conflict marks. Coordinates are world
// metres in the editor's SVG (x right, z down the screen).
import {zoneRaster} from './waterEdits.js';

const svgNamespace = 'http://www.w3.org/2000/svg';
const xml = (tag, attrs = {}, text) => {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
};
const ring = points => points.length ? 'M' + points.map(p => p.join(',')).join('L') + 'Z' : '';
const thin = {'vector-effect': 'non-scaling-stroke'};

// Raster images are cached per fit object (fits are cached per body).
const images = new WeakMap();
function zoneImage(fit) {
  if (images.has(fit)) return images.get(fit);
  const r = zoneRaster(fit);
  const canvas = document.createElement('canvas');
  canvas.width = r.width; canvas.height = r.height;
  canvas.getContext('2d').putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
  const image = {href: canvas.toDataURL(), x: r.x, z: r.z, width: r.width * r.cell, height: r.height * r.cell};
  images.set(fit, image);
  return image;
}

// specs: listWater(doc) rows; fits: Map id -> fit; selected: body ID or null.
export function waterLayer({specs, fits, zones = true, selected = null, units = .05}) {
  const out = [];
  for (const {id, body} of specs) {
    const fit = fits.get(id);
    const g = xml('g', {'data-layer': 'water', 'data-id': id});
    const live = fit && fit.outline.length;
    if (live && zones) {
      const im = zoneImage(fit);
      g.append(xml('image', {href: im.href, x: im.x, y: im.z, width: im.width, height: im.height, preserveAspectRatio: 'none',
        opacity: .85}));
    }
    if (live) {
      const open = fit.type === 'bog' ? 'none' : '#3f78a6';
      g.append(xml('path', {d: ring(fit.outline), fill: zones ? 'none' : open, 'fill-opacity': .35, stroke: '#1d4f73', 'stroke-width': 2, ...thin}));
      for (const p of fit.pools) g.append(xml('path', {d: ring(p.outline) + (p.holes ?? []).map(ring).join(''), 'fill-rule': 'evenodd',
        fill: '#5b9bd5', 'fill-opacity': zones ? .55 : .8, stroke: '#24557d', 'stroke-width': .8, ...thin}));
    }
    g.append(xml('path', {d: ring(body.perimeter), fill: 'none', stroke: id === selected ? '#1c63a6' : '#a33a2a',
      'stroke-width': id === selected ? 1.6 : 1.2, 'stroke-dasharray': '5 4', ...thin}));
    for (const c of fit?.report.conflicts ?? []) {
      if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const r = 6 * units;
      g.append(xml('path', {d: `M${c.x - r},${c.z - r}L${c.x + r},${c.z + r}M${c.x - r},${c.z + r}L${c.x + r},${c.z - r}`,
        stroke: '#b2361b', 'stroke-width': 2, ...thin}));
    }
    g.append(xml('title', {}, `${fit ? fit.type : body.type ?? 'bog'} ${id}` + (fit && !fit.report.feasible ? ' — not feasible here' : '')));
    out.push(g);
  }
  return out;
}

export function pointInRing(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function centroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}
