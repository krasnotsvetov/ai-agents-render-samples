// Planar, finite road centerlines in world X/Z metres. An edge terminates at
// each junction. The identical endpoint coordinates are its portable node ID.
// Curves are flattened once during drafting so splitting never refits a bend.
import {createRoad} from './road.js';

const epsilon = 1e-7;
const distance = (a,b) => Math.hypot(b[0]-a[0], b[1]-a[1]);
const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t];
const cross = (x,z,u,v) => x*v-z*u;
const clamp01 = t => Math.max(0, Math.min(1,t));
const key = p => p.join(',');
const canonical = p => p.map(n => Number(n.toFixed(8)) || 0);

function point(p) {
  if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
    throw new TypeError('Expected a finite [x,z] road coordinate in metres.');
  return canonical(p);
}
function pushPoint(points,p) {
  if (!points.length || distance(points.at(-1),p)>epsilon) points.push(p);
}
function widthInMetres(width) {
  if (!Number.isFinite(width) || width<=0) throw new RangeError('Road width must be positive and finite.');
  return width;
}
function projection(p,a,b) {
  const x=b[0]-a[0], z=b[1]-a[1];
  return clamp01(((p[0]-a[0])*x+(p[1]-a[1])*z)/(x*x+z*z));
}

export function emptyRoadNetwork() { return {version:1, edges:[]}; }

export function snapRoadPoint(doc,pos,tolerance=.65) {
  pos=point(pos);
  if (!Number.isFinite(tolerance) || tolerance<0) throw new RangeError('Invalid snap radius.');
  let best=tolerance+epsilon, result={point:pos,kind:'free',edgeId:null};
  // Give an existing node priority anywhere inside the pick radius.
  for (const edge of doc.edges) for (const p of [edge.points[0],edge.points.at(-1)]) {
    const d=distance(pos,p);
    if (d<best) { best=d; result={point:[...p],kind:'junction',edgeId:edge.id}; }
  }
  if (result.kind==='junction') return result;
  for (const edge of doc.edges) for (let i=1;i<edge.points.length;i++) {
    const a=edge.points[i-1], b=edge.points[i], p=mix(a,b,projection(pos,a,b)), d=distance(p,pos);
    if (d<best) { best=d; result={point:canonical(p),kind:'edge',edgeId:edge.id}; }
  }
  return result;
}

// Nonuniform Catmull–Rom with centripetal knots. A chord's two tangent
// handles are expressed in local [0,1] parameter space. Adaptive Bézier
// subdivision bounds the plan-view chord error to two centimetres.
function controlHandle(prev,a,next,span,direction) {
  if (!prev || !next) return mix(a,prev??next,1/3);
  const u=Math.sqrt(distance(prev,a)), v=Math.sqrt(distance(a,next));
  return a.map((n,k) => n + direction*span/3*
    ((n-prev[k])*v/u + (next[k]-n)*u/v)/(u+v));
}
function flatten(a,b,c,d,points) {
  const error=p=>distance(p,mix(a,d,projection(p,a,d)));
  if (Math.max(error(b),error(c))<=.02) { pushPoint(points,canonical(d)); return; }
  const ab=mix(a,b,.5), bc=mix(b,c,.5), cd=mix(c,d,.5);
  const left=mix(ab,bc,.5), right=mix(bc,cd,.5), mid=mix(left,right,.5);
  flatten(a,ab,left,mid,points);
  flatten(mid,right,cd,d,points);
}

export function previewRoad(doc,points,snap=.65) {
  const controls=[];
  for (const [i,p] of points.entries()) {
    const end=i===0 || i===points.length-1;
    pushPoint(controls,end?snapRoadPoint(doc,p,snap).point:point(p));
  }
  if (controls.length<=2) return controls;
  const line=[controls[0]];
  for (let i=1;i<controls.length;i++) {
    const a=controls[i-1], d=controls[i], span=Math.sqrt(distance(a,d));
    const b=controlHandle(controls[i-2],a,d,span,1);
    const c=controlHandle(a,d,controls[i+1],span,-1);
    flatten(a,b,c,d,line);
  }
  return line;
}

function readEdges(doc) {
  if (doc?.version!==1 || !Array.isArray(doc.edges))
    throw new TypeError('Expected a version 1 road network with an edges array.');
  const ids=new Set();
  return doc.edges.map(edge=>{
    if (typeof edge?.id!=='string' || !edge.id.trim() || ids.has(edge.id))
      throw new TypeError('Each road edge needs a unique string ID.');
    ids.add(edge.id);
    if (!Array.isArray(edge.points)) throw new TypeError('Missing road centerline.');
    const points=[];
    for (const p of edge.points) pushPoint(points,point(p));
    if (points.length<2) throw new RangeError('A road needs two distinct points.');
    if (edge.offset!==undefined && !Number.isFinite(edge.offset))
      throw new TypeError('Expected a finite longitudinal offset.');
    return {id:edge.id,points,width:widthInMetres(edge.width),offset:edge.offset??0};
  });
}

function crossing(s,t) {
  const [a,b]=[s.a,s.b], [c,d]=[t.a,t.b];
  const dx=b[0]-a[0], dz=b[1]-a[1], ex=d[0]-c[0], ez=d[1]-c[1];
  const ox=c[0]-a[0], oz=c[1]-a[1], det=cross(dx,dz,ex,ez);
  const tolS=epsilon/s.length, tolT=epsilon/t.length;
  let u,v;
  if (Math.abs(det)<=1e-12*s.length*t.length) {
    if (Math.abs(cross(dx,dz,ox,oz))>epsilon*s.length) return;
    const cAlong=(ox*dx+oz*dz)/(s.length*s.length);
    const dAlong=cAlong+(ex*dx+ez*dz)/(s.length*s.length);
    const lo=Math.max(0,Math.min(cAlong,dAlong)), hi=Math.min(1,Math.max(cAlong,dAlong));
    if (lo>hi+tolS) return;
    if (hi-lo>tolS) throw new RangeError('Road centerlines overlap. Connect at an endpoint or cross at an angle.');
    u=clamp01((lo+hi)*.5);
    v=projection(mix(a,b,u),c,d);
  } else {
    u=cross(ox,oz,ex,ez)/det;
    v=cross(ox,oz,dx,dz)/det;
    if (u < -tolS || u > 1+tolS || v < -tolT || v > 1+tolT) return;
  }
  u=u<tolS?0:u>1-tolS?1:u;
  v=v<tolT?0:v>1-tolT?1:v;
  const p=u===0?a:u===1?b:v===0?c:v===1?d:canonical(mix(a,b,u));
  return {u,v,p};
}

function idGenerator(edges) {
  const reserved=new Set(edges.map(edge=>edge.id));
  let n=1;
  return ()=>{
    while (reserved.has('road-'+n)) n++;
    const id='road-'+n++;
    reserved.add(id);
    return id;
  };
}

function planarize(edges) {
  const allocate=idGenerator(edges), segments=[];
  const work=edges.map(edge=>{
    const route={edge,cuts:[],lengths:[0]};
    for (let i=1;i<edge.points.length;i++) {
      const a=edge.points[i-1],b=edge.points[i],length=distance(a,b);
      segments.push({route,i:i-1,a,b,length,lo:Math.min(a[0],b[0]),hi:Math.max(a[0],b[0]),
        bottom:Math.min(a[1],b[1]),top:Math.max(a[1],b[1])});
      route.lengths.push(route.lengths.at(-1)+length);
    }
    route.cuts.push({station:0,p:edge.points[0]}, {station:edge.points.length-1,p:edge.points.at(-1)});
    return route;
  });
  segments.sort((a,b)=>a.lo-b.lo);
  let active=[];
  for (const s of segments) {
    active=active.filter(t=>t.hi>=s.lo-epsilon);
    for (const t of active) {
      if (s.bottom>t.top+epsilon || s.top<t.bottom-epsilon) continue;
      const hit=crossing(s,t);
      if (!hit) continue;
      if (s.route===t.route && Math.abs(s.i-t.i)===1) continue;
      s.route.cuts.push({station:s.i+hit.u,p:hit.p});
      t.route.cuts.push({station:t.i+hit.v,p:hit.p});
    }
    active.push(s);
  }

  const result=[];
  for (const {edge,cuts,lengths} of work) {
    cuts.sort((a,b)=>a.station-b.station);
    let usedId=false;
    const emit=(points,offset)=>{
      if (points.length<2) return;
      result.push({id:usedId?allocate():edge.id,width:edge.width,points,offset});
      usedId=true;
    };
    for (let i=1;i<cuts.length;i++) {
      const start=cuts[i-1], end=cuts[i], points=[start.p];
      for (let j=Math.floor(start.station)+1;j<end.station;j++) pushPoint(points,edge.points[j]);
      pushPoint(points,end.p);
      const base=Math.floor(start.station), frac=start.station-base;
      let offset=edge.offset+lengths[base];
      if (frac) offset+=frac*(lengths[base+1]-lengths[base]);
      // Represent a closed ring using two distinct edges. Inspection can
      // then name each incident arm unambiguously, even at a figure eight.
      if (points.length>2 && distance(points[0],points.at(-1))<=epsilon) {
        const half=Math.floor(points.length/2);
        emit(points.slice(0,half+1),offset);
        for (let k=1;k<=half;k++) offset+=distance(points[k-1],points[k]);
        emit(points.slice(half),offset);
      } else emit(points,offset);
    }
  }
  return {version:1,edges:result};
}

export function validateRoadNetwork(doc) {
  return planarize(readEdges(doc));
}

export function addRoad(doc,points,width=3,snap=.65) {
  const edges=readEdges(doc), line=previewRoad(doc,points,snap);
  if (line.length<2) throw new RangeError('Place at least two distinct road points.');
  edges.push({id:idGenerator(edges)(),points:line,width:widthInMetres(width),offset:0});
  return planarize(edges);
}

export function roadJunctions(doc) {
  const nodes=new Map();
  for (const edge of doc.edges) for (const p of [edge.points[0],edge.points.at(-1)]) {
    const id=key(p);
    if (!nodes.has(id)) nodes.set(id,{point:[...p],edges:[]});
    nodes.get(id).edges.push(edge.id);
  }
  return [...nodes.values()].filter(n=>n.edges.length>=2).map(n=>({...n,
    kind:n.edges.length===2?'join':n.edges.length===3?'branch':n.edges.length===4?'cross':'multi'}));
}

export function defaultRoadNetwork(seed=1729,extent=30) {
  if (!Number.isFinite(extent) || extent<=0) throw new RangeError('Expected a positive road extent.');
  const {centerline,width}=createRoad(seed).inspect(extent);
  return validateRoadNetwork({version:1,edges:[{id:'main',points:centerline,width,offset:-extent/2}]});
}

export function exampleRoadNetwork() {
  let doc=addRoad(emptyRoadNetwork(),[[-15,-8],[-8,-5.7],[1,-7],[15,-8.5]],3);
  doc=addRoad(doc,[[6,-15],[8,-6],[7,4],[8,15]],2.8);
  return addRoad(doc,[[-8,-5.7],[-11,1],[-9,7],[-1,10],[7.2,7]],2.2);
}
