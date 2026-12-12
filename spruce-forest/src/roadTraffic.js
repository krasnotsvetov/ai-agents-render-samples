// Vehicle axle ways in world X/Z. Each wheel follows a common axle through
// fitted turns. Terrain and print consumers use the same sampled centrelines.
import {axlePosition,soilSoftness,applyWheels,wheelSection} from './roadProfile.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const smooth=t=>{ t=clamp(t,0,1); return t*t*(3-2*t); };
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const lerp=(a,b,t)=>a+(b-a)*t;
const mix=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
const key=p=>p.join(',');
function direction(a,b) {
  const d=dist(a,b)||1;
  return [(b[0]-a[0])/d,(b[1]-a[1])/d];
}
function quadratic(a,b,c,t) { return mix(mix(a,b,t),mix(b,c,t),t); }

function knot(seed,point,tangent,width,station,strength,bend=0) {
  const [tx,tz]=tangent, [x,z]=point, axle=axlePosition(seed,x,z,tx,tz,width);
  // A tyre can ride on a buried mat of roots while the opposite side
  // breaks through. Both wheels still share gauge, steering and station.
  const loading=side=>{
    const wx=axle.x+side*axle.gauge*tz,wz=axle.z-side*axle.gauge*tx;
    const subsoil=soilSoftness(wx,wz,seed);
    const bearing=soilSoftness(wx*2.35,wz*2.35,seed+421);
    return clamp((.60*subsoil+.40*bearing-.12)*1.25+.23*bend,0,1);
  };
  return {...axle,width,station,tx,tz,strength,left:loading(-1),right:loading(1)};
}
function trackSample(x,z,a,b,way) {
  let t,lateral,over,radius;
  if(way.knots) {
    // At an authored bend, successive transverse planes meet at the same
    // knot. Two nearest chord projections on the inside of a turn can
    // disagree by decimetres in station even when their radius is identical.
    const s0=(x-a.x)*a.tx+(z-a.z)*a.tz,s1=(x-b.x)*b.tx+(z-b.z)*b.tz;
    if((s0<0 && !a.first) || (s1>0 && !b.last)) return null;
    t=s0<0?0:s1>0?1:clamp(s0/(s0-s1||1),0,1);
    const tx=lerp(a.tx,b.tx,t),tz=lerp(a.tz,b.tz,t);
    lateral=((x-lerp(a.x,b.x,t))*tz-(z-lerp(a.z,b.z,t))*tx)/(Math.hypot(tx,tz)||1);
    over=t===0?Math.min(0,s0):t===1?Math.max(0,s1):0;
    radius=Math.hypot(lateral,over);
  } else {
    const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
    if(len<1e-8) return null;
    const tx=dx/len,tz=dz/len,u=(x-a.x)*tx+(z-a.z)*tz;
    t=clamp(u/len,0,1);
    const side=(x-a.x)*tz-(z-a.z)*tx;
    radius=Math.hypot(side,u-t*len);
    lateral=side<0?-radius:radius;
    over=0;
  }
  const width=lerp(a.width,b.width,t);
  if(radius>width*.5+1) return null;
  const ax=lerp(a.tx,b.tx,t),az=lerp(a.tz,b.tz,t),normal=Math.hypot(ax,az)||1;
  const gauge=lerp(a.gauge,b.gauge,t);
  const cross=smooth(.5+lateral/Math.max(.05,gauge));
  const softness=lerp(lerp(a.left,b.left,t),lerp(a.right,b.right,t),cross);
  return {wayId:way.id,armId:way.armId,station:lerp(a.station,b.station,t),tangent:[ax/normal,az/normal],
    lateral,gauge,wheelOffset:lateral-(lateral<0?-gauge:gauge),width,
    strength:lerp(a.strength,b.strength,t),softness,radius,over};
}

// A query can touch several physically distinct ways at a merge. Distance
// selects the local projection on each way before combining cut and spoil.
function resolveTraffic(seed,x,z,hits,bed) {
  let selected=null,score=-Infinity,cut=0,spoil=0,wear=0,compaction=0,damp=0,scuff=0;
  for(const t of hits) {
    if(!t) continue;
    t.strength*=1-smooth(Math.abs(t.over)/.42);
    if(!t.strength) continue;
    const rank=t.strength*(.22+.78*(1-smooth(Math.abs(t.wheelOffset)/.70)));
    if(rank>score) { selected=t;score=rank; }
    if(!bed) continue;
    const w=wheelSection(seed,x,z,t);
    if(!w) continue;
    cut=Math.max(cut,w.cut);spoil=Math.max(spoil,w.spoil);wear=Math.max(wear,w.wear);
    compaction=Math.max(compaction,w.compaction);damp=Math.max(damp,w.damp);scuff=Math.max(scuff,w.scuff);
  }
  return bed ? applyWheels(bed,cut,spoil,wear,compaction,damp,scuff) : selected;
}

function exportWay(out,way,knots,bounds) {
  if(knots.length<2) return;
  for(const side of [-1,1,0]) {
    const points=knots.map(p=>{
      // Pedestrians favour the drier margin of one wheel corridor.
      const offset=side ? side*p.gauge : -.49*p.gauge+.08*Math.sin(p.station*.65);
      return [p.x+offset*p.tz,p.z-offset*p.tx];
    });
    let row=null;
    for(let i=1;i<points.length;i++) {
      const [x,z]=points[i-1],[u,v]=points[i];
      if(Math.max(x,u)<bounds.minX || Math.min(x,u)>bounds.maxX ||
        Math.max(z,v)<bounds.minZ || Math.min(z,v)>bounds.maxZ) {row=null;continue;}
      if(!row) {
        const p=knots[i-1],softness=side>0?p.right:p.left;
        row={id:way.id+(side<0?'_L':side?'_R':'_walk'),wayId:way.id,side,
          stationOffset:p.station,points:[points[i-1]],stations:[p.station],softnesses:[softness],strengths:[p.strength]};
        if(side) {row.width=.29*Math.min(1,p.width/3);row.softness=softness;out.tyres.push(row);}
        else {row.stride=.72;out.feet.push(row);}
      }
      const p=knots[i];
      row.points.push(points[i]);row.stations.push(p.station);row.softnesses.push(side>0?p.right:p.left);row.strengths.push(p.strength);
    }
  }
}
function checkBounds(b) {
  if(!b || ![b.minX,b.minZ,b.maxX,b.maxZ].every(Number.isFinite) || b.minX>b.maxX || b.minZ>b.maxZ)
    throw new RangeError('Expected finite ordered X/Z bounds in metres.');
}

// The default track continues through the distant square rings. Integrate
// one period of the authored sine spline to express both travel and print
// phase in metres, including at negative stations.
export function defaultTraffic(seed,centerX,slope) {
  const period=2*Math.PI*1000,n=4096,h=period/n, arc=new Float64Array(n+1);
  for(let i=1;i<=n;i++) arc[i]=arc[i-1]+h*Math.hypot(1,slope((i-.5)*h));
  function station(z) {
    const cycle=Math.floor(z/period),u=(z-cycle*period)/h,i=Math.min(n-1,Math.floor(u));
    return cycle*arc[n]+lerp(arc[i],arc[i+1],u-i);
  }
  const main={id:'main',armId:'main'}, cache=new Map(), pitch=.45;
  function get(i) {
    let v=cache.get(i);
    if(v) return v;
    const z=i*pitch,dx=slope(z),length=Math.hypot(1,dx);
    v=knot(seed,[centerX(z),z],[dx/length,1/length],3,station(z),1);
    if(cache.size>=2048) cache.clear();
    cache.set(i,v);
    return v;
  }
  function evaluate(x,z,bed) {
    const off=x-centerX(z);
    if(Math.abs(off)>2.98) return bed??null;
    const dx=slope(z), q=z+off*dx/(1+dx*dx), i=Math.floor(q/pitch);
    let best=null;
    for(let j=i-1;j<=i+1;j++) {
      const t=trackSample(x,z,get(j),get(j+1),main);
      if(t && (!best || t.radius<best.radius)) best=t;
    }
    return resolveTraffic(seed,x,z,[best],bed);
  }
  return {trafficAt:(x,z)=>evaluate(x,z),withTraffic:evaluate,trafficPlan(bounds) {
    checkBounds(bounds);
    const out={tyres:[],feet:[],pools:[]},points=[];
    for(let i=Math.floor((bounds.minZ-1)/pitch);i<=Math.ceil((bounds.maxZ+1)/pitch);i++) points.push(get(i));
    exportWay(out,main,points,bounds);
    return out;
  }};
}

function rounded(points) {
  const result=[points[0]];
  for(let i=1;i+1<points.length;i++) {
    const a=points[i-1],b=points[i],c=points[i+1],u=direction(b,a),v=direction(b,c);
    const dot=clamp(u[0]*v[0]+u[1]*v[1],-1,1);
    if(dot<-.993) {result.push(b);continue;}
    const run=Math.min(.44*dist(a,b),.44*dist(b,c),3.7,3*Math.tan(.5*Math.acos(-dot)));
    const from=mix(b,a,run/dist(a,b)), to=mix(b,c,run/dist(b,c));
    result.push(from);
    const count=Math.max(2,Math.ceil(run/.35));
    for(let j=1;j<=count;j++) result.push(quadratic(from,b,to,j/count));
  }
  result.push(points.at(-1));return result;
}

// Opposing arms keep their through traffic at an X. An unpaired branch
// feeds one of those arms on a rounded turn and is trimmed at tangency.
export function networkTraffic(seed,edges,pointAt) {
  const nodes=new Map(), ways=[], group=new Map();
  // Keep the number of inserted traffic knots bounded for kilometre-scale
  // authored lines. Original fitted knots are always preserved.
  const length=edges.reduce((sum,e)=>sum+e.length,0);
  const pitch=Math.max(.48,length/65536);
  const reach=edges.reduce((w,e)=>Math.max(w,e.width*.5+1),0);
  const cell=Math.max(5,reach,pitch);
  for(const edge of edges) {
    edge.trafficTrim=[0,0];edge.trafficEnd=[true,true];
    for(const end of [0,1]) {
      const along=end?edge.length:0,p=pointAt(edge.id,along),dir=end?p.tangent.map(v=>-v):p.tangent;
      const arm={edge,end,dir,point:p.point};
      const id=key(edge.points[end?edge.points.length-1:0]);
      if(!nodes.has(id)) nodes.set(id,[]);
      nodes.get(id).push(arm);
    }
  }
  const turnWays=[];
  for(const arms of nodes.values()) {
    if(arms.length<2) continue;
    for(const {edge,end} of arms) edge.trafficEnd[end]=false;
    const pairs=[];
    for(let i=0;i<arms.length;i++) for(let j=i+1;j<arms.length;j++) {
      const a=arms[i],b=arms[j];pairs.push({a,b,dot:a.dir[0]*b.dir[0]+a.dir[1]*b.dir[1]});
    }
    pairs.sort((u,v)=>u.dot-v.dot);
    const through=new Set(),joins=[];
    for(const p of pairs) if(p.dot<-.94 && !through.has(p.a) && !through.has(p.b)) {
      through.add(p.a);through.add(p.b);
    }
    for(const arm of arms) if(!through.has(arm) && !joins.some(p=>p.a===arm || p.b===arm)) {
      const pair=pairs.find(p=>(p.a===arm || p.b===arm) && p.dot<.58);
      if(pair) joins.push(pair);
    }
    if(arms.length>=4 && through.size>=4) {
      const turn=pairs.find(p=>p.dot>=-.94 && p.dot<.55);
      if(turn) joins.push(turn);
    }
    for(const {a,b,dot} of joins) {
      const width=Math.min(a.edge.width,b.edge.width);
      const run=Math.min(.43*a.edge.length,.43*b.edge.length,1.55*width,4.2);
      if(run<.2) continue;
      const frame=arm=>pointAt(arm.edge.id,arm.end?arm.edge.length-run:run);
      const from=frame(a),to=frame(b);
      if(!through.has(a)) a.edge.trafficTrim[a.end]=run;
      if(!through.has(b)) b.edge.trafficTrim[b.end]=run;
      // Cubic control arms use the fitted tangent at actual entry/exit.
      const dir=arm=>arm.end?-1:1,handle=run*.61;
      const c1=from.point.map((v,k)=>v-handle*dir(a)*from.tangent[k]);
      const c2=to.point.map((v,k)=>v-handle*dir(b)*to.tangent[k]);
      const points=[];
      for(let j=0;j<=16;j++) {
        const t=j/16;
        points.push(mix(quadratic(from.point,c1,c2,t),quadratic(c1,c2,to.point,t),t));
      }
      turnWays.push({id:'turn_'+a.edge.id+'_'+b.edge.id+'_'+key(a.point),armId:b.edge.id,points,width:a.edge.width,endWidth:b.edge.width,
        offset:0,strength:through.has(a)&&through.has(b)?.64:1,bend:clamp(1+dot,0,1),fade:[false,false]});
    }
  }

  function indexWay(way) {
    const source=way.points.filter((p,i,arr)=>!i || dist(p,arr[i-1])>1e-7);
    if(source.length<2) return;
    const points=[source[0]],lengths=[0];
    for(let j=1;j<source.length;j++) {
      const a=source[j-1],b=source[j],len=dist(a,b),count=Math.max(1,Math.ceil(len/pitch));
      for(let i=1;i<=count;i++) {points.push(mix(a,b,i/count));lengths.push(lengths.at(-1)+len/count);}
    }
    const length=lengths.at(-1);
    way.knots=points.map((p,i)=>{
      const tangent=direction(points[Math.max(0,i-1)],points[Math.min(points.length-1,i+1)]);
      const s=lengths[i],weight=Math.min(way.fade[0]?smooth(s/1.35):1,way.fade[1]?smooth((length-s)/1.35):1);
      const width=way.endWidth ? lerp(way.width,way.endWidth,smooth(s/length)) : way.width;
      const bend=way.bend*Math.sin(Math.PI*s/length)**2;
      return knot(seed,p,tangent,width,s+way.offset,weight*way.strength,bend);
    });
    way.knots[0].first=true;way.knots.at(-1).last=true;
    ways.push(way);
    for(let i=1;i<points.length;i++) {
      const a=way.knots[i-1],b=way.knots[i];
      const ix=Math.floor(Math.min(a.x,b.x)/cell),jx=Math.floor(Math.max(a.x,b.x)/cell);
      const iz=Math.floor(Math.min(a.z,b.z)/cell),jz=Math.floor(Math.max(a.z,b.z)/cell);
      for(let x=ix;x<=jx;x++) for(let z=iz;z<=jz;z++) {
        const id=x+','+z;
        if(!group.has(id)) group.set(id,[]);
        group.get(id).push({a,b,way});
      }
    }
  }
  for(const e of edges) {
    const [start,end]=e.trafficTrim, a=pointAt(e.id,start), b=pointAt(e.id,e.length-end);
    const points=[a.point,...e.segments.filter(s=>s.start>start+1e-6 && s.start<e.length-end-1e-6).map(s=>[s.x,s.z]),b.point];
    const extra=Math.min(1.05,e.width*.4);
    if(e.trafficEnd[0]) points.unshift(a.point.map((v,i)=>v-extra*a.tangent[i]));
    if(e.trafficEnd[1]) points.push(b.point.map((v,i)=>v+extra*b.tangent[i]));
    indexWay({id:e.id,armId:e.id,points:rounded(points),width:e.width,offset:e.offset+start-(e.trafficEnd[0]?extra:0),
      strength:1,bend:0,fade:e.trafficEnd});
  }
  for(const way of turnWays) indexWay(way);

  function evaluate(x,z,bed) {
    const closest=new Map();
    for(let i=Math.floor((x-reach)/cell);i<=Math.floor((x+reach)/cell);i++)
      for(let j=Math.floor((z-reach)/cell);j<=Math.floor((z+reach)/cell);j++) {
        const bucket=group.get(i+','+j);
        if(!bucket) continue;
        for(const {a,b,way} of bucket) {
          const t=trackSample(x,z,a,b,way), prior=closest.get(way);
          if(t && (!prior || t.radius<prior.radius)) closest.set(way,t);
        }
      }
    return resolveTraffic(seed,x,z,closest.values(),bed);
  }
  return {trafficAt:(x,z)=>evaluate(x,z),withTraffic:evaluate,trafficPlan(bounds) {
    checkBounds(bounds);
    const out={tyres:[],feet:[],pools:[]};
    for(const way of ways) exportWay(out,way,way.knots,bounds);
    return out;
  }};
}
