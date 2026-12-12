import {placeShore} from './shore/placement.js';
import {createShorePlants} from './shore/plants.js';
import {plantBushes,bushInventory} from './bushes/placement.js';
import {withBogEcology} from './mire/ecology.js';
import {createBushRenderer} from './bushes/render.js';
import {makePocketSupport,makeRootPocketLitter} from './rootPocketLitter.js';
import {rootMoss,basalSurface} from './rootMoss.js';
import { readBarkHeight } from './engine/barkRelief.js';
import { refineBarkInWorker } from './engine/barkReliefWorker.js';
import { clusterMesh } from './engine/clusters.js';
import { canopyVisibility } from './engine/canopy.js';
import {bakeFarCanopy} from './farCanopy.js';
import {makeContactMapper} from './contactMapper.js';
import { makeSpruce } from './spruce.js';
import { makeFoliage, mergeMeshes } from './foliage.js';
import {inspectRoadScene} from './roadScene.js';
import {planTraffic,bakeImpressions,sampleImpressions} from './roadImpressions.js';
import {planGroundScene} from './groundAssembly.js';
import { makeTerrain } from './terrain.js';
import {roadWater,withRoadWater} from './roadWater.js';
import {lakeWaterMesh,surfaceAt,NO_LAKES,BANK_REACH} from './lake.js';
import { billboardMesh } from './engine/impostors.js';
import { GPUMesh } from './engine/gpu.js';
import { crownBounds, standDistances } from './engine/stand.js';
import { Scene, Node } from './engine/scene.js';
import { makeWoodSolid } from './engine/playerSolids.js';
import { identity, intersectsBox, transformPoint, mul } from './engine/math.js';

import { plantForest, plantedTreeMatrix, standForms, trackStand } from './stand.js';
import { buildSceneGrassField, sceneGrassProbe, setGroundGrassExclusions } from './grass/field.js';
import { resolveGrassSettings } from './grassDocument.js';
import { bakeSubstrateField } from './substrate.js';
import { createProps } from './props/index.js';
import {bakeLandformField} from './landformMaterial.js';
import {buildLandformDressing} from './landformDressing.js';
import {buildRavineTreeRoots,createRavineRootLayer} from './ravineTreeRoots.js';
import {bankCollar} from './ravineRootCollars.js';
import {buildCapitula} from './mire/capitula.js';
import {buildMirePlants} from './mire/plants.js';
import {resolveFloorOptions} from './floor/options.js';
import {createFloorLayer} from './floor/layer.js';
export {plantForest};

export function forestCamera(world) {
  let best=-Infinity,view;
  // Find a walkable opening with a sightline to the origin at standing height.
  const neighbors=world.trees.filter(t=>t.x*t.x+t.z*t.z<19*19);
  for(let i=0;i<48;i++) {
    const a=2*Math.PI*i/48,dx=Math.sin(a),dz=Math.cos(a),r=8.1;
    const x=r*dx,z=r*dz;
    let room=9,sightline=9;
    for(const t of neighbors) {
      room=Math.min(room,Math.hypot(t.x-x,t.z-z)-.35*t.scale);
      if(t===world.trees[0]) continue;
      const along=Math.max(.6,Math.min(r,t.x*dx+t.z*dz));
      sightline=Math.min(sightline,Math.hypot(t.x-along*dx,t.z-along*dz)-.35*t.scale);
    }
    const score=room+.63*sightline;
    if(score>best) {best=score;view={pos:[x,world.inspection.groundHeight(x,z)+1.72,z],target:[0,3.8,0],fov:66};}
  }
  return view;
}
export async function createWorld(device,settings) {
  const heightField=await readBarkHeight();
  const scene=new Scene();
  if(settings.onBuildProgress) await settings.onBuildProgress('Building the terrain and planting sites…');
  const {trees,farTrees=[],extent,road:field,lake,bogs,protoCount,propPlan,uprootField,terrainOptions,water:waterPlan,landforms,surface:surfaceEdits}=planGroundScene(settings,device.limits);
  const farCanopy=bakeFarCanopy(farTrees);
  // Forest-floor volume layer (src/floor): document knobs ground.extras.floor,
  // URL floor=0 (off: the previous floor exactly), soil=v1 implies off.
  const floorOptions=resolveFloorOptions(settings);
  const terrain=makeTerrain({...terrainOptions,farCanopy,...(floorOptions.enabled ? {floorDuff:floorOptions.duff*floorOptions.grass} : {})});
  const landformField=bakeLandformField(terrain);
  const ground=new GPUMesh(device,'Soil and duff',terrain.terrainLod ?? terrain.ground,null,false,terrain.contactChart);
  const mire=terrain.mire;
  const mireRegions=mire?.regions??(mire ? [mire.bounds] : []);
  const shoreFields=surfaceEdits?.list.filter(field=>field.kind==='shore')??[];
  const terrainCasters=ground.parts?.filter((tile,i)=>{
    if(i%2 || !tile.center)return false;
    const c=tile.center,e=tile.extent,pad=Math.hypot(e[0],e[2]);
    if(landformField?.hasCuts && landformField.cutIntersects(c[0]-e[0]-.5,c[2]-e[2]-.5,c[0]+e[0]+.5,c[2]+e[2]+.5))return true;
    for(const field of shoreFields) {
      const b=field.bounds;
      if(c[0]+e[0]>=b.minX && c[0]-e[0]<=b.maxX && c[2]+e[2]>=b.minZ && c[2]-e[2]<=b.maxZ &&
         Number.isFinite(field.edgeAt(c[0],c[2],pad)))return true;
    }
    return mireRegions.some(r=>c[0]+e[0]>=r.minX && c[0]-e[0]<=r.maxX &&
      c[2]+e[2]>=r.minZ && c[2]-e[2]<=r.maxZ);
  })??[];
  const pools=settings.puddles!==false ? roadWater(terrain,field) : null;
  const road=withRoadWater(field,pools);
  // One query for lakes and the road's wheel pools (the road keeps its own).
  // Open water exists only where a surface is drawn: inside the owning
  // lake's surface grid (outline + skirt) and below that lake's own level.
  // Saturated hollows elsewhere are wetness (wetnessAt), not water.
  const lakeWaterAt=lake ? (x,z)=>{
    const hit=surfaceAt(lake,x,z);
    if(!hit) return null;
    const level=hit.lake.level,h=terrain.groundHeight(x,z);
    return h<level ? {level,depth:level-h,lake:hit.lake.id,kind:hit.lake.kind,...(hit.lake.body ? {body:hit.lake.body} : {})} : null;
  } : null;
  terrain.waterAt=(x,z)=>lakeWaterAt?.(x,z) ?? pools?.waterAt(x,z) ?? null;
  const lakeMesh=lake && settings.lakeSurface!==false ? lakeWaterMesh(lake) : null;
  const water=pools ? new GPUMesh(device,'Water in closed wheel depressions',pools) : null;
  const carvedRoots=buildRavineTreeRoots(landforms?.incisedReaches,trees,terrain,settings.seed);
  const variants=[],rimVariants=[],pocketSupports=[],geometryCache=new WeakMap();
  const rimSites=carvedRoots?.owners.map((o,g)=>({tree:trees[o.treeIndex],g,y:terrain.siteHeights[o.treeIndex]}))??[];
  let inspection,geometryBytes=ground.bytes+(water?.bytes??0);
  for(let i=0;i<protoCount;i++) {
    if(settings.onBuildProgress) await settings.onBuildProgress('Building spruce geometry '+(i+1)+' of '+protoCount+'…');
    const seed=settings.seed+Math.imul(i,0x68bc21eb);
    const tree=makeSpruce(seed,standForms[i]), leaf=makeFoliage(tree);
    const playerWood=makeWoodSolid(tree.wood);
    const rims=rimSites.filter(({tree:t})=>t.prototypeIndex===i);
    for(const rim of rims) {
      const group=carvedRoots.groups[rim.g];
      group.collar=bankCollar(rim.tree,rim.y,terrain,tree.wood.rootJoin);
    }
    const woodReady=refineBarkInWorker(tree.wood,heightField);
    const mapper=makeContactMapper(seed),growth=standForms[i].growth??1;
    const basalChart=(x,y,z,mat)=>{
      y/=growth;
      if(y>.35 || (Math.round(mat)&15)!==0) return null;
      const chart=mapper(x/growth,z/growth);
      const h=Math.min(1,Math.max(0,(.30-y)/.13));
      return {...chart,weight:chart.weight*h*h*(3-2*h)};
    };
    const mesh=(label,src,sky=null,shoot=false,contact=null)=>{
      if(!geometryCache.has(src)) {
        const gpu=new GPUMesh(device,label,src,sky,shoot,contact);
        geometryCache.set(src,gpu);geometryBytes+=gpu.bytes;
      }
      return geometryCache.get(src);
    };
    // Size the actual generated crown including hanging shoots. The same
    // dimensional bounds serve culling, the bake camera and the billboard.
    let radius=1;
    for(const spray of leaf.sprays) radius=Math.max(radius,Math.hypot(spray.center[0],spray.center[2])+spray.radius);
    const h=tree.inspect.treeHeight+.24,r=radius+.1;
    const sky=canopyVisibility(leaf.sprays,r,h,leaf.detailMeshes);
    for(const s of leaf.sprays) s.sky=sky(...s.center);
    // Small open crowns fit the branchlet projections within a single coarse mesh budget.
    const keepBranchlets=leaf.mid.indices.length<=36000*3;
    const mid=mesh('Sprays '+i,leaf.mid,sky,true);
    const proto={height:h,radius:r,playerWood,keepBranchlets,woodMid:mesh('Wood LOD '+i,clusterMesh(tree.woodMid,4,Infinity,rims.length?tree.woodMid.rootIndexCount:0),sky,false,basalChart),
      mid,coarse:keepBranchlets?mid:mesh('Sprays LOD '+i,clusterMesh(leaf.coarse,4),sky,true),
      detailMeshes:leaf.detailMeshes.map((m,j)=>mesh('Needled shoot '+j,m,null,true)),
      axisMeshes:leaf.axisMeshes.map((m,j)=>mesh('Individual twig projections '+j,m,null,true)),
      compactMeshes:leaf.compactMeshes.map((m,j)=>mesh('Solid shoot LOD '+j,m,null,true)),
      coarseMeshes:leaf.coarseMeshes.map((m,j)=>mesh('Coarse projected shoot '+j,m,null,true)),
      cardMeshes:leaf.cardMeshes.map((m,j)=>mesh('Projected shoot '+j,m,null,true)),
      sprays:leaf.sprays,billboard:mesh('Whole tree views '+i,billboardMesh(r,h,i))};
    const closeWood=await woodReady;
    proto.wood=mesh('Displaced bark '+i,clusterMesh(closeWood,1.65,1.8,rims.length?closeWood.rootIndexCount:0),sky,false,basalChart);
    if(rims.length) {
      // Root faces precede shaft faces. The optional split in spatial
      // clustering preserves that boundary in the shared index buffer.
      const shaft=(src,firstIndex)=>({...src,firstIndex,count:src.count-firstIndex,
        parts:src.parts.filter(p=>p.firstIndex>=firstIndex)});
      const rim={...proto,wood:shaft(proto.wood,closeWood.rootIndexCount),
        woodMid:shaft(proto.woodMid,tree.woodMid.rootIndexCount)};
      for(const {tree:t} of rims){t.rimWood=rim;t.standVariant=protoCount+rimVariants.length;}
      rimVariants.push(rim);
    }
    const tiers=[tree.woodMid,closeWood];
    const basal=terrain.contactChart?tiers.map(m=>basalSurface(m,growth,0,settings.forest)):null;
    const colonies=rootMoss(tiers,seed,growth,basal);
    if(basal)pocketSupports.push(makePocketSupport(colonies,seed,growth,basal,settings.forest));
    if(colonies) {
      for(const [tier,wood] of [proto.woodMid,proto.wood].entries()) {
        const moss=mesh('Moss on root shoulders '+i,clusterMesh(colonies[tier],Infinity),sky);
        wood.parts.push(...moss.parts);
      }
    }
    variants.push(proto);
    if(i===0) inspection=leaf.inspect(terrain.groundHeight);
  }
  inspection.ground={
    height:terrain.groundHeight,collision:terrain.collision,waterAt:terrain.waterAt,
    // Lakes (src/lake.js): shoreDistance > 0 inside the waterline (m),
    // wetnessAt 0..1 from the field with the final ground height.
    water:{lakes:lake?.inspectLakes() ?? [],waterAt:terrain.waterAt,
      shoreDistance:(x,z)=>lake?.sdf(x,z) ?? -Infinity,contains:(x,z)=>!!lake?.contains(x,z),
      wetnessAt:(x,z)=>lake?.wetnessAt(x,z,terrain.groundHeight) ?? 0},
    // Standing stems (x, z, scale) for camera rigs and game systems.
    get stems() {return trees.map(t=>({x:t.x,z:t.z,scale:t.scale??1}));},
    sample:terrain.sampleGround,
    sampleSoil:terrain.sampleSoil,
    siteStrengths:terrain.siteStrengths.slice(),
    get document() {return structuredClone(settings.ground ?? {version:1});}
  };
  if(settings.ground?.trees) {
    const {regions=[],instances=[]}=settings.ground.trees;
    Object.defineProperty(inspection.ground,'trees',{enumerable:true,get:()=>({
      regions:structuredClone(regions),instances:structuredClone(instances),
      counts:{near:trees.length,far:farTrees.length}
    })});
  }
  if(terrain.mire) inspection.ground.mire=terrain.mire;
  // Landforms (src/landforms.js): rows {id,type,centerline,depthRange,length}
  // plus the shared-surface hook for game systems and tests.
  inspection.ground.landforms=landforms ? structuredClone(landforms.rows) : [];
  if(landforms) inspection.ground.landform={crossings:structuredClone(landforms.crossings),bounds:{...landforms.bounds},
    at:(x,z)=>terrain.sampleSoil(x,z).landform??null,
    section:(id,station)=>landforms.section(id,station,terrain.groundHeight),
    surface:{contributors:surfaceEdits.list.map(c=>({id:c.id,kind:c.kind,order:c.order??0,stage:c.stage??'finish',bounds:{...c.bounds}}))}};
  if(lake) inspection.ground.wetnessAt=inspection.ground.water.wetnessAt;
  else if(settings.mireHydrology) inspection.ground.wetnessAt=settings.mireHydrology.wetnessAt;
  if(road) inspection.ground.road=road.inspect?.(extent)??{sample:road.sample};
  inspection.ground.roads=inspectRoadScene(road,extent,terrain.groundHeight);
  // Fine traffic impressions follow the road's traffic plan (trafficPlan),
  // else provisional wheel/foot lines on the graded profile.
  const traffic=settings.impressions===false ? null : planTraffic(road,{seed:settings.seed,extent,heightAt:terrain.groundHeight,puddles:!!settings.printPools});
  const impressions=bakeImpressions(traffic,{seed:settings.seed,heightAt:terrain.groundHeight,quality:settings.printQuality});
  inspection.ground.impressions={tyres:traffic?.tyres.length??0,feet:traffic?.feet.length??0,puddles:traffic?.puddles?.length??0,stamps:impressions.stamps,
    plan:()=>structuredClone(traffic),sample:(x,z,footprint)=>sampleImpressions(impressions.words,x,z,footprint)};
  if(settings.onBuildProgress) await settings.onBuildProgress('Placing the forest floor…');
  const litter=makeRootPocketLitter(terrain,trees,pocketSupports,settings.seed);
  const cutDressing=landforms ? buildLandformDressing(landforms,terrain,{stones:settings.stones!==false,
    grass:settings.grass!==false,moss:floorOptions.enabled && floorOptions.moss>0}) : null;
  if(cutDressing)inspection.ground.landform.dressing=cutDressing.stats;
  const ravineRoots=createRavineRootLayer(device,carvedRoots,terrain);
  if(ravineRoots) {
    inspection.ground.landform.dressing.rimTreeRoots=ravineRoots.owners;
    inspection.ground.collision=ravineRoots.collision;
    geometryBytes+=ravineRoots.bytes;
  }
  const floorParts=[terrain.details,litter,...(cutDressing?.meshes??[])].filter(m=>m.indices.length);
  const floor=floorParts.length>1 ? mergeMeshes(floorParts) : floorParts[0]??terrain.details;
  const details=new GPUMesh(device,'Forest floor objects',clusterMesh(floor,Infinity,settings.forest?12:3.75));
  geometryBytes+=details.bytes;
  for(const [i,tree] of trees.entries()) {
    const y=terrain.siteHeights[i];
    tree.node=scene.root.add(new Node('spruce',plantedTreeMatrix(tree,y)));
  }
  const shore=placeShore({water:waterPlan,lake,terrain,road,trees,propPlan,settings});
  // Eroded shore banks (src/shore/erodedBank.js) dress their own lips.
  const bankCharts=terrain.surfaceEdits?.list.flatMap(c=>c.kind==='shore' ? c.reliefCharts??[] : [])??[];
  if(bankCharts.length)shore.relief={charts:bankCharts,terrain};
  const props=await createProps(device,{seed:settings.seed,forest:settings.forest,plan:propPlan,
    groundHeight:terrain.groundHeight,heightField,road,shore});
  geometryBytes+=props.bytes;
  Object.assign(inspection.ground,props.inspect);
  // Shrubs keep off landform faces through the same reservation as water.
  const bushWater=surfaceEdits ? {...(waterPlan?.reserve??{}),bushReason:(x,z,r)=>waterPlan?.reserve.bushReason(x,z,r) ??
    (surfaceEdits.blocks(x,z,r,'bush') ? 'landform' : null)} : waterPlan?.reserve;
  const planting=plantBushes(withBogEcology(settings,bogs),terrain,trees,road,props.solidFootprints,bogs,bushWater,shore.scatter);
  const shorePlants=shore.plants.length ? createShorePlants(device,shore.plants,terrain) : null;
  geometryBytes+=shorePlants?.bytes??0;
  // Water bodies (lake, bog, pond): fitted shores, levels, pools, zones.
  // `lakes` and `waterAt` stay the drawn surfaces on the final ground (lake
  // field + road pools); the planner adds bodies, bogs, zones and earthwork.
  if(waterPlan) {
    const rows=waterPlan.inspect(),drawn=inspection.ground.water;
    inspection.ground.water={...rows,lakes:drawn.lakes,fitted:rows.lakes,waterAt:drawn.waterAt,planWaterAt:waterPlan.waterAt,
      shoreDistance:drawn.shoreDistance,contains:drawn.contains,zoneAt:waterPlan.zoneAt,shoreAt:waterPlan.shoreAt,
      wetnessAt:(x,z)=>Math.max(waterPlan.wetnessAt(x,z,terrain.groundHeight),drawn.wetnessAt(x,z)),
      earthwork:waterPlan.earthwork.delta,hydrology:waterPlan.hydrology};
    Object.defineProperty(inspection.ground.water,'shore',{enumerable:true,get:()=>structuredClone({
      reaches:shore.reaches,lengths:shore.lengths,plants:shorePlants?.established??[],banks:shore.banks,
      stones:shore.stones,logs:props.seatedShoreLogs??shore.logs,scatter:shore.scatter,plantStats:shorePlants?.inspect??null
    })});
    inspection.ground.wetnessAt=inspection.ground.water.wetnessAt;
    if(bankCharts.length) {
      // Eroded shore banks: frame, prepared sections and lip spans in world space.
      const rows=bankCharts.map(c=>({id:c.id,length:c.length,level:c.level,spec:{...c.spec},stats:{...c.lastMap?.stats},
        lips:c.lastMap?.lips()??[],center:c.worldAt(c.length/2,0)}));
      inspection.ground.water.erodedBanks={rows:()=>structuredClone(rows),
        frame:(k,s)=>structuredClone(bankCharts[k].frame(s)),
        world:(k,s,n)=>bankCharts[k].worldAt(s,n),
        coordinates:(k,x,z)=>bankCharts[k].coordinates(x,z),
        section:(k,s)=>structuredClone(bankCharts[k].lastMap?.section('right',s)??null)};
    }
  }
  const bushes=planting.placements.length ? createBushRenderer(device,planting.placements) : null;
  geometryBytes+=bushes?.bytes??0;
  const shrubRows=bushInventory(planting.placements);
  Object.defineProperty(inspection.ground,'bushes',{enumerable:true,get:()=>structuredClone(shrubRows)});
  inspection.ground.bushPlacement={rejected:planting.rejected,shortfalls:planting.shortfalls};
  inspection.ground.bushStats=()=>structuredClone(bushes?.stats??{instances:0,bytes:0});
  setGroundGrassExclusions(terrain,props.solidFootprints,uprootField);
  const mirePlants=buildMirePlants(device,terrain);
  const capitula=buildCapitula(device,terrain);
  if(capitula) {
    inspection.ground.mire.capitula=capitula.inspect;
    geometryBytes+=capitula.bytes;
  }
  if(mirePlants) {
    inspection.ground.mire??={};
    inspection.ground.mire.plants=mirePlants.inspect;
    geometryBytes+=mirePlants.bytes;
  }
  if(lake) {
    // Grass, shrubs and the floor's own systems stay off the water and the
    // saturated strip of bank just above it.
    const dry=terrain.grassExcluded;
    const habitats=new Map(waterPlan?.bodies.filter(f=>f.shoreHabitat).map(f=>[f.id,f.shoreHabitat]));

    terrain.grassExcluded=(x,z,padding=0)=>{
      if(dry?.(x,z,padding)) return true;
      const hit=lake.locate(x,z,padding);
      if(!hit || hit.s<-BANK_REACH) return false;
      if(hit.s<0 && hit.s>-4-padding) {
        const reach=habitats.get(hit.lake.body)?.near(x,z);
        const bare=reach?.form==='beach' ? 1.65 : reach?.form==='peat' ? .85 : reach?.form==='rocky' ? .75 : .35;
        if(reach && hit.s>-bare-padding) return true;
      }
      if(terrain.mire && lakeWaterAt(x,z))return true;
      return hit.s>-padding-.2 || (hit.s>-3-padding && terrain.groundHeight(x,z)<hit.lake.level+.07);
    };
  }
  if(landformField?.excludesGrass) {
    const previous=terrain.grassExcluded;
    terrain.grassExcluded=(x,z,padding=0)=>landformField.excludesGrass(x,z,padding) || !!previous?.(x,z,padding);
  }
  let floorLayer=null;
  if(floorOptions.enabled) {
    const stems=trees.map(t=>({x:t.x??0,z:t.z??0,r:.45*(t.scale??1)}));
    const shrubs=planting.placements.map(p=>({x:p.pos[0],z:p.pos[2],r:p.radius*.5}));
    const hash=new Map(),cell=6;
    for(const o of [...stems,...shrubs]) {
      const k=Math.floor(o.x/cell)+','+Math.floor(o.z/cell);
      if(!hash.has(k))hash.set(k,[]);hash.get(k).push(o);
    }
    const small=new Set(['needles','core','cone','twig']);
    const excluded=(x,z,type,R)=>{
      const tiny=small.has(type);
      if(road) {const lane=road.sample(x,z); if(lane.edgeDistance<(tiny ? .05 : .3)+.5*R || (lane.bed??0)>.05) return true;}
      if(terrain.waterAt?.(x,z)) return true;
      if(terrain.grassExcluded?.(x,z,tiny ? 0 : .6*R)) return true;
      if(terrain.mire && terrain.sampleSoil(x,z).mireWeight>.12) return true;
      const ix=Math.floor(x/cell),iz=Math.floor(z/cell);
      for(let j=iz-1;j<=iz+1;j++) for(let i=ix-1;i<=ix+1;i++) for(const o of hash.get(i+','+j)??[])
        if(Math.hypot(x-o.x,z-o.z)<o.r+.6*R) return true;
      return false;
    };
    const wetnessAt=inspection.ground.wetnessAt;
    floorLayer=createFloorLayer(device,{seed:settings.seed,options:floorOptions,terrain,trees,road,half:terrain.half,forest:settings.forest,
      wetnessAt:wetnessAt ? (x,z)=>wetnessAt(x,z) : null,excluded});
    geometryBytes+=floorLayer.bytes;
  }
  inspection.ground.floor=floorLayer ? {enabled:true,options:floorLayer.options,habitat:floorLayer.inspect,pieces:floorLayer.pieces,
    get stats(){return {...floorLayer.stats,pass:floorLayer.pass};}} : {enabled:false,options:floorOptions};
  inspection.ground.pits=structuredClone(uprootField.pits);
  inspection.ground.uprootAt=uprootField.sample;
  inspection.ground.grassExcluded=terrain.grassExcluded ?? (()=>false);
  for(const tree of farTrees) {
    const height=terrain.groundHeight(tree.x,tree.z);
    tree.node=scene.root.add(new Node('distant spruce',plantedTreeMatrix(tree,height)));
  }
  const standTrees=farTrees.length ? trees.concat(farTrees) : trees;
  const standRevisions=trackStand(standTrees);
  const grassField=buildSceneGrassField(settings,terrain,trees,road);
  const probeGrass=sceneGrassProbe(settings,terrain,trees,road);
  const substrateField=terrain.substrate ? bakeSubstrateField(terrain.substrate,{half:terrain.half,forest:settings.forest}) : null;
  // Game systems read the same substrate mosaic the floor is drawn with.
  if(terrain.substrate) inspection.ground.substrate=(x,z)=>{
    const [moss,lichen,humus,thatch]=terrain.substrate(x,z);
    return {moss,lichen,humus,thatch};
  };
  inspection.ground.grass=grassField ? {
    enabled:true,seed:grassField.seed,extent:grassField.extent,
    habitat(x,z) {
      const [density,height,dead,shade]=grassField.habitat(x,z);
      return {density,height:2*height,dead,shade};
    },
    // Final cover for another grass section (a draft) on this terrain.
    probe(section) {
      return probeGrass(resolveGrassSettings(section,{seed:settings.seed}));
    }
  } : {enabled:false};
  return {standVariants:rimVariants.length?variants.concat(rimVariants):undefined,ravineRoots,floor:floorLayer,terrainCasters,farCanopy,farTrees,standTrees,shorePlants,waterOptions:settings.waterOptions,lakeField:lake?.pack() ?? NO_LAKES,lakeMesh,lakes:lake?.lakes ?? [],capitula,mirePlants,bushes,grassField,substrateField,landformField,scene,trees,variants,inspection,road,surface:inspection.ground,ground,water,details,props,extent,litterField:terrain.details.litterField,impressions,visitGround:ravineRoots?.visit??terrain.visitGround,hasPlanting:!!terrain.contactChart,geometryBytes,standRevisions,forest:settings.forest,
    debug:{view:null,lod:null,isolate:null,pin:null}};
}

function addVisibleMesh(list,planes,mesh,kind,tree,fade=1,polarity=0,seed=0) {
  const m=tree.node.world;
  if(!mesh.parts) {list.add(mesh,kind,m,tree.tint,1,fade,polarity,seed);return;}
  for(const part of mesh.parts) {
    const p=transformPoint(m,part.center),e=part.extent;
    const extent=k=>Math.abs(m[k])*e[0]+Math.abs(m[4+k])*e[1]+Math.abs(m[8+k])*e[2];
    if(intersectsBox(planes,p[0],p[1],p[2],extent(0),extent(1),extent(2)))
      list.add(part,kind,m,tree.tint,1,fade,polarity,seed);
  }
}

export function buildDrawList(world,list,eye,planes,{shadow=false,cascade=0,screenScale=1,stand=null,lod:lodOverride=null}={}) {
  list.clear();list.nearTrees=[];
  const groundTransform=identity();
  const {isolate,lod:debugLod,view}=world.debug;
  if(!shadow && (!isolate || isolate==='terrain')) {
    if(!isolate && world.water)list.add(world.water,'solid',groundTransform,undefined,-1);
    const tiles=world.ground.parts;
    if(!tiles) list.add(world.ground,'solid',groundTransform,undefined,-1);
    else {
      for(let i=0;i<tiles.length-1;i+=2) {
        const fine=tiles[i], c=fine.center,e=fine.extent;
        if(!intersectsBox(planes,...c,...e)) continue;
        const dx=Math.max(0,Math.abs(eye[0]-c[0])-e[0]);
        const dz=Math.max(0,Math.abs(eye[2]-c[2])-e[2]);
        const far=Math.hypot(dx,eye[1],dz)>42*screenScale;
        list.add(far?tiles[i+1]:fine,'solid',groundTransform,undefined,-1);
      }
      list.add(tiles.at(-1),'solid',groundTransform,undefined,-1);
    }
  }
  if(shadow && (!isolate || isolate==='terrain')) {
    for(const tile of world.terrainCasters) {
      if(intersectsBox(planes,...tile.center,...tile.extent))list.add(tile,'solid',groundTransform,undefined,-1);
    }
  }
  if(isolate==='terrain') {
    list.upload();
    return;
  }
  if(!isolate) for(const part of world.details.parts) {
    if(intersectsBox(planes,...part.center,...part.extent)) list.add(part,view==='ids'&&!shadow?'debris':'solid',groundTransform,undefined,-1);
  }
  if(!isolate)world.ravineRoots?.collect(list,planes,eye,screenScale,shadow,view==='ids'&&!shadow);
  if(!shadow && !isolate)world.capitula?.collect(list,planes,eye,screenScale);
  if(!isolate && world.shorePlants) world.shorePlants.collect(list,planes,eye,{shadow,cascade,screenScale,ids:view==='ids'&&!shadow});
  if(!isolate && world.mirePlants)world.mirePlants.collect(list,planes,eye,{shadow,screenScale});
  if(!isolate && world.props) world.props.collect(list,planes,eye,{shadow,screenScale,ids:view==='ids'&&!shadow});
  if(!isolate && world.floor) world.floor.collect(list,planes,eye,{shadow,cascade,screenScale,ids:view==='ids'&&!shadow});
  if(!isolate && world.bushes) world.bushes.collect(list,planes,eye,{shadow,cascade,screenScale,ids:view==='ids'&&!shadow,highest:debugLod==='highest'});
  const lod=lodOverride??standDistances(screenScale,shadow?cascade:-1);
  const candidates=isolate==='hero'?[world.trees[0]]:isolate==='none'?[]:
    stand?stand.nearby(eye,lod.local):world.standTrees??world.trees;
  for(const tree of candidates) {
    const proto=tree.rimWood??world.variants[tree.prototypeIndex],m=tree.node.world;
    const {x,y,z,radius:r,halfHeight:h,size}=crownBounds(proto,m);
    if(!intersectsBox(planes,x,y,z,r,h+.2,r)) continue;
    if(tree.farOnly) {
      if(!shadow || Math.hypot(x-eye[0],z-eye[2])-r <= (cascade===0 ? 13 : 63))
        list.add(proto.billboard,'proxy',m,tree.tint);
      continue;
    }
    if(!shadow && debugLod==='highest') {
      addVisibleMesh(list,planes,proto.wood,'solid',tree);
      for(const s of proto.sprays) {
        const center=transformPoint(m,s.needleCenter);
        const box=s.halfExtent,axes=mul(m,s.matrix);
        const extent=[0,1,2].map(k=>{
          let span=.17; // Allow for the maximum world-space wind excursion.
          for(let a=0;a<3;a++) {
            const j=a*4;
            span+=Math.abs(axes[j+k])*box[a]/Math.hypot(s.matrix[j],s.matrix[j+1],s.matrix[j+2]);
          }
          return span;
        });
        if(intersectsBox(planes,...center,...extent))
          list.add(proto.detailMeshes[s.variant],'cards',axes,tree.tint.map(c=>c*s.tint),s.sky);
      }
      continue;
    }
    const xz=Math.hypot(eye[0]-x,eye[2]-z);
    const d=Math.hypot(Math.max(0,xz-r),Math.max(0,Math.abs(eye[1]-y)-h));
    const nearScale=world.forest&&!shadow?Math.min(1,size):1;
    if(stand&&d>=lod.local*nearScale)continue;
    const farStart=lod.start*size,farEnd=lod.end*size;
    const blend=!shadow&&world.forest&&d>farStart&&d<farEnd;
    if(world.forest && d>=farEnd) {
      list.add(proto.billboard,'proxy',m,tree.tint);
      continue;
    }
    const seed=10039*(tree.prototypeIndex+1)+Math.round((tree.yaw+.1)*908);
    const fade=blend?1-(d-farStart)/(farEnd-farStart):1;
    if(blend) list.add(proto.billboard,'proxy',m,tree.tint,1,fade,-1,seed);
    const close=!shadow&&d<lod.local*nearScale;
    const wood=!shadow&&d<1.6*screenScale*nearScale?proto.wood:proto.woodMid;
    addVisibleMesh(list,planes,wood,blend?'solidFade':'solid',tree,fade,blend?1:0,seed);
    if(close) {list.nearTrees.push(tree);continue;}
    const coarse=shadow?world.forest&&d>4.5:world.forest;
    addVisibleMesh(list,planes,coarse?proto.coarse:proto.mid,'cards',tree,fade,blend?1:0,seed);
  }
  if(!isolate) world.scene.collect(list,planes,shadow,view==='ids');
  list.upload();
}
