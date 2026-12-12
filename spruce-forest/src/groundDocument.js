import {validateTrees} from './treeDocument.js';
import {readMireOptions} from './mire/field.js';
import {validateBushes, bushHalfExtent} from './bushes/document.js';
import {fields, finite, radialGeometry, record, seed32, discHalfExtent} from './documentFields.js';
import {resolveGrassSettings, validateGrassDocument} from './grassDocument.js';
import {propsBounds, readPropsDocument} from './props/document.js';
import {validateRoadNetwork} from './roadNetwork.js';
import {validateWater, waterHalfExtent} from './bogDocument.js';
import {createSoilSampler} from './soilRegions.js';
import {validateWaterDocument, BANK_REACH} from './lake.js';
import {readFloorOptions} from './floor/options.js';
import {validateLandforms, landformHalfExtent} from './landforms.js';

// The document holds construction inputs. The host owns GPU resources and systems.
function validateSoil(soil) {
  fields(soil, 'soil', ['regions']);
  if (!Array.isArray(soil.regions)) throw new TypeError('soil.regions must be an array');
  const ids = new Set();
  for (const [i, region] of soil.regions.entries()) {
    const path = 'soil.regions[' + i + ']';
    fields(region, path, ['id', 'x', 'z', 'radius', 'feather', 'material', 'strength']);
    radialGeometry(region, path, ids);
    if ('strength' in region) finite(region.strength, path + '.strength', 0, 1);
    if (!['meadow', 'duff', 'mineral'].includes(region.material))
      throw new TypeError(path + '.material must be meadow, duff or mineral');
  }
}

// Clone the JSON data model directly. Stringifying a JS input first would
// silently discard undefined fields and convert non-finite numbers to null.
function detached(value, path = 'ground', ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))
    return value;
  if (!value || typeof value !== 'object') throw new TypeError(path + ' must contain finite JSON data');
  if (ancestors.has(value)) throw new TypeError('Cycle at ' + path);
  ancestors.add(value);
  let copy;
  if (Array.isArray(value)) {
    copy = Array.from(value, (entry, i) => detached(entry, path + '[' + i + ']', ancestors));
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError(path + ' must be a plain object');
    copy = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, detached(v, path + '.' + k, ancestors)]));
  }
  ancestors.delete(value);
  return copy;
}

export function importGroundDocument(source) {
  const doc = detached(typeof source === 'string' ? JSON.parse(source) : source);
  fields(doc, 'ground', ['version', 'seed', 'roads', 'trackProfile', 'soil', 'grass', 'props', 'bushes', 'trees', 'water', 'landforms', 'extras']);
  if (doc.version !== 1) throw new RangeError('Unsupported ground.version (expected 1)');
  if ('seed' in doc) seed32(doc.seed, 'ground.seed');
  if ('trackProfile' in doc && !['woodland','graded'].includes(doc.trackProfile))
    throw new RangeError('ground.trackProfile must be woodland or graded');
  if ('soil' in doc) validateSoil(doc.soil);
  if ('roads' in doc) doc.roads = validateRoadNetwork(doc.roads);
  if ('grass' in doc) validateGrassDocument(doc.grass);
  if ('bushes' in doc) validateBushes(doc.bushes);
  if ('trees' in doc) validateTrees(doc.trees);
  // Terrain landforms (src/landforms.js): ravines, gullies, banks, edges.
  if ('landforms' in doc) validateLandforms(doc.landforms);
  if ('props' in doc) readPropsDocument(doc.props);
  if ('water' in doc) {
    // lakes: authored lake outlines (src/lake.js); bodies and bogs: fitted
    // water bodies (src/bogFit.js). IDs are unique across all three lists.
    fields(doc.water,'water',['bodies','lakes','bogs']);
    if('lakes' in doc.water)validateWaterDocument({lakes:doc.water.lakes});
    const {lakes, ...fitted}=doc.water;
    validateWater(fitted, new Set((lakes ?? []).map(l=>l.id)));
  }
  if ('extras' in doc) {
    record(doc.extras, 'ground.extras');
    readMireOptions(doc.extras.mire,doc.seed);
    readFloorOptions(doc.extras.floor);
  }
  return doc;
}

export function exportGroundDocument(doc) {
  return JSON.stringify(importGroundDocument(doc), null, 2);
}

// Record the selected surface on new scenes. An older version-1 document
// without a profile still reconstructs its original dry grade.
export function createGroundDocument() {
  return {version:1, trackProfile:'woodland'};
}

export function withGroundRoads(doc, roads) {
  const next = importGroundDocument(doc ?? createGroundDocument());
  if (roads === undefined) delete next.roads;
  else next.roads = roads;
  return importGroundDocument(next);
}

// Only authored, finite footprints request a larger playable patch. Legacy
// scatter and host callbacks retain their existing construction domains.
function featureHalfExtent(doc,settings) {
  let half = settings.bushes===false ? 0 : bushHalfExtent(doc?.bushes);
  for (const region of doc?.soil?.regions ?? []) {
    if (region.strength !== 0) half = Math.max(half, discHalfExtent(region));
  }
  for (const lake of doc?.water?.lakes ?? []) for (const [x,z] of lake.outline)
    half = Math.max(half, Math.abs(x) + BANK_REACH + 2, Math.abs(z) + BANK_REACH + 2);
  if (settings.water !== false && settings.bogs !== false) half = Math.max(half, waterHalfExtent(doc));
  if (settings.landforms !== false) half = Math.max(half, landformHalfExtent(doc?.landforms));
  const bounds = propsBounds(doc?.props,settings);
  if (bounds) half = Math.max(half,-bounds.minX,-bounds.minZ,bounds.maxX,bounds.maxZ);
  return half;
}

// Validate and snapshot synchronously, before a GPU device is allocated or a
// canvas is reconfigured. Keep callable host settings outside the document.
export function resolveGroundSettings(settings = {}) {
  const ground = settings.ground === undefined ? createGroundDocument() : importGroundDocument(settings.ground);
  const soilAt = ground?.soil === undefined ? settings.soilAt :
    ground.soil.regions.length ? createSoilSampler(ground.soil) : undefined;
  const seed = ground?.seed ?? settings.seed ?? 1729;
  const grassRules = resolveGrassSettings(ground?.grass, {enabled:settings.grass !== false, seed});
  const groundHalfExtent = Math.max(featureHalfExtent(ground,settings), grassRules.halfExtent);
  if (!Number.isFinite(Math.fround(2 * groundHalfExtent)))
    throw new RangeError('Ground extent exceeds Float32 terrain coordinates');
  if (ground.trees) {
    const layer = ground.trees;
    const requested = settings.trees ?? layer.stand?.count;
    if (requested !== undefined && (!Number.isInteger(requested) || requested < 1 || requested > 1000))
      throw new RangeError('Playable tree count must be an integer from 1 to 1000');
    const count = requested ?? (settings.forest ? 100 : 1);
    const forest = !!(settings.forest || count > 1 || layer.regions?.some(r => r.density) ||
      layer.instances?.length || layer.farRing?.density);
    return {...settings, forest, trees:count, treeBudget:requested,
      ground, seed, soilAt, groundHalfExtent, grass:grassRules.enabled, grassRules};
  }
  return {...settings, forest:settings.forest ?? false, trees:settings.trees ?? 100,
    ground, seed, soilAt, groundHalfExtent, grass:grassRules.enabled, grassRules};
}
