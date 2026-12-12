import {treeMatrix,transformPoint} from '../engine/math.js';
import {PropFootprints} from '../props/footprints.js';
import {standFootprint} from '../stand.js';
import {rng,TAU} from '../treeMath.js';
import {fittedBogOwner} from '../mire/ecology.js';
import {makeBushModel} from './model.js';

function idSeed(id,seed) {
  let n=seed|0;
  for(let i=0;i<id.length;i++) n=Math.imul(n^id.charCodeAt(i),16777619);
  return n;
}

function seat(x,z,scale,yaw,model,terrain) {
  const height=terrain.groundHeight, y=height(x,z), m=treeMatrix(x,y,z,yaw,scale);
  const reach=Math.max(.08,scale*model.radius*.35);
  const dx=(height(x+reach,z)-height(x-reach,z))/(2*reach);
  const dz=(height(x,z+reach)-height(x,z-reach))/(2*reach);
  // Let distant axes follow the ground grade, keeping each shoot upright.
  m[1]=dx*m[0]+dz*m[2];
  m[9]=dx*m[8]+dz*m[10];
  let lower=0;
  for(const root of model.roots) {
    const [rx,ry,rz]=transformPoint(m,root);
    lower=Math.min(lower,height(rx,rz)-ry);
  }
  m[13]+=lower;
  const roots=[];
  for(const path of model.rootPaths) {
    let a=transformPoint(m,path[0]);
    if(a[1]>height(a[0],a[2])) return null;
    let contact;
    for(let i=1;i<path.length;i++) {
      let b=transformPoint(m,path[i]);
      if(b[1]>=height(b[0],b[2])) {
        for(let j=0;j<14;j++) {
          const mid=a.map((v,k)=>(v+b[k])*.5);
          if(mid[1]<height(mid[0],mid[2])) a=mid;
          else b=mid;
        }
        contact=b;
        break;
      }
      a=b;
    }
    if(!contact) return null;
    roots.push(contact);
  }
  return {matrix:m,roots};
}

// The most interior signed distance owns a point. Outside every fitted bog
// this selects its nearest perimeter, and its own lagg/forest transition.
function zoneAt(bogs,x,z,owner) {
  let nearest=Infinity,zone='forest',bodyId;
  for(const bog of bogs) {
    const sample=bog.zones.at(x,z);
    if(sample.d<nearest) {nearest=sample.d;zone=sample.zone;bodyId=bog.id;}
  }
  return owner===undefined || bodyId===owner ? zone : null;
}

export function plantBushes(settings,terrain,trees,road,props,bogs=[],water=null,shoreScatter=[]) {
  const placements=[],rejected=[],shortfalls=[],section=settings.ground?.bushes??{};
  if(settings.bushes===false || (!section.instances?.length && !section.scatter?.some(s=>s.count) && !shoreScatter.length))
    return {placements,rejected,shortfalls};
  const trunks=new PropFootprints(),occupied=new PropFootprints(),forms=new Map();
  const footprints=standFootprint(settings.seed);
  for(const tree of trees) footprints.visit(tree,(x,z,r)=>{trunks.add({x,z,r});});
  function establish(id,spec,x,z,seed,scale) {
    if(spec.zones && !spec.zones.includes(zoneAt(bogs,x,z,spec[fittedBogOwner]))) return 'zone';
    const random=rng(seed);
    let genotype=Math.floor(random()*4);
    if(spec.form==='open'&&spec.species==='willow') genotype=2+genotype%2;
    const mixedOpen=spec.form==='mixed'&&(spec.species==='bilberry'||genotype>=2);
    const form=spec.form==='open'||mixedOpen?'open':'dense';
    const seedKey=spec.species+'/'+genotype, key=seedKey+'/'+form;
    if(!forms.has(key)) forms.set(key,makeBushModel(spec.species,idSeed(seedKey,1337),form));
    const model=forms.get(key), radius=model.radius*scale, yaw=TAU*random();
    if(Math.max(Math.abs(x),Math.abs(z))+radius>terrain.half) return 'extent';
    const edge=road?.edgeDistanceAt?.(x,z)??road?.sample(x,z)?.edgeDistance??Infinity;
    if(edge<radius+.03) return 'road';
    if(props?.intersects(x,z,radius)) return 'prop';
    if(trunks.intersects(x,z,radius)) return 'spruce';
    if(terrain.waterAt?.(x,z)) return 'water';
    // Shrubs without explicit bog zones are dry-ground plants: the water
    // bodies' reservation keeps them off open water and wet mire.
    const wet=spec.zones ? null : water?.bushReason(x,z,radius);
    if(wet) return wet;
    if(occupied.intersects(x,z,radius*.48)) return 'bush';
    if(spec.habitat && spec.habitat!=='any') {
      const canopy=terrain.sampleGround(x,z).canopy;
      if(spec.habitat==='shade' ? canopy<.28 : canopy>.35) return 'habitat';
    }
    const seated=seat(x,z,scale,yaw,model,terrain);
    if(!seated) return 'root-contact';
    const {matrix,roots}=seated;
    if(roots.some(([rx,,rz])=>terrain.waterAt?.(rx,rz))) return 'water';
    if(spec.zones && roots.some(([rx,,rz])=>!spec.zones.includes(zoneAt(bogs,rx,rz,spec[fittedBogOwner])))) return 'zone';
    const pos=[x,terrain.groundHeight(x,z),z];
    const anchors={root:roots[0],fork:transformPoint(matrix,model.anchors.fork),
      leaf:transformPoint(matrix,model.anchors.leaf)};
    // Include vertical variation across a genotype seated on tilted ground.
    const height=scale*model.height+(matrix[13]-pos[1])+model.radius*Math.hypot(matrix[1],matrix[9]);
    placements.push({id,species:spec.species,genotype,form,seed,scale,yaw,model,matrix,pos,roots,anchors,height,radius});
    occupied.add({x,z,r:radius*.48});
    return null;
  }

  const used=new Set(section.instances?.map(s=>s.id));
  for(const spec of section.instances??[]) {
    const reason=establish(spec.id,spec,spec.x,spec.z,spec.seed??idSeed(spec.id,settings.seed),spec.size??1);
    if(reason) rejected.push({id:spec.id,reason});
  }
  for(const rule of [...section.scatter??[],...shoreScatter]) {
    if(!rule.count) continue;
    const seed=rule.seed??idSeed(rule.id,settings.seed), r=rng(seed);
    const centres=[];
    for(let i=0;i<Math.max(1,Math.min(16,Math.ceil(rule.count/7)));i++) {
      const a=TAU*r(), d=.75*rule.radius*Math.sqrt(r());
      centres.push([d*Math.cos(a),d*Math.sin(a)]);
    }
    let count=0;
    for(let i=0;i<rule.count;i++) {
      let id=rule.id+'/'+i;
      while(used.has(id)) id+='/';
      const seedling=idSeed(String(i),seed),site=rng(seedling),scale=(rule.size??1)*(.72+.48*site());
      for(let attempt=0;attempt<28;attempt++) {
        const c=centres[Math.floor(site()*centres.length)],a=TAU*site();
        const d=rule.radius*(attempt<16?.36:1)*Math.sqrt(site());
        const dx=(attempt<16?c[0]:0)+d*Math.cos(a),dz=(attempt<16?c[1]:0)+d*Math.sin(a);
        if(Math.hypot(dx,dz)>rule.radius) continue;
        if(!establish(id,rule,rule.x+dx,rule.z+dz,seedling,scale)) {
          used.add(id);count++;break;
        }
      }
    }
    if(count!==rule.count) shortfalls.push({id:rule.id,requested:rule.count,placed:count});
  }
  return {placements,rejected,shortfalls};
}

export function bushInventory(placements) {
  return placements.map(({id,species,genotype,form,pos,height,radius,roots,anchors,scale,seed})=>
    ({id,species,genotype,form,pos,height,radius,roots,anchors,size:scale,seed}));
}
