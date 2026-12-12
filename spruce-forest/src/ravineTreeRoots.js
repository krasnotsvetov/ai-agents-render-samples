// Exposed portions of live spruce roots at a freshly incised reach. A
// transport root starts inside its tree's bole, follows a grown buttress,
// then divides on real cut faces. The smaller sinkers re-enter the earth.
import {PropMesh,tube} from './props/propMesh.js';
import {makeRootPaths} from './rootPaths.js';
import {plantedTreeMatrix,standForms} from './stand.js';
import {add,sub,scale,dot,unit,clamp,transformPoint} from './engine/math.js';
import {rng,TAU} from './treeMath.js';
import {createTerrainTriangleIndex,createTerrainCollision} from './terrainCollision.js';
import {GPUMesh} from './engine/gpu.js';
import {identity,intersectsBox} from './engine/math.js';

const mix=(a,b,t)=>a+t*(b-a);
const smooth=(a,b,x)=>{const u=clamp((x-a)/(b-a),0,1);return u*u*(3-2*u);};
function nearest(frames,tree) {
  let nearest=null;
  for(let i=1;i<frames.length;i++) {
    const a=frames[i-1],b=frames[i],dx=b.at[0]-a.at[0],dz=b.at[1]-a.at[1];
    const v=clamp(((tree.x-a.at[0])*dx+(tree.z-a.at[1])*dz)/(dx*dx+dz*dz||1),0,1);
    const x=mix(a.at[0],b.at[0],v),z=mix(a.at[1],b.at[1],v);
    const d=Math.hypot(tree.x-x,tree.z-z);
    if(!nearest || d<nearest.d)nearest={s:mix(a.s,b.s,v),d,sign:Math.sign((tree.x-x)*a.normal[0]+(tree.z-z)*a.normal[1])};
  }
  return nearest;
}

function treeRoots(mesh,coarse,tree,treeIndex,reach,site,terrain,seed,inspect) {
  const length=reach.end-reach.start,sign=site.sign;
  const frame=s=>reach.frame(clamp(s,0,length));
  const y=terrain.siteHeights[treeIndex],scaleY=tree.scale;
  const xz=frame(site.s);
  const channel=terrain.groundHeight(...xz.at);
  if(site.d>reach.halfWidth+2 || site.d<.4 || y-channel<1.35 || site.s<.8 || site.s>length-.8)return;
  // A horizontal ray starts inside the ravine air. Requiring a soil face
  // facing the origin rejects the opposite wall and grazed terrace tops.
  function wall(s,height){
    if(s<.05 || s>length-.05)return;
    const f=frame(s),dir=[sign*f.normal[0],0,sign*f.normal[1]];
    const origin=[f.at[0],height,f.at[1]];
    return terrain.collision.raycast(origin,dir,reach.halfWidth+2.25).find(hit=>dot(dir,hit.normal)<-.15);
  }
  const bank=wall(site.s,y-.32*scaleY);
  if(!bank || site.d-bank.distance>2.05*scaleY+.3 || bank.distance-site.d>.16)return;
  const proto=tree.prototypeIndex,treeSeed=seed+Math.imul(proto,0x68bc21eb);
  const grown=makeRootPaths(treeSeed),transform=plantedTreeMatrix(tree,y),growth=standForms[proto].growth??1;
  const rootSeeds=rng(treeSeed^Math.imul(Math.round(tree.x*100),4202921)^Math.round(tree.z*100));
  const toward=unit([bank.point[0]-tree.x,0,bank.point[2]-tree.z]);
  const ridges=grown.basalRoots.filter(p=>p.order===0).map(path=>{
    const ref=path.points[Math.min(path.points.length-1,2)];
    const p=transformPoint(transform,[ref.x*growth,ref.crest*growth,ref.z*growth]);
    const dir=unit([p[0]-tree.x,0,p[2]-tree.z]);
    return {path,dir,score:dot(dir,toward)};
  }).filter(r=>r.score>.12).sort((a,b)=>b.score-a.score);
  const firstIndices=mesh.i.length,stats={tree:tree.id??treeIndex,treeIndex,reach:reach.id,s:site.s,bank:sign,treeBase:[tree.x,y,tree.z],rim:bank.point,
    structural:0,laterals:0,feeders:0,wallStations:0,maximumFacetOffset:0,axes:inspect?[]:undefined};
  function draw(points,radii,phase,order) {
    const sides=order===0?13:order===1?10:7;
    // Integer radial tiling closes the cylindrical bark chart. Both material
    // IDs use the standing spruce's scanned atlas, normal and roughness.
    const repeats=Math.max(1,Math.round(TAU*radii[0]/.29));
    const mature=radii[0]>.033,tone=(mature?.87:.85)+.12*rootSeeds();
    const attrs=(j,angle,p,n,along)=>({
      uv:[phase+repeats*angle/TAU,phase*.39+along/(mature?.38:.15)],
      color:mature?[tone,tone*.94,tone*.87]:[.154*tone,.094*tone,.059*tone],mat:mature?0:1
    });
    const section={shape:(j,a)=>1+.12*Math.cos(2*a+phase+.035*j)+.045*Math.sin(3*a-phase)};
    tube(mesh,points,radii,sides,attrs,section);
    tube(coarse,points,radii,order===0?7:order===1?5:3,attrs,section);
    if(inspect)stats.axes.push({order,points,radii});
    if(order===0)stats.structural++;else if(order===1)stats.laterals++;else stats.feeders++;
  }
  function onWall(start,s0,y0,drop,drift,radius,order,phase){
    const steps=Math.max(7,Math.ceil(Math.hypot(drop,drift)/(.082+order*.011)));
    const points=[start],radii=[radius],coords=[[s0,y0]];
    const bend=(rootSeeds()-.5)*Math.min(.85,.45*drop),wave=rootSeeds();
    for(let i=1;i<=steps;i++) {
      const t=i/steps;
      const s=s0+drift*t+bend*Math.sin(Math.PI*t)+.06*drop*Math.sin(phase+2.8*Math.PI*t)*Math.sin(Math.PI*t);
      const h=y0-drop*(.65*t+.35*t*t)+.06*drop*Math.sin(t*Math.PI*2+phase)*Math.sin(Math.PI*t);
      const hit=wall(s,h);
      if(!hit)break;
      const rad=radius*mix(1,order===0?.12:.08,t**.76)*(.96+.067*Math.sin(phase+8*t));
      // Most of the axis remains in contact. Pressure humps and shallow
      // sediment lenses vary burial instead of suspending a tube above soil.
      const burial=.21+.63*Math.sin(t*7.1+phase)+.25*Math.sin(t*16+TAU*wave);
      const offset=rad*(burial-1.95*smooth(.84,1,t));
      const p=add(hit.point,scale(hit.normal,offset));
      if(Math.hypot(...sub(p,points.at(-1)))>Math.max(.35,2.4*Math.hypot(drop,drift)/steps))break;
      points.push(p);radii.push(rad);coords.push([s,h]);
      stats.maximumFacetOffset=Math.max(stats.maximumFacetOffset,offset);
    }
    if(points.length<5)return;
    // At an abrupt gully or a protruding boulder, finish inside the last
    // encountered triangle rather than capping the cut in air.
    const j=points.length-1,end=wall(...coords[j]);
    points[j]=add(end.point,scale(end.normal,-1.7*radii[j]-.004));
    stats.wallStations+=j;
    return {points,radii,coords};
  }
  function daughters(axis,order,side) {
    const n=axis.points.length;
    const count=order===1?2+Math.floor(rootSeeds()*2):1+Math.floor(rootSeeds()*2);
    for(let k=0;k<count;k++){
      const t=order===1?.18+.59*(k+.28+.43*rootSeeds())/count:.28+.46*(k+.1+.5*rootSeeds())/count;
      const j=clamp(Math.round(t*(n-1)),1,n-2),[s,h]=axis.coords[j];
      const available=h-terrain.groundHeight(...frame(s).at)-.17;
      if(available<.25)continue;
      const drop=Math.min(available,(order===1?.61+.78*rootSeeds():.26+.54*rootSeeds())*scaleY);
      const drift=(k%2?1:-1)*side*(order===1?.48+1.02*rootSeeds():.19+.57*rootSeeds())*scaleY;
      const radius=axis.radii[j]*(order===1?.42+.20*rootSeeds():.33+.18*rootSeeds()),phase=TAU*rootSeeds();
      const daughter=onWall(axis.points[j],s,h,drop,drift,radius,order,phase);
      if(!daughter)continue;
      draw(daughter.points,daughter.radii,phase,order);
      if(order===1)daughters(daughter,2,-side);
    }
  }
  for(const [i,ridge] of ridges.slice(0,scaleY>.55?2:1).entries()){
    const across=dot(ridge.dir,[xz.tangent[0],0,xz.tangent[1]]);
    const s=site.s+across*Math.min(1.7,.45+Math.max(0,site.d-bank.distance))+(i?-.22:.09);
    const h=y-(.24+.17*rootSeeds())*scaleY;
    const rim=wall(s,h);if(!rim)continue;
    const phase=rootSeeds()*TAU,radius=scaleY*clamp(ridge.path.points[0].width*(i?.46:.64),.045,.16);
    const top=add(rim.point,scale(rim.normal,.12*radius));
    const depth=h-terrain.groundHeight(...frame(s).at)-.20;
    const drop=Math.min(depth*(.50+.33*rootSeeds()),(1.65+1.05*rootSeeds())*scaleY);
    if(drop<.60)continue;
    const drift=(Math.abs(across)>.18?Math.sign(across):(i?-1:1))*(.44+1.22*rootSeeds())*scaleY;
    const axis=onWall(top,s,h,drop,drift,radius*.73,0,phase);
    if(!axis)continue;
    const collar=[tree.x,y+.105*scaleY,tree.z];
    const root=ridge.path.points[Math.min(3,ridge.path.points.length-1)];
    const shoulder=transformPoint(transform,[growth*root.x,growth*(root.crest-.6*root.width),growth*root.z]);
    const buriedSide=add(top,scale(rim.normal,-.14*scaleY));
    const points=[collar],radii=[radius*1.16];
    const span=Math.hypot(buriedSide[0]-tree.x,buriedSide[2]-tree.z),count=Math.max(5,Math.ceil(span/.10));
    for(let k=1;k<=count;k++){
      const t=k/count,inv=1-t;
      const x=inv*inv*tree.x+2*inv*t*shoulder[0]+t*t*buriedSide[0];
      const z=inv*inv*tree.z+2*inv*t*shoulder[2]+t*t*buriedSide[2];
      const ground=terrain.groundHeight(x,z);
      const rootY=Math.max(h,ground-radius*(.46+.47*Math.sin(phase+3*t)))+.10*scaleY*inv**4;
      points.push([x,mix(rootY,buriedSide[1],smooth(.72,1,t)),z]);radii.push(radius*(1.16-.41*t));
    }
    draw([...points,...axis.points],[...radii,...axis.radii],phase,0);
    daughters(axis,1,Math.sign(drift));
  }
  stats.triangles=(mesh.i.length-firstIndices)/3;
  return stats.structural?stats:null;
}

export function buildRavineTreeRoots(reaches,trees,terrain,seed,{inspect=false}={}) {
  if(!reaches?.length)return null;
  const groups=[],owners=[],occupied=new Set();
  for(const reach of reaches){
    if(!(reach.event.ledger.cut>0))continue;
    const length=reach.end-reach.start,count=Math.ceil(length/.45);
    const frames=Array.from({length:count+1},(_,i)=>{const s=length*i/count;return {...reach.frame(s),s};});
    for(const [i,tree] of trees.entries()){
      if(i===0 || occupied.has(i) || (tree.scale<.4 && !tree.bankRoots))continue;
      const near=nearest(frames,tree);
      if(near.d>reach.halfWidth+2.5)continue;
      const mesh=new PropMesh(),coarse=new PropMesh();
      const stats=treeRoots(mesh,coarse,tree,i,reach,near,terrain,seed,inspect);
      if(!stats) {
        if(!tree.bankRoots)continue;
        // A steep occupied planting site needs a seated collar even when
        // no living lateral reaches a suitable exposed face.
        owners.push({tree:tree.id??i,treeIndex:i,reach:reach.id,s:near.s,bank:near.sign,
          treeBase:[tree.x,terrain.siteHeights[i],tree.z],rim:null,
          structural:0,laterals:0,feeders:0,triangles:0,farTriangles:0,axes:inspect?[]:undefined});
        groups.push({});
        occupied.add(i);
        continue;
      }
      const drawn=mesh.finish('Exposed live spruce roots'),far=coarse.finish('Exposed roots LOD');
      const {center:c,extent:e}=drawn.bounds;
      const bounds={minX:c[0]-e[0]-.01,maxX:c[0]+e[0]+.01,minZ:c[2]-e[2]-.01,maxZ:c[2]+e[2]+.01};
      const index=createTerrainTriangleIndex(drawn.vertices,drawn.indices,[bounds]);
      groups.push({drawn,far,index,bounds});
      occupied.add(i);
      owners.push({...stats,farTriangles:far.indices.length/3});
    }
  }
  if(!owners.length)return null;
  return {groups,owners};
}

// The physical visitor is shared by the player and the CPU contact check.
export function createRavineRootContact(built,terrain) {
  for(const g of built.groups) {
    const {center:c,extent:e}=g.collar.bounds;
    const b={minX:c[0]-e[0]-.01,maxX:c[0]+e[0]+.01,minZ:c[2]-e[2]-.01,maxZ:c[2]+e[2]+.01};
    g.collarIndex=createTerrainTriangleIndex(g.collar.vertices,g.collar.indices,[b]);
    if(!g.bounds)g.bounds=b;
    else {
      for(const k of ['minX','minZ'])g.bounds[k]=Math.min(g.bounds[k],b[k]);
      for(const k of ['maxX','maxZ'])g.bounds[k]=Math.max(g.bounds[k],b[k]);
    }
  }
  const visit=(p,d,r,fn)=>{
    terrain.visitGround(p,d,r,fn);
    for(const g of built.groups) {
      const b=g.bounds;
      if(p[0]+Math.max(0,d[0])+r<b.minX || p[0]+Math.min(0,d[0])-r>b.maxX ||
         p[2]+Math.max(0,d[2])+r<b.minZ || p[2]+Math.min(0,d[2])-r>b.maxZ)continue;
      g.index?.visit(p,d,r,fn);g.collarIndex.visit(p,d,r,fn);
    }
  };
  const collision=createTerrainCollision(visit,terrain.groundHeight,{
    bounds:[...terrain.collision.foldBounds,...built.groups.map(g=>g.bounds)],
    contains:()=>true,surfacesAt:terrain.collision.surfacesAt
  });
  return {visit,collision};
}

// All tiers keep every fork station. The distant ring has fewer sides.
export function createRavineRootLayer(device,built,terrain) {
  if(!built)return null;
  const {visit,collision}=createRavineRootContact(built,terrain);
  let bytes=0;
  const nodes=built.groups.map(({drawn,far,collar})=>{
    const neck=new GPUMesh(device,collar.label,collar);bytes+=neck.bytes;
    if(!drawn)return {neck};
    const near=new GPUMesh(device,drawn.label,drawn),coarse=new GPUMesh(device,far.label,far);
    bytes+=near.bytes+coarse.bytes;
    return {near,coarse,neck,...drawn.bounds};
  });
  const matrix=identity();
  function collect(list,planes,eye,screenScale,shadow,ids) {
    for(const [i,n] of nodes.entries()) {
      if(intersectsBox(planes,...n.neck.bounds.center,...n.neck.bounds.extent)) {
        list.add(n.neck,ids?'debris':'solid',matrix,undefined,-1);
      }
      if(!n.near || !intersectsBox(planes,...n.center,...n.extent))continue;
      const distance=Math.hypot(...n.center.map((v,k)=>Math.max(0,Math.abs(v-eye[k])-n.extent[k])))/screenScale;
      const near=shadow?0:1-smooth(15,23,distance),kind=ids?'debris':'solid';
      if(near>0)list.add(n.near,kind,matrix,undefined,-1,near,near===1?0:1,i+4231);
      if(near<1)list.add(n.coarse,kind,matrix,undefined,-1,near,near===0?0:-1,i+4231);
    }
  }
  return {owners:built.owners,bytes,collision,visit,collect};
}
