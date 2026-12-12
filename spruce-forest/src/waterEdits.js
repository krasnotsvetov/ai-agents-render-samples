// Authoring edits on ground.water bodies (lake, bog, pond) for the editor's
// Water tool. Every edit is pure: it returns a new validated document and
// leaves its input usable for undo, like src/groundEdits.js. New bodies go
// to water.bodies with an explicit type; bodies in the water.bogs alias list
// are edited in place. The live preview fits exactly what Apply will plan.
import {importGroundDocument, resolveGroundSettings} from './groundDocument.js';
import {waterBodies} from './bogDocument.js';
import {fitSceneWater, sceneWaterExtent} from './waterBodies.js';
import {prepareRoadScene} from './roadScene.js';
import {createRoad} from './road.js';
import {planSceneLandforms} from './landformScene.js';
import {makeBaseHeight} from './terrain.js';
import {composeSurface} from './surfaceEdits.js';
import {ringArea} from './bogFit.js';

export const WATER_TYPES = ['lake', 'bog', 'pond'];
export const WATER_NAMES = {lake: 'Lake', bog: 'Bog', pond: 'Pond'};
// Keys of a body that the type owns; a type change drops the other type's.
const TYPE_KEYS = {bog: ['pools', 'zones', 'marginTrees'], lake: ['depth', 'profile', 'shoreBand'], pond: ['depth', 'profile', 'shoreBand']};
const NESTED = ['pools', 'zones', 'fit', 'shore', 'shoreBand', 'optics'];
// Optics the Water tool writes on a newly drawn body: a lake opens clear; a
// pond and a bog keep their usual look (humic, bogpool). A body stored
// without optics keeps the generator's default (lake and pond humic).
export const NEW_WATER_OPTICS = {lake: 'clear', pond: 'humic', bog: 'bogpool'};
// A bog drawn with the Water tool keeps a sparse stunted spruce margin (lagg
// and hummocks); a bog stored without marginTrees has none (default 0).
export const NEW_BOG_MARGIN_TREES = 0.3;
const cm = x => Math.round(x * 100) / 100;
const point = p => [cm(p[0]), cm(p[1])];

// All bodies in document order with where they live.
export function listWater(doc) {
  const out = [];
  for (const list of ['bodies', 'bogs']) (doc.water?.[list] ?? []).forEach((body, index) =>
    out.push({id: body.id, type: body.type ?? (list === 'bogs' ? 'bog' : body.type), list, index, body}));
  return out;
}
export function findWater(doc, id) {
  return listWater(doc).find(w => w.id === id) ?? null;
}
function takenIds(doc) {
  return new Set([...(doc.water?.lakes ?? []).map(l => l.id), ...listWater(doc).map(w => w.id)]);
}
function uniqueId(base, taken) {
  let n = 1;
  while (taken.has(base + '-' + n)) n++;
  return base + '-' + n;
}
// A stable per-body seed derived from its ID, so a second body never
// reshuffles the first and reopening keeps every body as it was.
function seedFor(id) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) % 100000;
}

// Write the water section back; lists and the section vanish again when
// they end up empty and the baseline did not have them.
function store(doc, water, baseline) {
  const next = {...doc};
  for (const key of ['bodies', 'bogs']) if (water[key] && !water[key].length && !(key in (baseline?.water ?? {}))) delete water[key];
  if (!Object.keys(water).length && baseline?.water === undefined) delete next.water;
  else next.water = water;
  return importGroundDocument(next);
}
function editable(doc) {
  const w = doc.water ?? {};
  const water = {...w};
  for (const key of ['bodies', 'bogs']) if (w[key]) water[key] = [...w[key]];
  return water;
}

// spec: {type, perimeter:[[x,z]...], seed?, ...type options}. Returns {doc, id}.
export function placeWater(doc, spec, baseline) {
  doc = importGroundDocument(doc);
  const type = spec.type ?? 'bog';
  if (!WATER_TYPES.includes(type)) throw new TypeError('Water type must be lake, bog or pond');
  if (!Array.isArray(spec.perimeter) || spec.perimeter.length < 3) throw new RangeError('A water body needs at least 3 perimeter points.');
  const water = editable(doc);
  const id = spec.id ?? uniqueId(type, takenIds(doc));
  const {type: _t, id: _i, seed, perimeter, ...rest} = spec;
  for (const k of Object.keys(rest)) if (![...TYPE_KEYS[type], ...NESTED, 'level', 'marginTrees'].includes(k)) delete rest[k];
  for (const k of Object.values(TYPE_KEYS).flat()) if (!TYPE_KEYS[type].includes(k)) delete rest[k];
  water.bodies = [...(water.bodies ?? []), {id, type, perimeter: perimeter.map(point), seed: seed ?? seedFor(id), ...prune(rest)}];
  return {doc: store(doc, water, baseline), id};
}
// Drop undefined/null values and empty nested objects.
function prune(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = prune(v);
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}

// patch: top-level fields replace; nested option objects (pools, zones, fit,
// shore, shoreBand, optics) merge key by key; null removes a field (e.g.
// {level: null} unpins the level). The ID never changes. A type change
// keeps the shared fields and drops the old type's own options.
export function updateWater(doc, id, patch, baseline) {
  doc = importGroundDocument(doc);
  const at = findWater(doc, id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  const water = editable(doc);
  let body = {...at.body};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'id') continue;
    if (v === null) { delete body[k]; continue; }
    if (NESTED.includes(k) && v && typeof v === 'object') {
      const merged = {...(body[k] ?? {})};
      for (const [kk, vv] of Object.entries(v)) if (vv === null || vv === undefined) delete merged[kk]; else merged[kk] = vv;
      if (Object.keys(merged).length) body[k] = merged; else delete body[k];
    } else if (k === 'perimeter') body.perimeter = v.map(point);
    else body[k] = v;
  }
  const type = body.type ?? at.type;
  if (type !== at.type) {
    if (!WATER_TYPES.includes(type)) throw new TypeError('Water type must be lake, bog or pond');
    for (const k of TYPE_KEYS[at.type]) if (!TYPE_KEYS[type].includes(k)) delete body[k];
    // Optics the tool chose for the old type follow the new type.
    if (!('optics' in patch) && JSON.stringify(body.optics) === JSON.stringify({preset: NEW_WATER_OPTICS[at.type]}))
      body.optics = {preset: NEW_WATER_OPTICS[type]};
    // A lake or pond turned into a bog in the editor is a new bog.
    if (type === 'bog' && !('marginTrees' in body)) body.marginTrees = NEW_BOG_MARGIN_TREES;
    if (type === 'bog' && body.shore) {
      body.shore = Object.fromEntries(Object.entries(body.shore).filter(([k]) => k === 'width' || k === 'lobes'));
      if (!Object.keys(body.shore).length) delete body.shore;
    }
    if (at.list === 'bogs') {
      // A bog in the alias list becomes a typed body at the end of bodies.
      water.bogs.splice(at.index, 1);
      water.bodies = [...(water.bodies ?? []), {...body, type}];
      return store(doc, water, baseline);
    }
  }
  water[at.list][at.index] = body;
  return store(doc, water, baseline);
}
export function moveWater(doc, id, [dx, dz], baseline) {
  const at = findWater(importGroundDocument(doc), id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  return updateWater(doc, id, {perimeter: at.body.perimeter.map(([x, z]) => [x + dx, z + dz])}, baseline);
}
export function setWaterVertex(doc, id, index, p, baseline) {
  const at = findWater(importGroundDocument(doc), id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  const perimeter = at.body.perimeter.map(q => q.slice());
  perimeter[index] = p;
  return updateWater(doc, id, {perimeter}, baseline);
}
// Insert a vertex after `index` (the edge index); returns the new document.
export function insertWaterVertex(doc, id, index, p, baseline) {
  const at = findWater(importGroundDocument(doc), id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  const perimeter = at.body.perimeter.map(q => q.slice());
  perimeter.splice(index + 1, 0, p);
  return updateWater(doc, id, {perimeter}, baseline);
}
export function removeWaterVertex(doc, id, index, baseline) {
  const at = findWater(importGroundDocument(doc), id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  if (at.body.perimeter.length <= 3) throw new RangeError('A perimeter keeps at least 3 points.');
  return updateWater(doc, id, {perimeter: at.body.perimeter.filter((_, i) => i !== index)}, baseline);
}
export function removeWater(doc, id, baseline) {
  doc = importGroundDocument(doc);
  const at = findWater(doc, id);
  if (!at) throw new RangeError(`No water body ${id} in the document.`);
  const water = editable(doc);
  water[at.list].splice(at.index, 1);
  return store(doc, water, baseline);
}

// The perimeter edge nearest to p: {index (edge i -> i+1), distance, at}.
export function nearestPerimeterEdge(perimeter, p) {
  let best = {index: -1, distance: Infinity, at: null};
  for (let i = 0; i < perimeter.length; i++) {
    const a = perimeter[i], b = perimeter[(i + 1) % perimeter.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l)) : 0;
    const q = [a[0] + t * dx, a[1] + t * dz], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.distance) best = {index: i, distance: d, at: q};
  }
  return best;
}
export const perimeterArea = ring => Math.abs(ringArea(ring));

// Live preview: fits the draft's water bodies exactly as Apply will plan
// them (same settings, road field, base landform, extent and hero guard).
// Fits are cached per body; the road field per road document.
export function createWaterPreview(hostSettings = {}) {
  let roadKey = null, road = null, roadError = null, cache = new Map();
  let formKey = null, landforms = null, baseSurface = null;
  return function preview(doc) {
    const t0 = performance.now();
    const settings = resolveGroundSettings({...hostSettings, ground: doc});
    const key = JSON.stringify([doc.roads ?? null, settings.seed, doc.trackProfile ?? null, hostSettings.road !== false]);
    if (key !== roadKey) {
      roadKey = key; formKey = null; cache = new Map(); roadError = null;
      try {
        const scene = prepareRoadScene(settings);
        road = scene.road === false ? null : scene.roadField === undefined ? createRoad(settings.seed, doc.trackProfile) : scene.roadField;
      } catch (error) { road = null; roadError = error.message; }
    }
    const extent = sceneWaterExtent(settings, road);
    const planExtent = Math.max(extent, 2 * settings.groundHalfExtent);
    const forms = JSON.stringify([doc.landforms, planExtent]);
    if (forms !== formKey) {
      landforms = planSceneLandforms(settings, road);
      const contributors = [...(landforms ? [landforms.contributor] : []), ...(settings.surfaceContributors ?? [])];
      baseSurface = composeSurface(contributors.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), 'base');
      formKey = forms;
    }
    const uncutHeight = landforms ? makeBaseHeight({road, seed: settings.seed, extent: planExtent}) : undefined;
    const cutHeight = baseSurface && uncutHeight ? (x, z) => baseSurface.apply(x, z, uncutHeight(x, z)) : undefined;
    const heightAt = baseSurface ? makeBaseHeight({road, seed: settings.seed, extent, surface: baseSurface}) : undefined;
    const water = fitSceneWater(settings, road, {extent, cache, heightAt});
    if (water) water.lakeEntries();
    if (cache.size > 64) cache = new Map();
    return {water, landforms, cutHeight, uncutHeight, fits: new Map((water?.fits ?? []).map(f => [f.id, f])), ms: performance.now() - t0, roadError};
  };
}

// Zone colours of the map overlay (RGBA 0-255); open water by depth.
export const ZONE_COLORS = {
  pool: [40, 92, 140, 200], mat: [126, 150, 74, 150], hollow: [92, 128, 84, 140], lawn: [150, 166, 88, 130],
  hummock: [168, 120, 82, 130], lagg: [74, 104, 110, 120], forest: [0, 0, 0, 0],
  water: [38, 84, 130, 190], shallows: [88, 140, 168, 170], beach: [214, 196, 140, 170], reed: [140, 152, 70, 160],
};
// A top-down zone raster of one fit for the editor overlay: rows from minZ.
export function zoneRaster(fit, {cell = 0.25, maxSize = 320} = {}) {
  const b = fit.earthwork.bounds;
  const w0 = b.maxX - b.minX, h0 = b.maxZ - b.minZ;
  const c = Math.max(cell, w0 / maxSize, h0 / maxSize);
  const width = Math.max(1, Math.ceil(w0 / c)), height = Math.max(1, Math.ceil(h0 / c));
  const data = new Uint8ClampedArray(width * height * 4);
  const w = fit.zones.widths ?? {}, reach = 1.2 * Math.max(w.lagg ?? 0, w.band ?? 0, w.shore ?? 0, 3);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const q = fit.zones.at(b.minX + (i + .5) * c, b.minZ + (j + .5) * c);
    const rgba = ZONE_COLORS[q.zone] ?? [0, 0, 0, 0];
    // Outside the shore the bands fade out with distance, so the overlay
    // never ends in a hard edge at the fit bounds.
    const fade = q.d > 0 ? Math.max(0, 1 - q.d / Math.max(1, reach)) ** 1.5 : 1;
    const k = 4 * (j * width + i);
    data[k] = rgba[0]; data[k + 1] = rgba[1]; data[k + 2] = rgba[2]; data[k + 3] = rgba[3] * fade;
  }
  return {x: b.minX, z: b.minZ, width, height, cell: c, data};
}

// One line per fit for the inspector and the conflict list.
export function describeFit(fit) {
  const r = fit.report;
  if (!r.feasible) return `${fit.id}: no feasible ${fit.type} here — ${r.reasons.join('; ')}`;
  const parts = [`${WATER_NAMES[fit.type]} ${fit.id}: ${r.requested.area} → ${r.fitted.area} m²`,
    `shore moved ≤ ${r.hausdorff} m`, `level ${r.level} m${r.pinned ? ' (pinned)' : ''}`,
    `cut ≤ ${r.maxCut} m, fill ≤ ${r.maxFill} m`];
  if (fit.type === 'bog') parts.push(`${r.pools.count} pools, ${Math.round(100 * r.pools.coverage)}% open water`);
  else parts.push(`depth ${r.depth} m`);
  parts.push(`fit ${Math.round(r.ms)} ms`);
  return parts.join(' · ');
}
export {waterBodies};
