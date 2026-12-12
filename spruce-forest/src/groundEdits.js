// Direct authoring edits on the whole ground document (version 1). Every
// function is pure: it returns a new validated document and leaves its input
// usable for undo. The editor map, tests and game tools share these rules;
// the document parser (importGroundDocument) stays the only validator.
import {importGroundDocument, withGroundRoads} from './groundDocument.js';
import {resolveGrassSettings} from './grassDocument.js';
import {allocatePropId, plateRadius, readPropsDocument} from './props/document.js';

import {landformItem, translatedLine} from './landformEdits.js';
import {treeLayers, isTreeLayer, placeTreeItem, editTreeItem, findTreeItem, treeItems} from './treeEdits.js';

export const LAYERS = ['grass', 'soil', 'log', 'stone', 'lake', 'landform', ...treeLayers];
export const SUBSTRATES = {meadow: 'Meadow sod', duff: 'Needle duff', mineral: 'Mineral soil'};
export const LIMITS = {
  logLength: [3, 20], logDiameter: [.16, .9], decay: [1, 5], stoneDiameter: [.05, 1.6],
  moss: [0, 1], radius: [.25, 60], density: [0, 100], cover: [0, 1], strength: [0, 1], maxLogs: 32, maxStones: 512,
  lakeRadius: [2, 40], lakeDepth: [.2, 12], lakeLevel: [-1000, 1000],
};
export const LAKE_OPTICS = {humic: 'Humic (tea-brown)', clear: 'Clear', bogpool: 'Bog pool (dark)'};
const clamp = (x, [lo, hi]) => Math.max(lo, Math.min(hi, x));
const cm = x => Math.round(x * 100) / 100;
const fine = x => Math.round(x * 1e4) / 1e4;
const finiteOr = (x, fallback) => Number.isFinite(x) ? x : fallback;

// Logs are authored as a butt and a tip point on the ground. The document
// stores the butt, the heading and the length.
export function logEnds(log) {
  return {butt: [log.x, log.z], tip: [cm(log.x + Math.cos(log.yaw) * log.length), cm(log.z + Math.sin(log.yaw) * log.length)]};
}
export function logFromEnds(butt, tip) {
  let dx = tip[0] - butt[0], dz = tip[1] - butt[1], d = Math.hypot(dx, dz);
  if (d < 1e-6) { dx = 1; dz = 0; d = 1; }
  const length = cm(clamp(d, LIMITS.logLength));
  return {x: cm(butt[0]), z: cm(butt[1]), yaw: fine(Math.atan2(dz, dx)), length, clamped: Math.abs(length - d) > .005};
}

const sectionOf = layer => layer === 'grass' || layer === 'soil' ? layer : 'props';
const listOf = layer => layer === 'log' ? 'logs' : layer === 'stone' ? 'stones' : 'regions';

// Props items without an ID get their parser fallback ID written out, so a
// later deletion cannot rename the remaining items.
function editableProps(doc) {
  if (doc.props === undefined) return {scatter: true};
  const read = readPropsDocument(doc.props);
  const props = {...doc.props};
  if (props.logs) props.logs = props.logs.map((l, i) => ({id: read.logs[i].id, ...l}));
  if (props.stones) props.stones = props.stones.map((s, i) => ({id: read.stones[i].id, ...s}));
  return props;
}
function editableSection(doc, layer) {
  if (layer === 'grass') return {...(doc.grass ?? {}), regions: [...(doc.grass?.regions ?? [])]};
  if (layer === 'soil') return {...(doc.soil ?? {}), regions: [...(doc.soil?.regions ?? [])]};
  const props = editableProps(doc);
  const key = listOf(layer);
  props[key] = [...(props[key] ?? [])];
  return props;
}

const grassOn = section => resolveGrassSettings(section).enabled;

// Write a section back. Sections that end up equivalent to their omission
// are removed when the baseline document did not have them, so placing and
// deleting an item restores the original inheritance.
function store(doc, layer, section, baseline) {
  const next = {...doc};
  const key = sectionOf(layer);
  if (key === 'props') {
    for (const list of ['logs', 'stones']) if (section[list] && !section[list].length) delete section[list];
    const inherited = section.scatter === true && !section.logs && !section.stones;
    if (inherited && baseline?.props === undefined) delete next.props;
    else next.props = section;
  } else if (key === 'grass') {
    // Keep the effective on/off state of the grass layer: regions alone
    // would otherwise switch an intentionally bare document to grass.
    const wasOn = grassOn(doc.grass);
    if (!section.regions.length) delete section.regions;
    if (grassOn(section) !== wasOn) section.enabled = wasOn;
    const keys = Object.keys(section);
    const inherited = wasOn && keys.length === 1 && section.enabled === true;
    if (inherited && baseline?.grass === undefined) delete next.grass;
    else next.grass = section;
  } else {
    if (!section.regions.length && baseline?.soil === undefined) delete next.soil;
    else next.soil = section;
  }
  return importGroundDocument(next);
}

function uniqueId(base, taken) {
  let n = 1;
  while (taken.has(base + '-' + n)) n++;
  return base + '-' + n;
}
function propIds(props) {
  return new Set([...(props.logs ?? []), ...(props.stones ?? [])].map(item => item.id));
}

function regionSpec(layer, spec, previous = {}) {
  const radius = cm(clamp(finiteOr(spec.radius, previous.radius ?? 3), LIMITS.radius));
  const region = {
    x: cm(finiteOr(spec.x, previous.x)), z: cm(finiteOr(spec.z, previous.z)), radius,
    feather: cm(Math.min(radius, Math.max(0, finiteOr(spec.feather, previous.feather ?? .25 * radius)))),
  };
  if (layer === 'grass') {
    // Exactly one of: cover (final cover 0..1) or density (x natural growth).
    const asCover = spec.cover !== undefined || (spec.density === undefined && previous.cover !== undefined) ||
      (spec.density === undefined && previous.density === undefined);
    if (asCover) region.cover = cm(clamp(finiteOr(spec.cover, previous.cover ?? 0), LIMITS.cover));
    else region.density = cm(clamp(finiteOr(spec.density, previous.density ?? 1), LIMITS.density));
  }
  else {
    region.material = spec.material in SUBSTRATES ? spec.material : previous.material ?? 'mineral';
    const strength = clamp(finiteOr(spec.strength, previous.strength ?? 1), LIMITS.strength);
    if (strength !== 1) region.strength = cm(strength);
  }
  return region;
}
function stoneSpec(spec, previous = {}) {
  const stone = {x: cm(finiteOr(spec.x, previous.x)), z: cm(finiteOr(spec.z, previous.z)),
    diameter: cm(clamp(finiteOr(spec.diameter, previous.diameter ?? .6), LIMITS.stoneDiameter))};
  const moss = finiteOr(spec.moss, previous.moss);
  if (moss !== undefined) stone.moss = cm(clamp(moss, LIMITS.moss));
  return stone;
}
function logSpec(spec, previous = {}) {
  let pose;
  if (spec.butt || spec.tip) {
    const ends = previous.x === undefined ? {} : logEnds({yaw: 0, ...previous});
    pose = logFromEnds(spec.butt ?? ends.butt, spec.tip ?? ends.tip);
  } else pose = {
    x: cm(finiteOr(spec.x, previous.x)), z: cm(finiteOr(spec.z, previous.z)),
    yaw: fine(finiteOr(spec.yaw, previous.yaw ?? 0)), length: cm(clamp(finiteOr(spec.length, previous.length ?? 8), LIMITS.logLength)),
  };
  const diameter = finiteOr(spec.diameter, finiteOr(spec.radius, NaN) * 2);
  const radius = Number.isFinite(diameter) ? cm(clamp(diameter, LIMITS.logDiameter) / 2) : previous.radius;
  const log = {x: pose.x, z: pose.z, yaw: pose.yaw, length: pose.length};
  if (radius !== undefined) log.radius = radius;
  const decay = finiteOr(spec.decay, previous.decay);
  if (decay !== undefined) log.decay = Math.round(clamp(decay, LIMITS.decay));
  const type = spec.type ?? previous.butt;
  if (type !== undefined) log.butt = type === 'uprooted' ? 'uprooted' : 'snapped';
  return log;
}

// Lakes: open water in ground.water. New lakes are authored outlines in
// ground.water.lakes (carved by src/lake.js with a natural shore); lake and
// pond bodies of ground.water.bodies (fitted by the planner) are edited where
// they are, so a loaded document keeps its spelling.
const lakeLists = doc => [['lakes', doc.water?.lakes ?? []], ['bodies', (doc.water?.bodies ?? []).filter(b => b.type !== 'bog')]];
function lakeView(entry, source) {
  const outline = source === 'lakes' ? entry.outline : entry.perimeter;
  let x = 0, z = 0;
  for (const p of outline) { x += p[0]; z += p[1]; }
  x /= outline.length; z /= outline.length;
  let radius = 0;
  for (const p of outline) radius += Math.hypot(p[0] - x, p[1] - z) / outline.length;
  return {id: entry.id, x: cm(x), z: cm(z), radius: cm(radius), outline, source,
    level: entry.level, depth: source === 'lakes' ? entry.maxDepth : entry.depth,
    optics: (source === 'lakes' ? entry.optics : entry.optics?.preset) ?? (entry.type === 'pond' ? 'clear' : 'humic'),
    type: source === 'lakes' ? 'lake' : entry.type};
}
// A rounded, slightly irregular outline; the field adds the natural shore.
function lakeOutline(x, z, radius, id) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const out = [];
  for (let i = 0; i < 12; i++) {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    const a = i / 12 * Math.PI * 2, r = radius * (.86 + .28 * (h / 4294967296));
    out.push([cm(x + Math.cos(a) * r), cm(z + Math.sin(a) * r * .82)]);
  }
  return out;
}
function storeWater(doc, water, baseline) {
  const next = {...doc, water: {...water}};
  for (const key of ['lakes', 'bodies']) if (next.water[key] && !next.water[key].length && baseline?.water?.[key] === undefined) delete next.water[key];
  if (!Object.keys(next.water).length && baseline?.water === undefined) delete next.water;
  return importGroundDocument(next);
}
function patchLake(entry, source, patch) {
  const view = lakeView(entry, source);
  let outline = patch.outline ?? view.outline;
  const radius = Number.isFinite(patch.radius) ? clamp(patch.radius, LIMITS.lakeRadius) : view.radius;
  const scale = view.radius > 0 ? radius / view.radius : 1;
  const x = finiteOr(patch.x, view.x), z = finiteOr(patch.z, view.z);
  if (!patch.outline) outline = outline.map(p => [cm(x + (p[0] - view.x) * scale), cm(z + (p[1] - view.z) * scale)]);
  const next = {...entry};
  if (source === 'lakes') next.outline = outline; else next.perimeter = outline;
  if ('level' in patch) { if (Number.isFinite(patch.level)) next.level = cm(clamp(patch.level, LIMITS.lakeLevel)); else delete next.level; }
  if ('depth' in patch) {
    const depth = Number.isFinite(patch.depth) ? cm(clamp(patch.depth, LIMITS.lakeDepth)) : undefined;
    const key = source === 'lakes' ? 'maxDepth' : 'depth';
    if (depth === undefined) delete next[key]; else next[key] = depth;
  }
  if ('optics' in patch) {
    if (!(patch.optics in LAKE_OPTICS)) throw new RangeError('Unknown water optics ' + patch.optics);
    if (source === 'lakes') next.optics = patch.optics; else next.optics = {...(next.optics ?? {}), preset: patch.optics};
  }
  return next;
}
function editLake(doc, ref, edit, baseline) {
  doc = importGroundDocument(doc);
  const water = {...(doc.water ?? {})};
  for (const key of ['lakes', 'bodies']) {
    const list = water[key] ?? [];
    const index = list.findIndex(e => e.id === ref.id && e.type !== 'bog');
    if (index < 0) continue;
    const copy = [...list];
    const result = edit(copy[index], key);
    if (result === null) copy.splice(index, 1); else copy[index] = result;
    water[key] = copy;
    return storeWater(doc, water, baseline);
  }
  throw new RangeError(`No lake ${ref.id} in the document.`);
}

// Place a new item. Returns {doc, id}. Logs take {butt:[x,z], tip:[x,z]} or
// {x, z, yaw, length}; diameter is the butt diameter; type snapped|uprooted.
export function placeItem(doc, layer, spec, baseline) {
  doc = importGroundDocument(doc);
  if (layer === 'landform') {
    const forms = doc.landforms ?? [];
    const id = spec.id ?? uniqueId(spec.type, new Set(forms.map(f => f.id)));
    return {doc: importGroundDocument({...doc, landforms: [...forms, {...spec, id}]}), id};
  }
  if (isTreeLayer(layer)) return placeTreeItem(doc, layer, spec, baseline);
  if (layer === 'lake') {
    const taken = new Set([...(doc.water?.lakes ?? []), ...(doc.water?.bogs ?? []), ...(doc.water?.bodies ?? [])].map(w => w.id));
    const id = spec.id ?? uniqueId('lake', taken);
    const radius = clamp(finiteOr(spec.radius, 8), LIMITS.lakeRadius);
    let lake = {id, outline: spec.outline ?? lakeOutline(finiteOr(spec.x, 0), finiteOr(spec.z, 0), radius, id)};
    lake = patchLake(lake, 'lakes', {level: spec.level, depth: spec.depth, ...(spec.optics && spec.optics !== 'humic' ? {optics: spec.optics} : {})});
    const water = {...(doc.water ?? {}), lakes: [...(doc.water?.lakes ?? []), lake]};
    return {doc: storeWater(doc, water, baseline), id};
  }
  const section = editableSection(doc, layer);
  const list = section[listOf(layer)];
  let item, id;
  if (layer === 'grass' || layer === 'soil') {
    item = regionSpec(layer, spec);
    id = spec.id ?? uniqueId(layer === 'grass' ? ((item.cover ?? item.density) === 0 ? 'clearing' : 'grass') : item.material,
      new Set(list.map(r => r.id)));
  } else if (layer === 'stone') {
    if (list.length >= LIMITS.maxStones) throw new RangeError(`A document holds at most ${LIMITS.maxStones} stones.`);
    item = stoneSpec(spec);
    id = spec.id ?? uniqueId(item.diameter >= .45 ? 'boulder' : 'stone', propIds(section));
  } else if (layer === 'log') {
    if (list.length >= LIMITS.maxLogs) throw new RangeError(`A document holds at most ${LIMITS.maxLogs} logs.`);
    item = logSpec({diameter: .44, decay: 2, type: 'snapped', ...spec});
    id = spec.id ?? uniqueId('log', propIds(section));
  } else throw new TypeError('Unknown layer ' + layer);
  list.push({id, ...item});
  return {doc: store(doc, layer, section, baseline), id};
}

export function findItem(doc, ref) {
  if (!ref) return null;
  if (ref.layer === 'landform') {
    const form = doc.landforms?.find(f => f.id === ref.id);
    return form ? landformItem(form) : null;
  }
  if (isTreeLayer(ref.layer)) return findTreeItem(doc, ref);
  if (ref.layer === 'lake') {
    for (const [source, list] of lakeLists(doc)) { const e = list.find(l => l.id === ref.id); if (e) return lakeView(e, source); }
    return null;
  }
  if (ref.layer === 'grass' || ref.layer === 'soil') return doc[ref.layer]?.regions?.find(r => r.id === ref.id) ?? null;
  if (doc.props === undefined) return null;
  return readPropsDocument(doc.props)[listOf(ref.layer)].find(item => item.id === ref.id) ?? null;
}

// Patch an item: positions, sizes and attributes; logs also accept a new
// butt and/or tip point. The ID never changes.
export function updateItem(doc, ref, patch, baseline) {
  if (ref.layer === 'landform') {
    const item = findItem(doc, ref);
    if (!item) throw new RangeError('Unknown landform ' + ref.id);
    const {x, z, ...changes} = patch;
    if (x !== undefined || z !== undefined) changes.centerline = translatedLine(item, x, z);
    return importGroundDocument({...doc, landforms: doc.landforms.map(f => f.id === ref.id ? {...f, ...changes, id: ref.id} : f)});
  }
  if (isTreeLayer(ref.layer)) return editTreeItem(doc, ref, patch, baseline);
  if (ref.layer === 'lake') return editLake(doc, ref, (entry, source) => patchLake(entry, source, patch), baseline);
  doc = importGroundDocument(doc);
  const section = editableSection(doc, ref.layer);
  const list = section[listOf(ref.layer)];
  const index = list.findIndex(item => item.id === ref.id);
  if (index < 0) throw new RangeError(`No ${ref.layer} ${ref.id} in the document.`);
  const previous = list[index];
  let item;
  if (ref.layer === 'grass' || ref.layer === 'soil') item = regionSpec(ref.layer, patch, previous);
  else if (ref.layer === 'stone') item = stoneSpec(patch, previous);
  else item = logSpec(patch, previous);
  list[index] = {id: previous.id, ...item};
  return store(doc, ref.layer, section, baseline);
}

// Translate an item by [dx, dz]; a log keeps its heading and length.
export function moveItem(doc, ref, [dx, dz], baseline) {
  const item = findItem(importGroundDocument(doc), ref);
  if (!item) throw new RangeError(`No ${ref.layer} ${ref.id} in the document.`);
  return updateItem(doc, ref, {x: item.x + dx, z: item.z + dz}, baseline);
}

export function removeItem(doc, ref, baseline) {
  if (ref.layer === 'landform') {
    if (!findItem(doc, ref)) throw new RangeError('Unknown landform ' + ref.id);
    const next = {...doc, landforms: doc.landforms.filter(f => f.id !== ref.id)};
    if (!next.landforms.length && baseline?.landforms === undefined) delete next.landforms;
    return importGroundDocument(next);
  }
  if (isTreeLayer(ref.layer)) return editTreeItem(doc, ref, null, baseline);
  if (ref.layer === 'lake') return editLake(doc, ref, () => null, baseline);
  doc = importGroundDocument(doc);
  const section = editableSection(doc, ref.layer);
  const key = listOf(ref.layer);
  const before = section[key].length;
  section[key] = section[key].filter(item => item.id !== ref.id);
  if (section[key].length === before) throw new RangeError(`No ${ref.layer} ${ref.id} in the document.`);
  return store(doc, ref.layer, section, baseline);
}

// The seeded natural windfall and stones beside the explicit items.
export function naturalProps(doc) {
  return doc.props === undefined || (doc.props.scatter !== undefined && doc.props.scatter !== false);
}
export function setNaturalProps(doc, keep, baseline) {
  doc = importGroundDocument(doc);
  if (keep === naturalProps(doc)) return doc;
  const section = editableProps(doc);
  if (keep) section.scatter = true; else delete section.scatter;
  return store(doc, 'log', section, baseline);
}
export function grassEnabled(doc, host = true) {
  return host && grassOn(doc.grass);
}
export function setGrassEnabled(doc, on, baseline) {
  doc = importGroundDocument(doc);
  if (on === grassOn(doc.grass)) return doc;
  const next = {...doc, grass: {...(doc.grass ?? {}), enabled: on}};
  if (on && baseline?.grass === undefined && Object.keys(next.grass).length === 1) delete next.grass;
  return importGroundDocument(next);
}

// All authored items of the document, in drawing order.
export function listItems(doc) {
  const out = [];
  for (const region of doc.soil?.regions ?? []) out.push({layer: 'soil', ...region});
  for (const region of doc.grass?.regions ?? []) out.push({layer: 'grass', ...region});
  if (doc.props !== undefined) {
    const props = readPropsDocument(doc.props);
    for (const log of props.logs) out.push({layer: 'log', ...log});
    for (const stone of props.stones) out.push({layer: 'stone', ...stone});
  }
  for (const [source, list] of lakeLists(doc)) for (const e of list) out.push({layer: 'lake', ...lakeView(e, source)});
  if (doc.trees) out.push(...treeItems(doc));
  for (const form of doc.landforms ?? []) out.push(landformItem(form));
  return out;
}

// Spatial index over road centreline segments for running-edge distances.
export function roadDistance(network) {
  const cell = 4, grid = new Map(), segments = [];
  let reach = 0;
  for (const edge of network?.edges ?? []) {
    reach = Math.max(reach, edge.width / 2);
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1], b = edge.points[i];
      const s = {a, b, half: edge.width / 2, id: edge.id};
      segments.push(s);
      for (let x = Math.floor(Math.min(a[0], b[0]) / cell); x <= Math.floor(Math.max(a[0], b[0]) / cell); x++)
        for (let z = Math.floor(Math.min(a[1], b[1]) / cell); z <= Math.floor(Math.max(a[1], b[1]) / cell); z++) {
          const key = x + ',' + z;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(s);
        }
    }
  }
  function segmentDistance(p, s) {
    const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dz) / l)) : 0;
    return Math.hypot(p[0] - s.a[0] - t * dx, p[1] - s.a[1] - t * dz) - s.half;
  }
  // Signed distance to the nearest running edge (negative on the road) up to
  // `range` metres; farther points return range.
  return function edgeDistance(p, range = 3) {
    let best = range, id = null;
    if (!segments.length) return {distance: best, id};
    const r = Math.ceil((range + reach) / cell);
    const cx = Math.floor(p[0] / cell), cz = Math.floor(p[1] / cell);
    const seen = new Set();
    for (let x = cx - r; x <= cx + r; x++) for (let z = cz - r; z <= cz + r; z++) {
      for (const s of grid.get(x + ',' + z) ?? []) {
        if (seen.has(s)) continue;
        seen.add(s);
        const d = segmentDistance(p, s);
        if (d < best) { best = d; id = s.id; }
      }
    }
    return {distance: best, id};
  };
}

// Conflicts an author can correct: explicit logs and stones whose footprint
// reaches into a road's running surface or a standing stem, and regions that
// cover the central spruce. Overlap in metres; the items stay where they are.
export function findConflicts(doc, network, stems = []) {
  const edge = roadDistance(network);
  const out = [];
  const stemHit = (p, r) => {
    let worst = 0, which = null;
    for (const s of stems) {
      const o = s.r + r - Math.hypot(p[0] - s.x, p[1] - s.z);
      if (o > worst) { worst = o; which = s; }
    }
    return {overlap: worst, stem: which};
  };
  for (const item of listItems(doc)) {
    if (item.layer === 'stone') {
      const r = item.diameter / 2, {distance, id} = edge([item.x, item.z], r + 1);
      if (distance < r) out.push({layer: 'stone', id: item.id, with: 'road', edge: id, overlap: cm(r - distance)});
      const stem = stemHit([item.x, item.z], r);
      if (stem.overlap > 0) out.push({layer: 'stone', id: item.id, with: 'tree', overlap: cm(stem.overlap)});
    } else if (item.layer === 'log') {
      const {butt, tip} = logEnds(item);
      const n = Math.max(2, Math.ceil(item.length / .25));
      const plate = item.butt === 'uprooted' ? plateRadius(item.radius) : 0;
      let road = {overlap: 0}, tree = 0;
      for (let k = 0; k <= n; k++) {
        const t = k / n, p = [butt[0] + (tip[0] - butt[0]) * t, butt[1] + (tip[1] - butt[1]) * t];
        // The stem tapers to about 40% of its butt radius at the tip.
        const r = item.radius * (1 - .6 * t) + (k === 0 ? plate : 0);
        const {distance, id} = edge(p, r + 1);
        if (r - distance > road.overlap) road = {overlap: r - distance, edge: id};
        tree = Math.max(tree, stemHit(p, r).overlap);
      }
      if (road.overlap > 0) out.push({layer: 'log', id: item.id, with: 'road', edge: road.edge, overlap: cm(road.overlap)});
      if (tree > 0) out.push({layer: 'log', id: item.id, with: 'tree', overlap: cm(tree)});
    }
  }
  return out;
}

// The editor's whole-document draft: the displayed road network (which may
// be the scene's inherited default) plus the ground document, with one undo
// history across road and layer edits.
export class GroundDraft {
  constructor({document = {version: 1}, roads, baseline} = {}) {
    this.document = importGroundDocument(document);
    this.roads = roads ?? this.document.roads ?? {version: 1, edges: []};
    this.baseline = baseline ?? this.document;
    this.history = [];
  }
  snapshot() { return {document: this.document, roads: this.roads}; }
  commit(document, roads = this.roads, label = 'Edit', from = this.snapshot()) {
    this.history.push({...from, label});
    this.document = importGroundDocument(document);
    this.roads = roads;
    return this;
  }
  // Replace the displayed network; writing it makes the roads explicit.
  setRoads(roads, label = 'Road edit') {
    return this.commit(withGroundRoads(this.document, roads), roads, label);
  }
  load(document, roads) {
    this.commit(document, roads ?? document.roads ?? this.roads, 'Load');
    this.baseline = this.document;
  }
  place(layer, spec) {
    const {doc, id} = placeItem(this.document, layer, spec, this.baseline);
    this.commit(doc, this.roads, `Placed ${id}`);
    return id;
  }
  update(ref, patch, from) { return this.commit(updateItem(this.document, ref, patch, this.baseline), this.roads, `Edited ${ref.id}`, from); }
  move(ref, delta) { return this.commit(moveItem(this.document, ref, delta, this.baseline), this.roads, `Moved ${ref.id}`); }
  remove(ref) { return this.commit(removeItem(this.document, ref, this.baseline), this.roads, `Removed ${ref.id}`); }
  setNatural(keep) { return this.commit(setNaturalProps(this.document, keep, this.baseline), this.roads, keep ? 'Natural props on' : 'Natural props off'); }
  setGrass(on) { return this.commit(setGrassEnabled(this.document, on, this.baseline), this.roads, on ? 'Grass on' : 'Grass off'); }
  undo() {
    const entry = this.history.pop();
    if (!entry) return null;
    this.document = entry.document;
    this.roads = entry.roads;
    return entry.label;
  }
  conflicts(stems) { return findConflicts(this.document, this.roads, stems); }
  item(ref) { return findItem(this.document, ref); }
  items() { return listItems(this.document); }
}
