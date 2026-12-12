import {makeLog} from './logs.js';
import {PropFootprints,projectLog,logClusters,MAX_LOG_PITCH} from './footprints.js';
import {standFootprint} from '../stand.js';
import {rng} from '../treeMath.js';
import {allocatePropId,plateRadius,readPropsDocument} from './document.js';

// Deterministic placement and seating of downed stems and stones. Everything
// is a function of the scene seed, the planted stand, the terrain height and
// (when present) the road; increasing the stand size keeps the inner props.

// Forest windfall prototypes: each instance scales one of these uniformly.
export const FOREST_LOGS=[
  {decay:1,butt:'uprooted',length:12,radius:.23,seed:101},
  {decay:1,butt:'snapped',length:10,radius:.21,seed:202},
  {decay:2,butt:'uprooted',length:11,radius:.22,seed:303},
  {decay:2,butt:'snapped',length:10,radius:.20,seed:404},
  {decay:3,butt:'snapped',length:10,radius:.21,seed:505},
  {decay:3,butt:'uprooted',length:11,radius:.22,seed:606},
  {decay:4,butt:'snapped',length:9,radius:.22,seed:707},
  {decay:5,butt:'snapped',length:7,radius:.24,seed:808},
];
const TAU=Math.PI*2;
const lerp=(a,b,t)=>a+(b-a)*t;

// Rigid frame: yaw about +Y, then pitch about the frame's local Z, then roll
// about local X. Columns are the world images of local X, Y, Z.
export function frame(yaw,pitch=0,roll=0) {
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
  // local X after pitch: (cp, sp, 0); local Y: (-sp, cp, 0); then roll about X.
  const X=[cp,sp,0], Y0=[-sp,cp,0], Z0=[0,0,1];
  const Y=[Y0[0]*cr+Z0[0]*sr,Y0[1]*cr+Z0[1]*sr,Y0[2]*cr+Z0[2]*sr];
  const Z=[Z0[0]*cr-Y0[0]*sr,Z0[1]*cr-Y0[1]*sr,Z0[2]*cr-Y0[2]*sr];
  const yawed=v=>[v[0]*cy-v[2]*sy,v[1],v[0]*sy+v[2]*cy];
  return [yawed(X),yawed(Y),yawed(Z)];
}
export const apply=(F,p,t=[0,0,0],s=1)=>[
  t[0]+s*(F[0][0]*p[0]+F[1][0]*p[1]+F[2][0]*p[2]),
  t[1]+s*(F[0][1]*p[0]+F[1][1]*p[1]+F[2][1]*p[2]),
  t[2]+s*(F[0][2]*p[0]+F[1][2]*p[1]+F[2][2]*p[2])];
export function matrix(F,t,s=1) {
  return new Float32Array([F[0][0]*s,F[0][1]*s,F[0][2]*s,0,F[1][0]*s,F[1][1]*s,F[1][2]*s,0,F[2][0]*s,F[2][1]*s,F[2][2]*s,0,t[0],t[1],t[2],1]);
}
// Least-squares plane y = a + b (x-cx) + c (z-cz) through ground samples.
export function fitPlane(points,cx,cz) {
  let sxx=0,sxz=0,szz=0,sx=0,sz=0,sy=0,sxy=0,szy=0,n=points.length;
  for(const [x0,y,z0] of points){const x=x0-cx,z=z0-cz;sxx+=x*x;sxz+=x*z;szz+=z*z;sx+=x;sz+=z;sy+=y;sxy+=x*y;szy+=z*y;}
  // Solve the 3x3 normal equations.
  const A=[[n,sx,sz],[sx,sxx,sxz],[sz,sxz,szz]],B=[sy,sxy,szy];
  const det=m=>m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  const D=det(A);
  if(Math.abs(D)<1e-9) return [sy/n,0,0];
  return [0,1,2].map(k=>det(A.map((row,i)=>row.map((v,j)=>j===k?B[i]:v)))/D);
}

// The benchmark's fixed views of the hero use azimuth 35 degrees as their
// reference. Large props stay out of their sightlines so nothing is hidden.
function heroCorridors() {
  const az=d=>[Math.cos(d*Math.PI/180),Math.sin(d*Math.PI/180)];
  const ray=(deg,from,to,width)=>({a:az(deg).map(v=>v*from),b:az(deg).map(v=>v*to),width});
  return [ray(95,0,26,2.6),ray(265,0,14,2.4),ray(35,0,13,2.2),ray(185,0,7,2.0),ray(155,0,3,1.5),
    ray(165,0,3,1.5),ray(285,0,5,1.6),ray(335,0,2.5,1.5),ray(155,0,31,1.6)];
}
function segmentDistance(p,a,b) {
  const dx=b[0]-a[0],dz=b[1]-a[1],l=dx*dx+dz*dz;
  const t=l?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/l)):0;
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dz);
}
function segmentSegment(a,b,c,d) {
  let best=Infinity;
  for(let i=0;i<=8;i++){const t=i/8;best=Math.min(best,segmentDistance([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],c,d));}
  for(let i=0;i<=8;i++){const t=i/8;best=Math.min(best,segmentDistance([c[0]+(d[0]-c[0])*t,c[1]+(d[1]-c[1])*t],a,b));}
  return best;
}

class Grid {
  constructor(cell=6){this.cell=cell;this.map=new Map();}
  range(x0,z0,x1,z1,visit){
    const c=this.cell;
    for(let i=Math.floor(x0/c);i<=Math.floor(x1/c);i++)for(let j=Math.floor(z0/c);j<=Math.floor(z1/c);j++)visit(i+','+j);
  }
  insert(item,x0,z0,x1,z1){this.range(x0,z0,x1,z1,k=>{if(!this.map.has(k))this.map.set(k,[]);this.map.get(k).push(item);});}
  query(x0,z0,x1,z1){const out=new Set();this.range(x0,z0,x1,z1,k=>{for(const it of this.map.get(k)??[])out.add(it);});return out;}
}

const planGeometry=new WeakMap();

function buildLogGeometry(spec) {
  const size=spec.plate||1.15;
  const plate=spec.butt==='uprooted'?{radiusY:size*.84,radiusDown:size*.42,radiusZ:size*.95,thickness:.42,drop:0}:null;
  const log=makeLog(spec.seed*977+13,{...spec,plate});
  return {log,boxes:logClusters(log)};
}

export function takeLogGeometry(plan,spec) {
  const cache=planGeometry.get(plan),entry=cache?.get(spec);
  if(cache)cache.delete(spec);
  // A second consumer of a plan may follow a worker transfer.
  return entry?.log.wood.vertices.byteLength ? entry : buildLogGeometry(spec);
}

export function prepareAuthoredProps(seed,document,{logs:logsEnabled=true,stones:stonesEnabled=true}={}) {
  const doc=readPropsDocument(document),footprints=new PropFootprints(),cache=new Map();
  const logs=(logsEnabled ? doc.logs : []).map(l=>authoredLogSpec(seed,l));
  const stones=(stonesEnabled ? doc.stones : []).map(st=>{
    const key=propKey(st.id);
    return {kind:st.diameter>=.45?'boulder':'cobble',x:st.x,z:st.z,r:st.diameter*.5,d:st.diameter,
      seed:(Math.imul(seed,31)+key)>>>0,moss:Math.round(st.moss*7),id:st.id,docId:st.id,key};
  });
  for(const log of logs) {
    const geometry=buildLogGeometry(log);
    cache.set(log,geometry);
    for(const shape of projectLog(geometry.boxes,log))footprints.add(shape);
  }
  for(const s of stones)footprints.add({id:s.id,kind:'stone',x:s.x,z:s.z,r:.56*s.d});
  const conflicts=new Map();
  if(footprints.size)standFootprint(seed).visit({x:0,z:0},(x,z,r)=>{
    for(const c of footprints.contacts(x,z,r)) if(c.overlap>(conflicts.get(c.id)?.overlap??0)) conflicts.set(c.id,c);
  });
  const result={doc,logs,stones,logsEnabled,stonesEnabled,footprints,heroConflicts:[...conflicts.values()]};
  planGeometry.set(result,cache);
  return result;
}

export function planProps({seed,forest,trees,extent,road,prototypes=FOREST_LOGS,document,authored=prepareAuthoredProps(seed,document),naturalLogAllowed,lake=null,water=null,onNaturalFootprints}) {
  const {doc,logs:placedLogs,stones:placedStones,footprints,heroConflicts}=authored;
  if(!authored.logsEnabled && !authored.stonesEnabled) return {logs:[],stones:[],heroConflicts};
  const geometry=new Map(planGeometry.get(authored));
  const getGeometry=spec=>{
    if(!geometry.has(spec))geometry.set(spec,buildLogGeometry(spec));
    return geometry.get(spec);
  };
  const R=rng((seed^0x7f4a7c15)>>>0);
  const half=extent/2-1.5;
  const corridors=forest?[]:heroCorridors();
  const logs=[],stones=[];
  const stems=new Grid(6),logGrid=new Grid(6),stoneGrid=new Grid(4);
  for(const t of trees){const r=.55*(t.scale??1)+.45;stems.insert({x:t.x,z:t.z,r},t.x-r,t.z-r,t.x+r,t.z+r);}
  const roadClear=(x,z,r)=>{
    if(!road)return true;
    try {const s=road.sample(x,z);return !s||s.edgeDistance>=r+.4;} catch {return true;}
  };
  const clearOfCorridors=(x,z,r)=>corridors.every(c=>segmentDistance([x,z],c.a,c.b)>c.width+r);
  const clearOfStems=(x,z,r)=>{for(const s of stems.query(x-r-2,z-r-2,x+r+2,z+r+2))if(Math.hypot(s.x-x,s.z-z)<=s.r+r)return false;return true;};
  const inside=(x,z,m=0)=>Math.abs(x)<half-m&&Math.abs(z)<half-m;
  const standSolids=new PropFootprints(),timberSolids=new PropFootprints();
  if(Object.values(doc.scatter).some(n=>n>0)) {
    const roots=standFootprint(seed);
    for(const tree of trees)roots.visit(tree,(x,z,r)=>{standSolids.add({x,z,r});});
  }
  const edge=(x,z)=>road?.edgeDistanceAt?.(x,z)??road?.sample(x,z)?.edgeDistance??Infinity;
  function logFits(a,b,r,plate) {
    if(!inside(a[0],a[1],plate)||!inside(b[0],b[1],.5))return false;
    const n=Math.max(12,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.5));
    for(let i=0;i<=n;i++) {
      const t=i/n,x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t, rr=r+(i===0?plate:0);
      if(!clearOfCorridors(x,z,rr)||!clearOfStems(x,z,rr)||!roadClear(x,z,rr+.6))return false;
    }
    const m=r+.8+plate;
    for(const l of logGrid.query(Math.min(a[0],b[0])-m,Math.min(a[1],b[1])-m,Math.max(a[0],b[0])+m,Math.max(a[1],b[1])+m))
      if(segmentSegment(a,b,l.a,l.b)<r+l.radius+.35+(plate?plate*.6:0)+(l.plate?l.plate*.6:0))return false;
    return true;
  }
  function addLog(spec) {
    const l={...spec,id:'log'+logs.length};logs.push(l);
    const m=l.radius+l.plate+.5;
    logGrid.insert(l,Math.min(l.a[0],l.b[0])-m,Math.min(l.a[1],l.b[1])-m,Math.max(l.a[0],l.b[0])+m,Math.max(l.a[1],l.b[1])+m);
  }
  if(!forest&&doc.scatter.logs>0) {
    // The playground's windfall: an uprooted spruce, root plate up, pointing
    // away from the hero; and an older, half-buried snapped stem.
    const hero=[{a:[-6.3,5.2],b:[-12.1,-7.5],length:14,radius:.235,decay:2,butt:'uprooted',plate:1.25,seed:seed*7+11,own:true},
      {a:[-12.6,8.6],b:[-5.0,13.2],length:8.6,radius:.19,decay:3,butt:'snapped',plate:0,seed:seed*7+29,own:true}];
    // Un-authored stems must clear the road, the stems and the sightlines
    // along their whole length: the canned pose if it fits, else the nearest
    // fitting pose. Explicit document stems are kept as given.
    for(const l of hero) {
      const dx=l.b[0]-l.a[0],dz=l.b[1]-l.a[1],yaw0=Math.atan2(dz,dx);
      let placed=false;
      // Candidates on a 0.75 m grid of butt positions and 24 headings,
      // nearest to the canned pose first.
      const cands=[];
      for(let x=-half+1;x<=half-1;x+=.75) for(let z=-half+1;z<=half-1;z+=.75) for(let j=0;j<24;j++) {
        const yaw=yaw0+j*TAU/24,turn=Math.min(j,24-j)*TAU/24;
        cands.push({x,z,yaw,cost:Math.hypot(x-l.a[0],z-l.a[1])+2.5*turn});
      }
      cands.unshift({x:l.a[0],z:l.a[1],yaw:yaw0,cost:-1});
      cands.sort((p,q)=>p.cost-q.cost);
      for(const c of cands) {
        const a=[c.x,c.z],b=[a[0]+Math.cos(c.yaw)*l.length,a[1]+Math.sin(c.yaw)*l.length];
        if(logFits(a,b,l.radius,l.plate)){addLog({...l,a,b});placed=true;break;}
      }
      void placed;
    }
  }
  const area=(2*half)*(2*half);
  const logCount=forest?Math.round(area/260*doc.scatter.logs):0;
  for(let attempt=0;logs.length<logCount&&attempt<logCount*30;attempt++) {
    const x=lerp(-half,half,R()),z=lerp(-half,half,R()),yaw=R()*TAU;
    const proto=Math.floor(R()*prototypes.length),type=prototypes[proto],scale=lerp(.8,1.25,R());
    const length=type.length*scale,radius=type.radius*scale,decay=type.decay,butt=type.butt;
    const plate=butt==='uprooted'?1.25*scale:0;
    const b=[x+Math.cos(yaw)*length,z+Math.sin(yaw)*length];
    if(Math.hypot(x,z)<4.5&&forest)continue;
    if(!logFits([x,z],b,radius,plate))continue;
    addLog({a:[x,z],b,length,radius,decay,butt,plate,proto,scale,seed:Math.floor(R()*1e9)});
  }
  // Boulders: glacial erratics, mostly isolated, partly buried; small stones
  // gather around them and in a few separate groups.
  const boulderDensity=authored.stonesEnabled ? doc.scatter.boulders : 0;
  const boulderSpecs=Math.round((forest?area/230:6)*boulderDensity);
  const fixed=forest||!boulderDensity?[]:[[5.6,-4.6,1.1],[-4.3,-3.4,.72],[3.0,8.0,.58],[-9.6,-9.6,.95],[-8.4,6.4,.62],[9.5,-11.0,.8]];
  function stoneFits(x,z,r) {
    if(!inside(x,z,r))return false;
    if(!clearOfCorridors(x,z,r*.9)||!clearOfStems(x,z,r*.9)||!roadClear(x,z,r*.6))return false;
    for(const l of logGrid.query(x-r,z-r,x+r,z+r)) if(segmentDistance([x,z],l.a,l.b)<l.radius+r+.15+(l.plate&&Math.hypot(x-l.a[0],z-l.a[1])<l.plate+r+.4?1:0))return false;
    for(const s of stoneGrid.query(x-r-1,z-r-1,x+r+1,z+r+1)) if(Math.hypot(s.x-x,s.z-z)<s.r+r+.05)return false;
    return true;
  }
  const addStone=st=>{stones.push(st);stoneGrid.insert(st,st.x-st.r,st.z-st.r,st.x+st.r,st.z+st.r);};
  const boulders=[];
  const addBoulder=(x,z,d)=>{const b={kind:'boulder',x,z,r:d*.5,d,seed:Math.floor(R()*1e9),moss:Math.floor(R()*8)};boulders.push(b);addStone(b);};
  for(const [x,z,d] of fixed) if(stoneFits(x,z,d*.5+.15)) addBoulder(x,z,d);
  for(let attempt=0;boulders.length<boulderSpecs&&attempt<boulderSpecs*40;attempt++) {
    const x=lerp(-half,half,R()),z=lerp(-half,half,R()),d=lerp(.5,1.2,Math.pow(R(),1.3));
    if(forest&&Math.hypot(x,z)<3)continue;
    if(stoneFits(x,z,d*.5+.15)) addBoulder(x,z,d);
  }
  // Clusters of 5-40 cm stones: frost-heaved fragments beside boulders and
  // separate groups on the floor.
  const groups=[];
  const keep=authored.stonesEnabled ? doc.scatter.stones : 0;
  for(const b of boulders) if(R()<.75&&keep>0) groups.push({x:b.x,z:b.z,r:b.d*.5+.15,count:Math.round((3+Math.floor(R()*6))*Math.min(1,keep))});
  const free=Math.round((forest?area/500:4)*keep);
  for(let i=0;i<free*4&&groups.length<boulders.length+free;i++) {
    const x=lerp(-half,half,R()),z=lerp(-half,half,R());
    if(stoneFits(x,z,.5)) groups.push({x,z,r:.0,count:4+Math.floor(R()*8)});
  }
  if(road&&keep>0) {
    // A few stones edge the road shoulder.
    for(let z=-half+2;z<half-2;z+=lerp(4,9,R())) {
      for(let x=-half;x<half;x+=.25) {
        let s;try{s=road.sample(x,z);}catch{s=null;}
        if(s&&s.edgeDistance>.5&&s.edgeDistance<.9){groups.push({x,z,r:0,count:2+Math.floor(R()*3),shoulder:true});break;}
      }
    }
  }
  for(const g of groups) {
    for(let k=0;k<g.count;k++) {
      const d=lerp(.06,.40,Math.pow(R(),1.5));
      const a=R()*TAU,dist=g.r+lerp(.05,.9,R())*(g.shoulder?.6:1);
      const x=g.x+Math.cos(a)*dist,z=g.z+Math.sin(a)*dist;
      if(stoneFits(x,z,d*.5)) addStone({kind:'cobble',x,z,r:d*.5,d,seed:Math.floor(R()*1e9),moss:R()<.55?0:1+Math.floor(R()*3)});
    }
  }
  // The natural set is planned without the explicit items, so authoring one
  // stone never reshuffles the rest of the floor. Natural pieces that an
  // explicit item covers are left out; every survivor keeps its slot (the
  // shape and material variant it had in the unauthored scene).
  logs.forEach((l,i)=>{l.slot=i;});
  stones.forEach((s,i)=>{s.slot=i;});
  // Keep the original RNG stream, identifiers and variants of every natural
  // survivor. The nominal scatter options establish a pool, then the actual
  // wood and stone bounds decide which sites are physically possible.
  // Stone candidates share the historical scatter RNG. Their nominal slots
  // are drawn after timber even in a stones-only view. Disabled timber has
  // no physical projection, stamp, or draw.
  const naturalLogs=(authored.logsEnabled ? logs : []).filter(l=>{
    const source=l.own?l:prototypes[l.proto];
    const shapes=projectLog(getGeometry(source).boxes,l);
    for(const shape of shapes) {
      if(footprints.overlaps(shape)||standSolids.overlaps(shape)||timberSolids.overlaps(shape)||
         edge(shape.x,shape.z)<Math.hypot(shape.u,shape.v)*1.05||
         lake?.intersects(shape.x,shape.z,Math.hypot(shape.u,shape.v),.4)) return false;
      if(water && !water.propClear(shape.x,shape.z,Math.hypot(shape.u,shape.v))) return false;
    }
    if(naturalLogAllowed && !naturalLogAllowed(l,standSolids,footprints))return false;
    for(const shape of shapes)timberSolids.add(shape);
    return true;
  });
  const retainedStones=new PropFootprints();
  const naturalStones=stones.filter(s=>{
    const r=.56*s.d;
    if(footprints.intersects(s.x,s.z,r+.05)||standSolids.intersects(s.x,s.z,r)||
       timberSolids.intersects(s.x,s.z,r+.05)||retainedStones.intersects(s.x,s.z,r)||
       edge(s.x,s.z)<r||lake?.intersects(s.x,s.z,r,.2)||(water && !water.propClear(s.x,s.z,r)))return false;
    retainedStones.add({x:s.x,z:s.z,r});
    return true;
  });
  onNaturalFootprints?.(timberSolids,retainedStones);
  const ids=new Set([...doc.logs,...doc.stones].map(item=>item.id));
  for(const log of naturalLogs) log.id=allocatePropId(log.id,ids);
  for(const s of naturalStones) s.id=allocatePropId((s.kind==='boulder'?'boulder':'stone')+s.slot,ids);
  const plan={logs:[...placedLogs,...naturalLogs],stones:[...placedStones,...naturalStones],heroConflicts};
  planGeometry.set(plan,geometry);
  return plan;
}

// Editor preview: which natural pieces of a built world the document's
// explicit items displace, by the same authored footprints as planProps.
// Log boxes are expensive (60-200 ms each): `boxesFor(spec)` may return a
// cached result or null while a worker computes it (`complete` is false).
// Stones {x, z, d}; logs as sampled centrelines [{pos:[x,y,z], radius}].
export function authoredLogSpec(seed,l) {
  const key=propKey(l.id);
  return {a:[l.x,l.z],b:[l.x+Math.cos(l.yaw)*l.length,l.z+Math.sin(l.yaw)*l.length],length:l.length,radius:l.radius,
    decay:l.decay,butt:l.butt,plate:l.butt==='uprooted'?plateRadius(l.radius):0,seed:(seed*7+key)%2147483647,own:true,id:l.id,docId:l.id,key};
}
export const logShapeKey=spec=>[spec.seed,spec.decay,spec.butt,spec.length,spec.radius,spec.plate].join('|');
export const logFootprintBoxes=spec=>buildLogGeometry(spec).boxes;
export function documentCoverage(seed,props,boxesFor=logFootprintBoxes) {
  const doc=readPropsDocument(props),footprints=new PropFootprints();
  let complete=true;
  for(const l of doc.logs) {
    const spec=authoredLogSpec(seed,l),boxes=boxesFor(spec);
    if(!boxes){complete=false;continue;}
    for(const shape of projectLog(boxes,spec))footprints.add(shape);
  }
  for(const st of doc.stones)footprints.add({id:st.id,kind:'stone',x:st.x,z:st.z,r:.56*st.diameter});
  return {complete,
    stoneCovered:s=>footprints.intersects(s.x,s.z,.56*s.d+.05),
    logCovered:centerline=>centerline.some(({pos,radius})=>footprints.intersects(pos[0],pos[2],radius)),
  };
}

// A stable 31-bit key from an explicit item's ID: moving or editing an item,
// or removing another one, keeps its shape, seating noise and material.
export function propKey(id) {
  let h=0x811c9dc5;
  for(let i=0;i<id.length;i++) h=Math.imul(h^id.charCodeAt(i),0x01000193);
  return (h>>>1)||1;
}

// Choose pitch and height so the rigid stem rests on its lowest supports:
// every underside sample stays at or above the duff minus the allowed sink.
export function seatLog(proto,spec,groundHeight) {
  const yaw=Math.atan2(spec.b[1]-spec.a[1],spec.b[0]-spec.a[0]);
  const F0=frame(yaw);
  const t0=[spec.a[0],0,spec.a[1]];
  const pts=proto.profile.map(p=>{const w=apply(F0,p,t0);return {p,g:groundHeight(w[0],w[2])};});
  const sinkTable=[0,.10,.22,.30,.40,.52];
  const sink=(sinkTable[spec.decay]??.02)*proto.radius;
  const allowed=p=>p.plate || (p.stub?Math.max(.05,sink*1.2):sink);
  let best=null;
  for(let i=-40;i<=40;i++) {
    const pitch=i*(MAX_LOG_PITCH/40);
    const cp=Math.cos(pitch),sp=Math.sin(pitch);
    let h=-Infinity;
    for(const {p,g} of pts) {
      const y=p[0]*sp+p[1]*cp;
      // The plate foot stands in its own pit and root ends embed; stub tips may press into duff.
      h=Math.max(h,g-allowed(p)-y);
    }
    const mid=proto.length*.5,cy=h+mid*sp;
    if(!best||cy<best.cy-1e-6)best={pitch,h,cy};
  }
  const F=frame(yaw,best.pitch);
  // Pitch also shifts the horizontal contact coordinates, particularly near
  // a steep excavation wall. Resolve the final rest height on those points.
  let height=-Infinity;
  const samples=pts.map(({p})=>{
    const w=apply(F,p,t0),g=groundHeight(w[0],w[2]);
    height=Math.max(height,g-w[1]-allowed(p));
    return [w[0],g,w[2]];
  });
  const t=[spec.a[0],height,spec.a[1]];
  const plane=fitPlane(samples,t[0],t[2]);
  return {F,t,plane,yaw,pitch:best.pitch};
}

// Intersect each edge of the contact mesh with a signed height field. In the
// horizontal projection keep the outermost crossing on each of 32 bearings.
// This handles recesses and multiple intervals without assuming a convex hull.
const contactBearings=Array.from({length:32},(_,i)=>{
  const a=i*TAU/32;
  return [Math.cos(a),Math.sin(a)];
});
function sectionRadii(points,indices,heights) {
  const radii=new Float64Array(contactBearings.length);
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    let lone=a,next=b,last=c;
    if((heights[a]>0)===(heights[b]>0)) {lone=c; next=a; last=b;}
    else if((heights[a]>0)===(heights[c]>0)) {lone=b; next=c; last=a;}
    if((heights[lone]>0)===(heights[next]>0)) continue;
    const t=heights[lone]/(heights[lone]-heights[next]);
    const u=heights[lone]/(heights[lone]-heights[last]);
    const p=points[lone],q=points[next],r=points[last];
    const x=p[0]+t*(q[0]-p[0]),z=p[2]+t*(q[2]-p[2]);
    const dx=p[0]+u*(r[0]-p[0])-x,dz=p[2]+u*(r[2]-p[2])-z;
    for(let k=0;k<radii.length;k++) {
      const [rx,rz]=contactBearings[k],det=rx*dz-rz*dx;
      if(Math.abs(det)<1e-12) continue;
      const along=(x*rz-z*rx)/det;
      if(along>=0 && along<=1) radii[k]=Math.max(radii[k],(x*dz-z*dx)/det);
    }
  }
  return radii;
}

export function seatRock(unit,spec,groundHeight,R) {
  const F=frame(R()*TAU,(R()-.5)*.35,(R()-.5)*.35);
  const pts=[],s=spec.scale,v=unit.vertices;
  let lo=Infinity,hi=-Infinity;
  for(let i=0;i<v.length;i+=12) {
    const p=apply(F,[v[i]*s[0],v[i+1]*s[1],v[i+2]*s[2]]);
    pts.push(p);lo=Math.min(lo,p[1]);hi=Math.max(hi,p[1]);
  }
  const bury=spec.kind==='boulder'?lerp(.18,.42,R()):lerp(.12,.45,R());
  const level=lo+bury*(hi-lo);
  const section=sectionRadii(pts,unit.indices,pts.map(p=>p[1]-level));
  const centerHeight=groundHeight(spec.x,spec.z);
  let bearingHeight=centerHeight;
  for(let k=0;k<section.length;k++) {
    const [dx,dz]=contactBearings[k];
    if(section[k]>0) bearingHeight=Math.min(bearingHeight,
      groundHeight(spec.x+dx*section[k],spec.z+dz*section[k]));
  }
  let base=bearingHeight-level-Math.min(.009,.015*spec.d);
  // A tilted thin shard can meet the horizontal burial slice only at one
  // end. Seat a support on each side of its centre in the finished grade.
  const supports=[Infinity,Infinity,Infinity,Infinity];
  const relative=pts.map(([x,y,z])=>{
    const d=y-groundHeight(spec.x+x,spec.z+z);
    if(Math.hypot(x,z)>.09*spec.d) {
      const sector=(x>=0?1:0)+(z>=0?2:0);
      supports[sector]=Math.min(supports[sector],d);
    }
    return d;
  });
  for(const d of supports) if(Number.isFinite(d)) base=Math.min(base,-d-.009*spec.d);
  const clearances=relative.map(d=>base+d);
  const actual=sectionRadii(pts,unit.indices,clearances);
  const ring=contactBearings.map(([dx,dz],k)=>{
    if(!actual[k]) return null;
    const x=spec.x+dx*actual[k],z=spec.z+dz*actual[k];
    return [x,groundHeight(x,z),z];
  });
  const ground=ring.filter(Boolean);
  const outline=ground.length?actual.reduce((sum,r)=>sum+r,0)/ground.length:spec.r;
  ground.push([spec.x,centerHeight,spec.z]);
  return {F,t:[spec.x,base,spec.z],plane:fitPlane(ground,spec.x,spec.z),
    top:base+hi,bottom:base+lo,level:base+level,height:hi-lo,outline,ring};
}
