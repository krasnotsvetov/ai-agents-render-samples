import {GPUMesh} from '../engine/gpu.js';
import {intersectsBox,treeMatrix} from '../engine/math.js';
import {rng} from '../treeMath.js';
import {shorePlantModel} from './plantModel.js';

const tiers=['near','mid','far'];
const owner=(w,body)=>w && (w.body??w.lake)===body;

function fitClump(row,matrix,roots,terrain) {
  const {x,z,scale,body,kind}=row, ground=terrain.groundHeight;
  const h=.11*scale, dx=(ground(x+h,z)-ground(x-h,z))/(2*h), dz=(ground(x,z+h)-ground(x,z-h))/(2*h);
  matrix[1]=dx*matrix[0]+dz*matrix[2];
  matrix[9]=dx*matrix[8]+dz*matrix[10];
  let lowest=Infinity,highest=-Infinity;
  const originalY=matrix[13];
  for(const [u,v,w] of roots) {
    const xx=x+matrix[0]*u+matrix[8]*w,zz=z+matrix[2]*u+matrix[10]*w;
    const water=terrain.waterAt(xx,zz);
    if(kind==='sedge'?water:!owner(water,body)||water.depth<.1||water.depth>1.5)return null;
    const gap=matrix[13]+u*matrix[1]+v*matrix[5]+w*matrix[9]-ground(xx,zz);
    lowest=Math.min(lowest,gap);highest=Math.max(highest,gap);
  }
  // At a triangle boundary, an oblique clump can span a crease. Retain the
  // group only when every individual rooting point can enter the bed by 1 cm.
  if(highest-lowest>.009)return null;
  matrix[13]-=highest+.00075;
  const adjustment=matrix[13]-originalY;
  return {sink:Math.max(0,-(lowest+adjustment)),clearance:Math.max(0,highest+adjustment)};
}

export function createShorePlants(device,rows,terrain) {
  if(!rows?.length)return null;
  const prototypes=new Map(),instances=[],established=[];
  const stats={requested:rows.length,clumps:0,culms:0,pads:0,flowers:0,rejected:0,
    horsetailClumps:0,maxRootGapM:0,maxRootSinkM:0,maxPadLevelErrorM:0,counts:{reed:0,rush:0,sedge:0,lily:0}};
  let bytes=0;
  for(const row of rows) {
    const random=rng(row.seed),variant=Math.floor(random()*3),lily=row.kind==='lily';
    const flower=lily && random()<.068, key=row.kind+'/'+variant+'/'+Number(flower);
    let proto=prototypes.get(key);
    if(!proto){
      const models=tiers.map((_,t)=>shorePlantModel(row.kind,variant,t,flower));
      const meshes=models.map((m,t)=>new GPUMesh(device,row.kind+' '+tiers[t],m,null,true));
      for(const m of meshes)bytes+=m.bytes;
      proto={meshes,roots:models[0].roots,
        // All LODs describe the same plant, allowing a conservative union.
        radius:Math.max(...models.flatMap(m=>[0,2].map(k=>Math.abs(m.bounds.center[k])+m.bounds.extent[k])))*1.42,
        height:Math.max(...models.map(m=>m.bounds.center[1]+m.bounds.extent[1]))};
      prototypes.set(key,proto);
    }
    const {x,z,y,yaw,scale,depth}=row;
    const matrix=treeMatrix(x,y,z,yaw,scale);
    if(lily){
      const water=terrain.waterAt(x,z);
      if(!owner(water,row.body) || water.depth<.5 || water.depth>2.5){stats.rejected++;continue;}
      matrix[13]=water.level;
      stats.maxPadLevelErrorM=Math.max(stats.maxPadLevelErrorM,Math.abs(matrix[13]-water.level));
      stats.pads++;if(flower)stats.flowers++;
    }else{
      // Deep emergent beds have longer internodes below the waterline.
      if(row.kind!=='sedge')matrix[5]=Math.max(scale,(depth+.25)/Math.max(.4,proto.height*.74));
      const contact=fitClump(row,matrix,proto.roots,terrain);
      if(!contact){stats.rejected++;continue;}
      stats.maxRootGapM=Math.max(stats.maxRootGapM,contact.clearance);
      stats.maxRootSinkM=Math.max(stats.maxRootSinkM,contact.sink);
      stats.culms+=proto.roots.length;stats.clumps++;
      if(row.kind==='rush' && variant===2)stats.horsetailClumps++;
    }
    established.push(row);
    stats.counts[row.kind]++;
    const warm=random()-.5,light=.91+.18*random();
    const tint=[light*(1+.26*warm),light,light*(1-.23*warm)];
    const windAllowance=.16*matrix[5]*proto.height;
    const radius=proto.radius*scale+windAllowance+.013;
    const high=matrix[13]+matrix[5]*proto.height+.04+Math.abs(matrix[1])*proto.radius+Math.abs(matrix[9])*proto.radius;
    const low=matrix[13]-(lily?depth:.025);
    const seed=(row.seed>>>0)%16777213;
    instances.push({proto,x,y:(high+low)*.5,z,radius,halfHeight:(high-low)*.5,
      fine:[matrix,tint,depth,1,0,seed],coarse:[matrix,tint,depth,1,0,seed],
      lodScale:scale*(lily?.63:1)});
  }
  const layer={bytes,established,inspect:stats,shadedMaterial:'shorePlant',collect};
  function collect(list,planes,eye,{shadow=false,cascade=0,screenScale=1,ids=false}={}) {
    const kind=shadow || ids?'shorePlant':layer.shadedMaterial;
    for(const inst of instances) {
      const {x,y,z,halfHeight:h,radius:r,proto}=inst;
      if(!intersectsBox(planes,x,y,z,r,h,r))continue;
      if(shadow) {
        inst.coarse[3]=1;inst.coarse[4]=0;
        list.addRecord(proto.meshes[cascade===0?1:2],kind,inst.coarse);
        continue;
      }
      const d=Math.hypot(Math.max(0,Math.abs(eye[0]-x)-r),Math.max(0,Math.abs(eye[1]-y)-h),
        Math.max(0,Math.abs(eye[2]-z)-r))/(inst.lodScale*screenScale);
      const near=d<13, lower=near?5.0:19.0, upper=near?8.5:30.0;
      const fine=Math.max(0,Math.min(1,(upper-d)/(upper-lower))), tier=near?0:1;
      if(fine>0) {
        inst.fine[3]=fine;inst.fine[4]=fine===1?0:1;
        list.addRecord(proto.meshes[tier],kind,inst.fine);
      }
      if(fine<1) {
        inst.coarse[3]=fine;inst.coarse[4]=fine===0?0:-1;
        list.addRecord(proto.meshes[tier+1],kind,inst.coarse);
      }
    }
  }
  return layer;
}
