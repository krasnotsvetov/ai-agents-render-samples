import {mireHydrology} from './mire/hydrology.js';
// The game and CPU tools resolve the document and its roads before entering
// here. Each world revision builds one deterministic placement plan in metres.
import {makeMireField, readMireOptions} from './mire/field.js';
import {fittedShoreContributors} from './shore/terrain.js';
import {createRoad} from './road.js';
import {planAuthoredStand} from './authoredStand.js';
import {plantForest, standFootprint, standForms} from './stand.js';
import {prepareAuthoredProps, planProps} from './props/layout.js';
import {makeUprootField, createUprootPit, pitTouchesSolids} from './uprootTerrain.js';
import {checkGrassFieldExtent} from './grass/field.js';
import {createLakeField} from './lake.js';
import {fitSceneWater, sceneWaterExtent} from './waterBodies.js';
import {makeBaseHeight} from './terrain.js';
import {planSceneLandforms} from './landformScene.js';
import {createSurfaceContributors, composeSurface} from './surfaceEdits.js';

export function planGroundScene(settings, limits) {
  const {forest, seed, ground} = settings;
  const count = forest ? settings.trees : 1;
  let protoCount = Math.min(count, standForms.length);
  const road = settings.road === false ? null : settings.roadField === undefined
    ? createRoad(seed, ground?.trackProfile) : settings.roadField;
  const authored = prepareAuthoredProps(seed, ground?.props, settings);
  const strength = settings.disturbance ?? 1;
  const authoredPits = makeUprootField(authored.logs, strength, road);
  // Shared surface contributors for this world only (src/surfaceEdits.js).
  // Landforms are planned on the base landform before water and planting.
  const contributors = createSurfaceContributors();
  const landforms = planSceneLandforms(settings, road);
  if (landforms) contributors.register(landforms.contributor);
  for (const extra of settings.surfaceContributors ?? []) contributors.register(extra);
  const baseSurface = composeSurface(contributors, 'base');
  // Fitted water bodies (lake, bog, pond; src/bogFit.js) are fitted on the
  // pre-water landform before planting. Their shores reserve sites, and
  // they enter the lake field as drawn ('fitted' entries) next to the
  // authored lake outlines. Without water nothing here changes.
  const waterExtent = sceneWaterExtent(settings, road);
  const water = fitSceneWater(settings, road, {extent:waterExtent,
    ...(baseSurface ? {heightAt:makeBaseHeight({road, seed, extent:waterExtent, surface:baseSurface})} : {})});
  const lakeDocs = water ? {lakes:[...(ground?.water?.lakes ?? []), ...water.lakeEntries()]} : ground?.water;
  // Lakes keep the road and the hero's root plate; stems, logs and stones
  // stay out of the water and its wet bank (src/lake.js).
  const lake = settings.water === false ? null :
    createLakeField(lakeDocs, {seed, road, protect:{x:0, z:0, radius:2.6, feather:2.4}});
  if (water && lake) water.setLakeField(lake);
  for(const shore of fittedShoreContributors(water,lake))contributors.register(shore);
  const surface=composeSurface(contributors);
  const groundBlocked = (x,z,r,kind='tree') => authored.footprints.intersects(x,z,r) ||
    authoredPits.pitConflicts(x,z,r).length > 0 || (!!lake && lake.intersects(x,z,r,1.1)) ||
    (!!surface && surface.blocks(x,z,r,kind));
  const reserves = authoredPits.pits.length || lake || water || surface ? {
    size: 1,
    bankRootTest: (x,z,scale) => landforms?.incisedReaches?.some(reach=>{
      const p=reach.coordinates(x,z);
      if(!p || Math.abs(p.lateral)>reach.halfWidth+1.5)return false;
      const section=reach.event.section(p.s),edge=p.lateral<0?section.left:section.right;
      return Math.abs(p.lateral)>=Math.abs(edge.rimN)+.18*scale;
    }),
    bankIntersects:(x,z,r)=>groundBlocked(x,z,r,'incision-root') || !!water?.reserve.intersects(x,z,r),
    intersects: (x,z,r) => groundBlocked(x,z,r) || !!water?.reserve.intersects(x,z,r),
  } : authored.footprints;
  const bogSites = water?.bogs.length && ground?.trees ? {
    site: water.reserve.treeSite,
    blocked: (x,z,r) => groundBlocked(x,z,r) || water.reserve.rootIntersects(x,z,r),
    // Hummocks are interleaved with wet hollows. A single query at the
    // centre cannot bound the habitat of the whole transformed root plate.
    near(x,z,r) {
      return water.bogs.some(({earthwork:{bounds:b}}) => x+r>=b.minX && x-r<=b.maxX && z+r>=b.minZ && z-r<=b.maxZ);
    },
  } : null;
  const stand = ground?.trees && planAuthoredStand(ground.trees, count, seed, road, reserves,
    'treeBudget' in settings ? settings.treeBudget : settings.trees, bogSites);
  const trees = stand?.trees ?? plantForest(count, seed, protoCount, road, reserves);
  if (water) water.reserve.stunt(trees);
  let standExtent = 30;
  if (forest) for (const tree of trees)
    standExtent = Math.max(standExtent, 2 * Math.max(Math.abs(tree.x), Math.abs(tree.z)) + 30);
  // A fitted bog implies the mire surface (strength 1, world seed) unless
  // the document sets extras.mire.strength = 0.
  const bogs=Array.isArray(settings.bogs)?settings.bogs:(water?.bogs ?? []);
  const options=readMireOptions(ground?.extras?.mire??(bogs.length?{}:undefined),seed);
  const hydrology=settings.mireHydrology??(options ? mireHydrology(lake,bogs,water,!!ground?.extras?.mire) : null);
  const b=hydrology?.bounds;
  const hydroExtent=b ? 2*(2+Math.max(-b.minX,b.maxX,-b.minZ,b.maxZ)) : 0;
  const extent = Math.max(hydroExtent, standExtent, 2 * (settings.groundHalfExtent ?? 0), road?.extent ?? 0);
  if (limits && settings.grass !== false) checkGrassFieldExtent(extent / 2, limits);
  // A scatter multiplier applies over the designed patch. Stock densities
  // retain the original stand-sized population domain.
  const scatter = ground?.props?.scatter;
  const populationExtent = scatter && scatter !== true ? extent : Math.max(30, standExtent - 20);
  const naturalPits = new Map();
  function naturalLogAllowed(log, standSolids, authoredSolids) {
    const pit = createUprootPit(log, strength);
    if (!pit) return true;
    if (pitTouchesSolids(pit,standSolids) || pitTouchesSolids(pit,authoredSolids)) return false;
    naturalPits.set(log,pit);
    return true;
  }
  let naturalIntersects;
  const onNaturalFootprints = ground?.trees?.farRing?.density ? (logs,stones) => {
    naturalIntersects = (x,z,r) => logs.intersects(x,z,r) || stones.intersects(x,z,r);
  } : undefined;
  // Natural logs and stones keep off landform faces (floor and toe allowed).
  const propWater = surface ? {propClear:(x,z,r) => (water?.reserve.propClear(x,z,r) ?? true) && !surface.blocks(x,z,r,'prop')} : water?.reserve;
  const propPlan = planProps({seed, forest, trees, road, extent:populationExtent, authored, naturalLogAllowed, lake, water:propWater, onNaturalFootprints});
  propPlan.pitRoadConflicts = authoredPits.roadContacts();
  const heroRadius = authoredPits.pits.length ? standFootprint(seed).reach(trees[0]) : 0;
  const pitConflicts = authoredPits.pitConflicts(0,0,heroRadius);
  const protectedRoot = pitConflicts.length ? {x:0,z:0,radius:heroRadius,feather:.65} : null;
  for (const id of pitConflicts) propPlan.heroConflicts.push({id,kind:'log',component:'pit',target:'hero'});
  // Scatter IDs are allocated after reserving the author’s names.
  for (const [log,pit] of naturalPits) pit.id=log.id;
  const uprootField = makeUprootField([],strength,road,[...authoredPits.pits,...naturalPits.values()],protectedRoot);
  const farTrees = stand?.plantRing((x,z,r) => naturalIntersects?.(x,z,r) || uprootField.pitConflicts(x,z,r).length > 0) ?? [];
  if (stand) {
    protoCount = 1;
    for (const group of [trees,farTrees]) for (const tree of group) protoCount = Math.max(protoCount,tree.prototypeIndex + 1);
  }
  const mire=makeMireField({options,hydrology,bogs,worldSeed:seed,
    road,trees,solids:authored.footprints,pits:uprootField});
  if (landforms) leanRimTrees(trees, landforms);
  const terrainOptions = {mire,uprootField, road, lake, ...(water ? {water} : {}), ...(surface ? {surfaceEdits:surface} : {}), forest, extent, trees, seed, disturbance:settings.disturbance,
    logsEnabled:settings.logs !== false, stonesEnabled:settings.stones !== false,
    soilAt:settings.soilAt, soilRegions:ground?.soil?.regions, plantingInfluence:settings.plantingInfluence,
    ambientRadius:settings.ambientRadius ?? (!forest && extent > 30 ? 14.76 : undefined)};
  return {road, lake, bogs, water, landforms, surface, trees, ...(stand ? {farTrees} : {}), extent, protoCount, uprootField, propPlan, terrainOptions, heroConflicts:propPlan.heroConflicts};
}

// Stems standing just back from a landform rim lean a little toward the cut
// (undercut root plates on the outer edge). Deterministic, hero untouched.
function leanRimTrees(trees, landforms) {
  for (const [i, tree] of trees.entries()) {
    if (!i) continue;
    const rim = landforms.rimInfo(tree.x, tree.z);
    if (!rim || rim.beyond > 3.2 || rim.beyond < 0) continue;
    const lean = 0.055 * (1 - rim.beyond / 3.2) * Math.min(1, rim.depth / 1.5);
    if (lean < 0.004) continue;
    tree.leanX = (tree.leanX ?? 0) + lean * rim.dir[0];
    tree.leanZ = (tree.leanZ ?? 0) + lean * rim.dir[1];
  }
}
