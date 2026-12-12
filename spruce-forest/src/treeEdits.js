// Adapt tree document records to the map's layer/id and XZ selection model.
// The identity of an exclusion is its list position; it has no stored ID.
import {importGroundDocument} from './groundDocument.js';

const lists = {'tree-region': 'regions', 'tree-exclusion': 'exclude', tree: 'instances'};
export const treeLayers = Object.keys(lists);
export const isTreeLayer = layer => Object.hasOwn(lists, layer);
const cm = value => Math.round(value * 100) / 100;
const displayId = (record, index) => record.id ?? `exclusion-${index + 1}`;

function entryView(layer, record, index) {
  const view = {...record, layer, id: displayId(record, index)};
  if (record.polygon) {
    const n = record.polygon.length;
    view.x = record.polygon.reduce((s, p) => s + p[0], 0) / n;
    view.z = record.polygon.reduce((s, p) => s + p[1], 0) / n;
  }
  return view;
}

export function treeItems(doc) {
  return treeLayers.flatMap(layer => (doc.trees?.[lists[layer]] ?? []).map((r, i) => entryView(layer, r, i)));
}

export function findTreeItem(doc, ref) {
  const list = doc.trees?.[lists[ref.layer]] ?? [];
  const i = list.findIndex((r, i) => displayId(r, i) === ref.id);
  return i < 0 ? null : entryView(ref.layer, list[i], i);
}

function store(doc, key, list, baseline) {
  const next = {...doc, trees: {...doc.trees, [key]: list}};
  if (!list.length && baseline?.trees?.[key] === undefined) delete next.trees[key];
  if (!Object.keys(next.trees).length && baseline?.trees === undefined) delete next.trees;
  return importGroundDocument(next);
}

export function placeTreeItem(doc, layer, spec, baseline) {
  const key = lists[layer], list = doc.trees?.[key] ?? [];
  const record = {...spec};
  if (layer !== 'tree-exclusion' && record.id === undefined) {
    const used = new Set([...(doc.trees?.regions ?? []), ...(doc.trees?.instances ?? [])].map(r => r.id));
    const prefix = layer === 'tree' ? 'spruce-' : 'grove-';
    let n = 1;
    while (used.has(prefix + n)) n++;
    record.id = prefix + n;
  }
  return {doc: store(doc, key, [...list, record], baseline), id: displayId(record, list.length)};
}

export function editTreeItem(doc, ref, patch, baseline) {
  const key = lists[ref.layer], oldList = doc.trees?.[key] ?? [];
  const i = oldList.findIndex((r, i) => displayId(r, i) === ref.id);
  if (i < 0) throw new RangeError(`No ${ref.layer} ${ref.id} in the document.`);
  const list = oldList.slice();
  if (patch === null) list.splice(i, 1);
  else {
    const old = list[i];
    const record = {...old, ...patch};
    // The map exposes a movable centre for a polygon. Only its vertices
    // are serialized; a pure density edit leaves every coordinate exact.
    if (old.polygon && ('x' in patch || 'z' in patch)) {
      const centre = entryView(ref.layer, old, i);
      const dx = (patch.x ?? centre.x) - centre.x, dz = (patch.z ?? centre.z) - centre.z;
      record.polygon = old.polygon.map(([x, z]) => [cm(x + dx), cm(z + dz)]);
      delete record.x;
      delete record.z;
    }
    if (old.id === undefined) delete record.id;
    else record.id = old.id;
    list[i] = record;
  }
  return store(doc, key, list, baseline);
}
