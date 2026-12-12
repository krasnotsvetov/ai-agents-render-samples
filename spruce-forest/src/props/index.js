import {GPUMesh} from '../engine/gpu.js';
import {clusterMesh} from '../engine/clusters.js';
import {refineBarkInWorker} from '../engine/barkReliefWorker.js';
import {intersectsBox,transformPoint,identity} from '../engine/math.js';
import {dressProps} from './dressing.js';
import {rng} from '../treeMath.js';
import {PropFootprints,projectLog} from './footprints.js';
import {readStoneMeshes,chooseStone} from './rocks.js';
import {FOREST_LOGS,planProps,takeLogGeometry,seatLog,seatRock,matrix,apply} from './layout.js';
import {LITTORAL_FLAG,PROP_FLAG,propCode} from './propsMaterial.js';
import {buildBankDressing} from '../shore/bank.js';


// Positive metres inside the nominal running surface, sampled on the actual
// posed triangles. Subdivide only faces that could contain a deeper point
// than the best witness. The finite road field is a signed distance to its
// centerline capsules; the default curved profile uses a local tangent.
function meshOverlap(mesh,m,road) {
  const edge=(x,z)=>road.edgeDistanceAt ? road.edgeDistanceAt(x,z) : road.sample(x,z).edgeDistance;
  const {vertices:v,indices}=mesh;
  let best=0;
  function point(x,z) {
    const d=edge(x,z);
    best=Math.min(best,d);
    return {x,z,d};
  }
  const points=[];
  for(let i=0;i<v.length;i+=12) {
    points.push(point(m[0]*v[i]+m[4]*v[i+1]+m[8]*v[i+2]+m[12],
      m[2]*v[i]+m[6]*v[i+1]+m[10]*v[i+2]+m[14]));
  }
  const span=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.z-b.z);
  function face(a,b,c) {
    const ab=span(a,b),bc=span(b,c),ca=span(c,a);
    const diameter=Math.max(ab,bc,ca);
    if(Math.max(a.d,b.d,c.d)-1.05*diameter>=best-.001) return;
    if(bc>ab && bc>=ca) [a,b,c]=[b,c,a];
    else if(ca>ab && ca>bc) [a,b,c]=[c,a,b];
    const mid=point(.5*(a.x+b.x),.5*(a.z+b.z));
    face(a,mid,c);face(mid,b,c);
  }
  for(let i=0;i<indices.length;i+=3) face(points[indices[i]],points[indices[i+1]],points[indices[i+2]]);
  return -best;
}

// Waterline range and actual triangle crossings in a drawn LOD. Values are
// relative to the owning body's horizontal plane and the final terrain.
function shoreContact(mesh,M,level,groundHeight) {
  const {vertices:v,indices}=mesh, wet=new Uint8Array(v.length/12);
  let min=Infinity,max=-Infinity,bedMin=Infinity,bedMax=-Infinity,waterlineFaces=0,exposedSubmergedVertices=0;
  for(let i=0;i<v.length;i+=12) {
    const x=M[0]*v[i]+M[4]*v[i+1]+M[8]*v[i+2]+M[12];
    const y=M[1]*v[i]+M[5]*v[i+1]+M[9]*v[i+2]+M[13];
    const z=M[2]*v[i]+M[6]*v[i+1]+M[10]*v[i+2]+M[14];
    const dy=y-level,bed=y-groundHeight(x,z);
    min=Math.min(min,dy);max=Math.max(max,dy);bedMin=Math.min(bedMin,bed);bedMax=Math.max(bedMax,bed);
    wet[i/12]=Number(dy<0);
    if(dy<0 && bed>.001)exposedSubmergedVertices++;
  }
  for(let i=0;i<indices.length;i+=3) {
    const n=wet[indices[i]]+wet[indices[i+1]]+wet[indices[i+2]];
    if(n===1 || n===2)waterlineFaces++;
  }
  return {level,aboveWater:[min,max],aboveBed:[bedMin,bedMax],waterlineFaces,exposedSubmergedVertices};
}

function logPose(proto,spec,groundHeight) {
  const s=spec.scale??1;
  const scaled={...proto,profile:proto.profile.map(p=>{
    const q=[p[0]*s,p[1]*s,p[2]*s];q.plate=p.plate*s;q.stub=p.stub;
    return q;
  }),length:proto.length*s,radius:proto.radius*s};
  const seat=seatLog(scaled,spec,groundHeight),M=matrix(seat.F,seat.t,s);
  const shore=spec.level===undefined?null:shoreContact(proto.woodMid,M,spec.level,groundHeight);
  return {seat,M,shore,s};
}

// Shore variants share the ordinary draw/LOD/occlusion path. The grade
// intercept, slope in the local stem direction and water level occupy the
// three instance tint slots of a littoral stone/stem.
function shoreInstance(spec,M,seat,code) {
  if(spec.level===undefined)return {code,plane:seat.plane};
  const len=Math.hypot(M[0],M[2]);
  const slope=(seat.plane[1]*M[0]+seat.plane[2]*M[2])/len;
  return {code:code+LITTORAL_FLAG-PROP_FLAG,plane:[seat.plane[0],slope,spec.level]};
}

export async function createProps(device,{seed,forest,trees,extent,groundHeight,heightField,road,document,shore,plan=planProps({seed,forest,trees,extent,road,document})}) {
  const solidFootprints=new PropFootprints();
  const shores=shore?.banks??[], shoreLogs=shore?.logs??[], shoreStones=shore?.stones??[];
  if(!plan.logs.length&&!plan.stones.length&&!shores.length&&!shoreLogs.length&&!shoreStones.length)
    return {solidFootprints,collect(){},bytes:0,inspect:{logs:[],stones:[],conflicts:[]},instances:[]};
  let bytes=0;
  const conflictSources=new Map(),conflicts=[...(plan.heroConflicts??[]),...(plan.pitRoadConflicts??[])];
  const upload=(label,mesh,inspect=false,peel=null)=>{
    const g=new GPUMesh(device,label,mesh,null,false,peel);
    if(inspect && road) conflictSources.set(g,mesh);
    bytes+=g.bytes;return g;
  };
  function inspectConflict(spec,kind,m,meshes) {
    if(!road || spec.docId===undefined) return;
    let overlap=0;
    for(const g of meshes) if(g) overlap=Math.max(overlap,meshOverlap(conflictSources.get(g),m,road));
    if(overlap>0) conflicts.push({id:spec.docId,kind,overlap});
  }
  // Log prototypes.
  // Shared forest prototypes, plus one of its own for every placed stem.
  const own=plan.logs.filter(l=>l.own);
  const stock=forest && plan.logs.some(l=>!l.own) ? FOREST_LOGS : [];
  const littoralSpecs=new Map();
  for(const log of shoreLogs) {
    if(littoralSpecs.has(log.decay))continue;
    const source=FOREST_LOGS.find(p=>p.decay===log.decay && p.butt==='snapped');
    littoralSpecs.set(log.decay,{...source,waterlogged:true});
  }
  const logSpecs=[...new Set([...stock,...own,...littoralSpecs.values()])];
  const logs=[...plan.logs,...shoreLogs.map(log=>{
    const ref=littoralSpecs.get(log.decay);
    const scale=Math.hypot(log.b[0]-log.a[0],log.b[1]-log.a[1])/ref.length;
    return {...log,key:log.seed,proto:logSpecs.indexOf(ref),scale};
  })];
  const stones=[...plan.stones,...shoreStones.map(stone=>({...stone,d:stone.diameter,r:stone.diameter*.5,
    kind:stone.diameter>=.45?'boulder':'cobble',key:stone.seed,moss:Math.abs(stone.seed)%5}))];
  const ownIndex=new Map(own.map((spec,k)=>[spec,k+stock.length]));
  const logProtos=await Promise.all(logSpecs.map(async(spec,i)=>{
    const {log,boxes}=takeLogGeometry(plan,spec);
    const near=await refineBarkInWorker({vertices:log.wood.vertices,indices:log.wood.indices},heightField,{samplesPerMeter:78});
    const authored=spec.docId!==undefined;
    // Bound the complete bent stem, root ball and branch tips for culling.
    const halfLength=log.length*.5;
    let boundRadius=0;
    for(const [x0,y0,z0,x1,y1,z1] of boxes) {
      boundRadius=Math.max(boundRadius,Math.hypot(Math.max(halfLength-x0,x1-halfLength),
        Math.max(-y0,y1),Math.max(-z0,z1)));
    }
    const chart=mesh=>log.peel && ((x,y,z,mat,index)=>log.peel(x,mat,mesh.vertices[index*12+6],mesh.vertices[index*12+7]));
    return {...log,spec,boxes,boundRadius:boundRadius+.009,
      near:upload('Downed stem bark '+i,clusterMesh(near,1.6,2.4),authored,chart(near)),
      mid:upload('Downed stem '+i,log.woodMid,false,chart(log.woodMid)),
      plateMesh:log.plate?upload('Root plate '+i,log.plate,authored):null,
      plateFar:log.plateMid?upload('Root plate distant '+i,log.plateMid):null};
  }));
  const inspectRocks=plan.stones.some(s=>s.docId!==undefined);
  const rockProtos=stones.length ? (await readStoneMeshes()).map(({name,diameterMeters,radius,levels})=>({
    name,diameterMeters,radius,unit:levels.at(-1),
    meshes:levels.map((mesh,k)=>upload(name+' LOD'+k,mesh,inspectRocks && k===0))
  })) : [];
  // Instances.
  const instances=[],logsOut=[],stonesOut=[],seatedShoreLogs=shoreLogs.slice();
  // Natural stones draw their shapes in slot order from one seeded stream;
  // explicit ones from their own key. Neither depends on the other set.
  const R=rng((seed^0x3c6ef372)>>>0);
  const draws=[];
  const shapeOf=spec=>{
    if(spec.key!==undefined)
      return chooseStone(rockProtos,spec.d,rng((spec.key^0x5bd1e995)>>>0)());
    while(draws.length<=spec.slot) draws.push(R());
    return chooseStone(rockProtos,spec.d,draws[spec.slot]);
  };
  const variant=(spec,i)=>spec.key!==undefined?spec.key&0xffff:spec.slot??i;
  logs.forEach((spec,i)=>{
    const proto=logProtos[spec.own?ownIndex.get(spec):spec.proto];
    let pose=logPose(proto,spec,groundHeight);
    // A convex crest can support the entire stem above its intended
    // waterline. Keep the wet end and try a shorter stem in the same
    // reserved corridor, solving its natural resting pose at each length.
    if(pose.shore && pose.shore.exposedSubmergedVertices===0) {
      for(const inset of [.04,.08,.16,.28,.4]) {
        const a=spec.a.map((v,k)=>v+inset*(spec.b[k]-v));
        if(groundHeight(...a)<=spec.level)break;
        const shorter={...spec,a,scale:spec.scale*(1-inset)};
        const next=logPose(proto,shorter,groundHeight);
        if(next.shore.waterlineFaces && next.shore.exposedSubmergedVertices) {
          spec=shorter;pose=next;
          const index=i-plan.logs.length;
          seatedShoreLogs[index]={...shoreLogs[index],a};
          break;
        }
      }
    }
    const {seat,M,s}=pose;
    for(const shape of projectLog(proto.boxes,spec,seat.pitch))solidFootprints.add(shape);
    const ends=[apply(seat.F,[0,0,0],seat.t,s),apply(seat.F,[proto.length,0,0],seat.t,s)];
    const c=ends[0].map((v,k)=>(v+ends[1][k])*.5);
    instances.push({kind:'log',proto,M,...shoreInstance(spec,M,seat,propCode(proto.decay,variant(spec,i)*13+7)),
      center:c,radius:proto.boundRadius*s,scale:s});
    inspectConflict(spec,'log',M,[proto.near,proto.plateMesh]);
    const fork=proto.survivingFork?.map(p=>apply(seat.F,p,seat.t,s));
    logsOut.push({id:spec.id,decay:proto.decay,butt:proto.butt,length:+(proto.length*s).toFixed(3),
      radius:+(proto.radius*s).toFixed(3),topRadius:+(proto.topRadius*s).toFixed(3),
      start:ends[0].map(v=>+v.toFixed(3)),end:ends[1].map(v=>+v.toFixed(3)),
      centerline:proto.centerline.map(q=>({pos:apply(seat.F,q.pos,seat.t,s).map(v=>+v.toFixed(3)),radius:+(q.radius*s).toFixed(3)})),
      rootPlate:proto.plate?{center:apply(seat.F,[-.15,(proto.spec.plate||1.15)*.21,0],seat.t,s).map(v=>+v.toFixed(3)),radius:+((proto.spec.plate||1.15)*.9*s).toFixed(2)}:null,
      ...(spec.level!==undefined?{shore:{...pose.shore,
        ...(fork?{fork}:{})}}:{}),
      stubs:proto.stubs});
  });
  const collars=[];
  stones.forEach((spec,i)=>{
    const proto=shapeOf(spec);
    const s=spec.d*.5;
    const seat=seatRock(proto.unit,{...spec,scale:[s,s,s]},groundHeight,rng(spec.seed>>>0));
    const M=matrix(seat.F,seat.t,s);
    solidFootprints.add({kind:'stone',id:spec.id,x:spec.x,z:spec.z,r:s*proto.radius});
    collars.push(seat.ring);
    instances.push({kind:'rock',proto,M,...shoreInstance(spec,M,seat,propCode(spec.moss,variant(spec,i))),center:[M[12],M[13],M[14]],radius:s*proto.radius+1e-6,scale:s,size:spec.d,stoneKind:spec.kind});
    inspectConflict(spec,'stone',M,[proto.meshes[0]]);
    stonesOut.push({id:spec.id,kind:spec.kind,pos:[spec.x,+seat.level.toFixed(3),spec.z].map(v=>+(+v).toFixed(3)),
      ...(spec.level!==undefined?{shore:shoreContact(proto.unit,M,spec.level,groundHeight)}:{}),
      radius:+s.toFixed(3),contactRadius:+seat.outline.toFixed(3),top:+seat.top.toFixed(3),visibleHeight:+(seat.top-seat.level).toFixed(3),buried:+(seat.level-seat.bottom).toFixed(3)});
  });
  conflictSources.clear();
  const dressing=upload('Prop contact dressing',clusterMesh(dressProps({logs:logsOut.slice(0,plan.logs.length),stones:stonesOut.slice(0,plan.stones.length).map((s,i)=>({...s,outline:s.contactRadius,ring:collars[i]})),groundHeight,seed,forest}),Infinity,forest?10:4));
  const banks=shores.length||shore?.relief?.charts.length?buildBankDressing(shores,groundHeight,shore?.relief):null;
  const roots=banks?.roots.indices.length?upload('Exposed shore roots',clusterMesh(banks.roots,Infinity,8)):null;
  const strandMesh=banks?.dressing.indices.length?upload('Shore gravel, moss and wrack',clusterMesh(banks.dressing,Infinity,5)):null;
  const flat=identity();
  const transformParts=(list,planes,mesh,inst)=>{
    const m=inst.M;
    for(const part of mesh.parts) {
      const p=transformPoint(m,part.center),e=part.extent;
      const ex=k=>Math.abs(m[k])*e[0]+Math.abs(m[4+k])*e[1]+Math.abs(m[8+k])*e[2];
      if(intersectsBox(planes,p[0],p[1],p[2],ex(0),ex(1),ex(2))) list.add(part,'solid',m,inst.plane,-1,1,0,inst.code);
    }
  };
  function collect(list,planes,eye,{shadow=false,screenScale=1,ids=false}={}) {
    for(const part of roots?.parts??[]) {
      if(intersectsBox(planes,...part.center,...part.extent))list.add(part,'solid',flat,undefined,-1);
    }
    if(!shadow) for(const part of strandMesh?.parts??[]) {
      const c=part.center,e=part.extent;
      if(intersectsBox(planes,...c,...e) && Math.hypot(c[0]-eye[0],c[2]-eye[2])<45*screenScale+Math.hypot(e[0],e[2]))
        list.add(part,ids?'debris':'solid',flat,undefined,-1);
    }
    if(!shadow) for(const part of dressing.parts??[]) {
      const c=part.center,e=part.extent;
      if(!intersectsBox(planes,c[0],c[1],c[2],e[0],e[1],e[2])) continue;
      const dx=Math.max(0,Math.abs(eye[0]-c[0])-e[0]),dz=Math.max(0,Math.abs(eye[2]-c[2])-e[2]);
      if(Math.hypot(dx,dz)>40*screenScale) continue;
      list.add(part,ids?'debris':'solid',flat,undefined,-1);
    }
    for(const inst of instances) {
      const c=inst.center,r=inst.radius;
      if(!intersectsBox(planes,c[0],c[1],c[2],r,r,r)) continue;
      const d=Math.max(0,Math.hypot(eye[0]-c[0],eye[1]-c[1],eye[2]-c[2])-r);
      if(inst.kind==='log') {
        if(d>140*screenScale) continue;
        if(!shadow && d<6*screenScale) transformParts(list,planes,inst.proto.near,inst);
        else list.add(inst.proto.mid,'solid',inst.M,inst.plane,-1,1,0,inst.code);
        if(inst.proto.plateMesh) {
          const plate=shadow || d>18*screenScale ? inst.proto.plateFar : inst.proto.plateMesh;
          list.add(plate,'solid',inst.M,inst.plane,-1,1,0,inst.code);
        }
      } else {
        const size=inst.size*screenScale;
        if(d>(inst.stoneKind==='boulder'?120:30)*size+8) continue;
        const level=shadow?(d<10*size?1:2):d<7*size?0:d<28*size?1:2;
        list.add(inst.proto.meshes[level],'solid',inst.M,inst.plane,-1,1,0,inst.code);
      }
    }
  }
  return {solidFootprints,collect,bytes,seatedShoreLogs,inspect:{logs:logsOut,stones:stonesOut,conflicts,...(banks?{shoreBanks:banks.rows}:{})},instances};
}
